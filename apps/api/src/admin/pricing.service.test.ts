import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PricingService } from './pricing.service';
import { DEFAULT_SETTINGS, SettingsService } from './settings.service';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('Settings/Pricing (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const settings = new SettingsService({ pool });
  const pricing = new PricingService({ pool }, settings);

  afterAll(async () => {
    // Leave the shared dev database in its default state.
    if (createdProviders.length) {
      await pool.query(`DELETE FROM providers WHERE id = ANY($1::text[])`, [createdProviders]);
    }
    await pool.query(`DELETE FROM platform_settings WHERE key = 'platform'`);
    settings['cached'] = null;
    await pool.end();
  });

  const createdProviders: string[] = [];

  async function createModelWithRule(rule: {
    marginBps: number;
    prompt: string;
    completion: string;
  }): Promise<string> {
    const providerId = `prov_${randomUUID().slice(0, 8)}`;
    createdProviders.push(providerId);
    const modelId = `priced/${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO providers (id, name, adapter) VALUES ($1, 'P', 'mock')`,
      [providerId],
    );
    await pool.query(`INSERT INTO models (id) VALUES ($1)`, [modelId]);
    await pool.query(
      `INSERT INTO model_routes (alias, provider_id, provider_model) VALUES ($1, $2, 'x')`,
      [modelId, providerId],
    );
    await pool.query(
      `INSERT INTO pricing_rules (id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k)
       VALUES ($1, $2, $3, $4, $5)`,
      [`price_${randomUUID()}`, modelId, rule.marginBps, rule.prompt, rule.completion],
    );
    return modelId;
  }

  describe('SettingsService', () => {
    it('returns defaults when nothing is stored', async () => {
      await pool.query(`DELETE FROM platform_settings WHERE key = 'platform'`);
      settings['cached'] = null;
      expect(await settings.get()).toEqual(DEFAULT_SETTINGS);
    });

    it('persists updates, audits them, and bypasses the cache', async () => {
      await settings.get();
      const updated = await settings.update({ rateLimitBurst: 5, marginBps: 1500 }, 'admin_1');
      expect(updated.rateLimitBurst).toBe(5);
      expect(updated.marginBps).toBe(1500);
      expect((await settings.get()).rateLimitBurst).toBe(5);

      const audit = await pool.query(
        `SELECT metadata FROM audit_log WHERE action = 'admin.settings' ORDER BY created_at DESC LIMIT 1`,
      );
      expect(audit.rows[0].metadata.rateLimitBurst).toBe(5);
    });

    it('rejects invalid values', async () => {
      await expect(settings.update({ marginBps: 99_999 }, 'admin_1')).rejects.toMatchObject({
        code: 'invalid_request',
      });
      await expect(settings.update({ minTopupMicro: 'abc' }, 'admin_1')).rejects.toMatchObject({
        code: 'invalid_request',
      });
    });
  });

  describe('PricingService', () => {
    it('uses the newest rule for cost and margin', async () => {
      const modelId = await createModelWithRule({ marginBps: 2000, prompt: '1000', completion: '2000' });
      const cost = await pricing.costMicro(
        modelId,
        { promptTokens: 1_000, completionTokens: 500 },
        () => 0n,
      );
      // 1000*1000 + 500*2000 = 2,000,000 micro-per-1k units -> /1000 = 2000 micro
      expect(cost).toBe(2_000n);
      expect(await pricing.marginBps(modelId)).toBe(2000);
    });

    it('falls back to the adapter estimate and platform margin', async () => {
      const unknown = `missing/${randomUUID().slice(0, 8)}`;
      const cost = await pricing.costMicro(
        unknown,
        { promptTokens: 10, completionTokens: 10 },
        () => 42n,
      );
      expect(cost).toBe(42n);
      expect(await pricing.marginBps(unknown)).toBe((await settings.get()).marginBps);
    });

    it('rounds up so the platform never under-charges', async () => {
      const modelId = await createModelWithRule({ marginBps: 0, prompt: '1', completion: '0' });
      const cost = await pricing.costMicro(
        modelId,
        { promptTokens: 1, completionTokens: 0 },
        () => 0n,
      );
      expect(cost).toBe(1n);
    });
  });
}
