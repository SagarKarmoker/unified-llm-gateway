import {
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  StatCard,
  TableWrap,
} from '../components/ui';
import { useApi } from '../hooks/useApi';
import type { PublicModel } from '../types';

function perMillion(value: string): string {
  return `$${Number(value).toFixed(2)}`;
}

function contextLabel(value: number | null): string {
  return value ? value.toLocaleString() : '—';
}

/**
 * Public price list. It reads the same `/public/models` catalog the console and the landing page
 * use, so a screen can never disagree with the price the billing path actually applies.
 */
export function PricingPage() {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const rows = models.data?.data ?? [];
  const unpriced = rows.filter((model) => !model.pricing).length;

  return (
    <div className="stack pricing-page">
      <section className="pricing-hero">
        <span className="eyebrow">Pay as you go</span>
        <h1>Pricing</h1>
        <p className="pricing-hero-sub">
          Every alias is priced from provider cost plus the platform margin, and each request is
          settled from prepaid credit. No subscription, no seat fee, no card on file.
        </p>
        <div className="pricing-hero-actions">
          <a className="button primary" href="#/signup">
            Get an API key
          </a>
          <a className="button" href="#/models">
            Browse models
          </a>
        </div>
      </section>

      <section className="grid" aria-label="Billing essentials">
        <StatCard label="Billing unit" value="Per token" hint="Prompt and completion tokens, counted per request." />
        <StatCard label="How you pay" value="Prepaid credit" hint="Top up with crypto; credit is spent as you call." />
        <StatCard label="Margin" value="Included" hint="The list price below is what you are charged; no separate fee." />
        <StatCard label="Commitment" value="None" hint="No monthly minimum. Unused credit stays on your balance." />
      </section>

      {models.error && <ErrorBox message={models.error} onRetry={models.reload} />}
      {models.loading && <Loading label="Loading prices..." />}

      {!models.loading && rows.length === 0 && (
        <EmptyState
          title="No models priced yet"
          hint="The catalog is empty on this deployment, so there is nothing to price. An admin seeds it with `pnpm catalog:seed`."
          action={
            <a className="button" href="#/models">
              Check the catalog
            </a>
          }
        />
      )}

      {rows.length > 0 && (
        <Card
          title="List prices"
          description="USD per 1M tokens, platform margin already included. The same numbers the billing path charges."
        >
          <TableWrap stackMobile>
            <table className="pricing-table">
              <caption className="sr-only">
                Model list prices in USD per million tokens, with context window
              </caption>
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Provider</th>
                  <th scope="col" className="num">
                    Context
                  </th>
                  <th scope="col" className="num">
                    Prompt / 1M
                  </th>
                  <th scope="col" className="num">
                    Completion / 1M
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((model) => (
                  <tr key={model.id}>
                    <td data-label="Model">
                      <a className="mono" href={`#/models/${encodeURIComponent(model.id)}`}>
                        {model.id}
                      </a>
                    </td>
                    <td className="muted" data-label="Provider">
                      {model.provider.name}
                    </td>
                    <td className="num" data-label="Context">
                      {contextLabel(model.contextWindow)}
                    </td>
                    <td className="num mono" data-label="Prompt / 1M">
                      {model.pricing ? perMillion(model.pricing.promptUsdPer1M) : '—'}
                    </td>
                    <td className="num mono" data-label="Completion / 1M">
                      {model.pricing ? perMillion(model.pricing.completionUsdPer1M) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>

          <ul className="notes small">
            <li>
              Prices are per 1M tokens and already include the platform margin — there is no
              separate markup line on your invoice.
            </li>
            <li>
              Billing is per token, rounded up at settlement: real prompt and completion tokens are
              priced, converted to micro-USD (1 USD = 1,000,000 micro-USD) and charged from the
              balance reserved before the request.
            </li>
            <li>
              {unpriced > 0
                ? `${unpriced} alias${unpriced === 1 ? '' : 'es'} in the catalog has no pricing rule yet and is shown with “—”; the gateway rejects those calls instead of serving them free.`
                : 'Every enabled alias in the catalog has a live pricing rule.'}
            </li>
            <li>
              Crypto top-ups are final and non-refundable. Your balance and every charge are
              visible in the console, entry by entry.
            </li>
          </ul>
        </Card>
      )}

      <section className="card pricing-cta">
        <div className="stack-tight">
          <span className="eyebrow">Get started</span>
          <h3>Same price for one request or a million</h3>
          <p className="muted small">
            Create an account, copy a key once, and call any alias on this page through one
            OpenAI-compatible endpoint.
          </p>
        </div>
        <div className="inline wrap">
          <a className="button primary" href="#/signup">
            Create an account
          </a>
          <a className="button" href="#/models">
            Browse models
          </a>
          <a className="button ghost" href="/docs" target="_blank" rel="noreferrer">
            API reference ↗
          </a>
        </div>
      </section>
    </div>
  );
}
