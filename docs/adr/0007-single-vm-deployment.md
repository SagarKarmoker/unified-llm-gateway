# 0007. Single 4 GB VM deployment

Status: Accepted
Date: 2026-12-02
Deciders: Platform Owner
Related: ADR-0003, ADR-0004, docs/08-release.md, `Dockerfile`, `infra/docker/compose/docker-compose.prod.yml`

## Context
The owner provisions one 4 GB VM. There is no managed Postgres/Redis, no Kubernetes, and no
requirement for horizontal scale at launch. The runtime currently executes TypeScript through
`@swc-node/register` (ADR-0004) because Nest/Swagger need decorator metadata.

## Options
1. **Managed services + 2× app replicas** — better isolation, but costs more than the VM budget and
   adds providers to operate.
2. **Single VM, all services in one compose file** — cheapest, one host to back up and monitor;
   resource contention must be budgeted explicitly.
3. **Compile to JS and run a minimal image** — smallest runtime, but the monorepo build
   (workspace packages compiled in dependency order) is extra work before launch.

## Decision
Option 2 for launch, with memory budgets:

| Service | Limit | Notes |
|---|---|---|
| api | 1.0 GB | single replica; Node heap ~768 MB |
| postgres | 1.5 GB | `shared_buffers=256MB`, `work_mem=8MB`, pgdata volume |
| redis | 300 MB | `maxmemory 256mb`, `allkeys-lru` (rate-limit buckets are disposable) |
| host reserve | ~1.0 GB | OS, docker, logs, build cache |

The image runs `node -r @swc-node/register apps/api/src/main.ts` in `NODE_ENV=production`
(option 3 is a follow-up, TD-2). Postgres and Redis are **not** exposed publicly; only the api port
is published, behind a reverse proxy for TLS.

## Consequences
- One VM = one failure domain. Backups (pg_dump + volume snapshot) and off-host copies are mandatory;
  RTO 30 min still holds via restore-into-compose.
- Scaling is vertical. A second replica requires moving Redis rate-limit state (already shared) and
  circuit-breaker state (TD-14), and lifting the PgBouncer-less connection ceiling.
- The image carries the SWC loader and a filtered install (api + worker + root). Measured
  **673 MB → 381 MB** after removing a `chown -R` layer that duplicated the whole tree and excluding
  `apps/web` + tests; ~87 MB of dev-only packages remain until a compiled build lands (TD-2/TD-35).
- Console assets are not in the image: `apps/web` builds separately and is served same-origin
  (ADR-0011).
- Memory limits are enforced in compose so a leak restarts one service instead of OOM-killing the host.
- `NOWPAYMENTS_*`, `BETTER_AUTH_SECRET`, `DATABASE_URL` are supplied as compose secrets/env, never
  baked into the image.
- The runtime uses an explicit register file (`infra/docker/register.cjs`) because `@swc-node/register`
  could not be relied on to discover `.swcrc`/tsconfig inside the image; without decorator metadata
  Nest fails to parse `@Module`. The prod compose project is named `unified-llm-gateway-prod` so its
  Postgres volume never aliases the dev stack's.
