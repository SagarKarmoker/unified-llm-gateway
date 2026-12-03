#!/usr/bin/env node
/**
 * Zero-dependency HTTP latency benchmark for the billed chat path.
 *
 *   GATEWAY_KEY=sk_ullm_... node scripts/bench.mjs --iterations 300 --concurrency 10
 *   GATEWAY_KEY=... node scripts/bench.mjs --duration 30 --json
 *   node scripts/bench.mjs --help
 *
 * Measures end-to-end latency of `POST /v1/chat/completions` against a running API, prints the
 * p50/p95/p97.5/p99 distribution and compares p97.5 with the ≤80 ms gateway-overhead NFR
 * (TD-36/TD-42). Exits non-zero when the budget (or the error allowance) is exceeded, so it can
 * gate a release from a CI job or the VM.
 *
 * Run it against the mock provider (`mock/echo` is the default model) so no external call, no
 * provider latency and no cost is involved. On a laptop the numbers swing ±40% (TD-42) — treat a
 * single run as indicative and the quiet-host run as the evidence.
 *
 * No dependencies: node:http(s) only. `parseArgs`, `percentile` and `summarize` are exported so the
 * argument handling and the statistics stay covered by vitest.
 */
import http from 'node:http';
import https from 'node:https';
import { pathToFileURL } from 'node:url';

export const DEFAULTS = Object.freeze({
  url: 'http://localhost:3000',
  model: 'mock/echo',
  concurrency: 10,
  iterations: 200,
  durationSeconds: 0,
  warmup: 10,
  maxP97: 80,
  maxErrorRate: 0,
  timeoutMs: 30_000,
  prompt: 'bench request',
  json: false,
  help: false,
});

export const USAGE = `Gateway latency benchmark (zero dependency)

Usage:
  GATEWAY_KEY=<api key> node scripts/bench.mjs [options]

Options:
  --url <url>              API base URL (default: $API_URL or ${DEFAULTS.url})
  --key <key>              API key (default: $GATEWAY_KEY)
  --model <alias>          Model alias to call (default: ${DEFAULTS.model})
  --iterations <n>         Total requests, stop at whichever limit comes first
                           (default: ${DEFAULTS.iterations})
  --duration <seconds>     Run for this long instead of --iterations (0 = off)
  --concurrency <n>        In-flight requests (default: ${DEFAULTS.concurrency})
  --warmup <n>             Discarded requests before measuring (default: ${DEFAULTS.warmup})
  --max-p97 <ms>           Fail when p97.5 exceeds this budget (default: ${DEFAULTS.maxP97})
  --max-error-rate <pct>   Allowed share of failed requests in percent (default: 0)
  --timeout <ms>           Per-request timeout (default: ${DEFAULTS.timeoutMs})
  --json                   Machine-readable report on stdout
  --help                   This text

Environment:
  API_URL                  Default for --url
  GATEWAY_KEY              Default for --key (required unless --help)

Exit codes: 0 pass · 1 budget/error failure · 2 usage error.
`;

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

const NUMERIC_FLAGS = new Map([
  ['iterations', 'iterations'],
  ['concurrency', 'concurrency'],
  ['duration', 'durationSeconds'],
  ['warmup', 'warmup'],
  ['max-p97', 'maxP97'],
  ['max-error-rate', 'maxErrorRate'],
  ['timeout', 'timeoutMs'],
]);

const STRING_FLAGS = new Map([
  ['url', 'url'],
  ['key', 'key'],
  ['model', 'model'],
  ['prompt', 'prompt'],
]);

function toNumber(field, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new UsageError(`--${field} expects a non-negative number, received "${raw}"`);
  }
  if (field !== 'max-error-rate' && field !== 'max-p97' && !Number.isInteger(value)) {
    throw new UsageError(`--${field} expects a whole number, received "${raw}"`);
  }
  return value;
}

/**
 * Parses CLI arguments over the process environment. Pure: no I/O, no exit, no globals.
 * Throws UsageError for unknown flags, missing values and invalid numbers.
 */
export function parseArgs(argv, env = {}) {
  const options = {
    ...DEFAULTS,
    url: env.API_URL && env.API_URL.trim() ? env.API_URL.trim() : DEFAULTS.url,
    key: env.GATEWAY_KEY && env.GATEWAY_KEY.trim() ? env.GATEWAY_KEY.trim() : undefined,
  };

  const args = [...argv];
  while (args.length > 0) {
    const token = args.shift();
    if (token === '--help' || token === '-h') {
      options.help = true;
      continue;
    }
    if (token === '--json') {
      options.json = true;
      continue;
    }
    if (!token.startsWith('--')) {
      throw new UsageError(`Unexpected argument "${token}"`);
    }

    const [rawName, inlineValue] = token.slice(2).split('=', 2);
    const numericField = NUMERIC_FLAGS.get(rawName);
    const stringField = STRING_FLAGS.get(rawName);
    if (!numericField && !stringField) {
      throw new UsageError(`Unknown option --${rawName}`);
    }

    let value = inlineValue;
    if (value === undefined) {
      value = args.shift();
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`--${rawName} requires a value`);
      }
    }

    if (numericField) {
      options[numericField] = toNumber(rawName, value);
    } else {
      if (!value.trim()) throw new UsageError(`--${rawName} requires a value`);
      options[stringField] = value.trim();
    }
  }

  if (options.help) return options;
  if (!options.key) {
    throw new UsageError('An API key is required: pass --key or set GATEWAY_KEY');
  }
  if (options.concurrency < 1) throw new UsageError('--concurrency must be at least 1');
  if (options.iterations < 1 && options.durationSeconds <= 0) {
    throw new UsageError('Give --iterations or --duration so the run can terminate');
  }
  if (options.timeoutMs < 1) throw new UsageError('--timeout must be at least 1 ms');
  if (options.maxErrorRate > 100) throw new UsageError('--max-error-rate is a percentage (0-100)');

  return options;
}

