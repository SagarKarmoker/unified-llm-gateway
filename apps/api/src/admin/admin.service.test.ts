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
  const invalidated: string[] = [];
  const admin = new AdminService({ pool }, ledger, {
    invalidateUser: (userId) => invalidated.push(userId),
  });

  const createdProviders: string[] = [];
  const createdUsers: string[] = [];

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Admin Test', `${userId}@test.local`],
    );
    createdUsers.push(userId);
    return userId;
  }

  afterAll(async () => {
    // Providers cascade models and pricing rules; keep the shared catalog clean.
    if (createdProviders.length) {
      await pool.query(`DELETE FROM providers WHERE id = ANY($1::text[])`, [createdProviders]);
    }
    if (createdUsers.length) {
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [createdUsers]);
    }
    await pool.end();
  });

  describe('AdminService', () => {
    it('registers providers and rejects duplicates', async () => {
      const id = `prov_${randomUUID().slice(0, 8)}`;
      const created = await admin.createProvider({ id, name: 'Test', adapter: 'mock', priority: 10 });
      createdProviders.push(id);
      expect(created.id).toBe(id);
      expect(created.enabled).toBe(true);

      await expect(
        admin.createProvider({ id, name: 'Dup', adapter: 'mock' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });
    });

    it('creates model aliases, routes and validates the provider', async () => {
      const providerId = `prov_${randomUUID().slice(0, 8)}`;
      await admin.createProvider({ id: providerId, name: 'Test', adapter: 'mock' });
      createdProviders.push(providerId);
      const modelId = `alias/${randomUUID().slice(0, 8)}`;

      const model = await admin.createModel({ id: modelId, contextWindow: 8_192 });
      expect(model.enabled).toBe(true);
      expect(model.routes).toEqual([]);

      const route = await admin.addRoute(modelId, {
        providerId,
        providerModel: 'upstream-model',
        priority: 10,
      });
      expect(route).toMatchObject({ providerId, providerModel: 'upstream-model', priority: 10 });

      const listed = await admin.listModels();
      const found = listed.data.find((entry) => entry.id === modelId);
      expect(found?.routes).toHaveLength(1);

      await expect(
        admin.addRoute(modelId, { providerId: 'nope', providerModel: 'x' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });

      await admin.removeRoute(modelId, providerId);
      const after = await admin.listModels();
      expect(after.data.find((entry) => entry.id === modelId)?.routes).toHaveLength(0);

      const disabled = await admin.updateModel(modelId, { enabled: false });
      expect(disabled.enabled).toBe(false);
    });

    it('appends pricing rules instead of mutating history', async () => {
      const providerId = `prov_${randomUUID().slice(0, 8)}`;
      await admin.createProvider({ id: providerId, name: 'Test', adapter: 'mock' });
      createdProviders.push(providerId);
      const modelId = `price/${randomUUID().slice(0, 8)}`;
      await admin.createModel({ id: modelId });
      await admin.addRoute(modelId, { providerId, providerModel: 'x' });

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

    it('lists users with balance, activity and a working search', async () => {
      const userId = await createUser();
      const adminId = await createUser();
      await admin.adjust(adminId, userId, { amountMicro: '4200', reason: 'seed' });

      const page = await admin.listUsers({ query: userId });
      expect(page.total).toBe(1);
      expect(page.data[0]).toMatchObject({
        id: userId,
        role: 'user',
        disabled: false,
        activeKeys: 0,
        balance: { availableMicro: '4200' },
      });
      expect(page.data[0]!.chargedMicro).toBe('0');
    });

    it('disables an account, evicts key cache and audits', async () => {
      const userId = await createUser();
      const actorId = await createUser();
      await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [actorId]);
      await pool.query(
        `INSERT INTO session (id, expires_at, token, user_id, created_at, updated_at)
         VALUES ($1, now() + interval '1 day', $2, $3, now(), now())`,
        [`sess_${userId}`, `tok_${userId}`, userId],
      );

      const result = await admin.updateUser(actorId, userId, {
        disabled: true,
        reason: 'chargeback investigation',
      });
      expect(result.changed).toBe(true);
      expect(result.user).toMatchObject({ disabled: true, disabledReason: 'chargeback investigation' });

      // Sessions are kept so the guard can say "disabled" instead of "session expired".
      const sessions = await pool.query(`SELECT id FROM session WHERE user_id = $1`, [userId]);
      expect(sessions.rows).toHaveLength(1);
      expect(invalidated).toContain(userId);

      const audit = await pool.query(
        `SELECT metadata FROM audit_log WHERE action = 'admin.user.update' AND target = $1
          ORDER BY created_at DESC LIMIT 1`,
        [userId],
      );
      expect(audit.rows[0]?.metadata).toMatchObject({ disabled: { to: true } });

      const enabled = await admin.updateUser(actorId, userId, { disabled: false });
      expect(enabled.user.disabled).toBe(false);
    });

    it('refuses to disable or demote the acting admin', async () => {
      const actorId = await createUser();
      await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [actorId]);

      await expect(admin.updateUser(actorId, actorId, { disabled: true })).rejects.toThrow(
        /cannot disable or demote your own account/i,
      );
      await expect(admin.updateUser(actorId, actorId, { role: 'user' })).rejects.toThrow(
        /cannot disable or demote your own account/i,
      );
    });

    it('never removes the last enabled admin', async () => {
      const lastAdmin = await createUser();
      const actor = await createUser();
      await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [lastAdmin]);
      // Temporarily park the other admins so "last admin" is provable, then restore them even if
      // an assertion fails. The shared dev database must not lose its owner account.
      const parked = await pool.query(
        `SELECT id FROM "user" WHERE role = 'admin' AND id <> $1`,
        [lastAdmin],
      );
      const parkedIds: string[] = parked.rows.map((row) => row.id);
      await pool.query(`UPDATE "user" SET role = 'user' WHERE id = ANY($1::text[])`, [parkedIds]);

      try {
        await expect(admin.updateUser(actor, lastAdmin, { role: 'user' })).rejects.toThrow(
          /at least one enabled admin/i,
        );
        await expect(admin.updateUser(actor, lastAdmin, { disabled: true })).rejects.toThrow(
          /at least one enabled admin/i,
        );
      } finally {
        if (parkedIds.length > 0) {
          await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = ANY($1::text[])`, [
            parkedIds,
          ]);
        }
      }
    });

    it('promotes a user and revokes their sessions on demand', async () => {
      const userId = await createUser();
      const actorId = await createUser();
      await pool.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [actorId]);
      await pool.query(
        `INSERT INTO session (id, expires_at, token, user_id, created_at, updated_at)
         VALUES ($1, now() + interval '1 day', $2, $3, now(), now())`,
        [`sess_${userId}`, `tok_${userId}`, userId],
      );

      const promoted = await admin.updateUser(actorId, userId, { role: 'admin' });
      expect(promoted.user.role).toBe('admin');

      const revoked = await admin.revokeUserSessions(actorId, userId);
      expect(revoked.revoked).toBe(1);
      expect((await admin.userDetail(userId)).sessions).toHaveLength(0);
    });
  });
}
