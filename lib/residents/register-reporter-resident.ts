import type { SupabaseClient } from '@supabase/supabase-js'
import { isWhatsAppTestSender } from '@/lib/whatsapp/whatsapp-test-phone'
import { queuePendingResidentApproval } from '@/lib/residents/pending-resident-from-ticket'
import {
  decideResidentIntakeUpsert,
  intakePhoneLookupValues,
  isPostgresUniqueViolation,
} from '@/lib/residents/resident-intake-upsert'
import { isWhatsAppPlaceholderResident } from '@/lib/residents/residents-whatsapp'

export const REPORT_RESIDENT_NOTE = 'נוסף אוטומטית מטופס דיווח תקלה'

type Params = {
  clientId: string
  projectId: string
  ticketId: string
  fullName: string
  /** Digits from normalizeReporterPhone. */
  phone: string
}

type Candidate = { id: string; project_id: string; deleted_at: string | null; full_name: string | null }

async function findCandidates(admin: SupabaseClient, p: Params): Promise<Candidate[]> {
  const variants = intakePhoneLookupValues(p.phone).map((v) => `phone.eq.${v}`)
  const { data, error } = await admin
    .from('residents')
    .select('id, project_id, deleted_at, full_name')
    .eq('client_id', p.clientId)
    .or([`normalized_phone.eq.${p.phone}`, ...variants].join(','))
    .limit(10)
  if (error) throw new Error(error.message)
  return (data || []) as Candidate[]
}

async function wasRejectedByManager(admin: SupabaseClient, p: Params): Promise<boolean> {
  const { data, error } = await admin
    .from('pending_resident_join_requests')
    .select('id')
    .eq('client_id', p.clientId)
    .eq('project_id', p.projectId)
    .eq('reporter_phone_normalized', p.phone)
    .eq('status', 'rejected')
    .eq('resolved_by', 'dashboard')
    .limit(1)
  if (error) throw new Error(error.message)
  return Boolean(data?.length)
}

async function resolveResident(admin: SupabaseClient, p: Params, retry = true): Promise<string | null> {
  const candidates = await findCandidates(admin, p)
  const decision = decideResidentIntakeUpsert({ targetProjectId: p.projectId, candidates })

  if (decision.action === 'conflict_other_project') return null

  if (decision.action === 'update') {
    if (decision.revive) return null
    const row = candidates.find((c) => c.id === decision.residentId)
    if (!isWhatsAppPlaceholderResident(row)) return decision.residentId
    if (await wasRejectedByManager(admin, p)) return null
    // Guard on the stub value so a name the manager saved meanwhile is kept.
    const { error } = await admin
      .from('residents')
      .update({ full_name: p.fullName })
      .eq('id', decision.residentId)
      .eq('client_id', p.clientId)
      .eq('full_name', row?.full_name ?? '')
    if (error) throw new Error(error.message)
    return decision.residentId
  }

  if (await wasRejectedByManager(admin, p)) return null

  const { data, error } = await admin
    .from('residents')
    .insert({
      client_id: p.clientId,
      project_id: p.projectId,
      full_name: p.fullName,
      phone: `+${p.phone}`,
      normalized_phone: p.phone,
      notes: REPORT_RESIDENT_NOTE,
    })
    .select('id')
    .single()
  if (error) {
    if (retry && isPostgresUniqueViolation(error)) return resolveResident(admin, p, false)
    throw new Error(error.message)
  }
  return (data as { id: string }).id
}

/**
 * Adds a /report reporter to the building's residents and links the ticket.
 * The form is unverified, so existing residents are never renamed, moved or revived.
 * Anything that needs a manager's judgment falls back to the approval queue.
 * Never throws: the ticket already exists.
 */
export async function registerReporterResident(admin: SupabaseClient, p: Params): Promise<void> {
  if (isWhatsAppTestSender(p.phone)) return

  let residentId: string | null = null
  try {
    residentId = await resolveResident(admin, p)
  } catch (err) {
    console.error('[register-reporter-resident] failed:', err instanceof Error ? err.message : err)
  }

  try {
    if (!residentId) {
      await queuePendingResidentApproval({
        supabase: admin,
        clientId: p.clientId,
        projectId: p.projectId,
        ticketId: p.ticketId,
        waFrom: p.phone,
        suggestedName: p.fullName,
      })
      return
    }

    const [link, pending] = await Promise.all([
      admin.from('tickets').update({ resident_id: residentId }).eq('id', p.ticketId).eq('client_id', p.clientId),
      admin
        .from('pending_resident_join_requests')
        .update({ status: 'approved', resolved_at: new Date().toISOString(), resolved_by: 'web_form' })
        .eq('client_id', p.clientId)
        .eq('project_id', p.projectId)
        .eq('reporter_phone_normalized', p.phone)
        .eq('status', 'pending'),
    ])
    const error = link.error || pending.error
    if (error) console.error('[register-reporter-resident] link failed:', error.message)
  } catch (err) {
    console.error('[register-reporter-resident] follow-up failed:', err instanceof Error ? err.message : err)
  }
}
