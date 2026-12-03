import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { SqlClient } from '@gateway/ledger';
import { DB_CLIENT } from '../tokens';

interface Row {
  alias: string;
  context_window: number | null;
  provider_id: string;
  provider_name: string;
  margin_bps: number | null;
  cost_prompt_micro_per_1k: string | null;
  cost_completion_micro_per_1k: string | null;
}

/** cost per 1k tokens (micro-USD) -> USD per 1M tokens, with margin, as a fixed string. */
export function pricePer1M(costMicroPer1k: string | null, marginBps: number | null): string | null {
  if (costMicroPer1k === null) return null;
  const cost = BigInt(costMicroPer1k);
  const margin = BigInt(marginBps ?? 0);
  const priced = (cost * BigInt(10_000 + Number(margin))) / 10_000n;
  // priced is micro-USD per 1k tokens; USD per 1M = priced micro / 1e6 * 1000 = priced / 1000.
  return (Number(priced) / 1_000).toFixed(6);
}

@ApiTags('public')
@Controller('public')
export class PublicModelsController {
  constructor(@Inject(DB_CLIENT) private readonly db: { pool: SqlClient }) {}

  @Get('models')
  @Header('cache-control', 'public, max-age=30')
  @ApiOperation({ summary: 'Public model catalog (aliases, provider, context, list price)' })
  async list(): Promise<{
    object: 'list';
    data: {
      id: string;
      provider: { id: string; name: string };
      contextWindow: number | null;
      routes: number;
      pricing: {
        marginBps: number;
        promptUsdPer1M: string;
        completionUsdPer1M: string;
      } | null;
    }[];
  }> {
    const result = await this.db.pool.query(
      `SELECT m.id AS alias, m.context_window, p.id AS provider_id, p.name AS provider_name,
              pr.margin_bps, pr.cost_prompt_micro_per_1k, pr.cost_completion_micro_per_1k
         FROM models m
         JOIN model_routes r ON r.alias = m.id AND r.enabled = true
         JOIN providers p ON p.id = r.provider_id AND p.enabled = true
         LEFT JOIN LATERAL (
           SELECT margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k
             FROM pricing_rules x
            WHERE x.model_id = m.id AND x.effective_from <= now()
            ORDER BY x.effective_from DESC
            LIMIT 1
         ) pr ON true
        WHERE m.enabled = true
        ORDER BY m.id, r.priority, p.id`,
    );

    const byAlias = new Map<string, { row: Row; routes: number }>();
    for (const row of result.rows as Row[]) {
      const existing = byAlias.get(row.alias);
      if (existing) {
        existing.routes += 1;
        continue;
      }
      byAlias.set(row.alias, { row, routes: 1 });
    }

    return {
      object: 'list',
      data: [...byAlias.values()].map(({ row, routes }) => ({
        id: row.alias,
        provider: { id: row.provider_id, name: row.provider_name },
        contextWindow: row.context_window,
        routes,
        pricing:
          row.margin_bps === null
            ? null
            : {
                marginBps: row.margin_bps,
                promptUsdPer1M: pricePer1M(row.cost_prompt_micro_per_1k, row.margin_bps) ?? '0.000000',
                completionUsdPer1M:
                  pricePer1M(row.cost_completion_micro_per_1k, row.margin_bps) ?? '0.000000',
              },
      })),
    };
  }
}
