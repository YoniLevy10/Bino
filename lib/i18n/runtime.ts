/**
 * Isomorphic access to the active UI locale and its translator.
 * Browser: one process-wide state installed before hydration.
 * Server: per-request state attached to Next's request store.
 */
import { DEFAULT_LOCALE, LOCALE_COOKIE, intlLocale, isAppLocale, type AppLocale } from './locales'
import { DEFAULT_TENANT_LOCALE, type TenantLocaleConfig } from './tenant-locale'
import { createTranslator, translateHtml, type Catalog, type Translator } from './translator'

export type LocaleState = { locale: AppLocale; tenant: TenantLocaleConfig; t: Translator | null }

type Registry = {
  client: LocaleState | null
  translators: Partial<Record<AppLocale, Translator>>
  /** Server-only: derive state for the current request. */
  serverState?: () => LocaleState | null
  /** Server-only: translator for any locale. */
  loadTranslator?: (locale: AppLocale) => Translator | null
  /** Server-only: tenant scope for background work. */
  scopeState?: () => LocaleState | undefined
  /** Server-only: path of the current request. */
  pathname?: () => string
}

const KEY = Symbol.for('bino.i18n.registry')
const g = globalThis as unknown as Record<symbol, Registry | undefined>

export function registry(): Registry {
  return (g[KEY] ??= { client: null, translators: {} })
}

export function installCatalog(locale: AppLocale, catalog: Catalog): Translator {
  const reg = registry()
  return (reg.translators[locale] ??= createTranslator(catalog))
}

export function setClientState(locale: AppLocale, tenant: TenantLocaleConfig = DEFAULT_TENANT_LOCALE) {
  const reg = registry()
  reg.client = { locale, tenant, t: reg.translators[locale] ?? null }
}

export function currentState(): LocaleState | null {
  const reg = registry()
  if (typeof window !== 'undefined') return reg.client
  return reg.scopeState?.() ?? reg.serverState?.() ?? null
}

export function getRuntimeLocale(): AppLocale {
  return currentState()?.locale ?? DEFAULT_LOCALE
}

export function getRuntimeTenant(): TenantLocaleConfig {
  return currentState()?.tenant ?? DEFAULT_TENANT_LOCALE
}

/** Intl tag for the active UI locale. */
export function uiIntlLocale(): string {
  return intlLocale(getRuntimeLocale())
}

export function uiDir(): 'rtl' | 'ltr' {
  return getRuntimeLocale() === 'he' ? 'rtl' : 'ltr'
}

const SHEKEL = /₪|ש["״]ח|(?<![\u05d0-\u05ea])שח(?![\u05d0-\u05ea])|שקלים|שקל(?![\u05d0-\u05ea])/g
const SHEKEL_OUT = /₪|\bNIS\b|\bILS\b|\bshekels?\b|\bsicles?\b|\bsé?quels?\b|\bsheqels?\b|шекел(?:ей|я|ь|и|ях)?|шек\./gi

/** Replace shekel markers with dollars for USD tenants. */
export function applyCurrency(text: string, currency: string): string {
  if (currency !== 'USD') return text
  return text.replace(SHEKEL, '$').replace(SHEKEL_OUT, '$')
}

const US_COPY: [RegExp, string][] = [
  [/05X-XXX-XXXX, 05XXXXXXXX, \+972\.\.\. או 972\.\.\./g, '(555) 123-4567 או +1 555 123 4567'],
  [/05X-XXX-XXXX או 972(\.\.\.|XXXXXXXXX)/g, '(555) 123-4567 או +1 555 123 4567'],
  [/05xxxxxxxx או 9725xxxxxxxx|972501234567 או 050-1234567/g, '+1 555 123 4567'],
  [/05… \/ \+972…/g, '+1 555 123 4567'],
  [/05X-XXX-XXXX|05xxxxxxxx|050-?1234567|050-0000000|05x…/g, '(555) 123-4567'],
]

/** Swap Israeli phone examples for US ones. */
export function applyRegion(text: string, country: string): string {
  if (country !== 'US' || !text.includes('05')) return text
  let out = text
  for (const [re, to] of US_COPY) out = out.replace(re, to)
  return out
}

/** BINO's own plans and add-ons are billed in shekels, so their prices keep the real currency. */
const PLATFORM_PRICING = /^\/(billing|addons|superadmin|admin)(\/|$)/
export function isPlatformPricingPage(): boolean {
  const path = typeof window !== 'undefined' ? window.location?.pathname ?? '' : registry().pathname?.() ?? ''
  return PLATFORM_PRICING.test(path)
}

export function localizeWith(state: LocaleState | null, text: string): string {
  if (!state || !text) return text
  const source = applyRegion(text, state.tenant.country)
  const out = state.t ? state.t(source) : source
  return state.tenant.currency === 'USD' && !isPlatformPricingPage() ? applyCurrency(out, 'USD') : out
}

/** Translate a canonical Hebrew string into the active UI locale. */
export function tx(source: string): string {
  return localizeWith(currentState(), source)
}

export function txHtml(html: string): string {
  const state = currentState()
  if (!state || (!state.t && state.tenant.currency !== 'USD')) return html
  return translateHtml(html, (s) => localizeWith(state, s), state.locale)
}

export function readLocaleCookie(cookieHeader: string | null | undefined): AppLocale | null {
  const m = cookieHeader ? new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]+)`).exec(cookieHeader) : null
  return m && isAppLocale(m[1]) ? m[1] : null
}

/** Translate into an explicit locale when its catalog is available in this runtime. */
export function translateIn(locale: AppLocale, text: string): string {
  if (locale === 'he' || !text) return text
  const reg = registry()
  const t = reg.translators[locale] ?? reg.loadTranslator?.(locale)
  return t ? t(text) : text
}

/** Timezone of the active tenant (request or background job). */
export function uiTimeZone(): string {
  return getRuntimeTenant().timezone
}

export function uiCountry(): 'IL' | 'US' {
  return getRuntimeTenant().country
}
