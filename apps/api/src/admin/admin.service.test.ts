import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { AdminService } from './admin.service';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('AdminService (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const admin = new AdminService({ pool }, ledger);

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Admin Test', `${userId}@test.local`],
    );
    return userId;
  }

  afterAll(async () => {
    await pool.end();
  });

  describe('AdminService', () => {
    it('registers providers and rejects duplicates', async () => {
      const id = `prov_${randomUUID().slice(0, 8)}`;
      const created = await admin.createProvider({ id, name: 'Test', adapter: 'mock', priority: 10 });
      expect(created.id).toBe(id);
      expect(created.enabled).toBe(true);

      await expect(
        admin.createProvider({ id, name: 'Dup', adapter: 'mock' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });
    });

    it('creates model aliases and validates the provider', async () => {
      const providerId = `prov_${randomUUID().slice(0, 8)}`;
      await admin.createProvider({ id: providerId, name: 'Test', adapter: 'mock' });
      const modelId = `alias/${randomUUID().slice(0, 8)}`;

      const model = await admin.createModel({
        id: modelId,
        providerId,
        providerModel: 'upstream-model',
        contextWindow: 8_192,
      });
      expect(model.providerId).toBe(providerId);
      expect(model.enabled).toBe(true);

      await expect(
        admin.createModel({ id: `x/${randomUUID()}`, providerId: 'nope', providerModel: 'x' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });

      const disabled = await admin.updateModel(modelId, { enabled: false });
      expect(disabled.enabled).toBe(false);
    });

    it('appends pricing rules instead of mutating history', async () => {
      const providerId = `prov_${randomUUID().slice(0, 8)}`;
      await admin.createProvider({ id: providerId, name: 'Test', adapter: 'mock' });
      const modelId = `price/${randomUUID().slice(0, 8)}`;
      await admin.createModel({ id: modelId, providerId, providerModel: 'x' });

      await admin.createPricingRule('admin_1', {
        modelId,
        marginBps: 1000,
        costPromptMicroPer1k: '1000',
        costCompletionMicroPer1k: '2000',
      });
      await admin.createPricingRule('admin_1', {
        modelId,
        marginBps: 1500,
        costPromptMicroPer1k: '1200',
        costCompletionMicroPer1k: '2400',
      });

      const history = await admin.listPricing(modelId);
      expect(history.data).toHaveLength(2);
      expect(new Set(history.data.map((rule) => rule.marginBps))).toEqual(new Set([1000, 1500]));
    });

    it('credits, debits and never double-applies an adjustment ref', async () => {
      const userId = await createUser();
      const adminId = await createUser();
      const ref = `adj_${randomUUID()}`;

      const credited = await admin.adjust(adminId, userId, {
        amountMicro: '5000000',
        reason: 'goodwill',
        ref,
      });
      expect(credited.balance.availableMicro).toBe('5000000');

      await admin.adjust(adminId, userId, { amountMicro: '5000000', reason: 'replay', ref });
      expect((await ledger.balance(userId)).availableMicro).toBe(5_000_000n);

      const debited = await admin.adjust(adminId, userId, {
        amountMicro: '-2000000',
        reason: 'clawback',
      });
      expect(debited.balance.availableMicro).toBe('3000000');

      const audits = await pool.query(
        `SELECT action, actor_id FROM audit_log WHERE target = $1 ORDER BY created_at`,
        [userId],
      );
      expect(audits.rows.map((row) => row.action)).toEqual(['admin.credit', 'admin.debit']);
      expect(audits.rows[0].actor_id).toBe(adminId);
    });

    it('refuses to debit more than the balance', async () => {
      const userId = await createUser();
      const adminId = await createUser();
      await expect(
        admin.adjust(adminId, userId, { amountMicro: '-100', reason: 'overspend' }),
      ).rejects.toThrow(/Insufficient funds/);
      expect((await ledger.balance(userId)).availableMicro).toBe(0n);
    });

    it('exposes ledger history and platform counters', async () => {
      const userId = await createUser();
      const adminId = await createUser();
      await admin.adjust(adminId, userId, { amountMicro: '1000', reason: 'seed' });

      const view = await admin.userLedger(userId);
      expect(view.balance.availableMicro).toBe('1000');
      expect(view.entries.length).toBeGreaterThan(0);

      const overview = await admin.overview();
      expect(overview.users).toBeGreaterThan(0);
      expect(Number(overview.chargedMicro)).toBeGreaterThanOrEqual(0);
    });
  });
}
