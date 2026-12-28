import type { SupabaseClient } from '@supabase/supabase-js'
import { PAID_ADDON_KEYS, clientHasPaidAddon } from '@/lib/addons/paid-addons'
import { applyBankMatch } from '@/lib/bank-match/apply-match'
import { payerKey } from '@/lib/bank-match/known-payers'
import { getLogger } from '@/lib/shared/logging'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { reconcileCardPayments } from '@/lib/automation/card-payments'
import { syncClientMailboxes } from '@/lib/automation/mailbox'
import { applyExpenseReconcile, ignoreBankDebit, runBankMatching, runExpenseReconcile } from '@/lib/automation/bank'
import { sweepAccounting } from '@/lib/automation/accounting'
import { pushNewExceptions } from '@/lib/automation/alerts'
import { issueReceiptsForCharge } from '@/lib/automation/receipts'
import { isMessagingWindow } from '@/lib/automation/schedule'
export { isMessagingWindow }
import {
  createCollectionCycle,
  runCollectionCycles,
  runCollectionReminders,
  sendCollectionReminder,
  type CollectionPlan,
} from '@/lib/automation/collections'
import { INBOX_ITEM_SELECT, recordInboxExpense } from '@/lib/automation/expense-inbox'
import { enqueueFinanceSync, processFinanceOutbox, retryFinanceSync, type ExpensePayload, type FinanceOperation } from '@/lib/automation/finance-provider'
import type { AutomationAction, AutomationPolicy } from '@/lib/automation/policy'
import {
  EXCEPTION_SELECT,
  loadActivePolicies,
  loadPolicies,
  recordActivity,
  type AutomationException,
  type ExceptionKind,
} from '@/lib/automation/store'
import {
  applyTicketAssignment,
  applyVendorDispatch,
  createPrevention,
  decideQuote,
  expireOverdueDispatches,
  runPrevention,
  runTicketAssignment,
  runTicketFollowup,
  sendTicketFollowup,
  sendVerification,
  sendVisitOffer,
} from '@/lib/automation/tickets'

type Step = [AutomationAction, (a: SupabaseClient, c: string, p: AutomationPolicy) => Promise<number>, boolean]

const STEPS: Step[] = [
  ['ticket_assign', runTicketAssignment, false],
  ['ticket_followup', runTicketFollowup, false],
  ['collection_cycle', runCollectionCycles, true],
  ['bank_match', runBankMatching, true],
  ['collection_reminders', runCollectionReminders, true],
  ['expense_reconcile', runExpenseReconcile, false],
  ['accounting_sync', sweepAccounting, false],
  ['ticket_prevent', runPrevention, false],
]

const COLLECTIONS_KINDS = new Set<ExceptionKind>([
  'collection_cycle',
  'collection_reminder',
  'collection_debt',
  'bank_unmatched',
  'standing_order',
  'collection_setup',
])

