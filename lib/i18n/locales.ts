export const APP_LOCALES = ['he', 'en', 'fr', 'es', 'ru'] as const

export type AppLocale = (typeof APP_LOCALES)[number]

export const DEFAULT_LOCALE: AppLocale = 'he'

export const LOCALE_COOKIE = 'BINO_LOCALE'
/** Marks a locale cookie that was derived automatically, so a stored or tenant preference may replace it. */
export const LOCALE_AUTO_COOKIE = 'BINO_LOCALE_AUTO'

export const LOCALE_HEADER = 'x-bino-locale'

export const LOCALE_LABELS: Record<AppLocale, string> = {
  he: 'עברית',
  en: 'English',
  fr: 'Français',
  es: 'Español',
  ru: 'Русский',
}

export const INTL_LOCALES: Record<AppLocale, string> = {
  he: 'he-IL',
  en: 'en-US',
  fr: 'fr-FR',
  es: 'es-US',
  ru: 'ru-RU',
}

export function isAppLocale(value: string | null | undefined): value is AppLocale {
  return Boolean(value && (APP_LOCALES as readonly string[]).includes(value))
}

export function normalizeAppLocale(raw: string | null | undefined): AppLocale {
  if (!raw) return DEFAULT_LOCALE
  const trimmed = raw.trim().toLowerCase()
  if (isAppLocale(trimmed)) return trimmed
  const base = trimmed.split('-')[0]
  if (isAppLocale(base)) return base
  return DEFAULT_LOCALE
}

export function dirForLocale(locale: AppLocale): 'rtl' | 'ltr' {
  return locale === 'he' ? 'rtl' : 'ltr'
}

export function intlLocale(locale: AppLocale): string {
  return INTL_LOCALES[locale]
}

/** Parse Accept-Language and return the first supported app locale. */
export function localeFromAcceptLanguage(header: string | null | undefined): AppLocale | null {
  if (!header?.trim()) return null
  const parts = header.split(',').map((part) => {
    const [tag, ...params] = part.trim().split(';')
    const q = params.find((p) => p.trim().startsWith('q='))
    const quality = q ? Number(q.trim().slice(2)) : 1
    return { tag: tag.trim().toLowerCase(), quality: Number.isFinite(quality) ? quality : 0 }
  })
  parts.sort((a, b) => b.quality - a.quality)
  for (const { tag } of parts) {
    if (!tag || tag === '*') continue
    const base = tag.split('-')[0]
    if (isAppLocale(tag)) return tag
    if (isAppLocale(base)) return base
  }
  return null
}

export function resolveAppLocale(input: {
  explicit?: string | null
  cookie?: string | null
  tenant?: string | null
  acceptLanguage?: string | null
}): AppLocale {
  if (isAppLocale(input.explicit?.trim().toLowerCase())) {
    return input.explicit!.trim().toLowerCase() as AppLocale
  }
  const cookie = input.cookie?.trim().toLowerCase()
  if (isAppLocale(cookie)) return cookie
  const tenant = input.tenant?.trim().toLowerCase()
  if (isAppLocale(tenant)) return tenant
  const fromHeader = localeFromAcceptLanguage(input.acceptLanguage)
  if (fromHeader) return fromHeader
  return DEFAULT_LOCALE
}

/** True when user content is likely written in a different language than the viewer's. */
export function contentNeedsTranslation(text: string | null | undefined, locale: AppLocale): boolean {
  if (!text) return false
  const he = /[\u05d0-\u05ea]{2,}/.test(text)
  const ru = /[\u0400-\u04ff]{3,}/.test(text)
  const ar = /[\u0600-\u06ff]{3,}/.test(text)
  const latin = /[A-Za-zÀ-ÿ]{3,}/.test(text)
  if (locale === 'he') return latin || ru || ar
  if (locale === 'ru') return he || latin || ar
  return he || ru || ar || latin
}
