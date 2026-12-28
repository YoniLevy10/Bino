import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { postLedgerEntry, postLedgerPaymentForCharge } from '@/lib/unit-ledger'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { applyAllocation, chargesOfPayer, loadAllocCharges, spreadPayment } from '@/lib/bank-match/allocation'

export type ApplyMatchResult =
  | { ok: true; chargeId: string; transactionId: string }
  | { ok: false; error: string }

/**
 * Link bank tx → charge, mark paid + funds received, post ledger.
 * Guards: charge not already bank-linked / paid via other path with bank_transaction_id.
 */
export async function applyBankMatch(params: {
  admin: SupabaseClient
  clientId: string
  projectId: string
  transactionId: string
  chargeId: string
  confidence: string
  actorUserId?: string | null
  auto?: boolean
}): Promise<ApplyMatchResult> {
  const {
    admin,
    clientId,
    projectId,
    transactionId,
    chargeId,
    confidence,
    actorUserId,
    auto,
  } = params

  const { data: tx, error: txErr } = await admin
    .from('bank_transactions')
    .select('id, client_id, project_id, amount, match_status, matched_charge_id, direction')
    .eq('id', transactionId)
    .eq('client_id', clientId)
    .maybeSingle()

  if (txErr || !tx) return { ok: false, error: 'תנועה לא נמצאה' }
  if (tx.project_id && tx.project_id !== projectId) {
    return { ok: false, error: 'תנועה לא שייכת לבניין' }
  }
  if (tx.match_status === 'matched_charge' && tx.matched_charge_id) {
    if (tx.matched_charge_id === chargeId) {
      return { ok: true, chargeId, transactionId }
    }
    return { ok: false, error: 'התנועה כבר משויכת לחיוב אחר' }
  }
  if (tx.direction === 'debit' || Number(tx.amount) <= 0) {
    return { ok: false, error: 'לא ניתן לשייך תנועת חובה לגבייה' }
  }

  const { data: charge, error: chErr } = await admin
    .from('collection_charges')
    .select(
      'id, client_id, project_id, status, amount, bank_transaction_id, paid_at, unit_id, resident_id, period_label, title'
    )
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .maybeSingle()

  if (chErr || !charge) return { ok: false, error: 'חיוב לא נמצא' }
  if (charge.project_id && charge.project_id !== projectId) {
    return { ok: false, error: 'חיוב לא שייך לבניין' }
  }
  if (charge.status === 'cancelled') {
    return { ok: false, error: 'לא ניתן לשייך תשלום לחיוב מבוטל' }
  }
  if (charge.bank_transaction_id && charge.bank_transaction_id !== transactionId) {
    return { ok: false, error: 'החיוב כבר מקושר לתנועת בנק אחרת' }
  }
  if (charge.status === 'paid' && charge.bank_transaction_id) {
    return { ok: true, chargeId, transactionId }
  }
  if (charge.status === 'paid' && !charge.bank_transaction_id) {
    // Paid via Grow/other — do not double-count funds as another full payment
    return {
      ok: false,
      error: 'החיוב כבר מסומן שולם במסלול אחר (למשל Grow). בטלו או התאימו ידנית בזהירות.',
    }
  }
  if (isAutomationEnabled() && charge.project_id && (charge.unit_id || charge.resident_id)) {
    const open = await loadAllocCharges(admin, clientId, projectId)
    const anchor = open.find((c) => c.id === chargeId)
    if (!anchor || anchor.remaining <= 0) return { ok: false, error: 'החיוב כבר סגור' }
    const amount = Number(tx.amount)
    // Pay the chosen charge first, then the payer's other open charges oldest first.
    const head = Math.min(amount, anchor.remaining)
    const rest = Math.round((amount - head) * 100) / 100
    const tail = spreadPayment(rest, chargesOfPayer(anchor, open).filter((c) => c.id !== anchor.id))
    const res = await applyAllocation(admin, {
      clientId,
      projectId,
      transactionId,
      allocations: [{ charge_id: chargeId, amount: head }, ...tail.allocations],
      credit: tail.credit,
      confidence,
      actorUserId,
    })
    if (!res.ok) return res
    await logAudit({
      clientId,
      userId: actorUserId || null,
      action: auto ? 'bank_match.auto' : 'bank_match.apply',
      entityType: 'collection_charge',
      entityId: chargeId,
      newValues: { transaction_id: transactionId, confidence, amount, credit: tail.credit },
    })
    return { ok: true, chargeId, transactionId }
  }
  if (Math.abs(Number(charge.amount) - Number(tx.amount)) >= 0.009) {
    return { ok: false, error: 'סכום התנועה אינו תואם לחיוב' }
  }

  const now = new Date().toISOString()

  const { error: txUpErr } = await admin
    .from('bank_transactions')
    .update({
      match_status: 'matched_charge',
      matched_charge_id: chargeId,
      suggested_charge_id: null,
      match_confidence: confidence,
      matched_at: now,
      matched_by: actorUserId || null,
    })
    .eq('id', transactionId)
    .eq('client_id', clientId)

  if (txUpErr) return { ok: false, error: txUpErr.message }

  const { error: chUpErr } = await admin
    .from('collection_charges')
    .update({
      status: 'paid',
      paid_at: now,
      payment_confirmed_at: now,
      payment_confirm_source: 'bank_match',
      funds_received_at: now,
      bank_transaction_id: transactionId,
      updated_at: now,
    })
    .eq('id', chargeId)
    .eq('client_id', clientId)

  if (chUpErr) {
    await admin
      .from('bank_transactions')
      .update({
        match_status: 'unmatched',
        matched_charge_id: null,
        match_confidence: null,
        matched_at: null,
        matched_by: null,
      })
      .eq('id', transactionId)
    return { ok: false, error: chUpErr.message }
  }

  const ledger = await postLedgerPaymentForCharge(admin, {
    charge: {
      id: charge.id as string,
      client_id: charge.client_id as string,
      project_id: (charge.project_id as string) || projectId,
      resident_id: (charge.resident_id as string | null) || null,
      unit_id: (charge.unit_id as string | null) || null,
      title: (charge.title as string) || 'גבייה',
      amount: Number(charge.amount),
      period_label: (charge.period_label as string | null) || null,
      status: 'paid',
      paid_at: now,
    },
    amount: Number(charge.amount),
    idempotencyKey: `bank_match:${transactionId}`,
    paymentMethod: 'transfer',
    description: 'תשלום — התאמת בנק',
    createdBy: actorUserId || null,
    clampToRemaining: true,
  })
  if (!ledger.ok) {
    return { ok: false, error: ledger.error }
  }

  await logAudit({
    clientId,
    userId: actorUserId || null,
    action: auto ? 'bank_match.auto' : 'bank_match.apply',
    entityType: 'collection_charge',
    entityId: chargeId,
    newValues: {
      transaction_id: transactionId,
      confidence,
      amount: charge.amount,
    },
  })

  return { ok: true, chargeId, transactionId }
}

