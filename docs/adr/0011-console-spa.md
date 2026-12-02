# 0011. Console is a Vite + React SPA against the same origin

Status: Accepted
Date: 2026-12-02
Deciders: Tech Lead
Related: `apps/web`, docs/05-design.md, ADR-0007

## Context
`docs/05-design.md` sketched `apps/web` as Next.js. The console needs session-cookie auth, a few
tables and forms, and one static build to serve from the VM; there is no server-rendering or SEO
requirement (it is behind a login).

## Options
1. **Next.js** — SSR/RSC, but a Node server process on a 4 GB VM and extra build/runtime surface.
2. **Vite + React SPA, same-origin behind a proxy** — one static bundle, cookie auth works without
   CORS, dev proxy keeps the session first-party.
3. **Server-rendered templates from NestJS** — no second stack, but poor DX for the console.

## Decision
Option 2. `apps/web` builds to static assets; in development Vite proxies `/api`, `/console`,
`/admin`, `/v1`, `/payments` to `:3000`. In production the static build is served from the same
origin as the api (reverse proxy), so cookies stay first-party. `TRUSTED_ORIGINS` must list the
console origin for both dev and prod.

## Consequences
- No SSR; the console is a client of the public API, which keeps the API contract honest.
- Auth flows call Better Auth endpoints directly (`/api/auth/*`) with `credentials: 'include'`.
- The admin UI is a thin layer over `/admin/*`; every action is audited server-side, so the UI
  cannot grant itself powers.
- Two origins to configure (`TRUSTED_ORIGINS`, proxy) instead of one process.
- Real frontend polish (design system, model browsing) is tracked as follow-up; the current shell is
  functional, not final.
