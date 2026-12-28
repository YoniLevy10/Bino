import type { SupabaseClient } from '@supabase/supabase-js'
import { PAID_ADDON_KEYS, clientHasPaidAddon } from '@/lib/addons/paid-addons'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { postLedgerPaymentForCharge } from '@/lib/unit-ledger'
import {
  CONNECTION_SELECT,
  findFinanceConnection,
  providerFor,
  type CardLinkPayload,
  type FinanceConnection,
} from '@/lib/automation/finance-provider'
import { isAutomationEnabled, isFinanceSyncEnabled } from '@/lib/automation/flags'
import { openException, recordActivity, resolveExceptionsFor } from '@/lib/automation/store'
import { activateStandingOrder, cancelStandingOrder, liveStandingOrder } from '@/lib/automation/standing-orders'

const LINK_TTL_MS = 20 * 3_600_000
const CHARGE_SELECT =
  'id, client_id, project_id, resident_id, unit_id, title, amount, paid_amount, period_label, status, public_token, grow_payment_url, payment_reference, receipt_email, residents ( full_name, phone, email )'

type Charge = {
  id: string
  client_id: string
  project_id: string | null
  resident_id: string | null
  unit_id: string | null
  title: string | null
  amount: number
  paid_amount?: number | null
  grow_payment_url?: string | null
  period_label: string | null
  status: string
  public_token: string
  payment_reference: string | null
  receipt_email: string | null
  residents: Resident | Resident[] | null
}
type Resident = { full_name: string | null; phone: string | null; email: string | null }

type LinkRow = {
  id: string
  client_id: string
  connection_id: string
  entity_id: string
  status: string
  payload: CardLinkPayload
  result: { url?: string; customer_id?: number; payment_id?: string } | null
  created_at: string
  updated_at: string
}
const LINK_SELECT = 'id, client_id, connection_id, entity_id, status, payload, result, created_at, updated_at'

export function isCardPaymentsEnabled(): boolean {
  return isAutomationEnabled() && isFinanceSyncEnabled()
}

async function loadCharge(admin: SupabaseClient, token: string): Promise<Charge | null> {
  const { data } = await admin.from('collection_charges').select(CHARGE_SELECT).eq('public_token', token).maybeSingle()
  return (data as unknown as Charge | null) ?? null
}

async function cardConnection(admin: SupabaseClient, charge: Charge): Promise<FinanceConnection | null> {
  if (!isCardPaymentsEnabled() || !charge.resident_id) return null
  const conn = await findFinanceConnection(admin, charge.client_id, charge.project_id, { cardOnly: true })
  if (!conn) return null
  return (await clientHasPaidAddon(admin, charge.client_id, PAID_ADDON_KEYS.collections)) ? conn : null
}

export type PublicPayOptions = {
  card: boolean
  bank: { account: string; reference: string | null } | null
  remaining?: number
  standing_order?: { available: boolean; active: boolean; last4: string | null } | null
}

const remaining = (c: Charge) => Math.max(0, Math.round((Number(c.amount) - Number(c.paid_amount ?? 0)) * 100) / 100)

/** Extra payment options shown on the public pay page when automation is on. */
export async function publicPayOptions(admin: SupabaseClient, token: string): Promise<PublicPayOptions | null> {
  if (!isAutomationEnabled()) return null
  const charge = await loadCharge(admin, token)
  if (!charge || (charge.status !== 'sent' && charge.status !== 'draft')) return null
  const [conn, bankRes] = await Promise.all([
    cardConnection(admin, charge),
    charge.project_id
      ? admin
          .from('building_bank_accounts')
          .select('bank_code, branch_number, account_number, iban')
          .eq('client_id', charge.client_id)
          .eq('project_id', charge.project_id)
          .eq('is_active', true)
          .limit(1)
      : Promise.resolve({ data: [] }),
  ])
  const b = bankRes.data?.[0]
  const account = b ? [b.bank_code, b.branch_number, b.account_number].filter(Boolean).join('-') || b.iban : null
  if (!conn && !account) return null
  let standing: PublicPayOptions['standing_order'] = null
  if (conn?.standing_orders_enabled && charge.project_id && charge.resident_id) {
    const order = await liveStandingOrder(admin, charge.client_id, charge.project_id, charge.resident_id)
    standing = { available: true, active: Boolean(order), last4: order?.card_last4 ?? null }
  }
  return {
    card: Boolean(conn),
    bank: account ? { account, reference: charge.payment_reference } : null,
    remaining: remaining(charge),
    standing_order: standing,
  }
}

