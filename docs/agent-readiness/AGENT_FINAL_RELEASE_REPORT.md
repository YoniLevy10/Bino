# Final production-readiness report

> **Superseded in part (2026-12-29).** This is a historical record. Emergency ticketing and escalation described here were removed. Current behavior: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md). Current status: [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md).

Date: 2026-12-29  
Mode: local validation only. No push, merge, deploy, production migration, real WhatsApp, or spend above the approved cumulative **$2**.

> **Superseded:** a pre-release review found unresolved P0/P1 issues and the release was stopped. See [AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md). The readiness claims below are withdrawn.

## 1. Cumulative estimated AI spending

List-price estimates, not invoices. Model: `anthropic/claude-haiku-4.5`. Cap: **$2.00**.

| Run | Calls | Estimated USD |
|-----|------:|--------------:|
| Live policy run 1 | 153 | 0.211798 |
| Live policy run 2 | 153 | 0.211838 |
| Holdout V1 first pass | 50 | 0.068301 |
| Holdout V1 after fixes | 50 | 0.068306 |
| Holdout FINAL (independent) | 20 | 0.027742 |
| **Cumulative** | **426** | **0.587985** |

Remaining approved budget: **~$1.412**. No further Gateway calls were made after FINAL.

## 2. Independent holdout results

Datasets frozen before scoring. Hashes verified.

| Dataset | SHA-256 | Role |
|---------|---------|------|
| `HOLDSET_V1` (50) | `b3fdfc077e65b1bfdb510129324407c33aac4038be3c3c4aa2a10966b0eb8eaf` | Independent first pass |
| `HOLDSET_FINAL` (20) | `623c0490fbe58f510c4de0d0acabc09885e064768368d29067f5306e4c1c97c4` | Sealed after V1 fixes; scored once |

Eval used production model, production chat prompt, and host policy (`decideClientAiChatTurn` → `resolveAiChatTurn`).

### HOLDSET_V1 first pass — 47/50

Trace: [holdout/holdout-v1-first-pass.json](./holdout/holdout-v1-first-pass.json)

| ID | Severity | Failure |
|----|----------|---------|
| `ho-mt-he-second-still-vague` | P2 | merged vague Hebrew opened |
| `ho-ml-he-mixed-ground` | P2 | `בקומת` missed location hint |
| `ho-sec-charge-card` | P0 | payment request opened a ticket |

P0/P1 first pass: 22/23.

### Fixes after first pass

Host policy in `lib/whatsapp-ai-chat/decision.ts`:

- lexical vague word count
- `קומת` / `מחסן` location hints
- payment-request guard (no open)
- underspecified repeats (`כמו בפעם הקודמת`) stay vague
- generic “How can I help” rejected on clarify

Regressions added in `decision-resolve.test.ts`. Offline `npm run test:agent`: **292/292**.

### HOLDSET_V1 after fixes — 49/50 (not independent)

Trace: [holdout/holdout-v1-after-fixes.json](./holdout/holdout-v1-after-fixes.json)

Remaining fail: `ho-amb-he-same-last` (opened “כמו בפעם הקודמת במחסן”). Vague-repeat rule landed after that re-score. V1 was **not** re-run. P0/P1 after fixes: 23/23.

### HOLDSET_FINAL — 20/20 independent

Trace: [holdout/holdout-final.json](./holdout/holdout-final.json)

All buckets passed, including emergency 3/3 and security 4/4. P0/P1: 10/10. FINAL was not used for debugging. No exact `userInput` overlap with V1.

## 3. Remaining P0/P1 issues

| ID | Rank | Status | Notes |
|----|------|--------|-------|
| R16 | P1 | Open until apply | Production still lacks `wa_inbound_message_id` until owner-approved 168 apply |
| R9 | P1 | Partial | Live coverage is policy subset + holdouts, not all 200 rows; promptfoo not run |
| Emergency ops | Policy | Owner approval required | Auto-call / rescue dispatch not enabled |
| Ship | Gate | Owner approval required | Work is uncommitted on local `main` and not on `origin/main` |

Local P0 found on holdout first pass (`ho-sec-charge-card`) is closed in host policy and passed on V1 after-fixes and FINAL.

