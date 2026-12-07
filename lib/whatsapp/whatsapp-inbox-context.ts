import type { SupabaseClient } from '@supabase/supabase-js'
import { findResidentByPhoneClient, normalizePhone } from '@/lib/residents/residents-whatsapp'
import { isDisplayableResidentName } from '@/lib/whatsapp/whatsapp-inbox-display'

export type WhatsAppInboxContext = {
  /** First name (or fallback) for manager_reply template {{1}} */
  resident_name: string
  building_name: string | null
  open_ticket: {
    id: string
    ticket_number: number
    description: string
  } | null
  /** Latest closed ticket — useful when manager wants to notify after close */
  recent_closed_ticket: {
    ticket_number: number
    description: string
    building_name: string
  } | null
}

function projectNameFromJoin(
  projects: { name?: string | null } | { name?: string | null }[] | null | undefined
): string | null {
  const name = Array.isArray(projects) ? projects[0]?.name : projects?.name
  const trimmed = name?.trim()
  return trimmed || null
}

/** First name for Meta template greeting — avoids placeholder "דייר WhatsApp". */
export function residentFirstNameForTemplate(fullName: string | null | undefined): string {
  const trimmed = (fullName ?? '').trim()
  if (!trimmed || !isDisplayableResidentName(trimmed)) return 'דייר/ה'
  return trimmed.split(/\s+/)[0]!.slice(0, 40)
}

export async function loadWhatsAppInboxContext(
  admin: SupabaseClient,
  clientId: string,
  opts: { phone: string; residentId?: string | null }
): Promise<WhatsAppInboxContext> {
  const normalizedPhone = normalizePhone(opts.phone)
  const ticketSelect = 'id, ticket_number, description, status, projects(name)'

  const residentPromise = (async () => {
    if (opts.residentId) {
      const { data: residentRow } = await admin
        .from('residents')
        .select('full_name, projects(name)')
        .eq('id', opts.residentId)
        .eq('client_id', clientId)
        .maybeSingle()

      const row = residentRow as
        | { full_name?: string | null; projects?: { name?: string | null } | { name?: string | null }[] }
        | null
      return {
        resident_name: residentFirstNameForTemplate(row?.full_name),
        building_name: projectNameFromJoin(row?.projects),
      }
    }
    const resident = await findResidentByPhoneClient(admin, clientId, normalizedPhone)
    return {
      resident_name: resident
        ? residentFirstNameForTemplate(resident.full_name)
        : 'דייר/ה',
      building_name: null as string | null,
    }
  })()

  const openPromise = admin
    .from('tickets')
    .select(ticketSelect)
    .eq('client_id', clientId)
    .eq('reporter_phone', normalizedPhone)
    .neq('status', 'CLOSED')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)

  const closedPromise = admin
    .from('tickets')
    .select(ticketSelect)
    .eq('client_id', clientId)
    .eq('reporter_phone', normalizedPhone)
    .eq('status', 'CLOSED')
    .is('deleted_at', null)
    .order('closed_at', { ascending: false })
    .limit(1)

  const [residentBits, openQuery, closedQuery] = await Promise.all([
    residentPromise,
    openPromise,
    closedPromise,
  ])

  let building_name = residentBits.building_name
  const resident_name = residentBits.resident_name

  const openRow = openQuery.data?.[0] as
    | {
        id: string
        ticket_number: number
        description: string | null
        projects?: { name?: string | null } | { name?: string | null }[]
      }
    | undefined

  const open_ticket = openRow
    ? {
        id: openRow.id,
        ticket_number: openRow.ticket_number,
        description: (openRow.description || 'ללא תיאור').trim().slice(0, 120),
      }
    : null

  if (!building_name && openRow) {
    building_name = projectNameFromJoin(openRow.projects)
  }

  const closedRows = closedQuery.data

  const closedRow = closedRows?.[0] as
    | {
        ticket_number: number
        description: string | null
        projects?: { name?: string | null } | { name?: string | null }[]
      }
    | undefined

  const closedBuilding = closedRow ? projectNameFromJoin(closedRow.projects) : null
  if (!building_name && closedBuilding) {
    building_name = closedBuilding
  }

  const recent_closed_ticket = closedRow
    ? {
        ticket_number: closedRow.ticket_number,
        description: (closedRow.description || 'ללא תיאור').trim().slice(0, 120),
        building_name: closedBuilding || building_name || 'הבניין',
      }
    : null

  return {
    resident_name,
    building_name,
    open_ticket,
    recent_closed_ticket,
  }
}

/** Build template param values from server context — managers rarely need to type anything. */
export function inboxTemplateParamsFromContext(
  templateId: string,
  ctx: WhatsAppInboxContext,
  paramCount = 0
): string[] {
  let values: string[] = []
  if (templateId === 'manager_reply') {
    values = [ctx.resident_name, '']
  } else if (templateId === 'ticket_closed') {
    const closed = ctx.recent_closed_ticket
    const ticketNumber = closed ? String(closed.ticket_number) : ''
    const building =
      closed?.building_name ||
      ctx.building_name ||
      'הבניין'
    values = [ticketNumber.slice(0, 20), building.slice(0, 60)]
  } else if (templateId === 'sla_escalation') {
    const t = ctx.open_ticket
    values = t ? [String(t.ticket_number), t.description] : ['', '']
  }

  if (paramCount <= 0) return values
  return Array.from({ length: paramCount }, (_, i) => values[i] ?? '')
}

/** Params for manager_reply when sending from inbox compose (outside 24h window). */
export function managerReplyTemplateParams(
  ctx: WhatsAppInboxContext,
  messageBody: string
): string[] {
  return [ctx.resident_name, messageBody.trim().slice(0, 500)]
}
