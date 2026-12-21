-- Expire stale WA sessions must also drop stashed media IDs.
-- Leaving pending_whatsapp_media_* set after is_active=false caused recurring
-- ticket-health alerts (stuck_whatsapp_media_sessions) on quiet tenants where
-- webhook-only expireInactiveSessions never ran.
CREATE OR REPLACE FUNCTION public.cleanup_stale_sessions()
RETURNS integer
LANGUAGE plpgsql
AS $function$
declare
  updated_count integer;
begin
  update public.sessions
  set
    is_active = false,
    active_ticket_id = null,
    pending_whatsapp_media_id = null,
    pending_whatsapp_media_type = null,
    updated_at = now()
  where is_active = true
    and (
      last_activity_at < now() - interval '30 minutes'
      or last_activity_at is null
    );

  get diagnostics updated_count = row_count;

  -- Also clear pending media on already-inactive abandoned rows (health probe
  -- counts by pending_* regardless of is_active).
  update public.sessions
  set
    pending_whatsapp_media_id = null,
    pending_whatsapp_media_type = null,
    updated_at = now()
  where pending_whatsapp_media_id is not null
    and last_activity_at < now() - interval '2 hours';

  return updated_count;
end;
$function$;
