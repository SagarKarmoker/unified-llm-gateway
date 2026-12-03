import { randomUUID } from 'node:crypto';
import { GatewayError } from '@gateway/contracts';
import type { LedgerPort, SqlClient } from '@gateway/ledger';
import type {
  AdjustmentDto,
  CreateModelDto,
  CreatePricingRuleDto,
  CreateRouteDto,
  UpdateModelDto,
  UpdateProviderDto,
  UpsertProviderDto,
} from './admin.dto';

/**
 * Admin surface. Every mutation is explicit SQL, and every money mutation goes through
 * the ledger (never an UPDATE on a balance) plus an audit row.
 */
export class AdminService {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly ledger: LedgerPort,
    /** Optional so unit tests and older wiring keep working; production passes the key service. */
    private readonly keys?: { invalidateUser(userId: string): void },
  ) {}

  async overview() {
    const [users, requests, charged, holds, providers] = await Promise.all([
      this.db.pool.query(`SELECT COUNT(*)::int AS count FROM "user"`),
      this.db.pool.query(`SELECT COUNT(*)::int AS count FROM usage_records`),
      this.db.pool.query(`SELECT COALESCE(SUM(price_micro), 0) AS total FROM usage_records`),
      this.db.pool.query(`SELECT COUNT(*)::int AS count FROM holds WHERE status = 'open'`),
      this.db.pool.query(`SELECT COUNT(*)::int AS count FROM providers WHERE enabled = true`),
    ]);
    return {
      users: users.rows[0].count,
      requests: requests.rows[0].count,
      chargedMicro: String(charged.rows[0].total),
      openHolds: holds.rows[0].count,
      enabledProviders: providers.rows[0].count,
    };
  }

  async listProviders() {
    const result = await this.db.pool.query(
      `SELECT id, name, adapter, base_url, credentials_env, enabled, priority, created_at, updated_at
         FROM providers ORDER BY priority, id`,
    );
    return { data: result.rows.map(mapProvider) };
  }

  async createProvider(dto: UpsertProviderDto) {
    const result = await this.db.pool.query(
      `INSERT INTO providers (id, name, adapter, base_url, credentials_env, priority, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING
       RETURNING id, name, adapter, base_url, credentials_env, enabled, priority, created_at, updated_at`,
      [dto.id, dto.name, dto.adapter, dto.baseUrl ?? null, dto.credentialsEnv ?? null, dto.priority ?? 100, dto.enabled ?? true],
    );
    if (result.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Provider already exists', { id: dto.id });
    }
    return mapProvider(result.rows[0]);
  }

  async updateProvider(id: string, dto: UpdateProviderDto) {
    const result = await this.db.pool.query(
      `UPDATE providers
          SET name = COALESCE($2, name),
              priority = COALESCE($3, priority),
              enabled = COALESCE($4, enabled),
              updated_at = now()
        WHERE id = $1
        RETURNING id, name, adapter, base_url, credentials_env, enabled, priority, created_at, updated_at`,
      [id, dto.name ?? null, dto.priority ?? null, dto.enabled ?? null],
    );
    if (result.rows.length === 0) throw new GatewayError('invalid_request', 'Provider not found');
    return mapProvider(result.rows[0]);
  }

  async listModels() {
    const result = await this.db.pool.query(
      `SELECT m.id, m.enabled, m.context_window, m.created_at, m.updated_at,
              COALESCE(
                json_agg(
                  json_build_object(
                    'providerId', r.provider_id,
                    'providerModel', r.provider_model,
                    'priority', r.priority,
                    'enabled', r.enabled
                  ) ORDER BY r.priority, r.provider_id
                ) FILTER (WHERE r.alias IS NOT NULL),
                '[]'::json
              ) AS routes
         FROM models m
         LEFT JOIN model_routes r ON r.alias = m.id
        GROUP BY m.id
        ORDER BY m.id`,
    );
    return { data: result.rows.map(mapModel) };
  }

  async createModel(dto: CreateModelDto) {
    const result = await this.db.pool.query(
      `INSERT INTO models (id, context_window, enabled)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO NOTHING
       RETURNING id, enabled, context_window, created_at, updated_at`,
      [dto.id, dto.contextWindow ?? null, dto.enabled ?? true],
    );
    if (result.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Model already exists', { id: dto.id });
    }
    return { ...mapModel(result.rows[0]), routes: [] };
  }

  async addRoute(alias: string, dto: CreateRouteDto) {
    const [model, provider] = await Promise.all([
      this.db.pool.query(`SELECT 1 FROM models WHERE id = $1`, [alias]),
      this.db.pool.query(`SELECT 1 FROM providers WHERE id = $1`, [dto.providerId]),
    ]);
    if (model.rows.length === 0) throw new GatewayError('invalid_request', 'Unknown model', { alias });
    if (provider.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Unknown provider', { providerId: dto.providerId });
    }
    const result = await this.db.pool.query(
      `INSERT INTO model_routes (alias, provider_id, provider_model, priority, enabled)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (alias, provider_id) DO UPDATE
         SET provider_model = EXCLUDED.provider_model,
             priority = EXCLUDED.priority,
             enabled = EXCLUDED.enabled
       RETURNING alias, provider_id, provider_model, priority, enabled`,
      [alias, dto.providerId, dto.providerModel, dto.priority ?? 100, dto.enabled ?? true],
    );
    return mapRoute(result.rows[0]);
  }

  async removeRoute(alias: string, providerId: string): Promise<void> {
    const result = await this.db.pool.query(
      `DELETE FROM model_routes WHERE alias = $1 AND provider_id = $2`,
      [alias, providerId],
    );
    if ((result.rowCount ?? 0) === 0) {
      throw new GatewayError('invalid_request', 'Route not found');
    }
  }

  async updateModel(id: string, dto: UpdateModelDto) {
    const result = await this.db.pool.query(
      `UPDATE models
          SET enabled = COALESCE($2, enabled),
              context_window = COALESCE($3, context_window),
              updated_at = now()
        WHERE id = $1
        RETURNING id, enabled, context_window, created_at, updated_at`,
      [id, dto.enabled ?? null, dto.contextWindow ?? null],
    );
    if (result.rows.length === 0) throw new GatewayError('invalid_request', 'Model not found');
    return mapModel(result.rows[0]);
  }

  async listPricing(modelId: string) {
    const result = await this.db.pool.query(
      `SELECT id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k,
              effective_from, created_by
         FROM pricing_rules WHERE model_id = $1 ORDER BY effective_from DESC`,
      [modelId],
    );
    return { data: result.rows.map(mapPricing) };
  }

  /** Pricing is append-only: a new rule supersedes the previous one from its effective date. */
  async createPricingRule(actorId: string, dto: CreatePricingRuleDto) {
    const model = await this.db.pool.query(`SELECT 1 FROM models WHERE id = $1`, [dto.modelId]);
    if (model.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Unknown model', { modelId: dto.modelId });
    }
    const id = `price_${randomUUID()}`;
    const result = await this.db.pool.query(
      `INSERT INTO pricing_rules
         (id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, model_id, margin_bps, cost_prompt_micro_per_1k, cost_completion_micro_per_1k,
                 effective_from, created_by`,
      [id, dto.modelId, dto.marginBps, dto.costPromptMicroPer1k, dto.costCompletionMicroPer1k, actorId],
    );
    return mapPricing(result.rows[0]);
  }

  async userLedger(userId: string) {
    const [balance, entries, holds] = await Promise.all([
      this.ledger.balance(userId),
      this.ledger.entries(userId),
      this.db.pool.query(
        `SELECT id, amount_micro, ref, status, created_at, settled_at
           FROM holds WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [userId],
      ),
    ]);
    return {
      userId,
      balance: {
        availableMicro: balance.availableMicro.toString(),
        reservedMicro: balance.reservedMicro.toString(),
      },
      entries: entries.slice(-100).map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        amountMicro: entry.amountMicro.toString(),
        ref: entry.ref,
        createdAt: entry.createdAt,
      })),
      holds: holds.rows.map((row: any) => ({
        id: row.id,
        amountMicro: String(row.amount_micro),
        ref: row.ref,
        status: row.status,
        createdAt: row.created_at,
        settledAt: row.settled_at,
      })),
    };
  }

  /**
   * Compensating adjustment. Positive credits, negative debits. Exactly one ledger entry
   * per ref, and an audit row naming the actor and the reason.
   */
  async adjust(actorId: string, userId: string, dto: AdjustmentDto) {
    const amount = BigInt(dto.amountMicro);
    if (amount === 0n) {
      throw new GatewayError('invalid_request', 'Adjustment amount must be non-zero');
    }
    const ref = dto.ref?.trim() || `adj_${randomUUID()}`;

    const user = await this.db.pool.query(`SELECT 1 FROM "user" WHERE id = $1`, [userId]);
    if (user.rows.length === 0) throw new GatewayError('invalid_request', 'Unknown user', { userId });

    // Replaying an adjustment must not move money or write a second audit row.
    const existing = await this.db.pool.query(
      `SELECT id FROM ledger_entries WHERE user_id = $1 AND kind = $2 AND ref = $3`,
      [userId, amount > 0n ? 'credit' : 'debit', ref],
    );
    if (existing.rows.length > 0) {
      const replayBalance = await this.ledger.balance(userId);
      return {
        entryId: String(existing.rows[0].id),
        ref,
        replayed: true,
        balance: {
          availableMicro: replayBalance.availableMicro.toString(),
          reservedMicro: replayBalance.reservedMicro.toString(),
        },
      };
    }

    const entry =
      amount > 0n
        ? await this.ledger.credit({ userId, amountMicro: amount, source: 'admin', ref })
        : await this.ledger.debit({ userId, amountMicro: -amount, reason: dto.reason, ref });

    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        `audit_${randomUUID()}`,
        actorId,
        amount > 0n ? 'admin.credit' : 'admin.debit',
        userId,
        JSON.stringify({ amountMicro: amount.toString(), reason: dto.reason, ref }),
      ],
    );

    const balance = await this.ledger.balance(userId);
    return {
      entryId: entry.id,
      ref,
      balance: {
        availableMicro: balance.availableMicro.toString(),
        reservedMicro: balance.reservedMicro.toString(),
      },
    };
  }

  /**
   * Operator view of platform users: identity, role, access state, balance and activity in one
   * row. Balances come from the ledger account (never recomputed from entries) and the money
   * fields stay strings end-to-end.
   */
  async listUsers(input: { query?: string; limit?: number; offset?: number } = {}) {
    const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
    const offset = Math.max(input.offset ?? 0, 0);
    const term = (input.query ?? '').trim();
    const hasTerm = term.length > 0;
    // Escape LIKE wildcards so a user search cannot turn into a scan-everything pattern.
    const pattern = `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const where = hasTerm ? 'WHERE (u.name ILIKE $1 OR u.email ILIKE $1)' : '';
    const filter = hasTerm ? [pattern] : [];

    const rows = await this.db.pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.disabled, u.disabled_reason, u.disabled_at,
              u.created_at,
              COALESCE(a.available_micro, 0) AS available_micro,
              COALESCE(a.reserved_micro, 0) AS reserved_micro,
              COALESCE(k.active_keys, 0) AS active_keys,
              COALESCE(us.requests, 0) AS requests,
              COALESCE(us.charged_micro, 0) AS charged_micro,
              s.last_seen_at
         FROM "user" u
         LEFT JOIN ledger_accounts a ON a.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS active_keys FROM api_keys k
            WHERE k.user_id = u.id AND k.revoked_at IS NULL
         ) k ON true
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS requests, COALESCE(SUM(price_micro), 0) AS charged_micro
             FROM usage_records ur WHERE ur.user_id = u.id
         ) us ON true
         LEFT JOIN LATERAL (
           SELECT MAX(created_at) AS last_seen_at FROM session s WHERE s.user_id = u.id
         ) s ON true
         ${where}
         ORDER BY u.created_at DESC
         LIMIT $${filter.length + 1} OFFSET $${filter.length + 2}`,
      [...filter, limit, offset],
    );

    const total = await this.db.pool.query(
      `SELECT COUNT(*)::int AS count FROM "user" u ${where}`,
      filter,
    );

    return {
      data: rows.rows.map(mapUserRow),
      total: total.rows[0].count as number,
      limit,
      offset,
    };
  }

  async userDetail(userId: string) {
    const result = await this.db.pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.disabled, u.disabled_reason, u.disabled_at,
              u.created_at,
              COALESCE(a.available_micro, 0) AS available_micro,
              COALESCE(a.reserved_micro, 0) AS reserved_micro,
              COALESCE(k.active_keys, 0) AS active_keys,
              COALESCE(us.requests, 0) AS requests,
              COALESCE(us.charged_micro, 0) AS charged_micro,
              s.last_seen_at
         FROM "user" u
         LEFT JOIN ledger_accounts a ON a.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS active_keys FROM api_keys k
            WHERE k.user_id = u.id AND k.revoked_at IS NULL
         ) k ON true
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS requests, COALESCE(SUM(price_micro), 0) AS charged_micro
             FROM usage_records ur WHERE ur.user_id = u.id
         ) us ON true
         LEFT JOIN LATERAL (
           SELECT MAX(created_at) AS last_seen_at FROM session s WHERE s.user_id = u.id
         ) s ON true
        WHERE u.id = $1`,
      [userId],
    );
    const row = result.rows[0];
    if (!row) throw new GatewayError('invalid_request', 'Unknown user', { userId });

    const [sessions, keys, usage] = await Promise.all([
      this.db.pool.query(
        `SELECT id, ip_address, user_agent, created_at, expires_at
           FROM session WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [userId],
      ),
      this.db.pool.query(
        `SELECT id, name, prefix, scopes, created_at, last_used_at, revoked_at
           FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [userId],
      ),
      this.db.pool.query(
        `SELECT request_id, model, provider, prompt_tokens, completion_tokens, price_micro, created_at
           FROM usage_records WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
        [userId],
      ),
    ]);

    return {
      user: mapUserRow(row),
      sessions: sessions.rows.map((session) => ({
        id: session.id,
        ipAddress: session.ip_address,
        userAgent: session.user_agent,
        createdAt: session.created_at,
        expiresAt: session.expires_at,
      })),
      keys: keys.rows.map((key) => ({
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        createdAt: key.created_at,
        lastUsedAt: key.last_used_at,
        revokedAt: key.revoked_at,
      })),
      usage: usage.rows.map((record) => ({
        requestId: record.request_id,
        model: record.model,
        provider: record.provider,
        promptTokens: record.prompt_tokens,
        completionTokens: record.completion_tokens,
        priceMicro: String(record.price_micro),
        createdAt: record.created_at,
      })),
    };
  }

  /**
   * Role and access changes. Guard rails: an admin cannot disable or demote themselves, and the
   * platform can never end up with zero enabled admins. Disabling keeps the session rows (the
   * session guard rejects them with a clear "disabled" message, and re-enabling restores access)
   * but evicts cached API-key verifications so keys stop spending immediately.
   */
  async updateUser(
    actorId: string,
    userId: string,
    input: { role?: 'user' | 'admin'; disabled?: boolean; reason?: string },
  ) {
    const current = await this.db.pool.query(
      `SELECT id, role, disabled, disabled_reason FROM "user" WHERE id = $1`,
      [userId],
    );
    if (current.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Unknown user', { userId });
    }
    const before = current.rows[0] as {
      id: string;
      role: string | null;
      disabled: boolean;
      disabled_reason: string | null;
    };

    const nextRole = input.role ?? (before.role === 'admin' ? 'admin' : 'user');
    const nextDisabled = input.disabled ?? before.disabled;
    if (nextRole === (before.role ?? 'user') && nextDisabled === before.disabled) {
      return { user: (await this.userDetail(userId)).user, changed: false };
    }
    if (userId === actorId && (nextDisabled || nextRole !== 'admin')) {
      throw new GatewayError(
        'invalid_request',
        'You cannot disable or demote your own account; ask another admin',
      );
    }

    const losesAdmin = before.role === 'admin' && (nextRole !== 'admin' || nextDisabled);
    if (losesAdmin) {
      const others = await this.db.pool.query(
        `SELECT COUNT(*)::int AS count FROM "user"
          WHERE role = 'admin' AND disabled = false AND id <> $1`,
        [userId],
      );
      if ((others.rows[0].count as number) === 0) {
        throw new GatewayError(
          'invalid_request',
          'At least one enabled admin must remain on the platform',
        );
      }
    }

    const reason = input.reason?.trim() || (nextDisabled ? 'Disabled by administrator' : null);
    const updated = await this.db.pool.query(
      `UPDATE "user"
          SET role = $2,
              disabled = $3,
              disabled_reason = $4,
              disabled_at = CASE WHEN $3 THEN now() ELSE NULL END
        WHERE id = $1
        RETURNING id, name, email, role, disabled, disabled_reason, disabled_at, created_at`,
      [userId, nextRole, nextDisabled, nextDisabled ? reason : null],
    );

    if (nextDisabled) {
      // Sessions stay for a clear error message on re-use; access itself is blocked by the guard.
      this.keys?.invalidateUser(userId);
    }

    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        `audit_${randomUUID()}`,
        actorId,
        'admin.user.update',
        userId,
        JSON.stringify({
          role: { from: before.role, to: nextRole },
          disabled: { from: before.disabled, to: nextDisabled },
          reason,
        }),
      ],
    );

    const detail = await this.userDetail(userId);
    return { user: detail.user, changed: true, updatedAt: updated.rows[0].created_at };
  }

  /** Force sign-out: every browser and script loses its cookie; API keys are unaffected. */
  async revokeUserSessions(actorId: string, userId: string) {
    const user = await this.db.pool.query(`SELECT 1 FROM "user" WHERE id = $1`, [userId]);
    if (user.rows.length === 0) throw new GatewayError('invalid_request', 'Unknown user', { userId });

    const deleted = await this.db.pool.query(
      `DELETE FROM session WHERE user_id = $1 RETURNING id`,
      [userId],
    );
    this.keys?.invalidateUser(userId);
    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata) VALUES ($1, $2, $3, $4, $5)`,
      [
        `audit_${randomUUID()}`,
        actorId,
        'admin.user.sessions_revoke',
        userId,
        JSON.stringify({ revoked: deleted.rowCount }),
      ],
    );
    return { revoked: deleted.rowCount ?? 0 };
  }
}

function mapUserRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role ?? 'user',
    disabled: Boolean(row.disabled),
    disabledReason: row.disabled_reason ?? null,
    disabledAt: row.disabled_at ?? null,
    createdAt: row.created_at,
    balance: {
      availableMicro: String(row.available_micro ?? '0'),
      reservedMicro: String(row.reserved_micro ?? '0'),
    },
    activeKeys: Number(row.active_keys ?? 0),
    requests: Number(row.requests ?? 0),
    chargedMicro: String(row.charged_micro ?? '0'),
    lastSeenAt: row.last_seen_at ?? null,
  };
}

function mapProvider(row: any) {
  return {
    id: row.id,
    name: row.name,
    adapter: row.adapter,
    baseUrl: row.base_url,
    credentialsEnv: row.credentials_env,
    enabled: row.enabled,
    priority: row.priority,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapModel(row: any) {
  return {
    id: row.id,
    enabled: row.enabled,
    contextWindow: row.context_window,
    routes: row.routes ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRoute(row: any) {
  return {
    alias: row.alias,
    providerId: row.provider_id,
    providerModel: row.provider_model,
    priority: row.priority,
    enabled: row.enabled,
  };
}

function mapPricing(row: any) {
  return {
    id: row.id,
    modelId: row.model_id,
    marginBps: row.margin_bps,
    costPromptMicroPer1k: String(row.cost_prompt_micro_per_1k),
    costCompletionMicroPer1k: String(row.cost_completion_micro_per_1k),
    effectiveFrom: row.effective_from,
    createdBy: row.created_by,
  };
}
