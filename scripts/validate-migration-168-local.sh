#!/usr/bin/env bash
# Isolated local validation for migration 168. Does not touch production.
set -euo pipefail
PSQL=(docker exec -i bino-mig168-pg psql -U postgres -v ON_ERROR_STOP=1)

echo "== reset isolated schema =="
"${PSQL[@]}" <<'SQL'
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
);
CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  name text NOT NULL
);
CREATE TABLE public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id),
  client_id uuid REFERENCES public.clients(id),
  ticket_number integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'NEW',
  description text,
  deleted_at timestamptz
);
SQL

echo "== seed pre-migration rows =="
"${PSQL[@]}" <<'SQL'
INSERT INTO public.clients (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Tenant A'),
  ('22222222-2222-2222-2222-222222222222', 'Tenant B');
INSERT INTO public.projects (id, client_id, name) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'A Building'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'B Building');
INSERT INTO public.tickets (project_id, client_id, ticket_number, description)
VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 1, 'legacy ticket A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 1, 'legacy ticket B');
SQL

echo "== apply 168 =="
"${PSQL[@]}" < supabase/migrations/168_whatsapp_ticket_inbound_idempotency.sql

echo "== backward compatibility: legacy rows remain readable =="
"${PSQL[@]}" -c "SELECT count(*) AS legacy_rows FROM public.tickets WHERE wa_inbound_message_id IS NULL AND wa_confirmation_sent_at IS NULL;"

echo "== tenant-scoped uniqueness =="
"${PSQL[@]}" <<'SQL'
INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 2, 'wa A', 'wamid.SHARED');
INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 2, 'wa B same inbound id', 'wamid.SHARED');
SQL

echo "== duplicate same tenant must fail =="
set +e
DUP_OUT="$("${PSQL[@]}" <<'SQL' 2>&1
INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 3, 'dup', 'wamid.SHARED');
SQL
)"
DUP_STATUS=$?
set -e
echo "$DUP_OUT"
if [[ $DUP_STATUS -eq 0 ]]; then
  echo "FAIL: duplicate tenant inbound id was accepted"
  exit 1
fi
echo "$DUP_OUT" | grep -q "idx_tickets_client_wa_inbound_message"

echo "== concurrent inserts: only one winner =="
docker exec bino-mig168-pg psql -U postgres -c "INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 10, 'race-1', 'wamid.RACE');" >/tmp/race1.out 2>&1 &
docker exec bino-mig168-pg psql -U postgres -c "INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 11, 'race-2', 'wamid.RACE');" >/tmp/race2.out 2>&1 &
wait
RACE_COUNT="$("${PSQL[@]}" -tAc "SELECT count(*) FROM public.tickets WHERE client_id='11111111-1111-1111-1111-111111111111' AND wa_inbound_message_id='wamid.RACE';")"
echo "race_count=$RACE_COUNT"
if [[ "$RACE_COUNT" != "1" ]]; then
  echo "FAIL: concurrent inserts produced $RACE_COUNT rows"
  cat /tmp/race1.out /tmp/race2.out
  exit 1
fi

echo "== confirmation fail then retry =="
"${PSQL[@]}" <<'SQL'
INSERT INTO public.tickets (project_id, client_id, ticket_number, description, wa_inbound_message_id, wa_confirmation_sent_at)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 20, 'needs confirm', 'wamid.CONFIRM', NULL);
SQL
PENDING="$("${PSQL[@]}" -tAc "SELECT ticket_number FROM public.tickets WHERE client_id='11111111-1111-1111-1111-111111111111' AND wa_inbound_message_id='wamid.CONFIRM' AND wa_confirmation_sent_at IS NULL;")"
echo "pending_confirmation_ticket=$PENDING"
"${PSQL[@]}" -c "UPDATE public.tickets SET wa_confirmation_sent_at = now() WHERE client_id='11111111-1111-1111-1111-111111111111' AND wa_inbound_message_id='wamid.CONFIRM';"
AFTER="$("${PSQL[@]}" -tAc "SELECT count(*) FROM public.tickets WHERE wa_inbound_message_id='wamid.CONFIRM' AND wa_confirmation_sent_at IS NOT NULL;")"
echo "confirmed_rows=$AFTER"
TOTAL_CONFIRM="$("${PSQL[@]}" -tAc "SELECT count(*) FROM public.tickets WHERE client_id='11111111-1111-1111-1111-111111111111' AND wa_inbound_message_id='wamid.CONFIRM';")"
echo "confirm_id_rows=$TOTAL_CONFIRM"
if [[ "$TOTAL_CONFIRM" != "1" || "$AFTER" != "1" ]]; then
  echo "FAIL: confirmation retry state"
  exit 1
fi

echo "== rollback =="
"${PSQL[@]}" <<'SQL'
DROP INDEX IF EXISTS public.idx_tickets_client_wa_inbound_message;
ALTER TABLE public.tickets DROP COLUMN IF EXISTS wa_confirmation_sent_at;
ALTER TABLE public.tickets DROP COLUMN IF EXISTS wa_inbound_message_id;
SQL
"${PSQL[@]}" -c "SELECT count(*) AS tickets_after_rollback FROM public.tickets;"
echo "MIGRATION_168_LOCAL_OK"
