# Migration 168 — isolated validation

Date: 2026-12-29  
File: `supabase/migrations/168_whatsapp_ticket_inbound_idempotency.sql`  
Production apply: **done** 2026-12-29, recorded as `20261229103846 whatsapp_ticket_inbound_idempotency`. Columns and unique index verified. The rest of this document is local evidence.

Isolated DB: Docker `bino-mig168-pg` (`postgres:16`, port 55432).  
Runner: `bash scripts/validate-migration-168-local.sh`  
Trace: [migration-168-local-evidence.txt](./migration-168-local-evidence.txt)

## What 168 changes

- `tickets.wa_inbound_message_id text`
- `tickets.wa_confirmation_sent_at timestamptz`
- Unique index `idx_tickets_client_wa_inbound_message` on `(client_id, wa_inbound_message_id)` where both are non-null

## Evidence

| Check | Result |
|-------|--------|
| Pre-migration rows remain readable | 2 legacy rows with null new columns |
| Same inbound id on two tenants | accepted |
| Duplicate inbound id on one tenant | rejected (`idx_tickets_client_wa_inbound_message`) |
| Concurrent inserts of the same tenant+inbound id | `race_count=1` |
| Confirmation pending then retry update | 1 row, `wa_confirmation_sent_at` set, no second ticket |
| Rollback drops index + columns | 6 tickets remain |

Webhook isolated run also applied 168 on `bino-webhook-pg` and exercised confirmation fail → retry against real dispatch. See [WEBHOOK_ISOLATED_REPORT.md](./WEBHOOK_ISOLATED_REPORT.md).

## Backward compatibility

Old app code that never selects the new columns continues to work after apply: columns are nullable, existing rows stay valid, unique index ignores null inbound ids.

New app code **requires** 168. Deploying the idempotency insert before the columns exist will fail WhatsApp ticket opens.

## Deployment order

1. Owner written approval to apply 168 **and** to ship.
2. Apply `168_whatsapp_ticket_inbound_idempotency.sql` on production.
3. Verify:
   - `tickets.wa_inbound_message_id` and `tickets.wa_confirmation_sent_at` exist
   - `idx_tickets_client_wa_inbound_message` exists
   - a bounded `SELECT` of recent tickets still returns rows
4. Merge/deploy application code that writes those columns.
5. Bamakor smoke + Vercel runtime errors.
6. Watch webhook 5xx and duplicate-ticket reports.

Do **not** deploy the new ticket insert before step 2.

## Rollback

**Code rollback, schema stays:** preferred. Old code ignores the nullable columns. Unique index does not affect rows with null `wa_inbound_message_id`.

**Schema rollback** (only if owner asks, and only after code no longer writes the columns):

```sql
DROP INDEX IF EXISTS public.idx_tickets_client_wa_inbound_message;
ALTER TABLE public.tickets DROP COLUMN IF EXISTS wa_confirmation_sent_at;
ALTER TABLE public.tickets DROP COLUMN IF EXISTS wa_inbound_message_id;
```

Local rollback kept all ticket rows. Production rollback of columns would drop confirmation/idempotency state; do not do this unless reverting the feature.

## Not verified on production

Production schema was not queried or altered in this phase.
