import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client';

loadDotenv({ path: ['.env', '../../.env'] });

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to run migrations');
  const { db, close } = createDatabase(url, 1);
  try {
    await migrate(db, { migrationsFolder: path.resolve(process.cwd(), 'drizzle') });
    console.log('migrations applied');
  } finally {
    await close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
