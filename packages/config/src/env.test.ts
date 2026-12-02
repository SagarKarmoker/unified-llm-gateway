import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgres://gateway:gateway@localhost:5432/gateway',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadEnv', () => {
  it('applies defaults for optional values', () => {
    const env = loadEnv({ ...base });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.GATEWAY_MARGIN_BPS).toBe(1000);
    expect(env.NOWPAYMENTS_API_KEY).toBeUndefined();
  });

  it('treats empty dotenv placeholders as unset', () => {
    const env = loadEnv({ ...base, NOWPAYMENTS_API_KEY: '', NOWPAYMENTS_IPN_SECRET: '  ' });
    expect(env.NOWPAYMENTS_API_KEY).toBeUndefined();
    expect(env.NOWPAYMENTS_IPN_SECRET).toBeUndefined();
  });

  it('defaults the mock IPN secret when the placeholder is empty', () => {
    const env = loadEnv({ ...base, MOCK_IPN_SECRET: '', NOWPAYMENTS_IPN_URL: '' });
    expect(env.MOCK_IPN_SECRET).toBe('mock-ipn-secret');
    expect(env.NOWPAYMENTS_IPN_URL).toBeUndefined();
  });

  it('coerces numeric strings', () => {
    const env = loadEnv({ ...base, PORT: '8080', GATEWAY_MARGIN_BPS: '1500' });
    expect(env.PORT).toBe(8080);
    expect(env.GATEWAY_MARGIN_BPS).toBe(1500);
  });

  it('rejects a missing database url', () => {
    expect(() => loadEnv({ REDIS_URL: base.REDIS_URL })).toThrow(EnvValidationError);
  });

  it('rejects a non-url database url', () => {
    expect(() => loadEnv({ ...base, DATABASE_URL: 'not-a-url' })).toThrow(/DATABASE_URL/);
  });

  it('rejects out-of-range margin', () => {
    expect(() => loadEnv({ ...base, GATEWAY_MARGIN_BPS: '20000' })).toThrow(/GATEWAY_MARGIN_BPS/);
  });

  it('does not silently pass an unknown NODE_ENV', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'staging' })).toThrow(EnvValidationError);
  });
});
