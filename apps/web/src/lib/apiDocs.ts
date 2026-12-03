/**
 * API reference content for the in-app docs page.
 *
 * Every endpoint documents its **input format** (`input`) and **output format** (`output`) as field
 * tables, plus a status code; the main customer endpoints also carry a runnable example. This is
 * data, not JSX, so the role-based visibility, search and input/output coverage can be unit tested.
 *
 * Visibility is role-aware (`audience`): a signed-out visitor sees only the OpenAI-compatible
 * surface, a signed-in account also sees the console and customer payments, and operator or
 * infrastructure surfaces are shown only to an admin. The served Swagger UI and `/openapi.json`
 * expose the same customer-facing subset (see `apps/api/src/swagger.ts`).
 *
 * When a route is added to the API, add it here, to `docs/16-api-reference.md` and to the committed
 * contract.
 */

export type ApiAuth = 'bearer' | 'cookie' | 'signature' | 'none';

export type ApiAudience = 'public' | 'user' | 'admin';

export type ApiViewer = 'anonymous' | 'user' | 'admin';

const AUDIENCE_RANK: Record<ApiAudience, number> = { public: 0, user: 1, admin: 2 };

/** One row of a request or response format table. */
export interface ApiField {
  readonly name: string;
  readonly type: string;
  readonly required?: boolean;
  readonly description?: string;
}

export interface ApiEndpoint {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly auth: ApiAuth;
  /** Required API-key scope, when the endpoint is key-authenticated. */
  readonly scope?: string;
  /** Success status code, as declared in the contract. */
  readonly status: number;
  readonly summary: string;
  readonly detail?: string;
  /** Input format: request body fields, then query/path parameters. */
  readonly input: readonly ApiField[];
  /** Output format: fields of the success response body. */
  readonly output: readonly ApiField[];
  /** Human note for inputs that are not a JSON body, e.g. query parameters. */
  readonly inputNote?: string;
  /** Human note for an empty or non-JSON success response. */
  readonly outputNote?: string;
  readonly request?: string;
  readonly response?: string;
  readonly notes?: readonly string[];
  /** Overrides the group audience for a single endpoint (defaults to the group's). */
  readonly audience?: ApiAudience;
}

export interface ApiGroup {
  readonly id: string;
  readonly title: string;
  readonly blurb: string;
  readonly audience: ApiAudience;
  readonly endpoints: readonly ApiEndpoint[];
}

const AUTH_LABELS: Record<ApiAuth, string> = {
  bearer: 'API key (Bearer)',
  cookie: 'Session cookie',
  signature: 'Provider signature',
  none: 'Public',
};

export function authLabel(auth: ApiAuth): string {
  return AUTH_LABELS[auth];
}

/* ---------------------------------------------------------------- reusable shapes */

const MICRO = 'string · micro-USD';

const MESSAGE_FIELDS: readonly ApiField[] = [
  { name: 'role', type: 'enum: system | user | assistant', required: true, description: 'Speaker of the message.' },
  { name: 'content', type: 'string', required: true, description: 'Message text.' },
  { name: 'name', type: 'string', description: 'Optional participant name.' },
];

const CHAT_REQUEST: readonly ApiField[] = [
  { name: 'model', type: 'string', required: true, description: 'Public alias, e.g. `mock/echo`.' },
  { name: 'messages', type: 'array<ChatMessage>', required: true, description: '`{role, content}` turns, oldest first.' },
  { name: 'stream', type: 'boolean', description: '`true` returns `text/event-stream` instead of JSON.' },
  { name: 'temperature', type: 'number', description: '0–2 sampling temperature.' },
  { name: 'top_p', type: 'number', description: '0–1 nucleus sampling.' },
  { name: 'stop', type: 'string | string[]', description: 'Up to 4 stop sequences.' },
  { name: 'max_tokens', type: 'integer', description: 'Legacy cap on generated tokens.' },
  { name: 'max_completion_tokens', type: 'integer', description: 'Preferred cap on generated tokens.' },
];

const CHAT_RESPONSE: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Completion id.' },
  { name: 'object', type: 'string', description: '`chat.completion`, or `chat.completion.chunk` while streaming.' },
  { name: 'model', type: 'string', description: 'Alias that served the request.' },
  { name: 'choices', type: 'array<choice>', description: '`{index, message | delta, finish_reason}`.' },
  { name: 'choices[].message.role', type: 'string', description: '`assistant`.' },
  { name: 'choices[].message.content', type: 'string', description: 'Generated text.' },
  { name: 'choices[].finish_reason', type: 'enum: stop | length | content_filter', description: 'Why generation ended.' },
  { name: 'usage.prompt_tokens', type: 'integer', description: 'Billed prompt tokens.' },
  { name: 'usage.completion_tokens', type: 'integer', description: 'Billed completion tokens.' },
  { name: 'usage.total_tokens', type: 'integer', description: 'Prompt + completion.' },
  { name: 'usage.charge_micro', type: MICRO, description: 'Amount settled for this request.' },
];

const BALANCE_OUTPUT: readonly ApiField[] = [
  { name: 'availableMicro', type: MICRO, description: 'Spendable balance.' },
  { name: 'reservedMicro', type: MICRO, description: 'Held by in-flight requests.' },
  { name: 'currency', type: 'string', description: 'Always `USD`.' },
];

