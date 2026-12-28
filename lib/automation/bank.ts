import type { SupabaseClient } from '@supabase/supabase-js'
import { runMatchPassForProject } from '@/lib/bank-match/run-match-pass'
import { payerTokens, suggestPayerName } from '@/lib/bank-match/known-payers'
import { addDays, israelToday } from '@/lib/automation/collections'
import { decideAutomation, type AutomationPolicy } from '@/lib/automation/policy'
import { openException, recordActivity, resolveExceptionsFor } from '@/lib/automation/store'

async function buildingsWithBank(admin: SupabaseClient, clientId: string): Promise<string[]> {
  const [links, accounts] = await Promise.all([
    admin.from('building_bank_links').select('project_id').eq('client_id', clientId).limit(200),
    admin.from('building_bank_accounts').select('project_id').eq('client_id', clientId).eq('is_active', true).limit(200),
  ])
  return [...new Set([...(links.data ?? []), ...(accounts.data ?? [])].map((r) => r.project_id as string))]
}

export async function runBankMatching(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const since = addDays(israelToday(), -45)
  let handled = 0
  for (const projectId of await buildingsWithBank(admin, clientId)) {
    const pass = await runMatchPassForProject({
      admin,
      clientId,
      projectId,
      applyAuto: policy.mode === 'auto',
      since,
    })
    for (const o of pass.outcomes) {
      if (o.outcome === 'applied') {
        handled++
        await recordActivity(admin, {
          clientId,
          projectId,
          action: 'bank_match',
          dedupeKey: `bank_match:${o.transactionId}`,
          summary: `העברה של ${o.amount} ₪ שויכה לחיוב`,
          entityType: 'bank_transaction',
          entityId: o.transactionId,
        })
        await resolveExceptionsFor(admin, clientId, 'bank_transaction', o.transactionId)
        continue
      }
      const payer = suggestPayerName(o)
      const opened = await openException(admin, {
        clientId,
        projectId,
        kind: 'bank_unmatched',
        dedupeKey: `bank_unmatched:${o.transactionId}`,
        title: `העברה של ${o.amount} ₪ לשיוך`,
        detail: payer ? `מאת ${payer}` : o.description,
        entityType: 'bank_transaction',
        entityId: o.transactionId,
        payload: { charge_id: o.chargeId, payer_name: payer, reason: o.reason },
      })
      if (opened) handled++
    }
  }
  return handled
}

export type DebitTx = { id: string; amount: number; booked_at: string | null; description: string | null; counterparty: string | null }
export type OpenExpense = { id: string; amount: number; expense_date: string; vendor_name: string | null }

/** Find the expense a bank debit most likely paid. */
export function matchExpenseDebit(tx: DebitTx, expenses: OpenExpense[]): { expenseId: string; confident: boolean } | null {
  const amount = Math.abs(tx.amount)
  const booked = tx.booked_at ? Date.parse(tx.booked_at) : NaN
  const candidates = expenses.filter((e) => {
    if (Math.abs(e.amount - amount) >= 0.01) return false
    if (!Number.isFinite(booked)) return true
    const days = (booked - Date.parse(e.expense_date)) / 86_400_000
    return days >= -7 && days <= 60
  })
  if (candidates.length === 0) return null
  const text = new Set([...payerTokens(tx.counterparty), ...payerTokens(tx.description)])
  const byVendor = candidates.filter((e) => payerTokens(e.vendor_name).some((t) => t.length >= 3 && text.has(t)))
  if (byVendor.length === 1) return { expenseId: byVendor[0].id, confident: true }
  if (candidates.length === 1) return { expenseId: candidates[0].id, confident: false }
  return null
}

export async function applyExpenseReconcile(
  admin: SupabaseClient,
  clientId: string,
  projectId: string,
  transactionId: string,
  expenseId: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const { data: tx } = await admin
    .from('bank_transactions')
    .update({
      match_status: 'matched_expense',
      matched_expense_id: expenseId,
      matched_at: new Date().toISOString(),
      matched_by: actorUserId ?? null,
    })
    .eq('id', transactionId)
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('direction', 'debit')
    .in('match_status', ['unmatched', 'suggested'])
    .select('id, amount')
  if (!tx?.length) return { ok: false, error: 'התנועה כבר טופלה' }
  const { data: exp } = await admin
    .from('building_expenses')
    .update({ payment_status: 'paid' })
    .eq('id', expenseId)
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('payment_status', 'unpaid')
    .is('voided_at', null)
    .select('id')
  if (!exp?.length) {
    await admin
      .from('bank_transactions')
      .update({ match_status: 'unmatched', matched_expense_id: null, matched_at: null, matched_by: null })
      .eq('id', transactionId)
      .eq('client_id', clientId)
    return { ok: false, error: 'ההוצאה כבר טופלה' }
  }
  await recordActivity(admin, {
    clientId,
    projectId,
    action: 'expense_reconcile',
    dedupeKey: `expense_reconcile:${transactionId}`,
    summary: `הוצאה של ${Math.abs(Number(tx[0].amount))} ₪ סומנה כשולמה`,
    entityType: 'building_expense',
    entityId: expenseId,
    actor: actorUserId ? 'manager' : 'system',
  })
  return { ok: true }
}

export async function runExpenseReconcile(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const today = israelToday()
  let handled = 0
  for (const projectId of await buildingsWithBank(admin, clientId)) {
    const [txRes, expRes] = await Promise.all([
      admin
        .from('bank_transactions')
        .select('id, amount, booked_at, description, counterparty')
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .eq('direction', 'debit')
        .eq('match_status', 'unmatched')
        .gte('booked_at', addDays(today, -45))
        .limit(200),
      admin
        .from('building_expenses')
        .select('id, amount, expense_date, vendor_name')
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .eq('payment_status', 'unpaid')
        .is('voided_at', null)
        .gte('expense_date', addDays(today, -110))
        .limit(300),
    ])
    let expenses = (expRes.data ?? []).map((e) => ({ ...e, amount: Number(e.amount) })) as OpenExpense[]
    if (!expenses.length) continue
    for (const row of txRes.data ?? []) {
      const tx = { ...row, amount: Number(row.amount) } as DebitTx
      const m = matchExpenseDebit(tx, expenses)
      if (!m) continue
      const decision = decideAutomation(policy, { confident: m.confident })
      if (decision === 'execute') {
        const res = await applyExpenseReconcile(admin, clientId, projectId, tx.id, m.expenseId)
        if (res.ok) {
          handled++
          expenses = expenses.filter((e) => e.id !== m.expenseId)
        }
      } else if (
        await openException(admin, {
          clientId,
          projectId,
          kind: 'expense_reconcile',
          dedupeKey: `expense_reconcile:${tx.id}`,
          title: `האם החיוב של ${Math.abs(tx.amount)} ₪ שילם הוצאה?`,
          detail: tx.counterparty || tx.description,
          entityType: 'bank_transaction',
          entityId: tx.id,
          payload: { expense_id: m.expenseId },
        })
      ) {
        handled++
      }
    }
  }
  return handled
}
