-- Automation foundation: per-tenant policies, manager exception queue, activity log,
-- known payers, building bank links, expense inboxes, collection plans, finance outbox.
-- All tables are service-role only; access goes through /api/automation/*.

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_policies (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN (
    'ticket_assign', 'ticket_followup', 'collection_cycle', 'collection_reminders',
    'bank_match', 'expense_intake', 'expense_reconcile', 'accounting_sync'
  )),
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'approve', 'auto')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, action)
);

CREATE INDEX IF NOT EXISTS idx_automation_policies_active
  ON public.automation_policies (client_id) WHERE mode <> 'off';

-- ---------------------------------------------------------------------------
-- Manager exception queue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN (
    'ticket_assign', 'ticket_stalled', 'collection_cycle', 'collection_reminder',
    'collection_debt', 'bank_unmatched', 'expense_review', 'expense_reconcile',
    'accounting_sync'
  )),
  dedupe_key text NOT NULL,
  title text NOT NULL,
  detail text,
  entity_type text,
  entity_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'processing', 'approved', 'dismissed', 'resolved')),
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_exceptions_dedupe
  ON public.automation_exceptions (client_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_automation_exceptions_open
  ON public.automation_exceptions (client_id, created_at DESC) WHERE status = 'open';

-- ---------------------------------------------------------------------------
-- Activity log (what ran without a manager)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  action text NOT NULL,
  dedupe_key text NOT NULL,
  summary text NOT NULL,
  entity_type text,
  entity_id uuid,
  actor text NOT NULL DEFAULT 'system' CHECK (actor IN ('system', 'manager')),
  minutes_saved integer NOT NULL DEFAULT 0 CHECK (minutes_saved >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_activity_dedupe
  ON public.automation_activity (client_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_automation_activity_client_created
  ON public.automation_activity (client_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Known payers: a bank sender name remembered for a resident/unit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.building_known_payers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  resident_id uuid NOT NULL REFERENCES public.residents (id) ON DELETE CASCADE,
  payer_name text NOT NULL,
  payer_key text NOT NULL CHECK (length(payer_key) >= 3),
  source_transaction_id uuid REFERENCES public.bank_transactions (id) ON DELETE SET NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_building_known_payers_unique
  ON public.building_known_payers (client_id, project_id, payer_key, resident_id);
CREATE INDEX IF NOT EXISTS idx_building_known_payers_resident
  ON public.building_known_payers (resident_id);

-- ---------------------------------------------------------------------------
-- Open banking account linked to a building
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.building_bank_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL REFERENCES public.bank_accounts (id) ON DELETE CASCADE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_building_bank_links_account
  ON public.building_bank_links (bank_account_id);
CREATE INDEX IF NOT EXISTS idx_building_bank_links_client
  ON public.building_bank_links (client_id, project_id);

-- ---------------------------------------------------------------------------
-- Expense inbox per building
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.building_expense_inboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  local_part text NOT NULL CHECK (local_part ~ '^[a-z0-9]{12,40}$'),
  allowed_senders text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_building_expense_inboxes_local
  ON public.building_expense_inboxes (local_part);
CREATE UNIQUE INDEX IF NOT EXISTS idx_building_expense_inboxes_project
  ON public.building_expense_inboxes (client_id, project_id);

CREATE TABLE IF NOT EXISTS public.expense_inbox_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'upload')),
  content_hash text NOT NULL,
  sender text,
  subject text,
  file_name text,
  receipt_url text,
  vendor_name text,
  invoice_number text,
  amount numeric(12, 2) CHECK (amount IS NULL OR amount > 0),
  expense_date date,
  category_key text,
  confidence numeric(3, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'recorded', 'rejected')),
  expense_id uuid REFERENCES public.building_expenses (id) ON DELETE SET NULL,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_inbox_items_hash
  ON public.expense_inbox_items (client_id, project_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_expense_inbox_items_pending
  ON public.expense_inbox_items (client_id, created_at DESC) WHERE status = 'pending_review';

-- Vendor memory: what category a vendor was last booked under in a building.
CREATE TABLE IF NOT EXISTS public.building_vendor_memory (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  vendor_key text NOT NULL,
  vendor_name text NOT NULL,
  category_key text,
  last_amount numeric(12, 2),
  times_seen integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, project_id, vendor_key)
);

-- ---------------------------------------------------------------------------
-- Monthly collection plan per building
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.building_collection_plans (
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  default_amount numeric(12, 2) NOT NULL CHECK (default_amount > 0),
  billing_day smallint NOT NULL DEFAULT 1 CHECK (billing_day BETWEEN 1 AND 28),
  due_days smallint NOT NULL DEFAULT 10 CHECK (due_days BETWEEN 1 AND 28),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, project_id)
);

ALTER TABLE public.collection_charges
  ADD COLUMN IF NOT EXISTS reminder_count smallint NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Finance provider connections + idempotent outbox
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_provider_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('sumit', 'icount')),
  external_company_id text NOT NULL,
  credentials_enc text NOT NULL,
  is_test boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_provider_connections_scope
  ON public.finance_provider_connections (
    client_id, provider, COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

CREATE TABLE IF NOT EXISTS public.finance_sync_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.finance_provider_connections (id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (operation IN ('expense', 'card_link')),
  entity_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_flight', 'done', 'failed', 'uncertain')),
  external_id text,
  result jsonb,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_sync_outbox_once
  ON public.finance_sync_outbox (connection_id, operation, entity_id);
CREATE INDEX IF NOT EXISTS idx_finance_sync_outbox_pending
  ON public.finance_sync_outbox (client_id, created_at) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- Mailboxes connected through Composio for expense intake
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expense_mailboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('gmail', 'outlook')),
  connected_account_id text NOT NULL,
  email_address text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'error')),
  last_synced_at timestamptz,
  last_error text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_mailboxes_account
  ON public.expense_mailboxes (connected_account_id);
CREATE INDEX IF NOT EXISTS idx_expense_mailboxes_client
  ON public.expense_mailboxes (client_id, status);

CREATE TABLE IF NOT EXISTS public.expense_mailbox_messages (
  mailbox_id uuid NOT NULL REFERENCES public.expense_mailboxes (id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  message_id text NOT NULL,
  outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mailbox_id, message_id)
);

ALTER TABLE public.building_expense_inboxes
  ADD COLUMN IF NOT EXISTS match_keywords text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.finance_provider_connections
  ADD COLUMN IF NOT EXISTS card_payments_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.collection_charges
  DROP CONSTRAINT IF EXISTS collection_charges_payment_confirm_source_check;
ALTER TABLE public.collection_charges
  ADD CONSTRAINT collection_charges_payment_confirm_source_check
  CHECK (
    payment_confirm_source IS NULL
    OR payment_confirm_source IN ('bank_match', 'grow', 'icount', 'manual', 'pis', 'sumit')
  );

-- ---------------------------------------------------------------------------
-- Lock down: service role only
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'automation_policies', 'automation_exceptions', 'automation_activity',
    'building_known_payers', 'building_bank_links', 'building_expense_inboxes',
    'expense_inbox_items', 'building_vendor_memory', 'building_collection_plans',
    'finance_provider_connections', 'finance_sync_outbox',
    'expense_mailboxes', 'expense_mailbox_messages'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