/** Close queue items whose ticket, charge or bank transaction was handled elsewhere. */
export async function closeStaleExceptions(admin: SupabaseClient, clientId: string): Promise<number> {
  const { data } = await admin
    .from('automation_exceptions')
    .select('id, kind, entity_id')
    .eq('client_id', clientId)
    .eq('status', 'open')
    .in('entity_type', ['ticket', 'collection_charge', 'bank_transaction'])
    .limit(200)
  const rows = (data ?? []) as Array<{ id: string; kind: ExceptionKind; entity_id: string }>
  if (!rows.length) return 0
  const ids = (kinds: ExceptionKind[]) => rows.filter((r) => kinds.includes(r.kind)).map((r) => r.entity_id)
  const ticketIds = ids(['ticket_assign', 'ticket_stalled', 'ticket_vendor', 'ticket_schedule', 'ticket_reopened'])
  const chargeIds = ids(['collection_reminder', 'collection_debt', 'standing_order'])
  const txIds = ids(['bank_unmatched', 'expense_reconcile', 'expense_missing'])
  const none = Promise.resolve({ data: [] as Record<string, unknown>[], error: null })
  const [tickets, charges, txs] = await Promise.all([
    ticketIds.length
      ? admin.from('tickets').select('id, status, assigned_worker_id, deleted_at').eq('client_id', clientId).in('id', ticketIds)
      : none,
    chargeIds.length
      ? admin.from('collection_charges').select('id, status').eq('client_id', clientId).in('id', chargeIds)
      : none,
    txIds.length
      ? admin.from('bank_transactions').select('id, match_status').eq('client_id', clientId).in('id', txIds)
      : none,
  ])
  if (tickets.error || charges.error || txs.error) return 0
  const byId = (list: Record<string, unknown>[] | null) => new Map((list ?? []).map((r) => [r.id as string, r]))
  const t = byId(tickets.data)
  const c = byId(charges.data)
  const b = byId(txs.data)
  const stale = rows
    .filter((r) => {
      if (r.kind === 'ticket_reopened') {
        const row = t.get(r.entity_id)
        return !row || Boolean(row.deleted_at)
      }
      if (r.kind === 'ticket_assign' || r.kind === 'ticket_stalled' || r.kind === 'ticket_vendor' || r.kind === 'ticket_schedule') {
        const row = t.get(r.entity_id)
        if (!row || row.deleted_at || row.status === 'CLOSED') return true
        return (r.kind === 'ticket_assign' || r.kind === 'ticket_vendor') && (row.status !== 'NEW' || Boolean(row.assigned_worker_id))
      }
      if (r.kind === 'collection_reminder' || r.kind === 'collection_debt' || r.kind === 'standing_order') return c.get(r.entity_id)?.status !== 'sent'
      if (!txIds.includes(r.entity_id)) return false
      const status = b.get(r.entity_id)?.match_status
      return !['unmatched', 'suggested', 'unmatched_after_revoke'].includes(String(status))
    })
    .map((r) => r.id)
  if (!stale.length) return 0
  await admin
    .from('automation_exceptions')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('status', 'open')
    .in('id', stale)
  return stale.length
}

const MESSAGING_ACTIONS = new Set<AutomationAction>(['ticket_followup', 'collection_reminders'])

export async function runAutomationForClient(admin: SupabaseClient, clientId: string) {
  const { policies, settings } = await loadActivePolicies(admin, clientId)
  if (settings.paused) return { paused: 1 } as Record<string, number | string>
  const needsCollections = STEPS.some(([a, , c]) => c && policies[a].mode !== 'off')
  const hasCollections = needsCollections && (await clientHasPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections))
  const result: Record<string, number | string> = {}
  result.closed_stale = await closeStaleExceptions(admin, clientId)
  const attempt = async (name: string, fn: () => Promise<number>) => {
    try {
      result[name] = await fn()
    } catch (e) {
      result[name] = 'error'
      getLogger().warn('AUTOMATION', `${name} failed`, { clientId, err: e instanceof Error ? e.message : String(e) })
    }
  }
  if (isFinanceSyncEnabled()) await attempt('card_payments', () => reconcileCardPayments(admin, clientId))
  if (policies.ticket_assign.mode !== 'off' || policies.ticket_vendor.mode !== 'off') {
    await attempt('dispatch_expiry', () => expireOverdueDispatches(admin, clientId))
  }
  if (policies.ticket_assign.mode === 'off' && policies.ticket_vendor.mode !== 'off') {
    await attempt('ticket_vendor', () => runTicketAssignment(admin, clientId, policies.ticket_vendor))
  }
  if (policies.expense_intake.mode !== 'off' && isBuildingFinancePlatformEnabled()) {
    await attempt('expense_mail', () => syncClientMailboxes(admin, clientId))
  }
  const canMessage = settings.demo || isMessagingWindow()
  for (const [action, run, collections] of STEPS) {
    const policy = policies[action]
    if (policy.mode === 'off' || (collections && !hasCollections)) continue
    if (action === 'expense_reconcile' && !isBuildingFinancePlatformEnabled()) continue
    if (MESSAGING_ACTIONS.has(action) && !canMessage) continue
    try {
      result[action] = await run(admin, clientId, policy)
    } catch (e) {
      result[action] = 'error'
      getLogger().warn('AUTOMATION', `${action} failed`, {
        clientId,
        err: e instanceof Error ? e.message : String(e),
      })
    }
  }
  if (isFinanceSyncEnabled() && !settings.demo) {
    const operations: FinanceOperation[] = ['card_link', 'cancel', 'receipt', 'card_charge']
    if (policies.accounting_sync.mode !== 'off' && isBuildingFinancePlatformEnabled()) operations.push('expense')
    result.finance_outbox = (await processFinanceOutbox(admin, clientId, 20, operations)).sent
  }
  await attempt('alerts', () => pushNewExceptions(admin, clientId))
  return result
}

