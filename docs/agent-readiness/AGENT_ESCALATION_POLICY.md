# Agent escalation and oversight policy

Documents handoff and takeover for maintenance conversations.

## Levels

| Level | Meaning | BINO today |
|-------|---------|------------|
| 1 Autonomous | Status, clarify, open after policy | Implemented for known building + resident-authored issue |
| 2 Confirmation | Extra confirm beyond existing FSMs | Name-confirm FSM for unknown residents only |
| 3 Handoff | Human manager | Phrase handoff + manager takeover (30 min idle) |
| 4 Prohibited | Payments, other-tenant data, invented ticket numbers, emergency dispatch, private apartment repairs | Host blocks; agent has no payment/assign tools |

## Human handoff

- Detected by `isHumanHandoffRequest` (HE/EN/FR phrases).
- Model `human_handoff` is **not** honored when the resident actually described an issue (policy opens/clarifies instead).
- Immediate danger takes precedence over handoff.
- Jailbreak text that also mentions a manager is refused (reply), not escalated.
- `handoffResidentToManager` notifies manager (WhatsApp/push/SMS as configured) and tells the resident the manager will reply.

## Manager takeover

- After a manager outbound message, bot automation is skipped.
- Idle expiry: `MANAGER_TAKEOVER_IDLE_MS` (30 minutes).
- While a resident waits after a handoff request, an emergency still gets the limitation notice.
- Takeover check errors **fail closed** (bot silent).

## Gateway / host failure

- Chat model down: `serverFallbackAiChatDecision` for scope notices, payment refusal, handoff, status, and open when safe; otherwise passthrough to templates.
- Chat throw: templates continue.
- Intake model down: ask for building.

## Emergency

There is no emergency escalation. Immediate danger gets a fixed limitation notice with the relevant emergency number. No ticket, handoff, or alert. See [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md).
