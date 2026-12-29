# Isolated WhatsApp webhook integration

Update 2026-12-29: rerun 8/8 with AI chat on and a stubbed model, because free text now requires the safety gate. One fixture was changed to a fault with an explicit location.

Date: 2026-12-29  
No production writes. No real WhatsApp or SMS. Meta and 019SMS HTTP were stubbed after `BINO_OUTBOUND_MODE=live` so the real send path ran.

## Environment

- Postgres: `bino-webhook-pg` (`supabase/postgres:17.12.0.000`, port 55433)
- PostgREST: `bino-webhook-rest` (port 55434)
- Local `/rest/v1` proxy: port 55435
- Git migrations applied, plus local-only compat columns in `scripts/isolated-webhook-prod-compat.sql` because bootstrap `000` omits historical production ticket/session columns
- Migration 168 applied on this isolated DB
- Runner: `scripts/validate-webhook-isolated-local.mts`
- Trace: [webhook-isolated-results.json](./webhook-isolated-results.json)

The runner parses synthetic Meta payloads, inserts `processed_webhooks`, takes the phone lock, and calls `runWhatsAppInboundBackground`. Re-run after the lock CAS fix: **8/8**, clean exit.

## Results — 8/8

| Case | Final isolated DB / pipeline state |
|------|-------------------------------------|
| Happy path | 1 ticket, inbound id stored, `wa_confirmation_sent_at` set |
| Duplicate Meta event | `processed_webhooks` unique hit; still 1 ticket |
| Confirmation send fail then retry | Ticket created, confirmation null, dedupe reclaimed; retry confirmed the **same** ticket |
| Concurrent duplicate delivery | One winner; 1 ticket |
| Concurrent distinct messages, same phone | After lock CAS fix: serialized; 90s same-reporter window left 1 ticket |
| Manager takeover | Inbound persisted; 0 tickets |
| Lock busy | Fail closed; 0 tickets; dedupe reclaimed |
| Emergency gas report | 0 tickets; limitation notice only; no manager alert |

Re-run after the scope correction: 8/8. Final snapshot: 0 remaining tickets, lock released.

## Defect found and fixed locally

The first isolated concurrent distinct-message run created **two** tickets. `tryAcquire` was read-then-upsert, so two turns could both observe an unlocked phone.

Fix: compare-and-swap `UPDATE … WHERE locked_until < now()`, then `INSERT`, treat unique conflict as busy. Regression coverage in `inbound-phone-lock.test.ts`. Re-run of the isolated concurrent case passed.

## Out of scope / not proven

- AI chat path and the HTTP route on this database. `tests/whatsapp-webhook.scope.test.ts` covers both with an in-memory database
- Production webhook, real Meta signatures, real tenant credentials
- Multi-region / multi-instance soak beyond this isolated DB
- Photo/video inbound
- Full `npx supabase start` stack (image pull was incomplete; PostgREST + isolated Postgres was used instead)
