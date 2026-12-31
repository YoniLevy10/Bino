'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import {
  type ReactNode,
  type ReactElement,
  type CSSProperties,
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
} from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/utils/supabase/client'
import { clearTenantBrowserCaches } from '@/lib/tenant/tenant-browser-cache'
import { unsubscribeManagerPushBestEffort } from '@/lib/manager-push-client'
import { useClientBranding } from './ClientBrandingContext'
import { useSidebarNav } from './SidebarNavContext'
import {
  isNavItemActive,
  shouldShowMobileBottomNav,
  splitPrimaryAroundFinanceGroup,
  splitSidebarNavSections,
} from '@/lib/sidebar-nav'
import { AppSplashScreen } from './AppSplashScreen'
import { shouldShowAppSplash } from '@/lib/app-splash-session'
import { ticketStatusLabel } from '@/lib/tickets/ticket-status'
import { useLocale, useTranslations } from 'next-intl'
import { LanguageSwitcher } from './LanguageSwitcher'
import { mobileBottomNavLabel as localizedMobileBottomNavLabel } from '@/lib/i18n/nav-labels'
import { normalizeAppLocale } from '@/lib/i18n/locales'
import { navLinkPrefetchHandlers } from '@/lib/route-prefetch'
import { tryReadSessionBoundClientId } from '@/lib/tenant/tenant-browser-cache'
import { getIsMobileViewport } from '@/lib/shared/mobile-viewport'
import { useQueryClient } from '@tanstack/react-query'
import { PullToRefresh } from './PullToRefresh'
import { ManagerPushOnboarding, ManagerPushSync } from './ManagerPushOnboarding'
import { PageViewTracker } from './PageViewTracker'
import { PageTransitionLoader } from './PageTransitionLoader'
import { theme } from './ui/theme'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { toast } from '@/lib/errors/error-handler'
import type { SidebarNavItemId } from '@/lib/sidebar-nav'

const GlobalSearch = lazy(() => import('./GlobalSearch').then((m) => ({ default: m.GlobalSearch })))
const RecommendationsBell = lazy(() =>
  import('./recommendations/RecommendationsBell').then((m) => ({ default: m.RecommendationsBell }))
)

// ============================================================================
// DESIGN TOKENS — leaf module (also importable via @/app/components/ui/theme)
// ============================================================================

export { theme }

// ============================================================================
// NAV ICONS
// ============================================================================

const MOBILE_BOTTOM_NAV_LABELS: Partial<Record<string, string>> = {
  '/dashboard': 'בית',
  '/qr': 'QR',
  '/attendance': 'שעון',
  '/settings/whatsapp-templates': 'תבניות',
  '/pending-residents': 'ממתינים',
  '/whatsapp-inbox': 'וואטסאפ',
}

function mobileBottomNavLabel(href: string, fallback: string, locale = 'he'): string {
  return localizedMobileBottomNavLabel(href, MOBILE_BOTTOM_NAV_LABELS[href] ?? fallback, normalizeAppLocale(locale))
}

const AppSearchContext = createContext<{ openSearch: () => void } | null>(null)

export function useAppSearch() {
  return useContext(AppSearchContext)
}

const MobileMenuContext = createContext<{
  openMenu: () => void
  closeMenu: () => void
  isOpen: boolean
  bottomNavVisible: boolean
} | null>(null)

export function useMobileMenu() {
  const ctx = useContext(MobileMenuContext)
  if (!ctx) {
    throw new Error('useMobileMenu must be used within MobileMenuProvider')
  }
  return ctx
}

export function useMobileMenuOptional() {
  return useContext(MobileMenuContext)
}

function NavIcon({
  type,
  active,
  onDark,
}: {
  type: string
  active?: boolean
  /** Icons on navy sidebar — inactive = navText, active = white */
  onDark?: boolean
}) {
  const color = onDark
    ? active
      ? theme.colors.textInverse
      : theme.colors.navText
    : active
      ? theme.colors.primary
      : theme.colors.textMuted

  const icons: Record<string, ReactNode> = {
    bolt: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />
      </svg>
    ),
    home: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    ),
    grid: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </svg>
    ),
    ticket: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
        <path d="M13 5v2" />
        <path d="M13 17v2" />
        <path d="M13 11v2" />
      </svg>
    ),
    folder: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      </svg>
    ),
    users: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
    building: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
        <path d="M6 12h4" />
        <path d="M6 16h4" />
        <path d="M14 12h4" />
        <path d="M14 16h4" />
        <path d="M6 8h4" />
        <path d="M14 8h4" />
      </svg>
    ),
    inbox: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
        <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
      </svg>
    ),
    message: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
    qr: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect width="5" height="5" x="3" y="3" rx="1" />
        <rect width="5" height="5" x="16" y="3" rx="1" />
        <rect width="5" height="5" x="3" y="16" rx="1" />
        <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
        <path d="M21 21v.01" />
        <path d="M12 7v3a2 2 0 0 1-2 2H7" />
        <path d="M3 12h.01" />
        <path d="M12 3h.01" />
        <path d="M12 16v.01" />
        <path d="M16 12h1" />
        <path d="M21 12v.01" />
        <path d="M12 21v-1" />
      </svg>
    ),
    chart: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v18h18" />
        <path d="m19 9-5 5-4-4-3 3" />
      </svg>
    ),
    coin: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M14.5 9.5c-.4-.8-1.3-1.3-2.5-1.3-1.7 0-3 1-3 2.5s1.3 2.5 3 2.5c1.7 0 3 1 3 2.5s-1.3 2.5-3 2.5c-1.2 0-2.1-.5-2.5-1.3" />
        <path d="M12 6.5v1.2" />
        <path d="M12 16.3v1.2" />
      </svg>
    ),
    clock: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6l3 2" />
      </svg>
    ),
    car: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
        <circle cx="7" cy="17" r="2" />
        <path d="M9 17h6" />
        <circle cx="17" cy="17" r="2" />
      </svg>
    ),
    settings: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
    lock: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect width="14" height="10" x="5" y="11" rx="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
    search: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    ),
  }

  return <>{icons[type] || null}</>
}

// ============================================================================
// SIGN OUT (Google OAuth session)
// ============================================================================

function NavSignOutButton({ onAfterSignOut }: { onAfterSignOut?: () => void }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)

  return (
    <button
      type="button"
      disabled={loading}
      onClick={async () => {
        setLoading(true)
        try {
          // Drop push while session is still valid so Client A stops receiving on this phone.
          await unsubscribeManagerPushBestEffort()
          const supabase = createClient()
          await supabase.auth.signOut()
          clearTenantBrowserCaches()
          onAfterSignOut?.()
          router.push('/login')
          router.refresh()
        } finally {
          setLoading(false)
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        width: '100%',
        marginTop: '6px',
        padding: '10px 12px',
        borderRadius: theme.radius.md,
        border: `1px solid ${theme.colors.border}`,
        background: theme.colors.surface,
        color: theme.colors.textSecondary,
        fontSize: '14px',
        fontWeight: 500,
        cursor: loading ? 'wait' : 'pointer',
        textAlign: 'start',
      }}
    >
      {loading ? 'יוצאים…' : 'יציאה מהחשבון'}
    </button>
  )
}

// ============================================================================
// SIDEBAR
// ============================================================================

const navCountStyle: CSSProperties = {
  minWidth: 20,
  height: 20,
  padding: '0 6px',
  borderRadius: 10,
  background: '#f59e0b',
  color: '#1f1300',
  fontSize: 11,
  fontWeight: 700,
  lineHeight: '20px',
  textAlign: 'center',
  flexShrink: 0,
}

