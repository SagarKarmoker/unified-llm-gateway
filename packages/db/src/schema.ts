import { sql } from 'drizzle-orm';
import { user } from './auth-schema';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Domain schema (Sprint 1). Auth tables live in `auth-schema.ts` and are generated
 * by the Better Auth CLI — never edit them by hand.
 *
 * Money is numeric(20,0) micro-USD. Constraints, not application code, are the last
 * line of defence on the money path.
 */

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    availableMicro: numeric('available_micro', { precision: 20, scale: 0 }).notNull().default('0'),
    reservedMicro: numeric('reserved_micro', { precision: 20, scale: 0 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('ledger_accounts_available_non_negative', sql`${table.availableMicro} >= 0`),
    check('ledger_accounts_reserved_non_negative', sql`${table.reservedMicro} >= 0`),
  ],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    amountMicro: numeric('amount_micro', { precision: 20, scale: 0 }).notNull(),
    ref: text('ref').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'ledger_entries_kind_valid',
      sql`${table.kind} in ('credit','reserve','debit','release')`,
    ),
    check('ledger_entries_amount_positive', sql`${table.amountMicro} > 0`),
    // Idempotency: one entry per (user, kind, ref). Holds are keyed by `ref` too.
    uniqueIndex('ledger_entries_user_kind_ref_key').on(table.userId, table.kind, table.ref),
    index('ledger_entries_user_created_idx').on(table.userId, table.createdAt),
  ],
);

export const holds = pgTable(
  'holds',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    amountMicro: numeric('amount_micro', { precision: 20, scale: 0 }).notNull(),
    ref: text('ref').notNull(),
    status: text('status').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (table) => [
    check('holds_status_valid', sql`${table.status} in ('open','settled')`),
    check('holds_amount_positive', sql`${table.amountMicro} > 0`),
    uniqueIndex('holds_user_ref_key').on(table.userId, table.ref),
    index('holds_open_idx').on(table.status, table.createdAt),
  ],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().notNull().default(sql`'{chat,models}'`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('api_keys_prefix_key').on(table.prefix),
    index('api_keys_user_idx').on(table.userId),
  ],
);

export const usageRecords = pgTable(
  'usage_records',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    requestId: text('request_id').notNull(),
    model: text('model').notNull(),
    provider: text('provider').notNull(),
    promptTokens: integer('prompt_tokens').notNull(),
    completionTokens: integer('completion_tokens').notNull(),
    costMicro: numeric('cost_micro', { precision: 20, scale: 0 }).notNull(),
    priceMicro: numeric('price_micro', { precision: 20, scale: 0 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('usage_records_request_id_key').on(table.requestId),
    index('usage_records_user_created_idx').on(table.userId, table.createdAt),
  ],
);

export const paymentIntents = pgTable(
  'payment_intents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    amountMicro: numeric('amount_micro', { precision: 20, scale: 0 }).notNull(),
    provider: text('provider').notNull().default('nowpayments'),
    externalId: text('external_id'),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_intents_external_id_key').on(table.externalId),
    index('payment_intents_user_idx').on(table.userId),
  ],
);

export const paymentEvents = pgTable(
  'payment_events',
  {
    id: text('id').primaryKey(),
    paymentIntentId: text('payment_intent_id').notNull(),
    status: text('status').notNull(),
    rawPayload: jsonb('raw_payload').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('payment_events_intent_idx').on(table.paymentIntentId)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    target: text('target'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_log_created_idx').on(table.createdAt)],
);

export const featureFlags = pgTable('feature_flags', {
  key: text('key').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
