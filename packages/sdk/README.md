# @gateway/sdk

Generated TypeScript types for the Unified LLM Gateway HTTP contract. Types only — this package
ships no runtime client and no fetch wrapper. Clients bring their own HTTP layer (fetch, axios,
openapi-fetch) and import the generated `paths`/`components` types.

## Generate

```bash
pnpm sdk:generate
```

This runs `openapi-typescript` inside this package and rewrites `src/schema.d.ts` from
[`docs/requirements/contracts/openapi.json`](../../docs/requirements/contracts/openapi.json) — the
same file the API publishes at `/openapi.json`. The output is committed, so a contract change shows
up as a reviewable diff instead of appearing at build time. CI fails if the API's generated OpenAPI
document drifts from the committed one.

## Usage

```ts
import type { GatewayPaths, GatewaySchemas } from '@gateway/sdk';

type ChatRequest = GatewaySchemas['ChatCompletionDto'];
type ModelsPath = GatewayPaths['/v1/models'];
```

The package is private to the workspace (`"private": true`); it is not published to a registry.
