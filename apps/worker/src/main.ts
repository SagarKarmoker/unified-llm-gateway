import './load-env';
import { loadEnv } from '@gateway/config';
import { createDatabase } from '@gateway/db';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { createLogger } from '@gateway/observability';
import { HoldReaper, IntentSweeper, ProviderReconciliationService, ReconciliationService } from '@gateway/ops';
import { createPaymentProvider } from '@gateway/payments';
import { Scheduler } from './scheduler';

async function main(): Promise<void> {
  const env = loadEnv();
  const log = createLogger(env.LOG_LEVEL);

  const { pool } = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const reaper = new HoldReaper({ pool }, ledger);
  const reconciliation = new ReconciliationService({ pool });
  const payments = createPaymentProvider({
    provider: env.PAYMENTS_PROVIDER,
    apiKey: env.NOWPAYMENTS_API_KEY,
    ipnSecret: env.NOWPAYMENTS_IPN_SECRET,
    apiBase: env.NOWPAYMENTS_API_BASE,
    mockSecret: env.MOCK_IPN_SECRET,
  });
  const providerReconciliation = new ProviderReconciliationService({ pool }, payments);
  const sweeper = new IntentSweeper({ pool });

  const scheduler = new Scheduler(log);

  scheduler.start('holds.reap', env.WORKER_REAP_INTERVAL_MS, () =>
    reaper.reap(env.WORKER_HOLD_TTL_MS),
  );
  scheduler.start('reconcile.internal', env.WORKER_RECONCILE_INTERVAL_MS, () =>
    reconciliation.run(env.WORKER_HOLD_TTL_MS),
  );
  scheduler.start('reconcile.provider', env.WORKER_RECONCILE_INTERVAL_MS, () =>
    providerReconciliation.run(),
  );
  scheduler.start('payments.expire', env.WORKER_RECONCILE_INTERVAL_MS, () =>
    sweeper.expire(env.WORKER_INTENT_TTL_MS),
  );

  // Kick once at boot so a fresh process reports immediately.
  setTimeout(() => {
    void scheduler.runOnce('holds.reap', () => reaper.reap(env.WORKER_HOLD_TTL_MS));
    void scheduler.runOnce('reconcile.internal', () => reconciliation.run(env.WORKER_HOLD_TTL_MS));
  }, 5_000).unref();

  log.info('worker_started', {
    paymentsProvider: payments.id,
    paymentsEnvironment: payments.environment,
    intervals: {
      reapMs: env.WORKER_REAP_INTERVAL_MS,
      reconcileMs: env.WORKER_RECONCILE_INTERVAL_MS,
    },
  });

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log.info('worker_stopping', { signal });
    await scheduler.stop();
    await pool.end();
    log.info('worker_stopped');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
