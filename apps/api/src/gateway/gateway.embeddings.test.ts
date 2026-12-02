import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { NormalizedChunk, NormalizedCompletion, TokenUsage } from '@gateway/contracts';
import { InMemoryLedger } from '@gateway/ledger';
import type { SqlClient } from '@gateway/ledger';
import {
  MockProvider,
  type LlmProvider,
  type ProviderHealth,
} from '@gateway/providers';
import type {
  EmbeddingRequest,
  EmbeddingsPort,
  NormalizedEmbedding,
} from '@gateway/providers/src/embeddings';
import { GatewayService, estimateEmbedPromptTokens, type ProviderResolver } from './gateway.service';

/**
 * Embeddings billing tests. Everything is constructed directly with fakes — no Nest container and
 * no database — so each money assertion is exact and fast.
 */

class FakeDb {
  readonly calls: { sql: string; params: unknown[] }[] = [];

  readonly pool = {
    query: async (sql: string, params: unknown[] = []) => {
      this.calls.push({ sql, params });
      return { rows: [] as unknown[], rowCount: null };
    },
  } as unknown as SqlClient;

  inserts(): unknown[][] {
    return this.calls
      .filter((call) => call.sql.includes('INSERT INTO usage_records'))
      .map((call) => call.params);
  }
}

/** Provider with the embeddings port, configurable per test. */
class FakeEmbeddingProvider implements LlmProvider, EmbeddingsPort {
  readonly id: string;
  readonly requiresPricing: boolean;
  vectors: readonly (readonly number[])[] = [[0.25, 0.5]];
  promptTokens = 3;
  fail = false;
  calls = 0;

  constructor(id: string, requiresPricing = false) {
    this.id = id;
    this.requiresPricing = requiresPricing;
  }

  supports(modelId: string): boolean {
    return modelId === `fake/${this.id}`;
  }

  mapModel(modelId: string): string {
    return modelId;
  }

  async chat(): Promise<NormalizedCompletion> {
    throw new Error('chat is not exercised by the embeddings path');
  }

  async *streamChat(): AsyncIterable<NormalizedChunk> {
    throw new Error('streaming is not exercised by the embeddings path');
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
  }

  estimateCostMicro(usage: TokenUsage): bigint {
    return BigInt(usage.promptTokens);
  }

  async embeddings(request: EmbeddingRequest): Promise<NormalizedEmbedding> {
    this.calls += 1;
    if (this.fail) throw new Error('embedding backend exploded');
    return {
      model: request.model,
      provider: this.id,
      embeddings: request.input.map(() => this.vectors[0]!),
      usage: { promptTokens: this.promptTokens },
    };
  }
}

/** Chat-only provider: proves a model without the port is refused before any money moves. */
class ChatOnlyProvider implements LlmProvider {
  readonly id = 'chat-only';

  supports(modelId: string): boolean {
    return modelId === 'chat-only/model';
  }

  mapModel(modelId: string): string {
    return modelId;
  }

  async chat(): Promise<NormalizedCompletion> {
    throw new Error('chat is not exercised by the embeddings path');
  }

  async *streamChat(): AsyncIterable<NormalizedChunk> {
    throw new Error('streaming is not exercised by the embeddings path');
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
  }

  estimateCostMicro(): bigint {
    return 1n;
  }
}

function resolverOf(...providers: LlmProvider[]): ProviderResolver {
  return { resolveAll: (modelId: string) => providers.filter((provider) => provider.supports(modelId)) };
}

function fundedLedger(amountMicro: bigint): { ledger: InMemoryLedger; userId: string } {
  const ledger = new InMemoryLedger();
  const userId = `user_${randomUUID()}`;
  if (amountMicro > 0n) {
    void ledger.credit({ userId, amountMicro, source: 'topup', ref: `topup_${userId}` });
  }
  return { ledger, userId };
}

function requestId(): string {
  return `req_${randomUUID()}`;
}

