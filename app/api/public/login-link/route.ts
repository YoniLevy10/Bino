import { readLocaleCookie } from '@/lib/i18n/runtime'
import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { safeNextPath } from '@/lib/account/login-link'
import { sendLoginLink } from '@/lib/account/send-login-link'
import { runAfterResponse } from '@/lib/run-after-response'
import { checkRateLimit } from '@/lib/shared/rate-limit'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const maxDuration = 30

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  next: z.string().max(500).optional(),
})

const HOUR = 60 * 60 * 1000

/** Public: request a sign-in email. The answer never reveals whether the account exists. */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'נא להזין כתובת אימייל תקינה' }, { status: 400 })

  const { email } = parsed.data
  const admin = getSupabaseAdmin()
  const ip = ((req.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() || 'unknown').slice(0, 64)
  const emailKey = createHash('sha256').update(email).digest('hex').slice(0, 32)
  const limited = () =>
    NextResponse.json({ error: 'נשלחו יותר מדי בקשות. נסו שוב מאוחר יותר.' }, { status: 429 })

  if ((await checkRateLimit(admin, `login-link:ip:${ip}`, 10, HOUR)).isLimited) return limited()
  if ((await checkRateLimit(admin, `login-link:email:${emailKey}`, 5, HOUR)).isLimited) return limited()

  // Sent after responding so timing does not reveal which addresses exist.
  await runAfterResponse('login-link', () => sendLoginLink(admin, email, safeNextPath(parsed.data.next), readLocaleCookie(req.headers.get('cookie'))), {
    alertOps: true,
    alertTitle: 'שליחת קישור כניסה נכשלה',
  })
  return NextResponse.json({ ok: true })
}
