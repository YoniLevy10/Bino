/**
 * Manager owns a WhatsApp thread: bot must not reply / open / close tickets.
 * Entered only when the manager sends; refreshed on any message while active;
 * expires after MANAGER_TAKEOVER_IDLE_MS of silence.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { whatsAppConversationPhoneKey } from '@/lib/whatsapp/whatsapp-message-store'

/** Default idle window before bot resumes (plan: 30 minutes). */
export const MANAGER_TAKEOVER_IDLE_MS = 30 * 60 * 1000

export type WhatsAppOutboundSource =
  | 'manager_inbox'
  | 'manager_ticket'
  | 'ai_chat'
  | 'automation'

export function managerTakeoverUntilIso(fromMs = Date.now()): string {
  return new Date(fromMs + MANAGER_TAKEOVER_IDLE_MS).toISOString()
}

export function isManagerTakeoverActiveUntil(
  until: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!until) return false
  const t = Date.parse(until)
  return Number.isFinite(t) && t > nowMs
}

/** Enter or refresh takeover after a manager outbound send. Returns conversation id when known. */
export async function enterManagerTakeover(
  admin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<string | null> {
  const storagePhone = whatsAppConversationPhoneKey(phone)
  const until = managerTakeoverUntilIso()
  const now = new Date().toISOString()
  // Do not bump last_message_at here — that belongs to persistWhatsAppMessage after a
  // real inbox row exists (handoff used to preview-bump before the bot reply was stored).
  const { data } = await admin
    .from('whatsapp_conversations')
    .upsert(
      {
        client_id: clientId,
        phone: storagePhone,
        manager_takeover_until: until,
        updated_at: now,
      },
      { onConflict: 'client_id,phone' }
    )
    .select('id')
    .single()
  return typeof data?.id === 'string' ? data.id : null
}

/** Refresh idle window while takeover is already active (resident or manager message). */
export async function refreshManagerTakeoverIfActive(
  admin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<boolean> {
  const storagePhone = whatsAppConversationPhoneKey(phone)
  const { data } = await admin
    .from('whatsapp_conversations')
    .select('id, manager_takeover_until')
    .eq('client_id', clientId)
    .eq('phone', storagePhone)
    .maybeSingle()

  const until = (data as { manager_takeover_until?: string | null } | null)?.manager_takeover_until
  if (!isManagerTakeoverActiveUntil(until)) return false

  const next = managerTakeoverUntilIso()
  await admin
    .from('whatsapp_conversations')
    .update({ manager_takeover_until: next, updated_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('phone', storagePhone)
  return true
}

export async function isManagerTakeoverActive(
  admin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<boolean> {
  const storagePhone = whatsAppConversationPhoneKey(phone)
  const { data } = await admin
    .from('whatsapp_conversations')
    .select('manager_takeover_until')
    .eq('client_id', clientId)
    .eq('phone', storagePhone)
    .maybeSingle()

  return isManagerTakeoverActiveUntil(
    (data as { manager_takeover_until?: string | null } | null)?.manager_takeover_until
  )
}

/** Manager explicitly returns the thread to the bot. */
export async function clearManagerTakeover(
  admin: SupabaseClient,
  clientId: string,
  conversationId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('whatsapp_conversations')
    .update({ manager_takeover_until: null, updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .eq('client_id', clientId)
    .select('id')
    .maybeSingle()

  return !error && Boolean(data?.id)
}
