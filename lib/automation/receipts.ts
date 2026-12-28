import type { SupabaseClient } from '@supabase/supabase-js'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { money } from '@/lib/automation/charge-notify'
import {
  cancelFinanceDocument,
  enqueueFinanceSync,
  findFinanceConnection,
  loadFinanceConnection,
  processFinanceOutbox,
  providerFor,
} from '@/lib/automation/finance-provider'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { sendAutomationMessage } from '@/lib/automation/messaging'
import { decideAutomation, type AutomationPolicy } from '@/lib/automation/policy'
import { openException, recordActivity } from '@/lib/automation/store'

type Source = { key: string; amount: number; method: 'transfer' | 'card' | 'manual'; paidAt: string; document?: { id: string; url: string | null } | null }

type Resident = { full_name: string | null; phone: string | null; normalized_phone: string | null; email: string | null }

/** Issue one receipt per payment received on a charge and send it to the resident. */
export async function issueReceiptsForCharge(admin: SupabaseClient, clientId: string, chargeId: string, policy: AutomationPolicy, actorUserId?: string | null) {
  if (policy.mode === 'off') return 0
  const { data: charge } = await admin
    .from('collection_charges')
    .select('id, project_id, resident_id, title, amount, paid_amount, status, paid_at, public_token, payment_reference, payment_confirm_source, receipt_email, residents ( full_name, phone, normalized_phone, email )')
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (!charge || charge.status === 'cancelled') return 0
  const r = (Array.isArray(charge.residents) ? charge.residents[0] : charge.residents) as Resident | null

  const { data: allocs } = await admin
    .from('bank_payment_allocations')
    .select('id, transaction_id, amount, created_at')
    .eq('client_id', clientId)
    .eq('charge_id', chargeId)
    .is('revoked_at', null)
  const sources: Source[] = (allocs ?? []).map((a) => ({
    key: `alloc:${a.transaction_id}:${a.id}`,
    amount: Number(a.amount),
    method: 'transfer',
    paidAt: a.created_at as string,
  }))
  const allocated = sources.reduce((s, x) => s + x.amount, 0)
  const rest = Math.round((Number(charge.amount) - allocated) * 100) / 100
  if (charge.status === 'paid' && rest > 0) {
    const src = charge.payment_confirm_source as string | null
    const source: Source = {
      key: `charge:${chargeId}:${charge.paid_at ?? ''}`,
      amount: rest,
      method: src === 'bank_match' ? 'transfer' : src === 'sumit' || src === 'grow' ? 'card' : 'manual',
      paidAt: (charge.paid_at as string | null) ?? new Date().toISOString(),
    }
    if (src === 'sumit') {
      const { data: rows } = await admin
        .from('finance_sync_outbox')
        .select('connection_id, operation, external_id, result')
        .eq('client_id', clientId)
        .eq('entity_id', chargeId)
        .in('operation', ['card_link', 'card_charge'])
        .eq('status', 'done')
      for (const row of rows ?? []) {
        const result = (row.result ?? {}) as { payment_id?: string; document_id?: string | null; url?: string | null }
        if (row.operation === 'card_charge' && result.document_id) {
          source.document = { id: result.document_id, url: result.url ?? null }
        } else if (row.operation === 'card_link' && result.payment_id) {
          const conn = await loadFinanceConnection(admin, clientId, row.connection_id as string)
          const provider = conn ? providerFor(conn) : null
          source.document = (await provider?.paymentDocument(result.payment_id)) ?? null
        }
      }
    }
    // Grow issues its own receipt.
    if (src !== 'grow') sources.push(source)
  }

  const conn = isFinanceSyncEnabled() ? await findFinanceConnection(admin, clientId, charge.project_id as string | null) : null
  let issued = 0
  for (const s of sources) {
    const viaSumit = Boolean(conn && charge.resident_id && s.method !== 'card')
    await admin.from('payment_receipts').upsert(
      {
        client_id: clientId,
        project_id: charge.project_id,
        charge_id: chargeId,
        source_key: s.key,
        amount: s.amount,
        method: s.method,
        provider: s.document || viaSumit ? 'sumit' : 'bino',
        status: viaSumit ? 'pending' : 'issued',
        document_id: s.document?.id ?? null,
        document_url: s.document?.url ?? null,
        paid_at: s.paidAt,
      },
      { onConflict: 'client_id,source_key', ignoreDuplicates: true }
    )
    const { data: receipt } = await admin
      .from('payment_receipts')
      .select('id, status, sent_at, provider')
      .eq('client_id', clientId)
      .eq('source_key', s.key)
      .single()
    if (!receipt || receipt.status === 'cancelled' || receipt.sent_at) continue
    if (receipt.status === 'pending' && conn) {
      await enqueueFinanceSync(admin, {
        clientId,
        projectId: charge.project_id as string | null,
        operation: 'receipt',
        entityId: receipt.id as string,
        connectionId: conn.id,
        payload: {
          resident_id: charge.resident_id as string,
          resident_name: r?.full_name || 'דייר',
          phone: r?.phone || undefined,
          email: (charge.receipt_email as string | null) || r?.email || undefined,
          amount: s.amount,
          date: s.paidAt.slice(0, 10),
          description: (charge.title as string) || 'דמי ועד',
          method: s.method,
          bank_reference: charge.payment_reference as string | null,
        },
      })
      await processFinanceOutbox(admin, clientId, 5, ['receipt'])
    }
    const phone = (r?.normalized_phone || r?.phone || '').trim()
    if (!phone) continue
    if (!actorUserId && decideAutomation(policy, { confident: true }) !== 'execute') {
      await openException(admin, {
        clientId,
        projectId: charge.project_id as string | null,
        kind: 'accounting_sync',
        dedupeKey: `receipt_send:${chargeId}:${receipt.id}`,
        title: `לשלוח קבלה על ${money(s.amount)} ₪ ל${r?.full_name || 'דייר'}?`,
        detail: charge.title as string,
        entityType: 'payment_receipt',
        entityId: receipt.id as string,
        payload: { receipt_charge_id: chargeId },
      })
      continue
    }
    const res = await sendAutomationMessage(admin, {
      clientId,
      dedupeKey: `receipt:${receipt.id}`,
      phone,
      audience: 'resident',
      template: 'payment_receipt',
      params: [r?.full_name || 'דייר/ת', money(s.amount), (charge.title as string) || 'דמי ועד', getPublicPayUrl(charge.public_token as string)],
      entityType: 'collection_charge',
      entityId: chargeId,
      manual: Boolean(actorUserId),
    })
    if (!res.ok) {
      if (res.status === 'failed') throw new Error(res.error)
      continue
    }
    await admin.from('payment_receipts').update({ sent_at: new Date().toISOString() }).eq('id', receipt.id)
    await recordActivity(admin, {
      clientId,
      projectId: charge.project_id as string | null,
      action: 'payment_receipts',
      dedupeKey: `receipt:${receipt.id}`,
      summary: `נשלחה קבלה על ${money(s.amount)} ₪ ל${r?.full_name || 'דייר'}`,
      entityType: 'collection_charge',
      entityId: chargeId,
    })
    issued++
  }
  return issued
}

export async function cancelReceiptsForTransaction(admin: SupabaseClient, clientId: string, transactionId: string) {
  const { data } = await admin
    .from('payment_receipts')
    .update({ status: 'cancelled' })
    .eq('client_id', clientId)
    .like('source_key', `alloc:${transactionId}:%`)
    .neq('status', 'cancelled')
    .select('id, provider')
  for (const r of data ?? []) {
    if (r.provider === 'sumit') await cancelFinanceDocument(admin, clientId, 'receipt', r.id as string, 'ביטול שיוך תשלום ב־BINO')
  }
}

export async function receiptsForCharge(admin: SupabaseClient, clientId: string, chargeId: string) {
  const { data } = await admin
    .from('payment_receipts')
    .select('id, amount, method, provider, status, document_url, paid_at')
    .eq('client_id', clientId)
    .eq('charge_id', chargeId)
    .neq('status', 'cancelled')
    .order('paid_at')
    .limit(20)
  return (data ?? []).map((r) => ({
    id: r.id as string,
    amount: Number(r.amount),
    method: r.method as string,
    provider: r.provider as string,
    url: typeof r.document_url === 'string' && r.document_url.startsWith('https://') ? r.document_url : null,
    paid_at: r.paid_at as string,
  }))
}
