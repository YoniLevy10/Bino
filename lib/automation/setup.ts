import type { SupabaseClient } from '@supabase/supabase-js'
import { isComposioMailEnabled } from '@/lib/composio/composio-connections'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'

export type SetupStatus = {
  bank: boolean
  mail: boolean
  mail_available: boolean
  finance: boolean
  finance_available: boolean
  workers: boolean
  vendors: boolean
  collection_plan: boolean
  whatsapp: boolean
}

export async function loadSetupStatus(admin: SupabaseClient, clientId: string): Promise<SetupStatus> {
  const has = async (q: PromiseLike<{ data: unknown[] | null }>) => ((await q).data?.length ?? 0) > 0
  const one = (table: string) => admin.from(table).select('client_id').eq('client_id', clientId).limit(1)
  const [links, accounts, mail, finance, workers, vendors, plan, client] = await Promise.all([
    has(one('building_bank_links')),
    has(one('building_bank_accounts').eq('is_active', true)),
    has(one('expense_mailboxes').eq('status', 'active')),
    has(one('finance_provider_connections').eq('is_active', true)),
    has(one('workers').eq('is_active', true).is('deleted_at', null)),
    has(one('professionals').eq('is_active', true).is('deleted_at', null)),
    has(one('building_collection_plans').eq('is_active', true)),
    admin.from('clients').select('whatsapp_phone_number_id').eq('id', clientId).maybeSingle(),
  ])
  return {
    bank: links || accounts,
    mail,
    mail_available: isComposioMailEnabled(),
    finance,
    finance_available: isFinanceSyncEnabled(),
    workers,
    vendors,
    collection_plan: plan,
    whatsapp: Boolean(client.data?.whatsapp_phone_number_id),
  }
}
