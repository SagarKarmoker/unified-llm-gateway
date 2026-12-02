import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Database = ReturnType<typeof createDatabase>['db'];

/**
 * One pool per process. Tests create their own instance against a disposable database.
 */
export function createDatabase(connectionString: string, max = 10) {
  const pool = new Pool({ connectionString, max });
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    close: () => pool.end(),
  };
}
