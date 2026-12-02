/**
 * Bootstrap the first admin (or promote a second). Server-side only: there is no API that
 * lets a user change their own role.
 *
 * Usage: pnpm admin:grant <email>
 */
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';

loadDotenv({ path: ['.env', '../.env'] });

async function main(): Promise<void> {
  const email = process.argv[2];
  if (!email) {
    console.error('usage: pnpm admin:grant <email>');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const result = await pool.query(
      `UPDATE "user" SET role = 'admin', updated_at = now() WHERE email = $1 RETURNING id, email, role`,
      [email],
    );
    if (result.rows.length === 0) {
      console.error(`no user with email ${email}`);
      process.exit(1);
    }
    console.log(result.rows[0]);
  } finally {
    await pool.end();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
