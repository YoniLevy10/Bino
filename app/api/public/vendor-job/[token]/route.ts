import { NextResponse } from 'next/server'
import { vendorJobBodySchema } from '@/lib/api-body-schemas'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { completeVendorJob, loadVendorDispatch, proposeVisit, respondToDispatch, submitQuote, vendorView } from '@/lib/automation/tickets'
import { checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Ctx = { params: Promise<{ token: string }> }

async function guard(req: Request, ctx: Ctx) {
  if (!isAutomationEnabled()) return { error: NextResponse.json({ error: 'השירות אינו זמין' }, { status: 503 }) }
  const admin = getSupabaseAdmin()
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if ((await checkIpPostRouteLimit(admin, ip, 'public-vendor-job')).isLimited) {
    return { error: NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 }) }
  }
  return { admin, token: (await ctx.params).token }
}

const gone = () => NextResponse.json({ error: 'הקישור אינו פעיל' }, { status: 404 })

export async function GET(req: Request, ctx: Ctx) {
  const g = await guard(req, ctx)
  if (g.error) return g.error
  const view = await vendorView(g.admin, g.token)
  return view ? NextResponse.json(view) : gone()
}

export async function POST(req: Request, ctx: Ctx) {
  const g = await guard(req, ctx)
  if (g.error) return g.error
  const parsed = vendorJobBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  const found = await loadVendorDispatch(g.admin, g.token)
  if (!found) return gone()
  const { d, t } = found
  const body = parsed.data
  if (body.action === 'accept' || body.action === 'decline') {
    const res = await respondToDispatch(g.admin, d.client_id, d.id, body.action === 'accept' ? 'accepted' : 'declined')
    return res.ok ? NextResponse.json({ ok: true, message: res.message }) : NextResponse.json({ error: res.message }, { status: 409 })
  }
  if (d.status !== 'accepted') return NextResponse.json({ error: 'צריך קודם לאשר את התקלה' }, { status: 409 })
  const res =
    body.action === 'quote'
      ? await submitQuote(g.admin, { clientId: d.client_id, ticketId: t.id, professionalId: d.professional_id, amount: body.amount, description: body.description })
      : body.action === 'visit'
        ? await proposeVisit(g.admin, d.client_id, t.id, body.slots)
        : await completeVendorJob(g.admin, d, t, body.note ?? null)
  return res.ok ? NextResponse.json(res) : NextResponse.json({ error: res.error }, { status: 400 })
}
