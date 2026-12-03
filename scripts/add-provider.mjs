#!/usr/bin/env node
/**
 * Register a second OpenAI-compatible provider end to end.
 *
 * Writes, in one transaction:
 *   1. providers            — id, name, adapter=openai, base URL, credential env var, priority
 *   2. models               — one public alias
 *   3. model_routes         — alias → provider model id, route priority
 *   4. pricing_rules        — margin + prompt/completion micro-USD per 1k tokens (append-only)
 *
 * Idempotent: re-running with the same flags updates the provider/route to the requested values,
 * reuses the model row, and does not append a duplicate pricing rule when the latest rule already
 * matches. `--dry-run` executes every query inside a transaction and then rolls it back.
 *
 * Usage:
 *   node scripts/add-provider.mjs --id groq --name "Groq" \
 *     --base-url https://api.groq.com/openai/v1 --credential-env GROQ_API_KEY \
 *     --alias meta/llama-3.1-8b-instruct --model llama-3.1-8b-instant \
 *     --prompt-micro-per-1k 50000 --completion-micro-per-1k 80000 --margin-bps 1000
 *
 * Run `node scripts/add-provider.mjs --help` for every flag.
 */
import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';

loadDotenv({ path: ['.env', '../.env'] });

const { Client } = pg;

const HELP = `Register a second OpenAI-compatible provider (idempotent, transactional).

Usage:
  node scripts/add-provider.mjs --id <id> --base-url <url> --credential-env <ENV_VAR> \\
    --alias <public/model> --model <upstream-model> \\
    --prompt-micro-per-1k <int> --completion-micro-per-1k <int> [options]

Required:
  --id <slug>                     Provider id, lowercase [a-z0-9_-], e.g. groq. "mock" is reserved.
  --base-url <url>                OpenAI-compatible base URL, e.g. https://api.groq.com/openai/v1
  --credential-env <ENV_VAR>      Env var holding the API key, e.g. GROQ_API_KEY
  --alias <public/model>          Public model alias users request, e.g. meta/llama-3.1-8b
  --model <upstream-model>        Provider-side model id, e.g. llama-3.1-8b-instant
  --prompt-micro-per-1k <int>     Provider cost in micro-USD per 1k prompt tokens
  --completion-micro-per-1k <int> Provider cost in micro-USD per 1k completion tokens

Options:
  --name <text>                   Display name (default: the provider id)
  --priority <int>                Provider failover priority, lower wins (default: 100)
  --route-priority <int>          Per-alias route priority, lower wins (default: 100)
  --margin-bps <int>              Platform margin over cost, 1000 = 10% (default: 1000)
  --context-window <int>          Optional model context window, in tokens
  --dry-run                       Run every write inside a transaction, then roll back
  --help, -h                      Show this help

Behaviour:
  * Provider, model, route and pricing are written in ONE transaction; any failure rolls back.
  * Re-running converges provider/base URL/credential/priority and the route to the flags.
  * An admin-disabled provider/route stays disabled; the script never silently re-enables it.
  * Pricing is append-only: a new rule is added only when the latest rule differs.
  * The provider is enabled on first insert. The credential value is never read into the DB.
  * Env override for token estimation: TOKEN_CHARS_PER_TOKEN_<PROVIDER_ID> (default 4).

Exit codes: 0 success, 1 runtime/DB error, 2 validation error.
`;

const FLAGS = new Map([
  ['id', 'id'],
  ['name', 'name'],
  ['base-url', 'baseUrl'],
  ['credential-env', 'credentialEnv'],
  ['alias', 'alias'],
  ['model', 'model'],
  ['priority', 'priority'],
  ['route-priority', 'routePriority'],
  ['margin-bps', 'marginBps'],
  ['prompt-micro-per-1k', 'promptMicroPer1k'],
  ['completion-micro-per-1k', 'completionMicroPer1k'],
  ['context-window', 'contextWindow'],
]);

function parseArgs(argv) {
  const parsed = { help: false, dryRun: false };
  const errors = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      parsed.help = true;
      continue;
    }
    if (argument === '--dry-run') {
      parsed.dryRun = true;
      continue;
    }
    if (!argument.startsWith('--')) {
      errors.push(`unexpected argument "${argument}"`);
      continue;
    }

    const equals = argument.indexOf('=');
    const flag = equals === -1 ? argument.slice(2) : argument.slice(2, equals);
    let value;
    if (equals !== -1) {
      value = argument.slice(equals + 1);
    } else {
      value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        errors.push(`--${flag} needs a value`);
        continue;
      }
      index += 1;
    }

    const property = FLAGS.get(flag);
    if (!property) {
      errors.push(`unknown option --${flag}`);
      continue;
    }
    parsed[property] = value;
  }

  return { parsed, errors };
}

