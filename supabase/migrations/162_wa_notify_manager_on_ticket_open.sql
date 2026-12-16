-- Opt-in WhatsApp alert to manager when a new ticket opens.
-- Default OFF: managers get SMS via sms_on_ticket_open (Bamakor / Sarah = SMS only).
-- No authenticated column GRANT — settings read/write via service-role APIs only.

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS wa_notify_manager_on_ticket_open BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.clients.wa_notify_manager_on_ticket_open IS
  'When true, also send WhatsApp to manager_phone on new ticket (in addition to SMS when sms_on_ticket_open). Default false — SMS-only for staff.';

-- Bamakor (Sarah): explicit SMS-only for manager new-ticket alerts.
UPDATE public.clients
SET wa_notify_manager_on_ticket_open = false
WHERE id = '7573f5ad-70e5-4357-8fef-1d96ec38d169'
  AND wa_notify_manager_on_ticket_open IS DISTINCT FROM false;
