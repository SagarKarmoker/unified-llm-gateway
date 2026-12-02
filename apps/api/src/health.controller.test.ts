import { describe, expect, it } from 'vitest';
import { loadEnv, type Env } from '@gateway/config';
import type { PaymentProviderPort } from '@gateway/payments';
import { HealthController } from './health.controller';

const baseEnv = loadEnv({
  DATABASE_URL: 'postgres://gateway:gateway@localhost:54320/gateway',
  REDIS_URL: 'redis://localhost:63790',
});

function envWith(overrides: Partial<Env> = {}): Env {
  return { ...baseEnv, ...overrides };
}

function paymentProvider(environment?: 'mock' | 'sandbox' | 'live'): PaymentProviderPort {
  return {
    id: 'mock',
    ...(environment ? { environment } : {}),
  } as unknown as PaymentProviderPort;
}

describe('HealthController', () => {
  it('healthz reports liveness with an uptime in whole seconds', () => {
    const controller = new HealthController(envWith(), paymentProvider('mock'));
    const result = controller.health();

    expect(result.status).toBe('ok');
    expect(Number.isInteger(result.uptimeSeconds)).toBe(true);
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Object.keys(result).sort()).toEqual(['status', 'uptimeSeconds']);
  });

  it('readyz is ready when database and redis are configured', async () => {
    const controller = new HealthController(
      envWith({
        NOWPAYMENTS_API_KEY: 'live-key',
        NOWPAYMENTS_IPN_SECRET: 'live-secret',
        ALLOW_LIVE_PAYMENTS: true,
      }),
      paymentProvider('live'),
    );

    expect(await controller.ready()).toEqual({
      status: 'ready',
      checks: {
        databaseConfigured: true,
        databaseReachable: true,
        redisConfigured: true,
        redisReachable: true,
        paymentsConfigured: true,
        paymentsEnvironment: 'live',
        livePaymentsAllowed: true,
        providers: 0,
      },
    });
  });

  it('readyz degrades when a required dependency is missing', async () => {
    const controller = new HealthController(envWith({ DATABASE_URL: '', REDIS_URL: '' }), paymentProvider('mock'));
    const result = await controller.ready();

    expect(result.status).toBe('degraded');
    expect(result.checks.databaseConfigured).toBe(false);
    expect(result.checks.redisConfigured).toBe(false);
  });

  it('readyz degrades when only one dependency is missing', async () => {
    const noRedis = new HealthController(envWith({ REDIS_URL: '' }), paymentProvider('mock'));
    expect(await noRedis.ready()).toMatchObject({ status: 'degraded', checks: { redisConfigured: false } });

    const noDb = new HealthController(envWith({ DATABASE_URL: '' }), paymentProvider('mock'));
    expect(await noDb.ready()).toMatchObject({ status: 'degraded', checks: { databaseConfigured: false } });
  });

  it('degrades when the database is configured but unreachable', async () => {
    const unreachable = {
      pool: {
        query: async () => {
          throw new Error('ECONNREFUSED');
        },
      },
    };
    const controller = new HealthController(envWith(), paymentProvider('mock'), unreachable as never);
    const result = await controller.ready();
    expect(result.checks.databaseReachable).toBe(false);
    expect(result.status).toBe('degraded');
  });

  it('reports payment configuration without gating readiness on it', async () => {
    const controller = new HealthController(envWith(), paymentProvider('mock'));
    const result = await controller.ready();

    // Readiness only gates on database + redis; payments are surfaced for the operator.
    expect(result.status).toBe('ready');
    expect(result.checks.paymentsConfigured).toBe(false);
    expect(result.checks.paymentsEnvironment).toBe('mock');
    expect(result.checks.livePaymentsAllowed).toBe(false);
  });

  it('requires both NowPayments credentials for paymentsConfigured', async () => {
    const keyOnly = new HealthController(envWith({ NOWPAYMENTS_API_KEY: 'k' }), paymentProvider('sandbox'));
    expect((await keyOnly.ready()).checks.paymentsConfigured).toBe(false);

    const secretOnly = new HealthController(envWith({ NOWPAYMENTS_IPN_SECRET: 's' }), paymentProvider('sandbox'));
    expect((await secretOnly.ready()).checks.paymentsConfigured).toBe(false);

    const both = new HealthController(
      envWith({ NOWPAYMENTS_API_KEY: 'k', NOWPAYMENTS_IPN_SECRET: 's' }),
      paymentProvider('sandbox'),
    );
    expect((await both.ready()).checks.paymentsConfigured).toBe(true);
  });

  it('falls back to mock when the provider does not declare an environment', async () => {
    const controller = new HealthController(envWith(), paymentProvider(undefined));
    expect((await controller.ready()).checks.paymentsEnvironment).toBe('mock');
  });

  it('exposes paymentsEnvironment for sandbox and pulsing ALLOW_LIVE_PAYMENTS', async () => {
    const sandbox = new HealthController(envWith({ ALLOW_LIVE_PAYMENTS: true }), paymentProvider('sandbox'));
    expect((await sandbox.ready()).checks).toMatchObject({
      paymentsEnvironment: 'sandbox',
      livePaymentsAllowed: true,
    });
  });
});
