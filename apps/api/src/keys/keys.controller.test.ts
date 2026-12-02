import { describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { KeysController } from './keys.controller';

const request = { user: { id: 'user_1', name: 'Dev', email: 'dev@test.local', role: 'user' } } as never;

function controllerWith(overrides: {
  balance?: bigint;
  keys?: any[];
  revoked?: boolean;
} = {}) {
  const calls: string[] = [];
  const keys = {
    list: async () => {
      calls.push('list');
      return overrides.keys ?? [];
    },
    issue: async (input: { userId: string; name: string }) => {
      calls.push(`issue:${input.userId}:${input.name}`);
      return { id: 'key_1', name: input.name, prefix: 'sk_ullm_abcd', secret: 'sk_ullm_abcd_secret' };
    },
    revoke: async (userId: string, id: string) => {
      calls.push(`revoke:${userId}:${id}`);
      return overrides.revoked ?? true;
    },
  };
  const ledger = {
    balance: async () => ({ availableMicro: overrides.balance ?? 5_000_000n, reservedMicro: 0n }),
  };
  return { controller: new KeysController(keys as never, ledger as never), calls };
}

describe('KeysController', () => {
  it('returns the session user, role and balance', async () => {
    const { controller } = controllerWith({ balance: 12_500_000n });
    const result = await controller.me(request);
    expect(result.user).toMatchObject({ id: 'user_1', role: 'user' });
    expect(result.balance).toEqual({
      availableMicro: '12500000',
      reservedMicro: '0',
      availableUsd: '12.500000',
    });
  });

  it('defaults a missing role to user', async () => {
    const { controller } = controllerWith();
    const result = await controller.me({ user: { id: 'u', name: 'n', email: 'e' } } as never);
    expect(result.user.role).toBe('user');
  });

  it('lists keys without the secret', async () => {
    const { controller } = controllerWith({
      keys: [
        {
          id: 'key_1',
          name: 'laptop',
          prefix: 'sk_ullm_abcd',
          scopes: ['chat'],
          createdAt: new Date(),
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    });
    const result = await controller.list(request);
    expect(result.data[0]).not.toHaveProperty('secret');
    expect(result.data[0]).not.toHaveProperty('keyHash');
    expect(result.data[0]?.prefix).toBe('sk_ullm_abcd');
  });

  it('issues a key for the session user', async () => {
    const { controller, calls } = controllerWith();
    const issued = await controller.create(request, { name: 'ci' });
    expect(issued.secret).toMatch(/^sk_ullm_/);
    expect(calls).toContain('issue:user_1:ci');
  });

  it('revokes a key and 404s an unknown one', async () => {
    const ok = controllerWith({ revoked: true }).controller;
    await expect(ok.revoke(request, 'key_1')).resolves.toBeUndefined();

    const missing = controllerWith({ revoked: false }).controller;
    await expect(missing.revoke(request, 'key_x')).rejects.toBeInstanceOf(GatewayError);
  });
});