describe('GatewayService.embed (billing)', () => {
  it('holds, settles and records one usage + audit row with zero completion tokens', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed');
    // 10% margin is the platform default; 0 would hide the margin path.
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 1_000);
    const id = requestId();

    const result = await service.embed({
      userId,
      apiKeyId: 'key_test',
      requestId: id,
      request: { model: 'fake/embed', input: ['hello world'] },
    });

    // promptTokens 3 → cost 3 micro → price 3.3 → 3 (half-up)
    expect(result.chargedMicro).toBe(3n);
    expect(result.provider).toBe('embed');
    expect(result.embedding.embeddings).toEqual([[0.25, 0.5]]);

    const balance = await ledger.balance(userId);
    expect(balance).toEqual({ availableMicro: 997n, reservedMicro: 0n });
    expect(await ledger.checkInvariant(userId)).toBe(true);

    const inserts = db.inserts();
    expect(inserts).toHaveLength(1);
    const params = inserts[0]!;
    // $6 prompt_tokens, $7 completion_tokens, $8 cost_micro, $9 price_micro, $11 audit action
    expect(params[5]).toBe(3);
    expect(params[6]).toBe(0);
    expect(params[7]).toBe('3');
    expect(params[8]).toBe('3');
    expect(params[3]).toBe('fake/embed');
    expect(params[4]).toBe('embed');
    expect(params[10]).toBe('embeddings.create');
    expect(JSON.parse(String(params[11]))).toMatchObject({
      apiKeyId: 'key_test',
      provider: 'embed',
      model: 'fake/embed',
      chargedMicro: '3',
      inputs: 1,
      dimensions: 2,
    });
  });

  it('bills the mock provider deterministically (8 dimensions, prompt tokens only)', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new MockProvider(5n);
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0);

    const result = await service.embed({
      userId,
      apiKeyId: 'key_test',
      requestId: requestId(),
      request: { model: 'mock/embed', input: ['hello world', 'second text'] },
    });

    // "hello world" (11 chars) + "second text" (11 chars) → 3 + 3 prompt tokens at 5 micro each.
    expect(result.embedding.usage).toEqual({ promptTokens: 6 });
    expect(result.chargedMicro).toBe(30n);
    expect(result.embedding.embeddings).toHaveLength(2);
    for (const vector of result.embedding.embeddings) expect(vector).toHaveLength(8);
    expect((await ledger.balance(userId)).availableMicro).toBe(970n);
  });

  it('rejects with 402 and never calls the provider when the hold cannot be covered', async () => {
    const { ledger, userId } = fundedLedger(2n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed');
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0);

    await expect(
      service.embed({
        userId,
        apiKeyId: 'key_test',
        requestId: requestId(),
        request: { model: 'fake/embed', input: ['hello world'] },
      }),
    ).rejects.toMatchObject({ code: 'insufficient_credits', httpStatus: 402 });

    expect(provider.calls).toBe(0);
    expect(db.inserts()).toHaveLength(0);
    expect(await ledger.balance(userId)).toEqual({ availableMicro: 2n, reservedMicro: 0n });
  });

  it('refuses a provider without the embeddings port before reserving any credit', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const service = new GatewayService(ledger, resolverOf(new ChatOnlyProvider()), { pool: db.pool }, 0);

    await expect(
      service.embed({
        userId,
        apiKeyId: 'key_test',
        requestId: requestId(),
        request: { model: 'chat-only/model', input: ['hello'] },
      }),
    ).rejects.toMatchObject({ code: 'model_not_allowed', httpStatus: 403 });

    expect(db.inserts()).toHaveLength(0);
    expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000n, reservedMicro: 0n });
  });

  it('releases the hold when the provider fails to embed', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed');
    provider.fail = true;
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0);

    await expect(
      service.embed({
        userId,
        apiKeyId: 'key_test',
        requestId: requestId(),
        request: { model: 'fake/embed', input: ['hello world'] },
      }),
    ).rejects.toMatchObject({ code: 'provider_unavailable', httpStatus: 502 });

    expect(provider.calls).toBe(1);
    expect(db.inserts()).toHaveLength(0);
    expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000n, reservedMicro: 0n });
  });

  it('requires a pricing rule for an adapter-priced provider', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed', true);
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0, 30_000, undefined, {
      marginBps: async () => 1_000,
      costMicro: async (_model, _usage, fallback) => fallback(_usage),
      hasRule: async () => false,
    });

    await expect(
      service.embed({
        userId,
        apiKeyId: 'key_test',
        requestId: requestId(),
        request: { model: 'fake/embed', input: ['hello'] },
      }),
    ).rejects.toMatchObject({ code: 'pricing_not_configured', httpStatus: 503 });

    expect(provider.calls).toBe(0);
    expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000n, reservedMicro: 0n });
  });

  it('bills a priced model from its rule, holding on prompt tokens only', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed', true);
    const heldUsages: TokenUsage[] = [];
    const pricing = {
      marginBps: async () => 1_000,
      hasRule: async () => true,
      costMicro: async (_model: string, usage: TokenUsage) => {
        // Hold size is visible here: embeddings must budget zero completion tokens.
        heldUsages.push(usage);
        return 100n;
      },
    };
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0, 30_000, undefined, pricing);

    const result = await service.embed({
      userId,
      apiKeyId: 'key_test',
      requestId: requestId(),
      request: { model: 'fake/embed', input: ['hello'] },
    });

    expect(heldUsages[0]).toEqual({ promptTokens: 2, completionTokens: 0 });
    // 100 micro cost + 10% margin. The hold (110) covers it, so nothing is capped.
    expect(result.chargedMicro).toBe(110n);
    expect((await ledger.balance(userId)).availableMicro).toBe(890n);
  });

  it('rejects a replayed request id without charging twice', async () => {
    const { ledger, userId } = fundedLedger(1_000n);
    const db = new FakeDb();
    const provider = new FakeEmbeddingProvider('embed');
    const service = new GatewayService(ledger, resolverOf(provider), { pool: db.pool }, 0);
    const id = requestId();
    const input = {
      userId,
      apiKeyId: 'key_test',
      requestId: id,
      request: { model: 'fake/embed', input: ['hello'] },
    } as const;

    const first = await service.embed(input);

    // Second attempt with the same id: the fake DB now reports an existing usage row.
    db.pool.query = async (sql: string, params: unknown[] = []) => {
      db.calls.push({ sql, params });
      return { rows: [{ 1: 1 }], rowCount: 1 };
    };
    await expect(service.embed(input)).rejects.toMatchObject({ code: 'invalid_request' });

    expect(provider.calls).toBe(1);
    expect((await ledger.balance(userId)).availableMicro).toBe(1_000n - first.chargedMicro);
  });
});

describe('estimateEmbedPromptTokens', () => {
  it('sums per-input estimates with a floor of one token', () => {
    expect(estimateEmbedPromptTokens({ model: 'm', input: ['hello world'] })).toBe(3);
    expect(estimateEmbedPromptTokens({ model: 'm', input: ['a', 'b'] })).toBe(2);
    expect(estimateEmbedPromptTokens({ model: 'm', input: [] })).toBe(1);
  });
});
