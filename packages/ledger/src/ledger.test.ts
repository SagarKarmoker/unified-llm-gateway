import { describe, expect, it } from 'vitest';
import { chargeContract, ledgerContract } from './contract';
import { InMemoryLedger } from './ledger';

ledgerContract('InMemoryLedger', async () => new InMemoryLedger());
chargeContract('InMemoryLedger', async () => new InMemoryLedger());

describe('InMemoryLedger specifics', () => {
  it('appends one entry per state change', async () => {
    const ledger = new InMemoryLedger();
    await ledger.credit({ userId: 'u', amountMicro: 1_000n, source: 'topup', ref: 'a' });
    const hold = await ledger.hold({ userId: 'u', amountMicro: 300n, ref: 'b' });
    await ledger.settle(hold.id, 120n);
    expect((await ledger.entries('u')).map((entry) => entry.kind)).toEqual([
      'credit',
      'reserve',
      'debit',
      'release',
    ]);
  });
});
