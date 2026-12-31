import { LOCALE_AUTO_COOKIE, LOCALE_COOKIE, normalizeAppLocale, type AppLocale } from './locales'
import { currentState, readLocaleCookie } from './runtime'

export function readClientLocale(): AppLocale {
  const state = currentState()
  if (state) return state.locale
  if (typeof document === 'undefined') return 'he'
  return readLocaleCookie(document.cookie) ?? normalizeAppLocale(document.documentElement.lang)
}

export function writeLocaleCookie(locale: AppLocale, auto = false) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
  document.cookie = `${LOCALE_AUTO_COOKIE}=${auto ? '1' : ''}; Path=/; Max-Age=${auto ? 31536000 : 0}; SameSite=Lax${secure}`
}

/**
 * Leave a sign-in screen. The root layout resolves language and tenant region
 * once per document, so reload unless the user already chose a language.
 */
export function navigateAfterSignIn(router: { replace: (href: string) => void; refresh: () => void }, href: string) {
  const chosen = readLocaleCookie(document.cookie) && !document.cookie.includes(`${LOCALE_AUTO_COOKIE}=1`)
  if (chosen && !document.cookie.includes('BINO_TENANT=')) {
    router.replace(href)
    router.refresh()
    return
  }
  window.location.replace(href)
}
