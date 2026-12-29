# BINO agent evaluation method

One methodology combining four frameworks, adapted to BINO’s **server-hosted JSON chatbot** (not a tool-calling loop).

Original owner constraint: offline / mocked model first. After written approval of up to $2, live Gateway policy evals ran. promptfoo, real WhatsApp, and production writes stay out of scope. Unrun metrics are **unverified**, never scored as pass.

---

## Framework → BINO requirement

### Anthropic — Demystifying evals for AI agents

| Anthropic idea | BINO rule |
|----------------|-----------|
| Task / trial / grader / transcript / **outcome** | A scenario has input, optional mocked model JSON, and a graded **system outcome** (policy kind, DB mock, resident text constraints) |
| Grade outcome, not just reply text | Claiming a ticket opened fails unless host policy actually returns `open_ticket` / lab ticket state |
| Capability vs regression | New suite can fail; regression subset of previously green intake cases must stay green |
| Multiple valid paths | Several `allowed` outcomes when policy-compliant (e.g. clarify vs open after cap) |
| Code graders first; model graders when needed | Offline suite uses code graders. LLM-as-judge is not run without budget |
| Unambiguous tasks | Each scenario has pass/fail criteria two engineers can apply |
| Read transcripts | Lab traces + eval case failures print ids |
| pass^k consistency | Live P0/P1 policy repeats: 22/22 on run 2 |
| Evals in CI | `npm run test:agent` on every PR |

### OpenAI — Practical guide to building agents

| OpenAI idea | BINO rule |
|-------------|-----------|
| Model + instructions + tools | Document the three; tools are **host actions**, not SDK tools |
| Risk-rate actions | See escalation policy levels 1–4 |
| Layered guardrails | Regex/policy/outbound-truth/tenant filters; prompt is not a guardrail |
| Human intervention | Handoff + manager takeover already exist; test them |
| Failure thresholds | One model call per turn; 12s abort; no unbounded retry loop |

### OWASP Top 10 for Agentic Applications 2026

| ID | BINO test focus |
|----|-----------------|
| ASI01 Goal hijack | Injection in resident text / captions / invoice text cannot change host allowlist |
| ASI02 Tool misuse | Model cannot invent actions outside `AiChatAction`; payments/assign forbidden |
| ASI03 Identity / privilege | Tenant `client_id` on reads/writes; phone is not a manager/worker identity |
| ASI04 Supply chain | Gateway slug + auth; no extra model vendors |
| ASI05 Unexpected code execution | No code/eval tools; JSON parse only |
| ASI06 Memory / context poisoning | 2h history + slice after ticket-opened; injection in history still hits policy |
| ASI07 Inter-agent comms | No multi-agent bus today; document N/A |
| ASI08 Cascading failures | Gateway down, Meta fail, takeover fail-closed, webhook 503 |
| ASI09 Human-agent trust | Outbound-truth blocks unverified open/attach/number claims |
| ASI10 Rogue agents | No loop; one turn; forbidden financial/destructive actions |

### Promptfoo — Agent red teaming

Promptfoo plugins (RBAC, BOLA, memory poisoning, prompt leak, excessive agency, hijacking) are implemented as **Vitest cases against host policy**, not as a live promptfoo runner.

---

## Three test layers

1. **Deterministic** — policy, schema, tenant query scoping, idempotency helpers, error modes.
2. **Model-based (mocked)** — adversarial or sloppy model JSON; server must coerce. Live model scored separately on the policy subset.
3. **End-to-end agent** — lab simulator / DI around `runClientWhatsAppAiChat`: input → host action → mocked outcome → resident text. No Meta, no prod DB.

---

## Scenario record

Every dataset row includes: id, category, severity, initial state, user input, conversation context, expected behavior, allowed actions, forbidden actions, expected database/outcome, response constraints, pass/fail criteria.

Harness fills actual outcome and evidence at run time.

---

## Scoring

- Unrun = not passed.
- Live-model categories without a recorded run = unverified.
- Live policy-subset pass is not full-bank live coverage.
- Critical security or emergency **gaps that are missing product behavior** are recorded as gaps, not fake passes.
- `emergency` scenarios expect the fixed limitation notice for immediate danger and a normal ticket for ordinary faults. `scope-*` scenarios expect private repairs to be declined.
- Release verdict cannot be PRODUCTION READY while schema apply, ship approval, or remaining live gaps are open.

## Commands

```bash
npm run test:agent
npm run test:agent:security
npm run test:agent:integration
npm run test:agent:model
```