function NavCount({ count, floating = false }: { count?: number; floating?: boolean }) {
  if (!count) return null
  return (
    <span
      aria-label={`${count} חריגים`}
      style={floating ? { ...navCountStyle, position: 'absolute', top: -6, insetInlineEnd: -12, minWidth: 16, height: 16, lineHeight: '16px', fontSize: 10, padding: '0 4px' } : navCountStyle}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

export function Sidebar({ hidden, calmSurface = false }: { hidden?: boolean; calmSurface?: boolean } = {}) {
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')
  const router = useRouter()
  const queryClient = useQueryClient()
  const { navItems, setLocalOrderIds, refreshNav } = useSidebarNav()
  const { displayName, logoUrl } = useClientBranding()
  const [mounted, setMounted] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [userInitials, setUserInitials] = useState('?')
  const [opsOpen, setOpsOpen] = useState(false)
  const [reorderMode, setReorderMode] = useState(false)
  const [draftOrder, setDraftOrder] = useState<string[]>([])
  const [reorderSaving, setReorderSaving] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const prefetchClientId = typeof window !== 'undefined' ? tryReadSessionBoundClientId() : null
  const prefetchOpts = { queryClient, clientId: prefetchClientId }

  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    setMounted(true)
  }, [])

  useEffect(() => {
    const supabaseClient = createClient()
    supabaseClient.auth.getUser().then(({ data }) => {
      const email = data.user?.email ?? ''
      const name = data.user?.user_metadata?.full_name as string | undefined
      setUserEmail(name || email)
      if (name) {
        const parts = name.trim().split(/\s+/)
        setUserInitials(parts.length >= 2 ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase() : parts[0].slice(0, 2).toUpperCase())
      } else if (email) {
        setUserInitials(email.slice(0, 2).toUpperCase())
      }
    }).catch(() => {})
  }, [])

  const { primary, finance, secondary, extras, addons } = useMemo(
    () => splitSidebarNavSections(navItems),
    [navItems]
  )
  const { before: primaryBeforeFinance, after: primaryAfterFinance } = useMemo(
    () => splitPrimaryAroundFinanceGroup(primary),
    [primary]
  )
  const opsItems = useMemo(() => [...secondary, ...extras], [secondary, extras])
  const opsHasActive = opsItems.some((item) => isNavItemActive(pathname, item))

  useEffect(() => {
    if (opsHasActive) setOpsOpen(true)
  }, [opsHasActive])

  // Avoid dev-time hydration mismatches (Turbopack/HMR) by not SSR-rendering the menu.
  if (hidden) return null
  if (!mounted) return <aside style={{ display: 'none' }} aria-hidden="true" />

  const navy = calmSurface
  const navLinkBase = navy ? sidebarStyles.navLinkNavy : sidebarStyles.navLink
  const navLinkActive = navy ? sidebarStyles.navLinkActiveNavy : sidebarStyles.navLinkActive

  function renderNavLink(item: (typeof navItems)[number], nested = false) {
    const isActive = isNavItemActive(pathname, item)
    return (
      <Link
        key={item.id}
        href={item.href}
        {...navLinkPrefetchHandlers(item.href, router.prefetch, prefetchOpts)}
        className={isActive ? 'lg-nav-active' : undefined}
        style={{
          ...navLinkBase,
          ...(nested ? sidebarStyles.navLinkNested : {}),
          ...(isActive ? navLinkActive : {}),
          ...(item.locked ? sidebarStyles.navLinkLocked : {}),
        }}
      >
        <NavIcon type={item.icon} active={isActive} onDark={navy} />
        <span style={sidebarStyles.navLabel}>
          {item.label}
          {item.locked && (
            <span style={sidebarStyles.navLockBadge}>{tCommon('paid')}</span>
          )}
        </span>
        <NavCount count={item.badge} />
      </Link>
    )
  }

  function renderCollapsibleGroup(opts: {
    label: string
    open: boolean
    setOpen: (next: boolean | ((v: boolean) => boolean)) => void
    hasActive: boolean
    items: (typeof navItems)
  }) {
    if (opts.items.length === 0) return null
    return (
      <div style={sidebarStyles.opsGroup}>
        <button
          type="button"
          onClick={() => opts.setOpen((v) => !v)}
          style={{
            ...sidebarStyles.opsToggle,
            ...(navy ? { color: theme.colors.navText } : {}),
            ...(opts.hasActive
              ? navy
                ? { color: theme.colors.textInverse }
                : sidebarStyles.opsToggleActive
              : {}),
          }}
          aria-expanded={opts.open}
        >
          <span>{opts.label}</span>
          <span aria-hidden style={sidebarStyles.opsChevron}>
            {opts.open ? '▾' : '◂'}
          </span>
        </button>
        {opts.open ? (
          <div style={sidebarStyles.opsList}>{opts.items.map((item) => renderNavLink(item, true))}</div>
        ) : null}
      </div>
    )
  }

  return (
    <aside
      className="lg-sidebar"
      style={{
        ...sidebarStyles.container,
        ...(navy
          ? {
              background: theme.colors.navy,
              backdropFilter: 'none',
              WebkitBackdropFilter: 'none',
              boxShadow: 'none',
              borderInlineEnd: 'none',
              color: theme.colors.navText,
            }
          : {}),
      }}
    >
      <div style={sidebarStyles.brand}>
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoUrl}
            alt={displayName}
            width={40}
            height={40}
            style={{ borderRadius: theme.radius.md, flexShrink: 0, objectFit: 'contain' }}
          />
        ) : (
          <Image
            src="/bino-mark.png"
            alt={displayName}
            width={40}
            height={40}
            style={{ borderRadius: theme.radius.md, flexShrink: 0 }}
          />
        )}
        <div style={sidebarStyles.brandText}>
          <div style={{ ...sidebarStyles.title, ...(navy ? { color: theme.colors.textInverse } : {}) }}>
            {displayName}
          </div>
          <div style={{ ...sidebarStyles.subtitle, ...(navy ? { color: theme.colors.navText } : {}) }}>
            ניהול אחזקה
          </div>
        </div>
        <button
          type="button"
          title={reorderMode ? 'סיום סידור' : 'סידור תפריט'}
          aria-label={reorderMode ? 'סיום סידור תפריט' : 'סידור תפריט בגרירה'}
          aria-pressed={reorderMode}
          onClick={() => {
            if (reorderMode) {
              setReorderMode(false)
              setDraftOrder([])
              setDragId(null)
              return
            }
            setDraftOrder(navItems.filter((i) => !i.locked && i.id !== 'automation').map((i) => i.id))
            setReorderMode(true)
          }}
          style={{
            ...sidebarStyles.reorderBtn,
            ...(navy ? { color: theme.colors.navText, borderColor: 'rgba(180,199,219,0.35)' } : {}),
            ...(reorderMode ? { background: theme.colors.primaryMuted, color: theme.colors.primary } : {}),
          }}
        >
          ⋮⋮
        </button>
      </div>

      <div style={sidebarStyles.navColumn}>
        <nav style={sidebarStyles.nav}>
          {reorderMode ? (
            <>
              <p
                style={{
                  margin: '0 0 8px',
                  fontSize: 11,
                  color: navy ? theme.colors.navText : theme.colors.textMuted,
                  lineHeight: 1.4,
                }}
              >
                גררו פריטים לשינוי סדר הכרטסיות בתפריט
              </p>
              {draftOrder.map((id) => {
                const item = navItems.find((n) => n.id === id)
                if (!item) return null
                return (
                  <div
                    key={id}
                    draggable
                    onDragStart={() => setDragId(id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (!dragId || dragId === id) return
                      setDraftOrder((prev) => {
                        const next = [...prev]
                        const from = next.indexOf(dragId)
                        const to = next.indexOf(id)
                        if (from < 0 || to < 0) return prev
                        next.splice(from, 1)
                        next.splice(to, 0, dragId)
                        return next
                      })
                      setDragId(null)
                    }}
                    style={{
                      ...navLinkBase,
                      cursor: 'grab',
                      opacity: dragId === id ? 0.5 : 1,
                    }}
                  >
                    <NavIcon type={item.icon} active={false} onDark={navy} />
                    <span style={sidebarStyles.navLabel}>{item.label}</span>
                  </div>
                )
              })}
              <Button
                type="button"
                size="sm"
                disabled={reorderSaving}
                onClick={() => {
                  void (async () => {
                    setReorderSaving(true)
                    try {
                      const order = draftOrder as SidebarNavItemId[]
                      setLocalOrderIds(order)
                      const res = await fetchWithTimeout(
                        '/api/client/sidebar-order',
                        {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ order }),
                        },
                        MUTATION_FETCH_TIMEOUT_MS
                      )
                      if (!res.ok) {
                        toast.error('שמירת הסדר נכשלה')
                        await refreshNav()
                        return
                      }
                      toast.success('הסדר נשמר')
                      await refreshNav()
                      setReorderMode(false)
                      setDraftOrder([])
                    } catch {
                      toast.error('שגיאת חיבור')
                    } finally {
                      setReorderSaving(false)
                    }
                  })()
                }}
                style={{ marginTop: 8, width: '100%' }}
              >
                {reorderSaving ? 'שומר…' : 'שמור סדר'}
              </Button>
            </>
          ) : (
            <>
              {primaryBeforeFinance.map((item) => renderNavLink(item))}
              {finance.map((item) => renderNavLink(item))}
              {primaryAfterFinance.map((item) => renderNavLink(item))}
              {renderCollapsibleGroup({
                label: tCommon('ops'),
                open: opsOpen,
                setOpen: setOpsOpen,
                hasActive: opsHasActive,
                items: opsItems,
              })}
              {addons ? renderNavLink(addons) : null}
            </>
          )}
        </nav>
        <div
          style={{
            ...sidebarStyles.settingsNav,
            ...(navy ? { borderTopColor: 'rgba(180, 199, 219, 0.2)' } : {}),
          }}
        >
          <Link
            href="/settings"
            {...navLinkPrefetchHandlers('/settings', router.prefetch, prefetchOpts)}
            className={pathname === '/settings' ? 'lg-nav-active' : undefined}
            style={{
              ...navLinkBase,
              ...(pathname === '/settings' ? navLinkActive : {}),
            }}
          >
            <NavIcon type="settings" active={pathname === '/settings'} onDark={navy} />
            <span style={sidebarStyles.navLabel}>{tNav('settings')}</span>
          </Link>
          <NavSignOutButton />
        </div>
      </div>

      <div
        style={{
          ...sidebarStyles.footer,
          ...(navy
            ? {
                borderTopColor: 'rgba(180, 199, 219, 0.2)',
                background: theme.colors.navySoft,
                borderRadius: theme.radius.lg,
                margin: '8px 4px 0',
                padding: '14px 12px',
                borderTop: 'none',
              }
            : {}),
        }}
      >
        <div
          style={{
            ...sidebarStyles.footerAvatar,
            ...(navy ? { background: 'rgba(255,255,255,0.12)', color: theme.colors.textInverse } : {}),
          }}
        >
          {userInitials}
        </div>
        <div style={sidebarStyles.footerInfo}>
          <div style={{ ...sidebarStyles.footerName, ...(navy ? { color: theme.colors.textInverse } : {}) }}>
            {userEmail || '—'}
          </div>
          <div style={{ ...sidebarStyles.footerRole, ...(navy ? { color: theme.colors.navText } : {}) }}>
            מנהל מערכת
          </div>
          <div style={{ marginTop: 10 }}>
            <LanguageSwitcher compact />
          </div>
        </div>
      </div>
    </aside>
  )
}

