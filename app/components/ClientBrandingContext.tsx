'use client'
import { tx } from '@/lib/i18n/runtime'

import { usePathname } from 'next/navigation'
import { isWorkerPortalPath } from '@/lib/is-worker-portal-path'
import { isResidentPortalPath } from '@/lib/is-resident-portal-path'
import { isMarketingDocumentTitlePath } from '@/lib/marketing/marketing-analytics'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/utils/supabase/client'
import { resolveBinoClientIdForBrowser } from '@/lib/bamakor-client'
import {
  clearTenantBrowserCaches,
  LAST_AUTH_UID_KEY,
  TENANT_CID_SESSION_KEY,
} from '@/lib/tenant/tenant-browser-cache'
import { useAppRefreshListener } from '@/lib/hooks/use-app-refresh'

export type ClientBranding = {
  displayName: string
  logoUrl: string | null
}

const DEFAULT_BRANDING: ClientBranding = { displayName: 'Bino', logoUrl: null }
const BRANDING_CACHE_TTL = 24 * 60 * 60 * 1000
/** Min interval between background network refetches when cache is still valid. */
const BRANDING_REFETCH_MIN_INTERVAL_MS = 60 * 1000

function readBrandingCache(clientId: string): { branding: ClientBranding; ts: number } | null {
  try {
    const raw = localStorage.getItem(`bamakor_branding_v1_${clientId}`)
    if (!raw) return null
    const { branding, ts } = JSON.parse(raw) as { branding: ClientBranding; ts: number }
    if (branding && typeof ts === 'number' && Date.now() - ts < BRANDING_CACHE_TTL) {
      return { branding, ts }
    }
  } catch {}
  return null
}

/**
 * Sync read for route loading UI — logo before React context updates.
 * Only returns branding when session cid is bound to the current auth uid
 * (avoids flashing another tenant's logo after magic-link / account switch).
 */
export function tryReadBrandingFromSessionCache(): ClientBranding | null {
  try {
    const raw = sessionStorage.getItem(TENANT_CID_SESSION_KEY)
    if (!raw) return null
    const { cid, uid } = JSON.parse(raw) as { cid?: string; uid?: string }
    if (!cid || !uid) return null
    const lastUid = sessionStorage.getItem(LAST_AUTH_UID_KEY)
    if (!lastUid || lastUid !== uid) return null
    return readBrandingCache(cid)?.branding ?? null
  } catch {
    return null
  }
}

function writeBrandingCache(clientId: string, branding: ClientBranding) {
  try {
    localStorage.setItem(`bamakor_branding_v1_${clientId}`, JSON.stringify({ branding, ts: Date.now() }))
  } catch {}
}

type ClientBrandingContextValue = ClientBranding & {
  isBootstrapped: boolean
}

const ClientBrandingContext = createContext<ClientBrandingContextValue>({
  ...DEFAULT_BRANDING,
  isBootstrapped: false,
})

type LoadBrandingOptions = {
  resetFirst?: boolean
  /** Force network even when localStorage TTL is still valid. */
  forceNetwork?: boolean
}

export function ClientBrandingProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const isWorker = isWorkerPortalPath(pathname)
  const isResident = isResidentPortalPath(pathname)
  const skipManagerTenant = isWorker || isResident

  const [branding, setBranding] = useState<ClientBranding>(DEFAULT_BRANDING)
  const [isBootstrapped, setIsBootstrapped] = useState(false)
  const authUidRef = useRef<string>('')
  const lastNetworkFetchRef = useRef(0)

  const fetchBrandingFromNetwork = useCallback(async () => {
    const supabase = createClient()
    const clientId = await resolveBinoClientIdForBrowser()
    const { data } = await supabase
      .from('clients')
      .select('name, logo_url')
      .eq('id', clientId)
      .maybeSingle()
    if (data) {
      const fresh: ClientBranding = {
        displayName: (data as { name?: string | null }).name?.trim() || 'Bino',
        logoUrl: (data as { logo_url?: string | null }).logo_url?.trim() || null,
      }
      setBranding(fresh)
      writeBrandingCache(clientId, fresh)
      lastNetworkFetchRef.current = Date.now()
    }
  }, [])

  const loadBranding = useCallback(
    async (opts?: LoadBrandingOptions) => {
      if (opts?.resetFirst) {
        setBranding(DEFAULT_BRANDING)
        setIsBootstrapped(false)
      }
      try {
        const clientId = await resolveBinoClientIdForBrowser()
        const cached = readBrandingCache(clientId)
        if (cached) {
          setBranding(cached.branding)
          setIsBootstrapped(true)
          lastNetworkFetchRef.current = cached.ts
          if (!opts?.forceNetwork) {
            return
          }
        }
        await fetchBrandingFromNetwork()
      } catch {
        // keep default branding on any error
      } finally {
        setIsBootstrapped(true)
      }
    },
    [fetchBrandingFromNetwork]
  )

  // Worker / resident portal: local defaults only — never hit manager tenant branding APIs.
  // Manager shell: load once on mount (not on every pathname change).
  useEffect(() => {
    if (skipManagerTenant) {
      setBranding(DEFAULT_BRANDING)
      setIsBootstrapped(true)
      return
    }
    void loadBranding()
  }, [skipManagerTenant, loadBranding])

  useEffect(() => {
    if (skipManagerTenant) return
    const supabase = createClient()
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const uid = session?.user?.id ?? ''
      const prevUid = authUidRef.current

      if (event === 'SIGNED_OUT') {
        authUidRef.current = ''
        clearTenantBrowserCaches()
        setBranding(DEFAULT_BRANDING)
        setIsBootstrapped(true)
        return
      }

      if (uid && prevUid && prevUid !== uid) {
        clearTenantBrowserCaches()
        authUidRef.current = uid
        void loadBranding({ resetFirst: true, forceNetwork: true })
        return
      }

      if (uid) {
        authUidRef.current = uid
      }
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [skipManagerTenant, loadBranding])

  useEffect(() => {
    if (skipManagerTenant) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const elapsed = Date.now() - lastNetworkFetchRef.current
      if (lastNetworkFetchRef.current > 0 && elapsed < BRANDING_REFETCH_MIN_INTERVAL_MS) return
      void loadBranding({ forceNetwork: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [skipManagerTenant, loadBranding])

  useAppRefreshListener(
    useCallback(() => {
      if (skipManagerTenant) return
      void loadBranding({ forceNetwork: true })
    }, [skipManagerTenant, loadBranding])
  )

  useEffect(() => {
    if (!isBootstrapped) return
    // Keep marketing/SEO titles from page metadata (e.g. BINO landing) — do not
    // overwrite with tenant display name while previewing /landing logged-in.
    if (isMarketingDocumentTitlePath(pathname)) return
    document.title = `${branding.displayName} — ${tx('ניהול תקלות ואחזקה')}`
  }, [branding.displayName, isBootstrapped, pathname])

  return (
    <ClientBrandingContext.Provider value={{ ...branding, isBootstrapped }}>
      {children}
    </ClientBrandingContext.Provider>
  )
}

export function useClientBranding(): ClientBrandingContextValue {
  return useContext(ClientBrandingContext)
}
