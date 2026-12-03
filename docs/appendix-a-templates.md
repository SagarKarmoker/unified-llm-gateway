# Appendix A — Templates

**Phase:** cross-cutting · **Owner:** Tech Lead

- [← Prev](./16-api-reference.md) · [Index](./index.md)

Copy-paste starting points for the artifacts referenced across these documents.

---

## 1. ADR

`docs/adr/NNNN-title.md`

```md
# NNNN. <Decision title>

Status: Proposed | Accepted | Superseded by NNNN
Date: YYYY-MM-DD
Deciders: <names>
Related: <stories, NFRs, risks>

## Context
<forces, constraints, links to 01-overview NFRs>

## Options
1. **<option>** — pros / cons / cost / risk
2. **<option>** — pros / cons / cost / risk

## Decision
<what and why>

## Consequences
- Positive:
- Negative:
- Follow-ups / migration / rollback:
```

---

## 2. Go / No-Go checklist

```md
Release: vX.Y.Z   Date: YYYY-MM-DD   Decision: GO / NO-GO

- [ ] Milestone exit criteria for this release met
- [ ] Open P0/P1 defects: 0 (P2s have owners and dates)
- [ ] Load, chaos, security reports reviewed; no High/Critical
- [ ] Payment reconciliation matches 100% for the last 7 days
- [ ] Runbooks, dashboards, alerts live for every new failure mode
- [ ] Rollback rehearsed (app + data); backup verified restorable
- [ ] Release notes signed; support/comms plan ready
- [ ] On-call schedule confirmed

Signed: <owner>
```

---

## 3. Postmortem

```md
# Incident YYYY-MM-DD — <short title>
Severity: Sev1 | Sev2 | Commander: <name>

## Impact
- Users affected: <n>
- Requests failed: <n> (<x>% of <window>)
- Money affected: <$ / zero confirmed by reconciliation>
- Duration: <start → mitigated → resolved>

## Timeline (UTC)
HH:MM <event>

## Root cause
<one paragraph, then 5 whys>

## What worked / what didn't

## Actions
| # | Action | Owner | Due | Ticket |
|---|---|---|---|---|

## Detection
<how we found out; alert name or user report>
```

---

## 4. Release notes

```md
# vX.Y.Z — YYYY-MM-DD

## Highlights
## Added (by epic)
## Changed
## Fixed
## Breaking changes
## Migration required
## Rollback
## Known issues
```

---

## 5. Story / DoR cross-check

Copy the checklist from [04-requirements.md §4](./04-requirements.md#4-definition-of-ready-dor) into
new story files so the author ticks it inline.

---

[← Prev](./16-api-reference.md) · [Index](./index.md)
