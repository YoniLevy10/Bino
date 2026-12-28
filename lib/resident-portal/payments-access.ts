import type { SupabaseClient } from '@supabase/supabase-js'
import { PAID_ADDON_KEYS, clientHasPaidAddon } from '@/lib/addons/paid-addons'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { isResidentPaymentsEnabled } from '@/lib/resident-portal/features'

/** Portal payments open for companies that set up collections. */
export async function residentPaymentsEnabledFor(admin: SupabaseClient, clientId: string): Promise<boolean> {
  if (isResidentPaymentsEnabled()) return true
  if (process.env.RESIDENT_PAYMENTS_ENABLED === 'false' || !isAutomationEnabled()) return false
  try {
    if (!(await clientHasPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections))) return false
    const checks = await Promise.all([
      admin.from('building_collection_plans').select('project_id').eq('client_id', clientId).eq('is_active', true).limit(1),
      admin.from('building_bank_accounts').select('id').eq('client_id', clientId).eq('is_active', true).limit(1),
      admin.from('finance_provider_connections').select('id').eq('client_id', clientId).eq('is_active', true).eq('card_payments_enabled', true).limit(1),
      admin.from('collection_charges').select('id').eq('client_id', clientId).eq('published_to_portal', true).limit(1),
    ])
    return checks.some((c) => (c.data?.length ?? 0) > 0)
  } catch {
    return false
  }
}
