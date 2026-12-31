'use client'
import { marketingSwitchTarget } from '@/lib/marketing/marketing-routes'

import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { APP_LOCALES, LOCALE_LABELS, type AppLocale } from '@/lib/i18n/locales'
import { readClientLocale, writeLocaleCookie } from '@/lib/i18n/client-locale'
import { translate } from '@/lib/i18n/messages'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { normalizeWorkerToken, readWorkerToken } from '@/lib/worker/worker-portal-storage'

type Props = { compact?: boolean }

function scopeFor(pathname: string): 'manager' | 'resident' | 'worker' | 'guest' {
  if (marketingSwitchTarget(pathname, 'he')) return 'guest'
  if (pathname === '/worker' || pathname.startsWith('/worker/')) return 'worker'
  if (pathname.startsWith('/resident')) return 'resident'
  if (/^\/(report|intake|asset|pay|vaad-pay|login|signup|worker-login|auth|contact|terms|privacy|landing|guides|developers|savings-report)/.test(pathname)) return 'guest'
  return 'manager'
}

export async function switchLocale(next: AppLocale, pathname: string) {
  const scope = scopeFor(pathname)
  const workerToken = scope === 'worker' ? (normalizeWorkerToken(new URLSearchParams(window.location.search).get('token')) ?? readWorkerToken()) : null
  writeLocaleCookie(next)
  try {
    await fetchWithTimeout('/api/public/i18n/locale', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locale: next, scope, workerToken }),
    })
  } catch {
    /* the cookie already holds the choice */
  }
  const target = marketingSwitchTarget(pathname, next)
  if (target) {
    window.location.assign(target)
    return
  }
  const url = new URL(window.location.href)
  url.searchParams.delete('lang')
  window.location.replace(url.toString())
}

export function LanguageSwitcher({ compact = false }: Props) {
  const locale = readClientLocale()
  const pathname = usePathname() ?? ''
  const [busy, setBusy] = useState(false)

  return (
    <label
      translate="no"
      data-testid="language-switcher"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: compact ? 12 : 13, fontWeight: 600 }}
    >
      {compact ? null : <span>{translate(locale, 'language.label')}</span>}
      <select
        aria-label={translate(locale, 'language.switchAria')}
        value={locale}
        disabled={busy}
        onChange={(e) => {
          setBusy(true)
          void switchLocale(e.target.value as AppLocale, pathname)
        }}
        style={{ minHeight: 36, width: '100%', borderRadius: 8, border: '1px solid #cbd5e1', paddingBlock: 4, backgroundColor: '#fff', color: '#0f172a', font: 'inherit', cursor: 'pointer' }}
      >
        {APP_LOCALES.map((code) => (
          <option key={code} value={code} lang={code} translate="no">
            {LOCALE_LABELS[code]}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Switcher row for standalone pages (public forms, auth) that have no app shell. */
export function PageLanguageBar({ center = false }: { center?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: center ? 'center' : 'flex-end', padding: center ? '0 0 12px' : '10px 16px 0', position: 'relative', zIndex: 2 }}>
      <LanguageSwitcher compact />
    </div>
  )
}
