import { describe, expect, it } from 'vitest';
import { ConsoleInvoicesController, INVOICE_LIST_LIMIT } from './invoices.controller';

const request = { user: { id: 'user_1' } } as never;

interface RecordedQuery {
  text: string;
  values: unknown[];
}

function build(rows: any[] = []) {
  const calls: RecordedQuery[] = [];
  const pool = {
    query: async (text: string, values: unknown[] = []) => {
      calls.push({ text, values });
      return { rows, rowCount: rows.length };
    },
  };
  return { controller: new ConsoleInvoicesController({ pool } as never), calls };
}

const invoiceRow = {
  id: 'intent_1',
  status: 'finished',
  amount_micro: '5000000',
  provider: 'nowpayments',
  external_id: 'inv_123',
  created_at: new Date('2026-12-02T09:00:00Z'),
};

describe('ConsoleInvoicesController', () => {
  it('maps invoices to the console shape with a usd amount', async () => {
    const { controller } = build([invoiceRow]);

    const result = await controller.invoices(request);

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toEqual({
      id: 'intent_1',
      status: 'finished',
      amountMicro: '5000000',
      amountUsd: '5.000000',
      provider: 'nowpayments',
      externalId: 'inv_123',
      createdAt: invoiceRow.created_at,
    });
  });

  it('never leaks provider payloads or secrets', async () => {
    const { controller } = build([
      {
        ...invoiceRow,
        raw_payload: { payment_id: 'p_1', pay_address: 'secret-address' },
        ipn_secret: 'super-secret',
        user_id: 'user_1',
        updated_at: new Date('2026-12-02T09:05:00Z'),
      },
    ]);

    const result = await controller.invoices(request);
    expect(Object.keys(result.data[0] ?? {}).sort()).toEqual([
      'amountMicro',
      'amountUsd',
      'createdAt',
      'externalId',
      'id',
      'provider',
      'status',
    ]);
    expect(JSON.stringify(result)).not.toContain('super-secret');
    expect(JSON.stringify(result)).not.toContain('secret-address');
  });

  it('returns an empty list for a user with no invoices', async () => {
    const { controller } = build([]);
    await expect(controller.invoices(request)).resolves.toEqual({ data: [] });
  });

  it('selects only the console columns, scoped to the user, newest first, capped', async () => {
    const { controller, calls } = build([]);
    await controller.invoices(request);

    const query = calls[0];
    expect(query?.text).toContain('WHERE user_id = $1');
    expect(query?.text).toContain('ORDER BY created_at DESC');
    expect(query?.text).toContain('LIMIT $2');
    expect(query?.text).not.toContain('raw_payload');
    expect(query?.values).toEqual(['user_1', INVOICE_LIST_LIMIT]);
    expect(INVOICE_LIST_LIMIT).toBe(50);
  });

  it('passes a null external id through for invoices the provider has not answered yet', async () => {
    const { controller } = build([{ ...invoiceRow, status: 'pending', external_id: null }]);
    const result = await controller.invoices(request);
    expect(result.data[0]).toMatchObject({ status: 'pending', externalId: null });
  });
});
