import { NextRequest, NextResponse } from 'next/server'
import { workerAutomationBodySchema } from '@/lib/api-body-schemas'
import { sanitizeId } from '@/lib/api-validation'
import { ingestExpenseDocument } from '@/lib/automation/expense-inbox'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { loadActivePolicies } from '@/lib/automation/store'
import { loadTicket, proposeVisit, respondToDispatch, submitQuote } from '@/lib/automation/tickets'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { checkIpPostRouteLimit } from '@/lib/shared/rate-limit'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { resolveWorkerFromToken, verifyWorkerOwnsTicket } from '@/lib/worker/worker-token-auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function guard(req: NextRequest, token: string | null, ticketId: string | null) {
  const admin = getSupabaseAdmin()
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() || 'unknown'
  const slug = req.method === 'GET' ? 'worker-automation-read' : 'worker-automation'
  if ((await checkIpPostRouteLimit(admin, ip, slug)).isLimited) return { error: fail('יותר מדי נסיונות', 429) }
  const worker = await resolveWorkerFromToken(sanitizeId(token) || '')
  if (!worker) return { error: fail('אין גישה', 401) }
  const id = sanitizeId(ticketId)
  if (!id || !(await verifyWorkerOwnsTicket(admin, id, worker.id, worker.client_id))) return { error: fail('התקלה לא נמצאה', 404) }
  return { admin, worker, ticketId: id }
}

async function offerFor(admin: ReturnType<typeof getSupabaseAdmin>, clientId: string, ticketId: string, workerId: string) {
  const { data } = await admin
    .from('ticket_dispatches')
    .select('id')
    .eq('client_id', clientId)
    .eq('ticket_id', ticketId)
    .eq('worker_id', workerId)
    .eq('status', 'offered')
    .limit(1)
  return (data?.[0]?.id as string | undefined) ?? null
}

export async function GET(req: NextRequest) {
  if (!isAutomationEnabled()) return NextResponse.json({ enabled: false })
  const g = await guard(req, req.nextUrl.searchParams.get('token'), req.nextUrl.searchParams.get('ticket_id'))
  if (g.error) return g.error
  const { admin, worker, ticketId } = g
  const [{ policies }, offer, quote, visit, ticket] = await Promise.all([
    loadActivePolicies(admin, worker.client_id),
    offerFor(admin, worker.client_id, ticketId, worker.id),
    admin.from('ticket_quotes').select('amount, status').eq('client_id', worker.client_id).eq('ticket_id', ticketId).eq('worker_id', worker.id).order('created_at', { ascending: false }).limit(1),
    admin.from('ticket_visits').select('status, chosen_at').eq('client_id', worker.client_id).eq('ticket_id', ticketId).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(1),
    loadTicket(admin, worker.client_id, ticketId),
  ])
  const features = {
    offer: Boolean(offer) && ticket?.status === 'ASSIGNED',
    quote: policies.ticket_quote.mode !== 'off',
    visit: policies.ticket_schedule.mode !== 'off',
    expense: policies.expense_intake.mode !== 'off' && isBuildingFinancePlatformEnabled(),
  }
  return NextResponse.json({
    enabled: Object.values(features).some(Boolean),
    features,
    quote: quote.data?.[0] ?? null,
    visit: visit.data?.[0] ?? null,
  })
}

export async function POST(req: NextRequest) {
  if (!isAutomationEnabled()) return fail('השירות אינו זמין', 503)
  const parsed = workerAutomationBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return fail('בקשה לא תקינה')
  const body = parsed.data
  const g = await guard(req, body.token, body.ticket_id)
  if (g.error) return g.error
  const { admin, worker, ticketId } = g
  const clientId = worker.client_id
  switch (body.action) {
    case 'accept':
    case 'decline': {
      const offer = await offerFor(admin, clientId, ticketId, worker.id)
      if (!offer) return fail('הפנייה כבר לא פעילה', 409)
      const res = await respondToDispatch(admin, clientId, offer, body.action === 'accept' ? 'accepted' : 'declined')
      return res.ok ? NextResponse.json({ ok: true, message: res.message }) : fail(res.message, 409)
    }
    case 'quote': {
      const res = await submitQuote(admin, { clientId, ticketId, workerId: worker.id, amount: body.amount, description: body.description })
      return res.ok ? NextResponse.json(res) : fail(res.error)
    }
    case 'visit': {
      const res = await proposeVisit(admin, clientId, ticketId, body.slots)
      return res.ok ? NextResponse.json(res) : fail(res.error ?? 'הפעולה נכשלה')
    }
    case 'expense': {
      const { policies } = await loadActivePolicies(admin, clientId)
      if (policies.expense_intake.mode === 'off' || !isBuildingFinancePlatformEnabled()) return fail('קליטת הוצאות כבויה')
      const t = await loadTicket(admin, clientId, ticketId)
      if (!t) return fail('התקלה לא נמצאה', 404)
      const res = await ingestExpenseDocument(admin, {
        clientId,
        projectId: t.project_id,
        channel: 'upload',
        bytes: Buffer.from(body.content_base64, 'base64'),
        fileName: body.filename,
        subject: `הוצאה לתקלה #${t.ticket_number} · ${worker.full_name}`,
        ticketId: t.id,
        workerId: worker.id,
        vendorName: body.vendor_name,
      })
      if (res.status === 'rejected') return fail('הקובץ אינו נתמך או גדול מדי')
      return NextResponse.json({ ok: true, status: res.status })
    }
  }
}