const KEY_OUTPUT: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Key id, used for revoke.' },
  { name: 'name', type: 'string', description: 'Label you chose.' },
  { name: 'prefix', type: 'string', description: 'Displayable prefix, e.g. `sk_ullm_ab12…`.' },
  { name: 'scopes', type: 'array<string>', description: 'Granted scopes.' },
  { name: 'createdAt', type: 'ISO-8601 timestamp', description: 'Creation time.' },
  { name: 'lastUsedAt', type: 'ISO-8601 timestamp | null', description: 'Last successful call.' },
  { name: 'revokedAt', type: 'ISO-8601 timestamp | null', description: 'Set when revoked.' },
];

const ME_OUTPUT: readonly ApiField[] = [
  { name: 'user.id', type: 'string', description: 'Account id.' },
  { name: 'user.name', type: 'string', description: 'Display name.' },
  { name: 'user.email', type: 'string', description: 'Account email.' },
  { name: 'user.role', type: 'enum: user | admin', description: 'Platform role.' },
  { name: 'user.disabled', type: 'boolean', description: 'Access state.' },
  { name: 'balance.availableMicro', type: MICRO, description: 'Spendable balance.' },
  { name: 'balance.reservedMicro', type: MICRO, description: 'Held by in-flight requests.' },
];

const USAGE_ROW: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Usage record id.' },
  { name: 'requestId', type: 'string', description: 'Request that produced it.' },
  { name: 'model', type: 'string', description: 'Alias called.' },
  { name: 'provider', type: 'string', description: 'Provider that served it.' },
  { name: 'promptTokens', type: 'integer', description: 'Billed prompt tokens.' },
  { name: 'completionTokens', type: 'integer', description: 'Billed completion tokens.' },
  { name: 'costMicro', type: MICRO, description: 'Provider cost.' },
  { name: 'priceMicro', type: MICRO, description: 'Amount charged after margin.' },
  { name: 'createdAt', type: 'ISO-8601 timestamp', description: 'Request time.' },
];

const USAGE_OUTPUT: readonly ApiField[] = [
  { name: 'data', type: 'array<UsageRecord>', description: 'Rows for this page.' },
  { name: 'total', type: 'integer', description: 'Rows matching the filter.' },
  { name: 'lifetime.requests', type: 'integer', description: 'All-time request count.' },
  { name: 'lifetime.chargedMicro', type: MICRO, description: 'All-time amount charged.' },
  { name: 'lifetime.promptTokens', type: 'integer', description: 'All-time prompt tokens.' },
  { name: 'lifetime.completionTokens', type: 'integer', description: 'All-time completion tokens.' },
];

const USER_ROW: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Account id.' },
  { name: 'name', type: 'string', description: 'Display name.' },
  { name: 'email', type: 'string', description: 'Account email.' },
  { name: 'role', type: 'enum: user | admin', description: 'Platform role.' },
  { name: 'disabled', type: 'boolean', description: 'Access state.' },
  { name: 'disabledReason', type: 'string | null', description: 'Why access was removed.' },
  { name: 'balanceMicro', type: MICRO, description: 'Current balance.' },
  { name: 'requests', type: 'integer', description: 'Billed requests.' },
  { name: 'chargedMicro', type: MICRO, description: 'Amount charged.' },
  { name: 'createdAt', type: 'ISO-8601 timestamp', description: 'Signup time.' },
];

const LEDGER_OUTPUT: readonly ApiField[] = [
  { name: 'availableMicro', type: MICRO, description: 'Spendable balance.' },
  { name: 'reservedMicro', type: MICRO, description: 'Held by in-flight requests.' },
  { name: 'entries[].id', type: 'integer', description: 'Append-only entry id.' },
  { name: 'entries[].kind', type: 'enum: credit | reserve | debit | release', description: 'Movement type.' },
  { name: 'entries[].amountMicro', type: MICRO, description: 'Always positive.' },
  { name: 'entries[].ref', type: 'string', description: 'Request id, payment id or adjustment reason.' },
  { name: 'entries[].createdAt', type: 'ISO-8601 timestamp', description: 'Entry time.' },
  { name: 'holds[].id', type: 'string', description: 'Hold id.' },
  { name: 'holds[].amountMicro', type: MICRO, description: 'Reserved amount.' },
  { name: 'holds[].status', type: 'enum: open | settled', description: 'Hold state.' },
];

const SETTINGS_FIELDS: readonly ApiField[] = [
  { name: 'marginBps', type: 'integer', description: 'Platform margin in basis points (1000 = 10%).' },
  { name: 'rateLimitBurst', type: 'integer', description: 'Per-key burst bucket size.' },
  { name: 'rateLimitPerMinute', type: 'integer', description: 'Per-key sustained limit.' },
  { name: 'rateLimitIpBurst', type: 'integer', description: 'Per-IP pre-auth burst.' },
  { name: 'rateLimitIpPerMinute', type: 'integer', description: 'Per-IP sustained limit.' },
  { name: 'rateLimitAdminBurst', type: 'integer', description: 'Admin-session burst.' },
  { name: 'rateLimitAdminPerMinute', type: 'integer', description: 'Admin-session sustained limit.' },
  { name: 'rateLimitIpnBurst', type: 'integer', description: 'IPN-per-IP burst.' },
  { name: 'rateLimitIpnPerMinute', type: 'integer', description: 'IPN-per-IP sustained limit.' },
  { name: 'ipnMaxAgeSeconds', type: 'integer', description: 'Reject signed IPN events older than this (0 disables).' },
  { name: 'minTopupMicro', type: MICRO, description: 'Minimum top-up.' },
];

