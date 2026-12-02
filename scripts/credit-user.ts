/**
 * Local/dev helper: credit a user so the balance endpoint has something to show.
 * Usage: pnpm seed:credit <user-id> <usd>
 */
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { usdToMicro } from '@gateway/contracts';

loadDotenv({ path: ['.env', '../.env'] });

async function main(): Promise<void> {
  const [userId, usd] = process.argv.slice(2);
  if (!userId || !usd) {
    console.error('usage: pnpm seed:credit <user-id> <usd>');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const ledger = new PostgresLedger(pool as unknown as SqlPool);
    const entry = await ledger.credit({
      userId,
      amountMicro: usdToMicro(usd),
      source: 'admin',
      ref: `seed_${Date.now()}`,
    });
    const balance = await ledger.balance(userId);
    console.log({ entry: entry.id, balance: balance.availableMicro.toString() });
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
