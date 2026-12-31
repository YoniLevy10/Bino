import type { SupabaseClient } from '@supabase/supabase-js'
import { isTicketInTreatment, ticketStatusLabel } from '@/lib/tickets/ticket-status'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'

export async function loadOpenTicketsStatusLines(
  admin: SupabaseClient,
  clientId: string,
  reporterPhone: string,
  limit = 5,
  lang: ResidentLang = 'he'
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
        const localizedStatus = ticketStatusLabel(row.status, lang)
        let s =
          lang === 'en'
            ? `Request #${row.ticket_number}: ${localizedStatus}.`
            : lang === 'fr'
              ? `Demande #${row.ticket_number} : ${localizedStatus}.`
              : lang === 'es'
                ? `Solicitud #${row.ticket_number}: ${localizedStatus}.`
                : lang === 'ru'
                  ? `Заявка #${row.ticket_number}: ${localizedStatus}.`
                  : `תקלה #${row.ticket_number}: ${localizedStatus}.`
        if (isTicketInTreatment(row.status) && w?.full_name) {
          s +=
            lang === 'en'
              ? ` ${w.full_name} is handling it.`
              : lang === 'fr'
                ? ` ${w.full_name} s'en occupe.`
                : lang === 'es'
                  ? ` ${w.full_name} lo está atendiendo.`
                  : lang === 'ru'
                    ? ` ${w.full_name} занимается заявкой.`
                    : ` עובד ${w.full_name} מטפל.`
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
    if (lang === 'es') return `Solicitudes abiertas:\n${lines.join('\n')}`
    if (lang === 'ru') return `Открытые заявки:\n${lines.join('\n')}`
    return lines.join('\n')
  }
  if (lang === 'fr') return "Vous n'avez pas de demande ouverte pour le moment."
  if (lang === 'en') return 'You have no open requests right now.'
  if (lang === 'es') return 'No tiene solicitudes abiertas en este momento.'
  if (lang === 'ru') return 'Сейчас нет открытых заявок.'
  return 'אין תקלות פתוחות כרגע.'
}