/** Standing order state for a pay page, also after the charge was paid. */
export async function standingOrderForToken(admin: SupabaseClient, token: string) {
  const charge = await loadCharge(admin, token)
  if (!charge?.project_id || !charge.resident_id) return null
  const order = await liveStandingOrder(admin, charge.client_id, charge.project_id, charge.resident_id)
  return order ? { active: order.status === 'active', last4: order.card_last4, max_amount: Number(order.max_amount) } : null
}

export async function cancelStandingOrderForToken(admin: SupabaseClient, token: string): Promise<boolean> {
  const charge = await loadCharge(admin, token)
  if (!charge?.project_id || !charge.resident_id) return false
  const order = await liveStandingOrder(admin, charge.client_id, charge.project_id, charge.resident_id)
  return order ? cancelStandingOrder(admin, charge.client_id, order.id) : false
}

function payloadFor(charge: Charge, saveCard = false): CardLinkPayload {
  const r = Array.isArray(charge.residents) ? charge.residents[0] : charge.residents
  return {
    resident_id: charge.resident_id!,
    resident_name: r?.full_name || 'דייר',
    phone: r?.phone || undefined,
    email: charge.receipt_email || r?.email || undefined,
    amount: remaining(charge),
    title: charge.title || 'דמי ועד',
    return_url: getPublicPayUrl(charge.public_token),
    ...(saveCard ? { save_card: true } : {}),
  }
}

/** Create or reuse a hosted card payment link for a charge. */
export async function startCardPayment(
  admin: SupabaseClient,
  token: string,
  opts: { saveCard?: boolean } = {}
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!isCardPaymentsEnabled()) return { ok: false, error: 'תשלום באשראי אינו זמין' }
  const charge = await loadCharge(admin, token)
  if (!charge || (charge.status !== 'sent' && charge.status !== 'draft')) return { ok: false, error: 'החיוב אינו פתוח לתשלום' }
  const conn = await cardConnection(admin, charge)
  const provider = conn ? providerFor(conn) : null
  if (!conn || !provider) return { ok: false, error: 'תשלום באשראי אינו זמין' }

  const payload = payloadFor(charge, Boolean(opts.saveCard && conn.standing_orders_enabled))
  if (payload.amount <= 0) return { ok: false, error: 'החיוב אינו פתוח לתשלום' }
  const now = new Date().toISOString()
  const { data: existing } = await admin
    .from('finance_sync_outbox')
    .select(LINK_SELECT)
    .eq('connection_id', conn.id)
    .eq('operation', 'card_link')
    .eq('entity_id', charge.id)
    .maybeSingle()
  const prev = existing as LinkRow | null
  let rowId: string
  if (prev) {
    const age = Date.now() - Date.parse(prev.updated_at)
    if (prev.result?.payment_id) return { ok: false, error: 'התשלום כבר התקבל' }
    if (prev.status === 'done' && prev.result?.url && age < LINK_TTL_MS && prev.payload.amount === payload.amount && Boolean(prev.payload.save_card) === Boolean(payload.save_card)) {
      return { ok: true, url: prev.result.url }
    }
    if (prev.status === 'in_flight' && age < 120_000) return { ok: false, error: 'קישור התשלום בהכנה, נסו שוב בעוד רגע' }
    if (prev.result?.customer_id && (await settleLinks(admin, conn, [prev])) > 0) {
      return { ok: false, error: 'התשלום כבר התקבל' }
    }
    const { data: claimed } = await admin
      .from('finance_sync_outbox')
      .update({ status: 'in_flight', payload, updated_at: now })
      .eq('id', prev.id)
      .eq('updated_at', prev.updated_at)
      .select('id')
    if (!claimed?.length) return { ok: false, error: 'קישור התשלום בהכנה, נסו שוב בעוד רגע' }
    rowId = prev.id
  } else {
    const { data: inserted } = await admin
      .from('finance_sync_outbox')
      .insert({
        client_id: charge.client_id,
        project_id: charge.project_id,
        connection_id: conn.id,
        operation: 'card_link',
        entity_id: charge.id,
        payload,
        status: 'in_flight',
      })
      .select('id')
      .maybeSingle()
    if (!inserted) return { ok: false, error: 'קישור התשלום בהכנה, נסו שוב בעוד רגע' }
    rowId = inserted.id as string
  }

  const res = await provider.createCardLink(charge.id, payload).catch((e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : 'provider error',
    uncertain: true,
  }))
  const url = res.ok ? String(res.data?.url ?? '') : ''
  if (!res.ok || !url.startsWith('https://')) {
    await admin
      .from('finance_sync_outbox')
      .update({ status: 'failed', last_error: (res.ok ? 'invalid link' : res.error).slice(0, 500), updated_at: new Date().toISOString() })
      .eq('id', rowId)
    return { ok: false, error: 'לא הצלחנו לפתוח את דף התשלום. נסו שוב.' }
  }
  await admin
    .from('finance_sync_outbox')
    .update({ status: 'done', external_id: charge.id, result: res.data, last_error: null, updated_at: new Date().toISOString() })
    .eq('id', rowId)
  return { ok: true, url }
}

