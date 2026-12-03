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
 * Charge beyond a hold (TD-7). A hold is only an estimate; the settled amount can be higher.
 * `ref` is the idempotency key and shares the `(user, kind, ref)` uniqueness of debit entries,
 * so a replayed charge is a read, never a second debit.
 */
export interface ChargeInput {
  readonly userId: string;
  readonly amountMicro: MicroUsd;
  readonly reason: string;
  readonly ref: string;
  /** Debit what the balance allows instead of refusing the whole amount. */
  readonly allowPartial?: boolean;
}

export type ChargeStatus = 'charged' | 'insufficient_funds';

/**
 * Result of an overage charge. Unlike `debit` this never throws for a low balance: the caller
 * must be able to record the request, flag it for review and keep serving.
 */
export interface ChargeResult {
  /** `charged` only when the full requested amount was debited. */
  readonly status: ChargeStatus;
  readonly requestedMicro: MicroUsd;
  readonly chargedMicro: MicroUsd;
  readonly shortfallMicro: MicroUsd;
  /** Available balance after the charge. */
  readonly availableMicro: MicroUsd;
  /** Null when nothing could be debited; the entry that was (or had been) written otherwise. */
  readonly entry: LedgerEntry | null;
  /** True when `ref` had already been charged and this call was a no-op. */
  readonly replayed: boolean;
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

/**
 * Segregated overage capability (ISP): callers that never exceed a hold keep depending on the
 * narrower `LedgerPort`. Both shipped implementations support it.
 */
export interface ChargePort {
  charge(input: ChargeInput): Promise<ChargeResult>;
}

export type ChargeableLedger = LedgerPort & ChargePort;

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
export class InMemoryLedger implements LedgerPort, ChargePort {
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

  /**
   * Debits the overage part of a settlement. Idempotent through the same `(user, ref)` debit map
   * the database unique index enforces, and never overdraws: with `allowPartial` it takes what is
   * available and reports the shortfall in the result.
   */
  async charge(input: ChargeInput): Promise<ChargeResult> {
    this.assertPositive(input.amountMicro, 'charge');
    const account = this.account(input.userId);
    const idempotencyKey = `${input.userId}:${input.ref}`;
    const existing = this.debitByRef.get(idempotencyKey);
    if (existing) {
      return this.chargeResult(input.amountMicro, existing.amountMicro, existing, true, account.availableMicro);
    }

    if (account.availableMicro < input.amountMicro && !input.allowPartial) {
      return this.chargeResult(input.amountMicro, 0n, null, false, account.availableMicro);
    }

    const chargeableMicro =
      account.availableMicro < input.amountMicro ? account.availableMicro : input.amountMicro;
    if (chargeableMicro <= 0n) {
      return this.chargeResult(input.amountMicro, 0n, null, false, account.availableMicro);
    }

    account.availableMicro -= chargeableMicro;
    const entry = this.append(input.userId, 'debit', chargeableMicro, input.ref);
    this.debitByRef.set(idempotencyKey, entry);
    return this.chargeResult(
      input.amountMicro,
      chargeableMicro,
      entry,
      false,
      account.availableMicro,
    );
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

  /** One shape for every return path so callers never have to re-derive the shortfall. */
  private chargeResult(
    requestedMicro: MicroUsd,
    chargedMicro: MicroUsd,
    entry: LedgerEntry | null,
    replayed: boolean,
    availableMicro: MicroUsd,
  ): ChargeResult {
    const shortfallMicro = requestedMicro > chargedMicro ? requestedMicro - chargedMicro : 0n;
    return {
      status: shortfallMicro === 0n ? 'charged' : 'insufficient_funds',
      requestedMicro,
      chargedMicro,
      shortfallMicro,
      availableMicro,
      entry,
      replayed,
    };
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
