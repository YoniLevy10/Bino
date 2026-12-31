import type { SupabaseClient } from '@supabase/supabase-js'
import { runMatchPassForProject } from '@/lib/bank-match/run-match-pass'
import { payerTokens, suggestPayerName } from '@/lib/bank-match/known-payers'
import { addDays, israelToday } from '@/lib/automation/collections'
import { tenantTimezone } from '@/lib/i18n/recipient-locale'
import { decideAutomation, policyConfig, type AutomationPolicy } from '@/lib/automation/policy'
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
  const since = addDays(israelToday(new Date(), await tenantTimezone(admin, clientId)), -45)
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

/** Several expenses of one vendor paid with a single transfer. */
export function matchExpenseGroup(tx: DebitTx, expenses: OpenExpense[]): string[] | null {
  const target = Math.round(Math.abs(tx.amount) * 100)
  const booked = tx.booked_at ? Date.parse(tx.booked_at) : NaN
  const text = new Set([...payerTokens(tx.counterparty), ...payerTokens(tx.description)])
  const pool = expenses
    .filter((e) => {
      if (!payerTokens(e.vendor_name).some((t) => t.length >= 3 && text.has(t))) return false
      if (!Number.isFinite(booked)) return true
      const days = (booked - Date.parse(e.expense_date)) / 86_400_000
      return days >= -7 && days <= 90
    })
    .filter((e) => Math.round(e.amount * 100) < target)
    .slice(0, 12)
  if (pool.length < 2) return null
  const cents = pool.map((e) => Math.round(e.amount * 100))
  const found: string[][] = []
  const walk = (i: number, sum: number, picked: number[]) => {
    if (found.length > 1) return
    if (sum === target && picked.length > 1) {
      found.push(picked.map((p) => pool[p].id))
      return
    }
    if (sum > target || i >= pool.length) return
    walk(i + 1, sum + cents[i], [...picked, i])
    walk(i + 1, sum, picked)
  }
  walk(0, 0, [])
  return found.length === 1 ? found[0] : null
}

export function ignoreRuleKey(tx: Pick<DebitTx, 'counterparty' | 'description'>): string | null {
  const key = payerTokens(tx.counterparty || tx.description)
    .filter((t) => !/^\d+$/.test(t))
    .slice(0, 4)
    .join(' ')
  return key.length >= 3 ? key : null
}

export async function applyExpenseReconcile(
  admin: SupabaseClient,
  clientId: string,
  projectId: string,
  transactionId: string,
  expenseIds: string | string[],
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const ids = Array.isArray(expenseIds) ? expenseIds : [expenseIds]
  const { error } = await admin.rpc('apply_expense_allocation', {
    p_client_id: clientId,
    p_project_id: projectId,
    p_transaction_id: transactionId,
    p_expense_ids: ids,
    p_actor: actorUserId ?? null,
  })
  if (error) {
    return { ok: false, error: error.message.includes('already_matched') ? 'התנועה כבר טופלה' : 'ההוצאות לא תואמות לסכום התנועה' }
  }
  await recordActivity(admin, {
    clientId,
    projectId,
    action: 'expense_reconcile',
    dedupeKey: `expense_reconcile:${transactionId}`,
    summary: ids.length > 1 ? `${ids.length} הוצאות סומנו כשולמו בהעברה אחת` : 'הוצאה סומנה כשולמה לפי הבנק',
    entityType: 'bank_transaction',
    entityId: transactionId,
    actor: actorUserId ? 'manager' : 'system',
  })
  return { ok: true }
}

/** Mark a recurring debit as a fee or internal transfer and remember it. */
export async function ignoreBankDebit(
  admin: SupabaseClient,
  input: { clientId: string; projectId: string; transactionId: string; reason: 'fee' | 'internal' | 'other'; actorUserId: string | null }
) {
  const { data } = await admin
    .from('bank_transactions')
    .update({ match_status: 'ignored', matched_at: new Date().toISOString(), matched_by: input.actorUserId })
    .eq('id', input.transactionId)
    .eq('client_id', input.clientId)
    .eq('project_id', input.projectId)
    .eq('direction', 'debit')
    .in('match_status', ['unmatched', 'suggested', 'unmatched_after_revoke'])
    .select('counterparty, description')
  const tx = data?.[0] as Pick<DebitTx, 'counterparty' | 'description'> | undefined
  if (!tx) return { ok: false, error: 'התנועה כבר טופלה' }
  const key = ignoreRuleKey(tx)
  if (key) {
    await admin.from('bank_ignore_rules').upsert(
      {
        client_id: input.clientId,
        project_id: input.projectId,
        rule_key: key,
        label: (tx.counterparty || tx.description || key).slice(0, 120),
        reason: input.reason,
        created_by: input.actorUserId,
      },
      { onConflict: 'client_id,project_id,rule_key' }
    )
  }
  return { ok: true }
}

