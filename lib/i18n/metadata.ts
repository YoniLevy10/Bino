import { marketingAlternates } from '@/lib/marketing/marketing-routes'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'
import { currentPathname, marketingLocaleForPath } from './server-runtime'
import type { Metadata } from 'next'
import { translateSource } from './gettext'
import type { AppLocale } from './locales'
import { resolveRequestLocale } from './request-locale'

/* eslint-disable @typescript-eslint/no-explicit-any */
function deep(value: any, locale: AppLocale): any {
  if (typeof value === 'string') return translateSource(locale, value)
  if (Array.isArray(value)) return value.map((v) => deep(v, locale))
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'locale' && v === 'he_IL' ? (locale === 'en' ? 'en_US' : locale) : deep(v, locale)]))
  }
  return value
}

export function manifestFor(locale: AppLocale, app: 'main' | 'worker' | 'superadmin' = 'main'): string {
  if (locale === 'he') return app === 'main' ? '/manifest.json' : `/manifest.${app}.json`
  return `/api/public/i18n/manifest/${locale}${app === 'main' ? '' : `?app=${app}`}`
}

/** Build a `generateMetadata` that follows the request locale. */
export function localizedMetadata(meta: Metadata) {
  return async function generateMetadata(): Promise<Metadata> {
    const { locale } = await resolveRequestLocale()
    if (locale === 'he') return meta
    const out = deep(meta, locale) as Metadata
    if (meta.manifest === '/manifest.json') out.manifest = manifestFor(locale)
    if (meta.manifest === '/manifest.superadmin.json') out.manifest = manifestFor(locale, 'superadmin')
    if (meta.manifest === '/manifest.worker.json') out.manifest = manifestFor(locale, 'worker')
    return out
  }
}

/** Same as localizedMetadata, plus hreflang and a per-locale canonical for prefixed marketing pages. */
export function localizedMarketingMetadata(meta: Metadata, sub: string) {
  const inner = localizedMetadata(meta)
  return async function generateMetadata(): Promise<Metadata> {
    const [{ locale }, out] = await Promise.all([resolveRequestLocale(), inner()])
    const origin = getMarketingSiteOrigin()
    const pinned = marketingLocaleForPath(currentPathname())
    const canonical = `${origin}${pinned && pinned !== 'he' ? `/${locale}` : ''}/${sub}`
    return {
      ...out,
      alternates: { canonical, languages: marketingAlternates(origin, sub) },
      ...(out.openGraph ? { openGraph: { ...out.openGraph, url: canonical } } : {}),
    }
  }
}
