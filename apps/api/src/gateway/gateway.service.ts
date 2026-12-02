import { randomUUID } from 'node:crypto';
import {
  applyMargin,
  GatewayError,
  type ChatCompletionRequest,
  type NormalizedChunk,
  type NormalizedCompletion,
  type TokenUsage,
} from '@gateway/contracts';
import { InsufficientFundsError, InvalidHoldError, type LedgerPort } from '@gateway/ledger';
import type { SqlClient } from '@gateway/ledger';
import { metrics } from '@gateway/observability';
import type { CircuitBreaker, LlmProvider } from '@gateway/providers';

/** Anything that can list providers for an alias (registry or DB-backed holder). */
export interface ProviderResolver {
  resolveAll(modelId: string): readonly LlmProvider[];
}

export interface SqlClientProvider {
  readonly pool: SqlClient;
}

export interface CompleteInput {
  readonly userId: string;
  readonly apiKeyId: string;
  readonly requestId: string;
  readonly request: ChatCompletionRequest;
  /** Present for streaming requests; aborting it stops the provider call. */
  readonly signal?: AbortSignal;
}

/** Pricing/limits are admin-editable, so they are resolved per request. */
export interface PricingPort {
  marginBps(modelId: string): Promise<number>;
  hasRule?(modelId: string): Promise<boolean>;
  costMicro(modelId: string, usage: TokenUsage, fallback: (usage: TokenUsage) => bigint): Promise<bigint>;
}

export interface CompletionResult {
  readonly completion: NormalizedCompletion;
  readonly chargedMicro: bigint;
  readonly requestId: string;
  readonly aborted: boolean;
  readonly provider: string;
}

/** Rough token estimate used only to size the initial hold. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimatePromptTokens(request: ChatCompletionRequest): number {
  return request.messages.reduce((total, message) => total + estimateTokens(message.content), 0);
}

/**
 * One billable request:
 *   duplicate check → candidate providers → hold → call (failover before first token)
 *   → settle → usage record → audit.
 *
 * Money invariants: exactly one hold per request id, at most one charge, and a release when
 * nothing was delivered.
 */
export class GatewayService {
  constructor(
    private readonly ledger: LedgerPort,
    private readonly registry: ProviderResolver,
    private readonly db: SqlClientProvider,
    private readonly marginBps: number,
    private readonly timeoutMs = 30_000,
    private readonly breaker?: CircuitBreaker,
    private readonly pricing?: PricingPort,
  ) {}

  async complete(input: CompleteInput): Promise<CompletionResult> {
    await this.assertNotReplayed(input.requestId);
    const candidates = this.candidatesFor(input.request.model);
    await this.assertPricing(candidates, input.request.model);
    const hold = await this.acquireHold(input, candidates[0]!);

    const failures: string[] = [];
    for (const provider of candidates) {
      try {
        const completion = await provider.chat(input.request, AbortSignal.timeout(this.timeoutMs));
        this.breaker?.recordSuccess(provider.id);
        return this.finalize(input, provider, completion, hold, false);
      } catch (error) {
        this.breaker?.recordFailure(provider.id);
        failures.push(`${provider.id}: ${error instanceof Error ? error.message : 'unknown'}`);
      }
    }

    await this.ledger.settle(hold.id, 0n);
    throw new GatewayError('provider_unavailable', 'All providers failed', { attempts: failures });
  }

