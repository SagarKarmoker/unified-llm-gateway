import { describe, expect, it } from 'vitest';
import type { Balance, LedgerPort } from '@gateway/ledger';
import { CreditsController } from './credits.controller';
import type { ApiKeyContext } from '../keys/api-key.guard';

interface LedgerStub extends LedgerPort {
  readonly calls: string[];
}

/** Only `balance` is exercised by the controller; the rest of the port is intentionally absent. */
function fakeLedger(balance: Balance): LedgerStub {
  const calls: string[] = [];
  return {
    calls,
    balance: async (userId: string) => {
      calls.push(userId);
      return balance;
    },
  } as unknown as LedgerStub;
}

function keyContext(userId = 'user_1'): ApiKeyContext {
  return { apiKeyId: 'key_1', userId, scopes: ['models'] };
}

describe('CreditsController', () => {
  it('serializes micro balances as strings plus a 6 dp usd value', async () => {
    const ledger = fakeLedger({ availableMicro: 12_500_000n, reservedMicro: 250_000n });
    const controller = new CreditsController(ledger);

    await expect(controller.balance(keyContext('user_42'))).resolves.toEqual({
      availableMicro: '12500000',
      reservedMicro: '250000',
      availableUsd: '12.500000',
    });
    expect(ledger.calls).toEqual(['user_42']);
  });

  it('renders zero without losing the fixed 6 dp precision', async () => {
    const controller = new CreditsController(fakeLedger({ availableMicro: 0n, reservedMicro: 0n }));

    const result = await controller.balance(keyContext());

    expect(result).toEqual({ availableMicro: '0', reservedMicro: '0', availableUsd: '0.000000' });
  });

  it('keeps sub-cent balances exact (no float rounding)', async () => {
    const controller = new CreditsController(fakeLedger({ availableMicro: 1n, reservedMicro: 999_999n }));

    const result = await controller.balance(keyContext());

    expect(result.availableMicro).toBe('1');
    expect(result.reservedMicro).toBe('999999');
    expect(result.availableUsd).toBe('0.000001');
  });

  it('never exposes bigint on the wire (JSON.stringify would throw)', async () => {
    const controller = new CreditsController(fakeLedger({ availableMicro: 5_000_000n, reservedMicro: 0n }));

    const result = await controller.balance(keyContext());

    expect(typeof result.availableMicro).toBe('string');
    expect(typeof result.reservedMicro).toBe('string');
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it('reads the balance of the authenticated key owner, not a caller-supplied id', async () => {
    const ledger = fakeLedger({ availableMicro: 1_000_000n, reservedMicro: 0n });
    const controller = new CreditsController(ledger);

    await controller.balance({ apiKeyId: 'key_a', userId: 'user_a', scopes: ['models'] });
    await controller.balance({ apiKeyId: 'key_b', userId: 'user_b', scopes: ['models'] });

    expect(ledger.calls).toEqual(['user_a', 'user_b']);
  });
});
