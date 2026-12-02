import type { components, paths } from './schema';

/**
 * Unified LLM Gateway SDK: the HTTP contract types plus a typed, dependency-free client.
 *
 * `./schema` is generated from `docs/requirements/contracts/openapi.json`; run `pnpm sdk:generate`
 * after any contract change. The client in `./client` has no runtime dependencies — it only needs
 * `fetch`, so it runs unchanged in Node 20+ and in browsers.
 */
export type { $defs, components, operations, paths, webhooks } from './schema';

/** Every documented HTTP path and its operations. */
export type GatewayPaths = paths;

/** All request/response schemas declared under `components.schemas`. */
export type GatewaySchemas = components['schemas'];

export { createGatewayClient } from './client';
export type {
  ChatCompletionChoice,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionUsage,
  ChatCompletionsResource,
  ChatMessage,
  CreditsResource,
  CreditBalance,
  EmbeddingItem,
  EmbeddingsRequest,
  EmbeddingsResource,
  EmbeddingsResponse,
  EmbeddingsUsage,
  GatewayCharge,
  GatewayClient,
  GatewayClientOptions,
  GatewayFetch,
  ModelCard,
  ModelList,
  ModelsResource,
} from './client';

export { GatewayApiError, isGatewayApiError } from './errors';
export type { GatewayApiErrorOptions } from './errors';
