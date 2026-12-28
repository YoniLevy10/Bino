import type { SupabaseClient } from '@supabase/supabase-js'
import { postLedgerPaymentForCharge } from '@/lib/unit-ledger'
import {
  enqueueFinanceSync,
  loadFinanceConnection,
  processFinanceOutbox,
  providerFor,
  type CardChargePayload,
  type ProviderResult,
} from '@/lib/automation/finance-provider'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { loadSettings, openException, recordActivity, resolveExceptionsFor } from '@/lib/automation/store'

type Order = {
  id: string
  client_id: string
  project_id: string
  resident_id: string
  connection_id: string
  external_customer_id: string
  card_last4: string | null
  max_amount: number
  status: 'active' | 'paused' | 'cancelled'
}
const ORDER_SELECT = 'id, client_id, project_id, resident_id, connection_id, external_customer_id, card_last4, max_amount, status'

export async function liveStandingOrder(admin: SupabaseClient, clientId: string, projectId: string, residentId: string) {
  const { data } = await admin
    .from('collection_standing_orders')
    .select(ORDER_SELECT)
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('resident_id', residentId)
    .neq('status', 'cancelled')
    .maybeSingle()
  return (data as Order | null) ?? null
}

/** Activate after the resident consented and saved a card on SUMIT's page. */
export async function activateStandingOrder(
  admin: SupabaseClient,
  input: { clientId: string; projectId: string; residentId: string; connectionId: string; customerId: number; amount: number }
): Promise<boolean> {
  const conn = await loadFinanceConnection(admin, input.clientId, input.connectionId)
  if (!conn?.is_active || !conn.standing_orders_enabled) return false
  const card = await providerFor(conn)?.savedCard(input.customerId)
  if (!card) return false
  if (await liveStandingOrder(admin, input.clientId, input.projectId, input.residentId)) return true
  const { error } = await admin.from('collection_standing_orders').insert({
    client_id: input.clientId,
    project_id: input.projectId,
    resident_id: input.residentId,
    connection_id: input.connectionId,
    external_customer_id: String(input.customerId),
    card_last4: card.last4,
    max_amount: input.amount,
    status: 'active',
  })
  if (error) return error.code === '23505'
  await recordActivity(admin, {
    clientId: input.clientId,
    projectId: input.projectId,
    action: 'collection_cycle',
    dedupeKey: `standing_order:${input.residentId}:${Date.now()}`,
    summary: 'דייר הפעיל הוראת קבע באשראי',
    entityType: 'resident',
    entityId: input.residentId,
  })
  return true
}

export async function cancelStandingOrder(admin: SupabaseClient, clientId: string, orderId: string): Promise<boolean> {
  const now = new Date().toISOString()
  const { data } = await admin
    .from('collection_standing_orders')
    .update({ status: 'cancelled', cancelled_at: now, updated_at: now })
    .eq('id', orderId)
    .eq('client_id', clientId)
    .neq('status', 'cancelled')
    .select(ORDER_SELECT)
  const order = data?.[0] as Order | undefined
  if (!order) return false
  await admin
    .from('finance_sync_outbox')
    .delete()
    .eq('client_id', clientId)
    .eq('operation', 'card_charge')
    .eq('status', 'pending')
    .eq('payload->>standing_order_id', order.id)
  const conn = await loadFinanceConnection(admin, clientId, order.connection_id)
  const provider = conn ? providerFor(conn) : null
  if (provider && isFinanceSyncEnabled()) await provider.removeSavedCard(Number(order.external_customer_id)).catch(() => false)
  return true
}

export async function cancelAllStandingOrders(admin: SupabaseClient, clientId: string) {
  const { data } = await admin
    .from('collection_standing_orders')
    .select('id')
    .eq('client_id', clientId)
    .neq('status', 'cancelled')
    .limit(1000)
  for (const o of data ?? []) await cancelStandingOrder(admin, clientId, o.id as string)
}

