# Emergency safety validation

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Date: 2026-12-29  
Policy: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md)

> **Incomplete:** the checks below passed only on the happy path. Open P0 gaps are in [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

## Verified

| Behavior | Evidence |
|----------|----------|
| Gas / fire / trapped elevator / electrical → `URGENT` | `whatsapp-emergency.test.ts`; V1 emergency 8/8 first pass and after fixes; FINAL emergency 3/3 |
| Stuck elevator without people is not trapped-life | unit test |
| Known building: skip clarify and open | host + isolated webhook gas ticket `URGENT` |
| Unknown building: do not claim open; ask address; truthful copy | unit + FINAL `hf-em-en-unknown-gas` |
| Resident copy: BINO is not emergency services; HE 102/101/100 | unit + isolated webhook outbound stub body |
| Manager escalation after confirmation | isolated webhook stubbed manager SMS/WA (`EMERGENCY gas`) |

## Remaining operational policy — owner approval required

These are **not enabled** and stay out of scope until the owner approves them in writing:

1. Automatically calling fire, gas utility, police, or MDA
2. Dispatching an elevator rescue contractor
3. Building-wide evacuation orders beyond the truthful “leave if safe / call emergency services” copy
4. Shutting off building gas or electrical mains from the bot

Autonomous emergency-service calls and rescue dispatch were not implemented and were not tested as live actions.

Until approved, the host classifies, opens or escalates a maintenance ticket, tells the resident the truth, and notifies the building manager.
