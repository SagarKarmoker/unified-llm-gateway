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
    // Resolve relative to this file: the image starts with cwd=/app, not the package dir.
    await migrate(db, { migrationsFolder: path.resolve(__dirname, '..', 'drizzle') });
    console.log('migrations applied');
  } finally {
    await close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
