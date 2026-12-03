import { Badge, Card, EmptyState, ErrorBox, Loading, PageHeader, Snippet } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { chatSnippet, embeddingsSnippet } from '../snippets';
import type { ApiKeyRecord, PublicModel } from '../types';

function price(value: string): string {
  return `$${Number(value).toFixed(2)}`;
}

export function ModelDetailPage({ alias, signedIn }: { alias: string; signedIn: boolean }) {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const keys = useApi<{ data: ApiKeyRecord[] }>(signedIn ? '/console/keys' : null);
  const prefix = (keys.data?.data ?? []).find((key) => !key.revokedAt)?.prefix;
  const model = (models.data?.data ?? []).find((entry) => entry.id === alias);

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Model"
        title={alias}
        description="An alias is what clients call; the gateway resolves it to an ordered provider list."
        actions={
          <div className="inline">
            <a className="button" href="#/models">
              ← All models
            </a>
            {signedIn && (
              <a className="button primary" href="#/playground">
                Open in playground
              </a>
            )}
          </div>
        }
      />

      {models.error && <ErrorBox message={models.error} onRetry={models.reload} />}
      {models.loading && <Loading label="Loading model..." />}

      {!models.loading && !model && (
        <EmptyState
          title="This alias is not in the catalog"
          hint="It may have been disabled or removed. The catalog is the source of truth."
          action={
            <a className="button" href="#/models">
              Back to models
            </a>
          }
        />
      )}

      {model && (
        <>
          <section className="grid">
            <div className="stat-card">
              <span className="muted small">Provider</span>
              <strong>{model.provider.name}</strong>
            </div>
            <div className="stat-card">
              <span className="muted small">Routes</span>
              <strong>{model.routes}</strong>
            </div>
            <div className="stat-card">
              <span className="muted small">Context window</span>
              <strong>{model.contextWindow ? `${model.contextWindow.toLocaleString()} tokens` : '—'}</strong>
            </div>
            <div className="stat-card">
              <span className="muted small">Margin</span>
              <strong>{model.pricing ? `${(model.pricing.marginBps / 100).toFixed(0)}%` : '—'}</strong>
            </div>
          </section>

          <Card
            title="List price"
            description="Per 1M tokens, margin included. Billing settles from real usage after each request."
          >
            {model.pricing ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">Direction</th>
                    <th scope="col" className="num">
                      Per 1M tokens
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Prompt</td>
                    <td className="num mono">{price(model.pricing.promptUsdPer1M)}</td>
                  </tr>
                  <tr>
                    <td>Completion</td>
                    <td className="num mono">{price(model.pricing.completionUsdPer1M)}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <p className="muted small">
                No pricing rule is configured, so calls to this alias return{' '}
                <code className="inline-code">pricing_not_configured</code> instead of running free.
              </p>
            )}
          </Card>

          <Card
            title="Call it"
            description={prefix ? `Using your key ${prefix}…` : 'Create a key to run these requests.'}
            actions={
              !signedIn ? (
                <a className="button primary" href="#/signup">
                  Get a key
                </a>
              ) : !prefix ? (
                <a className="button primary" href="#/keys">
                  Create key
                </a>
              ) : undefined
            }
          >
            <Snippet code={chatSnippet(prefix, alias)} label="Copy the chat completion request" />
            <Snippet code={embeddingsSnippet(prefix, alias)} label="Copy the embeddings request" />
            <div className="inline wrap">
              <Badge tone="neutral">OpenAI-compatible</Badge>
              <Badge tone="neutral">Bearer auth</Badge>
              <Badge tone="neutral">Per-token billing</Badge>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
