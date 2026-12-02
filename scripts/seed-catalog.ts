/**
 * Seeds the mock provider + alias so a fresh database has something to route to.
 * Idempotent: safe to run on every deploy.
 * Usage: pnpm catalog:seed
 */
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';

loadDotenv({ path: ['.env', '../.env'] });

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await pool.query(
      `INSERT INTO providers (id, name, adapter, priority, enabled)
       VALUES ('mock', 'Mock provider', 'mock', 100, true)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO models (id, enabled) VALUES ('mock/echo', true)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO model_routes (alias, provider_id, provider_model, priority, enabled)
       VALUES ('mock/echo', 'mock', 'echo', 100, true)
       ON CONFLICT (alias, provider_id) DO NOTHING`,
    );
    const rows = await pool.query(
      `SELECT r.alias, r.provider_id AS provider, r.provider_model, r.priority
         FROM model_routes r ORDER BY r.alias, r.priority`,
    );
    console.log({ models: rows.rows });
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
