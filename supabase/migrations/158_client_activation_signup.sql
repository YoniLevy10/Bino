-- Client self-serve signup: activation lifecycle + document metadata (service-role docs table).
-- Existing tenants remain active; is_active stays true for pending (gate is activation_status).

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS activation_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS activation_notes text,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS signup_intent text;

ALTER TABLE public.clients
  DROP CONSTRAINT IF EXISTS clients_activation_status_check;

ALTER TABLE public.clients
  ADD CONSTRAINT clients_activation_status_check
  CHECK (activation_status IN ('pending', 'needs_info', 'active', 'rejected'));

COMMENT ON COLUMN public.clients.activation_status IS
  'Signup / ops gate: pending|needs_info block manager app except onboarding paths; active = normal.';
COMMENT ON COLUMN public.clients.activation_notes IS 'Internal ops notes on activation review.';
COMMENT ON COLUMN public.clients.activated_at IS 'When client was marked active (ops or automated).';
COMMENT ON COLUMN public.clients.signup_intent IS 'Optional funnel tag from self-serve signup.';

CREATE TABLE IF NOT EXISTS public.client_signup_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  doc_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS client_signup_documents_client_id_idx
  ON public.client_signup_documents (client_id);

ALTER TABLE public.client_signup_documents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.client_signup_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.client_signup_documents TO service_role;

COMMENT ON TABLE public.client_signup_documents IS
  'Signup uploads (IDs, contracts). API uses service role; no direct browser access.';