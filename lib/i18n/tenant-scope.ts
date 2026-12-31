import { getTenantDayBounds } from '@/lib/maintenance/maintenance-task-day'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_LOCALE } from './locales'
import { loadTenantLocale } from './recipient-locale'
import { registry, type LocaleState } from './runtime'
import { translatorFor } from './gettext'

const KEY = Symbol.for('bino.i18n.scope')
const g = globalThis as unknown as Record<symbol, AsyncLocalStorage<LocaleState> | undefined>
const scope = (g[KEY] ??= new AsyncLocalStorage<LocaleState>())
registry().scopeState = () => scope.getStore()

/** Run background work for one tenant in that tenant's timezone, currency and default language. */
export async function withTenantScope<T>(admin: SupabaseClient, clientId: string, fn: () => Promise<T>): Promise<T> {
  const { language, config } = await loadTenantLocale(admin, clientId)
  const locale = language ?? DEFAULT_LOCALE
  return scope.run({ locale, tenant: config, t: translatorFor(locale) }, fn)
}

/** Tenant-local day bounds for US tenants; null keeps the existing server-day behavior in Israel. */
export async function regionalDayBounds(admin: SupabaseClient, clientId: string): Promise<{ start: string; end: string } | null> {
  const { config } = await loadTenantLocale(admin, clientId)
  if (config.country === 'IL') return null
  const { startIso, endIso } = getTenantDayBounds(new Date(), config.timezone)
  return { start: startIso, end: endIso }
}
