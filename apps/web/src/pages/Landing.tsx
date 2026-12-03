import { HeroScene } from '../components/HeroScene';
import { HeroTerminal } from '../components/HeroTerminal';
import { SiteFooter } from '../components/SiteFooter';
import { useApi } from '../hooks/useApi';
import { useScrollReveal } from '../hooks/useScrollReveal';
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

const STRIP_NAMES = [
  'OpenAI',
  'Anthropic',
  'Google Gemini',
  'Mistral',
  'Llama',
  'DeepSeek',
  'Qwen',
  'Any OpenAI-compatible API',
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
  useScrollReveal();

  return (
    <>
      <section className="hero-band">
        <div className="hero-aurora" aria-hidden="true">
          <span className="aurora-blob blob-a" />
          <span className="aurora-blob blob-b" />
          <span className="aurora-blob blob-c" />
        </div>
        <div className="hero-grid" aria-hidden="true" />

        <div className="hero">
        <div className="hero-copy">
          <span className="hero-pill">
            <span className="hero-pill-dot" /> OpenAI-compatible · prepaid metering
          </span>
          <h1>
            One API.
            <br />
            <span className="hero-shimmer">Every model.</span>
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
          <HeroScene />
          <HeroTerminal />
          <span className="orbit-chip chip-1">chat</span>
          <span className="orbit-chip chip-2">stream</span>
          <span className="orbit-chip chip-3">embed</span>
          <span className="orbit-chip chip-4">failover</span>
          <span className="orbit-chip chip-5">meter</span>
          <span className="orbit-chip chip-6">ledger</span>
        </div>
        </div>
      </section>

      <div className="landing">
      <section className="provider-strip" aria-label="Compatible providers">
        <span className="provider-strip-label">Compatible with</span>
        <div className="provider-marquee">
          <div className="provider-marquee-track">
            {[0, 1].map((copy) => (
              <div className="provider-marquee-group" key={copy} aria-hidden={copy === 1}>
                {STRIP_NAMES.concat(providers).map((name, index) => (
                  <span key={`${copy}-${name}-${index}`}>{name}</span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="feature-band" aria-label="Why this gateway" data-reveal>
        {FEATURES.map((feature) => (
          <article className="feature" key={feature.title}>
            <h3>{feature.title}</h3>
            <p className="muted">{feature.body}</p>
          </article>
        ))}
      </section>

      <section className="section" id="how" data-reveal>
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

      <section className="section" id="models-preview" data-reveal>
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

      </div>
      <SiteFooter />
    </>
  );
}
