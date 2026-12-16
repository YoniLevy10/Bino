import type { SupabaseClient } from '@supabase/supabase-js'
import { isTicketInTreatment, ticketStatusLabelHe } from '@/lib/tickets/ticket-status'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'

export async function loadOpenTicketsStatusLines(
  admin: SupabaseClient,
  clientId: string,
  reporterPhone: string,
  limit = 5
): Promise<string[]> {
  const phone = normalizePhone(reporterPhone)
  if (!phone) return []

  const { data: openRows } = await admin
    .from('tickets')
    .select('ticket_number, status, workers ( full_name )')
    .eq('reporter_phone', phone)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .neq('status', 'CLOSED')
    .order('created_at', { ascending: false })
    .limit(limit)

  return (
    openRows?.map(
      (row: {
        ticket_number: number
        status: string
        workers?: { full_name?: string | null } | { full_name?: string | null }[] | null
      }) => {
        const w = Array.isArray(row.workers) ? row.workers[0] : row.workers
        let s = `תקלה #${row.ticket_number}: ${ticketStatusLabelHe(row.status)}.`
        if (isTicketInTreatment(row.status) && w?.full_name) {
          s += ` עובד ${w.full_name} מטפל.`
        }
        return s
      }
    ) ?? []
  )
}

export function formatOpenTicketsStatusReply(
  lines: string[],
  lang: ResidentLang
): string {
  if (lines.length > 0) {
    if (lang === 'fr') return `Demandes ouvertes :\n${lines.join('\n')}`
    if (lang === 'en') return `Open requests:\n${lines.join('\n')}`
    return lines.join('\n')
  }
  if (lang === 'fr') return "Vous n'avez pas de demande ouverte pour le moment."
  if (lang === 'en') return 'You have no open requests right now.'
  return 'אין תקלות פתוחות כרגע.'
}