async function settleCharge(admin: SupabaseClient, link: LinkRow, paymentId: string): Promise<boolean> {
  const now = new Date().toISOString()
  // Only one caller may settle a given payment link.
  const { data: claimed } = await admin
    .from('finance_sync_outbox')
    .update({ result: { ...link.result, payment_id: paymentId }, updated_at: now })
    .eq('id', link.id)
    .eq('updated_at', link.updated_at)
    .select('id')
  if (!claimed?.length) return false
  const { data: paid, error } = await admin
    .from('collection_charges')
    .update({
      status: 'paid',
      paid_at: now,
      payment_confirmed_at: now,
      payment_confirm_source: 'sumit',
      funds_received_at: now,
      updated_at: now,
    })
    .eq('id', link.entity_id)
    .eq('client_id', link.client_id)
    .in('status', ['sent', 'draft', 'failed'])
    .select('id, client_id, project_id, resident_id, unit_id, title, amount, period_label')
  if (error) {
    await admin.from('finance_sync_outbox').update({ result: link.result }).eq('id', link.id)
    return false
  }
  const charge = paid?.[0]
  if (!charge) {
    await openException(admin, {
      clientId: link.client_id,
      kind: 'accounting_sync',
      dedupeKey: `card_double:${link.entity_id}:${paymentId}`,
      title: 'התקבל תשלום באשראי על חיוב שכבר נסגר',
      detail: `${link.payload.title} · ${link.payload.amount} ₪`,
      entityType: 'finance_sync_outbox',
      entityId: link.id,
    })
    return false
  }
  await postLedgerPaymentForCharge(admin, {
    charge: {
      id: charge.id as string,
      client_id: charge.client_id as string,
      project_id: charge.project_id as string,
      resident_id: (charge.resident_id as string | null) ?? null,
      unit_id: (charge.unit_id as string | null) ?? null,
      title: (charge.title as string) || 'גבייה',
      amount: Number(charge.amount),
      period_label: (charge.period_label as string | null) ?? null,
      status: 'paid',
      paid_at: now,
    },
    amount: Number(link.payload.amount),
    idempotencyKey: `sumit:${link.connection_id}:${paymentId}`,
    paymentMethod: 'other',
    description: 'תשלום באשראי',
    clampToRemaining: true,
  })
  await recordActivity(admin, {
    clientId: link.client_id,
    projectId: charge.project_id as string | null,
    action: 'accounting_sync',
    dedupeKey: `card_paid:${link.entity_id}`,
    summary: `התקבל תשלום באשראי של ${Number(charge.amount)} ₪`,
    entityType: 'collection_charge',
    entityId: link.entity_id,
  })
  await resolveExceptionsFor(admin, link.client_id, 'collection_charge', link.entity_id)
  if (link.payload.save_card && charge.project_id && charge.resident_id && link.result?.customer_id) {
    await activateStandingOrder(admin, {
      clientId: link.client_id,
      projectId: charge.project_id as string,
      residentId: charge.resident_id as string,
      connectionId: link.connection_id,
      customerId: Number(link.result.customer_id),
      amount: Number(charge.amount),
    }).catch(() => false)
  }
  return true
}

