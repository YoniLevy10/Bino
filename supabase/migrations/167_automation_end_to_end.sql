-- End-to-end automation: durable jobs, messaging, per-unit billing, payment
-- allocations, standing orders, receipts, accounting sync and ticket workflow.
-- New tables are service-role only.

ALTER TABLE public.automation_policies DROP CONSTRAINT IF EXISTS automation_policies_action_check;
ALTER TABLE public.automation_policies ADD CONSTRAINT automation_policies_action_check CHECK (action IN (
  'ticket_assign', 'ticket_followup', 'collection_cycle', 'collection_reminders',
  'bank_match', 'expense_intake', 'expense_reconcile', 'accounting_sync',
  'ticket_vendor', 'ticket_schedule', 'ticket_quote', 'ticket_verify', 'ticket_prevent',
  'payment_receipts'
));

ALTER TABLE public.automation_exceptions DROP CONSTRAINT IF EXISTS automation_exceptions_kind_check;
ALTER TABLE public.automation_exceptions ADD CONSTRAINT automation_exceptions_kind_check CHECK (kind IN (
  'ticket_assign', 'ticket_stalled', 'collection_cycle', 'collection_reminder',
  'collection_debt', 'bank_unmatched', 'expense_review', 'expense_reconcile',
  'accounting_sync', 'ticket_vendor', 'ticket_quote', 'ticket_schedule', 'ticket_reopened',
  'ticket_prevent', 'bank_stale', 'collection_setup', 'expense_missing', 'expense_link',
  'standing_order'
));

