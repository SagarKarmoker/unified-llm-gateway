import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  applyMargin,
  type ChatCompletionRequest,
  type GatewayError,
  type NormalizedChunk,
  type NormalizedCompletion,
  type TokenUsage,
} from '@gateway/contracts';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import {
  ProviderRegistry,
  type LlmProvider,
  type ProviderHealth,
} from '@gateway/providers';
import { GatewayService } from './gateway.service';

/**
 * Failure-mode drill for the money path. Both cases have to end with a correct ledger:
 *
 *  - dead before the first token → nothing was delivered, so the hold is released in full and the
 *    caller gets 502 (`provider_unavailable`);
 *  - dead after some tokens       → what reached the client is billed exactly once, the hold is
 *    settled (not released), and the 502 still reaches the caller instead of looking like success.
 *
 * Every case finishes with `checkInvariant`: credits − debits === available + reserved.
 */
loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;
const MARGIN_BPS = 1_000;

/** A provider that dies before producing anything: connect refused / 500 on the request line. */
class DeadProvider implements LlmProvider {
  readonly id = 'dead';
  supports(modelId: string): boolean {
    return modelId === 'dead/model';
  }
  mapModel(modelId: string): string {
    return modelId;
  }
  async chat(): Promise<NormalizedCompletion> {
    throw new Error('upstream exploded before the first token');
  }
  async *streamChat(): AsyncIterable<NormalizedChunk> {
    throw new Error('upstream exploded before the first token');
  }
  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: false, checkedAt: new Date().toISOString() };
  }
  estimateCostMicro(): bigint {
    return 1n;
  }
}

/** A provider that delivers two chunks and then drops the connection mid-stream. */
class MidStreamDropProvider implements LlmProvider {
  readonly id = 'drop';
  readonly deltas = ['partial ', 'answer'];
  supports(modelId: string): boolean {
    return modelId === 'drop/model';
  }
  mapModel(modelId: string): string {
    return modelId;
  }
  async chat(): Promise<NormalizedCompletion> {
    throw new Error('upstream exploded mid-stream');
  }
  async *streamChat(): AsyncIterable<NormalizedChunk> {
    for (const delta of this.deltas) {
      yield { id: 'cmpl_drop', delta, done: false };
    }
    throw new Error('socket hang up after 2 chunks');
  }
  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: false, checkedAt: new Date().toISOString() };
  }
  estimateCostMicro(usage: TokenUsage, _modelId: string): bigint {
    // Deterministic, so the expected charge can be recomputed in the test.
    return BigInt(usage.promptTokens + usage.completionTokens) * 2n;
  }
}

