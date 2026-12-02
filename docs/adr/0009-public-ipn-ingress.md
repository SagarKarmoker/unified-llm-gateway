# 0009. Public IPN ingress through a Cloudflare Tunnel

Status: Accepted
Date: 2026-12-02
Deciders: Platform Owner, Tech Lead
Related: docs/10-payments.md, `scripts/tunnel.sh`, ADR-0007

## Context
NowPayments must POST signed IPNs to a public HTTPS endpoint. The api runs behind NAT on a laptop in
development and on a single VM in production (ADR-0007); opening an inbound port or configuring
TLS/reverse-proxy certificates on the host adds surface area for one narrow route.

## Options
1. **Open 443 on the VM with nginx/caddy + Let's Encrypt** — conventional, but adds a listener,
   certificate renewal and firewall rules on the money path.
2. **Cloudflare quick tunnel** — zero-account HTTPS URL in seconds; hostname changes on every start.
3. **Cloudflare named tunnel + DNS record** — stable hostname, outbound-only connection, TLS handled
   by Cloudflare; requires a Cloudflare-managed domain and a tunnel token.

## Decision
Option 2 for development validation, option 3 for the production VM.

- Local: `./scripts/tunnel.sh --update-env` prints the URL and rewrites `NOWPAYMENTS_IPN_URL`.
- Production: named tunnel bound to `payments.<domain>`, `NOWPAYMENTS_IPN_URL` pinned to
  `https://payments.<domain>/payments/nowpayments/ipn`, tunnel run as a systemd unit.
- Signature verification stays the only authentication for the route (HMAC-SHA512 over the
  stable-JSON body, constant-time compare, unique event id for replay).
- No IP allowlist: behind the tunnel the peer address is Cloudflare's, so an allowlist would be
  theatre. The signature is the control.

## Consequences
- No inbound port on the VM; the tunnel dials out, so host firewalls stay closed.
- Quick-tunnel URLs are ephemeral: an invoice created before a restart keeps pointing at a dead URL.
  Only invoices created while a tunnel is alive are usable — acceptable for dev, never for prod.
- Cloudflare terminates TLS; the origin is reached over the tunnel, not the public internet.
- Cloudflare sees request bodies in transit. They contain payment metadata, never API keys or card
  data (crypto only). Signature verification happens at the origin.
- A tunnel outage looks like "no IPN" to the provider, which retries. Reconciliation
  (`GET /admin/reconciliation/provider`) covers gaps once a payment id exists.
