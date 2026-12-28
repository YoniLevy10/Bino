import { NextResponse } from 'next/server'
import { knownPayerBodySchema } from '@/lib/api-body-schemas'
import { PAID_ADDON_KEYS } from '@/lib/addons/paid-addons'
import { requireClientPaidAddon } from '@/lib/require-paid-addon'
import { rememberPayer, rememberPayerFromMatch } from '@/lib/automation/engine'
import { automationError, automationRead, automationWrite, projectIdParam } from '@/lib/automation/route'
import { projectBelongsToClient } from '@/lib/automation/store'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
  if (!addon.ok) return addon.response
  const projectId = projectIdParam(req)
  if (!projectId) return automationError('חסר project_id')
  const { data, error } = await admin
    .from('building_known_payers')
    .select('id, resident_id, payer_name, created_at, residents ( full_name, apartment_number )')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(300)
  if (error) return automationError('טעינת המשלמים נכשלה', 500)
  return NextResponse.json({ payers: data ?? [] })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-known-payers', knownPayerBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId, userId } = auth.ctx
  const body = auth.body
  const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
  if (!addon.ok) return addon.response
  if (!(await projectBelongsToClient(admin, clientId, body.project_id))) return automationError('הבניין לא נמצא', 404)

  if (body.action === 'remove') {
    const { error } = await admin
      .from('building_known_payers')
      .delete()
      .eq('id', body.payer_id)
      .eq('client_id', clientId)
      .eq('project_id', body.project_id)
    return error ? automationError('ההסרה נכשלה', 500) : NextResponse.json({ ok: true })
  }

  const base = { clientId, projectId: body.project_id, payerName: body.payer_name, actorUserId: userId }
  const res =
    body.action === 'remember'
      ? await rememberPayerFromMatch(admin, { ...base, transactionId: body.transaction_id })
      : await rememberPayer(admin, { ...base, residentId: body.resident_id })
  return res.ok ? NextResponse.json({ ok: true }) : automationError(res.error)
}
