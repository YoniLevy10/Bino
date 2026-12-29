import type { SupabaseClient } from '@supabase/supabase-js'
import { isNonRetryableWhatsAppMetaError } from '@/lib/whatsapp/whatsapp-meta-errors'

export type WaInboundTicketRow = {
  id: string
  ticket_number: number
  wa_confirmation_sent_at: string | null
  description: string | null
  project_id: string | null
  building_number?: string | null
  language?: string | null
  reporter_name?: string | null
  created_at?: string | null
}

export async function findTicketByWaInboundMessageId(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  inboundMessageId: string
): Promise<WaInboundTicketRow | null> {
  const id = inboundMessageId.trim()
  if (!id) return null
  const { data, error } = await supabaseAdmin
    .from('tickets')
    .select('id, ticket_number, wa_confirmation_sent_at, description, project_id, building_number, language, reporter_name, created_at')
    .eq('client_id', clientId)
    .eq('wa_inbound_message_id', id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error || !data?.id) return null
  return data as WaInboundTicketRow
}

export function isUniqueWaInboundConflict(message: string): boolean {
  const m = message.toLowerCase()
  return m.includes('idx_tickets_client_wa_inbound_message') || m.includes('wa_inbound_message_id')
}

export class WhatsAppTicketConfirmationError extends Error {
  ticketId: string
  ticketNumber: number
  constructor(ticketId: string, ticketNumber: number, detail: string) {
    super(`whatsapp_ticket_confirmation_failed:${ticketNumber}:${detail}`)
    this.name = 'WhatsAppTicketConfirmationError'
    this.ticketId = ticketId
    this.ticketNumber = ticketNumber
  }
}

/** Stop asking Meta to redeliver once the confirmation is this late. */
export const CONFIRMATION_RETRY_WINDOW_MS = 60 * 60 * 1000

/** Meta throttling and temporary outage codes. */
const TRANSIENT_META_CODES = new Set([1, 2, 4, 17, 80007, 130429, 131000, 131016, 131048, 131056, 133004])

/**
 * True only when a later redelivery can plausibly succeed. Invalid recipients,
 * expired tokens, and other permanent rejections end the turn.
 */
export function isRetryableConfirmationFailure(
  failure: { metaErrorCode?: number; metaHttpStatus?: number },
  ticketCreatedAt?: string | null,
  nowMs = Date.now()
): boolean {
  if (ticketCreatedAt) {
    const age = nowMs - Date.parse(ticketCreatedAt)
    if (Number.isFinite(age) && age > CONFIRMATION_RETRY_WINDOW_MS) return false
  }
  const { metaErrorCode: code, metaHttpStatus: status } = failure
  if (isNonRetryableWhatsAppMetaError(code)) return false
  if (code != null && TRANSIENT_META_CODES.has(code)) return true
  if (status == null) return false
  return status === 0 || status === 408 || status === 429 || status >= 500
}
