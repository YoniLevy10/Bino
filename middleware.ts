import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { listClientIdsForUserId } from '@/lib/tenant/tenant-resolution'
import {
  fetchClientEnabledNavFeatures,
  isNavFeatureEnabled,
  navItemIdForPathname,
} from '@/lib/client/client-nav-features'
import {
  fetchClientActivationStatus,
  fetchClientMiddlewareTenantFields,
  isActivationGateActive,
  isPathAllowedDuringClientActivation,
  normalizeClientActivationStatus,
  type ClientActivationStatus,
} from '@/lib/signup/activation-gate'
import { SUPABASE_AUTH_COOKIE_OPTIONS } from '@/lib/supabase-cookie-options'
import {
  clearMiddlewareTenantCache,
  readMiddlewareTenantCache,
  writeMiddlewareTenantCache,
} from '@/lib/tenant/middleware-tenant-cache'
import type { SidebarNavItemId } from '@/lib/sidebar-nav'
import { isResidentPortalApiPath, isResidentPortalPath } from '@/lib/is-resident-portal-path'
import { userHasActiveResidentMembership } from '@/lib/resident-portal/memberships'
import { isPalGatePilotClient } from '@/lib/palgate/pilot'
import {
  buildCanonicalRedirectUrl,
  shouldRedirectVercelAppHostToCanonical,
} from '@/lib/tenant/canonical-host'
import {
  applyMiddlewareSupabaseCookies,
  redirectWithMiddlewareCookies,
} from '@/lib/tenant/middleware-auth-cookies'
import { bearerFallbackJwt, shouldSignOutResolvedSession } from '@/lib/user-access-jwt'
import { isBinoIosUserAgent, isMarketingWebsitePath } from '@/lib/native-shell'

type Pending = { response: NextResponse }

function createMiddlewareSupabase(req: NextRequest, pending: Pending) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey) return null

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookieOptions: SUPABASE_AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return req.cookies.getAll()
      },
      setAll(cookiesToSet) {
        // Forward rotated tokens onto this request. Response-only Set-Cookie
        // leaves route-handler getUser() on the old refresh token → 401.
        applyMiddlewareSupabaseCookies(req, pending, cookiesToSet)
      },
    },
  })
}

/** Keep auth cookies that getUser() may have refreshed when swapping to a redirect. */
function redirectWithCookies(pending: Pending, url: URL) {
  return redirectWithMiddlewareCookies(pending, url)
}

/**
 * Cookie session first. For API routes only, a Supabase user JWT in Authorization
 * is accepted when no cookie user exists. Invalid bearer tokens do not sign out.
 */
