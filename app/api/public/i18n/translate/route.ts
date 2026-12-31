import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { requireResidentContext } from '@/lib/resident-portal/context'
import { checkAuthenticatedPostRouteLimit, checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { translateToLocale } from '@/lib/google/google-translate'
import { APP_LOCALES } from '@/lib/i18n/locales'

const bodySchema = z.union([
  z.object({ locale: z.enum(APP_LOCALES), signToken: z.string().trim().min(16).max(200) }),
  z.object({ locale: z.enum(APP_LOCALES), text: z.string().trim().min(2).max(6000) }),
])

/** Split on line breaks so each request stays within URL limits. */
function chunks(text: string, size = 1200): string[] {
  const out: string[] = []
  let rest = text.slice(0, 6000)
  while (rest.length > size) {
    const cut = Math.max(rest.lastIndexOf('\n', size), rest.lastIndexOf('. ', size))
    const at = cut > size / 3 ? cut + 1 : size
    out.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  if (rest.trim()) out.push(rest)
  return out
}

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

/** On-demand translation of manager-written content for residents and decision signers. */
export async function POST(req: Request) {
  try {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail('טקסט קצר מדי', 400)
    const body = parsed.data
    let text: string

    if ('signToken' in body) {
      const admin = getSupabaseAdmin()
      const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown'
      if ((await checkIpPostRouteLimit(admin, ip, 'i18n-translate')).isLimited) return fail('יותר מדי בקשות. נסו שוב בעוד דקה.', 429)
      const { data: link } = await admin
        .from('building_signature_requests')
        .select('decision_id, expires_at')
        .eq('token', body.signToken)
        .maybeSingle()
      const row = link as { decision_id: string; expires_at: string | null } | null
      if (!row || (row.expires_at && new Date(row.expires_at).getTime() < Date.now())) return fail('אין גישה', 404)
      const { data: decision } = await admin.from('building_decisions').select('title, body').eq('id', row.decision_id).maybeSingle()
      const d = decision as { title?: string | null; body?: string | null } | null
      text = [d?.title, d?.body].filter(Boolean).join('\n\n').trim()
      if (text.length < 2) return fail('טקסט קצר מדי', 400)
    } else {
      const auth = await requireResidentContext({ request: req })
      if (!auth.ok) return auth.response
      if ((await checkAuthenticatedPostRouteLimit(auth.ctx.admin, auth.ctx.userId, 'i18n-translate')).isLimited) {
        return fail('יותר מדי בקשות. נסו שוב בעוד דקה.', 429)
      }
      text = body.text
    }

    const parts = await Promise.all(chunks(text).map((c) => translateToLocale(c, body.locale)))
    const translation = parts.join('\n').trim()
    if (!translation) return fail('לא התקבל תרגום', 502)
    return NextResponse.json({ translation })
  } catch {
    return fail('שגיאת תרגום', 500)
  }
}