const PROVIDER_FIELDS: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Provider id, e.g. `mock`.' },
  { name: 'name', type: 'string', description: 'Display name.' },
  { name: 'adapter', type: 'string', description: 'Adapter implementation, e.g. `openai-compatible`.' },
  { name: 'baseUrl', type: 'string | null', description: 'Upstream base URL.' },
  { name: 'credentialsEnv', type: 'string | null', description: 'Environment variable holding the key — never the key itself.' },
  { name: 'enabled', type: 'boolean', description: 'Whether routes through it are eligible.' },
  { name: 'priority', type: 'integer', description: 'Default route priority.' },
];

const MODEL_FIELDS: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Public alias.' },
  { name: 'enabled', type: 'boolean', description: 'Whether the alias is callable.' },
  { name: 'contextWindow', type: 'integer | null', description: 'Advertised context size.' },
  { name: 'routes', type: 'array<route>', description: '`{providerId, providerModel, priority, enabled}` ordered by priority.' },
  { name: 'pricing', type: 'object | null', description: 'List price in force: prompt/completion micro per 1k.' },
];

const CATALOG_MODEL: readonly ApiField[] = [
  { name: 'id', type: 'string', description: 'Callable alias.' },
  { name: 'provider.name', type: 'string', description: 'Provider that serves it.' },
  { name: 'contextWindow', type: 'integer | null', description: 'Advertised context size.' },
  { name: 'pricing.promptMicroPer1k', type: MICRO, description: 'List price per 1k prompt tokens, after margin.' },
  { name: 'pricing.completionMicroPer1k', type: MICRO, description: 'List price per 1k completion tokens, after margin.' },
];

/* ------------------------------------------------------------------------ content */

