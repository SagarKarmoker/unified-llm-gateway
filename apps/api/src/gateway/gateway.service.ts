import { randomUUID } from 'node:crypto';
import { applyMargin, GatewayError, type ChatCompletionRequest, type NormalizedCompletion } from '@gateway/contracts';
import { InsufficientFundsError, InvalidHoldError, type LedgerPort } from '@gateway/ledger';
import type { LlmProvider, ProviderRegistry } from '@gateway/providers';
import type { SqlClient } from '@gateway/ledger';

export interface SqlClientProvider {
  readonly pool: SqlClient;
}

export interface CompleteInput {
  readonly userId: string;
  readonly apiKeyId: string;
  readonly requestId: string;
  readonly request: ChatCompletionRequest;
}

export interface CompletionResult {
  readonly completion: NormalizedCompletion;
  readonly chargedMicro: bigint;
  readonly requestId: string;
}

/** Rough token estimate used only to size the initial hold. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Orchestrates one billable request:
 *   duplicate check → resolve provider → hold → call → settle → usage record → audit.
 *
 * The hold is sized from prompt tokens plus the requested completion budget, then settled
 * against real usage. If the real charge would exceed the hold (under-estimate), the charge is
 * capped at the reserved amount and the shortfall is recorded — see TD-7.
 */
export class GatewayService {
  constructor(
    private readonly ledger: LedgerPort,
    private readonly registry: ProviderRegistry,
    private readonly db: SqlClientProvider,
    private readonly marginBps: number,
    private readonly timeoutMs = 30_000,
  ) {}

  async complete(input: CompleteInput): Promise<CompletionResult> {
    await this.assertNotReplayed(input.requestId);

    const provider = this.registry.resolve(input.request.model);
    const holdAmount = this.estimatePrice(input.request, provider);

    let hold;
    try {
      hold = await this.ledger.hold({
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

    let completion: NormalizedCompletion;
    try {
      completion = await provider.chat(input.request, AbortSignal.timeout(this.timeoutMs));
    } catch (error) {
      // Release everything: the caller is not charged for a failed call.
      await this.ledger.settle(hold.id, 0n);
      throw new GatewayError('provider_unavailable', 'Upstream provider failed', {
        provider: provider.id,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }

    const costMicro = provider.estimateCostMicro(completion.usage, input.request.model);
    const priceMicro = applyMargin(costMicro, this.marginBps);
    const chargedMicro = priceMicro > hold.amountMicro ? hold.amountMicro : priceMicro;

    try {
      await this.ledger.settle(hold.id, chargedMicro);
    } catch (error) {
      if (error instanceof InvalidHoldError) {
        throw new GatewayError('internal_error', 'Ledger settlement failed', {
          holdId: hold.id,
        });
      }
      throw error;
    }

    const shortfallMicro = priceMicro - chargedMicro;
    await this.recordUsage(input, provider, completion, costMicro, chargedMicro, shortfallMicro);
    await this.recordAudit(input, provider, chargedMicro, shortfallMicro);

    return { completion, chargedMicro, requestId: input.requestId };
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

  private estimatePrice(request: ChatCompletionRequest, provider: LlmProvider): bigint {
    const promptTokens = request.messages.reduce(
      (total, message) => total + estimateTokens(message.content),
      0,
    );
    const completionBudget = Math.min(request.max_tokens ?? 512, 8_192);
    const cost = provider.estimateCostMicro(
      { promptTokens, completionTokens: completionBudget },
      request.model,
    );
    return applyMargin(cost, this.marginBps);
  }

  private async recordUsage(
    input: CompleteInput,
    provider: LlmProvider,
    completion: NormalizedCompletion,
    costMicro: bigint,
    chargedMicro: bigint,
    shortfallMicro: bigint,
  ): Promise<void> {
    try {
      await this.db.pool.query(
        `INSERT INTO usage_records
           (id, user_id, request_id, model, provider, prompt_tokens, completion_tokens,
            cost_micro, price_micro)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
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
        ],
      );
    } catch (error) {
      // Money already moved; surface the inconsistency instead of hiding it.
      console.error('usage_record_insert_failed', {
        requestId: input.requestId,
        shortfallMicro: shortfallMicro.toString(),
        error: error instanceof Error ? error.message : String(error),
      });
      throw new GatewayError('internal_error', 'Usage recording failed after settlement');
    }
  }

  private async recordAudit(
    input: CompleteInput,
    provider: LlmProvider,
    chargedMicro: bigint,
    shortfallMicro: bigint,
  ): Promise<void> {
    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        `audit_${randomUUID()}`,
        input.userId,
        'chat.completion',
        input.requestId,
        JSON.stringify({
          apiKeyId: input.apiKeyId,
          provider: provider.id,
          model: input.request.model,
          chargedMicro: chargedMicro.toString(),
          ...(shortfallMicro > 0n ? { shortfallMicro: shortfallMicro.toString() } : {}),
        }),
      ],
    );
  }
}
