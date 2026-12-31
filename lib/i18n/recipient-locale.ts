/**
 * Recipient and tenant locale lookups (service role).
 * Every lookup is best-effort: a missing column or failed query falls back to
 * the next source so messaging never breaks on locale resolution.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_LOCALE, isAppLocale, normalizeAppLocale, type AppLocale } from '@/lib/i18n/locales'
import { DEFAULT_TENANT_LOCALE, normalizeTenantLocale, type TenantLocaleConfig } from '@/lib/i18n/tenant-locale'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

export function asLocale(raw: unknown): AppLocale | null {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return isAppLocale(v) ? v : null
}

async function rows(query: () => PromiseLike<{ data: unknown; error?: unknown }>): Promise<Row[] | null> {
  try {
    const { data, error } = await query()
    if (error) return null
    if (!data) return []
    return Array.isArray(data) ? (data as Row[]) : [data as Row]
  } catch {
    return null
  }
}

const TTL_MS = 60_000
type TenantEntry = { at: number; language: AppLocale | null; config: TenantLocaleConfig }
// Shared across bundles: route handlers and page rendering load separate copies of this module.
const CACHE_KEY = Symbol.for('bino.i18n.tenantCache')
const g = globalThis as unknown as Record<symbol, Map<string, TenantEntry> | undefined>
const tenantCache = (g[CACHE_KEY] ??= new Map<string, TenantEntry>())

export function clearTenantLocaleCache(clientId?: string) {
  if (clientId) tenantCache.delete(clientId)
  else tenantCache.clear()
}

export async function loadTenantLocale(
  admin: SupabaseClient,
  clientId: string,
  opts: { fresh?: boolean } = {}
): Promise<{ language: AppLocale | null; config: TenantLocaleConfig }> {
  const hit = opts.fresh ? undefined : tenantCache.get(clientId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  let found = await rows(() =>
    admin.from('clients').select('preferred_language, country, currency, timezone').eq('id', clientId).limit(1)
  )
  // Before migration 170 only preferred_language exists.
  if (found === null) {
    found = await rows(() => admin.from('clients').select('preferred_language').eq('id', clientId).limit(1))
  }
  const row = found?.[0]
  const entry: TenantEntry = {
    at: Date.now(),
    language: row ? (asLocale(row.preferred_language) ?? DEFAULT_LOCALE) : null,
    config: row ? normalizeTenantLocale(row) : DEFAULT_TENANT_LOCALE,
  }
  if (found !== null && !process.env.VITEST) {
    if (tenantCache.size > 500) tenantCache.clear()
    tenantCache.set(clientId, entry)
  }
  return entry
}

export async function tenantPreferredLocale(admin: SupabaseClient, clientId: string): Promise<AppLocale> {
  return (await loadTenantLocale(admin, clientId)).language ?? DEFAULT_LOCALE
}

export async function tenantCountry(admin: SupabaseClient, clientId: string): Promise<TenantLocaleConfig['country']> {
  return (await loadTenantLocale(admin, clientId)).config.country
}

export async function tenantCurrency(admin: SupabaseClient, clientId: string): Promise<TenantLocaleConfig['currency']> {
  return (await loadTenantLocale(admin, clientId)).config.currency
}

export async function tenantTimezone(admin: SupabaseClient, clientId: string): Promise<string> {
  return (await loadTenantLocale(admin, clientId)).config.timezone
}

export async function storedManagerUiLocale(admin: SupabaseClient, userId: string): Promise<AppLocale | null> {
  const found = await rows(() =>
    admin.from('organization_users').select('ui_language').eq('user_id', userId).not('ui_language', 'is', null).limit(1)
  )
  return asLocale(found?.[0]?.ui_language)
}

export async function managerUiLocale(admin: SupabaseClient, userId: string, clientId?: string | null): Promise<AppLocale> {
  const stored = await storedManagerUiLocale(admin, userId)
  if (stored) return stored
  return clientId ? tenantPreferredLocale(admin, clientId) : DEFAULT_LOCALE
}

/** Language for tenant-wide manager notifications (clients.manager_phone). */
export async function managerLocaleForClient(admin: SupabaseClient, clientId: string): Promise<AppLocale> {
  const orgs = await rows(() => admin.from('organizations').select('id').eq('client_id', clientId).limit(1))
  const orgId = orgs?.[0]?.id
  if (orgId) {
    const members = await rows(() =>
      admin
        .from('organization_users')
        .select('ui_language')
        .eq('organization_id', orgId)
        .not('ui_language', 'is', null)
        .order('created_at', { ascending: true })
        .limit(1)
    )
    const stored = asLocale(members?.[0]?.ui_language)
    if (stored) return stored
  }
  return tenantPreferredLocale(admin, clientId)
}

