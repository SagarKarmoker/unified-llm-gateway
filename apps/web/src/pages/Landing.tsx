import { useApi } from '../hooks/useApi';
import type { PublicModel } from '../types';

const FEATURES = [
  {
    title: 'One friendly contract',
    body: 'Chat, streaming and embeddings share one OpenAI-compatible shape. Point an existing SDK at the base URL and keep your client code.',
  },
  {
    title: 'Failover, not error pages',
    body: 'Each alias is bound to an ordered provider list. A failure before the first token moves to the next provider; after that the stream is settled, never retried into duplicate text.',
  },
  {
    title: 'Prepaid, auditable credit',
    body: 'Funds are reserved before a request and settled from real usage afterwards. The ledger is append-only, so every charge can be replayed and reconciled.',
  },
  {
    title: 'Operated, not guessed',
    body: 'Margin, per-model prices and rate limits are admin-tunable. Provider health, usage and reconciliation are part of the console, not a spreadsheet.',
  },
];

const STEPS = [
  { n: '01', title: 'Create a key', body: 'Sign up, open Keys and copy the secret once. It is stored as a scrypt hash from then on.' },
  { n: '02', title: 'Top up credit', body: 'Create a crypto invoice; the signed callback credits your balance exactly once.' },
  { n: '03', title: 'Call any alias', body: 'Send an OpenAI-shaped request. Tokens are metered and settled per request, with the charge in the response.' },
];

export function LandingPage() {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const preview = (models.data?.data ?? []).slice(0, 6);
  const providers = [...new Set(preview.map((model) => model.provider.name))];

  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">Unified LLM gateway</span>
          <h1>
            One API.
            <br />
            Every model.
          </h1>
          <p className="hero-sub">
            Run every workload through one OpenAI-compatible API. Prepaid credit, per-token
            billing, automatic failover, and a console that shows exactly where the money went.
          </p>
          <div className="hero-actions">
            <a className="button primary" href="#/signup">
              Get an API key
            </a>
            <a className="button" href="#/models">
              Browse models
            </a>
          </div>
          <dl className="hero-stats">
            <div>
              <dd>3</dd>
              <dt>surfaces</dt>
            </div>
            <div>
              <dd>1</dd>
              <dt>endpoint</dt>
            </div>
            <div>
              <dd>$0</dd>
              <dt>monthly minimum</dt>
            </div>
          </dl>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="orbit orbit-1" />
          <div className="orbit orbit-2" />
          <div className="orbit orbit-3" />
          <div className="orbit-core">
            <span className="orbit-core-dot" />
            <span className="orbit-core-label">/v1</span>
          </div>
          <span className="orbit-chip chip-1">chat</span>
          <span className="orbit-chip chip-2">stream</span>
          <span className="orbit-chip chip-3">embed</span>
          <span className="orbit-chip chip-4">failover</span>
          <span className="orbit-chip chip-5">meter</span>
          <span className="orbit-chip chip-6">ledger</span>
        </div>
      </section>

      <section className="provider-strip" aria-label="Compatible providers">
        <span className="provider-strip-label">Compatible with</span>
        <div className="provider-strip-list">
          <span>OpenAI</span>
          <span>Any OpenAI-compatible API</span>
          {providers.map((name) => (
            <span key={name}>{name}</span>
          ))}
        </div>
      </section>

      <section className="feature-band" aria-label="Why this gateway">
        {FEATURES.map((feature) => (
          <article className="feature" key={feature.title}>
            <h3>{feature.title}</h3>
            <p className="muted">{feature.body}</p>
          </article>
        ))}
      </section>

      <section className="section" id="how">
        <div className="section-head">
          <span className="eyebrow">How it works</span>
          <h2>From zero to a billed request in three steps</h2>
        </div>
        <div className="steps-grid">
          {STEPS.map((step) => (
            <article className="step" key={step.n}>
              <span className="step-number">{step.n}</span>
              <h3>{step.title}</h3>
              <p className="muted">{step.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section" id="models-preview">
        <div className="section-head row">
          <div>
            <span className="eyebrow">Catalog</span>
            <h2>Models, without a second integration</h2>
          </div>
          <a className="button" href="#/models">
            All models
          </a>
        </div>

        {preview.length === 0 ? (
          <p className="muted">
            The catalog is empty on this deployment. An admin can seed it with{' '}
            <code className="inline-code">pnpm catalog:seed</code>.
          </p>
        ) : (
          <ul className="model-list compact">
            {preview.map((model) => (
              <li className="model-card" key={model.id}>
                <div className="model-body">
                  <div className="model-title-row">
                    <h3>
                      <a href={`#/models/${encodeURIComponent(model.id)}`}>{model.id}</a>
                    </h3>
                    {model.routes > 1 && <span className="badge">{model.routes} routes</span>}
                  </div>
                  <p className="muted small">by {model.provider.name}</p>
                  <p className="model-price">
                    {model.pricing
                      ? `$${Number(model.pricing.promptUsdPer1M).toFixed(2)}/M in · $${Number(
                          model.pricing.completionUsdPer1M,
                        ).toFixed(2)}/M out`
                      : 'Price on request'}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section" id="pricing">
        <div className="card split pricing-card">
          <div className="stack-tight">
            <span className="eyebrow">Pricing</span>
            <h2>Pay for what you use. Nothing else.</h2>
            <p className="muted">
              Every request is priced from provider cost plus the platform margin, settled from
              prepaid credit, and written to an append-only ledger. No subscription, no seat fee, no
              card on file — top up with crypto when you need more.
            </p>
            <div className="inline wrap">
              <a className="button primary" href="#/signup">
                Start with a key
              </a>
              <a className="button" href="#/pricing">
                Full price list
              </a>
              <a className="button ghost" href="/docs" target="_blank" rel="noreferrer">
                Read the API docs ↗
              </a>
            </div>
          </div>
          <ul className="checks pricing-points">
            <li>List price shown per model, margin included</li>
            <li>Charges reported per response in micro-USD</li>
            <li>Balance reserved before the call, settled after it</li>
            <li>All top-ups are final; no refunds</li>
            <li>Admin-tunable margins and rate limits</li>
          </ul>
        </div>
      </section>

      <footer className="footer">
        <div className="footer-inner">
          <span className="muted small">Unified LLM Gateway</span>
          <nav aria-label="Footer">
            <a href="#/models">Models</a>
            <a href="#/pricing">Pricing</a>
            <a href="/docs" target="_blank" rel="noreferrer">
              API reference
            </a>
            <a href="/readyz" target="_blank" rel="noreferrer">
              Status
            </a>
            <a href="/metrics" target="_blank" rel="noreferrer">
              Metrics
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
