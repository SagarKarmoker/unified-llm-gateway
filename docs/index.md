# Unified LLM Gateway — Documentation Index

**Scope baseline:** [`../AGENTS.md`](../AGENTS.md) · **Repo:** `unified-llm-gateway`
**Status:** v1.0 · **Owner:** Platform Owner / Tech Lead

This index is the single entry point for every project document. Add a row when you add a document;
remove the row when you delete one. A phase is not "done" while its documents are stale.

---

## Read in this order

| # | Document | Covers | Read it when |
|---|---|---|---|
| — | [Project state](../shared_memory.md) | Live board, lanes, decisions, verification | Starting any work; handing off |
| 01 | [Overview](./01-overview.md) | Purpose, actors, scope, NFR targets | Onboarding; scope questions |
| 02 | [Lifecycle](./02-lifecycle.md) | Phases, gates, traceability | Planning a piece of work |
| 03 | [Inception](./03-inception.md) | Charter, open decisions log | Before writing requirements |
| 04 | [Requirements](./04-requirements.md) | Epics, story format, Definition of Ready | Writing or sizing stories |
| 05 | [Design](./05-design.md) | Architecture, SOLID rules, domain contracts, data model, threat model | Before writing code |
| 06 | [Build](./06-build.md) | Coding standards, PR gates, DoD, AI-agent rules | Every PR |
| 07 | [Testing](./07-testing.md) | Test pyramid, money-path suites, severity, UAT | Writing tests / QA |
| 08 | [Release](./08-release.md) | Environments, CI/CD, deploy, rollback | Shipping anything |
| 09 | [Operations](./09-operations.md) | SLOs, runbooks, incidents, continuous improvement | On call; post-launch |
| 10 | [Payments](./10-payments.md) | NowPayments integration gates and failure tests | Touching the money path |
| 11 | [Governance](./11-governance.md) | RACI, delivery and product metrics | Reviews, reporting |
| 12 | [Risk register](./12-risk-register.md) | Top risks and mitigations | Monthly review |
| 13 | [Roadmap](./13-roadmap.md) | Milestones M0–M8, progress | Planning; status reviews |
| 14 | [User guide](./14-user-guide.md) | Signup, keys, top-up, chat/embeddings, errors, limits, billing, profile | Using the product; support |
| 15 | [Admin guide](./15-admin-guide.md) | Catalog, pricing, settings, users, payments, incidents, hard rules | Operating the platform |
| 16 | [API reference](./16-api-reference.md) | Endpoint-by-endpoint reference, errors, limits, SDK (also live at `/docs`) | Integrating with the API |
| A | [Templates](./appendix-a-templates.md) | ADR, Go/No-Go, postmortem, release notes | Creating an artifact |

---

## Phase → document map

```
P0 Inception   → 03-inception.md
P1 Requirements→ 04-requirements.md
P2 Design      → 05-design.md (+ architecture/, adr/, threat model)
P3 Build       → 06-build.md
P4 Verify      → 07-testing.md
P5 Release     → 08-release.md
P6 Operate     → 09-operations.md (+ 10-payments.md for money paths)
P7 Improve     → 09-operations.md §Continuous improvement
Cross-cutting  → 01-overview.md, 02-lifecycle.md, 11-governance.md, 12-risk-register.md, 13-roadmap.md
  Docs for users → 14-user-guide.md ; for operators → 15-admin-guide.md ; for integrators → 16-api-reference.md
```

---

## Document tree

```
docs/
  index.md                    ← this file
  adr/0001-money-representation.md
  adr/0002-append-only-ledger.md
  adr/0003-dev-runtime-and-build.md
  adr/0004-swc-runtime-metadata.md
  adr/0005-drizzle-and-sql-ledger.md
  adr/0006-better-auth-and-api-keys.md
  adr/0007-single-vm-deployment.md
  adr/0008-admin-editable-settings.md
  adr/0009-public-ipn-ingress.md
  adr/0010-db-driven-provider-catalog.md
  adr/0011-console-spa.md
  01-overview.md              product, actors, scope, NFRs
  02-lifecycle.md             phases, gates, traceability
  03-inception.md             P0
  04-requirements.md          P1
  05-design.md                P2
  06-build.md                 P3
  07-testing.md               P4
  08-release.md               P5
  09-operations.md            P6 + P7
  10-payments.md              NowPayments lane
  11-governance.md            RACI, metrics
  12-risk-register.md         RAID top risks
  13-roadmap.md               milestones
  14-user-guide.md            end-user guide (API + console)
  15-admin-guide.md           platform operator guide
  16-api-reference.md         written API reference (mirrors /docs + /#/docs)
  appendix-a-templates.md     reusable templates

  requirements/               epics.md (epics + status), traceability.md (story → test → contract),
                              contracts/openapi.json, stories/README.md + stories/v1-shipped.md
  architecture/               hld.md, lld.md, domain-model.md, erd.md, threat-model.md
  adr/                        NNNN-title.md
  design/                     reference-notes.md (openrouter.ai parity findings)
  release/                    uat-*.md, release-notes-*.md
  operations/                 second-provider.md, raid.md (assumptions/issues/dependencies),
                              tech-debt.md (TD register with triggers), runbooks/, postmortems/
  release/                    uat-YYYY-MM-DD.md, release-notes-*.md
```

Subfolders hold working artifacts; the numbered files above define the process that produces and
consumes them.

---

## How these documents are maintained

1. **One topic per file.** If a section grows past ~2 screens, split it and add an index row.
2. **Index first.** The PR that adds, renames, or removes a document must update `index.md` in the
   same PR — a doc that is not in the index does not exist.
3. **Prev / Next footers** carry navigation; keep them correct when inserting a document.
4. **Changed behavior ⇒ changed docs.** PRs that alter a gate, SLO, contract, or flow update the
   matching document in the same PR.
5. **Decisions go to ADRs**, not into prose here. These documents link to ADRs rather than restating
   them.
6. **Versioning:** bump the `Status` line (`draft → v1.x`) when a document's rules change materially.

Footer convention used across files:

```
[← Prev](./0X-previous.md) · [Index](./index.md) · [Next →](./0Y-next.md)
```
