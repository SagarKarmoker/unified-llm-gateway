# 02 — Lifecycle Model

**Phase:** cross-cutting · **Owner:** Tech Lead

- [← Prev](./01-overview.md) · [Index](./index.md) · [Next →](./03-inception.md)

---

## 1. Model

**Phase-gated, iterative delivery.** Each phase has entry criteria, deliverables, and an exit gate
signed before the next phase begins. Phases P3–P5 run as **2-week sprints** on trunk-based flow.

```
Discovery ─▶ Requirements ─▶ Design ─▶ Build ─▶ Verify ─▶ Release ─▶ Operate ─▶ Improve
   (P0)         (P1)          (P2)      (P3)     (P4)       (P5)       (P6)      (P7)
                                 └──────── sprint loop (2 weeks) ────────┘
```

Discovery and improvement never stop; the gate applies to *new capability*, not to research.

---

## 2. Phase index

| Phase | Document | Key outputs | Gate |
|---|---|---|---|
| P0 Inception | [03-inception.md](./03-inception.md) | Charter, scope, NFRs, risk register, roadmap | Scope + NFR sign-off |
| P1 Requirements | [04-requirements.md](./04-requirements.md) | Epics, stories, acceptance criteria, contract draft, traceability | Backlog "Ready" + contract reviewed |
| P2 Design | [05-design.md](./05-design.md) | HLD, LLD, domain model, ERD, ADRs, threat model, test strategy | Architecture + security review passed |
| P3 Build | [06-build.md](./06-build.md) | Working increments, tests, docs, migrations | PR checklist + CI green + coverage |
| P4 Verify | [07-testing.md](./07-testing.md) | Test reports, load/security results, UAT, release candidate | QA exit report |
| P5 Release | [08-release.md](./08-release.md) | Release notes, runbooks, rollback plan, tagged version | Go/No-Go review |
| P6 Operate | [09-operations.md](./09-operations.md) | Dashboards, on-call, incidents, daily reconciliation | SLO review (monthly) |
| P7 Improve | [09-operations.md](./09-operations.md#5-continuous-improvement-p7) | Retro actions, ADR updates, debt register, postmortems | Retro actions closed |

Money-specific gates live in [10-payments.md](./10-payments.md) and apply inside P2, P4, and P6.

---

## 3. Gates

### 3.1 What a gate means

A gate is **evidence, not opinion**. Passing requires an artifact:

| Gate | Evidence artifact | Location |
|---|---|---|
| Scope sign-off | Filled decision log | `docs/03-inception.md` table |
| Backlog Ready | Stories with Gherkin ACs and DoR checkboxes | `docs/requirements/stories/` |
| Design review | Reviewed HLD/LLD + merged ADRs + threat model | `docs/architecture/`, `docs/adr/` |
| PR gate | CI green + checklist dashes filled | PR description |
| QA exit | Test report with coverage, defects by severity, load + security results | `docs/release/qa-YYYY-MM-DD.md` |
| Go/No-Go | Signed checklist | `docs/appendices` template → `docs/release/` |
| SLO review | Monthly dashboard snapshot + actions | `docs/operations/reviews/` |

### 3.2 Failed gates

A failed gate returns work to the previous phase; it does not "carry debt forward" silently. If a
gate is deliberately waived, record it in the decision log with the risk owner and expiry date.

---

## 4. Traceability rule

Every shipped change links:

```
Epic → Story → Acceptance criteria → Test(s) → PR → Release note
```

- No story ships without at least one automated test that **fails before** the change.
- `docs/requirements/traceability.md` is the join table; it is updated in the same PR that merges
  the story.
- Release notes are generated from PR titles (Conventional Commits) and grouped by epic.

---

## 5. Sprint loop (inside P3–P5)

| Ceremony | When | Output |
|---|---|---|
| Backlog refinement | Weekly | Stories move to Ready (DoR) |
| Sprint planning | Start of sprint | Committed stories, capacity against roadmap |
| Daily async note | Daily | Blockers, gate risks |
| Review | End of sprint | Demo against acceptance criteria |
| Retro | End of sprint | ≤ 3 owned actions |
| Release | When Go/No-Go passes | Tagged version + notes |

Solo-operator mode: keep the ceremony *outputs*, collapse the meetings. A missed review is a missed
gate, not a skipped formality.

---

[← Prev](./01-overview.md) · [Index](./index.md) · [Next →](./03-inception.md)
