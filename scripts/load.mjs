/**
 * Load smoke for the billed chat path (manual gate, not CI).
 *
 *   pnpm dev   # api running
 *   pnpm load:smoke
 *
 * Raises the rate limit for the run, drives concurrent requests against the mock provider, then
 * restores the previous limits and reports latency plus non-2xx counts.
 */
import { execFileSync } from 'node:child_process';
import autocannon from 'autocannon';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const CONNECTIONS = Number(process.env.LOAD_CONNECTIONS ?? 20);
const DURATION = Number(process.env.LOAD_SECONDS ?? 10);
const P95_BUDGET_MS = Number(process.env.LOAD_P95_BUDGET_MS ?? 500);

const email = `load+${Date.now()}@test.local`;
const password = 'correct-horse-battery';

function cookieFrom(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  return raw.map((entry) => entry.split(';')[0]).join('; ');
}

async function call(path, init = {}, cookie) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      origin: BASE,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined, response };
}

const signup = await call('/api/auth/sign-up/email', {
  method: 'POST',
  body: JSON.stringify({ name: 'Load', email, password }),
});
if (signup.status !== 200) throw new Error(`signup failed: ${signup.status} ${JSON.stringify(signup.body)}`);
const cookie = cookieFrom(signup.response);

execFileSync('pnpm', ['admin:grant', email], { stdio: 'ignore' });
const me = await call('/console/me', {}, cookie);
const userId = me.body.user.id;
execFileSync('pnpm', ['seed:credit', userId, '5'], { stdio: 'ignore' });

const previous = (await call('/admin/settings', {}, cookie)).body;
await call('/admin/settings', {
  method: 'PUT',
  body: JSON.stringify({ rateLimitBurst: 100000, rateLimitPerMinute: 1000000 }),
}, cookie);

const key = await call('/console/keys', { method: 'POST', body: JSON.stringify({ name: 'load' }) }, cookie);
const secret = key.body.secret;

const result = await autocannon({
  url: `${BASE}/v1/chat/completions`,
  connections: CONNECTIONS,
  duration: DURATION,
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
  body: JSON.stringify({
    model: 'mock/echo',
    messages: [{ role: 'user', content: 'load smoke request' }],
  }),
});

await call('/admin/settings', { method: 'PUT', body: JSON.stringify(previous) }, cookie);

const report = {
  connections: CONNECTIONS,
  seconds: DURATION,
  requests: result.requests.total,
  rps: Math.round(result.requests.average),
  latency: {
    p50: result.latency.p50,
    p90: result.latency.p90,
    p97_5: result.latency.p97_5,
    p99: result.latency.p99,
    max: result.latency.max,
  },
  non2xx: result.non2xx,
  errors: result.errors,
  timeouts: result.timeouts,
};

console.log(JSON.stringify(report, null, 2));

let failed = false;
if (result.non2xx > 0) {
  console.error(`FAIL: ${result.non2xx} non-2xx responses`);
  failed = true;
}
if (result.errors > 0 || result.timeouts > 0) {
  console.error(`FAIL: ${result.errors} errors, ${result.timeouts} timeouts`);
  failed = true;
}
if (result.latency.p97_5 > P95_BUDGET_MS) {
  console.error(`FAIL: p97.5 ${result.latency.p97_5}ms exceeds ${P95_BUDGET_MS}ms`);
  failed = true;
}
process.exit(failed ? 1 : 0);