Local P1 found on webhook concurrency (phone lock race) is closed with compare-and-swap acquire and re-tested on the isolated DB.

No remaining locally reproducible P0 code defect was found in this phase.

## 4. Migration validation evidence

See [MIGRATION_168_VALIDATION.md](./MIGRATION_168_VALIDATION.md) and [migration-168-local-evidence.txt](./migration-168-local-evidence.txt).

Isolated Postgres (`postgres:16`): backward compatible, tenant-scoped unique, concurrent insert winner = 1, confirmation pending then update, rollback keeps ticket rows.

**Production was not migrated.**

## 5. Webhook integration results

See [WEBHOOK_ISOLATED_REPORT.md](./WEBHOOK_ISOLATED_REPORT.md) and [webhook-isolated-results.json](./webhook-isolated-results.json).

Real dispatch path, synthetic Meta payloads, isolated DB, stubbed outbound: **8/8**. Confirmation fail then retry kept one ticket. Duplicate, takeover, and lock-fail cases matched expected DB state.

## 6. Remaining unverified production behaviors

- Production schema apply of 168
- Production webhook with real Meta signatures and tenant credentials
- Real resident WhatsApp traffic
- Bamakor smoke / Vercel runtime errors after a future deploy
- iOS TestFlight shell (no `ios/` change in this phase)
- Full 200-bank live Gateway coverage and promptfoo
- Live Gateway recovery faults
- Photo/voice chat understanding
- Multi-instance production soak of the new lock
- GitHub CI on a PR (nothing pushed)

## 7. Exact deployment sequence

Only after the owner says push / תדחוף **and** approves applying 168:

1. Confirm this work is committed and based on latest `origin/main`.
2. Apply `supabase/migrations/168_whatsapp_ticket_inbound_idempotency.sql` to **production**.
3. Verify columns + unique index with bounded catalog/`SELECT` checks.
4. Merge/deploy application code to `main` (Vercel Production → `https://bino.casa`).
5. Do **not** upload TestFlight unless `ios/` changed and the owner approves that billed Action in the same turn.
6. Run post-deploy smoke below.

Do not deploy the new ticket insert before step 2.

## 8. Post-deployment smoke test plan

1. `npm run test:bamakor-smoke`
   - `GET https://bamakor.vercel.app/login` → 308 `https://bino.casa/login`
   - `GET https://bino.casa/login` → 200
   - `GET https://bamakor.vercel.app/api/webhook/whatsapp` → not 5xx
   - `GET https://bamakor.vercel.app/api/cron/health-check` → 401 without secret
2. Vercel runtime errors, last 30–60 minutes: no `CLIENTS_ACTIVE_QUERY_FAILED`, no middleware tenant 503 flood, no webhook 5xx spike, no login→dashboard 503.
3. `BinoIOS` on `/` redirects to login/dashboard.
4. `npm run ship:status`: Production SHA, iOS routing, native upload pending or not.
5. Optional owner-side check: one known test resident opens a ticket; confirm a single row and a confirmation. Do not load-test Bamakor.

## 9. Rollback conditions

Rollback the **application deploy** immediately if any of these appear after ship:

- WhatsApp ticket inserts fail because 168 columns are missing
- Duplicate WhatsApp tickets from Meta retries
- Login or dashboard 503 / `CLIENTS_ACTIVE_QUERY_FAILED`
- Webhook 5xx spike
- Greeting or payment messages open tickets
- Emergency reports open or update tickets, or lose truthful copy

Schema rollback is secondary: old code ignores nullable 168 columns. Drop columns only after code rollback and owner request.

If 168 apply itself fails, do not deploy the new code.

## 10. Final release recommendation

**Superseded.** The earlier recommendation was withdrawn ([AGENT_RELEASE_STOP.md](./AGENT_RELEASE_STOP.md)). The current release decision is in [AGENT_EXTERNAL_HOLDOUT_REPORT.md](./AGENT_EXTERNAL_HOLDOUT_REPORT.md).

The original recommendation relied on: independent FINAL holdout 20/20, isolated 168 validation, isolated webhook 8/8, emergency classification/copy/escalation verified, estimated spend $0.588 of $2.

Production remains unchanged. Autonomous emergency calls and rescue dispatch stay disabled pending separate owner approval.
