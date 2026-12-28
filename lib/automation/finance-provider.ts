import type { SupabaseClient } from '@supabase/supabase-js'
import { decryptScraperCredentials, encryptScraperCredentials } from '@/lib/bank-match/credentials-crypto'
import {
  addSumitMaintenanceExpense,
  cancelSumitDocument,
  chargeSumitSavedCard,
  createSumitReceipt,
  getSumitDocumentDetails,
  getSumitPaymentMethod,
  listSumitDocuments,
  removeSumitPaymentMethod,
  SUMIT_EXPENSE_TYPES,
  type SumitDocument,
  createSumitPaymentLink,
  getSumitPayment,
  isSumitPaymentSettled,
  listSumitPayments,
  upsertSumitCustomer,
  type SumitCredentials,
  type SumitPayment,
} from '@/lib/payments/sumit-client'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { vendorKey } from '@/lib/automation/expense-extract'
import { loadSettings, openException, recordActivity } from '@/lib/automation/store'
import { BUILDING_EXPENSE_RECEIPTS_BUCKET, decodeReceiptStoragePath } from '@/lib/building-finance/receipt-storage'

export type ProviderResult =
  | { ok: true; externalId: string; data?: Record<string, unknown> }
  | { ok: false; error: string; uncertain: boolean }

export type ExpensePayload = {
  vendor_name: string
  expense_number: string
  date: string
  amount: number
  category: string
  description: string
  receipt_url?: string | null
  paid_on?: string | null
  marker?: string
}

export type ReceiptPayload = {
  resident_id: string
  resident_name: string
  phone?: string
  email?: string
  amount: number
  date: string
  description: string
  method: 'transfer' | 'card' | 'manual'
  bank_reference?: string | null
}

export type CancelPayload = { document_id: string; reason: string; source_outbox_id?: string }

export type CardChargePayload = { customer_id: number; amount: number; title: string; standing_order_id: string }

export type FinanceOperation = 'expense' | 'card_link' | 'receipt' | 'cancel' | 'card_charge'

export type ProviderFile = { base64: string; filename: string }

export function syncMarker(id: string) {
  return `BINO#${id.slice(0, 13)}`
}

export type CardLinkPayload = {
  resident_id: string
  resident_name: string
  phone?: string
  email?: string
  amount: number
  title: string
  return_url?: string
  save_card?: boolean
}

/** Provider-neutral contract for card payments and accounting documents. */
export interface FinanceProvider {
  recordExpense(p: ExpensePayload, file?: ProviderFile | null): Promise<ProviderResult>
  createCardLink(chargeId: string, p: CardLinkPayload): Promise<ProviderResult>
  findSettledPayments(expected: SettledExpectation[], paymentId?: number): Promise<Map<string, string>>
  createReceipt(id: string, p: ReceiptPayload): Promise<ProviderResult>
  cancelDocument(p: CancelPayload): Promise<ProviderResult>
  chargeSavedCard(id: string, p: CardChargePayload): Promise<ProviderResult>
  savedCard(customerId: number): Promise<{ last4: string | null } | null>
  removeSavedCard(customerId: number): Promise<boolean>
  paymentDocument(paymentId: string): Promise<{ id: string; url: string | null } | null>
  /** Look up whether an uncertain write landed. undefined means the lookup itself failed. */
  findExisting(op: FinanceOperation, id: string, payload: Record<string, unknown>, since: Date): Promise<ProviderResult | null | undefined>
}

export type SettledExpectation = { chargeId: string; customerId: number; amount: number; since: Date }

const day = (d: Date) => d.toISOString().slice(0, 10)
const shift = (iso: string, days: number) => day(new Date(Date.parse(iso) + days * 86_400_000))