export async function runExpenseReconcile(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const today = israelToday(new Date(), await tenantTimezone(admin, clientId))
  const missingBefore = addDays(today, -policyConfig(policy).missing_days)
  let handled = 0
  for (const projectId of await buildingsWithBank(admin, clientId)) {
    const [txRes, expRes, rulesRes] = await Promise.all([
      admin
        .from('bank_transactions')
        .select('id, amount, booked_at, description, counterparty')
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .eq('direction', 'debit')
        .eq('match_status', 'unmatched')
        .gte('booked_at', addDays(today, -45))
        .order('booked_at')
        .limit(200),
      admin
        .from('building_expenses')
        .select('id, amount, expense_date, vendor_name')
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .eq('payment_status', 'unpaid')
        .is('voided_at', null)
        .gte('expense_date', addDays(today, -140))
        .limit(300),
      admin.from('bank_ignore_rules').select('rule_key').eq('client_id', clientId).eq('project_id', projectId).limit(200),
    ])
    const ignored = new Set((rulesRes.data ?? []).map((r) => r.rule_key as string))
    let expenses = (expRes.data ?? []).map((e) => ({ ...e, amount: Number(e.amount) })) as OpenExpense[]
    let missing = 0
    for (const row of txRes.data ?? []) {
      const tx = { ...row, amount: Number(row.amount) } as DebitTx
      const ruleKey = ignoreRuleKey(tx)
      if (ruleKey && ignored.has(ruleKey)) {
        await admin.from('bank_transactions').update({ match_status: 'ignored', matched_at: new Date().toISOString() }).eq('id', tx.id).eq('client_id', clientId).eq('match_status', 'unmatched')
        await resolveExceptionsFor(admin, clientId, 'bank_transaction', tx.id)
        continue
      }
      const single = matchExpenseDebit(tx, expenses)
      const group = single ? null : matchExpenseGroup(tx, expenses)
      const ids = single ? [single.expenseId] : group
      if (!ids) {
        if (tx.booked_at && tx.booked_at <= missingBefore && missing < 10) {
          const opened = await openException(admin, {
            clientId,
            projectId,
            kind: 'expense_missing',
            dedupeKey: `expense_missing:${tx.id}`,
            title: `חסרה חשבונית לחיוב של ${Math.abs(tx.amount)} ₪`,
            detail: [tx.counterparty || tx.description, tx.booked_at].filter(Boolean).join(' · '),
            entityType: 'bank_transaction',
            entityId: tx.id,
            payload: { amount: Math.abs(tx.amount), booked_at: tx.booked_at, vendor_name: tx.counterparty },
          })
          if (opened) {
            missing++
            handled++
          }
        }
        continue
      }
      const decision = decideAutomation(policy, { confident: single ? single.confident : true })
      if (decision === 'execute') {
        const res = await applyExpenseReconcile(admin, clientId, projectId, tx.id, ids)
        if (res.ok) {
          handled++
          expenses = expenses.filter((e) => !ids.includes(e.id))
          await resolveExceptionsFor(admin, clientId, 'bank_transaction', tx.id)
        }
      } else if (
        await openException(admin, {
          clientId,
          projectId,
          kind: 'expense_reconcile',
          dedupeKey: `expense_reconcile:${tx.id}`,
          title: `האם החיוב של ${Math.abs(tx.amount)} ₪ שילם ${ids.length > 1 ? `${ids.length} הוצאות` : 'הוצאה'}?`,
          detail: tx.counterparty || tx.description,
          entityType: 'bank_transaction',
          entityId: tx.id,
          payload: { expense_id: ids[0], expense_ids: ids },
        })
      ) {
        handled++
      }
    }
  }
  return handled
}
