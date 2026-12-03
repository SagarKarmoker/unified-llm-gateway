# Frontend reference notes — openrouter.ai

Captured with the `rea` browser tools at 1440×1000 (home, `/models`, `/chat`). This document records
**patterns**, not assets: no logos, illustrations, copy or design tokens were copied.

## What the reference does

**Shell**
- 64 px sticky white header, hairline bottom border, no shadow.
- Logo left; centred/left nav links in muted grey with a hover pill; right side: search field with a
  `⌘K` hint, then secondary actions, then one violet primary button.
- Content column centred at roughly 1200 px with generous whitespace; sections separated by
  hairline rules rather than boxes.
- Active nav item is a soft grey pill; nothing uses heavy borders or gradients.

**Typography**
- Very bold, tightly tracked display headings (home hero ≈ 64–76 px, weight 750–800).
- 14–15 px body in a neutral sans; secondary text in a warm grey (~#6b7280).
- Section headings 24–32 px; table headers 11 px uppercase with wide letter-spacing.

**Models page** (`/models`)
- Two columns: a 236 px filter rail (collapsible groups with counts) and a single-column list.
- Toolbar: pill search field, sort select, variant filter, pinned toggle, list/table switch.
- Capability tabs (All, Text, Image, Speech, Embeddings…) with a violet active underline.
- Each row is a card: coloured provider mark, bold model name + small badges, a two-line
  description, then a muted meta row (`by provider`, date, context window, price per 1M tokens).
- Prices are stated per million tokens, not per request.

**Chat page** (`/chat`)
- Left panel for rooms and a new-chat action; main canvas with a grid of suggestion cards, then a
  row of example prompts.
- Composer is a large rounded field with attach/model pills and a circular violet send button.

**Colour**
- White background, `#fafafa`/`#f4f4f5` surfaces, `#e5e7eb` hairlines, near-black text,
  a single violet accent (~`#7c3aed`) used only for primary actions and active states.
- Status colour is restrained: green/red only in small pills.

## Measured tokens (openrouter.ai, 2025-12)

Captured from the live public site with CDP computed styles; these are reference values, not copies
of their assets or fonts.

| Token | Value |
|---|---|
| Canvas | `#fcfcfe`; cards `#ffffff`; dark canvas `#09090b` |
| Ink | `#03080a`; muted `#505456`; faint `#8f9193` |
| Accent | `#7624f4` primary, `#6520d6` hover |
| Borders | `rgba(3,8,10,.08)` hairline, `rgba(3,8,10,.14)` strong |
| Radii | 6px controls, 8–12px cards, 16px feature panels |
| Type | 14px/1.65 body at 450; hero 60–72px/700 with −0.045em tracking; mono for overlines and ids |
| Buttons | 44px hero, 36px app; 6px radius; 500 weight |
| Header | 56–60px, hairline bottom, search pill with `⌘K` |

The proprietary brand face is replaced with Plus Jakarta Sans (OFL) and Geist Mono; the hero visual
is drawn in CSS rather than copying their illustration.

## What this console implements

- Same skeleton: sticky top bar, centred 1200 px content, hairline section rules, violet primary.
- Light design system in `apps/web/src/styles.css` (tokens at the top, `--accent` = violet).
- Landing page: bold two-line hero, orbit-style illustration built from CSS only, stat row,
  feature band, three-step “how it works”, catalog preview, pricing card, footer. Logged-out
  visitors get a public `/models` catalog and the auth page.
- Console: overview with summary cards + 30-day spend curve, keys, credits/invoices, usage with
  filter and pager; admin keeps a secondary tab row under the header.
- Models: filter rail with per-provider counts, pill search, list cards with provider initial,
  alias, route count, context, and price per 1M tokens (from the public catalog endpoint); each
  card opens a **model detail** page with list price, context, margin and ready-to-copy requests.
- **Playground**: session-authenticated chat billed to the same ledger (no key copy needed), with a
  model picker, suggestion chips, per-turn cost and a composer that sends on Enter. Replies stream
  token-by-token over SSE with a Stop control; the last chunk reports usage and the exact charge.
  Recent chats persist in the browser (localStorage, max 20) and can be reopened or cleared.
- **Command palette** (⌘K / Ctrl-K): searches workspace pages, admin sections and the model catalog.
- **Dark mode** toggle (top bar), persisted in `localStorage`, applied before first paint.
- **Pricing page** (`#/pricing`): public per-1M price table from the same catalog the billing path
  uses, with the margin and round-up rules stated plainly.
- **Models table view**: persisted cards/table toggle with sortable columns and `aria-sort`.
- **Usage CSV export**: exports exactly the filtered rows on screen (RFC 4180 quoting).
- **Console shell**: persistent left sidebar (workspace/admin groups, available credit, account),
  slim contextual header (page crumb, ⌘K search, docs), and a mobile drawer with backdrop + Escape.
- Public header: the home route has no palette trigger (the marketing page does not need one), while
  the catalog and pricing pages keep it; ⌘K still opens the palette anywhere.
- **Hero 3D scene**: canvas point sphere + orbit rings with real perspective projection, depth-based
  node size/opacity and pointer parallax; the loop pauses off-screen and renders a static frame for
  reduced motion. Math lives in `apps/web/src/lib/scene3d.ts` with unit tests.
- Motion: staggered hero entrance, first-viewport scroll reveal (`data-reveal`), quiet 120–900 ms
  easings; all motion is disabled under `prefers-reduced-motion`.
- **Admin · Users** (`#/admin/users`): searchable directory (role, status, balance, requests, keys,
  last seen), and an account panel with role changes, disable/enable with an audit reason, forced
  session revocation, credit adjustment, recent usage and ledger entries.
- **Profile & security** (`#/profile`): display name, read-only login email, password change with
  session revocation, and a list of active sessions with per-session revoke.
- Admin provider health auto-refreshes every 30 s while the tab is visible.
- Tables: 11 px uppercase headers, tabular numbers right-aligned, monospace ids/prefixes, empty
  states that name the next action.
- Auth: split hero + card, matching the reference’s sign-in posture.

## Deliberately not copied / not built yet

- No provider logos or marketing copy are used; provider marks are colour-hashed initials.
- No table view for models (list only), no pinned models, no benchmark columns.
- Playground has no server-side history or rooms (browser-local only) and no parameters panel.
- Palette searches pages and models, not request logs or docs content.
- Usage export is page-scoped until an export endpoint exists.
- Provider health auto-polling and usage export remain in `docs/design/console-notes.md`.
