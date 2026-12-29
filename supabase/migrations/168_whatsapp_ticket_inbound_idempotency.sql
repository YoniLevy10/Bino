-- Durable WhatsApp ticket idempotency: one ticket per tenant + inbound event id.

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS wa_inbound_message_id text,
  ADD COLUMN IF NOT EXISTS wa_confirmation_sent_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_client_wa_inbound_message
  ON public.tickets (client_id, wa_inbound_message_id)
  WHERE wa_inbound_message_id IS NOT NULL AND client_id IS NOT NULL;

COMMENT ON COLUMN public.tickets.wa_inbound_message_id IS
  'Stable Meta/webhook inbound id used to prevent duplicate WhatsApp ticket inserts.';
COMMENT ON COLUMN public.tickets.wa_confirmation_sent_at IS
  'Set after the resident ticket-opened WhatsApp confirmation is sent.';