function validate(input) {
  const errors = [];
  const id = String(input.id ?? '').trim();
  const name = String(input.name ?? id).trim();
  const baseUrl = String(input.baseUrl ?? '').trim();
  const credentialEnv = String(input.credentialEnv ?? '').trim();
  const alias = String(input.alias ?? '').trim();
  const model = String(input.model ?? '').trim();

  if (!id) errors.push('--id is required');
  else if (id === 'mock') errors.push('--id "mock" is reserved for the built-in mock provider');
  else if (!/^[a-z][a-z0-9_-]{1,63}$/.test(id)) {
    errors.push('--id must start with a lowercase letter and contain only [a-z0-9_-] (2-64 chars)');
  }

  if (!name) errors.push('--name must not be empty');
  else if (name.length > 120) errors.push('--name must be at most 120 characters');

  if (!baseUrl) {
    errors.push('--base-url is required');
  } else {
    try {
      const url = new URL(baseUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        errors.push('--base-url must use http or https');
      }
      if (url.search || url.hash) errors.push('--base-url must not contain a query string or hash');
    } catch {
      errors.push('--base-url must be a valid absolute URL');
    }
  }

  if (!credentialEnv) errors.push('--credential-env is required');
  else if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(credentialEnv)) {
    errors.push('--credential-env must look like GROQ_API_KEY (uppercase, digits, underscore)');
  }

  const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
  if (!alias) errors.push('--alias is required');
  else if (!MODEL_ID.test(alias)) errors.push('--alias contains unsupported characters');
  else if (alias.startsWith('mock/')) errors.push('--alias "mock/*" is reserved for the mock provider');

  if (!model) errors.push('--model is required');
  else if (!MODEL_ID.test(model)) errors.push('--model contains unsupported characters');

  const priority = integerFlag(input.priority, '--priority', 0, 100_000, 100, errors);
  const routePriority = integerFlag(input.routePriority, '--route-priority', 0, 100_000, 100, errors);
  const marginBps = integerFlag(input.marginBps, '--margin-bps', 0, 10_000, 1000, errors);
  const promptMicroPer1k = integerFlag(
    input.promptMicroPer1k,
    '--prompt-micro-per-1k',
    0,
    1_000_000_000_000_000_000,
    undefined,
    errors,
  );
  const completionMicroPer1k = integerFlag(
    input.completionMicroPer1k,
    '--completion-micro-per-1k',
    0,
    1_000_000_000_000_000_000,
    undefined,
    errors,
  );
  const contextWindow =
    input.contextWindow === undefined
      ? undefined
      : integerFlag(input.contextWindow, '--context-window', 1, 10_000_000, undefined, errors);

  return {
    errors,
    config: {
      id,
      name,
      baseUrl: baseUrl.replace(/\/+$/, ''),
      credentialEnv,
      alias,
      model,
      priority,
      routePriority,
      marginBps,
      promptMicroPer1k,
      completionMicroPer1k,
      contextWindow,
      dryRun: input.dryRun,
    },
  };
}

function integerFlag(raw, flag, min, max, fallback, errors) {
  if (raw === undefined || String(raw).trim() === '') {
    if (fallback !== undefined) return fallback;
    errors.push(`${flag} is required`);
    return undefined;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    errors.push(`${flag} must be a non-negative integer`);
    return undefined;
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    errors.push(`${flag} must be between ${min} and ${max}`);
    return undefined;
  }
  return value;
}