export async function unmatchBankMatch(params: {
  admin: SupabaseClient
  clientId: string
  projectId: string
  transactionId: string
  actorUserId?: string | null
}): Promise<ApplyMatchResult> {
  const { admin, clientId, projectId, transactionId, actorUserId } = params

  const { data: tx } = await admin
    .from('bank_transactions')
    .select('id, matched_charge_id, match_status, amount')
    .eq('id', transactionId)
    .eq('client_id', clientId)
    .maybeSingle()

  if (tx && isAutomationEnabled() && (tx.match_status === 'matched_charge' || tx.match_status === 'matched_expense')) {
    const { data: alloc } = await admin
      .from('bank_payment_allocations')
      .select('id, project_id')
      .eq('client_id', clientId)
      .eq('transaction_id', transactionId)
      .is('revoked_at', null)
      .limit(1)
    if (alloc?.length) {
      if (alloc[0].project_id !== projectId) return { ok: false, error: 'התנועה לא שייכת לבניין' }
      const { data, error } = await admin.rpc('revoke_bank_allocation', {
        p_client_id: clientId,
        p_transaction_id: transactionId,
        p_actor: actorUserId || null,
      })
      if (error) return { ok: false, error: error.message }
      const revoked = data as { ok: boolean; charge_id: string | null }
      if (!revoked.ok) return { ok: false, error: 'אין התאמה פעילה לביטול' }
      const { cancelReceiptsForTransaction } = await import('@/lib/automation/receipts')
      await cancelReceiptsForTransaction(admin, clientId, transactionId)
      await logAudit({
        clientId,
        userId: actorUserId || null,
        action: 'bank_match.unmatch',
        entityType: 'collection_charge',
        entityId: revoked.charge_id ?? transactionId,
        oldValues: { transaction_id: transactionId },
      })
      return { ok: true, chargeId: revoked.charge_id ?? '', transactionId }
    }
  }

  if (!tx?.matched_charge_id || tx.match_status !== 'matched_charge') {
    return { ok: false, error: 'אין התאמה פעילה לביטול' }
  }

  const chargeId = tx.matched_charge_id as string
  const { data: charge } = await admin
    .from('collection_charges')
    .select('id, project_id, amount, status, bank_transaction_id, unit_id, resident_id')
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .maybeSingle()

  if (!charge) return { ok: false, error: 'חיוב לא נמצא' }
  if (charge.project_id && charge.project_id !== projectId) {
    return { ok: false, error: 'חיוב לא שייך לבניין' }
  }

  const now = new Date().toISOString()

  await admin
    .from('bank_transactions')
    .update({
      match_status: 'unmatched_after_revoke',
      matched_charge_id: null,
      suggested_charge_id: null,
      match_confidence: null,
      matched_at: null,
      matched_by: null,
    })
    .eq('id', transactionId)

  await admin
    .from('collection_charges')
    .update({
      status: 'sent',
      paid_at: null,
      payment_confirmed_at: null,
      payment_confirm_source: null,
      funds_received_at: null,
      bank_transaction_id: null,
      updated_at: now,
    })
    .eq('id', chargeId)

  // Restore debt after removing the bank payment line (charge entry increases debt).
  if (charge.unit_id || charge.resident_id) {
    await postLedgerEntry(admin, {
      clientId,
      projectId,
      unitId: (charge.unit_id as string | null) || null,
      residentId: (charge.resident_id as string | null) || null,
      entryType: 'charge',
      amount: Number(charge.amount),
      chargeId,
      paymentMethod: 'transfer',
      description: 'ביטול התאמת בנק — החזרת חוב',
      idempotencyKey: `bank_unmatch:${transactionId}`,
      createdBy: actorUserId || null,
    })
  }

  await logAudit({
    clientId,
    userId: actorUserId || null,
    action: 'bank_match.unmatch',
    entityType: 'collection_charge',
    entityId: chargeId,
    oldValues: { transaction_id: transactionId },
  })

  return { ok: true, chargeId, transactionId }
}