export function sumitProvider(creds: SumitCredentials, opts: { final?: boolean } = {}): FinanceProvider {
  const draft = !opts.final
  return {
    async recordExpense(p, file) {
      const res = await addSumitMaintenanceExpense(creds, {
        supplierExternalId: `bino-vendor:${vendorKey(p.vendor_name) ?? p.vendor_name}`,
        supplierName: p.vendor_name,
        expenseNumber: p.expense_number,
        date: p.date,
        amount: p.amount,
        category: p.category,
        description: p.marker ? `${p.description} ${p.marker}` : p.description,
        draft,
        file,
        paidOn: p.paid_on,
      })
      return res.ok ? { ok: true, externalId: String(res.data.DocumentID), data: { draft } } : res
    },
    async createReceipt(id, p) {
      const res = await createSumitReceipt(creds, {
        customer: { externalId: `bino-resident:${p.resident_id}`, name: p.resident_name, phone: p.phone, email: p.email },
        reference: id,
        amount: p.amount,
        date: p.date,
        description: p.description,
        method: p.method,
        bankReference: p.bank_reference,
        draft,
      })
      if (!res.ok) return res
      return { ok: true, externalId: String(res.data.DocumentID), data: { url: res.data.DocumentDownloadURL ?? null, draft } }
    },
    async cancelDocument(p) {
      const id = Number(p.document_id)
      const details = await getSumitDocumentDetails(creds, id)
      if (!details.ok) return { ...details, uncertain: false }
      if (details.data.Document?.IsDraft) {
        return { ok: false, error: 'המסמך שמור כטיוטה ב־SUMIT. יש למחוק אותו שם ידנית.', uncertain: false }
      }
      const res = await cancelSumitDocument(creds, id, p.reason)
      return res.ok ? { ok: true, externalId: String(res.data.DocumentID) } : res
    },
    async chargeSavedCard(id, p) {
      const res = await chargeSumitSavedCard(creds, {
        customerId: p.customer_id,
        amount: p.amount,
        itemName: 'דמי ועד',
        description: `${p.title} ${syncMarker(id)}`,
        draft,
      })
      if (!res.ok) return res
      const pay = res.data.Payment
      if (!pay) return { ok: false, error: 'SUMIT returned no payment', uncertain: true }
      if (pay.ValidPayment !== true) return { ok: false, error: pay.StatusDescription || 'החיוב נדחה', uncertain: false }
      return {
        ok: true,
        externalId: String(pay.ID),
        data: { document_id: res.data.DocumentID ? String(res.data.DocumentID) : null, url: res.data.DocumentDownloadURL ?? null },
      }
    },
    async savedCard(customerId) {
      const res = await getSumitPaymentMethod(creds, customerId)
      const m = res.ok ? res.data.PaymentMethod : null
      return m?.ID ? { last4: m.CreditCard_LastDigits ?? null } : null
    },
    async removeSavedCard(customerId) {
      return (await removeSumitPaymentMethod(creds, customerId)).ok
    },
    async paymentDocument(paymentId) {
      const res = await getSumitPayment(creds, Number(paymentId))
      const docId = res.ok ? res.data.Payment?.DocumentID : null
      if (!docId) return null
      const d = await getSumitDocumentDetails(creds, docId)
      return { id: String(docId), url: d.ok ? (d.data.DocumentDownloadURL ?? null) : null }
    },
    async findExisting(op, id, payload, since) {
      const marker = syncMarker(id)
      const found = (d: SumitDocument | undefined): ProviderResult | null =>
        d ? { ok: true, externalId: String(d.DocumentID), data: { url: d.DocumentDownloadURL ?? null, draft: Boolean(d.IsDraft) } } : null
      if (op === 'expense') {
        const p = payload as unknown as ExpensePayload
        const docs = await listSumitDocuments(creds, { types: SUMIT_EXPENSE_TYPES, from: shift(p.date, -1), to: shift(p.date, 1) })
        if (!docs.ok) return undefined
        return found(
          docs.data.find(
            (d) =>
              d.Description?.includes(marker) ||
              (!p.marker && d.ExternalReference === p.expense_number && Math.abs(Number(d.CompanyValue ?? 0) - p.amount) < 0.01)
          )
        )
      }
      if (op === 'receipt') {
        const p = payload as unknown as ReceiptPayload
        const docs = await listSumitDocuments(creds, { types: [2], from: shift(p.date, -1), to: shift(p.date, 1) })
        if (!docs.ok) return undefined
        return found(docs.data.find((d) => d.ExternalReference === id))
      }
      if (op === 'card_charge') {
        const p = payload as unknown as CardChargePayload
        const list = await listSumitPayments(creds, new Date(since.getTime() - 600_000), new Date(Date.now() + 86_400_000))
        if (!list.ok) return undefined
        const candidates = list.data.filter(
          (x) => x.ValidPayment === true && x.CustomerID === p.customer_id && Math.abs(Number(x.Amount ?? 0) - p.amount) < 0.01
        )
        for (const c of candidates.slice(0, 10)) {
          if (!c.DocumentID) return undefined
          const d = await getSumitDocumentDetails(creds, c.DocumentID)
          if (!d.ok) return undefined
          if (d.data.Document?.Description?.includes(marker)) {
            return { ok: true, externalId: String(c.ID), data: { document_id: String(c.DocumentID), url: d.data.DocumentDownloadURL ?? null } }
          }
        }
        return candidates.length > 10 ? undefined : null
      }
      return undefined
    },
    async createCardLink(chargeId, p) {
      const customer = await upsertSumitCustomer(creds, {
        externalId: `bino-resident:${p.resident_id}`,
        name: p.resident_name,
        phone: p.phone,
        email: p.email,
      })
      if (!customer.ok) return { ...customer, uncertain: false }
      const link = await createSumitPaymentLink(creds, {
        customerId: customer.data.CustomerID,
        externalId: chargeId,
        amount: p.amount,
        itemName: 'דמי ועד',
        description: p.title,
        redirectUrl: p.return_url,
        cancelUrl: p.return_url,
        savePaymentMethod: p.save_card,
      })
      if (!link.ok) return link
      if (!link.data.RedirectURL) return { ok: false, error: 'SUMIT returned no payment link', uncertain: false }
      return {
        ok: true,
        externalId: chargeId,
        data: { url: link.data.RedirectURL, customer_id: customer.data.CustomerID },
      }
    },
    async findSettledPayments(expected, paymentId) {
      const out = new Map<string, string>()
      if (!expected.length) return out
      let payments: SumitPayment[] = []
      if (paymentId) {
        const res = await getSumitPayment(creds, paymentId)
        if (res.ok && res.data.Payment) payments = [res.data.Payment]
      } else {
        const since = new Date(Math.min(...expected.map((e) => e.since.getTime())))
        const list = await listSumitPayments(creds, since, new Date(Date.now() + 86_400_000))
        if (list.ok) payments = list.data
      }
      for (const e of expected) {
        const hit = payments.find((p) =>
          isSumitPaymentSettled(p, { externalId: e.chargeId, customerId: e.customerId, amount: e.amount })
        )
        if (hit) out.set(e.chargeId, String(hit.ID))
      }
      return out
    },
  }
}