CREATE TABLE IF NOT EXISTS public.automation_settings (
  client_id uuid PRIMARY KEY REFERENCES public.clients (id) ON DELETE CASCADE,
  paused boolean NOT NULL DEFAULT false,
  demo boolean NOT NULL DEFAULT false,
  expense_ai_enabled boolean NOT NULL DEFAULT true,
  expense_ai_quota integer NOT NULL DEFAULT 200 CHECK (expense_ai_quota BETWEEN 0 AND 5000),
  last_exception_push_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Durable jobs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  kind text NOT NULL,
  dedupe_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 5,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_jobs_dedupe ON public.automation_jobs (client_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_automation_jobs_due ON public.automation_jobs (run_at) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_automation_jobs_done ON public.automation_jobs (updated_at) WHERE status IN ('done', 'failed');

CREATE OR REPLACE FUNCTION public.claim_automation_jobs(p_limit integer, p_lease_seconds integer DEFAULT 300)
RETURNS SETOF public.automation_jobs
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.automation_jobs j
  SET status = 'running',
      attempts = j.attempts + 1,
      locked_until = now() + make_interval(secs => p_lease_seconds),
      updated_at = now()
  WHERE j.id IN (
    SELECT id FROM public.automation_jobs
    WHERE (status = 'pending' AND run_at <= now())
       OR (status = 'running' AND locked_until < now())
    ORDER BY run_at
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING j.*;
$$;

-- ---------------------------------------------------------------------------
-- Messaging
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  dedupe_key text NOT NULL,
  phone text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('resident', 'worker', 'vendor')),
  template text NOT NULL,
  body text NOT NULL,
  sms_body text NOT NULL,
  channel text CHECK (channel IN ('whatsapp', 'sms', 'demo')),
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'delivered', 'failed', 'skipped')),
  wa_message_id text,
  entity_type text,
  entity_id uuid,
  reply_kind text,
  reply_payload jsonb,
  reply_expires_at timestamptz,
  replied_at timestamptz,
  reply_choice text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_messages_dedupe ON public.automation_messages (client_id, dedupe_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_messages_wa ON public.automation_messages (wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_automation_messages_phone ON public.automation_messages (client_id, phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_messages_entity ON public.automation_messages (client_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS public.automation_opt_outs (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, phone)
);

-- ---------------------------------------------------------------------------
-- Collections
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.building_unit_rates (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  unit_key text NOT NULL,
  unit_label text NOT NULL,
  amount numeric(12, 2) CHECK (amount IS NULL OR amount > 0),
  payer_resident_id uuid REFERENCES public.residents (id) ON DELETE SET NULL,
  exempt boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, project_id, unit_key)
);

ALTER TABLE public.collection_charges
  ADD COLUMN IF NOT EXISTS paid_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reminder_paused_until date,
  ADD COLUMN IF NOT EXISTS resident_claim text;

-- Carry over partial payments already recorded in the unit ledger.
UPDATE public.collection_charges c SET paid_amount = l.paid
FROM (
  SELECT charge_id, round(sum(CASE WHEN entry_type IN ('payment', 'credit') THEN amount
    WHEN idempotency_key LIKE 'bank_unmatch:%' THEN -amount ELSE 0 END), 2) AS paid
  FROM public.unit_ledger_entries WHERE charge_id IS NOT NULL GROUP BY charge_id
) l
WHERE c.id = l.charge_id AND c.status IN ('sent', 'draft', 'failed') AND l.paid > 0 AND c.paid_amount = 0;

CREATE TABLE IF NOT EXISTS public.bank_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES public.bank_transactions (id) ON DELETE CASCADE,
  charge_id uuid REFERENCES public.collection_charges (id) ON DELETE CASCADE,
  expense_id uuid REFERENCES public.building_expenses (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('charge', 'credit', 'expense')),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  ledger_key text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_bank_allocations_tx ON public.bank_payment_allocations (transaction_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bank_allocations_charge ON public.bank_payment_allocations (charge_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bank_allocations_expense ON public.bank_payment_allocations (expense_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.bank_ignore_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  rule_key text NOT NULL CHECK (length(rule_key) >= 3),
  label text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('fee', 'internal', 'other')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, project_id, rule_key)
);

CREATE TABLE IF NOT EXISTS public.collection_standing_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  resident_id uuid NOT NULL REFERENCES public.residents (id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.finance_provider_connections (id) ON DELETE CASCADE,
  external_customer_id text NOT NULL,
  card_last4 text,
  max_amount numeric(12, 2) NOT NULL CHECK (max_amount > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  consent_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_standing_orders_live
  ON public.collection_standing_orders (client_id, project_id, resident_id) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  charge_id uuid NOT NULL REFERENCES public.collection_charges (id) ON DELETE CASCADE,
  source_key text NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('transfer', 'card', 'manual')),
  provider text NOT NULL DEFAULT 'bino' CHECK (provider IN ('bino', 'sumit')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'issued', 'cancelled')),
  document_id text,
  document_url text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, source_key)
);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_charge ON public.payment_receipts (charge_id);

-- ---------------------------------------------------------------------------
-- Expenses and accounting
-- ---------------------------------------------------------------------------
ALTER TABLE public.expense_inbox_items ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE public.expense_inbox_items
  ADD COLUMN IF NOT EXISTS ticket_id uuid REFERENCES public.tickets (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS worker_id uuid REFERENCES public.workers (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_url text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_inbox_items_unassigned_hash
  ON public.expense_inbox_items (client_id, content_hash) WHERE project_id IS NULL;

CREATE TABLE IF NOT EXISTS public.expense_ai_usage (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  period text NOT NULL,
  used integer NOT NULL DEFAULT 0,
  PRIMARY KEY (client_id, period)
);

CREATE OR REPLACE FUNCTION public.consume_expense_ai_quota(p_client_id uuid, p_period text, p_quota integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE v integer;
BEGIN
  IF p_quota <= 0 THEN RETURN false; END IF;
  INSERT INTO public.expense_ai_usage AS u (client_id, period, used) VALUES (p_client_id, p_period, 1)
  ON CONFLICT (client_id, period) DO UPDATE SET used = u.used + 1 WHERE u.used < p_quota
  RETURNING used INTO v;
  RETURN v IS NOT NULL;
END $$;

ALTER TABLE public.expense_mailboxes
  ADD COLUMN IF NOT EXISTS sync_cursor jsonb;

ALTER TABLE public.finance_provider_connections
  ADD COLUMN IF NOT EXISTS documents_final boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS standing_orders_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.finance_sync_outbox DROP CONSTRAINT IF EXISTS finance_sync_outbox_operation_check;
ALTER TABLE public.finance_sync_outbox ADD CONSTRAINT finance_sync_outbox_operation_check
  CHECK (operation IN ('expense', 'card_link', 'receipt', 'cancel', 'card_charge'));

-- ---------------------------------------------------------------------------
-- Tickets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.worker_dispatch_profiles (
  worker_id uuid PRIMARY KEY REFERENCES public.workers (id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  trades text[] NOT NULL DEFAULT '{}',
  project_ids uuid[] NOT NULL DEFAULT '{}',
  work_days smallint[] NOT NULL DEFAULT '{0,1,2,3,4}',
  start_hour smallint NOT NULL DEFAULT 8 CHECK (start_hour BETWEEN 0 AND 23),
  end_hour smallint NOT NULL DEFAULT 17 CHECK (end_hour BETWEEN 1 AND 24),
  max_open integer NOT NULL DEFAULT 10 CHECK (max_open BETWEEN 1 AND 100),
  available boolean NOT NULL DEFAULT true,
  on_call boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_worker_dispatch_profiles_client ON public.worker_dispatch_profiles (client_id);

CREATE TABLE IF NOT EXISTS public.ticket_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES public.tickets (id) ON DELETE CASCADE,
  worker_id uuid REFERENCES public.workers (id) ON DELETE CASCADE,
  professional_id uuid REFERENCES public.professionals (id) ON DELETE CASCADE,
  attempt smallint NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'offered'
    CHECK (status IN ('offered', 'accepted', 'declined', 'expired', 'completed', 'cancelled')),
  reason text,
  token_hash text,
  token_expires_at timestamptz,
  respond_by timestamptz,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((worker_id IS NULL) <> (professional_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_ticket_dispatches_ticket ON public.ticket_dispatches (ticket_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ticket_dispatches_open ON public.ticket_dispatches (client_id, respond_by) WHERE status = 'offered';
CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_dispatches_token ON public.ticket_dispatches (token_hash) WHERE token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ticket_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES public.tickets (id) ON DELETE CASCADE,
  slots timestamptz[] NOT NULL,
  chosen_at timestamptz,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'cancelled')),
  calendar_event_id uuid REFERENCES public.calendar_events (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_visits_ticket ON public.ticket_visits (ticket_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ticket_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES public.tickets (id) ON DELETE CASCADE,
  worker_id uuid REFERENCES public.workers (id) ON DELETE SET NULL,
  professional_id uuid REFERENCES public.professionals (id) ON DELETE SET NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  description text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_quotes_ticket ON public.ticket_quotes (ticket_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Atomic bank allocations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_bank_allocation(
  p_client_id uuid,
  p_project_id uuid,
  p_transaction_id uuid,
  p_allocations jsonb,
  p_credit numeric,
  p_confidence text,
  p_actor uuid
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  tx public.bank_transactions%ROWTYPE;
  ch public.collection_charges%ROWTYPE;
  item jsonb;
  amt numeric;
  total numeric := 0;
  paid numeric;
  unit uuid;
  alloc_id uuid;
  lkey text;
  first_charge uuid;
  anchor public.collection_charges%ROWTYPE;
BEGIN
  SELECT * INTO tx FROM public.bank_transactions
  WHERE id = p_transaction_id AND client_id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction_not_found'; END IF;
  IF tx.project_id IS NOT NULL AND tx.project_id <> p_project_id THEN RAISE EXCEPTION 'wrong_project'; END IF;
  IF tx.direction = 'debit' OR tx.amount <= 0 THEN RAISE EXCEPTION 'not_credit'; END IF;
  IF tx.match_status NOT IN ('unmatched', 'suggested', 'unmatched_after_revoke') THEN RAISE EXCEPTION 'already_matched'; END IF;
  IF jsonb_array_length(p_allocations) = 0 THEN RAISE EXCEPTION 'no_allocations'; END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(p_allocations) ORDER BY value->>'charge_id' LOOP
    amt := round((item->>'amount')::numeric, 2);
    IF amt <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
    SELECT * INTO ch FROM public.collection_charges
    WHERE id = (item->>'charge_id')::uuid AND client_id = p_client_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'charge_not_found'; END IF;
    IF ch.project_id IS NOT NULL AND ch.project_id <> p_project_id THEN RAISE EXCEPTION 'wrong_project'; END IF;
    IF ch.status NOT IN ('sent', 'draft', 'failed') THEN RAISE EXCEPTION 'charge_closed'; END IF;
    unit := COALESCE(ch.unit_id, (SELECT r.unit_id FROM public.residents r WHERE r.id = ch.resident_id));
    IF unit IS NULL AND ch.resident_id IS NULL THEN RAISE EXCEPTION 'no_anchor'; END IF;

    INSERT INTO public.unit_ledger_entries (client_id, project_id, unit_id, resident_id, entry_type, amount,
      signed_amount, currency, charge_id, period_label, description, idempotency_key, created_by, created_at)
    VALUES (p_client_id, p_project_id, unit, ch.resident_id, 'charge', ch.amount, ch.amount, 'ILS', ch.id,
      ch.period_label, ch.title, 'charge:' || ch.id, p_actor, COALESCE(ch.created_at, now()))
    ON CONFLICT (client_id, idempotency_key) DO NOTHING;

    SELECT COALESCE(sum(CASE WHEN l.entry_type IN ('payment', 'credit') THEN l.amount
      WHEN l.idempotency_key LIKE 'bank_unmatch:%' THEN -l.amount ELSE 0 END), 0) INTO paid
    FROM public.unit_ledger_entries l WHERE l.client_id = p_client_id AND l.charge_id = ch.id;
    IF amt > round(ch.amount - paid, 2) THEN RAISE EXCEPTION 'over_allocation'; END IF;

    alloc_id := gen_random_uuid();
    lkey := 'bank_alloc:' || alloc_id;
    INSERT INTO public.unit_ledger_entries (client_id, project_id, unit_id, resident_id, entry_type, amount,
      signed_amount, currency, charge_id, period_label, description, payment_method, idempotency_key, created_by)
    VALUES (p_client_id, p_project_id, unit, ch.resident_id, 'payment', amt, -amt, 'ILS', ch.id,
      ch.period_label, 'תשלום — התאמת בנק', 'transfer', lkey, p_actor);
    INSERT INTO public.bank_payment_allocations (id, client_id, project_id, transaction_id, charge_id, kind, amount, ledger_key, created_by)
    VALUES (alloc_id, p_client_id, p_project_id, p_transaction_id, ch.id, 'charge', amt, lkey, p_actor);

    paid := round(paid + amt, 2);
    IF paid >= ch.amount THEN
      UPDATE public.collection_charges SET status = 'paid', paid_at = now(), payment_confirmed_at = now(),
        payment_confirm_source = 'bank_match', funds_received_at = now(), paid_amount = paid,
        bank_transaction_id = CASE WHEN first_charge IS NULL THEN p_transaction_id ELSE NULL END,
        reminder_paused_until = NULL, resident_claim = NULL, updated_at = now()
      WHERE id = ch.id;
      IF first_charge IS NULL THEN first_charge := ch.id; END IF;
    ELSE
      UPDATE public.collection_charges SET paid_amount = paid, resident_claim = NULL, updated_at = now() WHERE id = ch.id;
    END IF;
    anchor := ch;
    total := total + amt;
  END LOOP;

  IF COALESCE(p_credit, 0) > 0 THEN
    amt := round(p_credit, 2);
    unit := COALESCE(anchor.unit_id, (SELECT r.unit_id FROM public.residents r WHERE r.id = anchor.resident_id));
    alloc_id := gen_random_uuid();
    lkey := 'bank_alloc:' || alloc_id;
    INSERT INTO public.unit_ledger_entries (client_id, project_id, unit_id, resident_id, entry_type, amount,
      signed_amount, currency, description, payment_method, idempotency_key, created_by)
    VALUES (p_client_id, p_project_id, unit, anchor.resident_id, 'credit', amt, -amt, 'ILS',
      'זיכוי — עודף מהעברה בנקאית', 'transfer', lkey, p_actor);
    INSERT INTO public.bank_payment_allocations (id, client_id, project_id, transaction_id, kind, amount, ledger_key, created_by)
    VALUES (alloc_id, p_client_id, p_project_id, p_transaction_id, 'credit', amt, lkey, p_actor);
    total := total + amt;
  END IF;

  IF abs(total - tx.amount) >= 0.01 THEN RAISE EXCEPTION 'allocation_mismatch'; END IF;

  UPDATE public.bank_transactions SET project_id = p_project_id, match_status = 'matched_charge',
    matched_charge_id = first_charge, suggested_charge_id = NULL, match_confidence = p_confidence,
    matched_at = now(), matched_by = p_actor
  WHERE id = p_transaction_id;
  RETURN jsonb_build_object('ok', true, 'charge_id', COALESCE(first_charge, anchor.id));
END $$;

CREATE OR REPLACE FUNCTION public.revoke_bank_allocation(p_client_id uuid, p_transaction_id uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  a public.bank_payment_allocations%ROWTYPE;
  l public.unit_ledger_entries%ROWTYPE;
  n integer := 0;
  first_charge uuid;
  paid numeric;
BEGIN
  PERFORM 1 FROM public.bank_transactions WHERE id = p_transaction_id AND client_id = p_client_id FOR UPDATE;
  FOR a IN SELECT * FROM public.bank_payment_allocations
    WHERE client_id = p_client_id AND transaction_id = p_transaction_id AND revoked_at IS NULL
    ORDER BY charge_id NULLS LAST LOOP
    n := n + 1;
    IF a.ledger_key IS NOT NULL THEN
      SELECT * INTO l FROM public.unit_ledger_entries WHERE client_id = p_client_id AND idempotency_key = a.ledger_key;
      IF FOUND THEN
        UPDATE public.unit_ledger_entries SET charge_id = NULL WHERE id = l.id;
        INSERT INTO public.unit_ledger_entries (client_id, project_id, unit_id, resident_id, entry_type, amount,
          signed_amount, currency, period_label, description, payment_method, idempotency_key, created_by)
        VALUES (p_client_id, l.project_id, l.unit_id, l.resident_id, 'charge', l.amount, l.amount, 'ILS',
          l.period_label, 'ביטול התאמת בנק — החזרת חוב', 'transfer', 'bank_revoke:' || a.id, p_actor);
      END IF;
    END IF;
    IF a.charge_id IS NOT NULL THEN
      first_charge := COALESCE(first_charge, a.charge_id);
      SELECT COALESCE(sum(CASE WHEN e.entry_type IN ('payment', 'credit') THEN e.amount
        WHEN e.idempotency_key LIKE 'bank_unmatch:%' THEN -e.amount ELSE 0 END), 0) INTO paid
      FROM public.unit_ledger_entries e WHERE e.client_id = p_client_id AND e.charge_id = a.charge_id;
      UPDATE public.collection_charges SET status = CASE WHEN status = 'paid' THEN 'sent' ELSE status END,
        paid_at = NULL, payment_confirmed_at = NULL, payment_confirm_source = NULL, funds_received_at = NULL,
        bank_transaction_id = NULL, paid_amount = paid, updated_at = now()
      WHERE id = a.charge_id AND client_id = p_client_id;
    END IF;
    IF a.expense_id IS NOT NULL THEN
      UPDATE public.building_expenses SET payment_status = 'unpaid'
      WHERE id = a.expense_id AND client_id = p_client_id AND voided_at IS NULL;
    END IF;
    UPDATE public.bank_payment_allocations SET revoked_at = now() WHERE id = a.id;
  END LOOP;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false); END IF;
  UPDATE public.bank_transactions SET match_status = 'unmatched_after_revoke', matched_charge_id = NULL,
    matched_expense_id = NULL, suggested_charge_id = NULL, match_confidence = NULL, matched_at = NULL, matched_by = NULL
  WHERE id = p_transaction_id;
  RETURN jsonb_build_object('ok', true, 'charge_id', first_charge);
END $$;

CREATE OR REPLACE FUNCTION public.apply_expense_allocation(
  p_client_id uuid, p_project_id uuid, p_transaction_id uuid, p_expense_ids uuid[], p_actor uuid
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  tx public.bank_transactions%ROWTYPE;
  total numeric;
  cnt integer;
BEGIN
  SELECT * INTO tx FROM public.bank_transactions
  WHERE id = p_transaction_id AND client_id = p_client_id AND project_id = p_project_id FOR UPDATE;
  IF NOT FOUND OR tx.direction <> 'debit' OR tx.match_status NOT IN ('unmatched', 'suggested', 'unmatched_after_revoke') THEN
    RAISE EXCEPTION 'already_matched';
  END IF;
  PERFORM 1 FROM public.building_expenses WHERE id = ANY (p_expense_ids) ORDER BY id FOR UPDATE;
  SELECT COALESCE(sum(amount), 0), count(*) INTO total, cnt FROM public.building_expenses
  WHERE id = ANY (p_expense_ids) AND client_id = p_client_id AND project_id = p_project_id
    AND payment_status = 'unpaid' AND voided_at IS NULL;
  IF cnt = 0 OR cnt <> cardinality(p_expense_ids) OR abs(total - abs(tx.amount)) >= 0.01 THEN
    RAISE EXCEPTION 'allocation_mismatch';
  END IF;
  INSERT INTO public.bank_payment_allocations (client_id, project_id, transaction_id, expense_id, kind, amount, created_by)
  SELECT p_client_id, p_project_id, p_transaction_id, id, 'expense', amount, p_actor
  FROM public.building_expenses WHERE id = ANY (p_expense_ids);
  UPDATE public.building_expenses SET payment_status = 'paid' WHERE id = ANY (p_expense_ids);
  UPDATE public.bank_transactions SET match_status = 'matched_expense', matched_expense_id = p_expense_ids[1],
    matched_at = now(), matched_by = p_actor WHERE id = p_transaction_id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------------
-- Event triggers: enqueue work only for tenants that enabled the action.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_automation_event(p_client_id uuid, p_action text, p_kind text, p_key text, p_payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_client_id IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.automation_policies
    WHERE client_id = p_client_id AND action = p_action AND mode <> 'off') THEN RETURN; END IF;
  INSERT INTO public.automation_jobs (client_id, kind, dedupe_key, payload)
  VALUES (p_client_id, p_kind, p_key, p_payload)
  ON CONFLICT (client_id, dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- Automation bookkeeping must never block the source write.
  RETURN;
END $$;

CREATE OR REPLACE FUNCTION public.automation_ticket_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'NEW' AND NEW.assigned_worker_id IS NULL THEN
      PERFORM public.enqueue_automation_event(NEW.client_id, 'ticket_assign', 'ticket_opened',
        'ticket_opened:' || NEW.id, jsonb_build_object('ticket_id', NEW.id));
    END IF;
  ELSIF NEW.status = 'CLOSED' AND OLD.status IS DISTINCT FROM 'CLOSED' AND NEW.merged_into_ticket_id IS NULL THEN
    PERFORM public.enqueue_automation_event(NEW.client_id, 'ticket_verify', 'ticket_closed',
      'ticket_closed:' || NEW.id || ':' || floor(extract(epoch FROM now())), jsonb_build_object('ticket_id', NEW.id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_automation_ticket_events ON public.tickets;
CREATE TRIGGER trg_automation_ticket_events AFTER INSERT OR UPDATE OF status ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.automation_ticket_events();

CREATE OR REPLACE FUNCTION public.automation_charge_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid') OR NEW.paid_amount > OLD.paid_amount THEN
    PERFORM public.enqueue_automation_event(NEW.client_id, 'payment_receipts', 'charge_paid',
      'charge_paid:' || NEW.id || ':' || floor(extract(epoch FROM now())), jsonb_build_object('charge_id', NEW.id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_automation_charge_events ON public.collection_charges;
CREATE TRIGGER trg_automation_charge_events AFTER UPDATE OF status, paid_amount ON public.collection_charges
FOR EACH ROW EXECUTE FUNCTION public.automation_charge_events();

CREATE OR REPLACE FUNCTION public.automation_expense_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.enqueue_automation_event(NEW.client_id, 'accounting_sync', 'expense_sync',
      'expense_sync:' || NEW.id, jsonb_build_object('expense_id', NEW.id));
  ELSIF NEW.voided_at IS NOT NULL AND OLD.voided_at IS NULL THEN
    PERFORM public.enqueue_automation_event(NEW.client_id, 'accounting_sync', 'expense_void',
      'expense_void:' || NEW.id, jsonb_build_object('expense_id', NEW.id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_automation_expense_events ON public.building_expenses;
CREATE TRIGGER trg_automation_expense_events AFTER INSERT OR UPDATE OF voided_at ON public.building_expenses
FOR EACH ROW EXECUTE FUNCTION public.automation_expense_events();

-- ---------------------------------------------------------------------------
-- Lock down: service role only
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'automation_settings', 'automation_jobs', 'automation_messages', 'automation_opt_outs',
    'building_unit_rates', 'bank_payment_allocations', 'bank_ignore_rules',
    'collection_standing_orders', 'payment_receipts', 'expense_ai_usage',
    'worker_dispatch_profiles', 'ticket_dispatches', 'ticket_visits', 'ticket_quotes'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY[
    'claim_automation_jobs(integer, integer)',
    'consume_expense_ai_quota(uuid, text, integer)',
    'apply_bank_allocation(uuid, uuid, uuid, jsonb, numeric, text, uuid)',
    'revoke_bank_allocation(uuid, uuid, uuid)',
    'apply_expense_allocation(uuid, uuid, uuid, uuid[], uuid)',
    'enqueue_automation_event(uuid, text, text, text, jsonb)',
    'automation_ticket_events()', 'automation_charge_events()', 'automation_expense_events()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', t);
  END LOOP;
END $$;
