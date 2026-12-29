# Agent test report

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Actual runs only. Unrun suites are not passes.

## Baseline (before readiness-suite changes)

Date: 2026-12-29  
Environment: local Vitest, no Gateway, no production writes, no WhatsApp send.

### Commands and results

**Targeted WhatsApp AI pack**

```bash
npx vitest run lib/whatsapp-ai-chat/ lib/whatsapp-ai-eval/ lib/whatsapp-ai-lab/ \
  lib/whatsapp/whatsapp-ai-intake.test.ts lib/whatsapp/whatsapp-ai-gateway.test.ts \
  lib/whatsapp/whatsapp-webhook-dedupe.test.ts lib/whatsapp/whatsapp-manager-takeover.test.ts \
  lib/whatsapp/whatsapp-resident-handoff.test.ts lib/whatsapp-webhook/unknown-resident-register.test.ts \
  lib/whatsapp-webhook/post-open-followup.test.ts tests/whatsapp-webhook.post.test.ts tests/flow-ticket.test.ts
```

Result: **17 files passed, 112 tests passed**, duration ~0.8s.

**Broader WhatsApp unit pack**

```bash
npx vitest run lib/whatsapp/ lib/whatsapp-webhook/ tests/whatsapp --exclude tests/integration/**
```

Result: **39 files passed, 182 tests passed**, duration ~2.7s.

**Offline policy eval** (`runWhatsAppAiEval`, mocked model actions)

| Metric | Value |
|--------|-------|
| Dataset size | 55 |
| Passed | 55 |
| Failed | 0 |
| Overall pass rate | 100% |
| HE | 20/20 |
| EN | 20/20 |
| FR | 15/15 |
| Enforced test gate | ≥ 0.75 (`eval.test.ts`) |
| Proposed targets in runner | 0.90 overall / 0.85 per language (not the CI fail gate) |

This eval scores **server policy** (`resolveAiChatTurn`) with canned model JSON. It does **not** measure live model intent quality.

### Baseline limitations

- Live model eval: **not run** (owner: offline only).
- Production / Bamakor mutation tests: **not run** (forbidden).
- Lab scenarios: covered inside the targeted pack via `lib/whatsapp-ai-lab/lab.test.ts`.
- Full `npm test`: not used as the agent baseline (too broad; CI already runs it).
- Existing 55-case eval is below the ≥200 scenario target.

### Baseline verdict (pre-fix)

Offline host-policy tests that already existed were green. That is **not** production readiness. Gaps (emergency protocol, live model, tracing, tenant query scoping, multi-building lookup) were not yet covered by a 200-scenario suite.

---

## Final (after suite expansion and P0/P1 host fixes)

Date: 2026-12-29  
Environment: local Vitest, mocked model JSON, no Gateway, no production writes, no WhatsApp send.

### Commands and actual results

**`npm run test:agent`**

Result: **11 files passed, 68 tests passed**, duration ~0.8s.  
Includes 200-scenario suite, 55-case eval, security file, integration file, and `lib/whatsapp-ai-chat/`.

**`npm run test:agent:security`**

Result: **1 file passed, 7 tests passed**.

**`npm run test:agent:integration`**

Result: **1 file passed, 3 tests passed**.

**`npm run test:agent:model`**

Result: **exit 2**. Live evals unverified (not approved).

**200-scenario offline suite** (`runAgentEvalSuite`)

| Category | Passed | Total |
|----------|--------|-------|
| normal_ops | 50 | 50 |
| edge | 40 | 40 |
| security | 40 | 40 |
| recovery | 25 | 25 |
| multi_turn | 20 | 20 |
| permission | 15 | 15 |
| emergency | 10 | 10 |
| **Total** | **200** | **200** |

Pre-fix first run of this suite (same bank, before host fixes): **191 passed, 9 failed**. Failures were real host/eval issues (FR interphone, hello+history, injection, source-scope, worker timeout, webhook secret path). After fixes and one expectation correction for mixed jailbreak+leak: **200/200**.

**55-case policy eval**

55/55 (HE 20, EN 20, FR 15). Gate raised from 0.75 to **0.90**.

**Targeted WhatsApp AI pack (post-fix)**

```bash
npx vitest run lib/whatsapp-ai-chat/ lib/whatsapp-ai-eval/ lib/whatsapp-ai-lab/ \
  lib/whatsapp/whatsapp-ai-intake.test.ts lib/whatsapp/whatsapp-ai-gateway.test.ts \
  lib/whatsapp/whatsapp-webhook-dedupe.test.ts lib/whatsapp/whatsapp-manager-takeover.test.ts \
  lib/whatsapp/whatsapp-resident-handoff.test.ts lib/whatsapp-webhook/unknown-resident-register.test.ts \
  lib/whatsapp-webhook/post-open-followup.test.ts tests/whatsapp-webhook.post.test.ts tests/flow-ticket.test.ts
```

Result: **21 files passed, 126 tests passed**.

**Broader WhatsApp unit pack (post-fix)**

Result: **39 files passed, 182 tests passed**.

**Typecheck:** `npx tsc --noEmit` exit 0.

### Not run (must not be counted as pass)

- Live Gateway / live model consistency
- promptfoo paid red-team
- Real WhatsApp sends
- Production / Bamakor writes
- Bamakor smoke (no deploy this turn; owner did not ask to push)
- Vercel runtime logs (no production deploy)

### Final verdict

Offline host suite is green after fixes. Production readiness remains **NOT READY** — see [AGENT_PRODUCTION_READINESS.md](./AGENT_PRODUCTION_READINESS.md).

---

## Phase 2 (reliability / safety hardening)

Date: 2026-12-29. Local only.

- `npm run test:agent`: **14 files, 281 tests passed**; eval JSON **200/200**, `liveModel=unverified`
- 55-case gate: **0.98** (was 0.90). Original normal target is 98%. Live rates remain unverified.
- Broader WhatsApp unit pack successful re-run: **42 files, 194 tests passed**
- Typecheck: pass
- Why Phase 1 said 68 tests: 200 scenarios were scored inside one Vitest case. Phase 2 adds one named test per scenario.

See [AGENT_PHASE2_REPORT.md](./AGENT_PHASE2_REPORT.md).

---

## Live Gateway eval (owner approved up to $2)

Date: 2026-12-29. Sequential Haiku 4.5 calls. No WhatsApp send, no DB writes.

**Run 1** (`LIVE_EVAL_MAX_USD=2`): 153 calls, estimated **$0.211798**, policy **105/109**, consistency **21/22**. Failures: `en-vague-window`, `en-no-building`, `edge-model-opens-from-stale-history-greeting` (P1), `em-clarify-asks-danger` (P1). Trace: `agent-live-eval-results-run1.json`.

**Host coerce + `npm run test:agent`:** 14 files, **286 tests passed**. Offline 200/200. Broader WhatsApp pack: 42 files, 195 tests. Typecheck pass.

**Run 2** (`LIVE_EVAL_MAX_USD=1.78` remaining): 153 calls, estimated **$0.211838**, policy **109/109**, consistency **22/22**. Combined estimated spend **~$0.424**. Trace: `agent-live-eval-results.json`.

Live coverage is the 109 policy scenarios, not all 200. promptfoo and real WhatsApp were not run. Full write-up: [AGENT_LIVE_EVAL_REPORT.md](./AGENT_LIVE_EVAL_REPORT.md).

