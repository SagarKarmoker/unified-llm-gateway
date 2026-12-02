import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InsufficientFundsError, InvalidHoldError } from './errors';
import type { LedgerPort } from './ledger';

/**
 * Shared behavioural contract for every LedgerPort implementation.
 * The in-memory ledger is the reference; Postgres must satisfy the same suite.
 */
export interface LedgerContractHooks {
  /**
   * Called with each fresh user id before use. The Postgres implementation needs a
   * real `user` row to satisfy foreign keys; the in-memory ledger needs nothing.
   */
  prepareUser?: (userId: string) => Promise<void>;
}

export function ledgerContract(
  label: string,
  makeLedger: () => Promise<LedgerPort>,
  amounts: { credit: bigint; hold: bigint; charge: bigint } = {
    credit: 1_000_000n,
    hold: 400_000n,
    charge: 150_000n,
  },
  hooks: LedgerContractHooks = {},
): void {
  const newUser = async (): Promise<string> => {
    const id = `user_${randomUUID()}`;
    await hooks.prepareUser?.(id);
    return id;
  };

  describe(label, () => {
    it('credits the balance', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      expect(await ledger.balance(user)).toEqual({
        availableMicro: amounts.credit,
        reservedMicro: 0n,
      });
    });

    it('is idempotent on credit ref', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      const input = { userId: user, amountMicro: amounts.credit, source: 'topup' as const, ref: 'topup_1' };
      await ledger.credit(input);
      await ledger.credit(input);
      expect((await ledger.balance(user)).availableMicro).toBe(amounts.credit);
      const credits = (await ledger.entries(user)).filter((entry) => entry.kind === 'credit');
      expect(credits).toHaveLength(1);
    });

    it('debits available funds and refuses to overdraw', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: 1_000n, source: 'topup', ref: 'topup_1' });
      await ledger.debit({ userId: user, amountMicro: 250n, reason: 'admin correction', ref: 'adj_1' });
      expect((await ledger.balance(user)).availableMicro).toBe(750n);

      await expect(
        ledger.debit({ userId: user, amountMicro: 10_000n, reason: 'too much', ref: 'adj_2' }),
      ).rejects.toBeInstanceOf(InsufficientFundsError);

      // Idempotent on ref: a replayed adjustment must not debit twice.
      await ledger.debit({ userId: user, amountMicro: 250n, reason: 'replay', ref: 'adj_1' });
      expect((await ledger.balance(user)).availableMicro).toBe(750n);
    });

    it('rejects non-positive credits', async () => {
      const ledger = await makeLedger();
      await expect(
        ledger.credit({ userId: await newUser(), amountMicro: 0n, source: 'topup', ref: 'x' }),
      ).rejects.toThrow();
    });

    it('holds reserve funds without charging them', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      const hold = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      expect(hold.status).toBe('open');
      expect(await ledger.balance(user)).toEqual({
        availableMicro: amounts.credit - amounts.hold,
        reservedMicro: amounts.hold,
      });
    });

    it('is idempotent on hold ref', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      const first = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      const second = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      expect(second.id).toBe(first.id);
      expect((await ledger.balance(user)).reservedMicro).toBe(amounts.hold);
    });

    it('refuses a hold larger than the available balance', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: 100n, source: 'topup', ref: 'topup_1' });
      await expect(
        ledger.hold({ userId: user, amountMicro: 101n, ref: 'req_x' }),
      ).rejects.toBeInstanceOf(InsufficientFundsError);
    });

    it('settles partially and releases the difference', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      const hold = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      const settlement = await ledger.settle(hold.id, amounts.charge);
      expect(settlement.chargedMicro).toBe(amounts.charge);
      expect(settlement.releasedMicro).toBe(amounts.hold - amounts.charge);
      expect(await ledger.balance(user)).toEqual({
        availableMicro: amounts.credit - amounts.charge,
        reservedMicro: 0n,
      });
    });

    it('settles the full hold', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      const hold = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      await ledger.settle(hold.id, amounts.hold);
      expect(await ledger.balance(user)).toEqual({
        availableMicro: amounts.credit - amounts.hold,
        reservedMicro: 0n,
      });
    });

    it('refuses to settle twice or beyond the hold', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: amounts.credit, source: 'topup', ref: 'topup_1' });
      const hold = await ledger.hold({ userId: user, amountMicro: amounts.hold, ref: 'req_1' });
      await expect(ledger.settle(hold.id, amounts.hold + 1n)).rejects.toBeInstanceOf(InvalidHoldError);
      await ledger.settle(hold.id, amounts.hold);
      await expect(ledger.settle(hold.id, 1n)).rejects.toThrow(/already settled/);
    });

    it('never overdraws under concurrent holds', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: 250n, source: 'topup', ref: 'topup_1' });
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
      const ledger = await makeLedger();
      const user = await newUser();
      await ledger.credit({ userId: user, amountMicro: 1_000n, source: 'topup', ref: 'topup_1' });
      const hold = await ledger.hold({ userId: user, amountMicro: 300n, ref: 'req_1' });
      await ledger.settle(hold.id, 120n);
      const invariant = (ledger as unknown as { checkInvariant?: (id: string) => Promise<boolean> })
        .checkInvariant;
      if (invariant) expect(await invariant.call(ledger, user)).toBe(true);
    });

    it('isolates balances per user', async () => {
      const ledger = await makeLedger();
      const user = await newUser();
      const other = await newUser();
      await ledger.credit({ userId: user, amountMicro: 1_000n, source: 'topup', ref: 'topup_1' });
      await ledger.credit({ userId: other, amountMicro: 50n, source: 'topup', ref: 'topup_1' });
      expect((await ledger.balance(user)).availableMicro).toBe(1_000n);
      expect((await ledger.balance(other)).availableMicro).toBe(50n);
    });
  });
}
