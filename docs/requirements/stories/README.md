# Stories

**Phase:** P1 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [Epics](../epics.md) · [04 — Requirements](../../04-requirements.md) ·
[Traceability](../traceability.md)

- [Index](../../index.md) · [Next →](./v1-shipped.md)

---

## Convention

One file per story: `E<n>-<slug>.md`, using the mandatory format from
[04 — Requirements](../../04-requirements.md) §3:

```md
# E4-03 — Non-streaming chat completions

As an API user, I want … so that …

## Acceptance criteria
- Given … When … Then …

## Constraints
NFR / security / policy

## Telemetry
metric, span, log fields

## Rollback
```

## v1

V1 work shipped as parallel lanes with stories tracked on the board
([`shared_memory.md`](../../../shared_memory.md)) rather than one file per story. The consolidated
record — goals, Gherkin acceptance criteria and evidence — is
[`v1-shipped.md`](./v1-shipped.md). Each entry names its epic, so
[`traceability.md`](../traceability.md) can map story → test → contract → status.

## From v1.x onward

New stories get their own file, are linked from [epics.md](../epics.md) and get a traceability row in
the same PR. Definition of Ready: [04 — Requirements](../../04-requirements.md) §4.
