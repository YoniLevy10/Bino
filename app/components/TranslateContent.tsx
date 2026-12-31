'use client'

import { useState } from 'react'
import { readClientLocale } from '@/lib/i18n/client-locale'
import { contentNeedsTranslation } from '@/lib/i18n/locales'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'

type Props = { parts: (string | null | undefined)[]; signToken?: string }

/** Shows a translation of user-written content under the original, on request. */
export function TranslateContent({ parts, signToken }: Props) {
  const locale = readClientLocale()
  const text = parts.map((p) => p?.trim()).filter(Boolean).join('\n\n').slice(0, 6000)
  const [result, setResult] = useState<{ source: string; translation: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!contentNeedsTranslation(text, locale)) return null
  const shown = result?.source === text ? result.translation : ''

  async function toggle() {
    if (shown) return setResult(null)
    setBusy(true)
    setError('')
    try {
      const res = await fetchWithTimeout('/api/public/i18n/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signToken ? { locale, signToken } : { locale, text }),
      }, 25_000)
      const json = (await res.json().catch(() => ({}))) as { translation?: string; error?: string }
      if (!res.ok || !json.translation) setError(json.error || 'שגיאת תרגום')
      else setResult({ source: text, translation: json.translation })
    } catch {
      setError('שגיאת תרגום')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ margin: '6px 0 10px' }} data-testid="translate-content">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        aria-expanded={Boolean(shown)}
        style={{ background: 'none', border: 0, padding: '6px 0', minHeight: 32, color: '#1d4ed8', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
      >
        {busy ? 'מתרגם…' : shown ? 'הסתרת תרגום' : 'תרגם לשפה שלי'}
      </button>
      {shown ? (
        <p translate="no" lang={locale} style={{ margin: '4px 0 0', padding: '10px 12px', borderRadius: 8, background: 'rgba(37,99,235,0.07)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
          {shown}
        </p>
      ) : null}
      {error ? <p role="alert" style={{ margin: 0, fontSize: 13, color: '#b91c1c' }}>{error}</p> : null}
    </div>
  )
}
