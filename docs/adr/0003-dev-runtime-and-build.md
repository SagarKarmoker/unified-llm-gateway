# 0003. Dev runtime is tsx; deployment build is deferred

Status: Accepted (revisit before M2 exit)
Date: 2026-12-02
Deciders: Tech Lead
Related: `apps/api/package.json`, `tsconfig.base.json`, shared_memory.md AD-3/AD-4

## Context
The workspace ships TypeScript source in `packages/*` and consumes it from `apps/api` without a
build step. NestJS normally relies on `emitDecoratorMetadata` for constructor-injection type
metadata, which esbuild (and therefore tsx) does not emit.

## Options
1. **tsx + explicit `@Inject(TOKEN)` tokens** — zero build step, fast loop; no reflected metadata.
2. **SWC/`@swc-node/register`** — emits decorator metadata; extra toolchain and config.
3. **tsc project references / `nest build`** — canonical, slow, requires building packages first.

## Decision
Option 1 for Sprint 0 and Sprint 1. All DI uses string/Symbol tokens with explicit `@Inject`.
`pnpm typecheck` (`tsc --noEmit`) is the type gate; there is no compiled artifact yet.

## Consequences
- A provider added without an explicit token will fail at runtime with a Nest resolution error, not
  at compile time — reviewers must check tokens.
- Deployment (containers) needs a real build: adopt SWC or project references when hosting is decided
  (open decision D9). This ADR is superseded at that point.
- `experimentalDecorators` and `emitDecoratorMetadata` stay on in `tsconfig.base.json` so a later
  switch to SWC needs no code changes.
