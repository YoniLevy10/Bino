'use client'

import { usePathname } from 'next/navigation'
import { isWorkerPortalPath } from '@/lib/is-worker-portal-path'
import { isResidentPortalPath } from '@/lib/is-resident-portal-path'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { resolveBinoClientIdForBrowser } from '@/lib/bamakor-client'
import { PAID_ADDON_KEYS, type AddonEntitlement, type PaidAddonKey } from '@/lib/addons/paid-addons'
import { ADDONS_CACHE_PREFIX, tryReadSessionBoundClientId } from '@/lib/tenant/tenant-browser-cache'
import { useAppRefreshListener } from '@/lib/hooks/use-app-refresh'
import { createClient } from '@/utils/supabase/client'

export type { AddonEntitlement }

type PaidAddonsContextValue = {
  isBootstrapped: boolean
  catalogMissing: boolean
  addons: AddonEntitlement[]
  hasAddon: (key: PaidAddonKey | string) => boolean
  getAddon: (key: PaidAddonKey | string) => AddonEntitlement | undefined
  refresh: () => Promise<void>
}

const PaidAddonsContext = createContext<PaidAddonsContextValue>({
  isBootstrapped: false,
  catalogMissing: false,
  addons: [],
  hasAddon: () => false,
  getAddon: () => undefined,
  refresh: async () => {},
})

const ADDONS_CACHE_TTL = 5 * 60 * 1000
const ADDONS_CACHE_STALE_MAX_MS = 24 * 60 * 60 * 1000
const ADDONS_REFETCH_MIN_INTERVAL_MS = 60 * 1000

type AddonsCachePayload = {
  addons: AddonEntitlement[]
  catalogMissing: boolean
  ts: number
  stale?: boolean
}

