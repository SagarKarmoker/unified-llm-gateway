import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminController, HEALTH_TIMEOUT_MS } from './admin.controller';

interface FakeProvider {
  id: string;
  health: () => Promise<{ providerId: string; healthy: boolean; checkedAt: string; detail?: string }>;
}

function provider(id: string, healthy: boolean, detail?: string): FakeProvider {
  return {
    id,
    health: async () => ({
      providerId: id,
      healthy,
      checkedAt: '2026-12-02T00:00:00.000Z',
      ...(detail ? { detail } : {}),
    }),
  };
}

/**
 * Direct construction, no Nest TestingModule: the health route only reads the registry port,
 * so the rest of the controller's collaborators are inert.
 */
function controllerWith(
  providers: FakeProvider[],
  models: { alias: string; providerId: string }[] = [],
): AdminController {
  const registry = { list: () => providers, listModels: () => models };
  const unused = {} as never;
  return new AdminController(unused, unused, unused, unused, unused, registry as never);
}

describe('AdminController.providerHealth', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reports one row per provider with its alias count', async () => {
    const controller = controllerWith(
      [provider('mock', true), provider('openai', false, 'upstream 503')],
      [
        { alias: 'mock/echo', providerId: 'mock' },
        { alias: 'openai/gpt-4o-mini', providerId: 'openai' },
        { alias: 'openai/gpt-4o', providerId: 'openai' },
      ],
    );

    const result = await controller.providerHealth();

    expect(result.data).toEqual([
      {
        id: 'mock',
        models: 1,
        healthy: true,
        checkedAt: '2026-12-02T00:00:00.000Z',
      },
      {
        id: 'openai',
        models: 2,
        healthy: false,
        checkedAt: '2026-12-02T00:00:00.000Z',
        detail: 'upstream 503',
      },
    ]);
  });

  it('counts zero models for a provider without aliases', async () => {
    const controller = controllerWith([provider('idle', true)], [
      { alias: 'mock/echo', providerId: 'mock' },
    ]);

    const result = await controller.providerHealth();

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ id: 'idle', models: 0, healthy: true });
  });

  it('times out a hanging probe without blocking the healthy ones', async () => {
    vi.useFakeTimers();
    const hanging: FakeProvider = { id: 'slow', health: () => new Promise(() => undefined) };
    const controller = controllerWith([hanging, provider('fast', true)]);

    const pending = controller.providerHealth();
    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS);
    const result = await pending;

    expect(result.data.map((row) => row.id)).toEqual(['slow', 'fast']);
    expect(result.data[0]).toMatchObject({ id: 'slow', models: 0, healthy: false });
    expect(result.data[0]?.detail).toContain(`timed out after ${HEALTH_TIMEOUT_MS} ms`);
    expect(result.data[1]).toMatchObject({ id: 'fast', healthy: true });
  });

  it('does not wait for a probe that answers before the deadline', async () => {
    vi.useFakeTimers();
    const controller = controllerWith([provider('fast', true)]);

    const result = await controller.providerHealth();

    // No timer was left behind that could keep a real process alive.
    expect(vi.getTimerCount()).toBe(0);
    expect(result.data[0]).toMatchObject({ id: 'fast', healthy: true });
  });

  it('turns a failing probe into an unhealthy row with the cause', async () => {
    const failing: FakeProvider = {
      id: 'broken',
      health: async () => {
        throw new Error('socket hang up');
      },
    };
    const throwing: FakeProvider = {
      id: 'sync-throw',
      health: (() => {
        throw new Error('adapter not configured');
      }) as FakeProvider['health'],
    };
    const controller = controllerWith([failing, throwing]);

    const result = await controller.providerHealth();

    expect(result.data).toEqual([
      expect.objectContaining({ id: 'broken', healthy: false, detail: 'socket hang up' }),
      expect.objectContaining({ id: 'sync-throw', healthy: false, detail: 'adapter not configured' }),
    ]);
  });

  it('returns an empty list when no provider is registered', async () => {
    const result = await controllerWith([]).providerHealth();
    expect(result).toEqual({ data: [] });
  });
});
