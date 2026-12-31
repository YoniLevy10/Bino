'use client'

import { useEffect, type ReactNode } from 'react'
import { dirForLocale, type AppLocale } from '@/lib/i18n/locales'
import { writeLocaleCookie } from '@/lib/i18n/client-locale'
import { installCatalog, registry, setClientState, tx } from '@/lib/i18n/runtime'
import type { Catalog } from '@/lib/i18n/translator'
import { TENANT_COOKIE, encodeTenantCookie, type TenantLocaleConfig } from '@/lib/i18n/tenant-locale'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { normalizeWorkerToken, readWorkerToken } from '@/lib/worker/worker-portal-storage'

type Props = { locale: AppLocale; tenant: TenantLocaleConfig; persistCookie: boolean; autoCookie?: boolean; children: ReactNode }

let installed: string | null = null

function install(locale: AppLocale, tenant: TenantLocaleConfig) {
  if (typeof window === 'undefined' || installed) return
  installed = `${locale}|${encodeTenantCookie(tenant)}`
  const payload = (window as unknown as { __BINO_I18N__?: { locale: AppLocale; dict: Catalog } }).__BINO_I18N__
  if (payload?.locale === locale) installCatalog(locale, payload.dict)
  setClientState(locale, tenant)
  if (locale !== 'he' || tenant.currency === 'USD' || tenant.country !== 'IL') {
    const { confirm, alert, prompt } = window
    window.confirm = (m?: string) => confirm.call(window, m == null ? m : tx(String(m)))
    window.alert = (m?: unknown) => alert.call(window, m == null ? m : tx(String(m)))
    window.prompt = (m?: string, d?: string) => prompt.call(window, m == null ? m : tx(String(m)), d)
  }
}

/** Installs the active locale before any child renders and keeps <html> aligned. */
export function LocaleDocumentSync({ locale, tenant, persistCookie, autoCookie = false, children }: Props) {
  install(locale, tenant)

  useEffect(() => {
    // A client-side refresh resolved a different language or region: reload so the catalog matches.
    if (installed !== `${locale}|${encodeTenantCookie(tenant)}`) {
      window.location.reload()
      return
    }
    const dir = dirForLocale(locale)
    document.documentElement.lang = locale
    document.documentElement.dir = dir
    document.body.dir = dir

    const { pathname, search } = window.location
    const isWorker = pathname === '/worker' || pathname.startsWith('/worker/')
    const token = isWorker ? (normalizeWorkerToken(new URLSearchParams(search).get('token')) ?? readWorkerToken()) : null
    if (token && !sessionStorage.getItem('bino_i18n_worker')) {
      sessionStorage.setItem('bino_i18n_worker', '1')
      void fetchWithTimeout('/api/public/i18n/locale', { headers: { 'x-worker-token': token } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { locale?: AppLocale; tenant?: TenantLocaleConfig } | null) => {
          if (!d) return
          if ((d.locale && d.locale !== locale) || (d.tenant && encodeTenantCookie(d.tenant) !== encodeTenantCookie(registry().client?.tenant ?? tenant))) {
            window.location.reload()
          }
        })
        .catch(() => {})
      return
    }
    if (persistCookie) writeLocaleCookie(locale, autoCookie)
    if (!isWorker && (tenant.country !== 'IL' || document.cookie.includes(TENANT_COOKIE))) {
      document.cookie = `${TENANT_COOKIE}=${encodeURIComponent(encodeTenantCookie(tenant))}; Path=/; Max-Age=2592000; SameSite=Lax`
    }
  }, [locale, persistCookie, autoCookie, tenant])

  return <>{children}</>
}
