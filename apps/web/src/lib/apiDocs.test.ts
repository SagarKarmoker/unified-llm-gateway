import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  API_GROUPS,
  allEndpoints,
  authLabel,
  endpointCount,
  filterApiDocs,
  visibleApiGroups,
} from './apiDocs';

const contract = JSON.parse(
  readFileSync(new URL('../../../../docs/requirements/contracts/openapi.json', import.meta.url), 'utf8'),
) as { paths: Record<string, Record<string, unknown>> };

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

describe('apiDocs content', () => {
  it('exposes every operation in the committed OpenAPI contract to an admin', () => {
    const documented = new Set(
      allEndpoints('admin').map((endpoint) => `${endpoint.method} ${endpoint.path}`),
    );
    const missing = Object.entries(contract.paths).flatMap(([path, ops]) =>
      HTTP_METHODS.filter((method) => ops[method] !== undefined).map(
        (method) => `${method.toUpperCase()} ${path}`,
      ),
    );
    expect(missing.filter((route) => !documented.has(route))).toEqual([]);
  });

  it('has no duplicate method + path pairs', () => {
    const keys = allEndpoints('admin').map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('never exposes admin, ops or webhook surfaces to a customer', () => {
    const routes = (viewer: 'anonymous' | 'user' | 'admin') =>
      allEndpoints(viewer).map((endpoint) => `${endpoint.method} ${endpoint.path}`);

    const anonymous = routes('anonymous');
    expect(anonymous.some((route) => route.includes('/admin/'))).toBe(false);
    expect(anonymous.some((route) => route.includes('/metrics'))).toBe(false);
    expect(anonymous.some((route) => route.includes('nowpayments'))).toBe(false);
    expect(anonymous.some((route) => route.includes('/console/'))).toBe(false);
    expect(anonymous).toContain('POST /v1/chat/completions');
    expect(anonymous).toContain('GET /public/models');

    const signedIn = routes('user');
    expect(signedIn.some((route) => route.includes('/admin/'))).toBe(false);
    expect(signedIn.some((route) => route.includes('/metrics'))).toBe(false);
    expect(signedIn.some((route) => route.includes('nowpayments'))).toBe(false);
    expect(signedIn).toContain('GET /console/me');
    expect(signedIn).toContain('POST /payments/intents');

    const admin = routes('admin');
    expect(admin.some((route) => route.includes('/admin/users'))).toBe(true);
    expect(admin).toContain('POST /payments/nowpayments/ipn');
    expect(admin).toContain('GET /metrics');
  });

  it('narrows monotonically as the viewer gets less privileged', () => {
    const anon = endpointCount('anonymous');
    const user = endpointCount('user');
    const admin = endpointCount('admin');
    expect(anon).toBeLessThan(user);
    expect(user).toBeLessThan(admin);

    for (const group of visibleApiGroups('anonymous')) {
      expect(group.audience).toBe('public');
    }
    expect(visibleApiGroups('user').map((group) => group.id)).not.toContain('admin');
    expect(visibleApiGroups('user').map((group) => group.id)).not.toContain('ops');
  });

  it('documents a non-trivial number of endpoints across all groups', () => {
    expect(endpointCount('admin')).toBeGreaterThan(35);
    expect(API_GROUPS.map((group) => group.id)).toEqual([
      'gateway',
      'console',
      'admin',
      'payments',
      'public',
      'ops',
    ]);
    for (const group of API_GROUPS) {
      expect(group.endpoints.length).toBeGreaterThan(0);
    }
  });

  it('documents an input and an output format for every endpoint', () => {
    for (const endpoint of allEndpoints('admin')) {
      const label = `${endpoint.method} ${endpoint.path}`;
      // A body-less endpoint documents "no input" via `inputNote`, so an empty list is fine there.
      expect(endpoint.input.length > 0 || endpoint.inputNote !== undefined, `${label} input`).toBe(
        true,
      );
      expect(endpoint.output.length > 0 || endpoint.outputNote !== undefined, `${label} output`).toBe(
        true,
      );
      expect(endpoint.status, `${label} status`).toBeGreaterThanOrEqual(200);
      for (const field of [...endpoint.input, ...endpoint.output]) {
        expect(field.name.length, `${label} field name`).toBeGreaterThan(0);
        expect(field.type.length, `${label} ${field.name} type`).toBeGreaterThan(0);
      }
    }
  });

  it('declares the success status the contract declares', () => {
    const statuses = new Map(
      Object.entries(contract.paths).flatMap(([path, ops]) =>
        Object.entries(ops)
          .filter(([method]) => (HTTP_METHODS as readonly string[]).includes(method))
          .map(([method, op]) => {
            const doc = op as { responses?: Record<string, unknown> };
            const codes = Object.keys(doc.responses ?? {}).filter((code) => code.startsWith('2'));
            return [`${method.toUpperCase()} ${path}`, Number(codes.sort()[0])] as const;
          }),
      ),
    );
    const wrong = allEndpoints('admin').filter(
      (endpoint) => statuses.get(`${endpoint.method} ${endpoint.path}`) !== endpoint.status,
    );
    expect(wrong.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual([]);
  });

  it('assigns a known auth mode to every endpoint', () => {
    const labels = allEndpoints('admin').map((endpoint) => authLabel(endpoint.auth));
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(authLabel('bearer')).toBe('API key (Bearer)');
    expect(authLabel('cookie')).toBe('Session cookie');
  });

  it('searches by path, method and scope', () => {
    expect(allEndpoints('admin').some((endpoint) => endpoint.path === '/v1/chat/completions')).toBe(
      true,
    );

    const byPath = filterApiDocs('/admin/users', 'admin');
    expect(byPath).toHaveLength(1);
    const [pathMatch] = byPath;
    expect(pathMatch?.endpoints.length ?? 0).toBeGreaterThan(0);
    expect(pathMatch?.endpoints.every((endpoint) => endpoint.path.startsWith('/admin/users'))).toBe(
      true,
    );

    const byMethod = filterApiDocs('POST');
    expect(byMethod.flatMap((match) => match.endpoints).every((e) => e.method === 'POST')).toBe(true);

    const byField = filterApiDocs('amountMicro', 'admin');
    expect(byField.flatMap((match) => match.endpoints).some((e) => e.path === '/payments/intents')).toBe(
      true,
    );

    const byScope = filterApiDocs('embeddings');
    expect(byScope.flatMap((match) => match.endpoints).some((e) => e.scope === 'embeddings')).toBe(
      true,
    );

    const byGroupTitle = filterApiDocs('payments', 'admin');
    expect(byGroupTitle.map((match) => match.group.id)).toContain('payments');
    expect(byGroupTitle.some((match) => match.group.id === 'payments')).toBe(true);

    expect(filterApiDocs('   ', 'admin').length).toBe(API_GROUPS.length);
    expect(filterApiDocs('   ', 'anonymous').length).toBe(visibleApiGroups('anonymous').length);
    expect(filterApiDocs('definitely-not-a-route')).toEqual([]);
  });
});