  /**
   * Streams chunks through `onChunk`. Failover is allowed only before the first chunk; after
   * that a failure bills what was delivered and surfaces the error. Never retries mid-stream.
   */
  async stream(
    input: CompleteInput,
    onChunk: (chunk: NormalizedChunk) => void,
  ): Promise<CompletionResult> {
    await this.assertNotReplayed(input.requestId);
    const candidates = this.candidatesFor(input.request.model);
    await this.assertPricing(candidates, input.request.model);
    const hold = await this.acquireHold(input, candidates[0]!);

    const signal = input.signal
      ? AbortSignal.any([input.signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);

    const failures: string[] = [];

    for (const provider of candidates) {
      let content = '';
      let usage: TokenUsage | undefined;
      let finishReason: NormalizedCompletion['finishReason'] = 'stop';
      let aborted = false;
      let delivered = false;

      try {
        for await (const chunk of provider.streamChat(input.request, signal)) {
          if (input.signal?.aborted) {
            aborted = true;
            break;
          }
          delivered = true;
          if (chunk.delta) content += chunk.delta;
          if (chunk.usage) usage = chunk.usage;
          if (chunk.finishReason) finishReason = chunk.finishReason;
          onChunk(chunk);
          if (chunk.done) break;
        }
      } catch (error) {
        if (input.signal?.aborted) {
          aborted = true;
        } else {
          this.breaker?.recordFailure(provider.id);
          if (!delivered) {
            failures.push(`${provider.id}: ${error instanceof Error ? error.message : 'unknown'}`);
            continue; // fail over before any token reached the client
          }
          const completion = this.synthesize(input, provider, content, usage, 'error');
          await this.finalize(input, provider, completion, hold, false);
          throw new GatewayError('provider_unavailable', 'Provider failed mid-stream', {
            provider: provider.id,
          });
        }
      }

      this.breaker?.recordSuccess(provider.id);
      const completion = this.synthesize(
        input,
        provider,
        content,
        usage,
        aborted ? 'error' : finishReason,
      );
      return this.finalize(input, provider, completion, hold, aborted);
    }

    await this.ledger.settle(hold.id, 0n);
    throw new GatewayError('provider_unavailable', 'All providers failed', { attempts: failures });
  }

  private candidatesFor(modelId: string): LlmProvider[] {
    const all = this.registry.resolveAll(modelId).filter((provider) => this.breaker?.canAttempt(provider.id) ?? true);
    if (all.length === 0) {
      throw new GatewayError('provider_unavailable', 'No provider is currently available', {
        model: modelId,
      });
    }
    return [...all];
  }

  /**
   * A provider whose prices we cannot derive (any HTTP adapter) must be priced by a rule.
   * Without this check a misconfigured model would serve traffic for free.
   */
  private async assertPricing(candidates: readonly LlmProvider[], modelId: string): Promise<void> {
    if (!this.pricing?.hasRule) return;
    if (!candidates.some((provider) => provider.requiresPricing)) return;
    if (await this.pricing.hasRule(modelId)) return;
    throw new GatewayError('pricing_not_configured', 'Pricing is not configured for this model', {
      model: modelId,
    });
  }

  private synthesize(
    input: CompleteInput,
    provider: LlmProvider,
    content: string,
    usage: TokenUsage | undefined,
    finishReason: NormalizedCompletion['finishReason'],
  ): NormalizedCompletion {
    return {
      id: `cmpl_${input.requestId}`,
      model: input.request.model,
      provider: provider.id,
      content,
      finishReason,
      usage: usage ?? {
        promptTokens: estimatePromptTokens(input.request),
        completionTokens: estimateTokens(content),
      },
    };
  }

  private async acquireHold(input: CompleteInput, provider: LlmProvider) {
    const holdAmount = await this.estimatePrice(input.request, provider);
    try {
      return await this.ledger.hold({
        userId: input.userId,
        amountMicro: holdAmount,
        ref: input.requestId,
      });
    } catch (error) {
      if (error instanceof InsufficientFundsError) {
        throw new GatewayError('insufficient_credits', 'Insufficient credit balance', {
          requiredMicro: holdAmount.toString(),
          availableMicro: error.availableMicro.toString(),
        });
      }
      throw error;
    }
  }

  private async finalize(
    input: CompleteInput,
    provider: LlmProvider,
    completion: NormalizedCompletion,
    hold: { id: string; amountMicro: bigint },
    aborted: boolean,
  ): Promise<CompletionResult> {
    const costMicro = await (this.pricing
      ? this.pricing.costMicro(input.request.model, completion.usage, (usage) =>
          provider.estimateCostMicro(usage, input.request.model),
        )
      : Promise.resolve(provider.estimateCostMicro(completion.usage, input.request.model)));
    const marginBps = this.pricing
      ? await this.pricing.marginBps(input.request.model)
      : this.marginBps;
    const priceMicro = applyMargin(costMicro, marginBps);
    const chargedMicro = priceMicro > hold.amountMicro ? hold.amountMicro : priceMicro;

    try {
      await this.ledger.settle(hold.id, chargedMicro);
    } catch (error) {
      if (error instanceof InvalidHoldError) {
        throw new GatewayError('internal_error', 'Ledger settlement failed', {
          requestId: input.requestId,
        });
      }
      throw error;
    }

    metrics.increment('gateway_requests_total', {
      provider: provider.id,
      model: input.request.model,
      outcome: aborted ? 'aborted' : 'ok',
    });
    metrics.increment('gateway_charged_micro_total', { provider: provider.id }, Number(chargedMicro));
    metrics.increment('gateway_tokens_total', { provider: provider.id, kind: 'prompt' }, completion.usage.promptTokens);
    metrics.increment('gateway_tokens_total', { provider: provider.id, kind: 'completion' }, completion.usage.completionTokens);

    const shortfallMicro = priceMicro - chargedMicro;
    await this.recordOutcome(input, provider, completion, costMicro, chargedMicro, shortfallMicro, aborted);

    return {
      completion,
      chargedMicro,
      requestId: input.requestId,
      aborted,
      provider: provider.id,
    };
  }

  private async assertNotReplayed(requestId: string): Promise<void> {
    const existing = await this.db.pool.query(
      `SELECT 1 FROM usage_records WHERE request_id = $1`,
      [requestId],
    );
    if (existing.rows.length > 0) {
      throw new GatewayError('invalid_request', 'Duplicate request id', { requestId });
    }
  }

  private async estimatePrice(
    request: ChatCompletionRequest,
    provider: LlmProvider,
  ): Promise<bigint> {
    const promptTokens = estimatePromptTokens(request);
    const completionBudget = Math.min(request.max_tokens ?? 512, 8_192);
    const usage = { promptTokens, completionTokens: completionBudget };
    const fallback = (input: TokenUsage) => provider.estimateCostMicro(input, request.model);
    const cost = this.pricing
      ? await this.pricing.costMicro(request.model, usage, fallback)
      : fallback(usage);
    const marginBps = this.pricing ? await this.pricing.marginBps(request.model) : this.marginBps;
    return applyMargin(cost, marginBps);
  }

  /**
   * Usage row and audit row in one statement: a single round trip, and either both land or
   * neither does. `request_id` is unique, so a replay also fails here as a last line of defence.
   */
  private async recordOutcome(
    input: CompleteInput,
    provider: LlmProvider,
    completion: NormalizedCompletion,
    costMicro: bigint,
    chargedMicro: bigint,
    shortfallMicro: bigint,
    aborted: boolean,
  ): Promise<void> {
    const metadata = JSON.stringify({
      apiKeyId: input.apiKeyId,
      provider: provider.id,
      model: input.request.model,
      finishReason: completion.finishReason,
      chargedMicro: chargedMicro.toString(),
      ...(shortfallMicro > 0n ? { shortfallMicro: shortfallMicro.toString() } : {}),
    });

    try {
      await this.db.pool.query(
        `WITH usage AS (
           INSERT INTO usage_records
             (id, user_id, request_id, model, provider, prompt_tokens, completion_tokens,
              cost_micro, price_micro)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING 1
         ), audit AS (
           INSERT INTO audit_log (id, actor_id, action, target, metadata)
           VALUES ($10, $2, $11, $3, $12)
           RETURNING 1
         )
         SELECT 1 FROM usage, audit`,
        [
          `usage_${randomUUID()}`,
          input.userId,
          input.requestId,
          input.request.model,
          provider.id,
          completion.usage.promptTokens,
          completion.usage.completionTokens,
          costMicro.toString(),
          chargedMicro.toString(),
          `audit_${randomUUID()}`,
          aborted ? 'chat.completion.aborted' : 'chat.completion',
          metadata,
        ],
      );
    } catch (error) {
      console.error('outcome_record_insert_failed', {
        requestId: input.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new GatewayError('internal_error', 'Usage recording failed after settlement');
    }
  }
}
