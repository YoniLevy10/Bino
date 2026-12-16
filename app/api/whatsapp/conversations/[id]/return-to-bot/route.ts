import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { requireSessionClientPaidAddon } from '@/lib/require-paid-addon'
import { PAID_ADDON_KEYS } from '@/lib/addons/paid-addons'
import { clearManagerTakeover } from '@/lib/whatsapp/whatsapp-manager-takeover'

type Params = { params: Promise<{ id: string }> }

/** Manager explicitly ends takeover — bot may reply again on this thread. */
export async function POST(_req: Request, { params }: Params) {
  const auth = await requireSessionClientPaidAddon(PAID_ADDON_KEYS.whatsapp_inbox, { write: true })
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'שיחה לא תקינה' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  const rl = await checkAuthenticatedPostRouteLimit(admin, auth.ctx.userId, 'whatsapp-return-to-bot')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
  }

  const ok = await clearManagerTakeover(admin, auth.ctx.clientId, id)
  if (!ok) {
    return NextResponse.json({ error: 'שיחה לא נמצאה' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, bot_active: true })
}
