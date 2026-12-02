# Unified LLM Gateway

Unified, OpenAI-compatible gateway over multiple LLM providers with a prepaid credit ledger and
crypto top-ups (NowPayments). See [`AGENTS.md`](./AGENTS.md) for the scope contract and
[`docs/index.md`](./docs/index.md) for the SDLC.

## Status

Sprint 0 (foundation). Nothing is billable or auth-guarded yet — see
[`shared_memory.md`](./shared_memory.md) for the live board.

## Quickstart

```bash
pnpm install
cp .env.example .env
pnpm compose:up      # postgres + redis
pnpm test            # unit tests (no infra required)
pnpm typecheck
pnpm dev             # api on :3000, swagger at /docs
```

Smoke check:

```bash
curl -s localhost:3000/healthz
curl -s localhost:3000/v1/models
curl -s localhost:3000/readyz
```

## Layout

```
apps/api              NestJS HTTP surface (/v1, console, admin)
packages/config        typed, fail-fast environment schema
packages/contracts     money, error taxonomy, chat contracts (single source of truth)
packages/ledger        append-only credit ledger port + in-memory reference implementation
packages/providers     provider ports, mock provider, model→provider registry
infra/docker/compose   local postgres + redis
docs/                  SDLC, requirements, architecture, ADRs, runbooks
shared_memory.md       agile board and agent handoff protocol
```

## Conventions

- Money is integer micro-USD (`bigint`). Floats are banned on the money path.
- Errors are branchable by code, never by message.
- New provider = new `LlmProvider` implementation + registry entry; nothing else changes.
