/**
 * Release abandoned holds. Intended for cron; safe to run repeatedly.
 * Usage: pnpm holds:reap [olderThanMinutes]
 */
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { HoldReaper } from '../apps/api/src/holds/hold-reaper';

loadDotenv({ path: ['.env', '../.env'] });

async function main(): Promise<void> {
  const minutes = Number(process.argv[2] ?? 15);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: url, max: 2 });
  try {
    const ledger = new PostgresLedger(pool as unknown as SqlPool);
    const reaper = new HoldReaper({ pool }, ledger);
    const result = await reaper.reap(minutes * 60_000);
    console.log(result);
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
