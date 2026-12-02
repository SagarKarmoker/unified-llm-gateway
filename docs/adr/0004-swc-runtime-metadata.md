# 0004. SWC runtime for decorator metadata

Status: Accepted (supersedes the runtime choice in 0003)
Date: 2026-12-02
Deciders: Tech Lead
Related: ADR-0003, `apps/api/package.json`, `.swcrc`, `apps/api/src/main.ts`

## Context
ADR-0003 chose `tsx` (esbuild) for the dev runtime. With controllers that take `@Body()`, `@Req()`
and `@Param()` arguments, `@nestjs/swagger` reads `design:paramtypes` to build the OpenAPI
document. esbuild does not emit that metadata, so the app crashed during bootstrap with
`TypeError: Cannot read properties of undefined (reading '0')` inside
`parameter-metadata-accessor`.

## Options
1. **Keep tsx, annotate every parameter manually** — Swagger parameters must be declared by hand,
   and any future Nest feature that reads reflected types breaks the same way.
2. **Switch to `@swc-node/register` with `legacyDecorator` + `decoratorMetadata`** — emits metadata,
   keeps the no-build loop, compiles workspace TS sources on require.
3. **Compile with `tsc` first** — canonical, but adds a build step to the inner loop now.

## Decision
Option 2. `.swcrc` enables `experimental`-style decorators with metadata; dev and start scripts run
`node -r @swc-node/register src/main.ts`. Explicit `@Inject(TOKEN)` usage stays, because tokens are
clearer at call sites and survive any future transpiler change.

## Consequences
- Startup is slightly slower than tsx but metadata-dependent features (Swagger, class-validator
  transform, Nest DI) work.
- The runtime is CommonJS; ESM-only dependencies would need a different loader.
- A production build (tsc, SWC emit or bundler) is still required before deployment — ADR-0003
  remains open on that point.
- Verification: `GET /openapi.json` lists all eight routes and both security schemes.
