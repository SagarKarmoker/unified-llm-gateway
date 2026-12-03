import { randomUUID } from 'node:crypto';
import {
  applyMargin,
  GatewayError,
  type ChatCompletionRequest,
  type NormalizedChunk,
  type NormalizedCompletion,
  type TokenUsage,
} from '@gateway/contracts';
import { InsufficientFundsError, InvalidHoldError, type ChargePort, type LedgerPort } from '@gateway/ledger';
import type { SqlClient } from '@gateway/ledger';
import { metrics } from '@gateway/observability';
import {
  estimateEmbeddingInputTokens,
  estimateMessagesTokens,
  estimateTokens,
  hasEmbeddings,
  type CircuitBreaker,
  type EmbeddingRequest,
  type EmbeddingsPort,
  type LlmProvider,
  type NormalizedEmbedding,
} from '@gateway/providers';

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

/** Same money path as `CompleteInput`, minus the completion half of the bill. */
export interface EmbedInput {
  readonly userId: string;
  readonly apiKeyId: string;
  readonly requestId: string;
  readonly request: EmbeddingRequest;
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

export interface EmbeddingResult {
  readonly embedding: NormalizedEmbedding;
  readonly chargedMicro: bigint;
  readonly requestId: string;
  readonly provider: string;
}

/** What one billable request cost, what was collected and what could not be collected. */
export interface BillingOutcome {
  /** Provider cost before margin. */
  readonly costMicro: bigint;
  /** Cost + margin: the full price of the request, always recorded in `usage_records`. */
  readonly priceMicro: bigint;
  /** Actually debited (hold settlement + collected overage). */
  readonly chargedMicro: bigint;
  /** `priceMicro - chargedMicro` when the balance could not cover the overage; flags review. */
  readonly shortfallMicro: bigint;
}

/** A provider that can embed: `LlmProvider` plus the optional embeddings port. */
type EmbeddingProvider = LlmProvider & EmbeddingsPort;

/**
 * Token estimates only size the initial hold; the provider's reported usage is what gets billed.
 * The heuristic lives in `@gateway/providers` so adapters and the gateway cannot drift apart.
 */
export { estimateTokens } from '@gateway/providers';

export function estimatePromptTokens(request: ChatCompletionRequest): number {
  return estimateMessagesTokens(request.messages);
}

/** Embeddings bill prompt tokens only; an empty input still reserves one token for the hold. */
export function estimateEmbedPromptTokens(request: EmbeddingRequest): number {
  return Math.max(1, estimateEmbeddingInputTokens(request.input));
}

/**
 * One billable request:
 *   duplicate check → candidate providers → hold → call (failover before first token)
 *   → settle → overage charge → usage record → audit.
 *
 * Money invariants: exactly one hold per request id, at most one charge per request id, no negative
 * balance, and a release when nothing was delivered.
 *
 * TD-7 overage policy (see `billRequest`): a hold is an estimate. When the settled price exceeds
 * it, the hold is settled in full and the difference is charged separately. If the balance cannot
 * cover the difference the affordable part is charged, the request still succeeds (the provider
 * was already paid), and the uncollected remainder is flagged in the audit row for review.
 */
export class GatewayService {
  constructor(
    private readonly ledger: LedgerPort & Partial<ChargePort>,
    private readonly registry: ProviderResolver,
    private readonly db: SqlClientProvider,
    private readonly marginBps: number,
    private readonly timeoutMs = 30_000,
    private readonly breaker?: CircuitBreaker,
    private readonly pricing?: PricingPort,
  ) {}