export type FinanceConnection = {
  id: string
  client_id: string
  project_id: string | null
  provider: string
  external_company_id: string
  credentials_enc: string
  is_test: boolean
  is_active: boolean
  card_payments_enabled?: boolean
  documents_final?: boolean
  standing_orders_enabled?: boolean
}

export const CONNECTION_SELECT =
  'id, client_id, project_id, provider, external_company_id, credentials_enc, is_test, is_active, card_payments_enabled, documents_final, standing_orders_enabled'

export async function loadFinanceConnection(admin: SupabaseClient, clientId: string, id: string): Promise<FinanceConnection | null> {
  const { data } = await admin.from('finance_provider_connections').select(CONNECTION_SELECT).eq('id', id).eq('client_id', clientId).maybeSingle()
  return (data as FinanceConnection | null) ?? null
}

export function encryptProviderCredentials(apiKey: string): string {
  return encryptScraperCredentials({ api_key: apiKey })
}

export function providerFor(conn: FinanceConnection): FinanceProvider | null {
  if (conn.provider !== 'sumit') return null
  let creds: Record<string, string> | null = null
  try {
    creds = decryptScraperCredentials(conn.credentials_enc)
  } catch {
    return null
  }
  const companyId = Number(conn.external_company_id)
  if (!creds?.api_key || !Number.isFinite(companyId)) return null
  return sumitProvider({ companyId, apiKey: creds.api_key }, { final: conn.documents_final === true })
}

