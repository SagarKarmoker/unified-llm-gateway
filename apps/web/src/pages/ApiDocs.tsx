import { useEffect, useMemo, useState } from 'react';
import { Card, Snippet } from '../components/ui';
import {
  allEndpoints,
  authLabel,
  endpointCount,
  filterApiDocs,
  visibleApiGroups,
  type ApiEndpoint,
  type ApiField,
  type ApiViewer,
} from '../lib/apiDocs';

const METHOD_CLASS: Record<ApiEndpoint['method'], string> = {
  GET: 'method-get',
  POST: 'method-post',
  PUT: 'method-put',
  PATCH: 'method-patch',
  DELETE: 'method-delete',
};

/** Stable DOM id for an endpoint, also used as the scroll-spy key. */
export function endpointId(endpoint: ApiEndpoint): string {
  return `api-${endpoint.method}-${endpoint.path.replace(/[^a-zA-Z0-9]+/g, '-')}`;
}

export function groupId(group: { id: string }): string {
  return `api-group-${group.id}`;
}

/** Request/response format table. Every endpoint documents both, by construction. */
function FieldTable({ fields }: { fields: readonly ApiField[] }) {
  return (
    <div className="api-fields">
      <table>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Type</th>
            <th scope="col">Description</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((field) => (
            <tr key={field.name}>
              <td>
                <code>{field.name}</code>
                {field.required && (
                  <span className="api-required" title="Required">
                    required
                  </span>
                )}
              </td>
              <td>
                <span className="api-type">{field.type}</span>
              </td>
              <td className="muted">{field.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FormatBlock({
  kind,
  fields,
  note,
}: {
  kind: 'Input' | 'Output';
  fields: readonly ApiField[];
  note?: string;
}) {
  const empty = fields.length === 0;
  return (
    <section className={`api-format api-format-${kind.toLowerCase()}`}>
      <h4>
        {kind} format
        {empty && note ? <span className="muted small"> — {note}</span> : null}
      </h4>
      {!empty && <FieldTable fields={fields} />}
    </section>
  );
}

function EndpointRow({ endpoint }: { endpoint: ApiEndpoint }) {
  return (
    <article className="api-endpoint" id={endpointId(endpoint)}>
      <header className="api-endpoint-head">
        <span className={`method ${METHOD_CLASS[endpoint.method]}`}>{endpoint.method}</span>
        <code className="api-path">{endpoint.path}</code>
        <span className="api-auth" title={authLabel(endpoint.auth)}>
          {authLabel(endpoint.auth)}
          {endpoint.scope ? ` · ${endpoint.scope}` : ''}
        </span>
      </header>
      <p className="api-summary">{endpoint.summary}</p>
      {endpoint.detail && <p className="muted small api-detail">{endpoint.detail}</p>}

      <div className="api-formats">
        <FormatBlock kind="Input" fields={endpoint.input} note={endpoint.inputNote} />
        <FormatBlock kind="Output" fields={endpoint.output} note={endpoint.outputNote} />
      </div>
      <p className="api-status muted small">
        Success: <code>{endpoint.status}</code>
        {endpoint.output.length > 0 ? ' · application/json' : ''}
      </p>

      {endpoint.request && <Snippet code={endpoint.request} label={`Copy ${endpoint.path} request`} />}
      {endpoint.response && (
        <details className="api-response">
          <summary>Example response</summary>
          <Snippet code={endpoint.response} label={`Copy ${endpoint.path} response`} />
        </details>
      )}
      {endpoint.notes && endpoint.notes.length > 0 && (
        <ul className="api-notes">
          {endpoint.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

/**
 * In-app API reference: content on the left, an "on this page" navigation on the right.
 *
 * Visibility is role-aware. A signed-out visitor sees only the OpenAI-compatible surface they can
 * call with a key; a signed-in account additionally sees the console and customer payment endpoints;
 * admin and infrastructure surfaces are shown only to an admin. Nothing sensitive is rendered for a
 * viewer who cannot call it.
 *
 * The search box filters both columns. Anchors are buttons rather than `href="#…"` links because
 * the app uses hash routing — a raw fragment link would be read as a route change.
 *
 * The generated OpenAPI document stays the source of truth: `/docs` serves Swagger UI and
 * `/openapi.json` the raw document.
 */
export function ApiDocsPage({ viewer = 'anonymous' }: { viewer?: ApiViewer }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string>('api-docs-top');
  const matches = useMemo(() => filterApiDocs(query, viewer), [query, viewer]);
  const shown = matches.reduce((total, match) => total + match.endpoints.length, 0);
  const total = endpointCount(viewer);
  const groups = useMemo(() => visibleApiGroups(viewer), [viewer]);
  const isAdmin = viewer === 'admin';

  // Scroll spy: highlight the endpoint currently in the reading band of the navigation.
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.api-endpoint'));
    if (nodes.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const first = visible[0]?.target.id;
        if (first) setActive(first);
      },
      { rootMargin: '-96px 0px -68% 0px', threshold: 0 },
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [matches]);

  const jump = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className={viewer === 'anonymous' ? 'api-docs' : 'api-docs in-console'}>
      <div className="api-docs-main" id="api-docs-top">
        <header className="api-docs-head">
          <span className="eyebrow">API reference</span>
          <h1 className="api-docs-title">Gateway API</h1>
          <p className="api-docs-sub">
            One OpenAI-compatible surface for every model alias, billed per token from prepaid credit.
            Authenticate <code>/v1/*</code> with a bearer API key and everything else with your
            session cookie.
          </p>
          {isAdmin ? (
            <p className="api-docs-note">
              You are signed in as an administrator, so the operator and infrastructure surfaces are
              included below.
            </p>
          ) : (
            <p className="api-docs-note">
              This is the customer-facing reference.{' '}
              {viewer === 'user' ? (
                <a href="#/docs">Signed-in surfaces are included.</a>
              ) : (
                <>
                  <a href="#/signin">Sign in</a> to also see the console endpoints, or see the{' '}
                  <a href="#/models">catalog</a> for available models.
                </>
              )}
            </p>
          )}
          <div className="api-docs-actions">
            <a className="button primary small" href="#/signup">
              Get an API key
            </a>
            <a className="ghost button small" href="/docs" target="_blank" rel="noreferrer">
              Swagger UI <span aria-hidden="true">↗</span>
            </a>
            <a className="ghost button small" href="/openapi.json" target="_blank" rel="noreferrer">
              OpenAPI JSON <span aria-hidden="true">↗</span>
            </a>
          </div>
        </header>

        <section className="api-quickstart">
          <Card title="Quickstart" description="Two headers, one body shape.">
            <Snippet
              label="Copy quickstart"
              code={`export GATEWAY_URL=http://localhost:3000
export GATEWAY_KEY=sk_ullm_...

curl -s "$GATEWAY_URL/v1/chat/completions" \\
  -H "Authorization: Bearer $GATEWAY_KEY" \\
  -H "content-type: application/json" \\
  -d '{"model":"mock/echo","messages":[{"role":"user","content":"hello"}]}'`}
            />
            <p className="muted small">
              Requests return <code>x-request-id</code>; quote it in support tickets. Errors carry a
              stable <code>error.code</code> — branch on that, never on the message.
            </p>
          </Card>
        </section>

        <div className="api-search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${total} endpoints — path, method or scope`}
            aria-label="Search API endpoints"
          />
          {query !== '' && (
            <button type="button" className="ghost small" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
          <span className="muted small api-search-count">
            {shown} of {total}
          </span>
        </div>

        {matches.length === 0 ? (
          <p className="empty">
            No endpoint matches “{query}”. Try a path fragment such as <code>/admin/users</code>.
          </p>
        ) : (
          matches.map((match) => (
            <section key={match.group.id} className="api-group" id={groupId(match.group)}>
              <div className="api-group-head">
                <h2>{match.group.title}</h2>
                <p className="muted small">{match.group.blurb}</p>
              </div>
              <div className="api-endpoints">
                {match.endpoints.map((endpoint) => (
                  <EndpointRow key={`${endpoint.method} ${endpoint.path}`} endpoint={endpoint} />
                ))}
              </div>
            </section>
          ))
        )}

        <p className="muted small api-docs-footnote">
          {allEndpoints(viewer).length} documented operations for your access level. The
          machine-readable contract lives at{' '}
          <a href="/openapi.json" target="_blank" rel="noreferrer">
            /openapi.json
          </a>{' '}
          and is generated from the running API; this page is the readable layer over it.
        </p>
      </div>

      <nav className="api-docs-toc" aria-label="On this page">
        <p className="api-toc-title">On this page</p>
        <button
          type="button"
          className={active === 'api-docs-top' ? 'api-toc-link active' : 'api-toc-link'}
          onClick={() => jump('api-docs-top')}
        >
          Overview
        </button>

        {(query.trim() === ''
          ? groups.map((group) => ({ group, endpoints: group.endpoints }))
          : matches
        ).map((match) => {
          const groupActive = match.endpoints.some((endpoint) => endpointId(endpoint) === active);
          return (
            <div key={match.group.id} className="api-toc-group">
              <button
                type="button"
                className={groupActive ? 'api-toc-link group active' : 'api-toc-link group'}
                onClick={() => jump(groupId(match.group))}
              >
                {match.group.title}
                <span className="muted"> {match.endpoints.length}</span>
              </button>
              <ul className="api-toc-list">
                {match.endpoints.map((endpoint) => (
                  <li key={`${endpoint.method} ${endpoint.path}`}>
                    <button
                      type="button"
                      className={
                        active === endpointId(endpoint) ? 'api-toc-link endpoint active' : 'api-toc-link endpoint'
                      }
                      onClick={() => jump(endpointId(endpoint))}
                      title={endpoint.summary}
                    >
                      <span className={`method-dot ${METHOD_CLASS[endpoint.method]}`} aria-hidden="true" />
                      <code>{endpoint.path}</code>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}

        <div className="api-toc-links">
          <a className="ghost button small" href="/docs" target="_blank" rel="noreferrer">
            Swagger UI ↗
          </a>
          <a className="ghost button small" href="/openapi.json" target="_blank" rel="noreferrer">
            openapi.json ↗
          </a>
        </div>
      </nav>
    </div>
  );
}
