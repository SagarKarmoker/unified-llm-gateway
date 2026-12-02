# Console design notes

Status: living document · Owner: Lane F (admin provider health + console parity) · Related: ADR-0011

The console is a static Vite + React SPA served from the same origin as the API. It is a client of
the public/admin HTTP contracts only, so anything described here can be reproduced with `curl`.
No component library, icon package, font download or external asset is used.

## 1. Information architecture

The shell has two navigation groups. The second group exists only for `role === 'admin'`
(server-side role, never a client flag).

| Group | Route | Screen | Data source |
|---|---|---|---|
| Workspace | `#/overview` | Balance, key count, request count, first-request snippet | `/console/me`, `/console/keys`, `/console/usage` |
| Workspace | `#/keys` | Create / revoke keys, one-time secret | `/console/keys` |
| Workspace | `#/models` | Read-only reference: catalog call, chat, embeddings, error codes | `/console/keys` (prefix only) |
| Workspace | `#/credits` | Balance, crypto top-up, invoice detail, settlement explainer | `/console/me`, `/payments/intents` |
| Workspace | `#/usage` | Lifetime totals + last 50 settled requests | `/console/usage` |
| Admin | `#/admin/settings` | Margin, rate limits, minimum top-up, readiness | `/admin/settings`, `/readyz` |
| Admin | `#/admin/providers` | Provider catalog + live health | `/admin/providers`, `/admin/providers/health`, `PATCH /admin/providers/:id`, `POST /admin/registry/reload` |
| Admin | `#/admin/models` | Aliases, routes, append-only pricing | `/admin/models`, `/admin/models/:id/routes`, `/admin/models/:id/pricing`, `/admin/pricing`, `POST /admin/registry/reload` |
| Admin | `#/admin/reconciliation` | Internal and provider-side money-path checks | `/admin/reconciliation`, `/admin/reconciliation/provider` |

Rules that fall out of the split:

- One screen = one job. The old single "Console" page mixed keys, billing and usage; a user reading
  usage should not scroll past a top-up form to find it.
- Admin screens are separate routes, not tabs, so a link can be pasted into an incident channel.
- The user-facing `Models` screen explains how to *discover* models (`GET /v1/models` with a key)
  instead of pretending to list them from the session cookie. It never invents model ids.
- Nothing in the UI can grant itself powers: every admin action hits an audited endpoint behind
  `AdminGuard`. The UI only hides what the server would reject anyway.

### Routing

Hash routing (`#/overview`) keeps the static bundle deployable without rewrite rules (ADR-0011).
`#console` maps to `#/overview` and `#admin` maps to `#/admin/settings` so older links keep working.
A non-admin who types an admin URL is redirected to Overview, and the admin subtree is not rendered
for even one frame.

## 2. Screen patterns

### Provider health (`#/admin/providers`)

Endpoint: `GET /admin/providers/health` → `{ data: [{ id, models, healthy, checkedAt, detail? }] }`.

- One 500 ms probe per registered provider, run concurrently. A provider that exceeds the deadline
  is reported `healthy: false` with `detail: "health check timed out after 500 ms"`; a rejected probe
  keeps its error message. The endpoint never 500s because one upstream is slow.
- `models` is the alias count from the registry, so the number matches what routing would serve.
- The screen shows a summary strip (healthy count, catalog size, aliases routed, last check), the
  health table (status badge, checked-at, detail), then the editable catalog.
- Refresh is explicit and disabled while probing (`aria-live` announces the summary), because a
  health check is a network side effect, not a render-time fetch loop.
- "Reload routing" is a separate action: editing the catalog does not change traffic until the
  registry is reloaded, so the UI states that in the notice it returns.

### Data tables

- Numeric columns (models, tokens, priority, status codes, prices) are right aligned with
  `font-variant-numeric: tabular-nums`, so digits line up across rows.
- Identifiers (provider ids, aliases, key prefixes, addresses) are monospace; prose is not.
- Empty states are not blank rows: each one names the state and the next action
  ("No API keys yet" → create key, "No aliases yet" → add alias then reload routing).
- Loading and error are first-class: a `role="status"` line for progress, a `role="alert"` box with
  a **Try again** button for failures. Errors never replace already-rendered data.