async function settleLinks(admin: SupabaseClient, conn: FinanceConnection, links: LinkRow[], paymentId?: number) {
  const provider = providerFor(conn)
  const open = links.filter((l) => l.result?.customer_id && !l.result.payment_id)
  if (!provider || !open.length) return 0
  const settled = await provider.findSettledPayments(
    open.map((l) => ({
      chargeId: l.entity_id,
      customerId: Number(l.result!.customer_id),
      amount: Number(l.payload.amount),
      since: new Date(Date.parse(l.created_at) - 86_400_000),
    })),
    paymentId
  )
  let count = 0
  for (const l of open) {
    const id = settled.get(l.entity_id)
    if (id && (await settleCharge(admin, l, id))) count++
  }
  return count
}

async function loadConnection(admin: SupabaseClient, clientId: string, id: string) {
  const { data } = await admin
    .from('finance_provider_connections')
    .select(CONNECTION_SELECT)
    .eq('id', id)
    .eq('client_id', clientId)
    .maybeSingle()
  return (data as FinanceConnection | null) ?? null
}

/** Verify a payment after the resident returns from the hosted page. */
export async function confirmCardPayment(admin: SupabaseClient, token: string, paymentId: number): Promise<boolean> {
  if (!isCardPaymentsEnabled()) return false
  const charge = await loadCharge(admin, token)
  if (!charge) return false
  if (charge.status === 'paid') return true
  const { data } = await admin
    .from('finance_sync_outbox')
    .select(LINK_SELECT)
    .eq('client_id', charge.client_id)
    .eq('operation', 'card_link')
    .eq('entity_id', charge.id)
    .neq('status', 'in_flight')
    .limit(3)
  for (const link of (data ?? []) as LinkRow[]) {
    const conn = await loadConnection(admin, charge.client_id, link.connection_id)
    if (conn && (await settleLinks(admin, conn, [link], paymentId)) > 0) return true
  }
  return false
}

/** Catch payments whose resident never returned to the pay page. */
export async function reconcileCardPayments(admin: SupabaseClient, clientId: string): Promise<number> {
  if (!isCardPaymentsEnabled()) return 0
  const { data } = await admin
    .from('finance_sync_outbox')
    .select(LINK_SELECT)
    .eq('client_id', clientId)
    .eq('operation', 'card_link')
    .neq('status', 'in_flight')
    .gte('updated_at', new Date(Date.now() - 3 * 86_400_000).toISOString())
    .limit(200)
  const byConn = new Map<string, LinkRow[]>()
  for (const l of (data ?? []) as LinkRow[]) {
    if (l.result?.payment_id) continue
    byConn.set(l.connection_id, [...(byConn.get(l.connection_id) ?? []), l])
  }
  let total = 0
  for (const [connId, links] of byConn) {
    const conn = await loadConnection(admin, clientId, connId)
    if (conn) total += await settleLinks(admin, conn, links)
  }
  return total
}
