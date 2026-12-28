import { NextResponse } from 'next/server'
import { automationSettingsBodySchema } from '@/lib/api-body-schemas'
import { unmatchBankMatch } from '@/lib/bank-match/apply-match'
import { automationError, automationRead, automationWrite } from '@/lib/automation/route'

export const dynamic = 'force-dynamic'

/** Recent financial allocations that a manager may undo. */
export async function GET() {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const { data, error } = await admin
    .from('bank_payment_allocations')
    .select('transaction_id, project_id, kind, amount, created_at, created_by')
    .eq('client_id', clientId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) return automationError('טעינת השיוכים נכשלה', 500)
  const byTx = new Map<string, { transaction_id: string; project_id: string; kind: string; amount: number; parts: number; created_at: string; manual: boolean }>()
  for (const a of data ?? []) {
    const id = a.transaction_id as string
    const cur = byTx.get(id) ?? {
      transaction_id: id,
      project_id: a.project_id as string,
      kind: a.kind as string,
      amount: 0,
      parts: 0,
      created_at: a.created_at as string,
      manual: Boolean(a.created_by),
    }
    cur.amount += Number(a.amount)
    cur.parts++
    if (a.kind !== 'credit') cur.kind = a.kind as string
    byTx.set(id, cur)
  }
  const list = [...byTx.values()].slice(0, 50)
  const { data: txs } = list.length
    ? await admin.from('bank_transactions').select('id, counterparty, description, booked_at').eq('client_id', clientId).in('id', list.map((l) => l.transaction_id))
    : { data: [] }
  const info = new Map((txs ?? []).map((t) => [t.id as string, t]))
  return NextResponse.json({
    allocations: list.map((l) => ({ ...l, label: info.get(l.transaction_id)?.counterparty || info.get(l.transaction_id)?.description || '', booked_at: info.get(l.transaction_id)?.booked_at ?? null })),
  })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-settings', automationSettingsBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId, userId, role } = auth.ctx
  const body = auth.body
  if (body.action === 'revoke_allocation') {
    const res = await unmatchBankMatch({ admin, clientId, projectId: body.project_id, transactionId: body.transaction_id, actorUserId: userId })
    return res.ok ? NextResponse.json({ ok: true }) : automationError(res.error)
  }
  if (body.expense_ai_quota !== undefined && role !== 'admin') return automationError('רק מנהל מערכת יכול לשנות את המכסה', 403)
  const { action: _action, ...patch } = body
  void _action
  const { error } = await admin
    .from('automation_settings')
    .upsert({ client_id: clientId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'client_id' })
  if (error) return automationError('שמירת ההגדרות נכשלה', 500)
  if (patch.paused === false) {
    await admin.from('automation_jobs').update({ run_at: new Date().toISOString() }).eq('client_id', clientId).eq('status', 'pending').in('kind', ['ticket_opened', 'ticket_closed', 'charge_opened', 'charge_paid', 'expense_sync', 'expense_void', 'dispatch_timeout'])
  }
  return NextResponse.json({ ok: true })
}