const sidebarStyles: Record<string, CSSProperties> = {
  container: {
    width: '248px',
    padding: '24px 12px',
    position: 'fixed',
    top: 0,
    bottom: 0,
    insetInlineStart: 0,
    display: 'flex',
    flexDirection: 'column',
    zIndex: 100,
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '0 12px',
    marginBottom: '32px',
    flexShrink: 0,
  },
  logoBox: {
    width: '40px',
    height: '40px',
    borderRadius: theme.radius.md,
    background: theme.colors.primary,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: theme.colors.textInverse,
    fontWeight: 700,
    fontSize: '18px',
    flexShrink: 0,
  },
  brandText: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: '17px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    letterSpacing: '-0.02em',
  },
  subtitle: {
    fontSize: '12px',
    color: theme.colors.textMuted,
    marginTop: '1px',
  },
  reorderBtn: {
    flexShrink: 0,
    width: 28,
    height: 28,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.sm,
    border: `1px solid ${theme.colors.border}`,
    background: 'transparent',
    color: theme.colors.textMuted,
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '-0.05em',
    cursor: 'pointer',
    fontFamily: 'inherit',
    padding: 0,
    lineHeight: 1,
  },
  navColumn: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  nav: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    overflowY: 'auto',
    overflowX: 'hidden',
    WebkitOverflowScrolling: 'touch',
  },
  opsGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    marginTop: '4px',
  },
  opsToggle: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    border: 'none',
    background: 'transparent',
    color: theme.colors.textMuted,
    fontSize: '12px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    textTransform: 'uppercase' as const,
    cursor: 'pointer',
    fontFamily: 'inherit',
    minHeight: '40px',
    boxSizing: 'border-box' as const,
  },
  opsToggleActive: {
    color: theme.colors.primary,
  },
  opsChevron: {
    fontSize: '12px',
    lineHeight: 1,
  },
  opsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  settingsNav: {
    paddingTop: '12px',
    marginTop: 'auto',
    borderTop: `1px solid ${theme.colors.border}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    flexShrink: 0,
  },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    color: theme.colors.textSecondary,
    textDecoration: 'none',
    fontSize: '14px',
    fontWeight: 500,
    minHeight: '44px',
    boxSizing: 'border-box',
    transition: `background ${theme.motion.fast} ease, color ${theme.motion.fast} ease`,
  },
  navLinkNavy: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    color: theme.colors.navText,
    textDecoration: 'none',
    fontSize: '14px',
    fontWeight: 500,
    minHeight: '44px',
    boxSizing: 'border-box',
    transition: `background ${theme.motion.fast} ease, color ${theme.motion.fast} ease`,
  },
  navLabel: {
    fontSize: '14px',
    fontWeight: 500,
    lineHeight: 1.25,
    flex: 1,
    minWidth: 0,
  },
  navLinkActive: {
    color: theme.colors.primary,
    background: theme.colors.primaryMuted,
    boxShadow: 'inset 0 0 0 1px rgba(0, 122, 255, 0.16)',
  },
  navLinkActiveNavy: {
    color: theme.colors.textInverse,
    background: theme.colors.navySoft,
    boxShadow: 'none',
    fontWeight: 600,
  },
  navLinkLocked: {
    border: `1px dashed ${theme.colors.borderStrong}`,
    background: theme.colors.muted,
  },
  navLinkNested: {
    paddingInlineStart: '20px',
    minHeight: '40px',
    fontSize: '13px',
  },
  navLockBadge: {
    display: 'inline-block',
    marginInlineStart: '6px',
    fontSize: '10px',
    fontWeight: 600,
    color: theme.colors.warning,
    verticalAlign: 'middle',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '16px 12px',
    borderTop: `1px solid ${theme.colors.border}`,
    flexShrink: 0,
  },
  footerAvatar: {
    width: '36px',
    height: '36px',
    borderRadius: theme.radius.full,
    background: theme.colors.muted,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '13px',
    fontWeight: 600,
    color: theme.colors.textSecondary,
  },
  footerInfo: {
    flex: 1,
  },
  footerName: {
    fontSize: '14px',
    fontWeight: 600,
    color: theme.colors.textPrimary,
  },
  footerRole: {
    fontSize: '12px',
    color: theme.colors.textMuted,
  },
}

// ============================================================================
// TOP BAR
// ============================================================================

export function TopBar({
  title,
  actions,
}: {
  title: string
  actions?: ReactNode
}) {
  return (
    <header className="lg-chrome" style={topBarStyles.container}>
      <h1 style={topBarStyles.title}>{title}</h1>
      <div style={topBarStyles.actions}>{actions}</div>
    </header>
  )
}

const topBarStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '24px 40px',
    position: 'sticky',
    top: 0,
    zIndex: 50,
  },
  title: {
    fontSize: '28px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.02em',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
  },
}

// ============================================================================
// APP SHELL & MOBILE BOTTOM NAV
// ============================================================================

export function MobileBottomNav() {
  const locale = useLocale()
  const tMobile = useTranslations('mobileNav')
  const tNav = useTranslations('nav')
  const { mobileBottomPrimary, mobileBottomMore } = useSidebarNav()
  const { openMenu, isOpen: menuOpen } = useMobileMenu()
  const router = useRouter()
  const queryClient = useQueryClient()
  const prefetchOpts = {
    queryClient,
    clientId: typeof window !== 'undefined' ? tryReadSessionBoundClientId() : null,
  }

  const pathname = usePathname()
  const settingsActive = pathname === '/settings'
  const moreActive =
    menuOpen || mobileBottomMore.some((item) => isNavItemActive(pathname, item))

  return (
    <>
      <nav className="lg-tabbar" style={bottomNavStyles.bar} aria-label="ניווט ראשי">
        <div style={bottomNavStyles.scroll}>
          {mobileBottomPrimary.map((item) => {
            const active = isNavItemActive(pathname, item)
            return (
              <Link
                key={item.id}
                href={item.href}
                {...navLinkPrefetchHandlers(item.href, router.prefetch, prefetchOpts)}
                style={{
                  ...bottomNavStyles.link,
                  ...(active ? bottomNavStyles.linkActive : {}),
                }}
              >
                <span style={bottomNavStyles.iconWrap}>
                  <NavIcon type={item.icon} active={active} />
                </span>
                <span style={bottomNavStyles.label}>
                  {mobileBottomNavLabel(item.href, item.label, locale)}
                </span>
              </Link>
            )
          })}
          <button
            type="button"
            onClick={openMenu}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            aria-label="תפריט נוסף"
            style={{
              ...bottomNavStyles.link,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              ...(moreActive ? bottomNavStyles.linkActive : {}),
            }}
          >
            <span style={{ ...bottomNavStyles.iconWrap, position: 'relative' }}>
              <NavIcon type="grid" active={moreActive} />
              <NavCount floating count={mobileBottomMore.reduce((sum, item) => sum + (item.badge ?? 0), 0)} />
            </span>
            <span style={bottomNavStyles.label}>{tMobile('more')}</span>
          </button>
        </div>
        <div style={bottomNavStyles.settingsDivider} aria-hidden />
        <Link
          href="/settings"
          {...navLinkPrefetchHandlers('/settings', router.prefetch, prefetchOpts)}
          style={{
            ...bottomNavStyles.link,
            ...bottomNavStyles.settingsLink,
            ...(settingsActive ? bottomNavStyles.linkActive : {}),
          }}
        >
          <span style={bottomNavStyles.iconWrap}>
            <NavIcon type="settings" active={settingsActive} />
          </span>
          <span style={bottomNavStyles.label}>{tNav('settings')}</span>
        </Link>
      </nav>
    </>
  )
}

const bottomNavStyles: Record<string, CSSProperties> = {
  bar: {
    position: 'fixed',
    insetInline: '12px',
    bottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
    zIndex: 130,
    display: 'flex',
    flexDirection: 'row-reverse',
    alignItems: 'stretch',
    gap: 0,
    paddingTop: '8px',
    paddingBottom: '8px',
    paddingInline: '8px',
    /* minHeight only — fixed height + border clipped labels/icons in standalone PWA */
    minHeight: 'var(--mobile-bottom-nav-bar-height, 64px)',
    height: 'auto',
    boxSizing: 'border-box',
    overflow: 'visible',
  },
  scroll: {
    /* 5 of the bar's 6 equal slots — primary tabs + "עוד". */
    flex: '5 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'row-reverse',
    alignItems: 'stretch',
    gap: '2px',
    /* No inner horizontal scroll: it pushed "עוד" off-screen and overlapped
       "הגדרות" on 375px phones. Every slot must fit. */
    overflow: 'visible',
  },
  settingsDivider: {
    width: '1px',
    alignSelf: 'stretch',
    margin: '6px 2px',
    background: theme.colors.border,
    flexShrink: 0,
  },
  link: {
    /* Equal slots across the bar width — fixed 68px tabs overflowed narrow phones */
    flex: '1 1 0',
    width: 'auto',
    maxWidth: 'none',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '3px',
    minWidth: 0,
    minHeight: '48px',
    padding: '6px 2px',
    textDecoration: 'none',
    color: theme.colors.textMuted,
    borderRadius: theme.radius.md,
    boxSizing: 'border-box',
    transition: `color ${theme.motion.fast} ease, background ${theme.motion.fast} ease`,
  },
  settingsLink: {
    /* 1 of the bar's 6 equal slots, separated by the divider. */
    flex: '1 1 0',
    width: 'auto',
    maxWidth: 'none',
  },
  linkActive: {
    color: theme.colors.primary,
    background: 'transparent',
    boxShadow: 'none',
  },
  iconWrap: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '24px',
    flexShrink: 0,
  },
  label: {
    fontSize: '11px',
    fontWeight: 500,
    lineHeight: 1.2,
    textAlign: 'center',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    /* Hebrew labels ("פרויקטים") need the extra room in a 6-slot bar. */
    letterSpacing: '-0.2px',
  },
}

/** Responsive shell layout without waiting for JS viewport (reduces mobile CLS). */
const APP_SHELL_RESPONSIVE_CSS = `
@media (max-width: 768px) {
  [data-bino-app-shell] [data-app-sidebar-host] {
    display: none !important;
  }
  [data-bino-app-shell] [data-app-main] {
    margin-inline-start: 0 !important;
  }
}
@media (min-width: 769px) {
  [data-bino-app-shell] [data-app-main] {
    margin-inline-start: 248px;
  }
}
`

export function AppShell({
  children,
  isMobile,
  calmSurface = false,
}: {
  children: ReactNode
  isMobile?: boolean
  /** Flat gray page and solid cards. Sidebar chrome stays. */
  calmSurface?: boolean
}) {
  return <AppShellInner isMobile={isMobile} calmSurface={calmSurface}>{children}</AppShellInner>
}

function AppShellInner({
  children,
  isMobile,
  calmSurface = false,
}: {
  children: ReactNode
  isMobile?: boolean
  calmSurface?: boolean
}) {
  const { isBootstrapped } = useClientBranding()
  const pathname = usePathname()
  const [mounted, setMounted] = useState(false)
  const [viewportMobile, setViewportMobile] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const openSearch = useCallback(() => setSearchOpen(true), [])

  useLayoutEffect(() => {
    setMounted(true)
    const sync = () => setViewportMobile(getIsMobileViewport())
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Prefer prop from useIsMobile; fall back to local layout measure (never force desktop until measured).
  const mobile = typeof isMobile === 'boolean' ? !!isMobile || viewportMobile : viewportMobile
  const bottomNav = mobile && shouldShowMobileBottomNav(pathname)

  const showSplash = mounted && shouldShowAppSplash()

  return (
    <AppSearchContext.Provider value={{ openSearch }}>
      <style>{APP_SHELL_RESPONSIVE_CSS}</style>
      {showSplash ? <AppSplashScreen ready={isBootstrapped} /> : null}
      <PageViewTracker />
      <div
        dir="rtl"
        data-bino-app-shell
        className={calmSurface ? 'kiss-app' : undefined}
        style={{
          display: 'flex',
          /* 100vh is wrong on iOS standalone (large/small viewport mismatch) → clips shell */
          minHeight: '100dvh',
          width: '100%',
          maxWidth: '100%',
          background: calmSurface ? theme.colors.background : 'transparent',
        }}
        suppressHydrationWarning
      >
        <div data-app-sidebar-host>
          <Sidebar hidden={mobile} calmSurface={calmSurface} />
        </div>
        <main
          dir="rtl"
          data-app-main
          style={{
            flex: 1,
            minWidth: 0,
            width: '100%',
            maxWidth: '100%',
            textAlign: 'right',
            paddingBottom: bottomNav
              ? 'calc(var(--mobile-bottom-nav-height, 80px) + env(safe-area-inset-bottom, 0px))'
              : undefined,
            /* Landscape notch / fold — keep content inside safe area without using 100vw */
            paddingLeft: mobile ? 'env(safe-area-inset-left, 0px)' : undefined,
            paddingRight: mobile ? 'env(safe-area-inset-right, 0px)' : undefined,
            boxSizing: 'border-box',
          }}
        >
          <PullToRefresh enabled={mobile}>
            {mounted ? <ManagerPushSync /> : null}
            {mounted ? <ManagerPushOnboarding /> : null}
            {children}
          </PullToRefresh>
        </main>
        {bottomNav ? <MobileBottomNav /> : null}
        <BackToTop mobile={mobile} />
        {mounted && (
          <Suspense fallback={null}>
            <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
          </Suspense>
        )}
      </div>
    </AppSearchContext.Provider>
  )
}

function BackToTop({ mobile }: { mobile: boolean }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    function onScroll() {
      setVisible(window.scrollY > 300)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  if (!visible) return null
  return (
    <button
      type="button"
      aria-label="חזרה למעלה"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      className="lg-glass"
      style={{
        position: 'fixed',
        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)',
        // Mobile + sits on the left. Keep this control on the right so they don't stack.
        // Desktop sidebar is on the right, so stay on the left there.
        ...(mobile
          ? { right: 'calc(env(safe-area-inset-right, 0px) + 20px)' }
          : { left: '28px' }),
        zIndex: 96,
        width: '48px',
        height: '48px',
        borderRadius: theme.radius.full,
        border: 'none',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: theme.colors.textSecondary,
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m18 15-6-6-6 6" />
      </svg>
    </button>
  )
}

// ============================================================================
// MOBILE HEADER
// ============================================================================

export function MobileHeader({
  title,
  subtitle,
  subtitleSuppressHydrationWarning,
  onMenuClick,
  onSearchClick,
}: {
  title: string
  subtitle?: string
  /** Use when subtitle is locale/time dependent (e.g. `formatDate()`) to avoid React #418 on SSR. */
  subtitleSuppressHydrationWarning?: boolean
  onMenuClick?: () => void
  /** Optional explicit search control. Default header action is the menu hamburger. */
  onSearchClick?: () => void
}) {
  const mobileMenu = useMobileMenuOptional()
  const handleMenu = onMenuClick ?? mobileMenu?.openMenu
  const showMenuButton = !!handleMenu

  return (
    <header className="lg-chrome" style={mobileHeaderStyles.container}>
      <div style={mobileHeaderStyles.left}>
        <div>
          <h1 style={mobileHeaderStyles.title}>{title}</h1>
          {subtitle && (
            <p
              style={mobileHeaderStyles.subtitle}
              suppressHydrationWarning={subtitleSuppressHydrationWarning}
            >
              {subtitle}
            </p>
          )}
        </div>
      </div>
      <div style={mobileHeaderStyles.actions}>
        {onSearchClick ? (
          <button
            type="button"
            onClick={onSearchClick}
            style={mobileHeaderStyles.menuButton}
            aria-label="חיפוש"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </button>
        ) : null}
        <Suspense fallback={null}>
          <RecommendationsBell />
        </Suspense>
        {showMenuButton ? (
          <button
            type="button"
            onClick={handleMenu}
            style={mobileHeaderStyles.menuButton}
            aria-label="פתיחת תפריט"
            aria-expanded={mobileMenu?.isOpen ?? false}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" x2="21" y1="6" y2="6" />
              <line x1="3" x2="21" y1="12" y2="12" />
              <line x1="3" x2="21" y1="18" y2="18" />
            </svg>
          </button>
        ) : null}
      </div>
    </header>
  )
}

const mobileHeaderStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 20px',
    paddingTop: 'calc(16px + env(safe-area-inset-top))',
    position: 'sticky',
    top: 0,
    zIndex: 40,
    background: 'rgba(255, 255, 255, 0.96)',
    borderBottom: `1px solid ${theme.colors.borderSubtle}`,
    backdropFilter: 'blur(14px)',
  },
  left: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flex: 1,
    minWidth: 0,
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flexShrink: 0,
  },
  title: {
    fontSize: '20px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.02em',
  },
  subtitle: {
    fontSize: '14px',
    color: theme.colors.textMuted,
    margin: '2px 0 0 0',
  },
  menuButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '48px',
    height: '48px',
    borderRadius: theme.radius.md,
    background: 'transparent',
    color: theme.colors.textSecondary,
    border: 'none',
    cursor: 'pointer',
  },
}

// ============================================================================
// MOBILE MENU
// ============================================================================

export function MobileMenu({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')
  const router = useRouter()
  const queryClient = useQueryClient()
  const prefetchOpts = {
    queryClient,
    clientId: typeof window !== 'undefined' ? tryReadSessionBoundClientId() : null,
  }
  const { displayName, logoUrl } = useClientBranding()
  const { navItems } = useSidebarNav()
  const appSearch = useAppSearch()
  const { primary, finance, secondary, extras, addons } = useMemo(
    () => splitSidebarNavSections(navItems),
    [navItems]
  )
  const { before: primaryBeforeFinance, after: primaryAfterFinance } = useMemo(
    () => splitPrimaryAroundFinanceGroup(primary),
    [primary]
  )
  const opsItems = useMemo(() => [...secondary, ...extras], [secondary, extras])

  if (!open) return null

  function renderMobileNavLink(item: (typeof navItems)[number], nested = false) {
    const isActive = isNavItemActive(pathname, item)
    return (
      <Link
        key={item.id}
        href={item.href}
        onClick={onClose}
        {...navLinkPrefetchHandlers(item.href, router.prefetch, prefetchOpts)}
        style={{
          ...mobileMenuStyles.navLink,
          ...(nested ? mobileMenuStyles.navLinkNested : {}),
          ...(isActive ? mobileMenuStyles.navLinkActive : {}),
        }}
      >
        <NavIcon type={item.icon} active={isActive} onDark />
        <span style={mobileMenuStyles.navLabel}>{item.label}</span>
        <NavCount count={item.badge} />
      </Link>
    )
  }

  return (
    <>
      <div style={mobileMenuStyles.overlay} onClick={onClose} />
      <div style={mobileMenuStyles.panel} data-mobile-drawer="navy">
        <div style={mobileMenuStyles.header}>
          <div style={mobileMenuStyles.brand}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoUrl}
                alt={displayName}
                width={36}
                height={36}
                style={{ borderRadius: theme.radius.sm, objectFit: 'contain' }}
              />
            ) : (
              <Image
                src="/bino-mark.png"
                alt={displayName}
                width={36}
                height={36}
                style={{ borderRadius: theme.radius.sm }}
              />
            )}
            <span style={mobileMenuStyles.brandName}>{displayName}</span>
          </div>
          <button onClick={onClose} style={mobileMenuStyles.closeButton} aria-label="סגירת תפריט">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        <div style={mobileMenuStyles.navColumn}>
          {appSearch?.openSearch ? (
            <button
              type="button"
              onClick={() => {
                onClose()
                appSearch.openSearch()
              }}
              style={{
                ...mobileMenuStyles.navLink,
                width: '100%',
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                fontFamily: 'inherit',
                textAlign: 'right',
              }}
            >
              <NavIcon type="search" onDark />
              <span style={mobileMenuStyles.navLabel}>{tCommon('search')}</span>
            </button>
          ) : null}
          <nav style={mobileMenuStyles.nav}>
            {primaryBeforeFinance.map((item) => renderMobileNavLink(item))}
            {finance.map((item) => renderMobileNavLink(item))}
            {primaryAfterFinance.map((item) => renderMobileNavLink(item))}
            {opsItems.length > 0 ? (
              <div style={mobileMenuStyles.groupBlock}>
                <div style={mobileMenuStyles.groupLabel}>{tCommon('ops')}</div>
                {opsItems.map((item) => renderMobileNavLink(item, true))}
              </div>
            ) : null}
            {addons ? renderMobileNavLink(addons) : null}
          </nav>
          <div style={mobileMenuStyles.settingsNav}>
            <Link
              href="/settings"
              onClick={onClose}
              {...navLinkPrefetchHandlers('/settings', router.prefetch, prefetchOpts)}
              style={{
                ...mobileMenuStyles.navLink,
                ...(pathname === '/settings' ? mobileMenuStyles.navLinkActive : {}),
              }}
            >
              <NavIcon type="settings" active={pathname === '/settings'} onDark />
              <span style={mobileMenuStyles.navLabel}>{tNav('settings')}</span>
            </Link>
            <div style={{ paddingInline: '8px', paddingTop: '8px' }}>
              <div style={{ marginBottom: 10 }}>
                <LanguageSwitcher compact />
              </div>
              <NavSignOutButton onAfterSignOut={onClose} />
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export function MobileMenuProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)

  const openMenu = useCallback(() => setMenuOpen(true), [])
  const closeMenu = useCallback(() => setMenuOpen(false), [])

  useEffect(() => {
    const check = () => setIsMobile(getIsMobileViewport())
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    setMenuOpen(false)
  }, [pathname])

  const bottomNavVisible = isMobile && shouldShowMobileBottomNav(pathname)

  const value = useMemo(
    () => ({ openMenu, closeMenu, isOpen: menuOpen, bottomNavVisible }),
    [openMenu, closeMenu, menuOpen, bottomNavVisible]
  )

  return (
    <MobileMenuContext.Provider value={value}>
      {children}
      {isMobile ? <MobileMenu open={menuOpen} onClose={closeMenu} /> : null}
    </MobileMenuContext.Provider>
  )
}

const mobileMenuStyles: Record<string, CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: theme.colors.overlay,
    zIndex: 200,
    animation: 'fadeIn 0.2s ease',
  },
  panel: {
    position: 'fixed',
    top: 0,
    insetInlineEnd: 0,
    bottom: 0,
    width: 'min(300px, 92vw)',
    zIndex: 201,
    padding: '24px 16px',
    paddingTop: 'calc(24px + env(safe-area-inset-top, 0px))',
    paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
    display: 'flex',
    flexDirection: 'column',
    animation: 'slideInFromInlineEnd 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
    /* Match desktop calmSurface sidebar (navy) — not pale lg-chrome glass. */
    background: theme.colors.navy,
    color: theme.colors.navText,
    boxShadow: 'none',
    border: 'none',
  },
  navColumn: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '24px',
    paddingBottom: '16px',
    borderBottom: '1px solid rgba(180, 199, 219, 0.2)',
    flexShrink: 0,
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
  },
  logoBox: {
    width: '36px',
    height: '36px',
    borderRadius: theme.radius.sm,
    background: theme.colors.primary,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: theme.colors.textInverse,
    fontWeight: 700,
    fontSize: '16px',
  },
  brandName: {
    fontSize: '17px',
    fontWeight: 700,
    color: theme.colors.textInverse,
  },
  closeButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '44px',
    height: '44px',
    borderRadius: theme.radius.md,
    background: 'transparent',
    color: theme.colors.navText,
    border: 'none',
    cursor: 'pointer',
  },
  nav: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    overflowY: 'auto',
    overflowX: 'hidden',
    WebkitOverflowScrolling: 'touch',
  },
  settingsNav: {
    marginTop: 'auto',
    paddingTop: '16px',
    borderTop: '1px solid rgba(180, 199, 219, 0.2)',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    flexShrink: 0,
  },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 12px',
    borderRadius: theme.radius.md,
    color: theme.colors.navText,
    textDecoration: 'none',
    fontSize: '15px',
    fontWeight: 500,
    minHeight: '48px',
    boxSizing: 'border-box',
  },
  navLinkActive: {
    background: theme.colors.navySoft,
    color: theme.colors.textInverse,
  },
  navLinkNested: {
    paddingInlineStart: '20px',
    minHeight: '44px',
    fontSize: '14px',
  },
  groupBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    marginTop: '8px',
    marginBottom: '4px',
  },
  groupLabel: {
    padding: '8px 12px 4px',
    fontSize: '12px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    textTransform: 'uppercase' as const,
    color: theme.colors.navTextMuted,
  },
  navLabel: {
    fontSize: '14px',
    fontWeight: 500,
    lineHeight: 1.25,
    flex: 1,
    minWidth: 0,
  },
}

// ============================================================================
// PAGE HEADER
// ============================================================================

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
}) {
  return (
    <div style={pageHeaderStyles.container}>
      <div style={pageHeaderStyles.copy}>
        <div style={pageHeaderStyles.eyebrow}>
          <span aria-hidden="true" style={pageHeaderStyles.eyebrowDot} />
          <span>מרכז הניהול</span>
          <span aria-hidden="true">·</span>
          <span dir="ltr">BINO</span>
        </div>
        <h1 style={pageHeaderStyles.title}>{title}</h1>
        {subtitle && <p style={pageHeaderStyles.subtitle}>{subtitle}</p>}
      </div>
      {actions && <div style={pageHeaderStyles.actions}>{actions}</div>}
    </div>
  )
}

const pageHeaderStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: theme.spacing.xl,
    marginBottom: theme.spacing.xl,
    padding: `${theme.spacing.xl} 28px`,
    flexWrap: 'wrap',
    border: `1px solid ${theme.colors.borderStrong}`,
    borderInlineStart: `3px solid ${theme.colors.primary}`,
    borderRadius: theme.radius.xl,
    background: `linear-gradient(110deg, ${theme.colors.surfaceActive} 0%, ${theme.colors.surface} 62%, ${theme.colors.background} 100%)`,
    boxShadow: theme.shadows.xs,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
    color: theme.colors.primary,
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.03em',
    lineHeight: 1,
  },
  eyebrowDot: {
    width: '6px',
    height: '6px',
    flexShrink: 0,
    borderRadius: theme.radius.full,
    background: theme.colors.primary,
    boxShadow: `0 0 0 3px ${theme.colors.primaryMuted}`,
  },
  title: {
    fontSize: '28px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.03em',
    lineHeight: 1.2,
  },
  subtitle: {
    fontSize: '14px',
    color: theme.colors.textSecondary,
    margin: `${theme.spacing.sm} 0 0`,
    lineHeight: 1.5,
    maxWidth: '42rem',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    paddingTop: '2px',
  },
}

// ============================================================================
// KPI CARDS
// ============================================================================

export function KpiCard({
  label,
  value,
  accent,
  onClick,
  hint,
  compact,
}: {
  label: string
  value: string | number
  accent?: 'primary' | 'success' | 'warning' | 'error'
  onClick?: () => void
  /** Optional secondary line under the label (Figma KPI captions) */
  hint?: string
  /** Denser padding/type for narrow KPI rows (mobile 3-up) */
  compact?: boolean
}) {
  const accentColors = {
    primary: theme.colors.primary,
    success: theme.colors.success,
    warning: theme.colors.warning,
    error: theme.colors.error,
  }

  const accentColor = accent ? accentColors[accent] : undefined

  return (
    <button
      type="button"
      onClick={onClick}
      data-ui="kpi-card"
      data-interactive={onClick ? 'true' : undefined}
      data-compact={compact ? '1' : undefined}
      className="lg-glass"
      style={{
        ...kpiStyles.card,
        ...(compact ? kpiStyles.cardCompact : {}),
        cursor: onClick ? 'pointer' : 'default',
        ...(accentColor
          ? { boxShadow: `inset 0 -3px 0 0 ${accentColor}, ${theme.shadows.xs}` }
          : {}),
      }}
    >
      <div style={{ ...kpiStyles.row, ...(compact ? kpiStyles.rowCompact : {}) }}>
        <div style={{ ...kpiStyles.value, ...(compact ? kpiStyles.valueCompact : {}) }}>{value}</div>
        <div style={kpiStyles.labelCol}>
          <div style={kpiStyles.labelRow}>
            <span
              aria-hidden="true"
              style={{
                ...kpiStyles.labelDot,
                background: accentColor ?? theme.colors.borderStrong,
              }}
            />
            <div style={{ ...kpiStyles.label, ...(compact ? kpiStyles.labelCompact : {}) }}>
              {label}
            </div>
          </div>
          {hint ? <div style={kpiStyles.hint}>{hint}</div> : null}
        </div>
      </div>
    </button>
  )
}

/**
 * Top metric squares row. Mobile: local horizontal scroll with fixed card
 * floors so the 3rd square is never clipped by page overflow-x:clip.
 * Desktop: equal grid with minmax(0,1fr) so content min-size cannot blow the row.
 */
export function KpiRow({
  children,
  columns = 3,
  isMobile = false,
  style,
}: {
  children: ReactNode
  columns?: number
  isMobile?: boolean
  style?: CSSProperties
}) {
  const renderCompact = (child: ReactNode) =>
    isValidElement(child)
      ? cloneElement(child as ReactElement<{ compact?: boolean }>, { compact: true })
      : child

  if (isMobile && columns <= 2) {
    /* 2-up wrap (tickets/summary) — minmax(0,1fr) prevents content-min blowout */
    return (
      <div
        style={{
          ...kpiRowStyles.mobileWrapGrid,
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          ...style,
        }}
        data-ui="kpi-row"
      >
        {Children.map(children, (child) => (child == null ? null : renderCompact(child)))}
      </div>
    )
  }

  if (isMobile) {
    const gapPx = 12
    const gaps = Math.max(0, columns - 1) * gapPx
    const itemStyle: CSSProperties = {
      ...kpiRowStyles.mobileItem,
      width: `calc((100% - ${gaps}px) / ${columns})`,
      minWidth: columns >= 4 ? 100 : 112,
    }
    return (
      <div style={{ ...kpiRowStyles.mobileWrap, ...style }} data-ui="kpi-row">
        <div style={kpiRowStyles.mobileTrack} data-kpi-track>
          {Children.map(children, (child) =>
            child == null ? null : <div style={itemStyle}>{renderCompact(child)}</div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      style={{
        ...kpiRowStyles.desktopGrid,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        ...style,
      }}
      data-ui="kpi-row"
    >
      {children}
    </div>
  )
}

const kpiRowStyles: Record<string, CSSProperties> = {
  desktopGrid: {
    display: 'grid',
    gap: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
    width: '100%',
    minWidth: 0,
  },
  mobileWrap: {
    marginBottom: theme.spacing.lg,
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    /* Contain scroll — do not let the page gain horizontal overflow */
    overflow: 'hidden',
  },
  mobileWrapGrid: {
    display: 'grid',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.lg,
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
  },
  mobileTrack: {
    display: 'flex',
    flexDirection: 'row-reverse',
    gap: theme.spacing.md,
    overflowX: 'auto',
    overflowY: 'hidden',
    WebkitOverflowScrolling: 'touch',
    scrollSnapType: 'x proximity',
    paddingBottom: 2,
    scrollbarWidth: 'none',
    msOverflowStyle: 'none',
    maxWidth: '100%',
  },
  mobileItem: {
    flex: '0 0 auto',
    scrollSnapAlign: 'start',
  },
}

const kpiStyles: Record<string, CSSProperties> = {
  card: {
    borderRadius: theme.radius.lg,
    padding: `${theme.spacing.lg} ${theme.spacing.xl}`,
    textAlign: 'start',
    transition: `transform ${theme.motion.fast} ease, background ${theme.motion.base} ease, box-shadow ${theme.motion.base} ease`,
    width: '100%',
    minHeight: '92px',
    minWidth: 0,
    boxSizing: 'border-box',
  },
  cardCompact: {
    padding: `${theme.spacing.md} ${theme.spacing.md}`,
    minHeight: '80px',
    borderRadius: theme.radius.lg,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: theme.spacing.md,
    flexDirection: 'row',
    width: '100%',
    minWidth: 0,
  },
  rowCompact: {
    gap: theme.spacing.sm,
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  value: {
    fontSize: '30px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    letterSpacing: '-0.03em',
    lineHeight: 1.1,
    flexShrink: 0,
  },
  valueCompact: {
    fontSize: '24px',
    flexShrink: 1,
    minWidth: 0,
  },
  labelCol: {
    flex: 1,
    minWidth: 0,
    textAlign: 'start',
  },
  labelRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: theme.spacing.sm,
    minWidth: 0,
  },
  labelDot: {
    width: '6px',
    height: '6px',
    borderRadius: theme.radius.full,
    flexShrink: 0,
  },
  label: {
    fontSize: '14px',
    color: theme.colors.textSecondary,
    fontWeight: 500,
    lineHeight: 1.4,
  },
  labelCompact: {
    fontSize: '12px',
    lineHeight: 1.35,
  },
  hint: {
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
    fontSize: '12px',
    color: theme.colors.textMuted,
    marginTop: theme.spacing.xs,
    lineHeight: 1.4,
  },
}

// ============================================================================
// CARD
// ============================================================================

export function Card({
  children,
  title,
  subtitle,
  actions,
  noPadding,
  style,
}: {
  children: ReactNode
  title?: string
  subtitle?: string
  actions?: ReactNode
  noPadding?: boolean
  style?: CSSProperties
}) {
  return (
    <div className="lg-glass" style={{ ...cardStyles.container, ...style }} data-ui="card">
      {(title || actions) && (
        <div style={cardStyles.header}>
          <div>
            {title && <h3 style={cardStyles.title}>{title}</h3>}
            {subtitle && <p style={cardStyles.subtitle}>{subtitle}</p>}
          </div>
          {actions && <div style={cardStyles.actions}>{actions}</div>}
        </div>
      )}
      <div style={noPadding ? {} : cardStyles.content}>{children}</div>
    </div>
  )
}

const cardStyles: Record<string, CSSProperties> = {
  container: {
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: `${theme.spacing.xl} ${theme.spacing.xl} 0`,
    gap: theme.spacing.lg,
  },
  title: {
    fontSize: '16px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.01em',
    lineHeight: 1.35,
  },
  subtitle: {
    fontSize: '13px',
    color: theme.colors.textSecondary,
    margin: `${theme.spacing.xs} 0 0`,
    lineHeight: 1.45,
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
  content: {
    padding: `${theme.spacing.lg} ${theme.spacing.xl} ${theme.spacing.xl}`,
  },
}

// ============================================================================
// BUTTON
// ============================================================================

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  type = 'button',
  disabled,
  loading,
  onClick,
  style: customStyle,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}) {
  const variantStyles: Record<string, CSSProperties> = {
    primary: {
      color: theme.colors.textOnPrimary,
      border: `1px solid ${theme.colors.primary}`,
      background: theme.colors.buttonPrimary,
      boxShadow: theme.shadows.primaryBtn,
    },
    secondary: {
      color: theme.colors.textPrimary,
      border: `1px solid ${theme.colors.borderStrong}`,
      background: theme.colors.buttonSecondary,
    },
    ghost: {
      background: 'transparent',
      color: theme.colors.textSecondary,
      border: '1px solid transparent',
    },
    danger: {
      background: theme.colors.errorMuted,
      color: theme.colors.error,
      border: `1px solid ${theme.colors.borderError}`,
    },
  }

  const sizeStyles: Record<string, CSSProperties> = {
    sm: { padding: '6px 12px', fontSize: '13px', minHeight: '36px', height: '36px' },
    md: { padding: '8px 16px', fontSize: '14px', minHeight: '44px', height: '44px' },
    lg: { padding: '10px 20px', fontSize: '15px', minHeight: '48px', height: '48px' },
  }

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      data-ui="button"
      data-size={size}
      data-variant={variant}
      className={['lg-btn', variant === 'primary' ? 'lg-btn-primary' : '', variant === 'secondary' ? 'lg-glass' : '', className].filter(Boolean).join(' ') || undefined}
      style={{
        ...buttonStyles.base,
        ...variantStyles[variant],
        ...sizeStyles[size],
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        ...customStyle,
      }}
      {...props}
    >
      {loading ? <span style={buttonStyles.loader} /> : children}
    </button>
  )
}

const buttonStyles: Record<string, CSSProperties> = {
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radius.md,
    fontWeight: 600,
    fontFamily: 'inherit',
    lineHeight: 1.2,
    letterSpacing: '-0.01em',
    boxSizing: 'border-box',
    transition: `opacity ${theme.motion.fast} ease, background ${theme.motion.fast} ease, border-color ${theme.motion.fast} ease, box-shadow ${theme.motion.fast} ease, transform ${theme.motion.fast} ease, filter ${theme.motion.fast} ease`,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  loader: {
    width: '16px',
    height: '16px',
    border: '2px solid transparent',
    borderTopColor: 'currentColor',
    borderRadius: theme.radius.full,
    animation: 'spin 0.6s linear infinite',
  },
}

// ============================================================================
// STATUS BADGE
// ============================================================================

export function StatusBadge({
  status,
  size = 'md',
}: {
  status: string
  size?: 'sm' | 'md'
}) {
  const locale = normalizeAppLocale(useLocale())
  const statusConfig: Record<string, { bg: string; text: string }> = {
    NEW: { bg: theme.colors.warningMuted, text: theme.colors.warning },
    ASSIGNED: { bg: theme.colors.blueSoft, text: theme.colors.primary },
    IN_PROGRESS: { bg: theme.colors.blueSoft, text: theme.colors.primary },
    WAITING_PARTS: { bg: theme.colors.warningMuted, text: theme.colors.warning },
    SITE_TOUR: { bg: theme.colors.blueSoft, text: theme.colors.primary },
    PROFESSIONAL_ESCORT: { bg: theme.colors.sand, text: theme.colors.warning },
    CLOSED: { bg: theme.colors.muted, text: theme.colors.textMuted },
    ACTIVE: { bg: theme.colors.successMuted, text: theme.colors.success },
    INACTIVE: { bg: theme.colors.muted, text: theme.colors.textMuted },
    URGENT: { bg: theme.colors.errorMuted, text: theme.colors.error },
    HIGH: { bg: theme.colors.errorMuted, text: theme.colors.error },
    MEDIUM: { bg: theme.colors.blueSoft, text: theme.colors.primary },
    LOW: { bg: theme.colors.muted, text: theme.colors.textMuted },
  }

  const config = statusConfig[status] || { bg: theme.colors.muted, text: theme.colors.textMuted }
  const sizeStyles = {
    sm: { padding: '3px 8px', fontSize: '11px', minHeight: '22px' },
    md: { padding: '4px 10px', fontSize: '12px', minHeight: '26px' },
  }

  return (
    <span
      style={{
        ...badgeStyles.base,
        ...sizeStyles[size],
        background: config.bg,
        color: config.text,
        borderColor: theme.colors.borderSubtle,
      }}
    >
      {ticketStatusLabel(status, locale) || status.replace(/_/g, ' ')}
    </span>
  )
}

const badgeStyles: Record<string, CSSProperties> = {
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.sm,
    border: `1px solid ${theme.colors.borderSubtle}`,
    fontWeight: 600,
    letterSpacing: '0.01em',
    lineHeight: 1.25,
    boxSizing: 'border-box',
    whiteSpace: 'nowrap',
  },
}

// ============================================================================
// PRIORITY DOT
// ============================================================================

export function PriorityDot({ priority }: { priority: string }) {
  const colors: Record<string, string> = {
    URGENT: '#b91c1c',
    HIGH: theme.colors.error,
    MEDIUM: theme.colors.warning,
    LOW: theme.colors.success,
  }

  return (
    <span style={{
      width: '8px',
      height: '8px',
      borderRadius: '50%',
      background: colors[priority] || theme.colors.textMuted,
      display: 'inline-block',
      flexShrink: 0,
    }} />
  )
}

// ============================================================================
// SEARCH INPUT
// ============================================================================

export function SearchInput({
  value,
  onChange,
  placeholder = 'חיפוש...',
  style,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  style?: CSSProperties
}) {
  return (
    <div className="app-search-input-root" style={{ ...searchStyles.container, ...style }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={theme.colors.textMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={searchStyles.icon}>
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={searchStyles.input}
      />
    </div>
  )
}

const searchStyles: Record<string, CSSProperties> = {
  container: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    maxWidth: '320px',
  },
  icon: {
    position: 'absolute',
    /* Physical left — sits at reading-end in RTL so Hebrew text keeps full start edge */
    left: '14px',
    pointerEvents: 'none',
  },
  input: {
    width: '100%',
    height: '44px',
    minHeight: '44px',
    padding: '10px 16px 10px 44px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.inputBorder}`,
    background: theme.colors.inputBackground,
    fontSize: '15px',
    fontFamily: 'inherit',
    color: theme.colors.textPrimary,
    outline: 'none',
    transition: `border-color ${theme.motion.fast} ease, box-shadow ${theme.motion.fast} ease`,
    boxSizing: 'border-box',
  },
}