if (!url) {
  describe.skip('GatewayService failure modes (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 10 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const dropProvider = new MidStreamDropProvider();
  const registry = new ProviderRegistry().register(new DeadProvider()).register(dropProvider);
  const service = new GatewayService(ledger, registry, { pool }, MARGIN_BPS, 5_000);

  const userIds: string[] = [];
  const requestIds: string[] = [];

  const request: ChatCompletionRequest = {
    model: 'dead/model',
    messages: [{ role: 'user', content: 'does the ledger survive a dead upstream?' }],
    stream: false,
  };

  async function createFundedUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    userIds.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Gateway Failure Test', `${userId}@test.local`],
    );
    await ledger.credit({ userId, amountMicro: 1_000_000n, source: 'topup', ref: 'test_topup' });
    return userId;
  }

  function newRequestId(): string {
    const requestId = `req_fail_${randomUUID()}`;
    requestIds.push(requestId);
    return requestId;
  }

  async function entriesFor(userId: string) {
    const result = await pool.query(
      `SELECT kind, amount_micro, ref FROM ledger_entries WHERE user_id = $1 ORDER BY id`,
      [userId],
    );
    const rows = result.rows as { kind: string; amount_micro: string; ref: string }[];
    return {
      rows,
      of: (kind: string) => rows.filter((row) => row.kind === kind),
      total: (kind: string) =>
        rows.filter((row) => row.kind === kind).reduce((sum, row) => sum + BigInt(row.amount_micro), 0n),
    };
  }

  async function usageRows(requestId: string) {
    const result = await pool.query(
      `SELECT prompt_tokens, completion_tokens, cost_micro, price_micro
         FROM usage_records WHERE request_id = $1`,
      [requestId],
    );
    return result.rows;
  }

  afterAll(async () => {
    // audit_log has no user FK; usage_records, holds and entries go with the user cascade.
    if (requestIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE target = ANY($1::text[])`, [requestIds]);
    }
    if (userIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [userIds]);
    }
    await pool.end();
  });

  describe('GatewayService — provider fails before the first token', () => {
    it('releases the hold in full and surfaces 502 for a non-streaming call', async () => {
      const userId = await createFundedUser();
      const requestId = newRequestId();

      await expect(
        service.complete({ userId, apiKeyId: 'key_test', requestId, request }),
      ).rejects.toMatchObject({ code: 'provider_unavailable', httpStatus: 502 });

      const entries = await entriesFor(userId);
      // Nothing was delivered: no debit at all, and the whole reservation came back.
      expect(entries.of('debit')).toHaveLength(0);
      expect(entries.of('reserve')).toHaveLength(1);
      expect(entries.of('release')).toHaveLength(1);
      expect(entries.total('release')).toBe(entries.total('reserve'));

      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);

      // No usage row and no completion audit: a failed request is not a billed request.
      expect(await usageRows(requestId)).toHaveLength(0);
      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows).toHaveLength(0);

      const hold = await pool.query(`SELECT status FROM holds WHERE user_id = $1 AND ref = $2`, [
        userId,
        requestId,
      ]);
      expect(hold.rows[0].status).toBe('settled');
    });

    it('releases the hold in full and surfaces 502 for a streaming call', async () => {
      const userId = await createFundedUser();
      const requestId = newRequestId();
      const chunks: string[] = [];

      await expect(
        service.stream(
          { userId, apiKeyId: 'key_test', requestId, request: { ...request, stream: true } },
          (chunk) => chunks.push(chunk.delta),
        ),
      ).rejects.toMatchObject({ code: 'provider_unavailable', httpStatus: 502 });

      expect(chunks).toHaveLength(0);
      const entries = await entriesFor(userId);
      expect(entries.of('debit')).toHaveLength(0);
      expect(entries.total('release')).toBe(entries.total('reserve'));
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);
      expect(await usageRows(requestId)).toHaveLength(0);
    });
  });

  describe('GatewayService — provider fails after a partial stream', () => {
    it('charges the delivered tokens exactly once and surfaces 502', async () => {
      const userId = await createFundedUser();
      const requestId = newRequestId();
      const delivered: string[] = [];
      let failure: GatewayError | undefined;

      try {
        await service.stream(
          {
            userId,
            apiKeyId: 'key_test',
            requestId,
            request: { ...request, model: 'drop/model', stream: true },
          },
          (chunk) => delivered.push(chunk.delta),
        );
      } catch (error) {
        failure = error as GatewayError;
      }

      // The client keeps the tokens, and is told the stream failed: no silent success.
      expect(delivered.join('')).toBe('partial answer');
      expect(failure).toMatchObject({ code: 'provider_unavailable', httpStatus: 502 });

      const usage = await usageRows(requestId);
      expect(usage).toHaveLength(1);
      const usageRow = usage[0]!;
      expect(usageRow.prompt_tokens).toBeGreaterThan(0);
      expect(usageRow.completion_tokens).toBeGreaterThan(0);

      // Exactly one charge, equal to the price on the usage row and to the provider cost + margin.
      const entries = await entriesFor(userId);
      const debits = entries.of('debit');
      expect(debits).toHaveLength(1);
      const charged = BigInt(usageRow.price_micro as string);
      expect(charged).toBeGreaterThan(0n);
      expect(BigInt(debits[0]!.amount_micro)).toBe(charged);
      expect(charged).toBe(
        applyMargin(
          dropProvider.estimateCostMicro({
            promptTokens: usageRow.prompt_tokens as number,
            completionTokens: usageRow.completion_tokens as number,
          }, 'drop/model'),
          MARGIN_BPS,
        ),
      );

      // The hold was settled, not released twice: reserve === debit + release.
      expect(entries.of('reserve')).toHaveLength(1);
      expect(entries.of('release')).toHaveLength(1);
      expect(entries.total('debit') + entries.total('release')).toBe(entries.total('reserve'));

      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n - charged,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);

      // One audit row, and it says the request failed upstream rather than finished cleanly.
      const audit = await pool.query(`SELECT action, metadata FROM audit_log WHERE target = $1`, [
        requestId,
      ]);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].action).toBe('chat.completion');
      expect(audit.rows[0].metadata.finishReason).toBe('error');
      expect(audit.rows[0].metadata.chargedMicro).toBe(charged.toString());
    });
  });
}
