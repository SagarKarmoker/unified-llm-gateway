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

## Source: outway.com footer (measured with REA, 2026-12)

Captured with the REA browser tools (launch mode, `1200x900` viewport): an accessibility + DOM capture of
the live page and one screenshot, then a dense computed-style pass over the footer element tree. No
assets, copy, colour values or typefaces were copied; the pattern and its metrics were, and our own
colour, wordmark, type stack and copy substitute for theirs.

Measured structure (top to bottom):

| Band | Details |
|---|---|
| Benefit strip | Three items, letter-spaced uppercase mono headings (24 px / 700) with a small icon and a caption, separated by full-height hairlines, on the canvas colour |
| Brand block | Full-bleed solid brand colour (`rgb(255 82 44)`), black foreground, block padding 40 px top / 48 px bottom |
| Left column | Serif display line (44 px / 44 px, weight 400, letter-spacing −0.01em), an underline-only field 50 px tall with a 40×50 arrow button, then ~12 px fine print |
| Right columns | Three accordion columns (open by default on desktop) with mono uppercase headings (18 px / 500, 12 px vertical padding) over mono uppercase links (12 px / 500) |
| Legal row | Flex, 16 px gap, 14 px caption text: locale picker, two policy links, copyright |
| Wordmark | Oversized uppercase brand word (weight 700, `line-height: 0.8`, centred, trimmed), bleeding at the bottom edge |
| Type stack | Body `Plus Jakarta Sans`, headings `Affairs` (serif), subheads `Perfektta`, labels `JetBrains Mono` |

What we adopted (our values in brackets):

- The three-band rhythm: benefit strip → full-bleed brand block → legal row → giant wordmark.
- Full-bleed colour block; ours is an ink/violet gradient (`#0b0713` → `#07040c` with a violet radial)
  rather than their orange, and all text is checked against it for contrast.
- Serif display line for the closing pitch; our serif is the system stack
  (`Georgia, 'Iowan Old Style', 'Times New Roman'`) because we ship no serif webfont.
- Mono uppercase column headings and links, letter-spaced, at our own scale (13 px headings,
  11.5 px links, 18 px row rhythm).
- Oversized clipped wordmark (`clamp(56px, 16.6vw, 258px)`, `line-height: 1`, weight 700, gradient
  text clip) — our wordmark, not theirs.
- Legal row with a status affordance on the left and a mark on the right.

Alignment rule for the whole public shell: one container metric (`--shell-max: 1240px` with
`--shell-pad: 24px`) is shared by the header, the landing sections, the benefit strip, the footer
content and the wordmark, so every band starts and ends on the same edge (measured: 124–1316 px at a
1440 px viewport, 24–366 px at 390 px). Full-bleed bands (aurora, grid, footer block, benefit-strip
hairlines) span the viewport; their *content* still lands on the shell grid.

What we deliberately did **not** copy:

- The newsletter capture form. We have no email channel, so a subscribe field would be a dead
  affordance; the same slot holds a working "copy the request" command row instead.
- The locale/region picker (we ship one locale) — replaced by a live platform-status link.
- Their colour, fonts, logo, icons and copy. Provider/brand marks stay ours.
- Accordion behaviour on desktop: our columns are always open, since there are only three short lists.

## Deliberately not copied / not built yet

- No provider logos or marketing copy are used; provider marks are colour-hashed initials.
- No table view for models (list only), no pinned models, no benchmark columns.
- Playground has no server-side history or rooms (browser-local only) and no parameters panel.
- Palette searches pages and models, not request logs or docs content.
- Usage export is page-scoped until an export endpoint exists.
- Provider health auto-polling and usage export remain in `docs/design/console-notes.md`.
- The API reference is role-aware: anonymous readers get only the OpenAI-compatible surface, signed-in
  users add the console and their own payment endpoints, and operator/infrastructure surfaces plus the
  provider webhook are admin-only. The served Swagger UI and `/openapi.json` expose the same subset;
  the complete document is committed in git and served to admins at `/admin/contract`.

## Responsive rules (public + console)

- **One shell metric.** `--shell-max: 1240px` with `--shell-pad: 24px` is shared by the header,
  landing sections, benefit strip, footer content and wordmark. Full-bleed bands (aurora, grid, hero
  background, footer block, benefit hairlines) span the viewport; their content stays on the grid.
- **Hero band.** The hero owns its background (violet radial + vertical wash, stronger in dark mode)
  so the first screen reads as a distinct surface rather than a tinted page.
- **Tables.** Below 720px a table with `stack-mobile` becomes a labelled card list: the header row is
  hidden and each cell shows its column name from `data-label`. Scroll containers carry
  `position: relative` so absolutely positioned children (e.g. `.sr-only` labels) cannot escape the
  clip and make the page horizontally scrollable.
- **Anchors.** In-page targets set `scroll-margin-top: 84px` to clear the sticky header, links scroll
  explicitly instead of relying on the hash (which is the router), and `[id]:target` is forced
  visible so a deep-linked section is never waiting on the reveal observer.
- **Verified** at 360/390/414/480/600/768/900/1024/1280/1440 px across every public, console and
  admin route: no horizontal scroll, no element past the viewport outside a scroll container, all
  interactive targets at least 28 px tall.
