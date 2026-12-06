/**
 * Opt-in gate for the per-client WhatsApp chatbot.
 *
 * Required for any AI chat turn:
 *   1. WHATSAPP_AI_CHAT_ENABLED=true
 *   2. client_whatsapp_ai_chat.enabled for that client
 *
 * Optional pilot lock (safe try-before-rollout):
 *   3. If WHATSAPP_AI_CHAT_PILOT_PHONES is set (comma-separated digits),
 *      only those sender phones get AI; everyone else stays on templates.
 *      Empty / unset = all phones on an enabled client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'
import { normalizeWhatsAppPhoneDigits } from '@/lib/whatsapp/whatsapp-test-phone'

const logger = getLogger()

export function isWhatsAppAiChatMasterEnabled(): boolean {
  return process.env.WHATSAPP_AI_CHAT_ENABLED === 'true'
}

/** Digits-only pilot allowlist. Empty set = no phone restriction. */
export function getWhatsAppAiChatPilotPhoneDigits(): Set<string> {
  const raw = process.env.WHATSAPP_AI_CHAT_PILOT_PHONES?.trim()
  const set = new Set<string>()
  if (!raw) return set
  for (const part of raw.split(/[,;\s]+/)) {
    const d = normalizeWhatsAppPhoneDigits(part.trim())
    if (d) set.add(d)
  }
  return set
}

export function isPhoneAllowedForWhatsAppAiChat(rawPhone: string): boolean {
  const pilots = getWhatsAppAiChatPilotPhoneDigits()
  if (pilots.size === 0) return true
  const digits = normalizeWhatsAppPhoneDigits(rawPhone)
  return digits.length > 0 && pilots.has(digits)
}

export async function isClientWhatsAppAiChatEnabled(
  supabaseAdmin: SupabaseClient,
  clientId: string
): Promise<boolean> {
  if (!isWhatsAppAiChatMasterEnabled()) return false
  const id = clientId.trim()
  if (!id) return false

  const { data, error } = await supabaseAdmin
    .from('client_whatsapp_ai_chat')
    .select('enabled')
    .eq('client_id', id)
    .maybeSingle()

  if (error) {
    logger.warn('WEBHOOK', 'WhatsApp AI chat flag unread; keeping existing flow', {
      err: error.message,
    })
    return false
  }

  return (data as { enabled?: boolean } | null)?.enabled === true
}

/** Full inbound gate: client opt-in + optional pilot phone allowlist. */
export async function isWhatsAppAiChatEnabledForInbound(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  senderPhone: string
): Promise<boolean> {
  if (!(await isClientWhatsAppAiChatEnabled(supabaseAdmin, clientId))) return false
  return isPhoneAllowedForWhatsAppAiChat(senderPhone)
}
