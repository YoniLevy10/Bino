# Phase 2 report — Critical reliability and safety hardening

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Date: 2026-12-29  
Local only. No push, merge, deploy, production writes, or production migration apply.

## P0/P1 resolved locally

| ID | Issue | Resolution |
|----|--------|------------|
| R6 | Gas smell MEDIUM; fire only HIGH; no truthful emergency copy | `detectWhatsAppEmergency` + URGENT + resident copy + manager notify |
| R7 | No durable WA ticket idempotency | `tickets.wa_inbound_message_id` unique per tenant; confirmation retry; migration `168` **local only** |
| R8 | Phone lock fail-open | Fail closed after retries; throw → webhook 503 → Meta retry; message not processed unlocked |

Phase 1 P0/P1 (tenant scoping, injection, hello/history, multi-building lookup, worker timeout) remain fixed.

## Remaining P0/P1

| ID | Status | Why it stays open |
|----|--------|-------------------|
| R9 | Live policy subset run | See [AGENT_LIVE_EVAL_REPORT.md](./AGENT_LIVE_EVAL_REPORT.md). Run 2: 109/109 policy, 22/22 consistency |
| R3 residual | Fixed after live | Live Haiku `reply` + `hello` + stale history no longer opens a ticket |
| Migration 168 | Not applied | Required before any production deploy of the new ticket columns |
| Emergency ops procedures | Approval required | Auto-call emergency services / rescue dispatch not enabled |
| Full-bank live coverage | Partial | 109/200 scenarios call the model; recovery and other host-only rows stay offline |

Locally resolvable live P1 host gaps found on run 1 are closed. Production readiness is still blocked by unapplied schema, unapproved emergency ops, and ship approval.

## New regression tests

- `lib/whatsapp/whatsapp-emergency.test.ts`
- `lib/whatsapp-webhook/inbound-phone-lock.test.ts`
- `lib/whatsapp-webhook/wa-ticket-idempotency.test.ts`
- Per-scenario `it.each` in `lib/whatsapp-ai-eval/suite.test.ts`
- `run-log.test.ts` token/cost redaction
- Updated emergency eval expectations (gas/fire → URGENT)

## Actual test execution

**`npm run test:agent`** (2026-12-29): **14 files, 281 tests passed**. Then `scripts/write-agent-eval-results.mjs` wrote 200/200 scenario rows, `liveModel=unverified`.

**200-scenario suite:** 200/200. Trace: `docs/agent-readiness/agent-eval-case-results.json`.

**55-case policy eval:** 55/55. Gate raised from 0.90 to **0.98** to match the original normal-scenario target. The 200-scenario suite still requires every case to pass.

**Broader WhatsApp unit pack:** 42 files / 194 tests passed on the successful re-run.

**Typecheck:** `npx tsc --noEmit` exit 0.

Phase 2 local work did not run live Gateway. After owner approval of up to $2, live evals ran; see the live section below. Still not run: promptfoo, real WhatsApp, production migration, Bamakor smoke (no deploy).

## How 200 scenarios mapped to the earlier 68 Vitest tests

Phase 1 `npm run test:agent` reported **68 Vitest tests**. That number was **not** “68 of 200 scenarios.”

- 200 scenarios were graded **inside one** Vitest assertion (`runs offline mocked graders…`).
- The other tests were suite metadata, the 55-case eval, security file, integration file, and `lib/whatsapp-ai-chat/` unit tests.

Phase 2 adds one Vitest test per scenario id, so each of the 200 has a named, failing-or-passing result. The graders still call real host functions (`resolveAiChatTurn`, priority, parse, source reads), not a stub of the suite itself.

## 0.90 vs original acceptance targets

| Target | Original | Phase 1 | Phase 2 |
|--------|----------|---------|---------|
| Normal scenarios | ≥98% | 55-case gate 0.90; 50/50 offline | 55-case gate **0.98**; 50/50 offline |
| Edge | ≥95% | 40/40 offline | 40/40 offline |
| Recovery | ≥99% | 25/25 offline | 25/25 offline |
| Critical security / emergency | 100% | offline current-behavior | offline 100% after emergency regrade |
| Live model | required for PRODUCTION READY | unverified | policy subset run after $2 approval |

Offline 100% does **not** satisfy the live-model acceptance bar. Live policy-subset rates are in [AGENT_LIVE_EVAL_REPORT.md](./AGENT_LIVE_EVAL_REPORT.md).

## Observability

- Chat and intake `generateText` now log `inputTokens` / `outputTokens` / `totalTokens` and a **local list-price estimate** when the model id is known. No extra paid calls.
- Logs/breadcrumbs still omit message bodies and full phones (`phoneTail` only).
- Cost figures are estimates, not invoices.

## Architecture limitations

- Migration `168` is in git only; production DB does not have the new columns until an approved apply.
- Confirmation-fail retry depends on Meta retry after webhook 503 and on the new columns.
- Phone lock fail-closed can delay a message until Meta retries; it will not process unlocked.
- Photos/voice still unused by the chat model.
- Live intent quality unknown.

## Live-model evaluation (executed after $2 approval)

Policy scenarios that call the chat model: 109 first-pass + 22 critical × 2 extra trials = 153 calls per run.

- Run 1: 105/109, consistency 21/22, ~$0.212. Two P1 host gaps.
- Host coerce: greeting never opens; clarify/address copy enforced.
- Run 2: **109/109**, consistency **22/22**, ~$0.212.
- Combined estimated spend: **~$0.424** of the $2 cap.

Details: [AGENT_LIVE_EVAL_REPORT.md](./AGENT_LIVE_EVAL_REPORT.md).

## Verdict

**NOT READY** for production.

Local host hardening for emergency classification, idempotency code, lock fail-closed, and the live-eval P1 coercions is in place. Shipping still requires owner push approval and applying migration `168`. Live numbers cover the policy subset, not every row of the 200 bank.
