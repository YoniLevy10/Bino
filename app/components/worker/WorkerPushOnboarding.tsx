'use client'

import { useCallback, useEffect, useState } from 'react'
import { theme } from '../ui'
import { toast } from '@/lib/errors/error-handler'
import {
  isWorkerPushFullyEnabled,
  isWorkerPushSupported,
  subscribeWorkerPush,
} from '@/lib/worker/worker-push-client'
import { isBinoIosShell } from '@/lib/native-shell'

const PUSH_BANNER_DISMISS_KEY = 'bino_worker_push_banner_dismissed'
const BANNER_AUTO_DISMISS_MS = 10_000

type WorkerPushOnboardingProps = {
  token: string
  colors?: typeof theme.colors
  openTicketCount?: number
  onEnabled?: () => void
}

/**
 * Compact prompt — hidden once the worker enables push notifications.
 */
export function WorkerPushOnboarding({
  token,
  colors = theme.colors,
  openTicketCount = 0,
  onEnabled,
}: WorkerPushOnboardingProps) {
  const [visible, setVisible] = useState(false)
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(true)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    try {
      if (sessionStorage.getItem(PUSH_BANNER_DISMISS_KEY) === '1') setDismissed(true)
    } catch {
      // Private mode can block sessionStorage; the banner still hides for this view.
    }
  }, [])

  const dismissBanner = useCallback(() => {
    try {
      sessionStorage.setItem(PUSH_BANNER_DISMISS_KEY, '1')
    } catch {
      // Ignore storage failures and still hide for this view.
    }
    setDismissed(true)
  }, [])

  const refreshState = useCallback(async () => {
    if (isBinoIosShell()) {
      setVisible(false)
      setChecking(false)
      return
    }
    setChecking(true)
    try {
      const enabled = await isWorkerPushFullyEnabled()
      if (enabled) {
        setVisible(false)
        onEnabled?.()
        return
      }
      setVisible(true)
    } finally {
      setChecking(false)
    }
  }, [onEnabled])

  useEffect(() => {
    void refreshState()
  }, [refreshState, token])

  useEffect(() => {
    if (checking || !visible || dismissed || loading) return
    const timer = window.setTimeout(dismissBanner, BANNER_AUTO_DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [checking, visible, dismissed, loading, dismissBanner])

  async function enable() {
    setLoading(true)
    try {
      const result = await subscribeWorkerPush(token)
      if (!result.ok) {
        toast.error(result.error || 'הפעלה נכשלה')
        return
      }
      toast.success('התראות על תקלות חדשות הופעלו')
      setVisible(false)
      onEnabled?.()
    } finally {
      setLoading(false)
    }
  }

  if (isBinoIosShell() || checking || !visible || dismissed) return null

  const unsupported = !isWorkerPushSupported()
  const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied'

  return (
    <div
      className="lg-glass worker-push-onboarding"
      style={{
        margin: 0,
        padding: '12px',
        borderRadius: 18,
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        direction: 'rtl',
        display: 'grid',
        gridTemplateColumns: unsupported || denied ? '38px minmax(0, 1fr) auto' : '38px minmax(0, 1fr) auto',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 38,
          height: 38,
          borderRadius: 13,
          display: 'grid',
          placeItems: 'center',
          background: colors.primaryMuted,
          color: colors.primary,
        }}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M10 21h4" />
        </svg>
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: '14px', color: colors.textPrimary, marginBottom: '3px' }}>
          קבלו התראה על תקלות חדשות
        </div>
        <p style={{ fontSize: '13px', color: colors.textSecondary, margin: 0, lineHeight: 1.4 }}>
          {unsupported
            ? 'הוסיפו את האפליקציה למסך הבית (Android: תפריט → הוסף / iPhone: שיתוף → למסך הבית), ואז הפעילו התראות.'
            : denied
              ? 'ההתראות חסומות. פתחו הגדרות הדפדפן / האפליקציה והפעילו התראות עבור «אזור עובד».'
              : `בכל תקלה חדשה ובכל שיבוץ תקבלו הודעה${openTicketCount > 0 ? ' + מספר על האייקון' : ''} — גם כשהאפליקציה סגורה.`}
        </p>
      </div>
      {!unsupported && !denied ? (
        <button
          type="button"
          className="lg-btn-primary"
          onClick={() => void enable()}
          disabled={loading}
          style={{
            width: 'auto',
            flexShrink: 0,
            padding: '10px 12px',
            borderRadius: 14,
            border: 'none',
            fontWeight: 800,
            fontSize: '14px',
            cursor: loading ? 'wait' : 'pointer',
            minHeight: 44,
            whiteSpace: 'nowrap',
          }}
        >
          {loading ? 'מפעיל…' : 'הפעל התראות'}
        </button>
      ) : (
        <button
          type="button"
          aria-label="הסתר"
          onClick={dismissBanner}
          style={{
            width: 44,
            height: 44,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
            borderRadius: 10,
            border: 'none',
            background: 'transparent',
            color: colors.textPrimary,
            fontSize: 22,
            fontWeight: 500,
            lineHeight: 1,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

/** Background sync of push subscription when permission already granted. */
export function WorkerPushSync({ token, onEnabled }: { token: string; onEnabled?: () => void }) {
  useEffect(() => {
    if (!token) return
    void (async () => {
      const { syncWorkerPushIfGranted } = await import('@/lib/worker/worker-push-client')
      const ok = await syncWorkerPushIfGranted(token)
      if (ok) onEnabled?.()
    })()
  }, [token, onEnabled])
  return null
}