export async function storedWorkerLocale(admin: SupabaseClient, workerId: string): Promise<AppLocale | null> {
  const found = await rows(() => admin.from('workers').select('ui_language').eq('id', workerId).limit(1))
  return asLocale(found?.[0]?.ui_language)
}

export async function workerUiLocale(admin: SupabaseClient, workerId: string, clientId?: string | null): Promise<AppLocale> {
  const stored = await storedWorkerLocale(admin, workerId)
  if (stored) return stored
  return clientId ? tenantPreferredLocale(admin, clientId) : DEFAULT_LOCALE
}

/** Stored spellings of one phone number (972…, +972…, 05…, +1…). */
export function phoneVariants(phone: string): string[] {
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.length < 9) return []
  const out = new Set([digits, `+${digits}`])
  if (digits.startsWith('972')) {
    const local = `0${digits.slice(3)}`
    out.add(local)
    out.add(`${local.slice(0, 3)}-${local.slice(3)}`)
  } else if (digits.startsWith('0')) {
    out.add(`972${digits.slice(1)}`)
    out.add(`+972${digits.slice(1)}`)
  } else if (digits.length === 11 && digits.startsWith('1')) out.add(digits.slice(1))
  else if (digits.length === 10) {
    out.add(`1${digits}`)
    out.add(`+1${digits}`)
  }
  return [...out]
}

export async function storedResidentLocale(admin: SupabaseClient, clientId: string, phone: string): Promise<AppLocale | null> {
  const variants = phoneVariants(phone)
  if (!variants.length) return null
  const found = await rows(() =>
    admin
      .from('residents')
      .select('preferred_language')
      .eq('client_id', clientId)
      .in('normalized_phone', variants)
      .is('deleted_at', null)
      .not('preferred_language', 'is', null)
      .limit(1)
  )
  return asLocale(found?.[0]?.preferred_language)
}

export async function storedResidentLocaleById(admin: SupabaseClient, residentId: string): Promise<AppLocale | null> {
  const found = await rows(() => admin.from('residents').select('preferred_language').eq('id', residentId).limit(1))
  return asLocale(found?.[0]?.preferred_language)
}

async function whatsappSessionLocale(admin: SupabaseClient, clientId: string, phone: string): Promise<AppLocale | null> {
  const variants = phoneVariants(phone)
  if (!variants.length) return null
  const found = await rows(() =>
    admin
      .from('sessions')
      .select('preferred_language')
      .eq('client_id', clientId)
      .in('phone_number', variants)
      .not('preferred_language', 'is', null)
      .order('last_activity_at', { ascending: false })
      .limit(1)
  )
  return asLocale(found?.[0]?.preferred_language)
}

export async function residentPreferredLocale(admin: SupabaseClient, clientId: string, phone: string): Promise<AppLocale> {
  return (
    (await storedResidentLocale(admin, clientId, phone)) ??
    (await whatsappSessionLocale(admin, clientId, phone)) ??
    (await tenantPreferredLocale(admin, clientId))
  )
}

export async function residentLocaleById(admin: SupabaseClient, clientId: string, residentId: string, phone?: string | null): Promise<AppLocale> {
  return (
    (await storedResidentLocaleById(admin, residentId)) ??
    (phone ? await whatsappSessionLocale(admin, clientId, phone) : null) ??
    (await tenantPreferredLocale(admin, clientId))
  )
}

/** Resolve whoever owns `phone` inside one tenant: worker, resident, or manager. */
export async function recipientLocaleByPhone(
  admin: SupabaseClient,
  clientId: string,
  phone: string,
  hint?: 'worker' | 'resident' | 'manager'
): Promise<AppLocale> {
  if (hint === 'manager') return managerLocaleForClient(admin, clientId)
  if (hint === 'resident') return residentPreferredLocale(admin, clientId, phone)
  const variants = phoneVariants(phone)
  if (variants.length) {
    const workers = await rows(() =>
      admin.from('workers').select('ui_language').eq('client_id', clientId).in('phone', variants).is('deleted_at', null).limit(1)
    )
    const stored = asLocale(workers?.[0]?.ui_language)
    if (stored) return stored
    if (workers?.length || hint === 'worker') return tenantPreferredLocale(admin, clientId)
    const resident = (await storedResidentLocale(admin, clientId, phone)) ?? (await whatsappSessionLocale(admin, clientId, phone))
    if (resident) return resident
    const client = await rows(() => admin.from('clients').select('manager_phone').eq('id', clientId).limit(1))
    const managerPhone = String(client?.[0]?.manager_phone ?? '').replace(/\D/g, '')
    if (managerPhone && variants.includes(managerPhone)) return managerLocaleForClient(admin, clientId)
  }
  return tenantPreferredLocale(admin, clientId)
}

