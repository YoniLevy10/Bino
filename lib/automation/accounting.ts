import type { SupabaseClient } from '@supabase/supabase-js'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import {
  cancelFinanceDocument,
  enqueueFinanceSync,
  findFinanceConnection,
  processFinanceOutbox,
  syncMarker,
  type ExpensePayload,
} from '@/lib/automation/finance-provider'
import { decideAutomation, type AutomationPolicy } from '@/lib/automation/policy'
import { openException } from '@/lib/automation/store'

export function accountingAvailable() {
  return isFinanceSyncEnabled() && isBuildingFinancePlatformEnabled()
}

/** Queue any building expense, manual or captured, for the accounting provider. */
export async function syncBuildingExpense(admin: SupabaseClient, clientId: string, expenseId: string, policy: AutomationPolicy) {
  if (!accountingAvailable() || policy.mode === 'off') return
  const { data: e } = await admin
    .from('building_expenses')
    .select('id, project_id, category_id, vendor_name, professional_id, amount, currency, expense_date, description, receipt_url, payment_status, voided_at')
    .eq('id', expenseId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (!e || e.voided_at || e.payment_status === 'void') return
  const projectId = e.project_id as string
  if (!(await findFinanceConnection(admin, clientId, projectId))) return

  const [inbox, category, pro] = await Promise.all([
    admin.from('expense_inbox_items').select('invoice_number').eq('client_id', clientId).eq('expense_id', expenseId).limit(1),
    e.category_id
      ? admin.from('building_expense_categories').select('name_he').eq('id', e.category_id).eq('client_id', clientId).maybeSingle()
      : Promise.resolve({ data: null }),
    !e.vendor_name && e.professional_id
      ? admin.from('professionals').select('full_name').eq('id', e.professional_id).eq('client_id', clientId).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const vendor = (e.vendor_name as string | null) || ((pro.data as { full_name?: string } | null)?.full_name ?? null)
  const amount = Number(e.amount)
  const payload: ExpensePayload = {
    vendor_name: vendor || 'ספק כללי',
    expense_number: (inbox.data?.[0]?.invoice_number as string | null) || `BINO-${expenseId.slice(0, 8)}`,
    date: e.expense_date as string,
    amount,
    category: ((category.data as { name_he?: string } | null)?.name_he) || 'אחר',
    description: ((e.description as string | null) || 'הוצאת בניין').slice(0, 400),
    receipt_url: (e.receipt_url as string | null) ?? null,
    paid_on: e.payment_status === 'paid' ? (e.expense_date as string) : null,
    marker: syncMarker(expenseId),
  }
  const decision = decideAutomation(policy, { confident: Boolean(vendor) && e.currency === 'ILS', amount })
  if (decision === 'execute') {
    if (!(await enqueueFinanceSync(admin, { clientId, projectId, operation: 'expense', entityId: expenseId, payload }))) {
      throw new Error('expense sync enqueue failed')
    }
    await processFinanceOutbox(admin, clientId, 5, ['expense'])
    return
  }
  await openException(admin, {
    clientId,
    projectId,
    kind: 'accounting_sync',
    dedupeKey: `accounting_sync:expense:${expenseId}`,
    title: `להעביר הוצאה של ${amount} ₪ להנהלת החשבונות?`,
    detail: vendor ?? 'לא צוין ספק',
    entityType: 'building_expense',
    entityId: expenseId,
    payload: { expense: payload },
  })
}

export async function voidBuildingExpense(admin: SupabaseClient, clientId: string, expenseId: string) {
  if (!accountingAvailable()) return
  await admin
    .from('automation_exceptions')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('entity_type', 'building_expense')
    .eq('entity_id', expenseId)
    .eq('status', 'open')
  await cancelFinanceDocument(admin, clientId, 'expense', expenseId, 'ההוצאה בוטלה ב־BINO')
  await processFinanceOutbox(admin, clientId, 5, ['cancel'])
}

/** Catch expenses whose event was missed. */
export async function sweepAccounting(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (!accountingAvailable() || policy.mode === 'off') return 0
  const { data: since } = await admin.from('automation_policies').select('updated_at').eq('client_id', clientId).eq('action', 'accounting_sync').maybeSingle()
  const floor = Math.max(Date.parse((since?.updated_at as string) ?? '') || Date.now(), Date.now() - 3 * 86_400_000)
  const { data } = await admin
    .from('building_expenses')
    .select('id, voided_at')
    .eq('client_id', clientId)
    .gte('created_at', new Date(floor).toISOString())
    .is('voided_at', null)
    .limit(100)
  const ids = (data ?? []).map((r) => r.id as string)
  if (!ids.length) return 0
  const [out, ex] = await Promise.all([
    admin.from('finance_sync_outbox').select('entity_id').eq('client_id', clientId).eq('operation', 'expense').in('entity_id', ids),
    admin.from('automation_exceptions').select('entity_id').eq('client_id', clientId).eq('entity_type', 'building_expense').in('entity_id', ids),
  ])
  const seen = new Set([...(out.data ?? []), ...(ex.data ?? [])].map((r) => r.entity_id as string))
  const todo = ids.filter((id) => !seen.has(id)).slice(0, 10)
  for (const id of todo) await syncBuildingExpense(admin, clientId, id, policy)
  return todo.length
}
