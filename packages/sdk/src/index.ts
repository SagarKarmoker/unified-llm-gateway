import type { components, paths } from './schema';

/**
 * Type-only surface of the Unified LLM Gateway HTTP contract.
 *
 * `./schema` is generated from `docs/requirements/contracts/openapi.json`; run
 * `pnpm sdk:generate` after any contract change. No runtime code ships from this package.
 */
export type { $defs, components, operations, paths, webhooks } from './schema';

/** Every documented HTTP path and its operations. */
export type GatewayPaths = paths;

/** All request/response schemas declared under `components.schemas`. */
export type GatewaySchemas = components['schemas'];
