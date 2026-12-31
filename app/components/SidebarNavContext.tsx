'use client'

import { usePathname } from 'next/navigation'
import { useLocale } from 'next-intl'
import { sidebarNavLabel } from '@/lib/i18n/nav-labels'
import { normalizeAppLocale } from '@/lib/i18n/locales'
import { isResidentPortalPath } from '@/lib/is-resident-portal-path'
import { isWorkerPortalPath } from '@/lib/is-worker-portal-path'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createClient } from '@/utils/supabase/client'
import { resolveBinoClientIdForBrowser } from '@/lib/bamakor-client'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import {
  appendAddonsNavAlways,
  enabledAddonKeysFromEntitlements,
  getLockedAddonsCountFromEntitlements,
  injectPaidAddonNavItems,
} from '@/lib/addons/addons-nav'
import { parseEnabledNavFeaturesFromDb } from '@/lib/client/client-nav-features'
import { navIdsForEnabledAddonKeys } from '@/lib/addons/paid-addons'
import {
  DEFAULT_SIDEBAR_NAV_ORDER,
  applySidebarNavLabels,
  parseSidebarNavOrderFromDb,
  parseSidebarNavLabelsFromDb,
  resolveSidebarNavItems,
  splitMobileBottomNav,
  AUTOMATION_OPEN_EVENT,
  withAutomationNav,
  type SidebarNavItem,
  type SidebarNavItemId,
  type SidebarNavLabels,
} from '@/lib/sidebar-nav'
import { NAV_CACHE_PREFIX, tryReadSessionBoundClientId } from '@/lib/tenant/tenant-browser-cache'
import { usePaidAddons } from './PaidAddonsContext'
import { useAppRefreshListener } from '@/lib/hooks/use-app-refresh'

type SidebarNavContextValue = {
  navItems: SidebarNavItem[]
  mobileBottomPrimary: SidebarNavItem[]
  mobileBottomMore: SidebarNavItem[]
  orderIds: SidebarNavItemId[]
  enabledFeatures: SidebarNavItemId[] | null
  lockedAddonsCount: number
  isBootstrapped: boolean
  refreshNav: () => Promise<void>
  setLocalOrderIds: (ids: SidebarNavItemId[]) => void
}

const defaultItems = appendAddonsNavAlways(resolveSidebarNavItems(null, null))
const defaultSplit = splitMobileBottomNav(defaultItems)

const SidebarNavContext = createContext<SidebarNavContextValue>({
  navItems: defaultItems,
  mobileBottomPrimary: defaultSplit.primary,
  mobileBottomMore: defaultSplit.more,
  orderIds: [...DEFAULT_SIDEBAR_NAV_ORDER],
  enabledFeatures: null,
  lockedAddonsCount: 0,
  isBootstrapped: false,
  refreshNav: async () => {},
  setLocalOrderIds: () => {},
})

const NAV_CACHE_TTL = 5 * 60 * 1000
/** Keep expired cache for first paint; refetch in background (SWR). */
const NAV_CACHE_STALE_MAX_MS = 24 * 60 * 60 * 1000
/** Min interval between background refetches (tab focus / auth). */
const NAV_REFETCH_MIN_INTERVAL_MS = 60 * 1000

type NavCachePayload = {
  orderIds: SidebarNavItemId[]
  enabledFeatures: SidebarNavItemId[] | null
  navLabels: SidebarNavLabels
  palgatePilot?: boolean
  automationOpen?: number | null
}