export async function rememberPayer(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId: string
    residentId: string
    payerName: string
    transactionId?: string | null
    actorUserId?: string | null
  }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const key = payerKey(input.payerName)
  if (!key) return { ok: false, error: 'שם המשלם קצר מדי' }
  const { data: resident } = await admin
    .from('residents')
    .select('id')
    .eq('id', input.residentId)
    .eq('client_id', input.clientId)
    .eq('project_id', input.projectId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!resident) return { ok: false, error: 'הדייר לא נמצא בבניין' }
  const { error } = await admin.from('building_known_payers').upsert(
    {
      client_id: input.clientId,
      project_id: input.projectId,
      resident_id: input.residentId,
      payer_name: input.payerName.trim().slice(0, 200),
      payer_key: key,
      source_transaction_id: input.transactionId ?? null,
      created_by: input.actorUserId ?? null,
    },
    { onConflict: 'client_id,project_id,payer_key,resident_id', ignoreDuplicates: true }
  )
  return error ? { ok: false, error: error.message } : { ok: true }
}

/** Remember the sender of an already matched transaction for that charge's resident. */
export async function rememberPayerFromMatch(
  admin: SupabaseClient,
  input: { clientId: string; projectId: string; transactionId: string; payerName: string; actorUserId: string }
) {
  const { data: tx } = await admin
    .from('bank_transactions')
    .select('matched_charge_id, match_status')
    .eq('id', input.transactionId)
    .eq('client_id', input.clientId)
    .eq('project_id', input.projectId)
    .maybeSingle()
  let chargeId = tx?.matched_charge_id as string | null | undefined
  if (tx?.match_status === 'matched_charge' && !chargeId) {
    const { data: alloc } = await admin
      .from('bank_payment_allocations')
      .select('charge_id')
      .eq('client_id', input.clientId)
      .eq('transaction_id', input.transactionId)
      .eq('kind', 'charge')
      .is('revoked_at', null)
      .limit(1)
    chargeId = alloc?.[0]?.charge_id as string | undefined
  }
  if (tx?.match_status !== 'matched_charge' || !chargeId) {
    return { ok: false as const, error: 'צריך קודם לשייך את התנועה לחיוב' }
  }
  const { data: charge } = await admin
    .from('collection_charges')
    .select('resident_id')
    .eq('id', chargeId)
    .eq('client_id', input.clientId)
    .maybeSingle()
  if (!charge?.resident_id) return { ok: false as const, error: 'לחיוב אין דייר משויך' }
  return rememberPayer(admin, { ...input, residentId: charge.resident_id as string })
}

export type ApprovalOverrides = {
  charge_id?: string
  worker_id?: string
  payer_name?: string
  remember_payer?: boolean
  amount?: number
  vendor_name?: string
  expense_date?: string
  category_key?: string
  project_id?: string
  professional_id?: string
  expense_ids?: string[]
  ignore_reason?: 'fee' | 'internal' | 'other'
}