/** A building-specific connection wins over the company-wide one. */
export async function findFinanceConnection(
  admin: SupabaseClient,
  clientId: string,
  projectId: string | null,
  opts: { cardOnly?: boolean } = {}
): Promise<FinanceConnection | null> {
  const { data } = await admin
    .from('finance_provider_connections')
    .select(CONNECTION_SELECT)
    .eq('client_id', clientId)
    .eq('is_active', true)
    .limit(200)
  const rows = ((data ?? []) as FinanceConnection[]).filter((r) => !opts.cardOnly || r.card_payments_enabled)
  return rows.find((r) => projectId && r.project_id === projectId) ?? rows.find((r) => !r.project_id) ?? null
}

export async function enqueueFinanceSync(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId: string | null
    operation: FinanceOperation
    entityId: string
    payload: ExpensePayload | CardLinkPayload | ReceiptPayload | CancelPayload | CardChargePayload
    connectionId?: string
  }
): Promise<boolean> {
  const conn = input.connectionId
    ? { id: input.connectionId }
    : await findFinanceConnection(admin, input.clientId, input.projectId, { cardOnly: input.operation === 'card_link' })
  if (!conn) return false
  const { error } = await admin.from('finance_sync_outbox').upsert(
    {
      client_id: input.clientId,
      project_id: input.projectId,
      connection_id: conn.id,
      operation: input.operation,
      entity_id: input.entityId,
      payload: input.payload,
    },
    { onConflict: 'connection_id,operation,entity_id', ignoreDuplicates: true }
  )
  return !error
}

type OutboxRow = {
  id: string
  project_id: string | null
  connection_id: string
  operation: FinanceOperation
  entity_id: string
  payload: Record<string, unknown>
  status: string
  external_id: string | null
  result: Record<string, unknown> | null
  created_at: string
  updated_at: string
}
const OUTBOX_SELECT = 'id, project_id, connection_id, operation, entity_id, payload, status, external_id, result, created_at, updated_at'

async function expenseFile(admin: SupabaseClient, clientId: string, url: string | null | undefined): Promise<ProviderFile | null> {
  const path = decodeReceiptStoragePath(url)
  if (!path || !path.startsWith(`${clientId}/`)) return null
  const { data } = await admin.storage.from(BUILDING_EXPENSE_RECEIPTS_BUCKET).download(path)
  if (!data) return null
  const bytes = Buffer.from(await data.arrayBuffer())
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) return null
  return { base64: bytes.toString('base64'), filename: path.split('/').pop() || 'expense.pdf' }
}

async function runOperation(admin: SupabaseClient, clientId: string, provider: FinanceProvider, item: OutboxRow): Promise<ProviderResult> {
  switch (item.operation) {
    case 'expense': {
      const p = item.payload as unknown as ExpensePayload
      return provider.recordExpense(p, await expenseFile(admin, clientId, p.receipt_url))
    }
    case 'card_link':
      return provider.createCardLink(item.entity_id, item.payload as unknown as CardLinkPayload)
    case 'receipt':
      return provider.createReceipt(item.entity_id, item.payload as unknown as ReceiptPayload)
    case 'cancel':
      return provider.cancelDocument(item.payload as unknown as CancelPayload)
    case 'card_charge': {
      const p = item.payload as unknown as CardChargePayload
      const [{ data: order }, { data: charge }] = await Promise.all([
        admin.from('collection_standing_orders').select('status').eq('id', p.standing_order_id).eq('client_id', clientId).maybeSingle(),
        admin.from('collection_charges').select('status').eq('id', item.entity_id).eq('client_id', clientId).maybeSingle(),
      ])
      if (!order || order.status === 'cancelled') return { ok: false, error: 'הוראת הקבע בוטלה', uncertain: false }
      if (charge?.status !== 'sent') return { ok: false, error: 'החיוב כבר לא פתוח', uncertain: false }
      return provider.chargeSavedCard(item.entity_id, p)
    }
  }
}

