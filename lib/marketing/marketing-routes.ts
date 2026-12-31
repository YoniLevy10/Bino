import type { AppLocale } from '@/lib/i18n/locales'

const PREFIXED = ['en', 'fr', 'es', 'ru'] as const
const SHARED = ['contact', 'terms', 'privacy'] as const

export function marketingHome(locale: AppLocale): string {
  return locale === 'he' ? '/' : `/${locale}`
}

/** Link from a marketing page that keeps the visitor's language. */
export function marketingHref(locale: AppLocale, path: string): string {
  if (locale === 'he') return path
  if (path === '/') return `/${locale}`
  if ((SHARED as readonly string[]).includes(path.slice(1))) return `/${locale}${path}`
  return `${path}?lang=${locale}`
}

/** Long-form guides exist for Israel (he) and the US (en). */
export function marketingGuidesHref(locale: AppLocale): string | null {
  return locale === 'he' ? '/guides' : locale === 'en' ? '/en/guides' : null
}

export function marketingAlternates(origin: string, sub = ''): Record<string, string> {
  return {
    he: `${origin}/${sub}`,
    ...Object.fromEntries(PREFIXED.map((l) => [l, `${origin}/${l}${sub ? `/${sub}` : ''}`])),
    'x-default': `${origin}/${sub}`,
  }
}

/** Target when switching language on a pinned marketing URL; null for cookie-routed pages. */
export function marketingSwitchTarget(pathname: string, next: AppLocale): string | null {
  const m = /^\/(en|fr|es|ru)(?:\/(.*))?$/.exec(pathname)
  if (m) {
    const sub = m[2] ?? ''
    if ((SHARED as readonly string[]).includes(sub)) return next === 'he' ? `/${sub}` : `/${next}/${sub}`
    if (sub.startsWith('guides')) return marketingGuidesHref(next) ?? marketingHome(next)
    return marketingHome(next)
  }
  if (pathname === '/' || pathname === '/landing') return marketingHome(next)
  if (pathname === '/guides' || pathname.startsWith('/guides/')) return marketingGuidesHref(next) ?? marketingHome(next)
  return null
}
