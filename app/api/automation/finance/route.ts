import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { financeConnectionBodySchema } from '@/lib/api-body-schemas'
import { PAID_ADDON_KEYS } from '@/lib/addons/paid-addons'
import { requireClientPaidAddon } from '@/lib/require-paid-addon'
import { getSumitCompany, isSumitTestCompany } from '@/lib/payments/sumit-client'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { encryptProviderCredentials, enqueueFinanceSync, retryFinanceSync } from '@/lib/automation/finance-provider'
import { voidBuildingExpense } from '@/lib/automation/accounting'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { automationError, automationRead, automationWrite } from '@/lib/automation/route'
import { projectBelongsToClient } from '@/lib/automation/store'

export const dynamic = 'force-dynamic'

type OutboxItem = { operation: string; entity_id: string; [k: string]: unknown }

async function labelExpenses(admin: SupabaseClient, clientId: string, rows: OutboxItem[]) {
  const ids = rows.filter((r) => r.operation === 'expense').map((r) => r.entity_id)
  if (!ids.length) return rows
  const { data } = await admin.from('building_expenses').select('id, vendor_name, amount, voided_at').eq('client_id', clientId).in('id', ids)
  const byId = new Map((data ?? []).map((e) => [e.id as string, e]))
  return rows.map((r) => {
    const e = r.operation === 'expense' ? byId.get(r.entity_id) : undefined
    return e ? { ...r, label: `${e.vendor_name || 'הוצאה'} · ₪${Number(e.amount)}`, voided: Boolean(e.voided_at) } : r
  })
}

export async function GET() {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const [connections, outbox] = await Promise.all([
    admin
      .from('finance_provider_connections')
      .select('id, project_id, provider, external_company_id, is_test, is_active, card_payments_enabled, documents_final, standing_orders_enabled, updated_at')
      .eq('client_id', clientId)
      .limit(200),
    admin
      .from('finance_sync_outbox')
      .select('id, project_id, operation, entity_id, status, external_id, result, last_error, created_at')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
      .limit(50),
  ])
  if (connections.error || outbox.error) return automationError('טעינת החיבורים נכשלה', 500)
  return NextResponse.json({
    sync_enabled: isFinanceSyncEnabled(),
    connections: connections.data ?? [],
    outbox: await labelExpenses(admin, clientId, outbox.data ?? []),
  })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-finance', financeConnectionBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId, role } = auth.ctx
  const body = auth.body

  if (body.action === 'card_link') {
    const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
    if (!addon.ok) return addon.response
    const { data: charge } = await admin
      .from('collection_charges')
      .select('id, project_id, resident_id, title, amount, public_token, residents ( full_name, phone, email )')
      .eq('id', body.charge_id)
      .eq('client_id', clientId)
      .in('status', ['draft', 'sent'])
      .maybeSingle()
    if (!charge?.resident_id) return automationError('החיוב לא נמצא או כבר נסגר', 404)
    type R = { full_name: string | null; phone: string | null; email: string | null }
    const rel = charge.residents as unknown as R | R[] | null
    const r = Array.isArray(rel) ? rel[0] : rel
    const queued = await enqueueFinanceSync(admin, {
      clientId,
      projectId: charge.project_id as string | null,
      operation: 'card_link',
      entityId: charge.id as string,
      payload: {
        resident_id: charge.resident_id as string,
        resident_name: r?.full_name || 'דייר',
        phone: r?.phone || undefined,
        email: r?.email || undefined,
        amount: Number(charge.amount),
        title: (charge.title as string) || 'דמי ועד',
        return_url: getPublicPayUrl(charge.public_token as string),
      },
    })
    return queued ? NextResponse.json({ ok: true }) : automationError('אין חיבור פעיל לספק סליקה')
  }

  if (body.action === 'retry') {
    const res = await retryFinanceSync(admin, clientId, body.outbox_id)
    return res.ok ? NextResponse.json({ ok: true }) : automationError(res.error ?? 'הניסיון נכשל')
  }

  if (body.action === 'void_expense') {
    const { data: allocated } = await admin
      .from('bank_payment_allocations')
      .select('id')
      .eq('client_id', clientId)
      .eq('expense_id', body.expense_id)
      .is('revoked_at', null)
      .limit(1)
    if (allocated?.length) return automationError('צריך קודם לבטל את השיוך של ההוצאה לתנועת הבנק', 409)
    const { data, error } = await admin
      .from('building_expenses')
      .update({ voided_at: new Date().toISOString(), payment_status: 'void', void_reason: 'בוטל על ידי מנהל' })
      .eq('id', body.expense_id)
      .eq('client_id', clientId)
      .is('voided_at', null)
      .select('id')
    if (error) return automationError('ביטול ההוצאה נכשל', 500)
    if (!data?.length) return automationError('ההוצאה לא נמצאה או כבר בוטלה', 404)
    await voidBuildingExpense(admin, clientId, body.expense_id)
    return NextResponse.json({ ok: true })
  }

  if (role !== 'admin') return automationError('רק מנהל מערכת יכול לחבר ספק', 403)
  if (body.action === 'update') {
    const { error } = await admin
      .from('finance_provider_connections')
      .update({
        ...(body.is_active !== undefined ? { is_active: body.is_active } : {}),
        ...(body.card_payments_enabled !== undefined ? { card_payments_enabled: body.card_payments_enabled } : {}),
        ...(body.documents_final !== undefined ? { documents_final: body.documents_final } : {}),
        ...(body.standing_orders_enabled !== undefined ? { standing_orders_enabled: body.standing_orders_enabled } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', body.connection_id)
      .eq('client_id', clientId)
    return error ? automationError('עדכון החיבור נכשל', 500) : NextResponse.json({ ok: true })
  }
  const projectId = body.project_id ?? null
  if (projectId && !(await projectBelongsToClient(admin, clientId, projectId))) {
    return automationError('הבניין לא נמצא', 404)
  }
  let query = admin
    .from('finance_provider_connections')
    .select('id, external_company_id')
    .eq('client_id', clientId)
    .eq('provider', body.provider)
  query = projectId ? query.eq('project_id', projectId) : query.is('project_id', null)
  const { data: existing } = await query.maybeSingle()
  const companyId = String(body.company_id)
  if (existing && existing.external_company_id !== companyId) {
    return automationError('כבר מחוברת חברה אחרת בהיקף הזה', 409)
  }
  const company = await getSumitCompany({ companyId: body.company_id, apiKey: body.api_key })
  if (!company.ok) return automationError('SUMIT דחה את פרטי החיבור')
  const fields = {
    credentials_enc: encryptProviderCredentials(body.api_key),
    is_active: body.is_active,
    is_test: isSumitTestCompany(company.data.Company),
    card_payments_enabled: body.card_payments_enabled,
    updated_at: new Date().toISOString(),
  }
  const { error } = existing
    ? await admin.from('finance_provider_connections').update(fields).eq('id', existing.id).eq('client_id', clientId)
    : await admin.from('finance_provider_connections').insert({
        ...fields,
        client_id: clientId,
        project_id: projectId,
        provider: body.provider,
        external_company_id: companyId,
      })
  return error ? automationError('שמירת החיבור נכשלה', 500) : NextResponse.json({ ok: true })
}