async function apply(client, config) {
  const provider = await client.query(
    `INSERT INTO providers (id, name, adapter, base_url, credentials_env, priority, enabled)
     VALUES ($1, $2, 'openai', $3, $4, $5, true)
     ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name,
           adapter = EXCLUDED.adapter,
           base_url = EXCLUDED.base_url,
           credentials_env = EXCLUDED.credentials_env,
           priority = EXCLUDED.priority,
           updated_at = now()
     RETURNING id, enabled, (xmax = 0) AS inserted`,
    [config.id, config.name, config.baseUrl, config.credentialEnv, config.priority],
  );

  const model = await client.query(
    `INSERT INTO models (id, enabled, context_window)
     VALUES ($1, true, $2)
     ON CONFLICT (id) DO UPDATE
       SET context_window = COALESCE(models.context_window, EXCLUDED.context_window),
           updated_at = now()
     RETURNING id, enabled, context_window, (xmax = 0) AS inserted`,
    [config.alias, config.contextWindow ?? null],
  );

  const route = await client.query(
    `INSERT INTO model_routes (alias, provider_id, provider_model, priority, enabled)
     VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (alias, provider_id) DO UPDATE
       SET provider_model = EXCLUDED.provider_model,
           priority = EXCLUDED.priority
     RETURNING alias, provider_id, provider_model, priority, enabled, (xmax = 0) AS inserted`,
    [config.alias, config.id, config.model, config.routePriority],
  );

  const latest = await client.query(
    `SELECT id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k
       FROM pricing_rules
      WHERE model_id = $1
      ORDER BY effective_from DESC, id DESC
      LIMIT 1`,
    [config.alias],
  );
  const previous = latest.rows[0];
  const pricingMatches =
    previous !== undefined &&
    Number(previous.margin_bps) === config.marginBps &&
    BigInt(previous.cost_prompt_micro_per_1k) === BigInt(config.promptMicroPer1k) &&
    BigInt(previous.cost_completion_micro_per_1k) === BigInt(config.completionMicroPer1k);

  let pricing;
  if (pricingMatches) {
    pricing = { ...previous, action: 'reused' };
  } else {
    const inserted = await client.query(
      `INSERT INTO pricing_rules
         (id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k,
                 effective_from`,
      [
        `price_${randomUUID()}`,
        config.alias,
        config.marginBps,
        config.promptMicroPer1k,
        config.completionMicroPer1k,
        'script:add-provider',
      ],
    );
    pricing = { ...inserted.rows[0], action: 'inserted' };
  }

  return {
    provider: {
      ...provider.rows[0],
      action: provider.rows[0]?.inserted ? 'inserted' : 'updated',
    },
    model: {
      ...model.rows[0],
      action: model.rows[0]?.inserted ? 'inserted' : 'updated',
    },
    route: {
      ...route.rows[0],
      action: route.rows[0]?.inserted ? 'inserted' : 'updated',
    },
    pricing,
  };
}

function report(config, result) {
  console.log(`provider   ${config.id} (${result.provider.action}, enabled=${result.provider.enabled})`);
  console.log(`base url   ${config.baseUrl}`);
  console.log(`credential ${config.credentialEnv}`);
  console.log(
    `route      ${config.alias} -> ${config.model} (route priority ${result.route.priority}, ${result.route.action})`,
  );
  console.log(
    `pricing    ${result.pricing.action} rule ${result.pricing.id}: margin ${result.pricing.margin_bps} bps, ` +
      `prompt ${result.pricing.cost_prompt_micro_per_1k} micro/1k, ` +
      `completion ${result.pricing.cost_completion_micro_per_1k} micro/1k`,
  );
}

async function main() {
  const { parsed, errors: parseErrors } = parseArgs(process.argv.slice(2));

  if (parsed.help) {
    console.log(HELP);
    return 0;
  }

  const { errors, config } = validate(parsed);
  const allErrors = [...parseErrors, ...errors];
  if (allErrors.length > 0) {
    for (const error of allErrors) console.error(`error: ${error}`);
    console.error('\nRun with --help for usage.');
    return 2;
  }

  if (!process.env[config.credentialEnv]) {
    console.warn(
      `warning: ${config.credentialEnv} is not set in this shell; the provider will not be routable until it is.`,
    );
  }
  if (config.baseUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(config.baseUrl)) {
    console.warn('warning: plain http base URL for a non-loopback host; use https outside local tests.');
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('error: DATABASE_URL is required');
    return 1;
  }

  const client = new Client({ connectionString: databaseUrl, application_name: 'add-provider' });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await apply(client, config);
    report(config, result);

    if (config.dryRun) {
      await client.query('ROLLBACK');
      console.log('\ndry run: transaction rolled back, no rows were written');
    } else {
      await client.query('COMMIT');
      console.log('\ncommitted. Next: export the credential, restart/reload the registry, then smoke test.');
    }
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

process.exitCode = await main().catch((error) => {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  return 1;
});
