import { NextResponse } from 'next/server'
import { publicReplyBodySchema } from '@/lib/api-body-schemas'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { setOptOut } from '@/lib/automation/messaging'
import { applyReply, loadReplyLink, replyLinkView } from '@/lib/automation/replies'
import { checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Ctx = { params: Promise<{ token: string }> }

async function guard(req: Request, ctx: Ctx) {
  if (!isAutomationEnabled()) return { error: NextResponse.json({ error: 'השירות אינו זמין' }, { status: 503 }) }
  const admin = getSupabaseAdmin()
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if ((await checkIpPostRouteLimit(admin, ip, 'public-automation-reply')).isLimited) {
    return { error: NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 }) }
  }
  const m = await loadReplyLink(admin, (await ctx.params).token)
  if (!m) return { error: NextResponse.json({ error: 'הקישור אינו תקין' }, { status: 404 }) }
  return { admin, m }
}

export async function GET(req: Request, ctx: Ctx) {
  const g = await guard(req, ctx)
  if (g.error) return g.error
  return NextResponse.json(replyLinkView(g.m))
}

export async function POST(req: Request, ctx: Ctx) {
  const g = await guard(req, ctx)
  if (g.error) return g.error
  const parsed = publicReplyBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  if (parsed.data.action === 'opt_out') {
    if (g.m.audience !== 'resident') return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
    await setOptOut(g.admin, g.m.client_id, g.m.phone, true)
    return NextResponse.json({ ok: true, message: 'הוסרת מהודעות אוטומטיות של הבניין.' })
  }
  return NextResponse.json({ ok: true, message: await applyReply(g.admin, g.m, parsed.data.choice) })
}
