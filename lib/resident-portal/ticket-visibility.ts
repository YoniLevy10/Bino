import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResidentPortalMembershipView } from '@/lib/resident-portal/types'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'

/**
 * PostgREST `.or(...)` filter: membership-linked, resident_id, or same reporter phone.
 */
export async function residentTicketVisibilityOr(
  admin: SupabaseClient,
  membership: Pick<ResidentPortalMembershipView, 'id' | 'resident_id'>
): Promise<string> {
  const parts = [
    `reporter_membership_id.eq.${membership.id}`,
    `resident_id.eq.${membership.resident_id}`,
  ]

  const { data } = await admin
    .from('residents')
    .select('phone, normalized_phone')
    .eq('id', membership.resident_id)
    .maybeSingle()

  const raw =
    (data as { normalized_phone?: string | null; phone?: string | null } | null)?.normalized_phone ||
    (data as { phone?: string | null } | null)?.phone ||
    ''
  const phone = normalizePhone(raw)
  if (phone) {
    parts.push(`reporter_phone.eq.${phone}`)
  }

  return parts.join(',')
}
