# 04 — Requirements (P1)

**Phase:** P1 · **Owner:** Tech Lead · **Entry:** charter approved

- [← Prev](./03-inception.md) · [Index](./index.md) · [Next →](./05-design.md)

---

## 1. Artifact structure

```
docs/requirements/
  epics.md                 # E1..En with outcome statements and current status
  stories/README.md        # convention for new one-file-per-story work
  stories/E<n>-<slug>.md   # one file per story, Gherkin ACs (v1.x onward)
  stories/v1-shipped.md    # consolidated v1 stories (shipped as parallel lanes)
  traceability.md          # story ↔ test ↔ contract ↔ status
  contracts/openapi.json   # contract-first surface, reviewed as source
```

---

## 2. Epic baseline for v1

| ID | Epic | Outcome |
|---|---|---|
| E1 | Identity & tenancy | User can sign up, verify, log in, manage profile and API keys |
| E2 | Credit ledger | Balance derived from an append-only, double-entry ledger; debits are atomic |
| E3 | Payments (NowPayments) | User tops up with crypto; invoice → IPN → credited balance, exactly once |
| E4 | Gateway core | One OpenAI-compatible endpoint routes to any configured provider |
| E5 | Routing & resilience | Model aliases, failover, retries, timeouts, circuit breaking, health |
| E6 | Metering & pricing | Accurate token accounting, cost/margin computation, per-request audit |
| E7 | Admin console | Provider/model/pricing CRUD, user + ledger inspection, manual adjustments |
| E8 | Usage & analytics | User dashboard: spend, tokens, latency, error rates, export |
| E9 | Platform ops | SLO dashboards, alerts, reconciliation job, runbooks |
| E10 | Developer experience | OpenAPI spec, SDK, API quickstart, error taxonomy, user guide |

Sequencing: E1 → E2 → E4 → E6 → E3 → E5 → E7 → E8 → E9 → E10 (see
[13-roadmap.md](./13-roadmap.md)). E2 before E4 is mandatory: no gateway traffic before the ledger
can hold funds correctly.

---

## 3. Story format (mandatory)

```md
# E4-03 — Non-streaming chat completions

As an API user, I want POST /v1/chat/completions to return a normalized completion
so that I can call any configured model with one request shape.

## Acceptance criteria
- Given a valid key and sufficient balance
  When I POST a chat request
  Then I receive provider-agnostic JSON with usage.prompt_tokens and usage.completion_tokens
- Given insufficient balance
  When I POST a chat request
  Then I receive 402 and no provider call is made
- Given the provider returns 5xx before any token
  When I retry the configured fallback
  Then the response succeeds and the audit record shows both attempts

## Constraints
NFR: latency overhead p95 ≤ 80 ms (01-overview §4)
Security: key hashed at rest; no prompt logging

## Telemetry
metric gateway_requests_total{provider,model,status}
span gateway.chat (attributes: model, provider, retry_count)

## Rollback
flag gateway.chat.enabled=false → 503 with Retry-After
```

---

## 4. Definition of Ready (DoR)

- [ ] Links to an epic and to an acceptance criterion
- [ ] Acceptance criteria are testable — no "should be fast"-style language
- [ ] API/contract impact identified (OpenAPI diff or "none")
- [ ] Data model / migration impact identified
- [ ] Observability and failure modes described
- [ ] Sized ≤ 3 dev-days (split otherwise)
- [ ] Security/privacy impact noted (money path, PII, secrets)

---

## 5. Requirements rules

1. **Contract-first.** The OpenAPI surface is reviewed as a requirement, not as a build artifact.
   Changes to `docs/requirements/contracts/openapi.yaml` require a story.
2. **Error taxonomy is a requirement.** `400 / 401 / 402 / 403 / 404 / 409 / 429 / 499 / 502 / 503`
   with stable machine-readable codes are specified in P1, implemented in P3.
3. **Numbers come from 01-overview §4.** Requirements may not invent new performance targets.
4. **Every money-path story names its failure cases** — replay, partial failure, insufficient
   funds, or explicitly "none".
5. **No story closes without a traceability row.**

---

## 6. Exit gate

- E1–E5 stories are Ready.
- Epic status and the traceability matrix are current for every shipped story
  ([epics.md](./requirements/epics.md), [traceability.md](./requirements/traceability.md)).
- OpenAPI draft of `/v1/chat/completions` reviewed by owner.
- Traceability matrix exists and is empty-but-shaped (columns defined).

---

[← Prev](./03-inception.md) · [Index](./index.md) · [Next →](./05-design.md)
