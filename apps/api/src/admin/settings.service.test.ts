import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, envSettingOverrides, SettingsService } from './settings.service';

interface Query {
  readonly sql: string;
  readonly params?: unknown[];
}

/** Stands in for the pool so the suite never touches the shared `platform_settings` row. */
function fakeDb(stored?: Partial<typeof DEFAULT_SETTINGS>) {
  const queries: Query[] = [];
  const rows = stored === undefined ? [] : [{ value: stored }];
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params });
      return { rows: sql.trimStart().startsWith('SELECT') ? rows : [], rowCount: 1 };
    },
  };
  return { db: { pool } as never, queries };
}

describe('envSettingOverrides', () => {
  it('returns nothing when the environment is empty', () => {
    expect(envSettingOverrides({})).toEqual({});
  });

  it('reads the admin, IPN and replay-window overrides', () => {
    expect(
      envSettingOverrides({
        RATE_LIMIT_ADMIN_BURST: '10',
        RATE_LIMIT_ADMIN_PER_MINUTE: '40',
        RATE_LIMIT_IPN_BURST: '5',
        RATE_LIMIT_IPN_PER_MINUTE: '20',
        IPN_MAX_AGE_SECONDS: '0',
      }),
    ).toEqual({
      rateLimitAdminBurst: 10,
      rateLimitAdminPerMinute: 40,
      rateLimitIpnBurst: 5,
      rateLimitIpnPerMinute: 20,
      ipnMaxAgeSeconds: 0,
    });
  });

  it('ignores invalid or out-of-range values instead of clamping them', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      envSettingOverrides({
        RATE_LIMIT_ADMIN_BURST: '0',
        RATE_LIMIT_ADMIN_PER_MINUTE: 'many',
        RATE_LIMIT_IPN_BURST: '12.5',
        RATE_LIMIT_IPN_PER_MINUTE: '  ',
        IPN_MAX_AGE_SECONDS: '999999',
      }),
    ).toEqual({});
    expect(warn).toHaveBeenCalledTimes(4); // the blank value is simply unset
    warn.mockRestore();
  });
});

describe('SettingsService defaults (TD-20, TD-25, TD-31)', () => {
  it('ships safe defaults for the new knobs', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      rateLimitAdminBurst: 30,
      rateLimitAdminPerMinute: 120,
      rateLimitIpnBurst: 30,
      rateLimitIpnPerMinute: 60,
      ipnMaxAgeSeconds: 3_600,
    });
  });

  it('returns the defaults when nothing is stored', async () => {
    const { db } = fakeDb();
    expect(await new SettingsService(db, {}).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('uses env overrides as defaults', async () => {
    const { db } = fakeDb();
    const settings = new SettingsService(db, {
      RATE_LIMIT_ADMIN_BURST: '7',
      IPN_MAX_AGE_SECONDS: '0',
    });

    expect(await settings.get()).toMatchObject({
      rateLimitAdminBurst: 7,
      rateLimitAdminPerMinute: DEFAULT_SETTINGS.rateLimitAdminPerMinute,
      ipnMaxAgeSeconds: 0,
    });
  });

  it('lets the stored row win over an env override', async () => {
    const { db } = fakeDb({ rateLimitAdminBurst: 12, ipnMaxAgeSeconds: 900 });
    const settings = new SettingsService(db, { RATE_LIMIT_ADMIN_BURST: '7', IPN_MAX_AGE_SECONDS: '0' });

    expect(await settings.get()).toMatchObject({ rateLimitAdminBurst: 12, ipnMaxAgeSeconds: 900 });
  });

  it('falls back to defaults for a row written before these keys existed', async () => {
    const { db } = fakeDb({ marginBps: 1500 });
    expect(await new SettingsService(db, {}).get()).toMatchObject({
      marginBps: 1500,
      rateLimitAdminBurst: 30,
      rateLimitAdminPerMinute: 120,
      rateLimitIpnBurst: 30,
      rateLimitIpnPerMinute: 60,
      ipnMaxAgeSeconds: 3_600,
    });
  });
});

describe('SettingsService.update for the new knobs', () => {
  it('persists the patch with an audit row', async () => {
    const { db, queries } = fakeDb();
    const settings = new SettingsService(db, {});

    const updated = await settings.update(
      { rateLimitAdminBurst: 45, rateLimitAdminPerMinute: 200, rateLimitIpnBurst: 10, rateLimitIpnPerMinute: 20, ipnMaxAgeSeconds: 600 },
      'admin_1',
    );

    expect(updated).toMatchObject({
      rateLimitAdminBurst: 45,
      rateLimitAdminPerMinute: 200,
      rateLimitIpnBurst: 10,
      rateLimitIpnPerMinute: 20,
      ipnMaxAgeSeconds: 600,
      // Untouched knobs keep their defaults.
      rateLimitBurst: DEFAULT_SETTINGS.rateLimitBurst,
      marginBps: DEFAULT_SETTINGS.marginBps,
    });

    const write = queries.find((query) => query.sql.includes('INSERT INTO platform_settings'));
    expect(JSON.parse(String(write?.params?.[0]))).toMatchObject({
      rateLimitAdminBurst: 45,
      ipnMaxAgeSeconds: 600,
    });
    expect(queries.some((query) => query.sql.includes('admin.settings'))).toBe(true);
  });

  it('accepts 0 for the replay window (disabled)', async () => {
    const { db } = fakeDb();
    const settings = new SettingsService(db, {});
    expect((await settings.update({ ipnMaxAgeSeconds: 0 }, 'admin_1')).ipnMaxAgeSeconds).toBe(0);
  });

  it('rejects out-of-range admin, IPN and window values', async () => {
    const { db, queries } = fakeDb();
    const settings = new SettingsService(db, {});
    const invalid: Partial<typeof DEFAULT_SETTINGS>[] = [
      { rateLimitAdminBurst: 0 },
      { rateLimitAdminBurst: 100_001 },
      { rateLimitAdminPerMinute: 0 },
      { rateLimitAdminPerMinute: 1_000_001 },
      { rateLimitIpnBurst: 12.5 },
      { rateLimitIpnPerMinute: -1 },
      { ipnMaxAgeSeconds: -1 },
      { ipnMaxAgeSeconds: 86_401 },
      { ipnMaxAgeSeconds: 1.5 },
    ];

    for (const patch of invalid) {
      await expect(settings.update(patch, 'admin_1')).rejects.toMatchObject({
        code: 'invalid_request',
      });
    }
    // Nothing was written for any rejected patch.
    expect(queries.some((query) => query.sql.includes('INSERT INTO platform_settings'))).toBe(false);
  });
});
