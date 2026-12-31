import { withTenantDialCode } from '@/lib/phone/normalize-phone'
import type { SupabaseClient } from '@supabase/supabase-js'
import { savedResidentDisplayName } from '@/lib/reporter/reporter-display'
import {
  decideResidentIntakeUpsert,
  intakePhoneLookupValues,
  isPostgresUniqueViolation,
} from '@/lib/residents/resident-intake-upsert'
import { displayReporterForExternalMessage } from '@/lib/whatsapp/whatsapp-test-phone'

/** Auto-created stub before manager approval — not a listed resident. */
export const WHATSAPP_PLACEHOLDER_RESIDENT_NAME = 'דייר WhatsApp'

export function isWhatsAppPlaceholderResident(
  resident: { full_name?: string | null } | null | undefined
): boolean {
  const trimmed = (resident?.full_name ?? '').trim()
  return !trimmed || trimmed === WHATSAPP_PLACEHOLDER_RESIDENT_NAME
}

export type ResidentRow = {
  id: string
  project_id: string
  phone: string | null
  normalized_phone?: string | null
  client_id: string | null
  full_name: string
  apartment_number?: string | null
}

/** Prefix for `resident_prompt` — "שלום יוני, " or "שלום, " when name unknown. */
export function residentPromptGreetingPrefix(fullName: string | null | undefined): string {
  const trimmed = (fullName ?? '').trim()
  if (!trimmed || trimmed === 'דייר WhatsApp') return 'שלום, '
  const first = trimmed.split(/\s+/)[0] ?? trimmed
  return `שלום ${first}, `
}

/** Manager/worker notifications — saved name + phone, else phone (or test label). */
export function reporterDisplayNameForNotification(
  phone: string,
  fullName: string | null | undefined
): string {
  const phoneLabel = displayReporterForExternalMessage(phone)
  const name = savedResidentDisplayName(fullName)
  if (name && phoneLabel) return `${name} ${phoneLabel}`
  if (name) return name
  return phoneLabel
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')

  if (digits.startsWith('972')) {
    return digits
  }

  if (digits.startsWith('0')) {
    return `972${digits.slice(1)}`
  }

  return withTenantDialCode(digits)
}

const RESIDENT_PHONE_SELECT =
  'id, project_id, phone, normalized_phone, client_id, full_name, apartment_number'

/**
 * All non-deleted resident rows for this tenant+phone.
 * Used when the same phone is registered on more than one building.
 */
export async function listResidentsByPhoneClient(
  supabase: SupabaseClient,
  clientId: string,
  dbPhone: string,
  projectId?: string
): Promise<ResidentRow[]> {
  const normalized = normalizePhone(dbPhone)
  let query = supabase
    .from('residents')
    .select(RESIDENT_PHONE_SELECT)
    .eq('client_id', clientId)
    .eq('normalized_phone', normalized)
    .is('deleted_at', null)

  if (projectId) {
    query = query.eq('project_id', projectId)
  }

  const { data, error } = await query.limit(8)
  if (error || !data) return []
  return data as ResidentRow[]
}

export async function findResidentByPhoneClient(
  supabase: SupabaseClient,
  clientId: string,
  dbPhone: string,
  projectId?: string
): Promise<ResidentRow | null> {
  if (projectId) {
    const normalized = normalizePhone(dbPhone)
    const { data, error } = await supabase
      .from('residents')
      .select(RESIDENT_PHONE_SELECT)
      .eq('client_id', clientId)
      .eq('normalized_phone', normalized)
      .is('deleted_at', null)
      .eq('project_id', projectId)
      .maybeSingle()
    if (error || !data) return null
    return data as ResidentRow
  }

  const rows = await listResidentsByPhoneClient(supabase, clientId, dbPhone)
  // Ambiguous multi-building phones must not silently bind the wrong project.
  if (rows.length !== 1) return null
  return rows[0]
}

/** Listed resident with a real name — excludes WhatsApp auto-stubs. */
export async function findApprovedResidentByPhoneClient(
  supabase: SupabaseClient,
  clientId: string,
  dbPhone: string,
  projectId?: string
): Promise<ResidentRow | null> {
  const row = await findResidentByPhoneClient(supabase, clientId, dbPhone, projectId)
  if (!row || isWhatsAppPlaceholderResident(row)) return null
  return row
}

export async function listApprovedResidentsByPhoneClient(
  supabase: SupabaseClient,
  clientId: string,
  dbPhone: string
): Promise<ResidentRow[]> {
  const rows = await listResidentsByPhoneClient(supabase, clientId, dbPhone)
  return rows.filter((row) => !isWhatsAppPlaceholderResident(row))
}

