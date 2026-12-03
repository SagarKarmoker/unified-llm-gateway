import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { microToUsd } from '@gateway/contracts';
import type { SqlClient } from '@gateway/ledger';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { DB_CLIENT } from '../tokens';
import { toMicro } from './query';

/** How many top-up invoices a user sees. Older history stays in the database, not in the UI. */
export const INVOICE_LIST_LIMIT = 50;

/**
 * Invoice history for the current session user. Deliberately selects a fixed column list: payment
 * intents sit next to `payment_events.raw_payload`, and no provider payload or secret may reach the
 * browser.
 */
@ApiTags('console')
@ApiCookieAuth('cookie')
@UseGuards(SessionGuard)
@Controller('console')
export class ConsoleInvoicesController {
  constructor(@Inject(DB_CLIENT) private readonly client: { pool: SqlClient }) {}

  @Get('invoices')
  @ApiOperation({ summary: 'Recent top-up invoices for the current user, newest first' })
  async invoices(@Req() request: SessionContext) {
    const result = await this.client.pool.query(
      `SELECT id, status, amount_micro, provider, external_id, created_at
         FROM payment_intents
        WHERE user_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2`,
      [request.user.id, INVOICE_LIST_LIMIT],
    );

    return {
      data: result.rows.map((row: any) => ({
        id: row.id,
        status: row.status,
        amountMicro: String(row.amount_micro),
        amountUsd: microToUsd(toMicro(row.amount_micro)),
        provider: row.provider,
        externalId: row.external_id ?? null,
        createdAt: row.created_at,
      })),
    };
  }
}
