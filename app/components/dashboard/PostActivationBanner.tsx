'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { theme } from '@/app/components/ui/theme'

type Hint = {
  showBanner: boolean
  recentlyActivated: boolean
  whatsappBound: boolean
  hasProjects?: boolean
}

export function PostActivationBanner() {
  const [hint, setHint] = useState<Hint | null>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchWithTimeout('/api/client/activation-hint')
      .then(async (res) => {
        const json = (await res.json()) as Hint
        if (!cancelled && res.ok) setHint(json)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!hint?.showBanner || dismissed) return null

  const needsBuilding = hint.hasProjects === false
  const message = needsBuilding
    ? 'הוסיפו כתובת בניין כדי לקבל קישור דיווח לדיירים.'
    : 'העתיקו את קישור הדיווח ושלחו אותו לדיירים. אפשר להתחיל בלי עובדים ובלי WhatsApp.'
  const href = needsBuilding ? '/setup' : '/qr'
  const cta = needsBuilding ? 'הוספת בניין' : 'קישורי דיווח'

  return (
    <aside
      role="status"
      style={{
        margin: '0 auto 16px',
        maxWidth: 1400,
        padding: '0 40px',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '14px 18px',
          borderRadius: theme.radius.lg,
          border: `1px solid ${theme.colors.border}`,
          background: theme.colors.mutedSurface,
        }}
      >
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{message}</p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Link
            href={href}
            style={{ fontSize: 14, fontWeight: 600, color: theme.colors.primary }}
          >
            {cta}
          </Link>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            style={{
              border: 0,
              background: 'transparent',
              color: theme.colors.textMuted,
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            סגור
          </button>
        </div>
      </div>
    </aside>
  )
}
