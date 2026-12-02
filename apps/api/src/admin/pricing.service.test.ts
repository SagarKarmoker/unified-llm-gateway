import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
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

  // TD-8b: the per-IP bucket used to be env-only; it is now a platform setting like the per-key one.
  describe('SettingsService per-IP limits', () => {
    async function reset(): Promise<void> {
      await pool.query(`DELETE FROM platform_settings WHERE key = 'platform'`);
      settings['cached'] = null;
    }

    // Leave the shared row empty so later suites still see the defaults.
    afterEach(reset);

    it('includes per-IP limits in the defaults', async () => {
      expect(DEFAULT_SETTINGS.rateLimitIpBurst).toBe(120);
      expect(DEFAULT_SETTINGS.rateLimitIpPerMinute).toBe(600);

      await reset();
      const value = await settings.get();
      expect(value.rateLimitIpBurst).toBe(120);
      expect(value.rateLimitIpPerMinute).toBe(600);
    });

    it('persists per-IP limits without disturbing the other knobs', async () => {
      await reset();
      const updated = await settings.update(
        { rateLimitIpBurst: 300, rateLimitIpPerMinute: 900 },
        'admin_ip',
      );
      expect(updated.rateLimitIpBurst).toBe(300);
      expect(updated.rateLimitIpPerMinute).toBe(900);
      expect(updated.rateLimitBurst).toBe(DEFAULT_SETTINGS.rateLimitBurst);
      expect(updated.rateLimitPerMinute).toBe(DEFAULT_SETTINGS.rateLimitPerMinute);
      expect(updated.marginBps).toBe(DEFAULT_SETTINGS.marginBps);

      const stored = await pool.query(
        `SELECT value FROM platform_settings WHERE key = 'platform'`,
      );
      expect(stored.rows[0].value.rateLimitIpBurst).toBe(300);
      expect(stored.rows[0].value.rateLimitIpPerMinute).toBe(900);

      // Cache is refreshed on write, so the change applies without a restart.
      expect((await settings.get()).rateLimitIpPerMinute).toBe(900);
    });

    it('accepts the documented upper bounds', async () => {
      await reset();
      const updated = await settings.update(
        { rateLimitIpBurst: 100_000, rateLimitIpPerMinute: 1_000_000 },
        'admin_ip',
      );
      expect(updated.rateLimitIpBurst).toBe(100_000);
      expect(updated.rateLimitIpPerMinute).toBe(1_000_000);
    });

    it('rejects out-of-range and non-integer per-IP limits', async () => {
      await reset();
      const invalid: Array<Partial<typeof DEFAULT_SETTINGS>> = [
        { rateLimitIpBurst: 0 },
        { rateLimitIpBurst: -1 },
        { rateLimitIpBurst: 100_001 },
        { rateLimitIpBurst: 12.5 },
        { rateLimitIpPerMinute: 0 },
        { rateLimitIpPerMinute: -600 },
        { rateLimitIpPerMinute: 1_000_001 },
        { rateLimitIpPerMinute: 99.9 },
        { rateLimitIpPerMinute: Number.NaN },
      ];
      for (const patch of invalid) {
        await expect(settings.update(patch, 'admin_ip')).rejects.toMatchObject({
          code: 'invalid_request',
        });
      }
      // A rejected write must not have persisted anything.
      const stored = await pool.query(
        `SELECT 1 FROM platform_settings WHERE key = 'platform'`,
      );
      expect(stored.rowCount).toBe(0);
    });

    it('falls back to the defaults for a row written before these fields existed', async () => {
      await reset();
      await pool.query(
        `INSERT INTO platform_settings (key, value) VALUES ('platform', $1::jsonb)`,
        [
          JSON.stringify({
            marginBps: 2500,
            rateLimitBurst: 7,
            rateLimitPerMinute: 42,
            minTopupMicro: '2000000',
          }),
        ],
      );
      settings['cached'] = null;

      const value = await settings.get();
      expect(value.rateLimitIpBurst).toBe(120);
      expect(value.rateLimitIpPerMinute).toBe(600);
      expect(value.marginBps).toBe(2500);
      expect(value.rateLimitBurst).toBe(7);
    });
  });
}