export const API_GROUPS: readonly ApiGroup[] = [
  {
    id: 'gateway',
    title: 'Gateway',
    audience: 'public',
    blurb:
      'The OpenAI-compatible surface. Point any OpenAI SDK at this base URL and authenticate with an API key.',
    endpoints: [
      {
        method: 'POST',
        path: '/v1/chat/completions',
        auth: 'bearer',
        scope: 'chat',
        status: 201,
        summary: 'Create a chat completion',
        detail:
          'Reserves credit, calls the highest-priority healthy route, relays the response, then settles the real token cost. `stream: true` switches to Server-Sent Events.',
        input: CHAT_REQUEST,
        output: CHAT_RESPONSE,
        request: `curl -s "$GATEWAY_URL/v1/chat/completions" \\
  -H "Authorization: Bearer $GATEWAY_KEY" \\
  -H "content-type: application/json" \\
  -d '{
        "model": "mock/echo",
        "messages": [{"role": "user", "content": "hello"}],
        "temperature": 0.2,
        "max_completion_tokens": 256
      }'`,
        response: `{
  "id": "chatcmpl_01H...",
  "object": "chat.completion",
  "model": "mock/echo",
  "choices": [
    { "index": 0, "message": { "role": "assistant", "content": "hello" }, "finish_reason": "stop" }
  ],
  "usage": { "prompt_tokens": 4, "completion_tokens": 2, "total_tokens": 6, "charge_micro": "12" }
}`,
        notes: [
          'Reserves before calling; a request with insufficient balance returns 402 and never reaches a provider.',
          'Failover happens only before the first token, so streamed text is never duplicated.',
          'With `stream: true` the final SSE frame carries usage and the charge instead of a JSON body.',
        ],
      },
      {
        method: 'POST',
        path: '/v1/embeddings',
        auth: 'bearer',
        scope: 'embeddings',
        status: 201,
        summary: 'Create embeddings',
        detail: 'Billed per prompt token; embedding output is free.',
        input: [
          { name: 'model', type: 'string', required: true, description: 'Public alias.' },
          { name: 'input', type: 'string | string[]', required: true, description: 'Text to embed.' },
          { name: 'dimensions', type: 'integer', description: 'Optional output size, provider permitting.' },
          { name: 'encoding_format', type: 'enum: float | base64', description: 'Vector encoding.' },
        ],
        output: [
          { name: 'object', type: 'string', description: 'Always `list`.' },
          { name: 'data[].index', type: 'integer', description: 'Position of the input.' },
          { name: 'data[].embedding', type: 'array<number>', description: 'The vector.' },
          { name: 'model', type: 'string', description: 'Alias that served the request.' },
          { name: 'usage.prompt_tokens', type: 'integer', description: 'Billed prompt tokens.' },
          { name: 'usage.charge_micro', type: MICRO, description: 'Amount settled.' },
        ],
        request: `curl -s "$GATEWAY_URL/v1/embeddings" \\
  -H "Authorization: Bearer $GATEWAY_KEY" \\
  -H "content-type: application/json" \\
  -d '{ "model": "mock/echo", "input": ["alpha", "beta"] }'`,
      },
      {
        method: 'GET',
        path: '/v1/models',
        auth: 'bearer',
        scope: 'models',
        status: 200,
        summary: 'List models available to the caller',
        detail: 'Only enabled aliases your key may call, in the OpenAI list shape.',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'object', type: 'string', description: 'Always `list`.' },
          { name: 'data[].id', type: 'string', description: 'Public alias.' },
          { name: 'data[].object', type: 'string', description: 'Always `model`.' },
          { name: 'data[].owned_by', type: 'string', description: 'Provider that serves it.' },
          { name: 'data[].context_window', type: 'integer | null', description: 'Advertised context size.' },
        ],
      },
      {
        method: 'GET',
        path: '/v1/credits/balance',
        auth: 'bearer',
        scope: 'credits',
        status: 200,
        summary: 'Prepaid credit balance',
        detail: 'Integer micro-USD (1 USD = 1,000,000), plus the reserved amount currently in flight.',
        input: [],
        inputNote: 'No input.',
        output: BALANCE_OUTPUT,
      },
    ],
  },
  {
    id: 'console',
    title: 'Console (session)',
    audience: 'user',
    blurb:
      'Everything the signed-in workspace uses. Authenticated with the Better Auth session cookie, never an API key.',
    endpoints: [
      {
        method: 'GET',
        path: '/console/me',
        auth: 'cookie',
        status: 200,
        summary: 'Current session, role and credit balance',
        input: [],
        inputNote: 'No input.',
        output: ME_OUTPUT,
      },
      {
        method: 'GET',
        path: '/console/keys',
        auth: 'cookie',
        status: 200,
        summary: 'List API keys',
        detail: 'Prefix, scopes and last use only — the secret is never returned again.',
        input: [],
        inputNote: 'No input.',
        output: [{ name: 'data', type: 'array<ApiKey>', description: 'Keys, newest first.' }, ...KEY_OUTPUT],
      },
      {
        method: 'POST',
        path: '/console/keys',
        auth: 'cookie',
        status: 201,
        summary: 'Create an API key',
        input: [
          { name: 'name', type: 'string', required: true, description: 'Label for the key.' },
          { name: 'scopes', type: 'array<enum: chat | embeddings | models | credits>', description: 'Defaults to `chat` + `models`.' },
        ],
        output: [{ name: 'secret', type: 'string', description: '`sk_ullm_…` — returned exactly once.' }, ...KEY_OUTPUT],
        request: `{ "name": "prod-web", "scopes": ["chat", "models"] }`,
        notes: ['The secret is not stored; if you lose it, revoke the key and create another.'],
      },
      {
        method: 'DELETE',
        path: '/console/keys/{id}',
        auth: 'cookie',
        status: 204,
        summary: 'Revoke an API key',
        detail: 'Takes effect immediately: the verification cache entry is evicted.',
        input: [{ name: 'id', type: 'string (path)', required: true, description: 'Key id from the list.' }],
        output: [],
        outputNote: '204 No Content — empty body.',
      },
      {
        method: 'GET',
        path: '/console/usage',
        auth: 'cookie',
        status: 200,
        summary: 'Paged usage records and lifetime totals',
        input: [
          { name: 'limit', type: 'integer (query)', description: 'Page size.' },
          { name: 'offset', type: 'integer (query)', description: 'Rows to skip.' },
          { name: 'model', type: 'string (query)', description: 'Filter by alias.' },
          { name: 'from', type: 'ISO-8601 date (query)', description: 'Start of range.' },
          { name: 'to', type: 'ISO-8601 date (query)', description: 'End of range.' },
        ],
        output: USAGE_OUTPUT,
        notes: ['Used by the usage page and its CSV export.'],
      },
      {
        method: 'GET',
        path: '/console/usage/daily',
        auth: 'cookie',
        status: 200,
        summary: 'Daily request count and charge',
        detail: 'Zero-filled trailing window in UTC days, for the overview chart.',
        input: [{ name: 'days', type: 'integer (query)', description: 'Window length; defaults to 30.' }],
        output: [
          { name: 'data[].date', type: 'ISO-8601 date', description: 'UTC day.' },
          { name: 'data[].requests', type: 'integer', description: 'Requests that day.' },
          { name: 'data[].chargedMicro', type: MICRO, description: 'Amount charged that day.' },
          { name: 'data[].promptTokens', type: 'integer', description: 'Prompt tokens that day.' },
          { name: 'data[].completionTokens', type: 'integer', description: 'Completion tokens that day.' },
        ],
      },
      {
        method: 'GET',
        path: '/console/invoices',
        auth: 'cookie',
        status: 200,
        summary: 'Recent top-up invoices, newest first',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'data[].id', type: 'string', description: 'Invoice id.' },
          { name: 'data[].amountMicro', type: MICRO, description: 'Amount requested.' },
          { name: 'data[].status', type: 'enum: pending | confirming | finished | failed | expired', description: 'Provider state, mirrored locally.' },
          { name: 'data[].provider', type: 'string', description: 'Always `nowpayments`.' },
          { name: 'data[].createdAt', type: 'ISO-8601 timestamp', description: 'Creation time.' },
        ],
      },
      {
        method: 'POST',
        path: '/console/chat/completions',
        auth: 'cookie',
        status: 201,
        summary: 'Playground chat completion, billed to the session user',
        detail:
          'Same input format as `/v1/chat/completions`, but no API key leaves the browser. `stream: true` returns SSE.',
        input: CHAT_REQUEST,
        output: CHAT_RESPONSE,
        notes: [
          'Billed exactly like an API call; the audit trail records `apiKeyId: "console"`.',
          'Conversation history stays in the browser and is not stored server-side.',
        ],
      },
    ],
  },
  {
    id: 'admin',
    title: 'Admin (session + role)',
    audience: 'admin',
    blurb:
      'Platform operations. Requires a session cookie and `role = "admin"`. API keys are rejected here.',
    endpoints: [
      {
        method: 'GET',
        path: '/admin/overview',
        auth: 'cookie',
        status: 200,
        summary: 'Platform counters',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'users', type: 'integer', description: 'Accounts, excluding disabled.' },
          { name: 'requests24h', type: 'integer', description: 'Billed requests in the last 24 hours.' },
          { name: 'chargedMicro24h', type: MICRO, description: 'Amount charged in the last 24 hours.' },
          { name: 'revenueMicro', type: MICRO, description: 'Lifetime amount charged.' },
          { name: 'openHolds', type: 'integer', description: 'Holds currently reserving funds.' },
          { name: 'providers', type: 'integer', description: 'Registered providers.' },
        ],
      },
      {
        method: 'GET',
        path: '/admin/contract',
        auth: 'cookie',
        status: 200,
        summary: 'Complete OpenAPI document',
        detail:
          'The unfiltered contract, including operator and infrastructure paths. `/docs` and `/openapi.json` serve the customer-facing subset only.',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'openapi', type: 'string', description: 'Contract version, e.g. `3.0.0`.' },
          { name: 'info', type: 'object', description: 'Title, version, description.' },
          { name: 'paths', type: 'object', description: 'Every operation, including admin and ops.' },
          { name: 'components.schemas', type: 'object', description: 'Request/response DTO schemas.' },
        ],
      },
      {
        method: 'GET',
        path: '/admin/providers',
        auth: 'cookie',
        status: 200,
        summary: 'List providers',
        input: [],
        inputNote: 'No input.',
        output: [{ name: 'data', type: 'array<Provider>', description: 'Registered providers.' }, ...PROVIDER_FIELDS],
      },
      {
        method: 'POST',
        path: '/admin/providers',
        auth: 'cookie',
        status: 201,
        summary: 'Register a provider',
        detail: 'Credentials are referenced by environment variable name — never stored in the row.',
        input: [
          { name: 'id', type: 'string', required: true, description: 'Provider id, e.g. `openai`.' },
          { name: 'name', type: 'string', required: true, description: 'Display name.' },
          { name: 'adapter', type: 'string', required: true, description: 'Adapter, e.g. `openai-compatible`.' },
          { name: 'baseUrl', type: 'string', description: 'Upstream base URL.' },
          { name: 'credentialsEnv', type: 'string', description: 'Environment variable holding the key.' },
          { name: 'enabled', type: 'boolean', description: 'Defaults to true.' },
          { name: 'priority', type: 'integer', description: 'Defaults to 100.' },
        ],
        output: PROVIDER_FIELDS,
      },
      {
        method: 'PATCH',
        path: '/admin/providers/{id}',
        auth: 'cookie',
        status: 200,
        summary: 'Enable/disable or reprioritise a provider',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Provider id.' },
          { name: 'enabled', type: 'boolean', description: 'New access state.' },
          { name: 'priority', type: 'integer', description: 'New default priority.' },
          { name: 'baseUrl', type: 'string', description: 'New upstream URL.' },
        ],
        output: PROVIDER_FIELDS,
      },
      {
        method: 'GET',
        path: '/admin/providers/health',
        auth: 'cookie',
        status: 200,
        summary: 'Live provider health',
        detail: 'One bounded probe per registered provider; drives the circuit-breaker display.',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'data[].id', type: 'string', description: 'Provider id.' },
          { name: 'data[].healthy', type: 'boolean', description: 'Probe result.' },
          { name: 'data[].latencyMs', type: 'integer | null', description: 'Probe latency.' },
          { name: 'data[].checkedAt', type: 'ISO-8601 timestamp', description: 'Probe time.' },
        ],
      },
      {
        method: 'GET',
        path: '/admin/models',
        auth: 'cookie',
        status: 200,
        summary: 'List model aliases',
        input: [],
        inputNote: 'No input.',
        output: [{ name: 'data', type: 'array<Model>', description: 'Aliases with routes and pricing.' }, ...MODEL_FIELDS],
      },
      {
        method: 'POST',
        path: '/admin/models',
        auth: 'cookie',
        status: 201,
        summary: 'Create an alias',
        input: [
          { name: 'id', type: 'string', required: true, description: 'Public alias, e.g. `openai/gpt-4o-mini`.' },
          { name: 'contextWindow', type: 'integer', description: 'Advertised context size.' },
          { name: 'enabled', type: 'boolean', description: 'Defaults to true.' },
        ],
        output: MODEL_FIELDS,
        request: `{ "id": "openai/gpt-4o-mini", "contextWindow": 128000 }`,
      },
      {
        method: 'PATCH',
        path: '/admin/models/{id}',
        auth: 'cookie',
        status: 200,
        summary: 'Enable/disable an alias or change its upstream id',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Alias.' },
          { name: 'enabled', type: 'boolean', description: 'New access state.' },
          { name: 'contextWindow', type: 'integer', description: 'New advertised context size.' },
        ],
        output: MODEL_FIELDS,
      },
      {
        method: 'POST',
        path: '/admin/models/{id}/routes',
        auth: 'cookie',
        status: 201,
        summary: 'Bind an alias to a provider',
        detail: 'Lower `priority` is tried first; the same alias usually has two routes at different priorities.',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Alias.' },
          { name: 'providerId', type: 'string', required: true, description: 'Provider id.' },
          { name: 'providerModel', type: 'string', required: true, description: "The provider's own model id." },
          { name: 'priority', type: 'integer', description: 'Lower is tried first; default 100.' },
          { name: 'enabled', type: 'boolean', description: 'Defaults to true.' },
        ],
        output: [{ name: 'alias', type: 'string', description: 'Alias.' }, ...MODEL_FIELDS.slice(3)],
        request: `{ "providerId": "openai", "providerModel": "gpt-4o-mini", "priority": 10 }`,
      },
      {
        method: 'DELETE',
        path: '/admin/models/{id}/routes/{providerId}',
        auth: 'cookie',
        status: 204,
        summary: 'Remove a provider binding',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Alias.' },
          { name: 'providerId', type: 'string (path)', required: true, description: 'Provider binding to remove.' },
        ],
        output: [],
        outputNote: '204 No Content — empty body.',
      },
      {
        method: 'GET',
        path: '/admin/models/{id}/pricing',
        auth: 'cookie',
        status: 200,
        summary: 'Pricing history for an alias',
        detail: 'Append-only, newest first.',
        input: [{ name: 'id', type: 'string (path)', required: true, description: 'Alias.' }],
        output: [
          { name: 'data[].id', type: 'string', description: 'Rule id.' },
          { name: 'data[].marginBps', type: 'integer', description: 'Margin applied.' },
          { name: 'data[].costPromptMicroPer1k', type: MICRO, description: 'Provider cost per 1k prompt tokens.' },
          { name: 'data[].costCompletionMicroPer1k', type: MICRO, description: 'Provider cost per 1k completion tokens.' },
          { name: 'data[].effectiveFrom', type: 'ISO-8601 timestamp', description: 'When the rule took effect.' },
          { name: 'data[].createdBy', type: 'string | null', description: 'Acting admin.' },
        ],
      },
      {
        method: 'POST',
        path: '/admin/pricing',
        auth: 'cookie',
        status: 201,
        summary: 'Append a pricing rule',
        input: [
          { name: 'modelId', type: 'string', required: true, description: 'Alias to price.' },
          { name: 'marginBps', type: 'integer', description: 'Margin in basis points; default 1000.' },
          { name: 'costPromptMicroPer1k', type: MICRO, description: 'Provider cost per 1k prompt tokens.' },
          { name: 'costCompletionMicroPer1k', type: MICRO, description: 'Provider cost per 1k completion tokens.' },
        ],
        output: [
          { name: 'id', type: 'string', description: 'New rule id.' },
          { name: 'modelId', type: 'string', description: 'Alias.' },
          { name: 'effectiveFrom', type: 'ISO-8601 timestamp', description: 'When it took effect.' },
        ],
        request: `{
  "modelId": "openai/gpt-4o-mini",
  "marginBps": 1000,
  "costPromptMicroPer1k": "150000",
  "costCompletionMicroPer1k": "600000"
}`,
        notes: ['Prices are per 1,000 tokens in integer micro-USD. Historical rules are never edited.'],
      },
      {
        method: 'POST',
        path: '/admin/holds/reap',
        auth: 'cookie',
        status: 201,
        summary: 'Release stranded holds',
        detail: 'Recovers funds from requests that crashed after reserving.',
        input: [{ name: 'olderThanMinutes', type: 'integer', description: 'Age threshold; default 15.' }],
        output: [
          { name: 'released', type: 'integer', description: 'Holds released.' },
          { name: 'amountMicro', type: MICRO, description: 'Funds returned to balances.' },
        ],
      },
      {
        method: 'POST',
        path: '/admin/registry/reload',
        auth: 'cookie',
        status: 201,
        summary: 'Reload the catalog into the routing registry',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'providers', type: 'integer', description: 'Providers loaded.' },
          { name: 'models', type: 'integer', description: 'Aliases loaded.' },
          { name: 'routes', type: 'integer', description: 'Routes loaded.' },
        ],
      },
      {
        method: 'GET',
        path: '/admin/settings',
        auth: 'cookie',
        status: 200,
        summary: 'Platform settings (margin, rate limits, minimum top-up)',
        input: [],
        inputNote: 'No input.',
        output: SETTINGS_FIELDS,
      },
      {
        method: 'PUT',
        path: '/admin/settings',
        auth: 'cookie',
        status: 200,
        summary: 'Update platform settings',
        detail: 'Applies to new requests without a restart; audited.',
        input: SETTINGS_FIELDS.map((field) => ({ ...field, required: false })),
        output: SETTINGS_FIELDS,
        notes: ['Invalid environment overrides are ignored with a warning, never silently clamped.'],
      },
      {
        method: 'GET',
        path: '/admin/reconciliation',
        auth: 'cookie',
        status: 200,
        summary: 'Internal money-path consistency check',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'ok', type: 'boolean', description: 'True when every invariant holds.' },
          { name: 'checked', type: 'integer', description: 'Accounts checked.' },
          { name: 'mismatches', type: 'array<object>', description: 'Accounts where balance, entries or holds disagree.' },
        ],
      },
      {
        method: 'GET',
        path: '/admin/reconciliation/provider',
        auth: 'cookie',
        status: 200,
        summary: 'Compare stored payment events against provider state',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'matched', type: 'integer', description: 'Payments that agree.' },
          { name: 'skippedSynthetic', type: 'integer', description: 'Test payments excluded.' },
          { name: 'mismatches', type: 'array<object>', description: 'Disagreements needing review.' },
        ],
        notes: ['Synthetic/test payment ids are skipped and reported, never credited.'],
      },
      {
        method: 'GET',
        path: '/admin/users',
        auth: 'cookie',
        status: 200,
        summary: 'Platform users with balance, activity and access state',
        input: [
          { name: 'q', type: 'string (query)', description: 'Search email or name.' },
          { name: 'limit', type: 'integer (query)', description: 'Page size.' },
          { name: 'offset', type: 'integer (query)', description: 'Rows to skip.' },
        ],
        output: [{ name: 'data', type: 'array<PlatformUser>', description: 'Matching accounts.' }, { name: 'total', type: 'integer', description: 'Matches before paging.' }, ...USER_ROW.slice(4)],
      },
      {
        method: 'GET',
        path: '/admin/users/{id}',
        auth: 'cookie',
        status: 200,
        summary: 'One user with sessions, keys and recent usage',
        input: [{ name: 'id', type: 'string (path)', required: true, description: 'Account id.' }],
        output: [
          { name: 'user', type: 'PlatformUser', description: 'Account with role and access state.' },
          { name: 'balanceMicro', type: MICRO, description: 'Current balance.' },
          { name: 'sessions[].id', type: 'string', description: 'Session id.' },
          { name: 'sessions[].ipAddress', type: 'string | null', description: 'Client IP.' },
          { name: 'sessions[].userAgent', type: 'string | null', description: 'Client user agent.' },
          { name: 'keys', type: 'array<ApiKey>', description: 'Keys with prefix and last use.' },
          { name: 'usage', type: 'array<UsageRecord>', description: 'Recent charged requests.' },
        ],
      },
      {
        method: 'PATCH',
        path: '/admin/users/{id}',
        auth: 'cookie',
        status: 200,
        summary: 'Change a role or disable/re-enable access',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Account id.' },
          { name: 'role', type: 'enum: user | admin', description: 'New role.' },
          { name: 'disabled', type: 'boolean', description: 'Remove or restore access.' },
          { name: 'disabledReason', type: 'string', description: 'Required with `disabled: true`.' },
        ],
        output: USER_ROW,
        request: `{ "disabled": true, "disabledReason": "abuse report #128" }`,
        notes: [
          'Refused for yourself and for the last enabled admin.',
          'Disabling keeps sessions and keys but blocks both immediately and evicts the key cache.',
        ],
      },
      {
        method: 'POST',
        path: '/admin/users/{id}/sessions/revoke',
        auth: 'cookie',
        status: 200,
        summary: 'Sign a user out of the console',
        detail: 'Cookies only; API keys are unaffected.',
        input: [{ name: 'id', type: 'string (path)', required: true, description: 'Account id.' }],
        output: [{ name: 'revoked', type: 'integer', description: 'Sessions invalidated.' }],
      },
      {
        method: 'GET',
        path: '/admin/users/{id}/ledger',
        auth: 'cookie',
        status: 200,
        summary: 'Balance, recent entries and open holds',
        input: [{ name: 'id', type: 'string (path)', required: true, description: 'Account id.' }],
        output: LEDGER_OUTPUT,
      },
      {
        method: 'POST',
        path: '/admin/users/{id}/adjustments',
        auth: 'cookie',
        status: 201,
        summary: 'Compensating credit or debit',
        detail: 'Writes a ledger entry and an audit row; a reason is required.',
        input: [
          { name: 'id', type: 'string (path)', required: true, description: 'Account id.' },
          { name: 'amountMicro', type: MICRO, required: true, description: 'Signed delta; negative debits.' },
          { name: 'reason', type: 'string', required: true, description: 'Why the adjustment was made.' },
        ],
        output: [
          { name: 'entryId', type: 'integer', description: 'Ledger entry id.' },
          { name: 'availableMicro', type: MICRO, description: 'Balance after the adjustment.' },
        ],
        notes: ['The only sanctioned way to change a balance; negative deltas cannot push it below zero.'],
      },
    ],
  },
  {
    id: 'payments',
    title: 'Payments',
    audience: 'user',
    blurb: 'Crypto top-ups via NowPayments. All top-ups are final: no refunds, no tax handling, no KYC.',
    endpoints: [
      {
        method: 'POST',
        path: '/payments/intents',
        auth: 'cookie',
        status: 201,
        summary: 'Create a crypto top-up invoice',
        detail: 'Minimum amount comes from `minTopupMicro` (default $1.00). Live invoices need `ALLOW_LIVE_PAYMENTS=true`.',
        input: [{ name: 'amountMicro', type: MICRO, required: true, description: 'Amount to top up, at least `minTopupMicro`.' }],
        output: [
          { name: 'id', type: 'string', description: 'Our intent id.' },
          { name: 'amountMicro', type: MICRO, description: 'Amount requested.' },
          { name: 'provider', type: 'string', description: 'Always `nowpayments`.' },
          { name: 'status', type: 'enum: pending | confirming | finished | failed | expired', description: 'Initial state is `pending`.' },
          { name: 'invoiceUrl', type: 'string', description: 'Hosted checkout URL to redirect the customer to.' },
        ],
        request: `{ "amountMicro": "5000000" }`,
      },
      {
        method: 'POST',
        path: '/payments/nowpayments/ipn',
        auth: 'signature',
        audience: 'admin',
        status: 200,
        summary: 'NowPayments IPN callback',
        detail:
          'HMAC-SHA512 over the raw request body, with a replay window. Credited exactly once per provider payment id; duplicates are recorded but never re-credited.',
        input: [
          { name: 'x-nowpayments-sig', type: 'string (header)', required: true, description: 'HMAC-SHA512 of the raw body; sorted-key JSON.' },
          { name: 'payment_id', type: 'string', required: true, description: 'Provider payment id.' },
          { name: 'payment_status', type: 'string', required: true, description: '`waiting`, `confirming`, `confirmed`, `finished`, `failed`, `expired`.' },
          { name: 'price_amount', type: 'number', required: true, description: 'Fiat amount.' },
          { name: 'price_currency', type: 'string', required: true, description: 'Fiat currency, e.g. `usd`.' },
          { name: 'order_id', type: 'string', required: true, description: 'Our intent id.' },
        ],
        output: [{ name: 'ok', type: 'boolean', description: 'True when the event was accepted (credited or already applied).' }],
        notes: [
          'Called by NowPayments, not by clients.',
          'Amount mismatches are flagged for review and do not credit.',
        ],
      },
    ],
  },
  {
    id: 'public',
    title: 'Public',
    audience: 'public',
    blurb: 'Unauthenticated read-only surfaces used by the marketing pages.',
    endpoints: [
      {
        method: 'GET',
        path: '/public/models',
        auth: 'none',
        status: 200,
        summary: 'Public model catalog',
        detail: 'Aliases with provider, context window and list price (after platform margin). Cached for 30 s.',
        input: [],
        inputNote: 'No input.',
        output: [{ name: 'data', type: 'array<CatalogModel>', description: 'Callable aliases with list prices.' }, ...CATALOG_MODEL],
      },
    ],
  },
  {
    id: 'ops',
    title: 'Operations',
    audience: 'admin',
    blurb: 'Probes and metrics for the platform, not for customers.',
    endpoints: [
      {
        method: 'GET',
        path: '/healthz',
        auth: 'none',
        status: 200,
        summary: 'Liveness probe',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'status', type: 'string', description: '`ok` while the process serves traffic.' },
          { name: 'uptimeSeconds', type: 'integer', description: 'Process uptime.' },
        ],
      },
      {
        method: 'GET',
        path: '/readyz',
        auth: 'none',
        status: 200,
        summary: 'Readiness probe',
        detail: 'Reports database and Redis reachability and the payment environment.',
        input: [],
        inputNote: 'No input.',
        output: [
          { name: 'databaseReachable', type: 'boolean', description: 'Bounded database ping.' },
          { name: 'redisReachable', type: 'boolean', description: 'Bounded Redis ping.' },
          { name: 'paymentsProvider', type: 'string', description: '`mock` or `nowpayments`.' },
          { name: 'livePaymentsAllowed', type: 'boolean', description: 'Whether live invoices may be created.' },
          { name: 'providers', type: 'integer', description: 'Registered providers.' },
        ],
      },
      {
        method: 'GET',
        path: '/metrics',
        auth: 'none',
        status: 200,
        summary: 'Prometheus metrics',
        input: [{ name: 'x-metrics-token', type: 'string (header)', description: 'Required when `METRICS_TOKEN` is set.' }],
        output: [
          { name: 'http_requests_total', type: 'counter', description: 'Requests by route, method and status.' },
          { name: 'http_request_duration_ms', type: 'histogram', description: 'Latency by route.' },
          { name: 'gateway_requests_total', type: 'counter', description: 'Billed gateway requests.' },
          { name: 'gateway_charged_micro_total', type: 'counter', description: 'Amount charged.' },
          { name: 'gateway_tokens_total', type: 'counter', description: 'Tokens billed.' },
          { name: 'gateway_spans_total', type: 'counter', description: 'Stage spans recorded.' },
        ],
        outputNote: 'Prometheus text exposition format, not JSON.',
        notes: ['Guard with `METRICS_TOKEN` when set, and restrict at the network layer in production.'],
      },
    ],
  },
];

