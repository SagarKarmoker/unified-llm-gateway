import { useState } from 'react';
import { api, errorMessage, microToUsd, timestamp } from '../api';
import {
  Badge,
  CopyButton,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  Snippet,
  StatCard,
  TableWrap,
} from '../components/ui';
import { useApi } from '../hooks/useApi';
import type { InvoiceRecord, Me } from '../types';

interface Invoice {
  intentId: string;
  provider: string;
  externalId: string;
  amountMicro: string;
  payAddress?: string;
  invoiceUrl?: string;
  expiresAt?: string;
}

type Tone = 'good' | 'bad' | 'warn' | 'neutral';

/** Provider statuses are open-ended text, so anything unrecognised falls back to a neutral badge. */
function statusTone(status: string): Tone {
  switch (status.toLowerCase()) {
    case 'finished':
    case 'credited':
    case 'confirmed':
      return 'good';
    case 'pending':
    case 'waiting':
    case 'confirming':
    case 'sending':
    case 'partially_paid':
    case 'review':
      return 'warn';
    case 'failed':
    case 'expired':
    case 'refunded':
      return 'bad';
    default:
      return 'neutral';
  }
}

export function CreditsPage({
  me,
  onRefreshSession,
}: {
  me: Me;
  onRefreshSession: () => Promise<void>;
}) {
  const [amount, setAmount] = useState('5');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = useApi<{ data: InvoiceRecord[] }>('/console/invoices');
  const invoices = history.data?.data ?? [];

  const topUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api<Invoice>('/payments/intents', {
        method: 'POST',
        body: JSON.stringify({ amountUsd: amount }),
      });
      setInvoice(created);
      if (created.invoiceUrl) window.open(created.invoiceUrl, '_blank', 'noopener');
      history.reload();
      await onRefreshSession();
    } catch (cause) {
      setError(errorMessage(cause, 'Top-up failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Billing"
        title="Credits"
        description="Prepaid balance in USD, funded with crypto. Requests reserve credit up front and settle the exact charge."
      />

      <section className="grid" aria-label="Balance">
        <StatCard label="Available" value={`${microToUsd(me.balance.availableMicro)} USD`} />
        <StatCard label="Reserved" value={`${microToUsd(me.balance.reservedMicro)} USD`} hint="Held by in-flight requests." />
      </section>

      <section className="card split">
        <div className="stack-tight">
          <h3>Top up</h3>
          <p className="muted small">
            Enter a USD amount and pay the invoice on-chain. Credit lands after the payment provider
            confirms it — every invoice is single-use and final.
          </p>
          <form className="inline wrap" onSubmit={topUp}>
            <label className="field-inline">
              Amount (USD)
              <input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                inputMode="decimal"
                pattern={'^[0-9]+(\\.[0-9]{1,6})?$'}
                aria-label="Top-up amount in USD"
                required
              />
            </label>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Creating invoice…' : 'Create invoice'}
            </button>
          </form>
          {error && <ErrorBox message={error} />}
          <p className="muted small">
            A minimum top-up applies per deployment. Balance updates are not instant: wait for the
            network confirmation shown on the invoice.
          </p>
        </div>

        <div className="stack-tight">
          <span className="eyebrow">Latest invoice</span>
          {!invoice ? (
            <div className="empty">
              <p className="empty-title">No invoice in this session</p>
              <p className="muted small">Create one and the payment address appears here.</p>
            </div>
          ) : (
            <>
              <dl className="kv">
                <div>
                  <dt>Amount</dt>
                  <dd className="mono">{microToUsd(invoice.amountMicro)} USD</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>pending — credited after confirmation</dd>
                </div>
                <div>
                  <dt>Provider</dt>
                  <dd className="mono">{invoice.provider}</dd>
                </div>
                <div>
                  <dt>Expires</dt>
                  <dd className="muted">{timestamp(invoice.expiresAt ?? null)}</dd>
                </div>
              </dl>
              {invoice.payAddress && (
                <div className="snippet">
                  <pre tabIndex={0}>{invoice.payAddress}</pre>
                  <CopyButton value={invoice.payAddress} label="Copy the payment address" />
                </div>
              )}
              {invoice.invoiceUrl ? (
                <p className="small">
                  <a className="link" href={invoice.invoiceUrl} target="_blank" rel="noreferrer">
                    Open the hosted invoice
                  </a>
                </p>
              ) : (
                <p className="muted small">No hosted invoice for this provider (mock mode).</p>
              )}
              <p className="muted small">
                Intent <code>{invoice.intentId}</code>
              </p>
            </>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div className="card-title">
            <h3>Invoice history</h3>
            <p className="muted small">
              The last 50 top-ups, newest first. Credit lands once the provider confirms the payment.
            </p>
          </div>
          <div className="inline wrap">
            <button type="button" className="ghost" onClick={history.reload} disabled={history.loading}>
              {history.loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        {history.error && <ErrorBox message={history.error} onRetry={history.reload} />}

        {history.loading && invoices.length === 0 ? (
          <Loading label="Loading invoices..." />
        ) : invoices.length === 0 ? (
          <EmptyState
            title="No invoices yet"
            hint="Create a top-up invoice above and it appears here with its live status."
          />
        ) : (
          <TableWrap>
            <table>
              <caption className="sr-only">Top-up invoices, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Created</th>
                  <th scope="col">Status</th>
                  <th scope="col">Provider</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Reference</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((row) => (
                  <tr key={row.id}>
                    <td className="muted nowrap">{timestamp(row.createdAt)}</td>
                    <td>
                      <Badge tone={statusTone(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="mono muted">{row.provider}</td>
                    <td className="num mono">{row.amountUsd}</td>
                    <td className="mono muted ellipsis">{row.externalId ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <section className="card">
        <h3>How settlement works</h3>
        <Snippet
          code={[
            'available  ──hold──▶  reserved  ──settle──▶  charged (exact usage)',
            '                                   └──release──▶ available (provider error)',
          ].join('\n')}
          label="Copy the settlement flow"
        />
        <ul className="notes">
          <li>Holds are estimates; settlement replaces them with the real token charge.</li>
          <li>Provider failures release the hold, so a broken upstream does not cost you credit.</li>
          <li>Top-ups are credited exactly once, keyed by the provider event id.</li>
        </ul>
      </section>
    </div>
  );
}
