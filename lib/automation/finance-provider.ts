import type { SupabaseClient } from '@supabase/supabase-js'
import { decryptScraperCredentials, encryptScraperCredentials } from '@/lib/bank-match/credentials-crypto'
import {
  addSumitMaintenanceExpense,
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
import { openException, recordActivity } from '@/lib/automation/store'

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
}

export type CardLinkPayload = {
  resident_id: string
  resident_name: string
  phone?: string
  email?: string
  amount: number
  title: string
  return_url?: string
}

/** Provider-neutral contract for card payments and accounting documents. */
export interface FinanceProvider {
  recordExpense(p: ExpensePayload): Promise<ProviderResult>
  createCardLink(chargeId: string, p: CardLinkPayload): Promise<ProviderResult>
  findSettledPayments(expected: SettledExpectation[], paymentId?: number): Promise<Map<string, string>>
}

export type SettledExpectation = { chargeId: string; customerId: number; amount: number; since: Date }

export function sumitProvider(creds: SumitCredentials): FinanceProvider {
  return {
    async recordExpense(p) {
      const res = await addSumitMaintenanceExpense(creds, {
        supplierExternalId: `bino-vendor:${vendorKey(p.vendor_name) ?? p.vendor_name}`,
        supplierName: p.vendor_name,
        expenseNumber: p.expense_number,
        date: p.date,
        amount: p.amount,
        category: p.category,
        description: p.description,
        draft: true,
      })
      return res.ok ? { ok: true, externalId: String(res.data.DocumentID) } : res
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
  return sumitProvider({ companyId, apiKey: creds.api_key })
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
    .select('id, client_id, project_id, provider, external_company_id, credentials_enc, is_test, is_active, card_payments_enabled')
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
    operation: 'expense' | 'card_link'
    entityId: string
    payload: ExpensePayload | CardLinkPayload
  }
): Promise<boolean> {
  const conn = await findFinanceConnection(admin, input.clientId, input.projectId, {
    cardOnly: input.operation === 'card_link',
  })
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

/**
 * Send pending outbox items once. An uncertain result is never retried
 * automatically because the provider may already have created the document.
 */
export async function processFinanceOutbox(
  admin: SupabaseClient,
  clientId: string,
  limit = 20,
  operations: Array<'expense' | 'card_link'> = ['expense', 'card_link']
) {
  if (!isFinanceSyncEnabled()) return { sent: 0, failed: 0 }
  const { data: items } = await admin
    .from('finance_sync_outbox')
    .select('id, project_id, connection_id, operation, entity_id, payload')
    .eq('client_id', clientId)
    .eq('status', 'pending')
    .in('operation', operations)
    .order('created_at')
    .limit(limit)

  let sent = 0
  let failed = 0
  const providers = new Map<string, FinanceProvider | null>()
  for (const item of items ?? []) {
    const connId = item.connection_id as string
    if (!providers.has(connId)) {
      const { data: conn } = await admin
        .from('finance_provider_connections')
        .select('id, client_id, project_id, provider, external_company_id, credentials_enc, is_test, is_active, card_payments_enabled')
        .eq('id', connId)
        .eq('client_id', clientId)
        .maybeSingle()
      providers.set(connId, conn?.is_active ? providerFor(conn as FinanceConnection) : null)
    }
    const provider = providers.get(connId)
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
      res =
        item.operation === 'expense'
          ? await provider.recordExpense(item.payload as ExpensePayload)
          : await provider.createCardLink(item.entity_id as string, item.payload as CardLinkPayload)
    } catch (e) {
      res = { ok: false, error: e instanceof Error ? e.message : 'provider error', uncertain: true }
    }

    await admin
      .from('finance_sync_outbox')
      .update(
        res.ok
          ? { status: 'done', external_id: res.externalId, result: res.data ?? null, updated_at: new Date().toISOString() }
          : {
              status: res.uncertain ? 'uncertain' : 'failed',
              last_error: res.error.slice(0, 500),
              updated_at: new Date().toISOString(),
            }
      )
      .eq('id', item.id)

    if (res.ok) {
      sent++
      await recordActivity(admin, {
        clientId,
        projectId: item.project_id as string | null,
        action: 'accounting_sync',
        dedupeKey: `accounting_sync:${item.id}`,
        summary: 'הועבר להנהלת החשבונות',
        entityType: 'finance_sync_outbox',
        entityId: item.id as string,
      })
    } else {
      failed++
      await openException(admin, {
        clientId,
        projectId: item.project_id as string | null,
        kind: 'accounting_sync',
        dedupeKey: `accounting_sync:${item.id}`,
        title: res.uncertain ? 'לא ברור אם המסמך נוצר בהנהלת החשבונות' : 'ההעברה להנהלת החשבונות נכשלה',
        detail: res.error.slice(0, 300),
        entityType: 'finance_sync_outbox',
        entityId: item.id as string,
      })
    }
  }
  return { sent, failed }
}
