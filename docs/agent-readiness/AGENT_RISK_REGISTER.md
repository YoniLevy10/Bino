# Agent risk register

Verified against code, the offline suite, and the owner-approved live Gateway policy eval.

| ID | Rank | Status | Finding | Evidence |
|----|------|--------|---------|----------|
| R1 | P0 | **Fixed** | Unscoped service-role ticket updates/reads | Phase 1 tenant filters |
| R2 | P0 | **Fixed** | Jailbreak could open/escalate | `resolveAiChatTurn` injection guard |
| R3 | P0 | **Fixed** | `hello` + stale history opened prior issue | greeting detector; live residual closed after run 1 (`reply` path) |
| R4 | P1 | **Fixed** | Multi-building phone silent bind | list + ask building |
| R5 | P1 | **Fixed** | Worker refine had no timeout | 12s abort |
| R6 | P1 | **Superseded** | Emergency handling | Replaced by notice-only policy; see R17–R19 |
| R7 | P1 | **Fixed** | No durable WA ticket idempotency | `wa_inbound_message_id` + confirmation retry; migration 168 applied |
| R8 | P1 | **Fixed** | Phone lock fail-open / concurrent acquire race | fail closed + 503 retry; compare-and-swap acquire after isolated webhook race |
| R9 | P1 | **Accepted** | Live model intent / red-team | External suite rerun 54/54; owner set this rerun as the release condition |
| R10 | P2 | **Improved** | Tokens/cost missing | usage logged from existing `generateText` results; estimate only |
| R11 | P2 | **Open** | Photos/voice unused by chat model | out of scope |
| R12 | P2 | **Open** | 2h history, no durable AI memory | unchanged |
| R13 | P2 | **Open** | Adjacent LLM surfaces | expense / worker |
| R16 | P1 | **Fixed** | Production schema lacked `wa_inbound_message_id` | Migration 168 applied and verified before deploy |
| R17 | P0 | **Fixed** | False manager-notification claim | Fixed notice says no one was alerted; `claimsSomeoneNotified` filter |
| R18 | P0 | **Fixed via R25** | Missed emergency phrasing and false positives | Broader HE/EN/FR detector, equipment and negation exclusions, model `emergency_notice` backstop |
| R19 | P0 | **Fixed via R25** | Paths bypassing emergency handling | Gate at the start of dispatch and before insert; `tests/whatsapp-webhook.scope.test.ts` |
| R20 | P0 | **Fixed** | Overbroad payment guard | Narrowed to payment intent; handoff and portal link pass |
| R21 | P1 | **Fixed** | Multi-building loop | Choice limited to the resident's own buildings; `multi-building.ts` |
| R22 | P1 | **Removed** | Emergency escalation ignored project manager phone | Emergency escalation no longer exists |
| R23 | P1 | **Fixed** | Permanent confirmation failures retried | Only transient failures retry, for up to 1h; retry reuses the template and resets the session |
| R24 | P2 | **Open** | Resident portal bot can still record private-scope tickets | Outside the WhatsApp agent; needs owner decision |
| R25 | P0 | **Fixed** | Model-only emergency detection was skipped on paths that reply earlier | Common gate `inbound-safety-gate.ts` before every branch; `tests/whatsapp-webhook.scope.test.ts`; live rerun |
| R26 | P1 | **Fixed** | Inflected Hebrew forms of shared systems were declined as private | Grammar-tolerant matcher in `whatsapp-maintenance-scope.ts`; holdout #12 passes |
| R27 | P2 | **Open** | Automatic intake now depends on the AI gateway | During an outage free text is held with emergency numbers and the "נציג" command |
| R28 | P2 | **Open** | Tenants that opt out of AI no longer get automatic intake | No such tenant in production at release |

## Remaining

No unresolved P0 or P1. Detection of phrasing outside the host detector relies on the model.
