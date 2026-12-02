import {
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  Snippet,
  TableWrap,
} from '../components/ui';
import { useApi } from '../hooks/useApi';
import { bearer, chatSnippet, embeddingsSnippet, modelsSnippet } from '../snippets';
import type { ApiKeyRecord } from '../types';

const MODEL_LIST_SHAPE = [
  '{',
  '  "object": "list",',
  '  "data": [',
  '    { "id": "MODEL_ALIAS", "object": "model", "owned_by": "PROVIDER_ID" }',
  '  ]',
  '}',
].join('\n');

const ERRORS = [
  { status: '401', code: 'invalid_api_key', action: 'Key missing, revoked or mistyped.' },
  { status: '402', code: 'insufficient_credits', action: 'Top up, then retry.' },
  { status: '403', code: 'model_not_allowed', action: 'The alias is not routed or your key lacks the scope.' },
  { status: '429', code: 'rate_limit_exceeded', action: 'Wait for Retry-After, then back off.' },
  { status: '502', code: 'provider_unavailable', action: 'Retry; failover tries the next provider.' },
  { status: '503', code: 'pricing_not_configured', action: 'Admin must add a pricing rule for the alias.' },
];

export function ModelsPage() {
  const keys = useApi<{ data: ApiKeyRecord[] }>('/console/keys');
  const activeKeys = (keys.data?.data ?? []).filter((key) => !key.revokedAt);
  const prefix = activeKeys[0]?.prefix;

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Reference"
        title="Models"
        description="Model IDs are resolved server-side to one or more providers. Ask the API for the catalog your key can call — there is no separate model dashboard for users."
      />

      {keys.error && <ErrorBox message={keys.error} onRetry={keys.reload} />}

      <Card
        title="1 · List available models"
        description="GET /v1/models — OpenAI-compatible list, filtered to enabled aliases."
        actions={
          keys.loading ? (
            <Loading label="Checking your keys…" />
          ) : prefix ? (
            <span className="pill mono">using {prefix}...</span>
          ) : undefined
        }
      >
        <Snippet code={modelsSnippet(prefix)} label="Copy the list-models request" />
        <p className="muted small">Response shape:</p>
        <Snippet code={MODEL_LIST_SHAPE} label="Copy the model list response shape" />
        {!activeKeys.length && !keys.loading && (
          <EmptyState
            title="You need an API key first"
            hint="The catalog endpoint authenticates with a bearer key, not the console session."
            action={
              <a className="button primary" href="#/keys">
                Create an API key
              </a>
            }
          />
        )}
      </Card>

      <Card
        title="2 · Call a model"
        description="POST /v1/chat/completions bills prompt + completion tokens against your prepaid credit."
      >
        <Snippet code={chatSnippet(prefix)} label="Copy the chat completion request" />
        <ul className="notes">
          <li>
            Replace <code>MODEL_ALIAS</code> with an <code>id</code> from the list response above.
          </li>
          <li>
            Add <code>"stream": true</code> for SSE chunks; the charge settles when the stream ends
            or the client disconnects.
          </li>
          <li>
            Send an <code>x-request-id</code> header to make retries idempotent.
          </li>
        </ul>
      </Card>

      <Card
        title="3 · Embeddings"
        description="POST /v1/embeddings — same key, billed per prompt token."
      >
        <Snippet code={embeddingsSnippet(prefix)} label="Copy the embeddings request" />
      </Card>

      <Card title="Errors you will meet" description="Branch on the code, never on the message.">
        <TableWrap>
          <table>
            <caption className="sr-only">Gateway error codes</caption>
            <thead>
              <tr>
                <th scope="col" className="num">
                  Status
                </th>
                <th scope="col">Code</th>
                <th scope="col">What to do</th>
              </tr>
            </thead>
            <tbody>
              {ERRORS.map((row) => (
                <tr key={row.code}>
                  <td className="num mono">{row.status}</td>
                  <td className="mono">{row.code}</td>
                  <td className="muted">{row.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <p className="muted small">
          Full contracts live in the{' '}
          <a className="link" href="/docs" target="_blank" rel="noreferrer">
            API reference
          </a>
          . Auth header helper: <code className="inline-code">{bearer(prefix)}</code>
        </p>
      </Card>
    </div>
  );
}
