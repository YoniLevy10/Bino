import type { SupabaseClient } from '@supabase/supabase-js'
import { decideMatch } from '@/lib/bank-match/match-engine'
import { applyBankMatch } from '@/lib/bank-match/apply-match'
import type { MatchCandidateCharge } from '@/lib/bank-match/types'
import type { KnownPayer } from '@/lib/bank-match/known-payers'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { applyAllocation, planAllocation, type AllocCharge } from '@/lib/bank-match/allocation'

export type MatchPassOutcome = {
  transactionId: string
  amount: number
  description: string | null
  counterparty: string | null
  chargeId: string | null
  outcome: 'applied' | 'pending' | 'unmatched'
  reason: string
}

export async function loadKnownPayers(
  admin: SupabaseClient,
  clientId: string,
  projectId: string
): Promise<KnownPayer[]> {
  if (!isAutomationEnabled()) return []
  const { data, error } = await admin
    .from('building_known_payers')
    .select('resident_id, payer_key')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .limit(1000)
  if (error) return []
  return (data ?? []) as KnownPayer[]
}

export async function runMatchPassForProject(params: {
  admin: SupabaseClient
  clientId: string
  projectId: string
  applyAuto?: boolean
  actorUserId?: string | null
  since?: string
}): Promise<{
  scanned: number
  autoApplied: number
  suggested: number
  none: number
  errors: string[]
  outcomes: MatchPassOutcome[]
}> {
  const { admin, clientId, projectId, applyAuto = true, actorUserId, since } = params
  const errors: string[] = []

  let txQuery = admin
    .from('bank_transactions')
    .select(
      'id, amount, direction, description, reference, counterparty, match_status, booked_at'
    )
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .in('match_status', ['unmatched', 'suggested', 'unmatched_after_revoke'])
    .eq('direction', 'credit')
  if (since) txQuery = txQuery.gte('booked_at', since)
  const { data: txs } = await txQuery.order('booked_at', { ascending: false }).limit(200)

  const knownPayers = await loadKnownPayers(admin, clientId, projectId)
  const outcomes: MatchPassOutcome[] = []

  const { data: chargeRows } = await admin
    .from('collection_charges')
    .select(
      `
      id, amount, paid_amount, status, payment_reference, period_label, resident_id,
      bank_transaction_id, paid_at, unit_id, created_at, due_date,
      residents ( full_name, apartment_number )
    `
    )
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .in('status', ['sent', 'draft'])
    .limit(500)

  const charges: MatchCandidateCharge[] = (chargeRows || []).map((c) => {
    const res = c.residents as
      | { full_name?: string; apartment_number?: string | null }
      | { full_name?: string; apartment_number?: string | null }[]
      | null
    const r = Array.isArray(res) ? res[0] : res
    return {
      id: c.id as string,
      amount: Math.round((Number(c.amount) - Number(c.paid_amount ?? 0)) * 100) / 100,
      status: c.status as string,
      payment_reference: (c.payment_reference as string | null) || null,
      period_label: (c.period_label as string | null) || null,
      resident_id: (c.resident_id as string | null) || null,
      apartment_number: r?.apartment_number || null,
      resident_name: r?.full_name || null,
      bank_transaction_id: (c.bank_transaction_id as string | null) || null,
      paid_at: (c.paid_at as string | null) || null,
    }
  })

  const alloc: AllocCharge[] = (chargeRows || []).map((c, i) => ({
    id: c.id as string,
    resident_id: (c.resident_id as string | null) || null,
    unit_id: (c.unit_id as string | null) || null,
    remaining: c.bank_transaction_id || c.paid_at ? 0 : charges[i].amount,
    payment_reference: (c.payment_reference as string | null) || null,
    created_at: (c.created_at as string | null) || null,
    due_date: (c.due_date as string | null) || null,
  }))
  const settle = (id: string, amount: number) => {
    const a = alloc.find((x) => x.id === id)
    const c = charges.find((x) => x.id === id)
    if (!a || !c) return
    a.remaining = Math.round((a.remaining - amount) * 100) / 100
    c.amount = a.remaining
    if (a.remaining <= 0) {
      c.status = 'paid'
      c.paid_at = new Date().toISOString()
    }
  }

  let autoApplied = 0
  let suggested = 0
  let none = 0

  for (const tx of txs || []) {
    const decision = decideMatch({
      tx: {
        amount: Number(tx.amount),
        direction: (tx.direction as 'credit' | 'debit') || 'credit',
        description: tx.description as string | null,
        reference: tx.reference as string | null,
        counterparty: tx.counterparty as string | null,
      },
      charges,
      knownPayers,
    })

    if (isAutomationEnabled() && decision.kind !== 'auto') {
      const plan = planAllocation(
        {
          amount: Number(tx.amount),
          description: tx.description as string | null,
          reference: tx.reference as string | null,
          counterparty: tx.counterparty as string | null,
        },
        alloc,
        knownPayers
      )
      if (plan) {
        const base = {
          transactionId: tx.id as string,
          amount: Number(tx.amount),
          description: (tx.description as string | null) ?? null,
          counterparty: (tx.counterparty as string | null) ?? null,
          chargeId: plan.allocations[0].charge_id,
          reason: `split:${plan.reason}`,
        }
        if (applyAuto && plan.confident && tx.match_status !== 'unmatched_after_revoke') {
          const applied = await applyAllocation(admin, {
            clientId,
            projectId,
            transactionId: tx.id as string,
            allocations: plan.allocations,
            credit: plan.credit,
            confidence: plan.reason === 'payment_reference' ? 'A' : 'B',
            actorUserId,
          })
          if (applied.ok) {
            autoApplied++
            plan.allocations.forEach((a) => settle(a.charge_id, a.amount))
            outcomes.push({ ...base, outcome: 'applied' })
            continue
          }
          errors.push(applied.error)
        }
        suggested++
        outcomes.push({ ...base, outcome: 'pending' })
        await admin
          .from('bank_transactions')
          .update({
            match_status: tx.match_status === 'unmatched_after_revoke' ? 'unmatched_after_revoke' : 'suggested',
            suggested_charge_id: base.chargeId,
            match_confidence: 'C',
          })
          .eq('id', tx.id)
          .eq('client_id', clientId)
        continue
      }
    }

    const record = (outcome: MatchPassOutcome['outcome']) =>
      outcomes.push({
        transactionId: tx.id as string,
        amount: Number(tx.amount),
        description: (tx.description as string | null) ?? null,
        counterparty: (tx.counterparty as string | null) ?? null,
        chargeId: decision.kind === 'none' ? null : decision.chargeId,
        outcome,
        reason: decision.reason,
      })

    if (decision.kind === 'auto') {
      // A match the manager revoked must not be re-applied automatically.
      if (applyAuto && tx.match_status !== 'unmatched_after_revoke') {
        const applied = await applyBankMatch({
          admin,
          clientId,
          projectId,
          transactionId: tx.id as string,
          chargeId: decision.chargeId,
          confidence: decision.confidence,
          actorUserId,
          auto: true,
        })
        if (applied.ok) {
          autoApplied++
          record('applied')
          const ch = charges.find((c) => c.id === decision.chargeId)
          if (ch) {
            settle(ch.id, ch.amount)
            ch.bank_transaction_id = tx.id as string
            ch.paid_at = new Date().toISOString()
            ch.status = 'paid'
          }
        } else {
          errors.push(applied.error)
        }
      } else {
        suggested++
        record('pending')
        if (since) {
          await admin
            .from('bank_transactions')
            .update({ suggested_charge_id: decision.chargeId, match_confidence: decision.confidence })
            .eq('id', tx.id)
            .eq('client_id', clientId)
        }
      }
    } else if (decision.kind === 'suggested') {
      suggested++
      record('pending')
      await admin
        .from('bank_transactions')
        .update({
          match_status: tx.match_status === 'unmatched_after_revoke' ? 'unmatched_after_revoke' : 'suggested',
          suggested_charge_id: decision.chargeId,
          match_confidence: 'C',
        })
        .eq('id', tx.id)
        .eq('client_id', clientId)
    } else {
      none++
      record('unmatched')
    }
  }

  return {
    scanned: (txs || []).length,
    autoApplied,
    suggested,
    none,
    errors,
    outcomes,
  }
}