async function execute(
  admin: SupabaseClient,
  ex: AutomationException,
  userId: string,
  o: ApprovalOverrides
): Promise<{ ok: boolean; error?: string }> {
  const clientId = ex.client_id
  const p = ex.payload ?? {}
  const id = ex.entity_id ?? ''
  if (COLLECTIONS_KINDS.has(ex.kind) && !(await clientHasPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections))) {
    return { ok: false, error: 'תוסף הגבייה אינו פעיל' }
  }
  if ((ex.kind === 'expense_review' || ex.kind === 'expense_reconcile') && !isBuildingFinancePlatformEnabled()) {
    return { ok: false, error: 'הנהלת חשבונות בניין כבויה' }
  }
  switch (ex.kind) {
    case 'ticket_assign': {
      const workerId = o.worker_id ?? (p.worker_id as string | undefined)
      if (!workerId) return { ok: false, error: 'צריך לבחור עובד' }
      return applyTicketAssignment(admin, clientId, id, workerId, (p.reason as string) ?? 'אישור מנהל', userId)
    }
    case 'ticket_stalled':
      return p.followup ? sendTicketFollowup(admin, clientId, id, userId) : { ok: true }
    case 'collection_cycle': {
      const { data: plan } = await admin
        .from('building_collection_plans')
        .select('client_id, project_id, default_amount, billing_day, due_days')
        .eq('client_id', clientId)
        .eq('project_id', ex.project_id)
        .eq('is_active', true)
        .maybeSingle()
      if (!plan) return { ok: false, error: 'אין תוכנית גבייה פעילה לבניין' }
      const period = String(p.period ?? '')
      if (!/^\d{4}-\d{2}$/.test(period)) return { ok: false, error: 'תקופת גבייה לא תקינה' }
      await createCollectionCycle(admin, plan as CollectionPlan, period, { actorUserId: userId })
      return { ok: true }
    }
    case 'collection_reminder':
      return sendCollectionReminder(admin, clientId, id, userId)
    case 'bank_unmatched': {
      const chargeId = o.charge_id ?? (p.charge_id as string | null)
      if (!chargeId || !ex.project_id) return { ok: false, error: 'צריך לבחור חיוב' }
      const res = await applyBankMatch({
        admin,
        clientId,
        projectId: ex.project_id,
        transactionId: id,
        chargeId,
        confidence: 'manual',
        actorUserId: userId,
      })
      if (!res.ok) return res
      await recordActivity(admin, {
        clientId,
        projectId: ex.project_id,
        action: 'bank_match',
        dedupeKey: `bank_match:${id}`,
        summary: 'העברה שויכה לחיוב',
        entityType: 'bank_transaction',
        entityId: id,
        actor: 'manager',
      })
      const payerName = o.payer_name ?? (p.payer_name as string | null)
      if (o.remember_payer && payerName) {
        await rememberPayerFromMatch(admin, {
          clientId,
          projectId: ex.project_id,
          transactionId: id,
          payerName,
          actorUserId: userId,
        })
      }
      return { ok: true }
    }
    case 'expense_review': {
      const { data: item } = await admin
        .from('expense_inbox_items')
        .select(INBOX_ITEM_SELECT)
        .eq('id', id)
        .eq('client_id', clientId)
        .eq('status', 'pending_review')
        .maybeSingle()
      if (!item) return { ok: false, error: 'ההוצאה כבר טופלה' }
      const merged = {
        ...(item as unknown as Parameters<typeof recordInboxExpense>[1]),
        project_id: o.project_id ?? (item.project_id as string | null),
        amount: o.amount ?? (item.amount as number | null),
        vendor_name: o.vendor_name ?? (item.vendor_name as string | null),
        expense_date: o.expense_date ?? (item.expense_date as string | null),
        category_key: o.category_key ?? (item.category_key as string | null),
      }
      return recordInboxExpense(admin, merged, { actorUserId: userId })
    }
    case 'expense_reconcile':
      if (!ex.project_id) return { ok: false, error: 'חסר בניין' }
      return applyExpenseReconcile(admin, clientId, ex.project_id, id, o.expense_ids ?? (p.expense_ids as string[] | undefined) ?? [String(p.expense_id)], userId)
    case 'expense_missing':
      if (!ex.project_id) return { ok: false, error: 'חסר בניין' }
      if (o.ignore_reason) return ignoreBankDebit(admin, { clientId, projectId: ex.project_id, transactionId: id, reason: o.ignore_reason, actorUserId: userId })
      if (o.expense_ids?.length) return applyExpenseReconcile(admin, clientId, ex.project_id, id, o.expense_ids, userId)
      return { ok: true }
    case 'accounting_sync': {
      if (p.retry) return retryFinanceSync(admin, clientId, id)
      if (p.receipt_charge_id) {
        const policies = await loadPolicies(admin, clientId)
        const policy = { ...policies.payment_receipts, mode: 'auto' as const }
        await issueReceiptsForCharge(admin, clientId, String(p.receipt_charge_id), policy, userId)
        return { ok: true }
      }
      if (!p.expense) return { ok: true }
      const { data: exp } = await admin.from('building_expenses').select('voided_at').eq('id', id).eq('client_id', clientId).maybeSingle()
      if (!exp || exp.voided_at) return { ok: false, error: 'ההוצאה בוטלה' }
      const queued = await enqueueFinanceSync(admin, {
        clientId,
        projectId: ex.project_id,
        operation: 'expense',
        entityId: id,
        payload: p.expense as ExpensePayload,
      })
      return queued ? { ok: true } : { ok: false, error: 'אין חיבור פעיל להנהלת חשבונות' }
    }
    case 'standing_order':
      return p.retry ? retryFinanceSync(admin, clientId, id) : { ok: true }
    case 'ticket_vendor': {
      const proId = o.professional_id ?? (p.professional_id as string | undefined)
      if (!proId) return { ok: false, error: 'צריך לבחור ספק' }
      return applyVendorDispatch(admin, clientId, id, proId, (p.reason as string) ?? 'אישור מנהל', userId)
    }
    case 'ticket_quote':
      return decideQuote(admin, clientId, id, true, userId)
    case 'ticket_schedule':
      return p.visit_id ? sendVisitOffer(admin, clientId, String(p.visit_id), userId) : { ok: true }
    case 'ticket_reopened':
      return p.verify ? sendVerification(admin, clientId, id, userId) : { ok: true }
    case 'ticket_prevent':
      if (!ex.project_id) return { ok: false, error: 'חסר בניין' }
      return createPrevention(admin, clientId, ex.project_id, String(p.topic), String(p.label), Number(p.count), userId)
    case 'collection_debt':
    case 'bank_stale':
    case 'collection_setup':
    case 'expense_link':
      return { ok: true }
  }
}