function readNavCache(
  clientId: string,
  opts?: { allowStale?: boolean }
): (NavCachePayload & { ts: number; stale: boolean }) | null {
  try {
    const raw = localStorage.getItem(`${NAV_CACHE_PREFIX}${clientId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as {
      orderIds: unknown
      enabledFeatures?: unknown
      navLabels?: unknown
      palgatePilot?: unknown
      automationOpen?: unknown
      ts: number
    }
    if (typeof parsed.ts !== 'number') return null
    const age = Date.now() - parsed.ts
    const stale = age >= NAV_CACHE_TTL
    if (stale && !opts?.allowStale) return null
    if (stale && age >= NAV_CACHE_STALE_MAX_MS) return null
    const orderIds = parseSidebarNavOrderFromDb(parsed.orderIds)
    if (!orderIds) return null
    return {
      orderIds,
      enabledFeatures: parseEnabledNavFeaturesFromDb(parsed.enabledFeatures ?? null),
      navLabels: parseSidebarNavLabelsFromDb(parsed.navLabels ?? null),
      palgatePilot: parsed.palgatePilot === true,
      automationOpen: parsed.automationOpen === undefined ? undefined : typeof parsed.automationOpen === 'number' ? parsed.automationOpen : null,
      ts: parsed.ts,
      stale,
    }
  } catch {}
  return null
}

function writeNavCache(clientId: string, payload: NavCachePayload) {
  try {
    localStorage.setItem(`${NAV_CACHE_PREFIX}${clientId}`, JSON.stringify({ ...payload, ts: Date.now() }))
  } catch {}
}

function readInitialNavState(): {
  orderIds: SidebarNavItemId[]
  enabledFeatures: SidebarNavItemId[] | null
  navLabels: SidebarNavLabels
  palgatePilot: boolean
  automationOpen: number | null
  isBootstrapped: boolean
  ts: number
} {
  const empty = {
    orderIds: [...DEFAULT_SIDEBAR_NAV_ORDER] as SidebarNavItemId[],
    enabledFeatures: null as SidebarNavItemId[] | null,
    navLabels: {} as SidebarNavLabels,
    palgatePilot: false,
    automationOpen: null,
    isBootstrapped: false,
    ts: 0,
  }
  if (typeof window === 'undefined') return empty
  const cid = tryReadSessionBoundClientId()
  if (!cid) return empty
  const cached = readNavCache(cid, { allowStale: true })
  if (!cached) return empty
  return {
    orderIds: cached.orderIds,
    enabledFeatures: cached.enabledFeatures,
    navLabels: cached.navLabels,
    palgatePilot: cached.palgatePilot === true,
    automationOpen: cached.automationOpen ?? null,
    isBootstrapped: true,
    ts: cached.ts,
  }
}

/** Client-side mirror of nav-config `withParkingPilotOrder` — keeps stale caches honest. */
function withParkingPilotOrderLocal(
  order: SidebarNavItemId[],
  pilot: boolean
): SidebarNavItemId[] {
  if (!pilot) return order.filter((id) => id !== 'parking')
  if (order.includes('parking')) return order
  const next = [...order]
  const ticketsIdx = next.indexOf('tickets')
  if (ticketsIdx >= 0) next.splice(ticketsIdx + 1, 0, 'parking')
  else next.push('parking')
  return next
}

function buildNavItems(
  orderIds: SidebarNavItemId[],
  enabledFeatures: SidebarNavItemId[] | null,
  enabledAddonKeys: string[],
  navLabels: SidebarNavLabels,
  includeParkingPilot = false
): SidebarNavItem[] {
  const paidNavIds = new Set(navIdsForEnabledAddonKeys(enabledAddonKeys))
  const orderForResolve = withParkingPilotOrderLocal(orderIds, includeParkingPilot)
  const base = resolveSidebarNavItems(orderForResolve, enabledFeatures, paidNavIds, null, {
    includeParkingPilot,
  })
  const withPaid = injectPaidAddonNavItems(base, enabledAddonKeys)
  return applySidebarNavLabels(appendAddonsNavAlways(withPaid), navLabels)
}

function localizeNavItems(items: SidebarNavItem[], locale: string, custom: SidebarNavLabels): SidebarNavItem[] {
  const appLocale = normalizeAppLocale(locale)
  if (appLocale === 'he') return items
  return items.map((item) => {
    if (item.id !== 'addons' && item.id !== 'automation' && custom[item.id as SidebarNavItemId]) {
      return item
    }
    return { ...item, label: sidebarNavLabel(item.id, appLocale) }
  })
}

type LoadNavOptions = {
  /** Skip localStorage hydration — use after sign-in or explicit refresh. */
  skipCache?: boolean
  /** Force network even when localStorage TTL is still valid. */
  forceNetwork?: boolean
  /** One retry after a 401, once middleware may have rotated the auth cookies. */
  authRetry?: boolean
}

const NAV_AUTH_REQUIRED = 'נדרשת התחברות'

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function SidebarNavProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const locale = useLocale()
  const isWorker = isWorkerPortalPath(pathname)
  const isResident = isResidentPortalPath(pathname)
  const skipManagerNav = isWorker || isResident
  const { addons, isBootstrapped: addonsReady } = usePaidAddons()

  // First render must match the server. Cache is applied in useLayoutEffect before paint.
  const [orderIds, setOrderIds] = useState<SidebarNavItemId[]>([...DEFAULT_SIDEBAR_NAV_ORDER])
  const [enabledFeatures, setEnabledFeatures] = useState<SidebarNavItemId[] | null>(null)
  const [navLabels, setNavLabels] = useState<SidebarNavLabels>({})
  const [palgatePilot, setPalgatePilot] = useState(false)
  const [automationOpen, setAutomationOpen] = useState<number | null>(null)
  const [isBootstrapped, setIsBootstrapped] = useState(false)

  const loadGenerationRef = useRef(0)
  const lastSuccessfulFetchRef = useRef(0)
  const hasSessionRef = useRef(false)
  const sawInitialSessionRef = useRef(false)
  /** Last known enabled addon keys — never flash to [] while entitlements reload. */
  const stableAddonKeysRef = useRef<string[]>(enabledAddonKeysFromEntitlements(addons))

  const enabledAddonKeys = useMemo(() => {
    const next = enabledAddonKeysFromEntitlements(addons)
    if (addonsReady) {
      stableAddonKeysRef.current = next
      return next
    }
    // Entitlements still loading: keep previous keys so auto-addons don't vanish/reappear.
    if (stableAddonKeysRef.current.length > 0) return stableAddonKeysRef.current
    return next
  }, [addons, addonsReady])

  const applyNavState = useCallback(
    (
      ids: SidebarNavItemId[],
      enabled: SidebarNavItemId[] | null,
      labels: SidebarNavLabels,
      pilot = false
    ) => {
      setOrderIds(ids)
      setEnabledFeatures(enabled)
      setNavLabels(labels)
      setPalgatePilot(pilot)
    },
    []
  )

  const loadNav = useCallback(
    async (options?: LoadNavOptions) => {
      const generation = ++loadGenerationRef.current
      let hadCachedState = false

      try {
        const clientId = await resolveBinoClientIdForBrowser()
        if (generation !== loadGenerationRef.current) return

        if (!options?.skipCache) {
          const cached = readNavCache(clientId, { allowStale: true })
          if (cached) {
            hadCachedState = true
            setAutomationOpen(cached.automationOpen ?? null)
            applyNavState(
              cached.orderIds,
              cached.enabledFeatures,
              cached.navLabels,
              cached.palgatePilot === true
            )
            setIsBootstrapped(true)
            lastSuccessfulFetchRef.current = cached.ts
            // Fresh cache: skip network. Stale: paint immediately, refresh below.
            if (!cached.stale && !options?.forceNetwork && cached.automationOpen !== undefined) return
          }
        }

        const res = await fetchWithTimeout('/api/client/nav-config')
        if (generation !== loadGenerationRef.current) return

        const json = (await res.json().catch(() => ({}))) as {
          sidebar_nav_order?: unknown
          sidebar_nav_labels?: unknown
          enabled_nav_features?: unknown
          palgate_pilot?: boolean
          automation_open?: number | null
          error?: string
        }
        if (!res.ok) {
          const message = json.error || `nav-config ${res.status}`
          // Middleware may have rotated the token on this 401 response.
          // Retry once so the next request sends the fresh cookies.
          if (res.status === 401 && message === NAV_AUTH_REQUIRED && !options?.authRetry) {
            await sleep(200)
            if (generation !== loadGenerationRef.current) return
            await loadNav({ ...options, authRetry: true })
            return
          }
          throw new Error(message)
        }

        const parsedOrder = parseSidebarNavOrderFromDb(json.sidebar_nav_order)
        const parsedEnabled = parseEnabledNavFeaturesFromDb(json.enabled_nav_features)
        const parsedLabels = parseSidebarNavLabelsFromDb(json.sidebar_nav_labels)
        const nextPilot = json.palgate_pilot === true
        // Keep addon ids from DB order so enabled tenants can pin them via settings;
        // resolveSidebarNavItems filters by paidNavIds at render time.
        const nextIds =
          parsedOrder && parsedOrder.length > 0
            ? parsedOrder
            : [...DEFAULT_SIDEBAR_NAV_ORDER]
        applyNavState(nextIds, parsedEnabled, parsedLabels, nextPilot)
        const nextAutomation = typeof json.automation_open === 'number' ? json.automation_open : null
        setAutomationOpen(nextAutomation)
        writeNavCache(clientId, {
          orderIds: nextIds,
          enabledFeatures: parsedEnabled,
          navLabels: parsedLabels,
          palgatePilot: nextPilot,
          automationOpen: nextAutomation,
        })
        lastSuccessfulFetchRef.current = Date.now()
      } catch (e) {
        if (generation !== loadGenerationRef.current) return
        const message = e instanceof Error ? e.message : e
        // No session yet (login, public pages, auth still hydrating) is expected.
        // console.error opens the Next.js dev overlay; a slow nav fetch already falls back.
        if (message !== NAV_AUTH_REQUIRED) {
          console.warn('[SidebarNav] load failed:', message)
        }
        if (!hadCachedState) {
          applyNavState([...DEFAULT_SIDEBAR_NAV_ORDER], null, {}, false)
        }
      } finally {
        if (generation === loadGenerationRef.current) {
          setIsBootstrapped(true)
        }
      }
    },
    [applyNavState]
  )

  const maybeRefetchNav = useCallback(
    (options?: LoadNavOptions) => {
      const elapsed = Date.now() - lastSuccessfulFetchRef.current
      if (lastSuccessfulFetchRef.current > 0 && elapsed < NAV_REFETCH_MIN_INTERVAL_MS) return
      void loadNav(options)
    },
    [loadNav]
  )

  // SSR leaves DEFAULT order in useState; re-seed from localStorage before paint.
  useLayoutEffect(() => {
    if (skipManagerNav) return
    const hydrated = readInitialNavState()
    if (!hydrated.isBootstrapped) return
    setAutomationOpen(hydrated.automationOpen)
    applyNavState(
      hydrated.orderIds,
      hydrated.enabledFeatures,
      hydrated.navLabels,
      hydrated.palgatePilot
    )
    setIsBootstrapped(true)
    lastSuccessfulFetchRef.current = hydrated.ts
  }, [skipManagerNav, applyNavState])

  // Wait for INITIAL_SESSION. Calling getUser() on mount throws «נדרשת התחברות»
  // before the cookie session is loaded (and on every public page).
  // Do not call Supabase from inside the callback — it runs under the auth lock.
  useEffect(() => {
    if (skipManagerNav) {
      setIsBootstrapped(true)
      return
    }
    const supabase = createClient()
    let cancelled = false
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const authed = Boolean(session?.user)
      if (event === 'SIGNED_OUT' || !authed) {
        hasSessionRef.current = false
      } else {
        hasSessionRef.current = true
      }

      if (event === 'INITIAL_SESSION') {
        sawInitialSessionRef.current = true
        window.setTimeout(() => {
          if (cancelled) return
          if (session?.user) void loadNav()
          else setIsBootstrapped(true)
        }, 0)
        return
      }

      // Recovery emits SIGNED_IN before INITIAL_SESSION. The first load is
      // INITIAL_SESSION; a later SIGNED_IN is a real sign-in or tab resume.
      if (event === 'SIGNED_IN' && session?.user && sawInitialSessionRef.current) {
        window.setTimeout(() => {
          if (cancelled) return
          void loadNav({ skipCache: true, forceNetwork: true })
        }, 0)
      }
    })
    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [skipManagerNav, loadNav])

  useEffect(() => {
    if (skipManagerNav) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (!hasSessionRef.current) return
      maybeRefetchNav({ forceNetwork: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [skipManagerNav, maybeRefetchNav])

  useAppRefreshListener(
    useCallback(() => {
      if (skipManagerNav || !hasSessionRef.current) return
      void loadNav({ skipCache: true, forceNetwork: true })
    }, [skipManagerNav, loadNav])
  )

  const lockedAddonsCount = useMemo(
    () => getLockedAddonsCountFromEntitlements(addons),
    [addons]
  )

  useEffect(() => {
    const sync = (e: Event) => {
      const count = (e as CustomEvent<number>).detail
      if (typeof count === 'number') setAutomationOpen((prev) => (prev === null ? prev : count))
    }
    window.addEventListener(AUTOMATION_OPEN_EVENT, sync)
    return () => window.removeEventListener(AUTOMATION_OPEN_EVENT, sync)
  }, [])

  const wasOnAutomationRef = useRef(false)
  useEffect(() => {
    const onAutomation = pathname === '/automation'
    if (wasOnAutomationRef.current && !onAutomation && hasSessionRef.current) void loadNav({ skipCache: true, forceNetwork: true })
    wasOnAutomationRef.current = onAutomation
  }, [pathname, loadNav])

  const navItems = useMemo(
    () =>
      localizeNavItems(
        withAutomationNav(buildNavItems(
          orderIds,
          enabledFeatures,
          enabledAddonKeys,
          navLabels,
          palgatePilot || orderIds.includes('parking')
        ), automationOpen),
        locale,
        navLabels
      ),
    [orderIds, enabledFeatures, enabledAddonKeys, navLabels, palgatePilot, automationOpen, locale]
  )

  const { primary: mobileBottomPrimary, more: mobileBottomMore } = useMemo(
    () => splitMobileBottomNav(navItems),
    [navItems]
  )

  const setLocalOrderIds = useCallback(
    (ids: SidebarNavItemId[]) => {
      applyNavState(ids, enabledFeatures, navLabels, palgatePilot)
    },
    [applyNavState, enabledFeatures, navLabels, palgatePilot]
  )

  const refreshNav = useCallback(
    () => loadNav({ skipCache: true, forceNetwork: true }),
    [loadNav]
  )

  const value = useMemo(
    () => ({
      navItems,
      mobileBottomPrimary,
      mobileBottomMore,
      orderIds,
      enabledFeatures,
      lockedAddonsCount,
      isBootstrapped,
      refreshNav,
      setLocalOrderIds,
    }),
    [
      navItems,
      mobileBottomPrimary,
      mobileBottomMore,
      orderIds,
      enabledFeatures,
      lockedAddonsCount,
      isBootstrapped,
      refreshNav,
      setLocalOrderIds,
    ]
  )

  return <SidebarNavContext.Provider value={value}>{children}</SidebarNavContext.Provider>
}

export function useSidebarNav(): SidebarNavContextValue {
  return useContext(SidebarNavContext)
}
