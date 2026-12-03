import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { createDatabase } from '@gateway/db';
import * as schema from '@gateway/db';
import { betterAuth } from 'better-auth';

function createAuth() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to initialise auth');
  }

  const { db } = createDatabase(connectionString, 5);

  /**
   * Better Auth owns identity: users, sessions, accounts, verification.
   * Our domain owns tenancy (`api_keys`, ledger). Role is set server-side only
   * (`input: false`) so a signup payload can never grant admin.
   */
  return betterAuth({
    appName: 'Unified LLM Gateway',
    baseURL: process.env.BETTER_AUTH_URL ?? 'http://localhost:3000',
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'user',
          input: false,
        },
        // Set by the admin surface only; the session payload carries it so guards can reject
        // a disabled account without a per-request query.
        disabled: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      },
    },
    trustedOrigins: (process.env.TRUSTED_ORIGINS ?? 'http://localhost:5173').split(','),
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | null = null;

/**
 * Lazily initialised so importing a controller (or a unit test) does not require DATABASE_URL
 * or open a pool. The first `auth.api.*` access builds the singleton.
 */
export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}

export const auth: Auth = new Proxy({} as Auth, {
  get(_target, property) {
    const value = getAuth() as unknown as Record<PropertyKey, unknown>;
    const resolved = value[property];
    return typeof resolved === 'function' ? resolved.bind(value) : resolved;
  },
  // `toNodeHandler` probes `"handler" in auth`; without this the proxy looks like a bare object
  // and it would try to call the auth instance itself.
  has(_target, property) {
    return property in (getAuth() as unknown as object);
  },
});
