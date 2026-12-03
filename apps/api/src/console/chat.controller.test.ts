import { describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { ConsoleChatController } from './chat.controller';

const request = { user: { id: 'user_1' } } as never;

function controllerWith(result?: unknown, error?: unknown) {
  const calls: unknown[] = [];
  const gateway = {
    complete: async (input: unknown) => {
      calls.push(input);
      if (error) throw error;
      return result;
    },
  };
  return { controller: new ConsoleChatController(gateway as never), calls };
}

const completion = {
  completion: {
    id: 'cmpl_1',
    model: 'mock/echo',
    provider: 'mock',
    content: 'hello from the playground',
    finishReason: 'stop' as const,
    usage: { promptTokens: 3, completionTokens: 4 },
  },
  chargedMicro: 11n,
  requestId: 'req_1',
  aborted: false,
  provider: 'mock',
};

describe('ConsoleChatController', () => {
  it('bills the session user and returns the OpenAI shape', async () => {
    const { controller, calls } = controllerWith(completion);
    const response = await controller.create(
      request,
      { model: 'mock/echo', messages: [{ role: 'user', content: 'hi' }] } as never,
      'req_1',
    );

    expect(calls[0]).toMatchObject({ userId: 'user_1', apiKeyId: 'console', requestId: 'req_1' });
    expect(response.choices[0]?.message.content).toBe('hello from the playground');
    expect(response.usage.total_tokens).toBe(7);
    expect(response.gateway.charged_micro).toBe('11');
    expect(response.model).toBe('mock/echo');
  });

  it('generates a request id when the header is absent', async () => {
    const { controller, calls } = controllerWith(completion);
    await controller.create(request, {
      model: 'mock/echo',
      messages: [{ role: 'user', content: 'hi' }],
    } as never);
    expect((calls[0] as { requestId: string }).requestId).toMatch(/^req_/);
  });

  it('refuses streaming with a typed client error', async () => {
    const { controller } = controllerWith(completion);
    await expect(
      controller.create(
        request,
        { model: 'mock/echo', messages: [{ role: 'user', content: 'hi' }], stream: true } as never,
        'req_1',
      ),
    ).rejects.toBeInstanceOf(GatewayError);
  });

  it('propagates billing errors unchanged', async () => {
    const error = new GatewayError('insufficient_credits', 'Top up first');
    const { controller } = controllerWith(undefined, error);
    await expect(
      controller.create(
        request,
        { model: 'mock/echo', messages: [{ role: 'user', content: 'hi' }] } as never,
        'req_1',
      ),
    ).rejects.toBe(error);
  });
});
