import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkAuthenticatedPostRouteLimit, checkRateLimitMemoryOnly } from '@/lib/shared/rate-limit'
import { APP_LOCALES, LOCALE_AUTO_COOKIE, LOCALE_COOKIE } from '@/lib/i18n/locales'
import { translate } from '@/lib/i18n/messages'
import { loadTenantLocale, saveResidentLocale } from '@/lib/i18n/recipient-locale'
import { TENANT_COOKIE, actorLocale, encodeTenantCookie, ensureRequestLocale, resolveActor } from '@/lib/i18n/request-locale'
import { readLocaleCookie } from '@/lib/i18n/runtime'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  locale: z.enum(APP_LOCALES),
  workerToken: z.string().max(64).nullish(),
  scope: z.enum(['manager', 'resident', 'worker', 'guest']).optional(),
})

const cookieOptions = { path: '/', sameSite: 'lax' as const, maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === 'production' }

/** Worker portal: stored preference + tenant config for a token-authenticated worker. */
export async function GET(req: Request) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const cookie = readLocaleCookie(req.headers.get('cookie'))
  const auto = (req.headers.get('cookie') ?? '').includes(`${LOCALE_AUTO_COOKIE}=1`)
  if (checkRateLimitMemoryOnly(`i18n:${ip}`, 60, 60_000).isLimited) {
    return NextResponse.json({ error: translate(cookie ?? 'he', 'errors.rateLimited') }, { status: 429 })
  }
  const actor = await resolveActor({ workerToken: req.headers.get('x-worker-token') ?? '' })
  if (!actor || actor.kind !== 'worker') return NextResponse.json({ locale: cookie ?? (await ensureRequestLocale(req)) })
  const admin = getSupabaseAdmin()
  const [locale, tenant] = await Promise.all([(auto ? null : cookie) ?? actorLocale(admin, actor), loadTenantLocale(admin, actor.clientId, { fresh: true })])
  const res = NextResponse.json({ locale, tenant: tenant.config })
  res.cookies.set(LOCALE_COOKIE, locale, cookieOptions)
  res.cookies.set(TENANT_COOKIE, encodeTenantCookie(tenant.config), cookieOptions)
  return res
}

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: translate(await ensureRequestLocale(req), 'errors.invalidBody') }, { status: 400 })
  }
  const { locale, workerToken, scope } = parsed.data
  const response = NextResponse.json({ locale })
  response.cookies.set(LOCALE_COOKIE, locale, cookieOptions)
  response.cookies.set(LOCALE_AUTO_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  if (scope === 'guest' || (scope === 'worker' && !workerToken)) return response

  try {
    const actor = await resolveActor({ workerToken: scope === 'worker' ? workerToken : null, preferResident: scope === 'resident' })
    if (!actor) return response
    const admin = getSupabaseAdmin()
    const id = actor.kind === 'worker' ? actor.workerId : actor.userId
    if ((await checkAuthenticatedPostRouteLimit(admin, id, 'i18n-locale')).isLimited) {
      return NextResponse.json({ error: translate(locale, 'errors.rateLimited') }, { status: 429 })
    }
    if (actor.kind === 'worker') {
      await admin.from('workers').update({ ui_language: locale }).eq('id', actor.workerId)
    } else if (actor.kind === 'resident') {
      const { data } = await admin.from('residents').select('normalized_phone, phone').eq('id', actor.residentId).maybeSingle()
      const row = data as { normalized_phone?: string | null; phone?: string | null } | null
      await saveResidentLocale(admin, actor.clientId, { residentId: actor.residentId, phone: row?.normalized_phone || row?.phone }, locale, { syncWhatsApp: true })
    } else {
      await admin.from('organization_users').update({ ui_language: locale }).eq('user_id', actor.userId)
    }
  } catch {
    // The cookie already carries the choice; persistence is best-effort.
  }
  return response
}
