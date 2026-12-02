import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { microToUsd } from '@gateway/contracts';
import type { SqlClient } from '@gateway/ledger';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { DB_CLIENT } from '../tokens';

@ApiTags('console')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('console')
export class ConsoleUsageController {
  constructor(@Inject(DB_CLIENT) private readonly client: { pool: SqlClient }) {}

  @Get('usage')
  @ApiOperation({ summary: 'Recent usage records and lifetime totals' })
  async usage(@Req() request: SessionContext) {
    const recent = await this.client.pool.query(
      `SELECT id, request_id, model, provider, prompt_tokens, completion_tokens,
              cost_micro, price_micro, created_at
         FROM usage_records
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 50`,
      [request.user.id],
    );

    const totals = await this.client.pool.query(
      `SELECT COUNT(*)::int AS requests,
              COALESCE(SUM(cost_micro), 0) AS cost_micro,
              COALESCE(SUM(price_micro), 0) AS price_micro
         FROM usage_records
        WHERE user_id = $1`,
      [request.user.id],
    );

    const row = totals.rows[0] ?? { requests: 0, cost_micro: '0', price_micro: '0' };
    return {
      totals: {
        requests: row.requests,
        costUsd: microToUsd(BigInt(row.cost_micro)),
        chargedUsd: microToUsd(BigInt(row.price_micro)),
      },
      data: recent.rows.map((entry: any) => ({
        id: entry.id,
        requestId: entry.request_id,
        model: entry.model,
        provider: entry.provider,
        promptTokens: entry.prompt_tokens,
        completionTokens: entry.completion_tokens,
        costUsd: microToUsd(BigInt(entry.cost_micro)),
        chargedUsd: microToUsd(BigInt(entry.price_micro)),
        createdAt: entry.created_at,
      })),
    };
  }
}
