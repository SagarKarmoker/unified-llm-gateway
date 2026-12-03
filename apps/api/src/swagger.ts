import { DocumentBuilder, type OpenAPIObject } from '@nestjs/swagger';

/**
 * Single source of truth for the published OpenAPI metadata.
 *
 * Both the live Swagger UI (`main.ts`) and the committed contract generator
 * (`apps/api/scripts/openapi.ts`) build the document from this function, so the generated
 * `docs/requirements/contracts/openapi.json` can never drift from what `/docs` serves.
 */
export function buildSwaggerConfig(): ReturnType<DocumentBuilder['build']> {
  return new DocumentBuilder()
    .setTitle('Unified LLM Gateway API')
    .setDescription(
      [
        'One OpenAI-compatible surface in front of a DB-driven provider catalog, with prepaid',
        'per-token billing and an append-only credit ledger.',
        '',
        '**Auth planes** — `/v1/*` takes a bearer API key (`sk_ullm_…`) with scopes; `/console/*`,',
        '`/admin/*` and `/payments/intents` take the Better Auth session cookie; `/public/*` is open.',
        '',
        '**Errors** — every failure returns a stable `error.code` (branch on that, never on the',
        'message) plus `x-request-id` for support.',
        '',
        '**Money** — integer micro-USD, 1 USD = 1,000,000. Prepaid only; no refunds.',
        '',
        'This document is the customer-facing subset. Operators and infrastructure paths are',
        'omitted; admins can fetch the complete contract from `GET /admin/contract`.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .setContact('Platform Owner', '', 'support@example.com')
    .setLicense('Proprietary', '')
    .addServer('http://localhost:3000', 'Local development')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', description: 'Gateway API key, e.g. sk_ullm_…' },
      'bearer',
    )
    .addCookieAuth(
      'better-auth.session_token',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'better-auth.session_token',
        description: 'Console session cookie (never accepted on /v1/*)',
      },
      'cookie',
    )
    .addTag('chat', 'OpenAI-compatible chat completions (bearer key, `chat` scope)')
    .addTag('embeddings', 'Embeddings, billed per prompt token (bearer key)')
    .addTag('models', 'Model discovery for the calling key (bearer key)')
    .addTag('credits', 'Prepaid balance for the calling key (bearer key)')
    .addTag('console', 'Signed-in workspace endpoints (session cookie)')
    .addTag('payments', 'Crypto top-ups via NowPayments')
    .addTag('public', 'Unauthenticated read-only catalog')
    .build();
}

/**
 * Path prefixes that must never appear in the publicly served contract. The in-app reference and
 * this filter must agree: a customer may read about the surfaces they can call, never operator or
 * infrastructure endpoints.
 */
const PUBLIC_EXCLUDED_PREFIXES = ['/admin', '/metrics', '/payments/nowpayments/ipn'] as const;

export function isPublicPath(path: string): boolean {
  return !PUBLIC_EXCLUDED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * Customer-facing subset of the generated document, served at `/docs` and `/openapi.json`.
 * The complete document stays committed in git and is available to admins at `/admin/contract`.
 */
export function filterPublicDocument(document: OpenAPIObject): OpenAPIObject {
  const paths = Object.fromEntries(
    Object.entries(document.paths ?? {}).filter(([path]) => isPublicPath(path)),
  );
  return {
    ...document,
    paths: paths as OpenAPIObject['paths'],
    tags: document.tags?.filter((tag) => tag.name !== 'admin' && tag.name !== 'ops'),
  };
}

let fullDocument: OpenAPIObject | null = null;

/** Called once at bootstrap so the admin contract endpoint can return the complete document. */
export function setFullOpenApiDocument(document: OpenAPIObject): void {
  fullDocument = document;
}

export function getFullOpenApiDocument(): OpenAPIObject {
  if (fullDocument === null) {
    throw new Error('OpenAPI document requested before bootstrap completed');
  }
  return fullDocument;
}
