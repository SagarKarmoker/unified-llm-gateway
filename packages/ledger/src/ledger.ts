import type { MicroUsd } from '@gateway/contracts';
import { InsufficientFundsError, InvalidAmountError, InvalidHoldError } from './errors';

export type HoldStatus = 'open' | 'settled';

export interface Hold {
  readonly id: string;
  readonly userId: string;
  readonly amountMicro: MicroUsd;
  readonly ref: string;
  readonly status: HoldStatus;
}

export type EntryKind = 'credit' | 'reserve' | 'debit' | 'release';

export interface LedgerEntry {
  readonly id: string;
  readonly userId: string;
  readonly kind: EntryKind;
  readonly amountMicro: MicroUsd;
  readonly ref: string;
  readonly createdAt: string;
}

export interface Balance {
  readonly availableMicro: MicroUsd;
  readonly reservedMicro: MicroUsd;
}

export interface Settlement {
  readonly hold: Hold;
  readonly chargedMicro: MicroUsd;
  readonly releasedMicro: MicroUsd;
}

export type CreditSource = 'topup' | 'refund' | 'admin' | 'promo';

export interface CreditInput {
  readonly userId: string;
  readonly amountMicro: MicroUsd;
  readonly source: CreditSource;
  readonly ref: string;
}

export interface DebitInput {
  readonly userId: string;
  readonly amountMicro: MicroUsd;
  readonly reason: string;
  readonly ref: string;
}

export interface HoldInput {
  readonly userId: string;
  readonly amountMicro: MicroUsd;
  readonly ref: string;
}

/**
 * Port for the credit ledger. Application code depends on this interface only (DIP).
 * Implementations must be append-only and enforce `available >= 0` and idempotency on `ref`.
 */
export interface LedgerPort {
  credit(input: CreditInput): Promise<LedgerEntry>;
  debit(input: DebitInput): Promise<LedgerEntry>;
  hold(input: HoldInput): Promise<Hold>;
  settle(holdId: string, actualMicro: MicroUsd): Promise<Settlement>;
  balance(userId: string): Promise<Balance>;
  entries(userId: string): Promise<readonly LedgerEntry[]>;
}

interface AccountState {
  availableMicro: bigint;
  reservedMicro: bigint;
}

/**
 * In-memory reference implementation of the ledger contract.
 * It defines the invariants the Postgres implementation must reproduce in M1:
 *  - no negative available balance
 *  - one credit per (userId, ref)
 *  - one open hold per (userId, ref)
 *  - settle never charges more than the hold reserved
 *  - entries are append-only; balance is always derivable from them
 */
export class InMemoryLedger implements LedgerPort {
  private readonly accounts = new Map<string, AccountState>();
  private readonly holds = new Map<string, Hold>();
  private readonly holdIdByRef = new Map<string, string>();
  private readonly creditByRef = new Map<string, LedgerEntry>();
  private readonly debitByRef = new Map<string, LedgerEntry>();
  private readonly appendLog: LedgerEntry[] = [];
  private sequence = 0;

  async credit(input: CreditInput): Promise<LedgerEntry> {
    this.assertPositive(input.amountMicro, 'credit');
    const idempotencyKey = `${input.userId}:${input.ref}`;
    const existing = this.creditByRef.get(idempotencyKey);
    if (existing) return existing;

    const entry = this.append(input.userId, 'credit', input.amountMicro, input.ref);
    this.account(input.userId).availableMicro += input.amountMicro;
    this.creditByRef.set(idempotencyKey, entry);
    return entry;
  }

  async debit(input: DebitInput): Promise<LedgerEntry> {
    this.assertPositive(input.amountMicro, 'debit');
    const idempotencyKey = `${input.userId}:${input.ref}`;
    const existing = this.debitByRef.get(idempotencyKey);
    if (existing) return existing;

    const account = this.account(input.userId);
    if (account.availableMicro < input.amountMicro) {
      throw new InsufficientFundsError(input.userId, input.amountMicro, account.availableMicro);
    }

    account.availableMicro -= input.amountMicro;
    const entry = this.append(input.userId, 'debit', input.amountMicro, input.ref);
    this.debitByRef.set(idempotencyKey, entry);
    return entry;
  }

