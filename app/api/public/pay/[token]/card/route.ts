import { NextResponse } from 'next/server'
import { publicCardPayBodySchema } from '@/lib/api-body-schemas'
import { cancelStandingOrderForToken, confirmCardPayment, isCardPaymentsEnabled, startCardPayment } from '@/lib/automation/card-payments'
import { normalizeReceiptEmail } from '@/lib/collections/collection-receipt-email'
import { checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request, context: { params: Promise<{ token: string }> }) {
  if (!isCardPaymentsEnabled()) return NextResponse.json({ error: 'תשלום באשראי אינו זמין' }, { status: 503 })
  const { token } = await context.params
  if (!/^[0-9a-f-]{36}$/i.test(token)) return NextResponse.json({ error: 'קישור לא תקין' }, { status: 400 })

  const admin = getSupabaseAdmin()
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'
  const rl = await checkIpPostRouteLimit(admin, ip, 'public-pay-card')
  if (rl.isLimited) return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })

  const parsed = publicCardPayBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })

  if (parsed.data.action === 'cancel_standing_order') {
    return NextResponse.json({ ok: true, cancelled: await cancelStandingOrderForToken(admin, token) })
  }
  if (parsed.data.action === 'confirm') {
    return NextResponse.json({ ok: true, paid: await confirmCardPayment(admin, token, parsed.data.payment_id) })
  }
  const email = parsed.data.email ? normalizeReceiptEmail(parsed.data.email) : null
  if (parsed.data.email && !email) return NextResponse.json({ error: 'כתובת מייל לא תקינה' }, { status: 400 })
  if (email) {
    await admin.from('collection_charges').update({ receipt_email: email }).eq('public_token', token).in('status', ['sent', 'draft'])
  }
  const res = await startCardPayment(admin, token, { saveCard: parsed.data.save_card })
  return res.ok ? NextResponse.json({ ok: true, url: res.url }) : NextResponse.json({ error: res.error }, { status: 400 })
}
