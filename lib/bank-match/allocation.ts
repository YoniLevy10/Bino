import type { SupabaseClient } from '@supabase/supabase-js'
import { findKnownPayerResidents, type KnownPayer } from '@/lib/bank-match/known-payers'
import { extractPaymentReference } from '@/lib/bank-match/payment-reference'

export type AllocCharge = {
  id: string
  resident_id: string | null
  unit_id?: string | null
  remaining: number
  payment_reference: string | null
  created_at?: string | null
  due_date?: string | null
}

export type AllocationPlan = {
  allocations: Array<{ charge_id: string; amount: number }>
  credit: number
  confident: boolean
  reason: string
}

const round = (n: number) => Math.round(n * 100) / 100

/** Spread an amount over charges from oldest to newest. */
export function spreadPayment(amount: number, charges: AllocCharge[]): Omit<AllocationPlan, 'confident' | 'reason'> {
  const sorted = [...charges].sort((a, b) =>
    (a.due_date || a.created_at || '').localeCompare(b.due_date || b.created_at || '')
  )
  let left = round(amount)
  const allocations: AllocationPlan['allocations'] = []
  for (const c of sorted) {
    if (left <= 0) break
    const take = round(Math.min(left, c.remaining))
    if (take <= 0) continue
    allocations.push({ charge_id: c.id, amount: take })
    left = round(left - take)
  }
  return { allocations, credit: left > 0 ? left : 0 }
}

export function chargesOfPayer(anchor: AllocCharge, charges: AllocCharge[]): AllocCharge[] {
  return charges.filter(
    (c) =>
      c.remaining > 0 &&
      (c.id === anchor.id ||
        (anchor.unit_id ? c.unit_id === anchor.unit_id : false) ||
        (anchor.resident_id ? c.resident_id === anchor.resident_id : false))
  )
}

/**
 * Plan a split for a transfer whose payer is identified by reference or memory.
 * Large overpayments go to the manager for review.
 */
export function planAllocation(
  tx: { amount: number; description?: string | null; reference?: string | null; counterparty?: string | null },
  charges: AllocCharge[],
  knownPayers: KnownPayer[]
): AllocationPlan | null {
  const open = charges.filter((c) => c.remaining > 0)
  const hay = `${tx.description || ''} ${tx.reference || ''} ${tx.counterparty || ''}`
  const ref = extractPaymentReference(hay) || extractPaymentReference(tx.reference ?? null)
  let anchor = ref ? open.find((c) => (c.payment_reference || '').toUpperCase() === ref) : undefined
  let reason = 'payment_reference'
  if (!anchor) {
    const known = findKnownPayerResidents(tx, knownPayers)
    if (known.length !== 1) return null
    anchor = open.find((c) => c.resident_id === known[0])
    reason = 'known_payer'
  }
  if (!anchor) return null
  const own = chargesOfPayer(anchor, open)
  const spread = spreadPayment(tx.amount, own)
  if (!spread.allocations.length) return null
  const largest = Math.max(...own.map((c) => c.remaining))
  return { ...spread, confident: spread.credit <= largest, reason }
}

const ERRORS: Record<string, string> = {
  transaction_not_found: 'תנועה לא נמצאה',
  wrong_project: 'התנועה או החיוב אינם שייכים לבניין',
  not_credit: 'לא ניתן לשייך תנועת חובה לגבייה',
  already_matched: 'התנועה כבר טופלה',
  charge_not_found: 'חיוב לא נמצא',
  charge_closed: 'החיוב כבר סגור',
  no_anchor: 'לחיוב אין דייר או דירה משויכים',
  over_allocation: 'הסכום גדול מהיתרה בחיוב',
  allocation_mismatch: 'סכום השיוך אינו תואם לתנועה',
}

export function allocationError(message: string): string {
  const key = Object.keys(ERRORS).find((k) => message.includes(k))
  return key ? ERRORS[key] : message
}

export async function applyAllocation(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId: string
    transactionId: string
    allocations: AllocationPlan['allocations']
    credit?: number
    confidence: string
    actorUserId?: string | null
  }
): Promise<{ ok: true; chargeId: string } | { ok: false; error: string }> {
  const { data, error } = await admin.rpc('apply_bank_allocation', {
    p_client_id: input.clientId,
    p_project_id: input.projectId,
    p_transaction_id: input.transactionId,
    p_allocations: input.allocations,
    p_credit: input.credit ?? 0,
    p_confidence: input.confidence,
    p_actor: input.actorUserId ?? null,
  })
  if (error) return { ok: false, error: allocationError(error.message) }
  return { ok: true, chargeId: (data as { charge_id: string }).charge_id }
}

export async function loadAllocCharges(admin: SupabaseClient, clientId: string, projectId: string): Promise<AllocCharge[]> {
  const { data, error } = await admin
    .from('collection_charges')
    .select('id, resident_id, unit_id, amount, paid_amount, payment_reference, created_at, due_date')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .in('status', ['sent', 'draft', 'failed'])
    .is('bank_transaction_id', null)
    .limit(1000)
  if (error) throw new Error(error.message)
  return (data ?? []).map((c) => ({
    id: c.id as string,
    resident_id: (c.resident_id as string | null) ?? null,
    unit_id: (c.unit_id as string | null) ?? null,
    remaining: round(Number(c.amount) - Number(c.paid_amount ?? 0)),
    payment_reference: (c.payment_reference as string | null) ?? null,
    created_at: (c.created_at as string | null) ?? null,
    due_date: (c.due_date as string | null) ?? null,
  }))
}
