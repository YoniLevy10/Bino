import type { SupabaseClient } from '@supabase/supabase-js'
import { issueFamilyId } from '@/lib/whatsapp-webhook/ticket-intake-sanitize'
import { getLogger } from '@/lib/shared/logging'

const logger = getLogger()
const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000

/** Mark recurring when the same building already had this issue family recently. */
export async function markTicketRecurringByBuildingIssue(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  projectId: string
  ticketId: string
  description: string
}): Promise<boolean> {
  const family = issueFamilyId(args.description)
  if (!family || !args.projectId) return false

  const sinceIso = new Date(Date.now() - LOOKBACK_MS).toISOString()
  const { data, error } = await args.supabaseAdmin
    .from('tickets')
    .select('id, description')
    .eq('client_id', args.clientId)
    .eq('project_id', args.projectId)
    .is('deleted_at', null)
    .neq('id', args.ticketId)
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(20)

  if (error || !data?.length) return false
  const match = data.some((row) => issueFamilyId(String(row.description || '')) === family)
  if (!match) return false

  const { error: updateErr } = await args.supabaseAdmin
    .from('tickets')
    .update({ is_recurring: true })
    .eq('id', args.ticketId)
    .eq('client_id', args.clientId)
  if (updateErr) {
    logger.warn('WEBHOOK', 'failed to mark building recurring ticket', {
      err: updateErr.message,
      ticketId: args.ticketId,
    })
    return false
  }
  return true
}