async function settleOutbox(admin: SupabaseClient, clientId: string, item: OutboxRow, res: ProviderResult) {
  await admin
    .from('finance_sync_outbox')
    .update(
      res.ok
        ? { status: 'done', external_id: res.externalId, result: res.data ?? null, last_error: null, updated_at: new Date().toISOString() }
        : { status: res.uncertain ? 'uncertain' : 'failed', last_error: res.error.slice(0, 500), updated_at: new Date().toISOString() }
    )
    .eq('id', item.id)

  if (item.operation === 'card_charge') {
    const { onCardChargeResult } = await import('@/lib/automation/standing-orders')
    await onCardChargeResult(admin, clientId, item, res)
    return
  }
  if (res.ok) {
    if (item.operation === 'receipt') {
      await admin
        .from('payment_receipts')
        .update({ provider: 'sumit', status: 'issued', document_id: res.externalId, document_url: (res.data?.url as string | null) ?? null })
        .eq('id', item.entity_id)
        .eq('client_id', clientId)
        .neq('status', 'cancelled')
    }
    await recordActivity(admin, {
      clientId,
      projectId: item.project_id,
      action: 'accounting_sync',
      dedupeKey: `accounting_sync:${item.id}`,
      summary: item.operation === 'cancel' ? 'מסמך בוטל בהנהלת החשבונות' : 'הועבר להנהלת החשבונות',
      entityType: 'finance_sync_outbox',
      entityId: item.id,
    })
    return
  }
  await openException(admin, {
    clientId,
    projectId: item.project_id,
    kind: 'accounting_sync',
    dedupeKey: `accounting_sync:${item.id}:${Date.now()}`,
    title: res.uncertain ? 'לא ברור אם המסמך נוצר בהנהלת החשבונות' : 'ההעברה להנהלת החשבונות נכשלה',
    detail: res.error.slice(0, 300),
    entityType: 'finance_sync_outbox',
    entityId: item.id,
    payload: { retry: true, uncertain: res.uncertain },
  })
}

/**
 * Send pending outbox items once. An uncertain result is never retried
 * automatically because the provider may already have created the document.
 */
export async function processFinanceOutbox(
  admin: SupabaseClient,
  clientId: string,
  limit = 20,
  operations: FinanceOperation[] = ['expense', 'card_link', 'receipt', 'cancel', 'card_charge']
) {
  if (!isFinanceSyncEnabled()) return { sent: 0, failed: 0 }
  if ((await loadSettings(admin, clientId)).demo) return { sent: 0, failed: 0 }
  // A worker that died mid-call leaves an unknown outcome.
  const { data: stuck } = await admin
    .from('finance_sync_outbox')
    .select(OUTBOX_SELECT)
    .eq('client_id', clientId)
    .eq('status', 'in_flight')
    .neq('operation', 'card_link')
    .lt('updated_at', new Date(Date.now() - 15 * 60_000).toISOString())
    .limit(20)
  for (const item of (stuck ?? []) as OutboxRow[]) {
    await settleOutbox(admin, clientId, item, { ok: false, error: 'הפעולה נקטעה באמצע', uncertain: true })
  }

  const { data: items } = await admin
    .from('finance_sync_outbox')
    .select(OUTBOX_SELECT)
    .eq('client_id', clientId)
    .eq('status', 'pending')
    .in('operation', operations)
    .order('created_at')
    .limit(limit)

  let sent = 0
  let failed = 0
  const providers = new Map<string, FinanceProvider | null>()
  for (const item of (items ?? []) as OutboxRow[]) {
    if (!providers.has(item.connection_id)) {
      const conn = await loadFinanceConnection(admin, clientId, item.connection_id)
      providers.set(item.connection_id, conn?.is_active ? providerFor(conn) : null)
    }
    const provider = providers.get(item.connection_id)
    if (!provider) continue

    const { data: claimed } = await admin
      .from('finance_sync_outbox')
      .update({ status: 'in_flight', updated_at: new Date().toISOString() })
      .eq('id', item.id)
      .eq('status', 'pending')
      .select('id')
    if (!claimed?.length) continue

    let res: ProviderResult
    try {
      res = await runOperation(admin, clientId, provider, item)
    } catch (e) {
      res = { ok: false, error: e instanceof Error ? e.message : 'provider error', uncertain: true }
    }
    await settleOutbox(admin, clientId, item, res)
    if (res.ok) sent++
    else failed++
  }
  return { sent, failed }
}