async function resolveMiddlewareUser(
  supabase: NonNullable<ReturnType<typeof createMiddlewareSupabase>>,
  req: NextRequest,
  allowBearer: boolean
): Promise<{ user: { id: string } | null; viaBearer: boolean }> {
  const cookie = await supabase.auth.getUser()
  const jwt = bearerFallbackJwt({
    cookieUserPresent: Boolean(cookie.data.user),
    authorization: req.headers.get('authorization'),
    allowBearer,
  })
  if (!jwt) return { user: cookie.data.user ?? null, viaBearer: false }
  try {
    const bearer = await supabase.auth.getUser(jwt)
    if (!bearer.data.user) return { user: null, viaBearer: false }
    return { user: bearer.data.user, viaBearer: true }
  } catch {
    return { user: null, viaBearer: false }
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Production *.vercel.app → https://bino.casa (avoid Vercel SSO / stale aliases).
  // Keep webhooks/crons/well-known on the legacy alias (docs/DOMAIN.md).
  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.trim() ||
    ''
  if (
    shouldRedirectVercelAppHostToCanonical({
      host,
      pathname,
      vercelEnv: process.env.VERCEL_ENV,
      nodeEnv: process.env.NODE_ENV,
    })
  ) {
    return NextResponse.redirect(
      buildCanonicalRedirectUrl({
        pathname,
        search: req.nextUrl.search,
      }),
      308
    )
  }

  // Guests can view the public marketing home.
  // Logged-in managers (esp. iOS PWA with old start_url "/") → dashboard.
  // Resident-only accounts → /resident (never mix manager + resident authz).
  if (pathname === '/' || pathname === '/en') {
    const pending: Pending = { response: NextResponse.next() }
    const supabase = createMiddlewareSupabase(req, pending)
    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (user) {
        try {
          // Skip org→clients chain when the signed 5-minute tenant cookie is warm
          // (same cookie as the protected-path gate — Disk IO / nav chatter).
          const cachedTenant = await readMiddlewareTenantCache(req, user.id)
          if (cachedTenant?.clientId) {
            const activationStatus = normalizeClientActivationStatus(
              cachedTenant.activationStatus
            )
            const url = req.nextUrl.clone()
            url.pathname = isActivationGateActive(activationStatus)
              ? '/onboarding'
              : '/dashboard'
            return redirectWithCookies(pending, url)
          }

          // Service role for tenant chain — authenticated JWT cannot filter
          // clients.is_active (078 column grant) and was returning 503 on login.
          const admin = getSupabaseAdmin()
          const clientIds = await listClientIdsForUserId(admin, user.id)
          if (clientIds.length === 1) {
            const clientId = clientIds[0]!
            let enabledNavFeatures: SidebarNavItemId[] | null = null
            let activationStatus: ClientActivationStatus = 'active'
            try {
              const fields = await fetchClientMiddlewareTenantFields(admin, clientId)
              enabledNavFeatures = fields.enabledNavFeatures
              activationStatus = fields.activationStatus
            } catch {
              enabledNavFeatures = null
            }
            await writeMiddlewareTenantCache(pending.response, {
              uid: user.id,
              clientId,
              enabledNavFeatures,
              activationStatus,
            })
            const url = req.nextUrl.clone()
            url.pathname = isActivationGateActive(activationStatus)
              ? '/onboarding'
              : '/dashboard'
            return redirectWithCookies(pending, url)
          }
          if (clientIds.length === 0) {
            const hasResident = await userHasActiveResidentMembership(admin, user.id)
            if (hasResident) {
              const url = req.nextUrl.clone()
              url.pathname = '/resident'
              return redirectWithCookies(pending, url)
            }
          }
        } catch {
          // fall through to login redirect on transient errors — never signOut here
        }
        const url = req.nextUrl.clone()
        url.pathname = '/login'
        return redirectWithCookies(pending, url)
      }
    }
    // Installed TestFlight/App Store shell: never land guests on the marketing site.
    if (isBinoIosUserAgent(req.headers.get('user-agent'))) {
      const url = req.nextUrl.clone()
      url.pathname = '/login'
      url.search = ''
      return redirectWithCookies(pending, url)
    }
    return pending.response
  }

  if (
    isMarketingWebsitePath(pathname) &&
    isBinoIosUserAgent(req.headers.get('user-agent'))
  ) {
    const url = req.nextUrl.clone()
    // Product home; unauthenticated users then hit the existing /dashboard → /login gate.
    url.pathname = '/dashboard'
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Resident login / shared join link / UX sandbox / local QA demo are public.
  // Other /resident* need session below. Demo route still hard-gates in-handler.
  if (
    pathname === '/resident/login' ||
    pathname.startsWith('/resident/login/') ||
    pathname === '/resident/join' ||
    pathname.startsWith('/resident/join/') ||
    pathname === '/resident/demo' ||
    pathname.startsWith('/resident/demo/') ||
    pathname === '/resident/sandbox' ||
    pathname.startsWith('/resident/sandbox/')
  ) {
    return NextResponse.next()
  }

  // Public routes: do not block WhatsApp webhook or login screen
  // Also: /api/superadmin/* and /api/admin/* enforce session+MFA in-handler; pages are public entry
  // Audit 01–03: public ticket create + provider webhooks must bypass session gate;
  // handlers still enforce their own auth (client_id / webhook secret / Bearer).
  if (
    pathname === '/savings-report' ||
    pathname.startsWith('/savings-report/') ||
    pathname.startsWith('/api/webhook/whatsapp') ||
    pathname.startsWith('/api/webhook/grow') ||
    pathname.startsWith('/api/webhook/document-sign') ||
    pathname === '/api/create-ticket' ||
    pathname.startsWith('/api/create-ticket/') ||
    pathname.startsWith('/api/public/') ||
    pathname.startsWith('/api/worker-auth') ||
    pathname.startsWith('/api/worker/') ||
    pathname.startsWith('/api/superadmin/') ||
    pathname.startsWith('/api/admin/') ||
    pathname === '/api/resident/auth/request-otp' ||
    pathname.startsWith('/api/resident/auth/request-otp/') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/auth/callback') ||
    pathname.startsWith('/auth/magic') ||
    pathname.startsWith('/api/cron/') ||
    pathname.startsWith('/report') ||
    pathname.startsWith('/asset') ||
    pathname.startsWith('/intake') ||
    pathname.startsWith('/pay') ||
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/contact' ||
    pathname === '/landing' ||
    pathname.startsWith('/landing/') ||
    pathname === '/signup' ||
    pathname.startsWith('/signup/') ||
    pathname === '/api/signup' ||
    pathname.startsWith('/api/signup/') ||
    // Public landing social-proof aggregates (no PII) — guests must not get 401.
    pathname === '/api/marketing/public-stats' ||
    pathname === '/en' ||
    // Localized public marketing pages (no tenant data).
    /^\/(en|fr|es|ru)(\/|$)/.test(pathname) ||
    pathname === '/guides' ||
    pathname.startsWith('/guides/') ||
    pathname === '/developers' ||
    pathname.startsWith('/developers/') ||
    pathname === '/vaad-pay' ||
    pathname.startsWith('/vaad-pay/') ||
    pathname.startsWith('/admin/') ||
    pathname.startsWith('/superadmin') ||
    pathname === '/worker-login' ||
    pathname === '/worker' ||
    pathname.startsWith('/worker/') ||
    pathname.startsWith('/attendance/scan') ||
    pathname === '/offline.html' ||
    pathname.startsWith('/.well-known/')
  ) {
    return NextResponse.next()
  }

  // Resident portal: require Auth session, but DO NOT require organization_users.
  // APIs enforce active membership via requireResidentContext (service_role checks).
  if (isResidentPortalPath(pathname) || isResidentPortalApiPath(pathname)) {
    const pending: Pending = { response: NextResponse.next() }
    const supabase = createMiddlewareSupabase(req, pending)
    if (!supabase) {
      return pending.response
    }
    const { user } = await resolveMiddlewareUser(
      supabase,
      req,
      isResidentPortalApiPath(pathname)
    )
    if (!user) {
      if (isResidentPortalApiPath(pathname)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      const url = req.nextUrl.clone()
      url.pathname = '/resident/login'
      url.searchParams.set('redirectTo', pathname)
      return redirectWithCookies(pending, url)
    }
    return pending.response
  }

  // Let Next handle static assets + SEO crawl endpoints
  if (
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico' ||
    pathname === '/icon.png' ||
    pathname === '/icon-192.png' ||
    pathname === '/icon-512.png' ||
    pathname === '/apple-icon.png' ||
    pathname === '/bino-mark.png' ||
    pathname === '/manifest.json' ||
    pathname === '/manifest.worker.json' ||
    pathname === '/manifest.superadmin.json' ||
    pathname === '/sw.js' ||
    pathname === '/offline.html' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname.startsWith('/marketing/') ||
    pathname === '/opengraph-image' ||
    pathname.startsWith('/opengraph-image') ||
    pathname === '/twitter-image' ||
    pathname.startsWith('/twitter-image') ||
    pathname === '/llms.txt'
  ) {
    return NextResponse.next()
  }

  const pending: Pending = { response: NextResponse.next() }
  const supabase = createMiddlewareSupabase(req, pending)
  if (!supabase) {
    return pending.response
  }

  const { user, viaBearer } = await resolveMiddlewareUser(
    supabase,
    req,
    pathname.startsWith('/api/')
  )

  if (!user) {
    clearMiddlewareTenantCache(pending.response)
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('redirectTo', pathname)
    return redirectWithCookies(pending, url)
  }

  let clientId: string
  let enabledNavFeatures: SidebarNavItemId[] | null | undefined
  let activationStatus: ClientActivationStatus = 'active'
  const cachedTenant = await readMiddlewareTenantCache(req, user.id)

  if (cachedTenant) {
    clientId = cachedTenant.clientId
    enabledNavFeatures = cachedTenant.enabledNavFeatures
    activationStatus = normalizeClientActivationStatus(cachedTenant.activationStatus)
    // Pending cookies can outlive a later activation for up to TTL. Re-read so
    // a newly activated manager is not stuck on /onboarding for 5 minutes.
    if (isActivationGateActive(activationStatus)) {
      try {
        const admin = getSupabaseAdmin()
        activationStatus = await fetchClientActivationStatus(admin, clientId)
        await writeMiddlewareTenantCache(pending.response, {
          uid: user.id,
          clientId,
          enabledNavFeatures: enabledNavFeatures ?? null,
          activationStatus,
        })
      } catch {
        // Transient — keep cached gated status; do not sign out.
      }
    }
  } else {
    try {
      // Service role: full clients/orgs read. Session JWT cannot use clients.is_active
      // (078 omit) — that caused CLIENTS_ACTIVE_QUERY_FAILED → 503 on every nav.
      // Cookie HMAC stays Web Crypto (Edge-safe); admin client is supabase-js only.
      const admin = getSupabaseAdmin()
      const clientIds = await listClientIdsForUserId(admin, user.id)
      if (clientIds.length === 0) {
        clearMiddlewareTenantCache(pending.response)
        // Resident-only accounts (demo / portal) have no organization_users row.
        // Never sign them out when a manager path is hit — that wiped portal sessions
        // mid-navigation (decisions stuck on «טוען…» after subsequent 401s).
        const hasResident = await userHasActiveResidentMembership(admin, user.id).catch(
          () => false
        )
        if (hasResident) {
          if (pathname.startsWith('/api/')) {
            return NextResponse.json(
              { error: 'נתיב מנהלים — השתמשו בפורטל הדיירים' },
              { status: 403 }
            )
          }
          const url = req.nextUrl.clone()
          url.pathname = '/resident'
          url.search = ''
          return redirectWithCookies(pending, url)
        }
        // Access control only — shouldSignOutForTenantGate('no_access') === true
        if (shouldSignOutResolvedSession('no_access', viaBearer)) {
          await supabase.auth.signOut()
        }
        if (pathname.startsWith('/api/')) {
          return NextResponse.json(
            { error: 'אין גישה — חשבון לא משויך לארגון' },
            { status: 403 }
          )
        }
        const url = req.nextUrl.clone()
        url.pathname = '/login'
        url.searchParams.set('error', 'no_access')
        return redirectWithCookies(pending, url)
      }
      if (clientIds.length > 1) {
        clearMiddlewareTenantCache(pending.response)
        // Access control only — never used for transient DB failures.
        if (shouldSignOutResolvedSession('multi_tenant', viaBearer)) {
          await supabase.auth.signOut()
        }
        if (pathname.startsWith('/api/')) {
          return NextResponse.json(
            { error: 'החשבון משויך ליותר מלקוח אחד — פנו לתמיכה' },
            { status: 403 }
          )
        }
        const url = req.nextUrl.clone()
        url.pathname = '/login'
        url.searchParams.set('error', 'multi_tenant')
        return redirectWithCookies(pending, url)
      }
      clientId = clientIds[0]

      // Prefetch nav + activation into the same cookie so gated paths skip extra clients reads.
      try {
        const fields = await fetchClientMiddlewareTenantFields(admin, clientId)
        enabledNavFeatures = fields.enabledNavFeatures
        activationStatus = fields.activationStatus
      } catch {
        enabledNavFeatures = undefined
      }

      await writeMiddlewareTenantCache(pending.response, {
        uid: user.id,
        clientId,
        enabledNavFeatures: enabledNavFeatures ?? null,
        activationStatus,
      })
    } catch (err) {
      // Transient DB / admin / network failure — NEVER signOut
      // (shouldSignOutForTenantGate('transient') === false).
      // Signing out here was wiping iOS PWA sessions on resume flakes.
      console.error('[middleware] tenant resolution transient failure — keeping session', err)
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'שגיאת שרת זמנית — נסו שוב' },
          { status: 503 }
        )
      }
      // Allow the page through; client-side resolveBinoClientIdForBrowser has
      // localStorage cache + retries for mobile resume.
      return pending.response
    }
  }

  if (isActivationGateActive(activationStatus)) {
    if (!isPathAllowedDuringClientActivation(pathname)) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'השלימו הרשמה לפני שימוש במערכת', code: 'CLIENT_ACTIVATION_PENDING' },
          { status: 403 }
        )
      }
      const url = req.nextUrl.clone()
      url.pathname = '/onboarding'
      url.search = ''
      return redirectWithCookies(pending, url)
    }
  } else if (
    cachedTenant &&
    !cachedTenant.activationStatus &&
    pathname !== '/onboarding' &&
    !pathname.startsWith('/onboarding/')
  ) {
    // Legacy tenant cookie without activation — one admin read, then refresh cookie.
    try {
      const admin = getSupabaseAdmin()
      activationStatus = await fetchClientActivationStatus(admin, clientId)
      await writeMiddlewareTenantCache(pending.response, {
        uid: user.id,
        clientId,
        enabledNavFeatures: enabledNavFeatures ?? null,
        activationStatus,
      })
      if (isActivationGateActive(activationStatus) && !isPathAllowedDuringClientActivation(pathname)) {
        if (pathname.startsWith('/api/')) {
          return NextResponse.json(
            { error: 'השלימו הרשמה לפני שימוש במערכת', code: 'CLIENT_ACTIVATION_PENDING' },
            { status: 403 }
          )
        }
        const url = req.nextUrl.clone()
        url.pathname = '/onboarding'
        url.search = ''
        return redirectWithCookies(pending, url)
      }
    } catch {
      // Transient — allow through; do not sign out.
    }
  }

  // Platform / marketing / diagnostic routes — not exposed to tenants (ops via superadmin + email).
  const blockedAuxPaths = [
    '/system-map',
    '/health',
    '/assistant',
    '/error-logs',
    '/failed-notifications',
    '/notifications/failed',
    '/api/health',
    '/api/assistant/query',
    '/api/notifications/failed',
    '/api/error-logs',
    '/api/failed-notifications',
  ] as const
  if (
    blockedAuxPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const url = req.nextUrl.clone()
    url.pathname = '/dashboard'
    return redirectWithCookies(pending, url)
  }

  // PalGate / חניונים — allowlist OR per-client DB credentials (before generic nav checks).
  if (
    pathname === '/parking' ||
    pathname.startsWith('/parking/') ||
    pathname === '/api/parking' ||
    pathname.startsWith('/api/parking/')
  ) {
    let palgateOk = isPalGatePilotClient(clientId)
    if (!palgateOk) {
      try {
        const admin = getSupabaseAdmin()
        const { data: pgRow } = await admin
          .from('clients')
          .select('palgate_enabled')
          .eq('id', clientId)
          .maybeSingle()
        palgateOk = (pgRow as { palgate_enabled?: boolean } | null)?.palgate_enabled === true
      } catch {
        palgateOk = false
      }
    }
    if (!palgateOk) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'חניונים / PalGate לא מופעל ללקוח זה', code: 'PALGATE_PILOT_ONLY' },
          { status: 403 }
        )
      }
      const url = req.nextUrl.clone()
      url.pathname = '/dashboard'
      return redirectWithCookies(pending, url)
    }
  }

  const navFeatureId = navItemIdForPathname(pathname)
  if (navFeatureId) {
    try {
      let enabled = enabledNavFeatures
      if (enabled === undefined) {
        const admin = getSupabaseAdmin()
        enabled = await fetchClientEnabledNavFeatures(admin, clientId)
        await writeMiddlewareTenantCache(pending.response, {
          uid: user.id,
          clientId,
          enabledNavFeatures: enabled,
        })
      }
      if (!isNavFeatureEnabled(enabled, navFeatureId)) {
        const url = req.nextUrl.clone()
        url.pathname = '/addons'
        url.searchParams.set('blocked', '1')
        return redirectWithCookies(pending, url)
      }
    } catch {
      // should not happen — clientId already resolved; keep session
    }
  }

  return pending.response
}

export const config = {
  // Exclude static/SEO/PWA assets from Edge middleware invocation (no tenant/auth change).
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon\\.png|icon-192\\.png|icon-512\\.png|apple-icon\\.png|bino-mark\\.png|manifest\\.json|manifest\\.worker\\.json|manifest\\.superadmin\\.json|sw\\.js|offline\\.html|robots\\.txt|sitemap\\.xml|llms\\.txt|marketing/|opengraph-image|twitter-image|\\.well-known/).*)',
  ],
}