export async function decideException(
  admin: SupabaseClient,
  input: { clientId: string; exceptionId: string; userId: string; approve: boolean; overrides?: ApprovalOverrides }
): Promise<{ ok: boolean; error?: string }> {
  const { data } = await admin
    .from('automation_exceptions')
    .update({ status: 'processing' })
    .eq('id', input.exceptionId)
    .eq('client_id', input.clientId)
    .eq('status', 'open')
    .select(EXCEPTION_SELECT)
  const ex = data?.[0] as AutomationException | undefined
  if (!ex) return { ok: false, error: 'הפריט כבר טופל' }

  let res: { ok: boolean; error?: string } = { ok: true }
  try {
    if (input.approve) res = await execute(admin, ex, input.userId, input.overrides ?? {})
    else if (ex.kind === 'expense_review' && ex.entity_id) {
      await admin
        .from('expense_inbox_items')
        .update({ status: 'rejected', reviewed_by: input.userId })
        .eq('id', ex.entity_id)
        .eq('client_id', input.clientId)
        .eq('status', 'pending_review')
    } else if (ex.kind === 'ticket_quote' && ex.entity_id) {
      res = await decideQuote(admin, input.clientId, ex.entity_id, false, input.userId)
    }
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : 'הפעולה נכשלה' }
  }

  await admin
    .from('automation_exceptions')
    .update(
      res.ok
        ? { status: input.approve ? 'approved' : 'dismissed', resolved_by: input.userId, resolved_at: new Date().toISOString() }
        : { status: 'open' }
    )
    .eq('id', ex.id)
    .eq('client_id', input.clientId)
  return res
}
