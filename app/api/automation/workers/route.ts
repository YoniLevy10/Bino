import { NextResponse } from 'next/server'
import { workerProfileBodySchema } from '@/lib/api-body-schemas'
import { defaultProfile, PROFILE_SELECT, type WorkerProfile } from '@/lib/automation/dispatch-ranking'
import { automationError, automationRead, automationWrite } from '@/lib/automation/route'
import { TRADE_KEYS } from '@/lib/automation/trades'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const [workers, profiles] = await Promise.all([
    admin.from('workers').select('id, full_name').eq('client_id', clientId).eq('is_active', true).is('deleted_at', null).order('full_name').limit(200),
    admin.from('worker_dispatch_profiles').select(PROFILE_SELECT).eq('client_id', clientId).limit(200),
  ])
  if (workers.error || profiles.error) return automationError('טעינת העובדים נכשלה', 500)
  const byId = new Map(((profiles.data ?? []) as WorkerProfile[]).map((p) => [p.worker_id, p]))
  return NextResponse.json({
    workers: (workers.data ?? []).map((w) => ({
      full_name: w.full_name,
      configured: byId.has(w.id as string),
      ...(byId.get(w.id as string) ?? defaultProfile(w.id as string)),
    })),
  })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-workers', workerProfileBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const body = auth.body
  if (body.end_hour <= body.start_hour) return automationError('שעת הסיום צריכה להיות אחרי שעת ההתחלה')
  const { data: worker } = await admin.from('workers').select('id').eq('id', body.worker_id).eq('client_id', clientId).is('deleted_at', null).maybeSingle()
  if (!worker) return automationError('העובד לא נמצא', 404)
  if (body.project_ids.length) {
    const { data } = await admin.from('projects').select('id').eq('client_id', clientId).in('id', body.project_ids)
    if ((data?.length ?? 0) !== new Set(body.project_ids).size) return automationError('אחד הבניינים לא נמצא')
  }
  const { error } = await admin.from('worker_dispatch_profiles').upsert(
    { ...body, trades: body.trades.filter((t) => TRADE_KEYS.includes(t)), client_id: clientId, updated_at: new Date().toISOString() },
    { onConflict: 'worker_id' }
  )
  return error ? automationError('שמירת הפרופיל נכשלה', 500) : NextResponse.json({ ok: true })
}
