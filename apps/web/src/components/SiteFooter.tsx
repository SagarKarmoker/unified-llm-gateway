import { useState } from 'react';
import { Logo } from './Logo';

/**
 * Public site footer.
 *
 * Pattern (measured from the reference site with REA, see `docs/design/reference-notes.md`):
 * a benefit strip on canvas with hairline dividers, then a full-bleed brand block holding a
 * serif display line with an inline command field, three mono-uppercase link columns, a legal row,
 * and an oversized clipped wordmark at the very bottom.
 *
 * Substitutions: our own colour, our own wordmark, and the reference's email capture is replaced by
 * a working "copy the request" row because this product has no email channel (a fake signup form
 * would be dishonest).
 */

const BENEFITS = [
  { label: 'OpenAI-compatible', sub: 'Point any SDK at one base URL', icon: 'plug' },
  { label: 'Prepaid metering', sub: 'Reserved, settled, auditable', icon: 'ledger' },
  { label: 'Failover built in', sub: 'Breaker per provider route', icon: 'shield' },
] as const;

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'Models', href: '#/models' },
      { label: 'Pricing', href: '#/pricing' },
      { label: 'API docs', href: '#/docs' },
      { label: 'Create account', href: '#/signup' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { label: 'Quickstart', href: '#/docs' },
      { label: 'Swagger UI', href: '/docs', external: true },
      { label: 'OpenAPI JSON', href: '/openapi.json', external: true },
      { label: 'Sign in', href: '#/signin' },
    ],
  },
  {
    title: 'Platform',
    links: [
      { label: 'Health', href: '/healthz', external: true },
      { label: 'Readiness', href: '/readyz', external: true },
      { label: 'Metrics', href: '/metrics', external: true },
      { label: 'User guide', href: '#/docs' },
    ],
  },
] as const;

/** Shown in the row: short enough to read at 420 px. Copied: the whole request, auth header included. */
const COMMAND = 'curl $GATEWAY_URL/v1/chat/completions';
const SNIPPET = `${COMMAND} -H "Authorization: Bearer $GATEWAY_KEY" -H "content-type: application/json"`;

const ICONS = {
  plug: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-6 6 6 6 0 0 1-6-6V8ZM12 17v4" />,
  ledger: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2V5Z" />
      <path d="M8 7h6M8 11h6M8 15h3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
} as const;

function BenefitIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

export function SiteFooter() {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SNIPPET);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <footer className="site-footer">
      <div className="benefit-strip">
        <div className="benefit-strip-inner">
          {BENEFITS.map((benefit) => (
            <div className="benefit" key={benefit.label}>
              <span className="benefit-icon">
                <BenefitIcon name={benefit.icon} />
              </span>
              <span className="benefit-label">{benefit.label}</span>
              <span className="benefit-sub">{benefit.sub}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="site-footer-block">
        <div className="site-footer-inner">
          <div className="footer-pitch">
            <h2>Start in one request.</h2>
            <div className="footer-command">
              <code>{COMMAND}</code>
              <button
                type="button"
                onClick={copy}
                data-copied={copied}
                aria-label="Copy the chat request with its auth header"
              >
                {copied ? '✓ copied' : 'copy'}
              </button>
            </div>
            <p className="footer-fineprint">
              Prepaid credit only · top-ups are final · no KYC, no tax handling · all countries.
              Usage is metered per token and settled from an append-only ledger.
            </p>
          </div>

          <nav className="footer-columns" aria-label="Footer">
            {COLUMNS.map((column) => (
              <div className="footer-column" key={column.title}>
                <h3>{column.title}</h3>
                <ul>
                  {column.links.map((link) => (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        {...('external' in link && link.external
                          ? { target: '_blank', rel: 'noreferrer' }
                          : {})}
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="site-footer-legal">
          <span className="footer-status">
            <span className="footer-status-dot" />
            <a href="/readyz" target="_blank" rel="noreferrer">
              Platform status
            </a>
          </span>
          <span>© {new Date().getFullYear()} Unified LLM Gateway</span>
          <span className="muted">OpenAI-compatible · NowPayments top-ups</span>
          <span className="footer-brand">
            <Logo />
          </span>
        </div>

        <div className="footer-wordmark" aria-hidden="true">
          <span>Gateway</span>
        </div>
      </div>
    </footer>
  );
}
