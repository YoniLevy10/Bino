import { uiIntlLocale } from '@/lib/i18n/runtime'
import type { SupabaseClient } from '@supabase/supabase-js'
import { toError } from '@/lib/errors/format-unknown-error'
import type { SidebarNavItemId } from '@/lib/sidebar-nav'

/** Stable keys for paid add-ons — add new keys here when shipping features. */
export const PAID_ADDON_KEYS = {
  /** יומן משרד — פגישות, ועדות, קישור לפרויקטים */
  calendar: 'calendar',
  professionals: 'professionals',
  /** חתמת עובדים — נוכחות QR/NFC, offline sync */
  worker_stamp: 'worker_stamp',
  /** SMS פתיחת פיילוט לכל דיירי הבניין */
  pilot_sms: 'pilot_sms',
  /** ארכיון מסמכים לפי פרויקט */
  project_documents: 'project_documents',
  /** תיבת WhatsApp — inbox מנהל */
  whatsapp_inbox: 'whatsapp_inbox',
  /** קמפיינים SMS לדיירים */
  campaigns: 'campaigns',
  /** גביית ועד — Grow (paid). Building finance / דוחות are core nav — not listed here. */
  collections: 'collections',
} as const

export type PaidAddonKey = (typeof PAID_ADDON_KEYS)[keyof typeof PAID_ADDON_KEYS]

export type PaidAddonCatalogRow = {
  addon_key: string
  name_he: string
  description_he: string | null
  price_ils_monthly: number
  is_active: boolean
  sort_order: number
}

/** Tenant entitlement row returned by /api/addons/entitlements */
export type AddonEntitlement = PaidAddonCatalogRow & {
  enabled: boolean
}

export function formatAddonPriceIls(price: number): string {
  return `₪${price.toLocaleString(uiIntlLocale())}`
}

/** One-time activation fee (DB column `price_ils_monthly` kept for compatibility). */
export function formatAddonPriceDisplay(price: number): string {
  return `${formatAddonPriceIls(price)} חד פעמי`
}

export function addonRequiredMessageHe(nameHe: string, priceIls: number): string {
  return `התוסף "${nameHe}" אינו פעיל בחשבון שלכם. מחיר: ${formatAddonPriceDisplay(priceIls)} — פנו לBino להפעלה.`
}

/** Core features formerly sold as add-ons — hide from catalog/entitlements UI. */
const RETIRED_PAID_ADDON_KEYS = new Set(['building_finance', 'calendar'])

export function isRetiredPaidAddonKey(key: string): boolean {
  return RETIRED_PAID_ADDON_KEYS.has(key)
}

export async function listActiveAddonsCatalog(
  supabase: SupabaseClient
): Promise<PaidAddonCatalogRow[]> {
  const { data, error } = await supabase
    .from('paid_addons_catalog')
    .select('addon_key, name_he, description_he, price_ils_monthly, is_active, sort_order')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) throw toError(error)
  return ((data as PaidAddonCatalogRow[]) || []).filter(
    (row) => !RETIRED_PAID_ADDON_KEYS.has(row.addon_key)
  )
}

export async function listAllAddonsCatalogAdmin(
  supabase: SupabaseClient
): Promise<PaidAddonCatalogRow[]> {
  const { data, error } = await supabase
    .from('paid_addons_catalog')
    .select('addon_key, name_he, description_he, price_ils_monthly, is_active, sort_order')
    .order('sort_order', { ascending: true })

  if (error) throw toError(error)
  return ((data as PaidAddonCatalogRow[]) || []).filter(
    (row) => !RETIRED_PAID_ADDON_KEYS.has(row.addon_key)
  )
}

export async function getClientEnabledAddonKeys(
  supabase: SupabaseClient,
  clientId: string
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('client_paid_addons')
    .select('addon_key')
    .eq('client_id', clientId)
    .eq('enabled', true)

  if (error) throw toError(error)
  const keys = new Set((data || []).map((r) => (r as { addon_key: string }).addon_key))
  for (const retired of RETIRED_PAID_ADDON_KEYS) keys.delete(retired)
  return keys
}

export async function clientHasPaidAddon(
  supabase: SupabaseClient,
  clientId: string,
  addonKey: PaidAddonKey | string
): Promise<boolean> {
  if (RETIRED_PAID_ADDON_KEYS.has(addonKey)) return true

  // Audit #52: catalog.is_active must disable usage, not only hide purchase.
  // Parallel reads — sequential round-trips were stacking on every collections API.
  const [catalogRes, entitlementRes] = await Promise.all([
    supabase
      .from('paid_addons_catalog')
      .select('addon_key')
      .eq('addon_key', addonKey)
      .eq('is_active', true)
      .maybeSingle(),
    supabase
      .from('client_paid_addons')
      .select('addon_key')
      .eq('client_id', clientId)
      .eq('addon_key', addonKey)
      .eq('enabled', true)
      .maybeSingle(),
  ])

  // PostgREST/fetch failures are plain objects — wrap so ops alerts never show [object Object].
  if (catalogRes.error) throw toError(catalogRes.error)
  if (!catalogRes.data) return false
  if (entitlementRes.error) throw toError(entitlementRes.error)
  return !!entitlementRes.data
}

