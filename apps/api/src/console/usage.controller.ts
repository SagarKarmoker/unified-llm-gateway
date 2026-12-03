import { Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { microToUsd } from '@gateway/contracts';
import type { SqlClient } from '@gateway/ledger';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { DB_CLIENT } from '../tokens';
import { DAILY_DEFAULT_DAYS, DAILY_MAX_DAYS, clampInt, parsePaging, toMicro, zeroFillDays } from './query';

@ApiTags('console')
@ApiCookieAuth('cookie')
@UseGuards(SessionGuard)
@Controller('console')
export class ConsoleUsageController {
  constructor(@Inject(DB_CLIENT) private readonly client: { pool: SqlClient }) {}

  @Get('usage')
  @ApiOperation({ summary: 'Paged usage records and lifetime totals' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size, clamped to 1..100 (default 20)' })
  @ApiQuery({ name: 'offset', required: false, description: 'Rows to skip (default 0)' })
  @ApiQuery({ name: 'model', required: false, description: 'Exact model alias filter' })
  async usage(
    @Req() request: SessionContext,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('model') model?: string,
  ) {
    const page = parsePaging(limit, offset);

    // Only ever a bound parameter, so an odd alias cannot change the statement shape.
    const filter: unknown[] = [request.user.id];
    let where = 'user_id = $1';
    const modelFilter = model?.trim();
    if (modelFilter) {
      filter.push(modelFilter);
      where += ` AND model = $${filter.length}`;
    }

    const recent = await this.client.pool.query(
      `SELECT id, request_id, model, provider, prompt_tokens, completion_tokens,
              cost_micro, price_micro, created_at
         FROM usage_records
        WHERE ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT $${filter.length + 1} OFFSET $${filter.length + 2}`,
      [...filter, page.limit, page.offset],
    );

    // Lifetime totals stay unfiltered: the console shows "all time" next to the filtered page.
    const totals = await this.client.pool.query(
      `SELECT COUNT(*)::int AS requests,
              COALESCE(SUM(cost_micro), 0) AS cost_micro,
              COALESCE(SUM(price_micro), 0) AS price_micro
         FROM usage_records
        WHERE user_id = $1`,
      [request.user.id],
    );

    const matching = await this.client.pool.query(
      `SELECT COUNT(*)::int AS total FROM usage_records WHERE ${where}`,
      filter,
    );

    const row = totals.rows[0] ?? { requests: 0, cost_micro: '0', price_micro: '0' };
    return {
      totals: {
        requests: row.requests,
        costUsd: microToUsd(toMicro(row.cost_micro)),
        chargedUsd: microToUsd(toMicro(row.price_micro)),
      },
      page: {
        limit: page.limit,
        offset: page.offset,
        total: Number(matching.rows[0]?.total ?? 0),
      },
      data: recent.rows.map((entry: any) => ({
        id: entry.id,
        requestId: entry.request_id,
        model: entry.model,
        provider: entry.provider,
        promptTokens: entry.prompt_tokens,
        completionTokens: entry.completion_tokens,
        costUsd: microToUsd(toMicro(entry.cost_micro)),
        chargedUsd: microToUsd(toMicro(entry.price_micro)),
        createdAt: entry.created_at,
      })),
    };
  }

  @Get('usage/daily')
  @ApiOperation({ summary: 'Daily request count and charge for a trailing window (UTC days)' })
  @ApiQuery({ name: 'days', required: false, description: 'Window length, clamped to 1..90 (default 30)' })
  async daily(@Req() request: SessionContext, @Query('days') days?: string) {
    const window = clampInt(days, DAILY_DEFAULT_DAYS, 1, DAILY_MAX_DAYS);

    const result = await this.client.pool.query(
      `SELECT to_char((created_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS requests,
              COALESCE(SUM(price_micro), 0) AS price_micro
         FROM usage_records
        WHERE user_id = $1
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') - make_interval(days => $2 - 1)) AT TIME ZONE 'UTC'
        GROUP BY 1
        ORDER BY 1`,
      [request.user.id, window],
    );

    return { data: zeroFillDays(result.rows, window) };
  }
}
