-- Serialize inbound WhatsApp turns per tenant+phone so two near-simultaneous
-- resident messages cannot produce two AI clarify replies.

CREATE TABLE IF NOT EXISTS public.whatsapp_inbound_locks (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  phone text NOT NULL,
  locked_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, phone)
);

COMMENT ON TABLE public.whatsapp_inbound_locks IS
  'Short-lived inbound processing lock per WhatsApp sender. Service role only.';

ALTER TABLE public.whatsapp_inbound_locks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.whatsapp_inbound_locks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.whatsapp_inbound_locks TO service_role;