/** Retry a failed write. Uncertain writes are checked against the provider first. */
export async function retryFinanceSync(admin: SupabaseClient, clientId: string, outboxId: string): Promise<{ ok: boolean; error?: string }> {
  const { data } = await admin.from('finance_sync_outbox').select(OUTBOX_SELECT).eq('id', outboxId).eq('client_id', clientId).maybeSingle()
  const item = data as OutboxRow | null
  if (!item) return { ok: false, error: 'הפעולה לא נמצאה' }
  if (item.status === 'done') return { ok: true }
  if (item.status !== 'failed' && item.status !== 'uncertain') return { ok: false, error: 'הפעולה כבר בטיפול' }
  const conn = await loadFinanceConnection(admin, clientId, item.connection_id)
  const provider = conn?.is_active ? providerFor(conn) : null
  if (!provider) return { ok: false, error: 'אין חיבור פעיל להנהלת חשבונות' }
  if (item.status === 'uncertain') {
    const existing = await provider.findExisting(item.operation, item.entity_id, item.payload, new Date(item.created_at))
    if (existing === undefined) return { ok: false, error: 'לא הצלחנו לבדוק מול SUMIT. בדקו שם לפני ניסיון נוסף.' }
    if (existing) {
      await settleOutbox(admin, clientId, item, existing)
      return { ok: true }
    }
  }
  const { data: reset } = await admin
    .from('finance_sync_outbox')
    .update({ status: 'pending', last_error: null, updated_at: new Date().toISOString() })
    .eq('id', item.id)
    .eq('status', item.status)
    .eq('updated_at', item.updated_at)
    .select('id')
  if (!reset?.length) return { ok: false, error: 'הפעולה כבר בטיפול' }
  await processFinanceOutbox(admin, clientId, 5, [item.operation])
  return { ok: true }
}

/** Cancel a previously synced document, or drop it if it was never sent. */
export async function cancelFinanceDocument(
  admin: SupabaseClient,
  clientId: string,
  operation: 'expense' | 'receipt',
  entityId: string,
  reason: string
) {
  const { data } = await admin
    .from('finance_sync_outbox')
    .select(OUTBOX_SELECT)
    .eq('client_id', clientId)
    .eq('operation', operation)
    .eq('entity_id', entityId)
    .limit(3)
  for (const item of (data ?? []) as OutboxRow[]) {
    if (item.status === 'pending' || item.status === 'failed') {
      await admin.from('finance_sync_outbox').delete().eq('id', item.id).eq('status', item.status)
      continue
    }
    if (item.status !== 'done' || !item.external_id) {
      await openException(admin, {
        clientId,
        projectId: item.project_id,
        kind: 'accounting_sync',
        dedupeKey: `cancel_unknown:${item.id}`,
        title: 'צריך לבדוק ביטול מסמך ב־SUMIT',
        detail: reason,
        entityType: 'finance_sync_outbox',
        entityId: item.id,
      })
      continue
    }
    await enqueueFinanceSync(admin, {
      clientId,
      projectId: item.project_id,
      operation: 'cancel',
      entityId: item.id,
      connectionId: item.connection_id,
      payload: { document_id: item.external_id, reason, source_outbox_id: item.id },
    })
  }
}
