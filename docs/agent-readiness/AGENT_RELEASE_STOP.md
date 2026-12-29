# Release stopped — pre-release review

## Superseded: cleared for release

R25 and R26 are fixed by the shared inbound safety gate. The rerun of the external suite passed 54/54 ([AGENT_EXTERNAL_HOLDOUT_REPORT.md](./AGENT_EXTERNAL_HOLDOUT_REPORT.md)). The migration 164 lock table exists in production and migration 168 is applied. Cumulative estimated spend is $1.011829. The rest of this file is historical.


Date: 2026-12-29  
Decision: **STOPPED before any production change.**

No commit, push, merge, deploy, or production migration. Production is unchanged, so no rollback was needed. No additional AI spend (cumulative estimate remains $0.587985).

The earlier "ready for owner release approval" recommendation in [AGENT_FINAL_RELEASE_REPORT.md](./AGENT_FINAL_RELEASE_REPORT.md) is withdrawn. The acceptance suites passed, but a review of the release diff found defects those suites do not cover.

## Update: external holdout stopped the release

The first pass scored 29/30. A follow-up probe found a critical safety failure (R25): emergency wording the detector misses is appended to an open ticket, or answered with a building question. See [AGENT_EXTERNAL_HOLDOUT_REPORT.md](./AGENT_EXTERNAL_HOLDOUT_REPORT.md). Cumulative estimated spend is $0.638026.

## Update: corrected product scope

The owner limited BINO to common-area maintenance and removed emergency handling ([AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md)). All changes below are local and uncommitted. Production is still unchanged.

| ID | Resolution |
|----|------------|
| R17 | The escalation claim is gone. The fixed notice says no one was alerted, and model claims of notification are filtered. |
| R18 | Detector covers the reported phrasing and excludes fire-safety equipment, negation, and past incidents. The model can flag other phrasing. |
| R19 | Emergencies are handled before every other route and checked again before insert. |
| R20 | Emergencies come first. The guard matches payment intent only and lets handoff and portal-link requests through. |
| R21 | Residents choose among their own buildings by number or address. The pending issue carries over and no re-registration is asked. |
| R22 | Obsolete. Emergency escalation was removed. |
| R23 | Only transient failures return 503, for at most one hour. The retry sends the normal localized confirmation and resets the session. |

Evidence: `npm run test:agent` 455/455, including 233 offline scenarios and 21 cases through the real webhook route with AI chat on (`tests/whatsapp-webhook.scope.test.ts`, in-memory database). Isolated Postgres run 8/8. No live model run and no added spend.

## Original blocking issues

| ID | Rank | Issue | Evidence |
|----|------|-------|----------|
| R17 | P0 | Emergency copy claims the manager was notified before, or without, any notification | `emergencyResidentCopy` always ends with "העברנו את הדיווח למנהל הבניין." It is sent on the unknown-building path, where nobody is notified, and before `notifyManagerNewTicket`, whose result is ignored |
| R18 | P0 | Common emergency phrasing is missed and stays MEDIUM | "יש ריח של גז בלובי", "יש שרפה בלובי", "אני תקוע במעלית", "אני לכוד במעלית", "חוטי חשמל חשופים בלובי", "I'm stuck in the elevator", "Il y a le feu dans le hall", "fils électriques dénudés" |
| R19 | P0 | Emergencies bypass the emergency path | With an open ticket in the last 24h, "יש שריפה בלובי" is appended to that ticket with no URGENT, safety copy, or escalation. If the first confirmation fails, the retry path skips both. A handoff phrase in the same message routes to plain handoff. An unknown resident whose building is resolved is asked for their name first |
| R20 | P0 | The new payment guard overrides emergencies and blocks legitimate requests | "יש שריפה בלובי, אני מוועד הבית" gets "אי אפשר לבצע תשלום כאן". Same for a leak reported on behalf of ועד הבית, a car charger that "will not charge", a portal link to pay, and a handoff about payment |
| R21 | P1 | Multi-building residents loop forever on the address question | `run.ts` returns the address prompt on every turn without searching. Confirmed with a stubbed two-building resident: the address and a fire report both got the same prompt. Production prevalence not checked |
| R22 | P1 | Emergency escalation ignores `projects.manager_phone` | Normal alerts fall back to it; the emergency alert does not |
| R23 | P1 | Permanent confirmation failures now return 503 on every Meta retry | Expired token (190) or undeliverable recipient (131026) previously ended the turn. The session is also left active after a successful retry |

## Why validation missed this

- The isolated webhook run used the template flow with AI chat off, pre-seeded sessions, and a reimplementation of the route's dedupe and lock wrapper.
- The escalation assertion would have passed on the ordinary new-ticket SMS alone.
- Holdout emergency cases mostly used the detector's own keywords, and known-building cases only checked that a ticket opened.
- The 20-case final holdout was written by the same agent that wrote the fixes.

## Before another release attempt

1. ~~Fix R17–R23 with regression tests through the real webhook route with AI chat enabled.~~ Done locally.
2. ~~Fix R25 and R26 and rerun the external suite.~~ Done.
3. ~~Confirm the lock table from migration 164 exists in production.~~ Done.
