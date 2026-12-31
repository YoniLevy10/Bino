import { cache } from 'react'
import { createHash } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createSupabaseRouteHandlerClient } from '@/lib/supabase-route-handler'
import { getRequestUser } from '@/lib/auth-api/request-user'
import { getSingletonClientId } from '@/lib/tenant/singleton-client-server'
import { listActiveMembershipsForUser } from '@/lib/resident-portal/memberships'
import { resolveWorkerFromToken } from '@/lib/worker/worker-token-auth'
import { DEFAULT_LOCALE, LOCALE_AUTO_COOKIE, LOCALE_COOKIE, isAppLocale, resolveAppLocale, type AppLocale } from './locales'
import {
  loadTenantLocale,
  residentLocaleById,
  storedManagerUiLocale,
  storedResidentLocaleById,
  storedWorkerLocale,
  workerUiLocale,
} from './recipient-locale'
import { readLocaleCookie } from './runtime'
import { bindRequestState, currentPathname, marketingLocaleForPath, requestStore } from './server-runtime'
import { DEFAULT_TENANT_LOCALE, TENANT_COOKIE, decodeTenantCookie, type TenantLocaleConfig } from './tenant-locale'

export { TENANT_COOKIE, encodeTenantCookie } from './tenant-locale'

export type Actor =
  | { kind: 'manager'; userId: string; clientId: string }
  | { kind: 'resident'; userId: string; clientId: string; residentId: string }
  | { kind: 'worker'; workerId: string; clientId: string }

const UUID = /^[0-9a-f-]{36}$/i

export async function resolveActor(opts: { workerToken?: string | null; preferResident?: boolean } = {}): Promise<Actor | null> {
  try {
    if (opts.workerToken && UUID.test(opts.workerToken)) {
      const w = await resolveWorkerFromToken(opts.workerToken)
      return w ? { kind: 'worker', workerId: w.id, clientId: w.client_id } : null
    }
    const store = await cookies()
    const hasSession = store.getAll().some((c) => c.name.startsWith('sb-')) || Boolean((await headers()).get('authorization'))
    if (!hasSession) return null
    const { user } = await getRequestUser(await createSupabaseRouteHandlerClient())
    if (!user) return null
    const admin = getSupabaseAdmin()
    const resident = async (): Promise<Actor | null> => {
      const [m] = await listActiveMembershipsForUser(admin, user.id).catch(() => [])
      return m ? { kind: 'resident', userId: user.id, clientId: m.client_id, residentId: m.resident_id } : null
    }
    if (opts.preferResident) {
      const r = await resident()
      if (r) return r
    }
    const clientId = await getSingletonClientId(admin, user.id).catch(() => null)
    if (clientId) return { kind: 'manager', userId: user.id, clientId }
    return opts.preferResident ? null : await resident()
  } catch {
    return null
  }
}

export async function storedActorLocale(admin: SupabaseClient, actor: Actor): Promise<AppLocale | null> {
  if (actor.kind === 'manager') return storedManagerUiLocale(admin, actor.userId)
  if (actor.kind === 'worker') return storedWorkerLocale(admin, actor.workerId)
  return storedResidentLocaleById(admin, actor.residentId)
}

export async function actorLocale(admin: SupabaseClient, actor: Actor): Promise<AppLocale> {
  if (actor.kind === 'worker') return workerUiLocale(admin, actor.workerId, actor.clientId)
  if (actor.kind === 'resident') {
    const { data } = await admin.from('residents').select('normalized_phone, phone').eq('id', actor.residentId).maybeSingle()
    const row = data as { normalized_phone?: string | null; phone?: string | null } | null
    return residentLocaleById(admin, actor.clientId, actor.residentId, row?.normalized_phone || row?.phone)
  }
  return (await storedManagerUiLocale(admin, actor.userId)) ?? (await loadTenantLocale(admin, actor.clientId)).language ?? DEFAULT_LOCALE
}

