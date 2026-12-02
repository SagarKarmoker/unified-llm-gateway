import type { TokenUsage } from '@gateway/contracts';
import type { SqlClient } from '@gateway/ledger';
import type { SettingsService } from './settings.service';

export interface ModelPricing {
  readonly marginBps: number;
  readonly costPromptMicroPer1k: bigint;
  readonly costCompletionMicroPer1k: bigint;
  readonly ruleId: string;
}

/**
 * Per-model pricing from `pricing_rules` (append-only, latest rule wins), falling back to the
 * platform margin and the adapter's cost estimate when a model has no rule yet.
 */
export class PricingService {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly settings: SettingsService,
  ) {}

  async forModel(modelId: string): Promise<ModelPricing | null> {
    const result = await this.db.pool.query(
      `SELECT id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k
         FROM pricing_rules
        WHERE model_id = $1 AND effective_from <= now()
        ORDER BY effective_from DESC
        LIMIT 1`,
      [modelId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      ruleId: row.id,
      marginBps: Number(row.margin_bps),
      costPromptMicroPer1k: BigInt(row.cost_prompt_micro_per_1k),
      costCompletionMicroPer1k: BigInt(row.cost_completion_micro_per_1k),
    };
  }

  async hasRule(modelId: string): Promise<boolean> {
    return (await this.forModel(modelId)) !== null;
  }

  async marginBps(modelId: string): Promise<number> {
    const rule = await this.forModel(modelId);
    if (rule) return rule.marginBps;
    return (await this.settings.get()).marginBps;
  }

  async costMicro(
    modelId: string,
    usage: TokenUsage,
    fallback: (usage: TokenUsage) => bigint,
  ): Promise<bigint> {
    const rule = await this.forModel(modelId);
    if (!rule) return fallback(usage);
    const total =
      BigInt(usage.promptTokens) * rule.costPromptMicroPer1k +
      BigInt(usage.completionTokens) * rule.costCompletionMicroPer1k;
    // rates are per 1k tokens; round up so we never under-charge the platform
    return (total + 999n) / 1_000n;
  }
}