/* ------------------------------------------------------------------------ selectors */

/** Groups an audience is allowed to see, in display order. */
export function visibleApiGroups(viewer: ApiViewer = 'anonymous'): readonly ApiGroup[] {
  const rank = AUDIENCE_RANK[viewer === 'anonymous' ? 'public' : viewer];
  return API_GROUPS.filter((group) => AUDIENCE_RANK[group.audience] <= rank).map((group) => ({
    ...group,
    endpoints: group.endpoints.filter(
      (endpoint) => AUDIENCE_RANK[endpoint.audience ?? group.audience] <= rank,
    ),
  }));
}

/** Flat list of every endpoint the viewer may see, used by the search box and by tests. */
export function allEndpoints(viewer: ApiViewer = 'admin'): readonly ApiEndpoint[] {
  return visibleApiGroups(viewer).flatMap((group) => group.endpoints);
}

/** Endpoint count shown in the docs header, for the given viewer. */
export function endpointCount(viewer: ApiViewer = 'anonymous'): number {
  return allEndpoints(viewer).length;
}

export interface ApiMatch {
  readonly group: ApiGroup;
  readonly endpoints: readonly ApiEndpoint[];
}

/**
 * Case-insensitive substring match over method, path, summary, detail, scope, field names and group
 * title, restricted to what the viewer may see. An empty query returns the viewer's full reference.
 */
export function filterApiDocs(query: string, viewer: ApiViewer = 'anonymous'): readonly ApiMatch[] {
  const visible = visibleApiGroups(viewer);
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return visible.map((group) => ({ group, endpoints: group.endpoints }));
  }
  return visible
    .map((group) => {
      if (group.title.toLowerCase().includes(needle) || group.blurb.toLowerCase().includes(needle)) {
        return { group, endpoints: group.endpoints };
      }
      const endpoints = group.endpoints.filter((endpoint) =>
        [
          endpoint.method,
          endpoint.path,
          endpoint.summary,
          endpoint.detail ?? '',
          endpoint.scope ?? '',
          ...endpoint.input.map((field) => field.name),
          ...endpoint.output.map((field) => field.name),
        ]
          .join(' ')
          .toLowerCase()
          .includes(needle),
      );
      return { group, endpoints };
    })
    .filter((match) => match.endpoints.length > 0);
}
