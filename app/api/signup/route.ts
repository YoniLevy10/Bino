import { readLocaleCookie } from '@/lib/i18n/runtime'
import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { signupPostBodySchema } from '@/lib/signup/signup-schemas'
import { createSignupAuthUser } from '@/lib/signup/create-signup-auth-user'
import { provisionPendingClient } from '@/lib/signup/provision-pending-client'
import { getLogger } from '@/lib/shared/logging'

function clientIp(req: Request): string {
  const xf = req.headers.get('x-forwarded-for')
  if (xf) return xf.split(',')[0]?.trim() || 'unknown'
  return req.headers.get('x-real-ip')?.trim() || 'unknown'
}

export async function POST(req: Request) {
  const requestId = `signup-${Date.now()}`
  const logger = getLogger()

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON', requestId }, { status: 400 })
  }

  const parsed = signupPostBodySchema.safeParse(body)
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message || 'נתונים לא תקינים'
    return NextResponse.json({ error: first, requestId }, { status: 400 })
  }

  if (parsed.data.companyUrl) {
    return NextResponse.json({ ok: true, requestId })
  }

  const admin = getSupabaseAdmin()
  const rl = await checkIpPostRouteLimit(admin, clientIp(req), 'public-signup')
  if (rl.isLimited) {
    return NextResponse.json(
      { error: 'יותר מדי בקשות. נסו שוב בעוד דקה.', requestId },
      { status: 429 }
    )
  }

  const authUser = await createSignupAuthUser(admin, parsed.data.adminEmail, readLocaleCookie(req.headers.get('cookie')))
  if (!authUser.ok) {
    return NextResponse.json({ error: authUser.error, requestId }, { status: authUser.status })
  }

  try {
    const { clientId } = await provisionPendingClient(admin, {
      companyName: parsed.data.companyName,
      userId: authUser.userId,
      signupIntent: parsed.data.signupIntent,
    })

    const phone = parsed.data.phone?.trim()
    if (phone) {
      const digits = phone.replace(/\D/g, '')
      const normalized =
        digits.startsWith('972') ? digits : digits.startsWith('0') ? `972${digits.slice(1)}` : digits
      if (normalized.length >= 9) {
        await admin.from('clients').update({ manager_phone: normalized }).eq('id', clientId)
      }
    }

    void import('@/lib/ops/platform-ops-alert')
      .then(({ notifyPlatformOps }) =>
        notifyPlatformOps({
          kind: 'operational_error',
          title: 'הרשמה חדשה',
          message: `נפתח חשבון חדש עבור ${parsed.data.companyName}.`,
          clientId,
          clientName: parsed.data.companyName,
          details: {
            reason: 'new_self_serve_signup',
            adminEmail: parsed.data.adminEmail,
            signupIntent: parsed.data.signupIntent,
          },
        })
      )
      .catch(() => {})

    return NextResponse.json({
      ok: true,
      clientId,
      requestId,
      message: 'נשלח קוד כניסה לאימייל. אחרי האימות תוכלו להוסיף את הבניין הראשון.',
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'שגיאה ביצירת חשבון'
    logger.error('SIGNUP', 'provision pending client failed', e instanceof Error ? e : new Error(msg), {
      requestId,
    })
    return NextResponse.json({ error: 'לא הצלחנו ליצור את החשבון. נסו שוב או פנו אלינו.', requestId }, { status: 500 })
  }
}