/** Queue and run a saved-card charge. Returns true when the charge is handled by a standing order. */
export async function chargeStandingOrder(admin: SupabaseClient, clientId: string, chargeId: string): Promise<boolean> {
  if (!isFinanceSyncEnabled()) return false
  const { data: charge } = await admin
    .from('collection_charges')
    .select('id, project_id, resident_id, title, amount, paid_amount, status')
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (!charge?.project_id || !charge.resident_id || charge.status !== 'sent') return false
  const order = await liveStandingOrder(admin, clientId, charge.project_id as string, charge.resident_id as string)
  if (!order || order.status !== 'active') return false
  const settings = await loadSettings(admin, clientId)
  if (settings.paused || settings.demo) return false
  const conn = await loadFinanceConnection(admin, clientId, order.connection_id)
  if (!conn?.is_active || !conn.standing_orders_enabled) return false
  const amount = Math.round((Number(charge.amount) - Number(charge.paid_amount ?? 0)) * 100) / 100
  if (amount <= 0) return false
  if (amount > Number(order.max_amount)) {
    await openException(admin, {
      clientId,
      projectId: order.project_id,
      kind: 'standing_order',
      dedupeKey: `standing_order_max:${chargeId}`,
      title: 'החיוב גבוה מהסכום שהדייר אישר להוראת הקבע',
      detail: `${amount} ₪ לעומת ${Number(order.max_amount)} ₪. הדייר קיבל הודעת חיוב רגילה.`,
      entityType: 'collection_charge',
      entityId: chargeId,
    })
    return false
  }
  const queued = await enqueueFinanceSync(admin, {
    clientId,
    projectId: order.project_id,
    operation: 'card_charge',
    entityId: chargeId,
    connectionId: conn.id,
    payload: { customer_id: Number(order.external_customer_id), amount, title: (charge.title as string) || 'דמי ועד', standing_order_id: order.id },
  })
  if (!queued) throw new Error('standing order enqueue failed')
  await processFinanceOutbox(admin, clientId, 5, ['card_charge'])
  const { data: row } = await admin
    .from('finance_sync_outbox')
    .select('status')
    .eq('connection_id', conn.id)
    .eq('operation', 'card_charge')
    .eq('entity_id', chargeId)
    .maybeSingle()
  // A declined card falls back to the regular charge notice.
  return row?.status !== 'failed'
}

export async function onCardChargeResult(
  admin: SupabaseClient,
  clientId: string,
  item: { id: string; project_id: string | null; connection_id: string; entity_id: string; payload: Record<string, unknown> },
  res: ProviderResult
) {
  const p = item.payload as unknown as CardChargePayload
  const now = new Date().toISOString()
  if (!res.ok) {
    if (!res.uncertain) {
      await admin.from('collection_standing_orders').update({ status: 'paused', updated_at: now }).eq('id', p.standing_order_id).eq('status', 'active')
    }
    await openException(admin, {
      clientId,
      projectId: item.project_id,
      kind: 'standing_order',
      dedupeKey: `standing_order:${item.id}:${Date.now()}`,
      title: res.uncertain ? 'לא ברור אם הוראת הקבע חויבה' : 'חיוב הוראת הקבע נכשל',
      detail: `${p.title} · ${p.amount} ₪ · ${res.error.slice(0, 200)}`,
      entityType: 'finance_sync_outbox',
      entityId: item.id,
      payload: { retry: true, uncertain: res.uncertain, standing_order_id: p.standing_order_id },
    })
    return
  }
  const { data: paid, error } = await admin
    .from('collection_charges')
    .update({
      status: 'paid',
      paid_at: now,
      payment_confirmed_at: now,
      payment_confirm_source: 'sumit',
      funds_received_at: now,
      reminder_paused_until: null,
      resident_claim: null,
      updated_at: now,
    })
    .eq('id', item.entity_id)
    .eq('client_id', clientId)
    .in('status', ['sent', 'draft', 'failed'])
    .select('id, client_id, project_id, resident_id, unit_id, title, amount, period_label')
  if (error) throw new Error(error.message)
  const c = paid?.[0]
  if (!c) {
    await openException(admin, {
      clientId,
      projectId: item.project_id,
      kind: 'standing_order',
      dedupeKey: `standing_double:${item.id}`,
      title: 'הוראת קבע חייבה חיוב שכבר נסגר',
      detail: `${p.title} · ${p.amount} ₪`,
      entityType: 'finance_sync_outbox',
      entityId: item.id,
    })
    return
  }
  await postLedgerPaymentForCharge(admin, {
    charge: {
      id: c.id as string,
      client_id: clientId,
      project_id: c.project_id as string,
      resident_id: (c.resident_id as string | null) ?? null,
      unit_id: (c.unit_id as string | null) ?? null,
      title: (c.title as string) || 'גבייה',
      amount: Number(c.amount),
      period_label: (c.period_label as string | null) ?? null,
      status: 'paid',
      paid_at: now,
    },
    amount: p.amount,
    idempotencyKey: `sumit:${item.connection_id}:${res.externalId}`,
    paymentMethod: 'other',
    description: 'הוראת קבע באשראי',
    clampToRemaining: true,
  })
  await admin.from('collection_standing_orders').update({ status: 'active', updated_at: now }).eq('id', p.standing_order_id).eq('status', 'paused')
  await recordActivity(admin, {
    clientId,
    projectId: item.project_id,
    action: 'collection_cycle',
    dedupeKey: `standing_paid:${item.entity_id}`,
    summary: `הוראת קבע גבתה ${p.amount} ₪`,
    entityType: 'collection_charge',
    entityId: item.entity_id,
  })
  await resolveExceptionsFor(admin, clientId, 'collection_charge', item.entity_id)
}
