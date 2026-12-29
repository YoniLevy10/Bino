/**
 * Manager routes gate while clients.activation_status is not active.
 * Middleware reads status via service role only (never session JWT on clients).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseEnabledNavFeaturesFromDb } from '@/lib/client/client-nav-features'
import type { SidebarNavItemId } from '@/lib/sidebar-nav'

export const CLIENT_ACTIVATION_STATUSES = [
  'pending',
  'needs_info',
  'active',
  'rejected',
] as const

export type ClientActivationStatus = (typeof CLIENT_ACTIVATION_STATUSES)[number]

export function normalizeClientActivationStatus(
  raw: string | null | undefined
): ClientActivationStatus {
  if (raw === 'pending' || raw === 'needs_info' || raw === 'rejected') return raw
  return 'active'
}

export function isActivationGateActive(
  status: ClientActivationStatus | null | undefined
): boolean {
  return status === 'pending' || status === 'needs_info' || status === 'rejected'
}

/** Paths allowed for authenticated managers while activation gate is on. */
export function isPathAllowedDuringClientActivation(pathname: string): boolean {
  if (pathname === '/signup' || pathname.startsWith('/signup/')) return true
  if (pathname === '/onboarding' || pathname.startsWith('/onboarding/')) return true
  if (pathname === '/api/signup' || pathname.startsWith('/api/signup/')) return true
  if (pathname === '/api/onboarding' || pathname.startsWith('/api/onboarding/')) return true
  if (pathname === '/login' || pathname.startsWith('/login/')) return true
  if (pathname === '/logout' || pathname.startsWith('/logout/')) return true
  if (pathname.startsWith('/api/auth/')) return true
  if (pathname.startsWith('/auth/callback')) return true
  if (pathname === '/auth/magic' || pathname.startsWith('/auth/magic/')) return true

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
    pathname === '/offline.html'
  ) {
    return true
  }

  return false
}

export async function fetchClientActivationStatus(
  admin: SupabaseClient,
  clientId: string
): Promise<ClientActivationStatus> {
  const { data, error } = await admin
    .from('clients')
    .select('activation_status')
    .eq('id', clientId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return normalizeClientActivationStatus(
    (data as { activation_status?: string | null } | null)?.activation_status
  )
}

/** Single admin read for middleware tenant cookie (nav + activation). */
export async function fetchClientMiddlewareTenantFields(
  admin: SupabaseClient,
  clientId: string
): Promise<{
  enabledNavFeatures: SidebarNavItemId[] | null
  activationStatus: ClientActivationStatus
}> {
  const { data, error } = await admin
    .from('clients')
    .select('enabled_nav_features, activation_status')
    .eq('id', clientId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as {
    enabled_nav_features?: unknown
    activation_status?: string | null
  } | null
  return {
    enabledNavFeatures: parseEnabledNavFeaturesFromDb(row?.enabled_nav_features),
    activationStatus: normalizeClientActivationStatus(row?.activation_status),
  }
}