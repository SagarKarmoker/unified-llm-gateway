import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import type { PaymentProviderPort } from '@gateway/payments';
import type { SessionContext } from '../auth/session.guard';
import type { PaymentService } from './payments.service';

// Importing the controller pulls in `SessionGuard` → `@gateway/auth`, which fails fast at import
// time without DATABASE_URL. Only the string is needed; these tests never open a connection.
// `vi.hoisted` runs before the static imports below, so the bootstrap lands first.
vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgres://gateway:gateway@localhost:54320/gateway';
});

import { PaymentsController } from './payments.controller';

interface Captured {
  readonly createIntent: { userId: string; amountUsd: string }[];
  readonly ipn: { rawBody: Buffer; signature: string | undefined }[];
}

interface Fakes {
  readonly controller: PaymentsController;
  readonly captured: Captured;
  readonly providerCalls: string[];
}

const intentResult = {
  intentId: 'intent_1',
  provider: 'nowpayments',
  externalId: 'inv_1',
  amountMicro: '12500000',
  payAddress: 'addr_1',
  invoiceUrl: 'https://nowpayments.io/payment/?iid=inv_1',
  expiresAt: '2030-01-01T00:00:00.000Z',
};

function fakes(): Fakes {
  const captured: Captured = { createIntent: [], ipn: [] };
  const providerCalls: string[] = [];

  const service = {
    createIntent: async (userId: string, amountUsd: string) => {
      captured.createIntent.push({ userId, amountUsd });
      return intentResult;
    },
    handleIpn: async (rawBody: Buffer, signature: string | undefined) => {
      captured.ipn.push({ rawBody, signature });
      return { credited: true, duplicate: false, amountMicro: '12500000' };
    },
  } as unknown as PaymentService;

  const provider = {
    id: 'nowpayments',
    createInvoice: async () => {
      providerCalls.push('createInvoice');
      throw new Error('controller must not call the provider directly');
    },
    verifyIpn: () => {
      providerCalls.push('verifyIpn');
      return false;
    },
    normalizeEvent: () => {
      providerCalls.push('normalizeEvent');
      throw new Error('controller must not call the provider directly');
    },
  } as unknown as PaymentProviderPort;

  return { controller: new PaymentsController(service, provider), captured, providerCalls };
}

function session(userId = 'user_42'): SessionContext {
  return {
    user: { id: userId, email: `${userId}@test.local`, name: 'Test User' },
    session: { id: 'session_1', expiresAt: new Date('2030-01-01T00:00:00.000Z') },
  } as unknown as SessionContext;
}

describe('PaymentsController.createIntent', () => {
  it('passes the session user id and the requested amount to the service', async () => {
    const { controller, captured, providerCalls } = fakes();

    const result = await controller.createIntent(session('user_99'), { amountUsd: '12.500000' } as never);

    expect(captured.createIntent).toEqual([{ userId: 'user_99', amountUsd: '12.500000' }]);
    expect(result).toEqual(intentResult);
    // The controller never talks to the provider port directly.
    expect(providerCalls).toEqual([]);
  });

  it('uses the session id and ignores any body-supplied user field', async () => {
    const { controller, captured } = fakes();

    await controller.createIntent(session('user_session'), {
      amountUsd: '5',
      userId: 'user_attacker',
    } as never);

    expect(captured.createIntent).toEqual([{ userId: 'user_session', amountUsd: '5' }]);
  });

  it('propagates service failures unchanged (guard owns the HTTP mapping)', async () => {
    const failure = new Error('forbidden: live payments disabled');
    const service = {
      createIntent: async () => {
        throw failure;
      },
    } as unknown as PaymentService;
    const controller = new PaymentsController(service, { id: 'mock' } as unknown as PaymentProviderPort);

    await expect(controller.createIntent(session(), { amountUsd: '10' } as never)).rejects.toBe(failure);
  });
});

describe('PaymentsController.ipn', () => {
  it('passes the raw Buffer and signature header through unchanged', async () => {
    const { controller, captured, providerCalls } = fakes();
    // Deliberately odd formatting: signature verification must see the exact bytes.
    const raw = Buffer.from('{ "payment_id": 1,\n  "order_id": "intent_1" }');
    const request = { body: raw } as unknown as Request;

    const result = await controller.ipn(request, 'sig-abc');

    expect(captured.ipn).toHaveLength(1);
    expect(captured.ipn[0]?.rawBody).toBe(raw); // same object: no copy, no re-serialization
    expect(Buffer.isBuffer(captured.ipn[0]?.rawBody)).toBe(true);
    expect(captured.ipn[0]?.signature).toBe('sig-abc');
    expect(result).toEqual({
      ok: true,
      provider: 'nowpayments',
      credited: true,
      duplicate: false,
      amountMicro: '12500000',
    });
    expect(providerCalls).toEqual([]);
  });

  it('JSON.stringifies an object body into a Buffer', async () => {
    const { controller, captured } = fakes();
    const body = { payment_id: 5994534438, order_id: 'intent_1', payment_status: 'finished' };

    await controller.ipn({ body } as unknown as Request, 'sig-object');

    const raw = captured.ipn[0]?.rawBody;
    expect(Buffer.isBuffer(raw)).toBe(true);
    expect(raw?.toString('utf8')).toBe(JSON.stringify(body));
    expect(captured.ipn[0]?.signature).toBe('sig-object');
  });

  it('wraps a string body into a Buffer without double-encoding it', async () => {
    const { controller, captured } = fakes();
    const body = '{"payment_id":7,"order_id":"intent_7"}';

    await controller.ipn({ body } as unknown as Request, 'sig-string');

    expect(captured.ipn[0]?.rawBody.toString('utf8')).toBe(body);
  });

  it('forwards an undefined signature so the service can reject it', async () => {
    const { controller, captured } = fakes();

    await controller.ipn({ body: Buffer.from('{}') } as unknown as Request);

    expect(captured.ipn[0]?.signature).toBeUndefined();
  });

  it('does not swallow service verification errors', async () => {
    const failure = new Error('payment_signature_invalid');
    const service = {
      handleIpn: async () => {
        throw failure;
      },
    } as unknown as PaymentService;
    const controller = new PaymentsController(service, { id: 'nowpayments' } as unknown as PaymentProviderPort);

    await expect(controller.ipn({ body: Buffer.from('{}') } as unknown as Request, 'bad')).rejects.toBe(failure);
  });
});
