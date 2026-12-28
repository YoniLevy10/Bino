'use client'

import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { theme } from './ui'
import { toast } from '@/lib/errors/error-handler'
import {
  clearManagerPushAlerts,
  getManagerPushBlockedReason,
  isManagerPushFullyEnabled,
  isManagerPushSupported,
  subscribeManagerPush,
  syncManagerPushIfGranted,
} from '@/lib/manager-push-client'
import { isBinoIosShell } from '@/lib/native-shell'

const PUSH_BANNER_DISMISS_KEY = 'bino_manager_push_banner_dismissed'
/** Hide the prompt when it is ignored, until the next visit (sessionStorage). */
const BANNER_AUTO_DISMISS_MS = 20_000

function shouldSkipManagerPushUi(pathname: string | null): boolean {
  if (!pathname) return true
  return (
    pathname.startsWith('/worker') ||
    pathname.startsWith('/superadmin') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/worker-login') ||
    pathname.startsWith('/vaad-pay') ||
    pathname.startsWith('/pay') ||
    pathname.startsWith('/report') ||
    pathname.startsWith('/intake') ||
    pathname.startsWith('/privacy') ||
    pathname.startsWith('/terms') ||
    pathname.startsWith('/contact') ||
    pathname.startsWith('/pilot-sms') ||
    pathname.startsWith('/admin')
  )
}

function shouldHideManagerPushBanner(pathname: string | null): boolean {
  // PWA / browser prompt. The iOS shell registers APNs natively.
  if (typeof window !== 'undefined' && isBinoIosShell()) return true
  return shouldSkipManagerPushUi(pathname)
}

/**
 * Prominent prompt for dashboard PWA / browser users — hidden after push is enabled.
 * Never shown inside the iOS App Store shell.
 */
export function ManagerPushOnboarding({ colors = theme.colors }: { colors?: typeof theme.colors }) {
  const pathname = usePathname()
  const skip = shouldHideManagerPushBanner(pathname)
  const [visible, setVisible] = useState(false)
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(true)
  const [collapsed, setCollapsed] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [engaged, setEngaged] = useState(false)

  useEffect(() => {
    try {
      if (sessionStorage.getItem(PUSH_BANNER_DISMISS_KEY) === '1') setDismissed(true)
    } catch {
      // Private mode can block sessionStorage; the banner stays until this view unmounts.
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

  useEffect(() => {
    if (skip || checking || !visible || dismissed || engaged || loading) return
    const timer = window.setTimeout(dismissBanner, BANNER_AUTO_DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [skip, checking, visible, dismissed, engaged, loading, dismissBanner])

  const refreshState = useCallback(async () => {
    if (skip) {
      setVisible(false)
      setChecking(false)
      return
    }
    setChecking(true)
    try {
      const enabled = await isManagerPushFullyEnabled()
      setVisible(!enabled)
    } finally {
      setChecking(false)
    }
  }, [skip])

  useEffect(() => {
    void refreshState()
  }, [refreshState])

  async function enable() {
    setLoading(true)
    try {
      const result = await subscribeManagerPush()
      if (!result.ok) {
        toast.error(result.error || 'הפעלה נכשלה')
        return
      }
      toast.success('התראות על טיקטים חדשים הופעלו')
      setVisible(false)
    } finally {
      setLoading(false)
    }
  }

  if (skip || checking || !visible || dismissed) return null

  const blocked = getManagerPushBlockedReason()
  const unsupported = !isManagerPushSupported()
  const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied'

  return (
    <div
      onPointerDown={() => setEngaged(true)}
      style={{
        margin: '12px 16px 0',
        padding: '14px',
        borderRadius: '14px',
        background: colors.primaryMuted,
        border: `2px solid ${colors.primary}`,
        direction: 'rtl',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontWeight: 800, fontSize: '15px', color: colors.textPrimary, flex: 1, minWidth: 0 }}>
          קבלו התראה על תקלה חדשה
        </div>
        <button
          type="button"
          aria-label={collapsed ? 'הצג' : 'הסתר'}
          onClick={() => setCollapsed((value) => !value)}
          style={{ ...bannerIconButton(colors), color: colors.primary }}
        >
          <BannerChevron up={!collapsed} />
        </button>
        <button type="button" aria-label="סגור" onClick={dismissBanner} style={bannerIconButton(colors)}>
          ×
        </button>
      </div>
      {!collapsed ? (
      <p style={{ fontSize: '13px', color: colors.textSecondary, margin: '8px 0 12px', lineHeight: 1.5 }}>
        {blocked
          ? blocked
          : unsupported
            ? 'הוסיפו את האפליקציה למסך הבית, ואז הפעילו התראות.'
            : denied
              ? 'ההתראות חסומות. פתחו הגדרות המכשיר והפעילו התראות עבור Bino.'
              : 'כשנפתחת תקלה חדשה תקבלו התראה בטלפון — גם כשהאפליקציה סגורה.'}
      </p>
      ) : null}
      {!collapsed && !unsupported && !denied && !blocked ? (
        <button
          type="button"
          onClick={() => void enable()}
          disabled={loading}
          style={{
            width: '100%',
            padding: '12px 16px',
            borderRadius: '10px',
            border: 'none',
            background: colors.primary,
            color: colors.textInverse,
            fontWeight: 800,
            fontSize: '15px',
            cursor: loading ? 'wait' : 'pointer',
          }}
        >
          {loading ? 'מפעיל…' : 'הפעל התראות'}
        </button>
      ) : null}
    </div>
  )
}

function bannerIconButton(colors: typeof theme.colors): CSSProperties {
  return {
    width: 32,
    height: 32,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    borderRadius: 8,
    border: `1px solid ${colors.primary}`,
    background: 'transparent',
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: 700,
    lineHeight: 1,
    cursor: 'pointer',
    fontFamily: 'inherit',
  }
}

function BannerChevron({ up }: { up: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{
        display: 'block',
        transform: up ? 'rotate(180deg)' : undefined,
        transition: 'transform 160ms ease',
      }}
    >
      <path
        d="M3.25 6.1 8 10.4 12.75 6.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Background sync of push subscription + navigate on notification open. */
export function ManagerPushSync() {
  const pathname = usePathname()
  const router = useRouter()
  const skip = shouldSkipManagerPushUi(pathname)

  useEffect(() => {
    if (skip) return
    void syncManagerPushIfGranted()
  }, [skip, pathname])

  useEffect(() => {
    if (skip || !('serviceWorker' in navigator)) return
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type !== 'MANAGER_PUSH_OPEN') return
      void clearManagerPushAlerts()
      const url = typeof e.data?.url === 'string' ? e.data.url : '/tickets'
      if (url && url !== pathname) {
        router.push(url)
      }
    }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => navigator.serviceWorker.removeEventListener('message', onMsg)
  }, [skip, pathname, router])

  return null
}
