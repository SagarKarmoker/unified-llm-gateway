import { Module } from '@nestjs/common';
import { ApiKeyService } from '@gateway/auth';
import { loadEnv } from '@gateway/config';
import { createDatabase } from '@gateway/db';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { API_KEYS, DB_CLIENT, LEDGER, REDIS_CLIENT } from './tokens';
import { RedisConnection } from './redis';

type DbClient = ReturnType<typeof createDatabase>;

@Module({
  providers: [
    {
      provide: DB_CLIENT,
      useFactory: () => {
        const env = loadEnv();
        return createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
      },
    },
    {
      provide: REDIS_CLIENT,
      useFactory: () => new RedisConnection(loadEnv().REDIS_URL),
    },
    {
      provide: LEDGER,
      useFactory: (client: DbClient) => new PostgresLedger(client.pool as unknown as SqlPool),
      inject: [DB_CLIENT],
    },
    {
      provide: API_KEYS,
      useFactory: (client: DbClient) => new ApiKeyService(client.pool),
      inject: [DB_CLIENT],
    },
  ],
  exports: [DB_CLIENT, LEDGER, API_KEYS, REDIS_CLIENT],
})
export class DbModule {}
