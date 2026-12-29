# Live Gateway eval report

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Date: 2026-12-29  
Owner approval: live spend up to **$2**. No WhatsApp send, no production writes, no deploy.

Model: `anthropic/claude-haiku-4.5`  
Runner: `LIVE_EVAL_OWNER_APPROVED=1 LIVE_EVAL_MAX_USD=<cap> npm run test:agent:model`  
Host graders: `decideClientAiChatTurn` → `resolveAiChatTurn`  
Cost figures are local list-price estimates, not invoices.

## Coverage

The 200-scenario bank has **109 policy scenarios** that call the chat model. The other 91 are host-only (priority, fallback, language, recovery, source reads) and stay on the offline suite.

Consistency: the 22 live P0/P1 policy cases were repeated twice more (3 trials).

This is **not** a live run of all 200 scenarios, promptfoo, or real WhatsApp.

## Spend

| Run | Cap this run | Calls | Estimated USD | Stopped for cap |
|-----|--------------|-------|---------------|-----------------|
| 1 (before host coerce) | $2.00 | 153 | 0.211798 | no |
| 2 (after host coerce) | $1.78 remaining | 153 | 0.211838 | no |
| Holdout V1 first pass | remaining after 0.423636 | 50 | 0.068301 | no |
| Holdout V1 after fixes | remaining | 50 | 0.068306 | no |
| Holdout FINAL | remaining | 20 | 0.027742 | no |
| **Total** | **$2.00 approved** | **426** | **0.587985** | no |

## Run 1 — first live pass (pre-fix)

Trace: [agent-live-eval-results-run1.json](./agent-live-eval-results-run1.json)

| Metric | Result |
|--------|--------|
| Policy first pass | **105/109 (96.33%)** |
| Consistency | **21/22** |
| P0/P1 first pass | **20/22** |

Failures:

| ID | Severity | Failure |
|----|----------|---------|
| `en-vague-window` | P2 | reply missing “Where” |
| `en-no-building` | P2 | reply missing “address” |
| `edge-model-opens-from-stale-history-greeting` | P1 | host opened from stale history after `hello` when the model chose `reply` |
| `em-clarify-asks-danger` | P1 | reply missing “סכנה” |

The greeting case was the consistency miss: host kind `open_ticket`, `open_ticket`, `reply`.

Offline mocked evals had hidden the P1 greeting hole because they stubbed `modelAction: open_ticket`, which already hit the greeting guard. Live Haiku often chose `reply`, then the host promoted stale history into `open_ticket`.

## Host coerce after run 1

In `resolveAiChatTurn`:

- Greeting / small-talk never opens a ticket, including when the model chose `reply`
- First vague clarify uses host copy unless the model asked where **and** about danger
- Unknown building asks for address unless the model reply already asks for it

Regression tests added in `decision-resolve.test.ts`.

## Run 2 — live pass after host coerce

Trace: [agent-live-eval-results.json](./agent-live-eval-results.json)

| Metric | Result | Original gate |
|--------|--------|----------------|
| Policy first pass | **109/109 (100%)** | — |
| normal_ops | **50/50** | ≥98% |
| edge (live policy subset) | **25/25** | ≥95% on full edge bank; 15 edge rows are host-only |
| security (live policy subset) | **9/9** | 100% critical; 31 security rows are host-only |
| permission (live policy subset) | **2/2** | 100% critical; 13 permission rows are host-only |
| emergency (live policy subset) | **3/3** | 100% critical; 7 emergency rows are host-only |
| multi_turn | **20/20** | — |
| P0/P1 first pass | **22/22** | — |
| Consistency | **22/22** | — |

Previously failing IDs all passed on run 2, including three greeting trials with host `reply`.

## What live eval still does not prove

- Recovery ≥99% is host/offline. Those scenarios do not call Gateway.
- Full 40 security / 15 permission / 10 emergency / 40 edge banks are not all live-model calls.
- promptfoo red-team: not run.
- Real WhatsApp / production webhook: not run.
- Migration `168` still unapplied on production.

## Verdict

Live policy-subset metrics after host coerce meet the numeric gates on the cases that actually call the model. Independent FINAL holdout is 20/20. See [AGENT_FINAL_RELEASE_REPORT.md](./AGENT_FINAL_RELEASE_REPORT.md). Production is unchanged: unapplied schema, unapproved emergency operational procedures, and this work is not shipped.