- Wide tables scroll inside `.table-wrap`; on small screens they get a minimum width instead of
  crushing columns.

### Copy-once and copy-often

Secrets (new API key) are shown once, in a callout, with an explicit **Dismiss**. Non-secret,
repeatedly needed strings (curl examples, payment address, request shape) get a **Copy** button that
reports "Copied" for 1.5 s. Snippets use the key *prefix* plus `...` because the console never sees
the full secret again.

### Destructive actions

Revoking a key asks for confirmation inline (`window.confirm`) because the action is immediate and
permanent for in-flight clients. Everything else on the console is additive or reversible.

## 3. Visual system

Tokens live at the top of `apps/web/src/styles.css`.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0a0c10` | page, with one soft accent radial at the top-right |
| `--panel` / `--panel-2` / `--panel-3` | `#10151b` / `#161c24` / `#1b232c` | cards, inputs, hover |
| `--border` / `--border-strong` | `#232c37` / `#313d4b` | 1px structure, focus/hover |
| `--text` / `--muted` | `#e7ecf3` / `#8b98a8` | body / secondary |
| `--accent` | `#8b5cf6` | primary action, active nav rail, eyebrow |
| `--good` / `--bad` / `--warn` | `#3ddc97` / `#ff6b6b` / `#f5a524` | health and state badges |

Type: system sans for prose (14/1.55), monospace for data. Headings tighten letter-spacing; an
`eyebrow` label (10.5 px, uppercase, accent) names the area above each page title. Radii are 9 px for
controls and 12–14 px for surfaces; spacing steps are 6/8/12/18/22 px, expressed as flex gaps rather
than margins so cards reflow predictably.

## 4. Accessibility and responsiveness

- Skip-to-content button (visible on focus) targets the `main` landmark; `main` is focusable.
- Nav links expose `aria-current="page"`; the nav is labelled `Sections`.
- Every table has a `<caption>` (visually hidden), `scope="col"` headers, and icon-free text actions.
- Forms use wrapping `<label>` elements or `aria-label`; nothing relies on placeholder text alone.
- Async state is announced: `role="status"` / `aria-live="polite"` for loading and refresh summaries,
  `role="alert"` for errors.
- Focus is always visible (`:focus-visible` ring in the accent color); `prefers-reduced-motion`
  disables transitions.
- Breakpoint is 820 px, matching the previous shell: the sidebar becomes a wrapped top bar, page
  headers stack, two-column cards collapse to one, and stat grids fall to two columns.

## 5. Deliberate non-goals (next design pass)

Left out on purpose, roughly in priority order:

1. **Charts.** Usage is a table plus totals. A sparkline of daily spend belongs with a backend
   aggregation endpoint, not client-side math over the last 50 rows.
2. **Model browsing for users with descriptions/pricing.** Needs a public, session-scoped catalog
   (or a keyless preview) plus pricing data the user may see; today the honest answer is
   `GET /v1/models` with a key.
3. **Invoice history.** `/payments/intents` creates but does not list; a "billing history" screen
   needs that read endpoint.
4. **Saved filters, pagination, sorting** on usage and reconciliation results.
5. **Live auto-refresh** of provider health (polling or SSE). Explicit refresh keeps load predictable
   while the endpoint probes real upstreams.
6. **Light theme, custom fonts, brand illustration.** All would need assets or a token pass; the
   console intentionally ships zero external assets.
7. **Model/route editing parity.** Routes can be added from the UI but not removed; the delete
   endpoint exists, the control does not yet.
8. **Empty-state illustrations and inline help tooltips.** Text plus a next action covers the job
   without another dependency.

## 6. Verification

- `pnpm --filter @gateway/web build` → `tsc --noEmit` clean, bundle `index-*.js` 267.75 kB
  (80.71 kB gzip) and CSS 10.27 kB (2.87 kB gzip); React 19 accounts for most of the JS.
- `pnpm --filter @gateway/api typecheck` clean.
- `pnpm vitest run apps/api/src/admin/admin.controller.health.test.ts` → 6 tests covering healthy,
  degraded, timeout, error, sync-throw and empty-registry paths.