/** Nearest-rank percentile on an ascending-sorted array. Returns 0 for an empty sample. */
export function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

const round2 = (value) => Math.round(value * 100) / 100;

/** Percentile summary plus mean/max for a list of millisecond samples. */
export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    p50: round2(percentile(sorted, 50)),
    p95: round2(percentile(sorted, 95)),
    p97_5: round2(percentile(sorted, 97.5)),
    p99: round2(percentile(sorted, 99)),
    max: round2(sorted.at(-1) ?? 0),
    mean: round2(sorted.length === 0 ? 0 : total / sorted.length),
  };
}

function transportFor(url) {
  return url.protocol === 'https:' ? https : http;
}

/** One measured request. Always resolves: failures become `{ ok: false }`, never rejections. */
function postChat({ target, agent, key, body, timeoutMs }) {
  return new Promise((resolve) => {
    const payload = Buffer.from(body);
    const startedAt = process.hrtime.bigint();
    const finish = (status, errorMessage) => {
      const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
      resolve({
        ok: status >= 200 && status < 300,
        status,
        ms,
        ...(errorMessage ? { error: errorMessage } : {}),
      });
    };

    const request = transportFor(target).request(
      target,
      {
        method: 'POST',
        agent,
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          'content-length': payload.length,
          'accept-encoding': 'identity',
        },
      },
      (response) => {
        let bytes = 0;
        response.on('data', (chunk) => {
          bytes += chunk.length;
        });
        response.on('end', () =>
          finish(response.statusCode ?? 0, bytes === 0 ? 'empty body' : undefined),
        );
        response.on('error', (error) => finish(0, error.message));
      },
    );

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`timeout after ${timeoutMs} ms`));
    });
    request.on('error', (error) => finish(0, error.message));
    request.end(payload);
  });
}

async function runPhase({ options, target, count, durationMs, label, onProgress }) {
  const agent = new (transportFor(target).Agent)({
    keepAlive: true,
    maxSockets: options.concurrency,
  });
  const body = JSON.stringify({
    model: options.model,
    messages: [{ role: 'user', content: options.prompt }],
  });

  let issued = 0;
  let completed = 0;
  const latencies = [];
  const failures = [];
  const statuses = new Map();
  let throttled = 0;
  const deadline = durationMs > 0 ? Date.now() + durationMs : Number.POSITIVE_INFINITY;
  const phaseStart = process.hrtime.bigint();

  const takeTurn = () => {
    if (issued >= count) return false;
    if (Date.now() >= deadline) return false;
    issued += 1;
    return true;
  };

  const worker = async () => {
    while (takeTurn()) {
      const outcome = await postChat({
        target,
        agent,
        key: options.key,
        body,
        timeoutMs: options.timeoutMs,
      });
      completed += 1;
      statuses.set(outcome.status, (statuses.get(outcome.status) ?? 0) + 1);
      if (outcome.ok) latencies.push(outcome.ms);
      else {
        if (outcome.status === 429) throttled += 1;
        else if (failures.length < 5) failures.push(outcome);
      }
      if (onProgress && completed % onProgress.every === 0) onProgress.print(completed);
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));
  } finally {
    agent.destroy();
  }

  const wallMs = Number(process.hrtime.bigint() - phaseStart) / 1e6;
  return {
    label,
    issued,
    completed,
    wallMs,
    latencies,
    failures,
    throttled,
    statuses: Object.fromEntries([...statuses.entries()].sort((a, b) => a[0] - b[0])),
  };
}