function readAddonsCache(
  clientId: string,
  opts?: { allowStale?: boolean }
): AddonsCachePayload | null {
  try {
    const raw = localStorage.getItem(`${ADDONS_CACHE_PREFIX}${clientId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AddonsCachePayload
    if (!Array.isArray(parsed.addons) || typeof parsed.ts !== 'number') return null
    const age = Date.now() - parsed.ts
    const stale = age >= ADDONS_CACHE_TTL
    if (stale && !opts?.allowStale) return null
    if (stale && age >= ADDONS_CACHE_STALE_MAX_MS) return null
    return { ...parsed, stale }
  } catch {
    return null
  }
}

function writeAddonsCache(clientId: string, payload: Omit<AddonsCachePayload, 'ts'>) {
  try {
    localStorage.setItem(
      `${ADDONS_CACHE_PREFIX}${clientId}`,
      JSON.stringify({ ...payload, ts: Date.now() } satisfies AddonsCachePayload)
    )
  } catch {}
}

function readInitialAddonsState(): {
  addons: AddonEntitlement[]
  catalogMissing: boolean
  isBootstrapped: boolean
  ts: number
} {
  if (typeof window === 'undefined') {
    return { addons: [], catalogMissing: false, isBootstrapped: false, ts: 0 }
  }
  const cid = tryReadSessionBoundClientId()
  if (!cid) return { addons: [], catalogMissing: false, isBootstrapped: false, ts: 0 }
  const cached = readAddonsCache(cid, { allowStale: true })
  if (!cached) return { addons: [], catalogMissing: false, isBootstrapped: false, ts: 0 }
  return {
    addons: cached.addons,
    catalogMissing: cached.catalogMissing,
    isBootstrapped: true,
    ts: cached.ts,
  }
}

type LoadOptions = {
  forceNetwork?: boolean
  skipCache?: boolean
  /** One retry after a 401, once login cookies have settled. */
  authRetry?: boolean
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function PaidAddonsProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const isWorker = isWorkerPortalPath(pathname)
  const isResident = isResidentPortalPath(pathname)
  const skipManagerAddons = isWorker || isResident
  // First render must match the server. Cache is applied in useLayoutEffect before paint.
  const [isBootstrapped, setIsBootstrapped] = useState(false)
  const [catalogMissing, setCatalogMissing] = useState(false)
  const [addons, setAddons] = useState<AddonEntitlement[]>([])
  const lastNetworkFetchRef = useRef(0)
  const loadGenerationRef = useRef(0)
  const sawInitialSessionRef = useRef(false)
  const hasSessionRef = useRef(false)
  const prevPathnameRef = useRef(pathname)
  const addonsCountRef = useRef(0)
  addonsCountRef.current = addons.length

  const load = useCallback(async (opts?: LoadOptions) => {
    const generation = ++loadGenerationRef.current
    try {
      // Entitlements come from the session cookie. Resolve client id for cache
      // only — a tenant-resolve miss after login must not skip the fetch.
      let clientId = tryReadSessionBoundClientId() || ''
      try {
        clientId = (await resolveBinoClientIdForBrowser()) || clientId
      } catch {
        /* session cookie is enough for /api/addons/entitlements */
      }
      if (generation !== loadGenerationRef.current) return

      if (clientId && !opts?.skipCache) {
        const cached = readAddonsCache(clientId, { allowStale: true })
        if (cached) {
          setAddons(cached.addons)
          setCatalogMissing(cached.catalogMissing)
          setIsBootstrapped(true)
          lastNetworkFetchRef.current = cached.ts
          if (!cached.stale && !opts?.forceNetwork) return
        }
      }

      const res = await fetchWithTimeout('/api/addons/entitlements')
      if (generation !== loadGenerationRef.current) return
      const json = (await res.json().catch(() => ({}))) as {
        addons?: AddonEntitlement[]
        catalog_missing?: boolean
        error?: string
      }
      if (!res.ok) {
        // Login can race the first cookie write. Retry once before hiding paid nav.
        if (res.status === 401 && !opts?.authRetry) {
          await sleep(200)
          if (generation !== loadGenerationRef.current) return
          await load({ ...opts, authRetry: true })
          return
        }
        // Keep last known entitlements — empty flash would hide paid nav items.
        return
      }
      const nextAddons = json.addons || []
      const nextMissing = !!json.catalog_missing
      setCatalogMissing(nextMissing)
      setAddons(nextAddons)
      if (clientId) {
        writeAddonsCache(clientId, { addons: nextAddons, catalogMissing: nextMissing })
      }
      lastNetworkFetchRef.current = Date.now()
    } catch {
      // Keep previous addons on network failure (stable menu).
    } finally {
      if (generation === loadGenerationRef.current) {
        setIsBootstrapped(true)
      }
    }
  }, [])

  // SSR leaves empty addons; re-seed from localStorage before first paint.
  useLayoutEffect(() => {
    if (skipManagerAddons) return
    const hydrated = readInitialAddonsState()
    if (!hydrated.isBootstrapped) return
    setAddons(hydrated.addons)
    setCatalogMissing(hydrated.catalogMissing)
    setIsBootstrapped(true)
    lastNetworkFetchRef.current = hydrated.ts
  }, [skipManagerAddons])

  // Wait for the auth session. Loading on the login page marks entitlements
  // ready-and-empty, and client navigation after sign-in never remounts this provider.
  // That hid auto-addons such as WhatsApp inbox for tenants that have them enabled.
  useEffect(() => {
    if (skipManagerAddons) {
      // Do not wipe entitlements — returning to the tenant shell must keep cached nav.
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

      if (event === 'SIGNED_OUT') {
        setAddons([])
        setCatalogMissing(false)
        setIsBootstrapped(false)
        lastNetworkFetchRef.current = 0
      }

      if (event === 'INITIAL_SESSION') {
        sawInitialSessionRef.current = true
        window.setTimeout(() => {
          if (cancelled) return
          if (session?.user) void load()
          else setIsBootstrapped(true)
        }, 0)
        return
      }

      // Password / OAuth login emits SIGNED_IN, then the app client-navigates
      // to the dashboard without remounting providers.
      if (event === 'SIGNED_IN' && session?.user && sawInitialSessionRef.current) {
        window.setTimeout(() => {
          if (cancelled) return
          void load({ skipCache: true, forceNetwork: true })
        }, 0)
      }
    })
    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [skipManagerAddons, load])

  // Client navigation from /login → /dashboard keeps this provider mounted.
  // Reload entitlements on that entry so WhatsApp and other auto-addons appear.
  useEffect(() => {
    const prev = prevPathnameRef.current
    prevPathnameRef.current = pathname
    if (skipManagerAddons) return
    if (!pathname || pathname === '/login' || pathname.startsWith('/login/')) return
    const leftLogin = !prev || prev === '/login' || prev.startsWith('/login/')
    if (!leftLogin && addonsCountRef.current > 0) return
    if (!hasSessionRef.current) return
    void load({ skipCache: true, forceNetwork: true })
  }, [pathname, skipManagerAddons, load])

  useEffect(() => {
    if (skipManagerAddons) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (!hasSessionRef.current) return
      const elapsed = Date.now() - lastNetworkFetchRef.current
      if (lastNetworkFetchRef.current > 0 && elapsed < ADDONS_REFETCH_MIN_INTERVAL_MS) return
      void load({ forceNetwork: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [skipManagerAddons, load])

  useAppRefreshListener(
    useCallback(() => {
      if (skipManagerAddons) return
      void load({ forceNetwork: true, skipCache: true })
    }, [skipManagerAddons, load])
  )

  const refresh = useCallback(() => load({ forceNetwork: true, skipCache: true }), [load])

  const hasAddon = useCallback(
    (key: PaidAddonKey | string) => addons.some((a) => a.addon_key === key && a.enabled),
    [addons]
  )

  const getAddon = useCallback(
    (key: PaidAddonKey | string) => addons.find((a) => a.addon_key === key),
    [addons]
  )

  return (
    <PaidAddonsContext.Provider
      value={{ isBootstrapped, catalogMissing, addons, hasAddon, getAddon, refresh }}
    >
      {children}
    </PaidAddonsContext.Provider>
  )
}

export function usePaidAddons() {
  return useContext(PaidAddonsContext)
}

export { PAID_ADDON_KEYS }
