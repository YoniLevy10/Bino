/**
 * Per-request locale state for server rendering. Next keeps one store object
 * per request in a global AsyncLocalStorage; we hang the locale off it so the
 * JSX runtime can read it synchronously in both RSC and SSR.
 */
import { translatorFor } from './gettext'
import { isAppLocale, resolveAppLocale, type AppLocale } from './locales'
import { readLocaleCookie, registry, type LocaleState } from './runtime'
import { DEFAULT_TENANT_LOCALE, decodeTenantCookie, TENANT_COOKIE, type TenantLocaleConfig } from './tenant-locale'

type Store = { type?: string; url?: { pathname?: string }; headers?: { get?: (k: string) => string | null } }
type Als = { getStore?: () => Store | undefined }

const STATES = Symbol.for('bino.i18n.states')
const g = globalThis as unknown as Record<symbol, unknown>
const states = (g[STATES] ??= new WeakMap<object, LocaleState>()) as WeakMap<object, LocaleState>

let als: Als | undefined
export function requestStore(): Store | undefined {
  if (!als) {
    const sym = Object.getOwnPropertySymbols(globalThis).find((s) => s.description?.startsWith('@next/work-unit-async-storage@'))
    if (sym) als = g[sym] as Als
  }
  return als?.getStore?.()
}

export function currentPathname(): string {
  return requestStore()?.url?.pathname ?? ''
}

/** Marketing URLs pin their own language. */
export function marketingLocaleForPath(pathname: string): AppLocale | null {
  if (pathname === '/' || pathname === '/landing' || pathname.startsWith('/landing/') || pathname === '/guides' || pathname.startsWith('/guides/')) return 'he'
  const m = /^\/(en|fr|es|ru)(\/|$)/.exec(pathname)
  return m && isAppLocale(m[1]) ? m[1] : null
}

export function bindRequestState(locale: AppLocale, tenant: TenantLocaleConfig = DEFAULT_TENANT_LOCALE): LocaleState {
  const state: LocaleState = { locale, tenant, t: translatorFor(locale) }
  const store = requestStore()
  if (store) states.set(store, state)
  return state
}

export function boundRequestState(): LocaleState | null {
  const store = requestStore()
  return (store && states.get(store)) || null
}

registry().pathname = currentPathname

registry().serverState = () => {
  const store = requestStore()
  if (!store || store.type !== 'request') return null
  const bound = states.get(store)
  if (bound) return bound
  // A page can render before the root layout finished resolving; derive from the request.
  const header = store.headers?.get?.('cookie') ?? ''
  const pinned = marketingLocaleForPath(store.url?.pathname ?? '')
  if (pinned) return { locale: pinned, tenant: DEFAULT_TENANT_LOCALE, t: translatorFor(pinned) }
  const locale = readLocaleCookie(header) ?? resolveAppLocale({ acceptLanguage: store.headers?.get?.('accept-language') })
  const raw = new RegExp(`(?:^|;\\s*)${TENANT_COOKIE}=([^;]+)`).exec(header)?.[1]
  return { locale, tenant: decodeTenantCookie(raw) ?? DEFAULT_TENANT_LOCALE, t: translatorFor(locale) }
}
