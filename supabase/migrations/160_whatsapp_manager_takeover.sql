-- Manager WhatsApp takeover: silence bot while manager chats with resident.
-- Entered only when manager sends; expires after idle (app refreshes until).

ALTER TABLE public.whatsapp_conversations
  ADD COLUMN IF NOT EXISTS manager_takeover_until timestamptz NULL;

ALTER TABLE public.whatsapp_conversations
  ADD COLUMN IF NOT EXISTS last_manager_handoff_at timestamptz NULL;

COMMENT ON COLUMN public.whatsapp_conversations.manager_takeover_until IS
  'When set and > now(), inbound must not run AI / auto open-close tickets — manager owns the thread.';

COMMENT ON COLUMN public.whatsapp_conversations.last_manager_handoff_at IS
  'Last time we pinged the manager that a resident is waiting (throttle handoff alerts).';

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_takeover_until
  ON public.whatsapp_conversations (client_id, manager_takeover_until)
  WHERE manager_takeover_until IS NOT NULL;

ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS outbound_source text NULL;

COMMENT ON COLUMN public.whatsapp_messages.outbound_source IS
  'Out only: manager_inbox | manager_ticket | ai_chat | automation. Null for inbound / legacy.';

ALTER TABLE public.whatsapp_messages
  DROP CONSTRAINT IF EXISTS whatsapp_messages_outbound_source_check;

ALTER TABLE public.whatsapp_messages
  ADD CONSTRAINT whatsapp_messages_outbound_source_check
  CHECK (
    outbound_source IS NULL
    OR outbound_source IN ('manager_inbox', 'manager_ticket', 'ai_chat', 'automation')
  );

-- Bamakor: notify residents when ticket status changes (existing feature flag).
UPDATE public.clients
SET wa_notify_resident_on_status_change = true
WHERE id = '7573f5ad-70e5-4357-8fef-1d96ec38d169'
  AND wa_notify_resident_on_status_change IS DISTINCT FROM true;

-- Bounded backfill: open WhatsApp tickets → resident_id by phone + project (no full-table).
UPDATE public.tickets t
SET resident_id = r.id
FROM public.residents r
WHERE t.resident_id IS NULL
  AND t.source = 'whatsapp'
  AND t.status IS DISTINCT FROM 'CLOSED'
  AND t.deleted_at IS NULL
  AND r.client_id = t.client_id
  AND r.project_id = t.project_id
  AND r.normalized_phone IS NOT NULL
  AND r.normalized_phone = t.reporter_phone
  AND COALESCE(r.full_name, '') IS DISTINCT FROM 'דייר WhatsApp';