export async function getCatalogRowForAddon(
  supabase: SupabaseClient,
  addonKey: string
): Promise<PaidAddonCatalogRow | null> {
  if (RETIRED_PAID_ADDON_KEYS.has(addonKey)) return null
  const { data, error } = await supabase
    .from('paid_addons_catalog')
    .select('addon_key, name_he, description_he, price_ils_monthly, is_active, sort_order')
    .eq('addon_key', addonKey)
    .maybeSingle()

  if (error) throw toError(error)
  return (data as PaidAddonCatalogRow | null) ?? null
}

/** Maps paid addon keys to sidebar nav ids — keep in sync with ADDON_ONLY_SIDEBAR_NAV_IDS. */
export const PAID_ADDON_NAV_ID: Record<PaidAddonKey, SidebarNavItemId> = {
  [PAID_ADDON_KEYS.calendar]: 'calendar',
  [PAID_ADDON_KEYS.professionals]: 'professionals',
  [PAID_ADDON_KEYS.worker_stamp]: 'attendance',
  [PAID_ADDON_KEYS.pilot_sms]: 'pilot_sms',
  [PAID_ADDON_KEYS.project_documents]: 'project_documents',
  [PAID_ADDON_KEYS.whatsapp_inbox]: 'whatsapp_inbox',
  [PAID_ADDON_KEYS.campaigns]: 'campaigns',
  [PAID_ADDON_KEYS.collections]: 'collections',
}

const PAID_ADDON_NAV_ORDER: PaidAddonKey[] = [
  PAID_ADDON_KEYS.worker_stamp,
  PAID_ADDON_KEYS.professionals,
  PAID_ADDON_KEYS.whatsapp_inbox,
  PAID_ADDON_KEYS.pilot_sms,
  PAID_ADDON_KEYS.campaigns,
  PAID_ADDON_KEYS.collections,
  PAID_ADDON_KEYS.project_documents,
]

export function navIdsForEnabledAddonKeys(keys: Iterable<string>): SidebarNavItemId[] {
  const enabled = new Set(keys)
  const result: SidebarNavItemId[] = []
  for (const addonKey of PAID_ADDON_NAV_ORDER) {
    if (enabled.has(addonKey)) {
      result.push(PAID_ADDON_NAV_ID[addonKey])
    }
  }
  return result
}

/** Reverse map: premium sidebar ids → paid addon keys (excludes retired calendar). */
const NAV_ID_TO_PAID_ADDON: Partial<Record<SidebarNavItemId, PaidAddonKey>> = {
  professionals: PAID_ADDON_KEYS.professionals,
  attendance: PAID_ADDON_KEYS.worker_stamp,
  pilot_sms: PAID_ADDON_KEYS.pilot_sms,
  project_documents: PAID_ADDON_KEYS.project_documents,
  whatsapp_inbox: PAID_ADDON_KEYS.whatsapp_inbox,
  campaigns: PAID_ADDON_KEYS.campaigns,
  collections: PAID_ADDON_KEYS.collections,
}

export function paidAddonKeyForNavId(navId: string): PaidAddonKey | null {
  return NAV_ID_TO_PAID_ADDON[navId as SidebarNavItemId] ?? null
}

/**
 * Sync `client_paid_addons` from an explicit nav allowlist (superadmin nav save).
 * Enables addons for premium tabs present; disables for premium tabs absent.
 */
export async function syncPaidAddonsFromNavFeatures(
  admin: SupabaseClient,
  clientId: string,
  navFeatures: SidebarNavItemId[]
): Promise<void> {
  const enabledNav = new Set(navFeatures)
  const now = new Date().toISOString()
  for (const addonKey of Object.values(PAID_ADDON_KEYS)) {
    if (isRetiredPaidAddonKey(addonKey)) continue
    const navId = PAID_ADDON_NAV_ID[addonKey]
    if (!navId || !NAV_ID_TO_PAID_ADDON[navId]) continue
    const shouldEnable = enabledNav.has(navId)
    if (shouldEnable) {
      const { error } = await admin.from('client_paid_addons').upsert(
        {
          client_id: clientId,
          addon_key: addonKey,
          enabled: true,
          enabled_at: now,
          updated_at: now,
        },
        { onConflict: 'client_id,addon_key' }
      )
      if (error) throw new Error(error.message)
    } else {
      const { error } = await admin
        .from('client_paid_addons')
        .update({ enabled: false, updated_at: now })
        .eq('client_id', clientId)
        .eq('addon_key', addonKey)
      if (error) throw new Error(error.message)
    }
  }
}