/** Tenant behind a public form link, so the form opens in that tenant's language. */
export async function publicLinkClientId(admin: SupabaseClient, pathname: string, search: URLSearchParams): Promise<string | null> {
  const one = async (table: string, col: string, val: string) => {
    const { data } = await admin.from(table).select('client_id').eq(col, val).limit(1)
    return ((data as { client_id?: string }[] | null)?.[0]?.client_id as string | undefined) ?? null
  }
  const seg = pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
  try {
    const [a, b, c, d] = seg
    if (a === 'report' || a === 'intake') {
      if (b === 'building-sign' && c) return await one('building_signature_requests', 'token', c)
      const client = search.get('client')?.trim()
      return client && UUID.test(client) ? client : null
    }
    if (a === 'vaad-pay' && b && UUID.test(b)) return b
    if (a === 'resident' && b === 'join' && c && UUID.test(c)) return await one('projects', 'id', c)
    if (a === 'asset' && b) return await one('building_assets', 'public_slug', b)
    if (a === 'pay' && b === 'vendor' && c) return await one('ticket_dispatches', 'token_hash', createHash('sha256').update(c).digest('hex'))
    if (a === 'pay' && b === 'reply' && c) {
      const { loadReplyLink } = await import('@/lib/automation/replies')
      return ((await loadReplyLink(admin, c)) as { client_id?: string } | null)?.client_id ?? null
    }
    const back = search.get('t') ?? ''
    if (a === 'pay' && (b === 'success' || b === 'failure') && UUID.test(back)) return await one('collection_charges', 'public_token', back)
    if (a === 'pay' && b && UUID.test(b) && !d) return await one('collection_charges', 'public_token', b)
  } catch {
    /* unknown link */
  }
  return null
}

const PUBLIC_LINK = /^\/(report|intake|vaad-pay\/|resident\/join\/|asset\/|pay\/)/

export type ResolvedRequestLocale = { locale: AppLocale; tenant: TenantLocaleConfig; persistCookie: boolean; autoCookie?: boolean }

/** Order: explicit (marketing URL / ?lang=) → cookie → stored preference → tenant → Accept-Language → he. */
export const resolveRequestLocale = cache(async (): Promise<ResolvedRequestLocale> => {
  const store = await cookies()
  const hdrs = await headers()
  const pathname = currentPathname()
  const search = new URLSearchParams((requestStore()?.url as { search?: string } | undefined)?.search ?? '')
  const rawCookie = store.get(LOCALE_COOKIE)?.value
  const stored = isAppLocale(rawCookie) ? rawCookie : null
  const wasAuto = store.get(LOCALE_AUTO_COOKIE)?.value === '1'
  const cookie = wasAuto ? null : stored

  const pinned = marketingLocaleForPath(pathname)
  if (pinned) {
    bindRequestState(pinned)
    return { locale: pinned, tenant: DEFAULT_TENANT_LOCALE, persistCookie: false }
  }

  const explicit = search.get('lang')
  let tenant = DEFAULT_TENANT_LOCALE
  let fallback: AppLocale | null = null
  try {
    if (PUBLIC_LINK.test(pathname)) {
      const admin = getSupabaseAdmin()
      const clientId = await publicLinkClientId(admin, pathname, search)
      if (clientId) {
        const t = await loadTenantLocale(admin, clientId, { fresh: true })
        tenant = t.config
        fallback = t.language
      }
    } else if (pathname.startsWith('/worker')) {
      tenant = decodeTenantCookie(store.get(TENANT_COOKIE)?.value) ?? DEFAULT_TENANT_LOCALE
      const token = search.get('token')
      const actor = token ? await resolveActor({ workerToken: token }) : null
      if (actor) {
        const admin = getSupabaseAdmin()
        tenant = (await loadTenantLocale(admin, actor.clientId, { fresh: true })).config
        if (!cookie) fallback = await actorLocale(admin, actor)
      }
    } else {
      const actor = await resolveActor({ preferResident: pathname.startsWith('/resident') })
      if (actor) {
        const admin = getSupabaseAdmin()
        tenant = (await loadTenantLocale(admin, actor.clientId, { fresh: true })).config
        if (!cookie) fallback = await actorLocale(admin, actor)
      }
    }
  } catch {
    /* locale resolution must never break rendering */
  }

  const chosen = isAppLocale(explicit?.trim().toLowerCase())
  const locale = resolveAppLocale({ explicit, cookie, tenant: fallback ?? stored, acceptLanguage: hdrs.get('accept-language') })
  bindRequestState(locale, tenant)
  const autoCookie = !chosen && !cookie
  return { locale, tenant, persistCookie: locale !== stored || autoCookie !== wasAuto, autoCookie }
})

/** Locale for API handlers. Never throws outside a request scope. */
export async function ensureRequestLocale(req?: Request): Promise<AppLocale> {
  try {
    const hdrs = req?.headers ?? (await headers())
    return resolveAppLocale({ cookie: readLocaleCookie(hdrs.get('cookie')), acceptLanguage: hdrs.get('accept-language') })
  } catch {
    return DEFAULT_LOCALE
  }
}
