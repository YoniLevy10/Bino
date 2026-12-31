import type { SupabaseClient } from '@supabase/supabase-js'
import { loadTenantLocale } from '@/lib/i18n/recipient-locale'
import { toUsEmergencyCopy } from '@/lib/whatsapp/whatsapp-emergency'

/** Fixed safety notices carry the emergency numbers of the tenant's country. */
export async function regionalNotice(admin: SupabaseClient, clientId: string, body: string): Promise<string> {
  const us = toUsEmergencyCopy(body)
  if (us === body) return body
  return (await loadTenantLocale(admin, clientId)).config.country === 'US' ? us : body
}