/** Turns the raw measurement into the report printed by both output modes. */
export function buildReport(options, measured, warmup) {
  const latency = summarize(measured.latencies);
  // 429s are the limiter doing its job, not a failed measurement: they are reported and excluded
  // from the error rate so a bench on default limits still yields a latency number.
  const throttled = measured.throttled ?? 0;
  const attempted = measured.completed - throttled;
  const errorRate =
    attempted === 0 ? (measured.completed === 0 ? 100 : 0) : ((attempted - measured.latencies.length) / attempted) * 100;
  const budgetPass = latency.count > 0 && latency.p97_5 <= options.maxP97;
  const errorPass = errorRate <= options.maxErrorRate;
  return {
    url: options.url,
    model: options.model,
    concurrency: options.concurrency,
    iterations: options.iterations,
    durationSeconds: options.durationSeconds,
    warmupRequests: warmup.completed,
    requests: measured.completed,
    succeeded: latency.count,
    failed: attempted - latency.count,
    throttled,
    errorRate: round2(errorRate),
    rps: round2(measured.completed === 0 ? 0 : measured.completed / (measured.wallMs / 1000)),
    wallMs: round2(measured.wallMs),
    latencyMs: latency,
    statuses: measured.statuses,
    failures: measured.failures.map((failure) => ({
      status: failure.status,
      error: failure.error,
    })),
    budget: {
      nfr: 'TD-36/TD-42',
      maxP97_5Ms: options.maxP97,
      measuredP97_5Ms: latency.p97_5,
      headroomMs: round2(options.maxP97 - latency.p97_5),
      pass: budgetPass,
    },
    maxErrorRate: options.maxErrorRate,
    pass: budgetPass && errorPass,
  };
}

/** Human report: distribution, throughput, failures and the NFR comparison. */
export function formatHumanReport(report, options) {
  const lines = [];
  const pad = (label) => label.padEnd(14);
  lines.push('');
  lines.push(`Gateway latency benchmark — POST ${report.url}/v1/chat/completions`);
  lines.push(
    `model ${report.model} · concurrency ${report.concurrency} · ${
      report.durationSeconds > 0
        ? `${report.durationSeconds}s window`
        : `${report.iterations} iterations`
    } · warmup ${report.warmupRequests}`,
  );
  lines.push('');
  lines.push(
    `  ${pad('requests')}${report.requests} (${report.succeeded} ok, ${report.failed} failed)`,
  );
  lines.push(`  ${pad('error rate')}${report.errorRate}% (allowed ${report.maxErrorRate}%)`);
  if (report.throttled > 0) {
    lines.push(`  ${pad('throttled')}${report.throttled} (429 — excluded from latency/error rate)`);
    lines.push('  hint: raise RATE_LIMIT_BURST / RATE_LIMIT_PER_MINUTE (or the admin settings)');
    lines.push('        for a clean run; 429s are the limiter, not gateway latency.');
  }
  lines.push(`  ${pad('throughput')}${report.rps} req/s over ${report.wallMs} ms`);
  lines.push('');
  for (const key of ['p50', 'p95', 'p97_5', 'p99', 'mean', 'max']) {
    lines.push(`  ${pad(key)}${report.latencyMs[key]} ms`);
  }
  if (report.failures.length > 0) {
    lines.push('');
    for (const failure of report.failures) {
      lines.push(
        `  failure ${failure.status || 'network'}${failure.error ? ` ${failure.error}` : ''}`,
      );
    }
  }
  lines.push('');
  lines.push('NFR comparison (gateway overhead, TD-36/TD-42)');
  lines.push(`  budget        p97.5 ≤ ${options.maxP97} ms`);
  lines.push(`  measured      p97.5 ${report.latencyMs.p97_5} ms`);
  lines.push(
    `  verdict       ${report.budget.pass ? 'PASS' : 'FAIL'} ` +
      `(${report.budget.headroomMs} ms headroom)`,
  );
  if (!report.budget.pass && report.latencyMs.count > 0) {
    lines.push('  note          a dev laptop swings ±40% (TD-42); re-run on a quiet host/VM');
  }
  lines.push(`  overall       ${report.pass ? 'PASS' : 'FAIL'}`);
  lines.push('');
  return lines.join('\n');
}

async function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv, env);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`bench: ${error.message}`);
      console.error('Run `node scripts/bench.mjs --help` for usage.');
      return 2;
    }
    throw error;
  }

  if (options.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  let target;
  try {
    target = new URL('/v1/chat/completions', options.url);
  } catch {
    console.error(`bench: --url "${options.url}" is not a valid URL`);
    return 2;
  }

  if (!options.json) {
    console.log(
      `bench: warmup ${options.warmup} request(s) against ${target.href} (model ${options.model})`,
    );
  }

  const warmup = await runPhase({
    options,
    target,
    count: options.warmup,
    durationMs: 0,
    label: 'warmup',
  });

  if (warmup.failures.length > 0 && !options.json) {
    const first = warmup.failures[0];
    console.error(
      `bench: warmup request failed (${first.status || 'network'}) ${first.error ?? ''} — ` +
        'check GATEWAY_KEY, the balance on the key and that the API is running',
    );
    return 1;
  }

  const measured = await runPhase({
    options,
    target,
    count: options.iterations,
    durationMs: options.durationSeconds * 1000,
    label: 'measure',
    onProgress:
      options.json || options.iterations < 50
        ? undefined
        : {
            every: Math.max(1, Math.floor(options.iterations / 10)),
            print: (done) => console.log(`bench: ${done}/${options.iterations} requests`),
          },
  });

  const report = buildReport(options, measured, warmup);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(report, options)}\n`);
  }
  return report.pass ? 0 : 1;
}

const isEntryPoint = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isEntryPoint) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error('bench: unexpected failure', error);
      process.exitCode = 1;
    },
  );
}
