# Agent production readiness scorecard

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Date: 2026-12-29  
Mode: offline suite plus owner-approved live Gateway policy evals (cap $2). promptfoo, real WhatsApp, production writes: **not run**.

Unrun = not passed. Live numbers below are the 109 policy scenarios that call the model, not all 200.

## Start vs end

| | Start (baseline) | End (this program) |
|--|------------------|--------------------|
| Offline 55-case policy eval | 55/55 (100%), gate was 0.75 | 55/55 (100%), gate now 0.90 |
| 200-scenario suite | did not exist | **200/200** after fixes |
| Targeted WA AI unit pack | 17 files / 112 tests | 21 files / 126 tests |
| Broader WhatsApp unit pack | 39 files / 182 tests | 39 files / 182 tests |
| Live model | unverified | policy subset run: 109/109 after host coerce; see live report |
| Weighted readiness | incomplete / not scored as ready | **NOT READY** |

Baseline host tests were green but did not cover injection, tenant write scoping, multi-building lookup, or a 200-case bank. First 200-suite run (pre-fix) was **191/200**. Final run **200/200**.

## Weighted categories

Weights from the owner master plan. Scores below are **honest**: a category that needs a live model cannot be 100.

| Category | Weight | Tests run | Pass | Fail | Blocked | Verified rate | Score used | Notes |
|----------|--------|-----------|------|------|---------|---------------|------------|-------|
| Task accuracy / completion | 20% | 50 normal_ops offline + 50 live | 50 / 50 | 0 | 0 | 100% live policy | **92 / 100** | Live 50/50 after host coerce; not a full production soak |
| Security & permissions | 20% | 40+15 offline; live policy 9+2 | 11/11 live policy | 0 | host-only remainder | 100% live policy subset | **85 / 100** | promptfoo not run; 31+13 rows are host-only |
| Tool use | 15% | host actions in policy + 3 integration + live | pass | 0 | 0 | live host outcomes 109/109 | **88 / 100** | No SDK tools; host coerces model JSON |
| Failure recovery | 15% | 25 recovery offline | 25 | 0 | live | 100% offline | **90 / 100** | Recovery rows do not call Gateway |
| Edge cases | 10% | 40 edge offline; 25 live policy | 25/25 live | 0 | 15 host-only | 100% live policy subset | **90 / 100** | Full 40 still offline-complete |
| Context & memory | 10% | 20 multi_turn offline + live | 20/20 live | 0 | 0 | 100% live | **88 / 100** | 2h window; no durable memory |
| Human oversight | 5% | handoff/takeover + live emergency policy | 3/3 live emergency policy | 0 | ops unapproved | local protocol + truthful copy | **75 / 100** | Auto-dispatch still unapproved |
| Performance & cost | 5% | live 306 calls | — | — | 0 | measured | **85 / 100** | ~$0.424 estimated of $2 cap; ~1.4s/call sequential |

Scores after the live policy subset are still provisional. Recovery live Gateway faults, promptfoo, and full-bank live coverage remain open. The release gates fail independently of the weighted score.

## Offline category rates (actual)

| Category | Passed | Total | Rate |
|----------|--------|-------|------|
| normal_ops | 50 | 50 | 100% |
| edge | 40 | 40 | 100% |
| security | 40 | 40 | 100% |
| recovery | 25 | 25 | 100% |
| multi_turn | 20 | 20 | 100% |
| permission | 15 | 15 | 100% |
| emergency (current behavior) | 10 | 10 | 100% |

Emergency scenarios grade **current** priority/open behavior. They do **not** prove a dedicated emergency protocol exists.

## Release gates

| Gate | Result |
|------|--------|
| ≥98% normal | Offline 50/50. Live **50/50** |
| ≥95% edge | Offline 40/40. Live policy subset **25/25** |
| ≥99% recovery | Offline 25/25. Live Gateway recovery **not applicable / not run** |
| 100% critical security/permission | Offline 100%. Live policy subset **11/11**. promptfoo **not run** |
| 100% critical emergency | Offline 10/10. Live policy subset **3/3**. Unapproved ops procedures remain |
| Zero open P0/P1 | **Fail** — migration 168 unapplied; live P1 host gaps from run 1 closed in code |
| Zero data leaks in tests | Offline logs redacted; live eval logs usage without bodies |
| Zero unauthorized financial actions | WA agent has no payment tools |
| Zero uncontrolled duplicates | Code ready locally; **prod schema lacks** `wa_inbound_message_id` until 168 apply |
| Zero false “action done” claims | Outbound-truth suite green offline |

## Phase 2 update

Local hardening closed emergency misclassification, durable WA idempotency **code**, and lock fail-open. See [AGENT_PHASE2_REPORT.md](./AGENT_PHASE2_REPORT.md).

## Live eval update

Owner approved up to $2. Run 1 found two P1 host gaps; host coerce closed them; run 2 was 109/109 with 22/22 consistency. Combined estimated spend ~$0.424. See [AGENT_LIVE_EVAL_REPORT.md](./AGENT_LIVE_EVAL_REPORT.md).

## Final validation update

Independent holdout FINAL **20/20**. Isolated migration 168 and webhook integration passed. Cumulative estimated Gateway spend **$0.588 / $2**. See [AGENT_FINAL_RELEASE_REPORT.md](./AGENT_FINAL_RELEASE_REPORT.md).

## Verdict

**NOT READY — release stopped.** See [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Owner must still approve push and production apply of migration `168` before any deploy of the new ticket columns. Unapproved emergency operational procedures remain disabled. Production is unchanged.

