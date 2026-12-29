'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { ResidentReportGuide, wasResidentGuideSeen } from '@/app/components/onboarding/ResidentReportGuide'
import { useTenantProjectsList } from '@/lib/hooks/use-projects-list'
import { getClientPublicOrigin } from '@/lib/shared/public-origin'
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
  const guideEligible = Boolean(hint?.showBanner && hint.hasProjects !== false) && !dismissed
  const { clientId, projects, isLoading, error } = useTenantProjectsList({ enabled: guideEligible, activeOnly: true })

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

  if (guideEligible) {
    if (isLoading || (!clientId && !error)) return null
    const scope = clientId || undefined
    const forced = new URLSearchParams(window.location.search).get('guide') === '1'
    if (!forced && wasResidentGuideSeen(scope)) return null
    // With several buildings the actions lead to the QR page to pick one.
    const only = projects.length === 1 ? projects[0] : null
    const link =
      only?.project_code && clientId
        ? `${getClientPublicOrigin()}/report?project=${encodeURIComponent(only.project_code)}&client=${encodeURIComponent(clientId)}`
        : undefined
    return <ResidentReportGuide reportLink={link} buildingName={only?.name} scope={scope} onClose={() => setDismissed(true)} />
  }

  const needsBuilding = hint.hasProjects === false

  return (
    <aside
      role="status"
      style={{
        margin: '0 auto 16px',
        maxWidth: 1400,
        padding: '0 clamp(16px, 4vw, 40px)',
        boxSizing: 'border-box',
      }}
    >
      {needsBuilding ? (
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
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>
            הוסיפו כתובת בניין כדי לקבל קישור דיווח לדיירים.
          </p>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Link href="/setup" style={{ fontSize: 14, fontWeight: 600, color: theme.colors.primary }}>
              הוספת בניין
            </Link>
            <button type="button" onClick={() => setDismissed(true)} style={dismissStyle}>
              סגור
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  )
}

const dismissStyle = {
  border: 0,
  background: 'transparent',
  color: theme.colors.textMuted,
  cursor: 'pointer',
  fontSize: 13,
  padding: 0,
}
