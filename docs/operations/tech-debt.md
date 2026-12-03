# Tech-debt register

**Phase:** P6/P7 · **Owner:** Tech Lead · **Status:** v1.0 · **Review:** monthly and at every
milestone exit
Companion: [09 — Operations](../09-operations.md) · [Git history](#6-history) ·
[live board](../../shared_memory.md)

Every item carries a **trigger** — the event that turns it from acceptable to urgent. Debt with no
trigger is either fixed now or deleted from this list.

---

## 1. Open

| # | Item | Impact | Trigger | Plan |
|---|---|---|---|---|
| TD-2 | The production image runs TypeScript through the SWC loader instead of a compiled artifact (~87 MB of test-only packages remain) | Larger image, slower cold start | After launch | Add a compile step to the image build (ADR-0007 revisit) |
| TD-4 | `seed:credit` is non-idempotent by design | Local/dev only | — | Superseded by real prepaid top-ups; keep for tests only |
| TD-12 | Streaming chunk ids are derived from the request id; provider chunk ids are dropped | Clients that key on provider chunk ids | When a second provider lands | Map provider ids through, or document the substitution |
| TD-13 | No retry of the same provider — only failover to the next route | A transient blip promotes a worse route | With real provider error rates | Add one bounded same-provider retry before advancing |
| TD-14 | Circuit-breaker state is per-process, not shared | Two replicas disagree about a sick provider | >1 API replica | Move breaker state to Redis |
| TD-15 | In-process span tree only; no OTLP/distributed propagation | Traces stop at the process boundary | A second service or a collector appears | Add an OTLP exporter from `packages/observability` |
| TD-17 | The access-log path label uses the matched route; unmatched paths collapse to the raw path | Log cardinality on scanner traffic | If cardinality alarms | Normalise unknown paths to `unmatched` |
| TD-22 | The mock adapter can estimate its own cost when no price rule exists; real adapters require a rule | Mock-only divergence | Never (mock is dev-only) | Keep the fallback documented in the mock |
| TD-24 | No refund or exchange-rate handling for crypto amounts | Policy says no refunds, so this is intentional | Only if policy changes | Requires a policy change first |
| TD-28 | The settings cache is per-process (15 s TTL) | A settings change can take up to 15 s to reach every replica | >1 replica | Move to a Redis-backed cache with an invalidation message |
| TD-29 | `platform_settings` has no optimistic-concurrency check | Two admins editing at once: last write wins | >1 admin writing frequently | Add a `version` column and compare-and-set |
| TD-30 | The quick tunnel hostname changes on restart; invoices created against an old URL are dead | Dead invoice links after a tunnel restart | Go-live | Named Cloudflare tunnel + DNS (owner action) |
| TD-36 | p97.5 was 120–200 ms on the development laptop against the ≤80 ms NFR; the harness now exists and can gate | Unverified NFR | VM access | Run `pnpm bench` on the quiet VM; prepared statements; single Lua script for both buckets |
| TD-41 | The chaos drill is manual (`scripts/chaos.sh`) | Drills get skipped | Quarterly, and before launch | Schedule it, or at least calendar it |
| TD-42 | Load numbers from a laptop vary ±40% | NFR claims are not defensible | Before publishing any latency figure | Run the benchmark in CI or on the VM |
| TD-43 | Alerting rules are not wired to a channel (metrics exist, nobody is paged) | Incidents are noticed late | Go-live | Route `/metrics` alerts to a pager/webhook |
| TD-44 | Backups are scripted (`pnpm backup`) but not scheduled, and restore is only rehearsed manually | RPO/RTO are aspirational | Go-live | Cron the backup + a weekly restore rehearsal |
| TD-45 | No legal/policy pages (terms, privacy, acceptable use) | Signup without stated terms | Go-live | Owner/legal copy, then a public route |

## 2. Closed

| # | Item | Resolution |
|---|---|---|
| TD-1 | No coverage gate in CI | `pnpm test:coverage` in CI, thresholds 85/80/80/85 |
| TD-1b | Coverage below target | 93.2% statements with documented exclusions |
| TD-3 | No compose service for the API | Prod compose builds and runs api + worker |
| TD-5 | No admin bootstrap | `pnpm admin:grant` + `AdminGuard` |
| TD-6 | Session guard returned the wrong error code | `unauthorized` (401) for missing sessions; keys keep `invalid_api_key` |
| TD-7 | Charge was capped at the hold | `charge()` overage + `review: overage_uncovered` when uncollectable |
| TD-8 | No per-IP bucket | Per-IP pre-auth bucket; `TRUST_PROXY_HEADERS` controls the peer source |
| TD-8b | IP limits were env-only | In `platform_settings`, live without a restart |
| TD-9 | Ambiguous rate-limit headers | `RateLimit-*` = sustained per minute; `X-RateLimit-Burst-*` separate |
| TD-10 | Redis client had no shutdown | `onApplicationShutdown` + SIGTERM quit |
| TD-11 | No failover/retry | Priority failover before the first token |
| TD-16 | Metrics were unauthenticated | `METRICS_TOKEN` header check |
| TD-18 | No SDK types | `@gateway/sdk` + CI drift gate |
| TD-19 | Routing ignored the catalog | DB-driven routing (ADR-0010) |
| TD-20 | Admin routes were unthrottled | Admin session bucket (30/120, settings-editable) |
| TD-21 | The reaper had no scheduler | `apps/worker` |
| TD-23 | Invoice path unexercised | Live production invoice created |
| TD-25 | The IPN endpoint was unthrottled | IP bucket (30/60, settings-editable) |
| TD-26 | Intents never expired | `payments.expire` worker task |
| TD-27 | Reconciliation was unscheduled | Worker |
| TD-31 | No IPN replay window | `ipnMaxAgeSeconds` (default 3600) |
| TD-32 | Pending intents never expired | `payments.expire` worker task |
| TD-33 | Route priority was unused | Candidates sorted by `model_routes.priority` |
| TD-34 | Synthetic ids polluted provider reconciliation | Only real payment ids are looked up; skips are reported |
| TD-35 | Image included devDeps and the web app | 673 → 381 MB |
| TD-37 | `lastUsedAt` only updated on a cache miss | Throttled fire-and-forget touch on cache hits |
| TD-38 | Forwarded headers were always trusted | `TRUST_PROXY_HEADERS=false` buckets on the socket peer |
| TD-39 | `/readyz` did not ping Redis | Bounded Redis ping |
| TD-40 | Console gaps (search, detail, playground, dark mode) | Shipped in round 7 |

## 3. How to add an item

1. Give it the next `TD-n` and a one-line impact.
2. Name the **trigger** that makes it urgent. No trigger, no entry.
3. Link the mitigating test if one exists.
4. Cross-reference the live board so the sprint view and this register agree.

## 4. History

Debt is discovered in PR review, chaos drills, load runs and incident postmortems
([09 — Operations](../09-operations.md) §6). Items raised by an incident postmortem always get a
trigger and an owner.
