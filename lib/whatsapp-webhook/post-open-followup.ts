import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { isStatusQuestion } from '@/lib/whatsapp/whatsapp-intent'
import { classifyEmergency } from '@/lib/whatsapp/whatsapp-emergency'
import { isPrivateMaintenanceOutOfScope } from '@/lib/whatsapp/whatsapp-maintenance-scope'
import {
  isLikelyNewIssue,
  issueFamilyId,
  isShortAckFollowUp,
} from '@/lib/whatsapp-webhook/ticket-intake-sanitize'

export const POST_OPEN_FOLLOWUP_WINDOW_SECONDS = 24 * 60 * 60
export const DUPLICATE_INSERT_WINDOW_SECONDS = 3 * 60

export type RecentOpenTicket = {
  id: string
  ticket_number: number
  description: string | null
  created_at: string
}

export async function findRecentOpenTicketForFollowUp(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string,
  windowSeconds = POST_OPEN_FOLLOWUP_WINDOW_SECONDS
): Promise<RecentOpenTicket | null> {
  const sinceIso = new Date(Date.now() - windowSeconds * 1000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('tickets')
    .select('id, ticket_number, description, created_at')
    .eq('client_id', clientId)
    .eq('reporter_phone', from)
    .is('deleted_at', null)
    .neq('status', 'CLOSED')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data?.id || !data.ticket_number || !data.created_at) return null
  return data as RecentOpenTicket
}

export function followUpAckText(lang: ResidentLang, ticketNumber: number): string {
  if (lang === 'fr') return `Merci. La demande #${ticketNumber} est bien ouverte.`
  if (lang === 'en') return `Thanks. Ticket #${ticketNumber} is already open.`
  return hostCopy(lang, `תודה. תקלה #${ticketNumber} כבר פתוחה.`)
}

export function followUpAppendedText(lang: ResidentLang, ticketNumber: number): string {
  if (lang === 'fr') return `Ajouté à la demande #${ticketNumber}.`
  if (lang === 'en') return `Added to ticket #${ticketNumber}.`
  return hostCopy(lang, `הוספנו את הפרט לתקלה #${ticketNumber}.`)
}

export async function appendFollowUpToTicket(
  supabaseAdmin: SupabaseClient,
  ticket: RecentOpenTicket,
  followUp: string,
  clientId: string
): Promise<void> {
  const prev = (ticket.description || '').trim()
  const next = prev ? `${prev} — ${followUp.trim()}` : followUp.trim()
  await supabaseAdmin
    .from('tickets')
    .update({ description: next.slice(0, 4000) })
    .eq('id', ticket.id)
    .eq('client_id', clientId)
}

export type FollowUpDecision =
  | { kind: 'ack'; text: string }
  | { kind: 'append'; text: string }
  | { kind: 'status' }
  | { kind: 'new_issue' }
  | { kind: 'continue' }

const SEPARATE_PRIVATE_FAULT =
  /לא\s*(?:עובד|עובדת|נדלק|נפתח|נסגר)|שבור|תקוע|סתו[םמ]|סתימה|מקולקל|\b(?:broken|not working|doesn'?t work|clogged|blocked|stuck|cass[eé]e?|bouch[eé]e?|bloqu[eé]e?|ne (?:marche|fonctionne) pas)\b/i
const RELATED_TO_EXISTING =
  /גם|מגיע|נכנס|חודר|בגלל|\b(?:also|too|reaching|coming into|getting into|because|aussi|entre dans|[aà] cause)\b/i

export function classifyPostOpenFollowUp(input: {
  text: string
  ticket: RecentOpenTicket
  language: ResidentLang
}): FollowUpDecision {
  const text = input.text.trim()
  if (!text) return { kind: 'continue' }
  // Emergencies are never merged into a maintenance ticket.
  if (classifyEmergency(text)) return { kind: 'continue' }
  if (isStatusQuestion(text)) return { kind: 'status' }
  if (isShortAckFollowUp(text)) {
    return { kind: 'ack', text: followUpAckText(input.language, input.ticket.ticket_number) }
  }
  // A separate fault inside a private apartment goes back to intake, which declines it.
  // Details about the existing shared fault ("water is reaching my apartment") still append.
  if (
    isPrivateMaintenanceOutOfScope(text) &&
    SEPARATE_PRIVATE_FAULT.test(text) &&
    !RELATED_TO_EXISTING.test(text) &&
    (isLikelyNewIssue(text, input.ticket.description || '') || !issueFamilyId(text))
  ) {
    return { kind: 'new_issue' }
  }
  const ageMs = Date.now() - new Date(input.ticket.created_at).getTime()
  const withinDupWindow = ageMs <= DUPLICATE_INSERT_WINDOW_SECONDS * 1000
  if (isLikelyNewIssue(text, input.ticket.description || '') && !withinDupWindow) {
    return { kind: 'new_issue' }
  }
  return {
    kind: 'append',
    text: followUpAppendedText(input.language, input.ticket.ticket_number),
  }
}