export async function getOrCreateResident(
  supabase: SupabaseClient,
  clientId: string,
  dbPhone: string,
  projectId: string
): Promise<ResidentRow | null> {
  const normalized = normalizePhone(dbPhone)

  const existing = await findResidentByPhoneClient(
    supabase,
    clientId,
    dbPhone,
    projectId
  )

  if (existing) {
    return existing
  }

  const { data: created, error } = await supabase
    .from('residents')
    .insert({
      client_id: clientId,
      project_id: projectId,
      phone: dbPhone,
      normalized_phone: normalized,
      full_name: WHATSAPP_PLACEHOLDER_RESIDENT_NAME,
    })
    .select('id, project_id, phone, normalized_phone, client_id, full_name, apartment_number')
    .single()

  if (error || !created) {
    console.error('⚠️ getOrCreateResident insert failed:', error)
    return null
  }

  return created as ResidentRow
}

/**
 * Create or update a real named resident for WhatsApp unknown-intake registration.
 * Reuses public-intake upsert decision (same phone → update/revive); on other-project
 * conflict, WhatsApp building choice wins (move + rename) so the ticket path can continue.
 */
export async function upsertWhatsAppResidentWithName(
  supabase: SupabaseClient,
  params: {
    clientId: string
    projectId: string
    dbPhone: string
    fullName: string
  }
): Promise<ResidentRow | null> {
  const { clientId, projectId, dbPhone } = params
  const fullName = params.fullName.trim()
  if (!fullName || fullName === WHATSAPP_PLACEHOLDER_RESIDENT_NAME) return null

  const normalized = normalizePhone(dbPhone)
  if (!normalized) return null

  const phones = intakePhoneLookupValues(normalized)
  const selectCols = 'id, project_id, phone, normalized_phone, client_id, full_name, apartment_number, deleted_at'
  const [byNorm, byPhone] = await Promise.all([
    supabase
      .from('residents')
      .select(selectCols)
      .eq('client_id', clientId)
      .eq('normalized_phone', normalized),
    phones.length
      ? supabase.from('residents').select(selectCols).eq('client_id', clientId).in('phone', phones)
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ])

  if (byNorm.error) {
    console.error('⚠️ upsertWhatsAppResidentWithName lookup failed:', byNorm.error)
    return null
  }
  if (byPhone.error) {
    console.error('⚠️ upsertWhatsAppResidentWithName phone lookup failed:', byPhone.error)
    return null
  }

  type RowWithDeleted = ResidentRow & { deleted_at: string | null }
  const map = new Map<string, RowWithDeleted>()
  for (const row of [...(byNorm.data || []), ...(byPhone.data || [])] as RowWithDeleted[]) {
    map.set(row.id, row)
  }
  const candidates = [...map.values()]

  const decision = decideResidentIntakeUpsert({
    targetProjectId: projectId,
    candidates: candidates.map((r) => ({
      id: r.id,
      project_id: r.project_id,
      deleted_at: r.deleted_at,
    })),
  })

  const nowIso = new Date().toISOString()
  const fields = {
    client_id: clientId,
    project_id: projectId,
    phone: dbPhone,
    normalized_phone: normalized,
    full_name: fullName,
    updated_at: nowIso,
    deleted_at: null as string | null,
  }

  const residentIdToUpdate =
    decision.action === 'update'
      ? decision.residentId
      : decision.action === 'conflict_other_project'
        ? decision.residentId
        : null

  if (residentIdToUpdate) {
    const { data: updated, error } = await supabase
      .from('residents')
      .update(fields)
      .eq('id', residentIdToUpdate)
      .eq('client_id', clientId)
      .select('id, project_id, phone, normalized_phone, client_id, full_name, apartment_number')
      .single()
    if (error || !updated) {
      console.error('⚠️ upsertWhatsAppResidentWithName update failed:', error)
      return null
    }
    return updated as ResidentRow
  }

  const { data: created, error } = await supabase
    .from('residents')
    .insert({
      client_id: fields.client_id,
      project_id: fields.project_id,
      phone: fields.phone,
      normalized_phone: fields.normalized_phone,
      full_name: fields.full_name,
    })
    .select('id, project_id, phone, normalized_phone, client_id, full_name, apartment_number')
    .single()

  if (error || !created) {
    if (isPostgresUniqueViolation(error)) {
      // Race: re-find any row for this phone and update.
      const raced = await findResidentByPhoneClient(supabase, clientId, dbPhone)
      if (raced) {
        const { data: racedUpdated, error: racedErr } = await supabase
          .from('residents')
          .update(fields)
          .eq('id', raced.id)
          .eq('client_id', clientId)
          .select('id, project_id, phone, normalized_phone, client_id, full_name, apartment_number')
          .single()
        if (!racedErr && racedUpdated) return racedUpdated as ResidentRow
      }
    }
    console.error('⚠️ upsertWhatsAppResidentWithName insert failed:', error)
    return null
  }

  return created as ResidentRow
}