  async complete(input: CompleteInput): Promise<CompletionResult> {
    const candidates = this.candidatesFor(input.request.model);
    await this.assertPricing(candidates, input.request.model);
    const hold = await this.acquireHold(input, await this.estimatePrice(input.request, candidates[0]!));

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
   * Embeddings follow the same money path as `complete`: replay check → resolve providers →
   * pricing guard → hold → provider call → settle → usage record.
   *
   * Two deliberate differences: the hold is sized from prompt tokens with a zero completion
   * budget (there is nothing else to bill), and the capability check happens *before* the hold so
   * a model that cannot embed never reserves credit.
   */
  async embed(input: EmbedInput): Promise<EmbeddingResult> {
    const candidates = this.candidatesFor(input.request.model).filter(hasEmbeddings);
    if (candidates.length === 0) {
      throw new GatewayError(
        'model_not_allowed',
        `Model "${input.request.model}" does not support embeddings`,
        { model: input.request.model },
      );
    }
    await this.assertPricing(candidates, input.request.model);

    const hold = await this.acquireHold(
      input,
      await this.priceFor(
        input.request.model,
        { promptTokens: estimateEmbedPromptTokens(input.request), completionTokens: 0 },
        candidates[0]!,
      ),
    );

    const signal = input.signal
      ? AbortSignal.any([input.signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);

    const failures: string[] = [];
    for (const provider of candidates) {
      try {
        const embedding = await provider.embeddings(input.request, signal);
        this.breaker?.recordSuccess(provider.id);
        // Not awaited inside the try: a settlement failure must not fail over and bill twice.
        return this.finalizeEmbedding(input, provider, embedding, hold);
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
    const candidates = this.candidatesFor(input.request.model);
    await this.assertPricing(candidates, input.request.model);
    const hold = await this.acquireHold(input, await this.estimatePrice(input.request, candidates[0]!));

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

  private async acquireHold(
    input: { readonly userId: string; readonly requestId: string },
    holdAmount: bigint,
  ) {
    try {
      const hold = await this.ledger.hold({
        userId: input.userId,
        amountMicro: holdAmount,
        ref: input.requestId,
      });
      // The hold row is unique per (user, ref): a settled one means this request id already ran,
      // which replaces a separate usage_records pre-select on every request.
      if (hold.status === 'settled') {
        throw new GatewayError('invalid_request', 'Duplicate request id', {
          requestId: input.requestId,
        });
      }
      return hold;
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
    const charge = await this.billRequest({
      userId: input.userId,
      provider,
      modelId: input.request.model,
      usage: completion.usage,
      hold,
      requestId: input.requestId,
      outcome: aborted ? 'aborted' : 'ok',
    });

    await this.recordOutcome({
      userId: input.userId,
      apiKeyId: input.apiKeyId,
      requestId: input.requestId,
      model: input.request.model,
      provider,
      usage: completion.usage,
      ...charge,
      auditAction: aborted ? 'chat.completion.aborted' : 'chat.completion',
      metadata: { finishReason: completion.finishReason },
    });

    return {
      completion,
      chargedMicro: charge.chargedMicro,
      requestId: input.requestId,
      aborted,
      provider: provider.id,
    };
  }

  /**
   * Embeddings settle like a completion with `completionTokens: 0`: the provider reports prompt
   * tokens, the same price/margin/cap rules apply, and one usage row + one audit row are written.
   */
  private async finalizeEmbedding(
    input: EmbedInput,
    provider: EmbeddingProvider,
    embedding: NormalizedEmbedding,
    hold: { id: string; amountMicro: bigint },
  ): Promise<EmbeddingResult> {
    const usage: TokenUsage = {
      promptTokens: embedding.usage.promptTokens,
      completionTokens: 0,
    };
    const charge = await this.billRequest({
      userId: input.userId,
      provider,
      modelId: input.request.model,
      usage,
      hold,
      requestId: input.requestId,
      outcome: 'ok',
    });

    await this.recordOutcome({
      userId: input.userId,
      apiKeyId: input.apiKeyId,
      requestId: input.requestId,
      model: input.request.model,
      provider,
      usage,
      ...charge,
      auditAction: 'embeddings.create',
      metadata: {
        inputs: embedding.embeddings.length,
        dimensions: embedding.embeddings[0]?.length ?? 0,
      },
    });

    return {
      embedding,
      chargedMicro: charge.chargedMicro,
      requestId: input.requestId,
      provider: provider.id,
    };
  }

  /**
   * Settles the hold and collects any overage (TD-7).
   *
   * The old behaviour capped the charge at the hold, so an underestimated hold (short `max_tokens`,
   * a model that bills more than the estimate, a longer reply than budgeted) silently gave credit
   * away. Now:
   *   1. settle the hold for the part of the price it covers (releasing the rest if it over-covered);
   *   2. charge the difference against `available` with `ref = <requestId>:overage`, which is
   *      idempotent, so a retried request cannot debit the same overage twice;
   *   3. record the full price in `usage_records` and the collected/uncollected split in the audit
   *      row (the review marker) — a request is never under-reported, only under-collected;
   *   4. never overdraw: the charge takes at most the available balance and reports the shortfall.
   *
   * An uncovered shortfall is an operator task, not a client error: the provider already delivered.
   * The audit row carries `review: 'overage_uncovered'` + `shortfallMicro`, and the metrics below
   * make it alertable.
   */
  private async billRequest(params: {
    userId: string;
    provider: LlmProvider;
    modelId: string;
    usage: TokenUsage;
    hold: { id: string; amountMicro: bigint };
    requestId: string;
    outcome: 'ok' | 'aborted';
  }): Promise<BillingOutcome> {
    const { userId, provider, modelId, usage, hold, requestId, outcome } = params;
    const { costMicro, marginBps } = await this.costAndMargin(modelId, usage, provider);
    const priceMicro = applyMargin(costMicro, marginBps);
    const settledMicro = priceMicro > hold.amountMicro ? hold.amountMicro : priceMicro;

    try {
      await this.ledger.settle(hold.id, settledMicro);
    } catch (error) {
      if (error instanceof InvalidHoldError) {
        throw new GatewayError('internal_error', 'Ledger settlement failed', { requestId });
      }
      throw error;
    }

    let chargedMicro = settledMicro;
    let shortfallMicro = 0n;
    const overageMicro = priceMicro > settledMicro ? priceMicro - settledMicro : 0n;
    if (overageMicro > 0n) {
      const overage = await this.collectOverage({ userId, requestId, amountMicro: overageMicro });
      chargedMicro += overage.chargedMicro;
      shortfallMicro = overage.shortfallMicro;
      metrics.increment('gateway_overage_micro_total', { provider: provider.id }, Number(overage.chargedMicro));
      if (shortfallMicro > 0n) {
        metrics.increment(
          'gateway_overage_uncovered_micro_total',
          { provider: provider.id },
          Number(shortfallMicro),
        );
      }
    }

    metrics.increment('gateway_requests_total', { provider: provider.id, model: modelId, outcome });
    metrics.increment('gateway_charged_micro_total', { provider: provider.id }, Number(chargedMicro));
    metrics.increment('gateway_tokens_total', { provider: provider.id, kind: 'prompt' }, usage.promptTokens);
    metrics.increment('gateway_tokens_total', { provider: provider.id, kind: 'completion' }, usage.completionTokens);

    return { costMicro, priceMicro, chargedMicro, shortfallMicro };
  }

  /**
   * Debits the part of the price the hold did not cover. `allowPartial` turns a low balance into a
   * typed result instead of an exception; a transport failure is treated the same as an uncovered
   * shortfall so a finished request is still recorded rather than turned into a 500.
   */
  private async collectOverage(params: {
    userId: string;
    requestId: string;
    amountMicro: bigint;
  }): Promise<{ chargedMicro: bigint; shortfallMicro: bigint }> {
    const charge = this.ledger.charge;
    if (typeof charge !== 'function') {
      console.warn('ledger_overage_unsupported', {
        requestId: params.requestId,
        shortfallMicro: params.amountMicro.toString(),
      });
      return { chargedMicro: 0n, shortfallMicro: params.amountMicro };
    }

    try {
      const result = await charge.call(this.ledger, {
        userId: params.userId,
        amountMicro: params.amountMicro,
        reason: 'gateway.overage',
        ref: `${params.requestId}:overage`,
        allowPartial: true,
      });
      if (result.shortfallMicro > 0n) {
        console.warn('ledger_overage_uncovered', {
          requestId: params.requestId,
          requestedMicro: result.requestedMicro.toString(),
          chargedMicro: result.chargedMicro.toString(),
          shortfallMicro: result.shortfallMicro.toString(),
        });
      }
      return { chargedMicro: result.chargedMicro, shortfallMicro: result.shortfallMicro };
    } catch (error) {
      console.error('ledger_overage_failed', {
        requestId: params.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { chargedMicro: 0n, shortfallMicro: params.amountMicro };
    }
  }

  /** Pricing rule when one is configured, adapter estimate otherwise (ADR-0008). */
  private async costAndMargin(
    modelId: string,
    usage: TokenUsage,
    provider: LlmProvider,
  ): Promise<{ costMicro: bigint; marginBps: number }> {
    const fallback = (value: TokenUsage) => provider.estimateCostMicro(value, modelId);
    const costMicro = this.pricing
      ? await this.pricing.costMicro(modelId, usage, fallback)
      : fallback(usage);
    const marginBps = this.pricing ? await this.pricing.marginBps(modelId) : this.marginBps;
    return { costMicro, marginBps };
  }

  private async estimatePrice(
    request: ChatCompletionRequest,
    provider: LlmProvider,
  ): Promise<bigint> {
    const promptTokens = estimatePromptTokens(request);
    const completionBudget = Math.min(request.max_tokens ?? 512, 8_192);
    return this.priceFor(
      request.model,
      { promptTokens, completionTokens: completionBudget },
      provider,
    );
  }

  /** Shared by hold and settle so one usage shape cannot be priced two different ways. */
  private async priceFor(
    modelId: string,
    usage: TokenUsage,
    provider: LlmProvider,
  ): Promise<bigint> {
    const { costMicro, marginBps } = await this.costAndMargin(modelId, usage, provider);
    return applyMargin(costMicro, marginBps);
  }

  /**
   * Usage row and audit row in one statement: a single round trip, and either both land or
   * neither does. `request_id` is unique, so a replay also fails here as a last line of defence.
   */
  private async recordOutcome(params: {
    userId: string;
    apiKeyId: string;
    requestId: string;
    model: string;
    provider: LlmProvider;
    usage: TokenUsage;
    costMicro: bigint;
    priceMicro: bigint;
    chargedMicro: bigint;
    shortfallMicro: bigint;
    auditAction: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const { userId, apiKeyId, requestId, model, provider, usage } = params;
    const metadata = JSON.stringify({
      apiKeyId,
      provider: provider.id,
      model,
      priceMicro: params.priceMicro.toString(),
      chargedMicro: params.chargedMicro.toString(),
      ...(params.shortfallMicro > 0n
        ? { shortfallMicro: params.shortfallMicro.toString(), review: 'overage_uncovered' }
        : {}),
      ...(params.metadata ?? {}),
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
          userId,
          requestId,
          model,
          provider.id,
          usage.promptTokens,
          usage.completionTokens,
          params.costMicro.toString(),
          params.priceMicro.toString(),
          `audit_${randomUUID()}`,
          params.auditAction,
          metadata,
        ],
      );
    } catch (error) {
      console.error('outcome_record_insert_failed', {
        requestId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new GatewayError('internal_error', 'Usage recording failed after settlement');
    }
  }
}
