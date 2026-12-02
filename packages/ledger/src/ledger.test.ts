import { describe, expect, it } from 'vitest';
import { InMemoryLedger } from './ledger';
import { InsufficientFundsError, InvalidHoldError } from './errors';

const user = 'user_1';

function ledgerWith(amountMicro: bigint): InMemoryLedger {
  const ledger = new InMemoryLedger();
  void ledger.credit({ userId: user, amountMicro, source: 'topup', ref: 'topup_1' });
  return ledger;
}

describe('InMemoryLedger', () => {
  it('credits the balance', async () => {
    const ledger = ledgerWith(5_000_000n);
    expect(await ledger.balance(user)).toEqual({ availableMicro: 5_000_000n, reservedMicro: 0n });
  });

  it('is idempotent on credit ref', async () => {
    const ledger = ledgerWith(1_000_000n);
    await ledger.credit({ userId: user, amountMicro: 1_000_000n, source: 'topup', ref: 'topup_1' });
    expect((await ledger.balance(user)).availableMicro).toBe(1_000_000n);
    expect((await ledger.entries(user)).filter((e) => e.kind === 'credit')).toHaveLength(1);
  });

  it('rejects non-positive credits', async () => {
    const ledger = new InMemoryLedger();
    await expect(
      ledger.credit({ userId: user, amountMicro: 0n, source: 'topup', ref: 'x' }),
    ).rejects.toThrow(/must be positive/);
  });

  it('holds reserve funds without charging them', async () => {
    const ledger = ledgerWith(1_000_000n);
    const hold = await ledger.hold({ userId: user, amountMicro: 400_000n, ref: 'req_1' });
    expect(hold.status).toBe('open');
    expect(await ledger.balance(user)).toEqual({ availableMicro: 600_000n, reservedMicro: 400_000n });
  });

  it('is idempotent on hold ref', async () => {
    const ledger = ledgerWith(1_000_000n);
    const first = await ledger.hold({ userId: user, amountMicro: 100n, ref: 'req_1' });
    const second = await ledger.hold({ userId: user, amountMicro: 100n, ref: 'req_1' });
    expect(second.id).toBe(first.id);
    expect((await ledger.balance(user)).reservedMicro).toBe(100n);
  });

  it('refuses a hold larger than the available balance', async () => {
    const ledger = ledgerWith(100n);
    await expect(
      ledger.hold({ userId: user, amountMicro: 101n, ref: 'req_x' }),
    ).rejects.toBeInstanceOf(InsufficientFundsError);
  });

  it('settles partially and releases the difference', async () => {
    const ledger = ledgerWith(1_000_000n);
    const hold = await ledger.hold({ userId: user, amountMicro: 400_000n, ref: 'req_1' });
    const settlement = await ledger.settle(hold.id, 150_000n);
    expect(settlement.chargedMicro).toBe(150_000n);
    expect(settlement.releasedMicro).toBe(250_000n);
    expect(await ledger.balance(user)).toEqual({ availableMicro: 850_000n, reservedMicro: 0n });
  });

  it('settles the full hold', async () => {
    const ledger = ledgerWith(1_000_000n);
    const hold = await ledger.hold({ userId: user, amountMicro: 400_000n, ref: 'req_1' });
    await ledger.settle(hold.id, 400_000n);
    expect(await ledger.balance(user)).toEqual({ availableMicro: 600_000n, reservedMicro: 0n });
  });

  it('refuses to settle twice or beyond the hold', async () => {
    const ledger = ledgerWith(1_000_000n);
    const hold = await ledger.hold({ userId: user, amountMicro: 400n, ref: 'req_1' });
    await expect(ledger.settle(hold.id, 401n)).rejects.toBeInstanceOf(InvalidHoldError);
    await ledger.settle(hold.id, 400n);
    await expect(ledger.settle(hold.id, 1n)).rejects.toThrow(/already settled/);
  });

  it('never overdraws under concurrent holds', async () => {
    const ledger = ledgerWith(250n);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, index) =>
        ledger.hold({ userId: user, amountMicro: 100n, ref: `req_${index}` }),
      ),
    );
    const granted = results.filter((result) => result.status === 'fulfilled').length;
    expect(granted).toBe(2);
    expect((await ledger.balance(user)).availableMicro).toBe(50n);
  });

  it('keeps the append-only invariant', async () => {
    const ledger = ledgerWith(1_000n);
    const hold = await ledger.hold({ userId: user, amountMicro: 300n, ref: 'req_1' });
    await ledger.settle(hold.id, 120n);
    expect(await ledger.checkInvariant(user)).toBe(true);
  });

  it('isolates balances per user', async () => {
    const ledger = ledgerWith(1_000n);
    await ledger.credit({ userId: 'user_2', amountMicro: 50n, source: 'topup', ref: 't2' });
    expect((await ledger.balance('user_2')).availableMicro).toBe(50n);
    expect((await ledger.balance(user)).availableMicro).toBe(1_000n);
  });
});