export async function recipientLocaleByEmail(admin: SupabaseClient, clientId: string, email: string): Promise<AppLocale> {
  const address = email.trim().toLowerCase()
  if (address) {
    const resident = await rows(() =>
      admin.from('residents').select('preferred_language').eq('client_id', clientId).ilike('email', address).is('deleted_at', null).limit(1)
    )
    const r = asLocale(resident?.[0]?.preferred_language)
    if (r) return r
    if (resident?.length) return tenantPreferredLocale(admin, clientId)
    const worker = await rows(() =>
      admin.from('workers').select('ui_language').eq('client_id', clientId).ilike('email', address).is('deleted_at', null).limit(1)
    )
    const w = asLocale(worker?.[0]?.ui_language)
    if (w) return w
    if (worker?.length) return tenantPreferredLocale(admin, clientId)
  }
  return managerLocaleForClient(admin, clientId)
}

/** Persist a resident's choice on their record and their WhatsApp conversation. */
export async function saveResidentLocale(
  admin: SupabaseClient,
  clientId: string,
  target: { residentId?: string | null; phone?: string | null },
  locale: AppLocale,
  opts: { syncWhatsApp?: boolean } = {}
): Promise<void> {
  const variants = phoneVariants(target.phone ?? '')
  try {
    if (target.residentId) {
      await admin.from('residents').update({ preferred_language: locale }).eq('id', target.residentId).eq('client_id', clientId)
    } else if (variants.length) {
      await admin
        .from('residents')
        .update({ preferred_language: locale })
        .eq('client_id', clientId)
        .in('normalized_phone', variants)
        .is('deleted_at', null)
    }
    if (opts.syncWhatsApp && variants.length) {
      const latest = await rows(() =>
        admin
          .from('sessions')
          .select('id')
          .eq('client_id', clientId)
          .in('phone_number', variants)
          .order('last_activity_at', { ascending: false })
          .limit(1)
      )
      if (latest?.[0]?.id) await admin.from('sessions').update({ preferred_language: locale }).eq('id', latest[0].id)
      await admin.from('pending_selections').update({ preferred_language: locale }).eq('client_id', clientId).in('phone_number', variants)
    }
  } catch {
    /* best-effort until migration 169 is applied */
  }
}

export function localeOrDefault(raw: string | null | undefined): AppLocale {
  return normalizeAppLocale(raw)
}

/** One query for a batch of workers. */
export async function workerLocales(admin: SupabaseClient, clientId: string, workerIds: string[]): Promise<Map<string, AppLocale>> {
  const fallback = await tenantPreferredLocale(admin, clientId)
  const out = new Map(workerIds.map((id) => [id, fallback]))
  if (!workerIds.length) return out
  const found = await rows(() => admin.from('workers').select('id, ui_language').in('id', workerIds).not('ui_language', 'is', null))
  for (const r of found ?? []) {
    const l = asLocale(r.ui_language)
    if (l) out.set(r.id, l)
  }
  return out
}

/** Locale per push device (subscription or APNs token row id). Empty map means "use the fallback". */
export async function pushDeviceLocales(
  admin: SupabaseClient,
  clientId: string,
  table: 'push_subscriptions' | 'worker_push_subscriptions' | 'native_push_tokens'
): Promise<Map<string, AppLocale>> {
  const out = new Map<string, AppLocale>()
  const owner = table === 'worker_push_subscriptions' ? 'worker_id' : 'user_id'
  const devices = await rows(() => admin.from(table).select(`id, ${owner}`).eq('client_id', clientId).limit(500))
  const owners = [...new Set((devices ?? []).map((d) => d[owner] as string).filter(Boolean))]
  if (!owners.length) return out
  let byOwner: Map<string, AppLocale>
  if (owner === 'worker_id') byOwner = await workerLocales(admin, clientId, owners)
  else {
    const fallback = await tenantPreferredLocale(admin, clientId)
    byOwner = new Map(owners.map((id) => [id, fallback]))
    const found = await rows(() =>
      admin.from('organization_users').select('user_id, ui_language').in('user_id', owners).not('ui_language', 'is', null)
    )
    for (const r of found ?? []) {
      const l = asLocale(r.ui_language)
      if (l) byOwner.set(r.user_id, l)
    }
  }
  for (const d of devices ?? []) {
    const l = byOwner.get(d[owner])
    if (l && d.id) out.set(d.id, l)
  }
  return out
}

/** One query for a batch of residents. */
export async function residentLocales(admin: SupabaseClient, clientId: string, residentIds: string[]): Promise<Map<string, AppLocale>> {
  const fallback = await tenantPreferredLocale(admin, clientId)
  const out = new Map(residentIds.map((id) => [id, fallback]))
  if (!residentIds.length) return out
  const found = await rows(() =>
    admin.from('residents').select('id, preferred_language').eq('client_id', clientId).in('id', residentIds).not('preferred_language', 'is', null)
  )
  for (const r of found ?? []) {
    const l = asLocale(r.preferred_language)
    if (l) out.set(r.id, l)
  }
  return out
}