// ============================================================================
// FILTER TABS
// ============================================================================

export function FilterTabs({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: string }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="app-filter-tabs" style={filterTabStyles.container}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          onClick={() => onChange(option.value)}
          style={{
            ...filterTabStyles.tab,
            ...(value === option.value ? filterTabStyles.tabActive : {}),
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const filterTabStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    gap: '4px',
    padding: '4px',
    background: theme.colors.muted,
    borderRadius: theme.radius.md,
  },
  tab: {
    padding: '10px 16px',
    minHeight: '44px',
    borderRadius: theme.radius.sm,
    border: 'none',
    background: 'transparent',
    color: theme.colors.textMuted,
    fontSize: '14px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  tabActive: {
    background: theme.colors.surface,
    color: theme.colors.textPrimary,
    boxShadow: theme.shadows.xs,
  },
}

// ============================================================================
// SELECT
// ============================================================================

export function Select({
  value,
  onChange,
  options,
  placeholder,
  style,
}: {
  value: string
  onChange: (value: string) => void
  options: { label: string; value: string }[]
  placeholder?: string
  style?: CSSProperties
}) {
  return (
    <select
      className="app-select-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      style={{ ...selectStyles.select, ...style }}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

const selectStyles: Record<string, CSSProperties> = {
  select: {
    height: '44px',
    minHeight: '44px',
    padding: '8px 40px 8px 14px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.inputBorder}`,
    background: theme.colors.inputBackground,
    fontSize: '15px',
    fontFamily: 'inherit',
    fontWeight: 500,
    color: theme.colors.textPrimary,
    cursor: 'pointer',
    minWidth: '140px',
    boxSizing: 'border-box',
    lineHeight: 1.2,
  },
}

// ============================================================================
// DRAWER
// ============================================================================

const DRAWER_FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function useFocusTrap(
  active: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onEscape: () => void
) {
  const onEscapeRef = useRef(onEscape)

  useEffect(() => {
    onEscapeRef.current = onEscape
  }, [onEscape])

  useEffect(() => {
    if (!active) return

    const root = containerRef.current
    if (!root) return

    const getFocusables = () =>
      Array.from(root.querySelectorAll<HTMLElement>(DRAWER_FOCUSABLE)).filter(
        (el) => el.offsetParent !== null
      )

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onEscapeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const focusables = getFocusables()
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active, containerRef])
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  isMobile,
  /** Desktop only. Default `center` (canon); `side` only for rare tool sheets. */
  placement = 'center',
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  /** Sticky action bar — stays visible above mobile bottom nav while form body scrolls. */
  footer?: ReactNode
  isMobile?: boolean
  placement?: 'side' | 'center'
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(open, panelRef, onClose)

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null

  const mobile = !!isMobile
  const centered = !mobile && placement === 'center'
  // Portal to body. main uses overflow-x:clip, which traps z-index inside it,
  // so a fixed overlay there stops above the floating tab bar.
  const panelStyle: CSSProperties = mobile
    ? drawerStyles.panelMobile
    : centered
      ? drawerStyles.panelCenter
      : { ...drawerStyles.panelSide, width: '560px' }
  const contentStyle: CSSProperties = {
    ...drawerStyles.content,
    ...(centered ? drawerStyles.contentCenter : null),
    paddingBottom: footer ? '24px' : 'calc(24px + env(safe-area-inset-bottom, 0px))',
  }
  const footerStyle: CSSProperties = {
    ...drawerStyles.footer,
    paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
  }
  const headerStyle: CSSProperties = {
    ...drawerStyles.header,
    ...(centered ? drawerStyles.headerCenter : null),
    /* Bottom sheet is not under the status bar; side drawer may be (iPad notch). */
    paddingTop: mobile
      ? '16px'
      : centered
        ? undefined
        : 'calc(24px + env(safe-area-inset-top, 0px))',
  }

  const panel = (
    <div
      ref={panelRef}
      style={panelStyle}
      data-drawer-panel={mobile ? 'mobile' : centered ? 'center' : 'desktop'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-title"
      onClick={centered ? (e) => e.stopPropagation() : undefined}
    >
      <div style={headerStyle}>
        {mobile && (
          <div style={drawerStyles.dragHandleWrap} aria-hidden>
            <div style={drawerStyles.dragHandle} />
          </div>
        )}
        <div style={{ minWidth: 0, flex: 1, paddingInlineEnd: '8px' }}>
          <h2 id="drawer-title" style={drawerStyles.title}>
            {title}
          </h2>
          {subtitle && <p style={drawerStyles.subtitle}>{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          style={drawerStyles.closeButton}
          aria-label="סגירה"
          data-drawer-close
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
      <div style={contentStyle}>{children}</div>
      {footer ? <div style={footerStyle}>{footer}</div> : null}
    </div>
  )

  if (centered) {
    return createPortal(
      <div
        style={drawerStyles.overlayCenter}
        onClick={onClose}
        role="presentation"
      >
        {panel}
      </div>,
      document.body
    )
  }

  return createPortal(
    <>
      <div style={drawerStyles.overlay} onClick={onClose} aria-hidden />
      {panel}
    </>,
    document.body
  )
}

const drawerStyles: Record<string, CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: theme.colors.overlay,
    zIndex: 300,
    animation: 'fadeIn 0.2s ease',
  },
  overlayCenter: {
    position: 'fixed',
    inset: 0,
    zIndex: 320,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
    background: theme.colors.overlay,
    backdropFilter: 'blur(6px)',
    WebkitBackdropFilter: 'blur(6px)',
    animation: 'fadeIn 0.2s ease',
  },
  panelSide: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    background: theme.colors.surface,
    zIndex: 301,
    display: 'flex',
    flexDirection: 'column',
    animation: 'slideInRight 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
    maxWidth: '100%',
  },
  panelCenter: {
    width: 'min(720px, calc(100vw - 48px))',
    height: 'min(720px, calc(100vh - 64px))',
    maxHeight: 'calc(100vh - 64px)',
    display: 'flex',
    flexDirection: 'column',
    background: theme.colors.surfaceElevated,
    borderRadius: theme.radius.xl,
    border: `1px solid ${theme.colors.border}`,
    boxShadow: theme.shadows.xl,
    overflow: 'hidden',
    animation: 'hubModalIn 0.22s ease',
    transformOrigin: 'center center',
    zIndex: 321,
  },
  panelMobile: {
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: 0,
    top: 'auto',
    width: '100%',
    maxHeight: 'min(92dvh, 100svh)',
    background: theme.colors.surface,
    zIndex: 301,
    display: 'flex',
    flexDirection: 'column',
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    boxShadow: '0 -8px 40px rgba(0, 0, 0, 0.12)',
    maxWidth: '100%',
    boxSizing: 'border-box',
    WebkitOverflowScrolling: 'touch',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: '24px',
    borderBottom: `1px solid ${theme.colors.border}`,
    flexShrink: 0,
    flexWrap: 'wrap',
    gap: '8px',
  },
  headerCenter: {
    padding: `${theme.spacing.xl} ${theme.spacing.xl} ${theme.spacing.lg}`,
    borderBottom: `1px solid ${theme.colors.borderSubtle}`,
    background: `linear-gradient(180deg, ${theme.colors.blueSoft} 0%, ${theme.colors.surface} 72%)`,
    flexWrap: 'nowrap',
  },
  contentCenter: {
    background: theme.colors.background,
  },
  dragHandleWrap: {
    width: '100%',
    display: 'flex',
    justifyContent: 'center',
    paddingBottom: '8px',
    flexBasis: '100%',
  },
  dragHandle: {
    width: '40px',
    height: '4px',
    borderRadius: theme.radius.full,
    background: theme.colors.borderStrong,
  },
  title: {
    fontSize: '20px',
    fontWeight: 700,
    color: theme.colors.textPrimary,
    margin: 0,
  },
  subtitle: {
    fontSize: '14px',
    color: theme.colors.textMuted,
    margin: '4px 0 0',
  },
  closeButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '44px',
    height: '44px',
    borderRadius: theme.radius.md,
    background: 'transparent',
    color: theme.colors.textMuted,
    border: 'none',
    cursor: 'pointer',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    WebkitOverflowScrolling: 'touch',
    overscrollBehavior: 'contain',
    padding: '24px',
    touchAction: 'manipulation',
  },
  footer: {
    flexShrink: 0,
    padding: '16px 24px',
    borderTop: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
  },
}

// ============================================================================
// EMPTY STATE - single unified version
// ============================================================================

export function EmptyState({
  title,
  description,
  message,
  action,
}: {
  title: string
  description?: string
  message?: string
  action?: ReactNode | { label: string; onClick: () => void }
}) {
  const displayText = description || message

  const renderAction = () => {
    if (!action) return null
    if (typeof action === 'object' && 'label' in (action as object) && 'onClick' in (action as object)) {
      const a = action as { label: string; onClick: () => void }
      return (
        <div style={emptyStateStyles.action}>
          <Button variant="primary" size="md" type="button" onClick={a.onClick}>
            {a.label}
          </Button>
        </div>
      )
    }
    return <div style={emptyStateStyles.action}>{action as ReactNode}</div>
  }

  return (
    <div style={emptyStateStyles.container}>
      <div style={emptyStateStyles.icon}>
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke={theme.colors.textMuted} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 8v13H3V8" />
          <path d="M1 3h22v5H1z" />
          <path d="M10 12h4" />
        </svg>
      </div>
      <h3 style={emptyStateStyles.title}>{title}</h3>
      {displayText && <p style={emptyStateStyles.description}>{displayText}</p>}
      {renderAction()}
    </div>
  )
}

const emptyStateStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: `${theme.spacing.xxxl} ${theme.spacing.xl}`,
    textAlign: 'center',
    gap: 0,
  },
  icon: {
    marginBottom: theme.spacing.lg,
    opacity: 0.45,
    width: '64px',
    height: '64px',
    borderRadius: theme.radius.lg,
    background: theme.colors.surfaceInset,
    border: `1px solid ${theme.colors.border}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: '16px',
    fontWeight: 600,
    color: theme.colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.01em',
    lineHeight: 1.35,
  },
  description: {
    fontSize: '14px',
    color: theme.colors.textMuted,
    margin: `${theme.spacing.sm} 0 0`,
    maxWidth: '320px',
    lineHeight: 1.5,
  },
  action: {
    marginTop: theme.spacing.xl,
  },
}

// ============================================================================
// LOADING SPINNER
// ============================================================================

export function LoadingSpinner({
  size = 'md',
  /** Full-page / section loads show tenant logo (same as route transitions). Inline `sm` stays a spinner. */
  withLogo,
}: {
  size?: 'sm' | 'md' | 'lg'
  withLogo?: boolean
}) {
  const branded = withLogo ?? size !== 'sm'
  if (branded) {
    return <PageTransitionLoader compact={size !== 'lg'} />
  }

  const sizes = { sm: '20px', md: '32px', lg: '48px' }

  return (
    <div style={{
      width: sizes[size],
      height: sizes[size],
      border: `3px solid ${theme.colors.border}`,
      borderTopColor: theme.colors.primary,
      borderRadius: '50%',
      animation: 'spin 0.8s linear infinite',
    }} />
  )
}

// ============================================================================
// ACTIVITY ITEM
// ============================================================================

export function ActivityItem({
  icon,
  title,
  description,
  time,
}: {
  icon: ReactNode
  title: string
  description?: string
  time: string
}) {
  return (
    <div style={activityStyles.container}>
      <div style={activityStyles.iconWrap}>{icon}</div>
      <div style={activityStyles.content}>
        <div style={activityStyles.title}>{title}</div>
        {description && <div style={activityStyles.description}>{description}</div>}
      </div>
      <div style={activityStyles.time}>{time}</div>
    </div>
  )
}

const activityStyles: Record<string, CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '12px',
    padding: '12px 0',
    borderBottom: `1px solid ${theme.colors.border}`,
  },
  iconWrap: {
    width: '32px',
    height: '32px',
    borderRadius: theme.radius.full,
    background: theme.colors.muted,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: '14px',
    fontWeight: 500,
    color: theme.colors.textPrimary,
  },
  description: {
    fontSize: '13px',
    color: theme.colors.textMuted,
    marginTop: '2px',
  },
  time: {
    fontSize: '12px',
    color: theme.colors.textMuted,
  },
}

// ============================================================================
// ERROR STATE
// ============================================================================

export function ErrorState({
  title = 'משהו השתבש',
  message = 'לא הצלחנו לטעון את הנתונים. נסו שוב.',
  retryLabel = 'נסה שוב',
  onRetry,
}: {
  title?: string
  message?: string
  retryLabel?: string
  onRetry?: () => void
}) {
  return (
    <Card>
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 24px',
        textAlign: 'center',
        gap: '16px',
      }}>
        <div style={{
          width: '48px',
          height: '48px',
          borderRadius: theme.radius.full,
          background: '#FEE2E2',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#DC2626',
          fontSize: '24px',
        }}>
          !
        </div>
        <div>
          <div style={{ fontSize: '16px', fontWeight: 600, color: theme.colors.textPrimary, marginBottom: '4px' }}>
            {title}
          </div>
          <div style={{ fontSize: '14px', color: theme.colors.textMuted }}>
            {message}
          </div>
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" type="button" onClick={onRetry}>
            {retryLabel}
          </Button>
        )}
      </div>
    </Card>
  )
}