  async hold(input: HoldInput): Promise<Hold> {
    this.assertPositive(input.amountMicro, 'hold');
    const idempotencyKey = `${input.userId}:${input.ref}`;
    const existingId = this.holdIdByRef.get(idempotencyKey);
    if (existingId) {
      const existing = this.holds.get(existingId);
      if (!existing) throw new InvalidHoldError(existingId, 'referenced hold is missing');
      return existing;
    }

    const account = this.account(input.userId);
    if (account.availableMicro < input.amountMicro) {
      throw new InsufficientFundsError(input.userId, input.amountMicro, account.availableMicro);
    }

    account.availableMicro -= input.amountMicro;
    account.reservedMicro += input.amountMicro;

    const hold: Hold = {
      id: `hold_${++this.sequence}`,
      userId: input.userId,
      amountMicro: input.amountMicro,
      ref: input.ref,
      status: 'open',
    };
    this.holds.set(hold.id, hold);
    this.holdIdByRef.set(idempotencyKey, hold.id);
    this.append(input.userId, 'reserve', input.amountMicro, hold.id);
    return hold;
  }

  async settle(holdId: string, actualMicro: MicroUsd): Promise<Settlement> {
    if (actualMicro < 0n) throw new InvalidAmountError('Settlement amount cannot be negative');
    const hold = this.holds.get(holdId);
    if (!hold) throw new InvalidHoldError(holdId, 'not found');
    if (hold.status !== 'open') throw new InvalidHoldError(holdId, 'already settled');
    if (actualMicro > hold.amountMicro) {
      throw new InvalidHoldError(
        holdId,
        `settlement ${actualMicro} exceeds reserved ${hold.amountMicro}`,
      );
    }

    const account = this.account(hold.userId);
    const released = hold.amountMicro - actualMicro;
    account.reservedMicro -= hold.amountMicro;
    account.availableMicro += released;

    if (actualMicro > 0n) this.append(hold.userId, 'debit', actualMicro, holdId);
    if (released > 0n) this.append(hold.userId, 'release', released, holdId);

    const settled: Hold = { ...hold, status: 'settled' };
    this.holds.set(holdId, settled);
    return { hold: settled, chargedMicro: actualMicro, releasedMicro: released };
  }

  async balance(userId: string): Promise<Balance> {
    const account = this.account(userId);
    return { availableMicro: account.availableMicro, reservedMicro: account.reservedMicro };
  }

  async entries(userId: string): Promise<readonly LedgerEntry[]> {
    return this.appendLog.filter((entry) => entry.userId === userId);
  }

  /**
   * Audit helper: credits minus debits must equal the current total balance.
   * `reserve` and `release` only move value between available and reserved, so
   * they never change the total and are excluded from the check.
   */
  async checkInvariant(userId: string): Promise<boolean> {
    const log = await this.entries(userId);
    let net = 0n;
    for (const entry of log) {
      if (entry.kind === 'credit') net += entry.amountMicro;
      if (entry.kind === 'debit') net -= entry.amountMicro;
    }
    const { availableMicro, reservedMicro } = await this.balance(userId);
    return net === availableMicro + reservedMicro;
  }

  private account(userId: string): AccountState {
    let account = this.accounts.get(userId);
    if (!account) {
      account = { availableMicro: 0n, reservedMicro: 0n };
      this.accounts.set(userId, account);
    }
    return account;
  }

  private append(userId: string, kind: EntryKind, amountMicro: bigint, ref: string): LedgerEntry {
    const entry: LedgerEntry = {
      id: `entry_${++this.sequence}`,
      userId,
      kind,
      amountMicro,
      ref,
      createdAt: new Date().toISOString(),
    };
    this.appendLog.push(entry);
    return entry;
  }

  private assertPositive(amount: MicroUsd, operation: string): void {
    if (amount <= 0n) throw new InvalidAmountError(`${operation} amount must be positive`);
  }
}
