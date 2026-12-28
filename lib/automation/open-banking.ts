import type { SupabaseClient } from '@supabase/supabase-js'
import { isAutomationEnabled } from '@/lib/automation/flags'

type RawTx = Record<string, unknown>

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function nested(obj: unknown, key: string): string | null {
  return obj && typeof obj === 'object' ? str((obj as RawTx)[key]) : null
}

/** Derive direction and the other party's name from an open-banking transaction. */
export function normalizeOpenBankingTx(raw: RawTx, amount: number) {
  const direction: 'credit' | 'debit' = amount < 0 ? 'debit' : 'credit'
  const debtor = str(raw.debtorName) ?? nested(raw.debtor, 'name')
  const creditor = str(raw.creditorName) ?? nested(raw.creditor, 'name')
  const merchant = str(raw.merchantName)
  const counterparty = direction === 'credit' ? debtor ?? merchant : creditor ?? merchant
  const description = nested(raw.description, 'description') ?? nested(raw.description, 'fixedText')
  const extra = nested(raw.description, 'additionalInfo')
  const reference = str(raw.entryReference) ?? str(raw.reference) ?? str(raw.endToEndId)
  return {
    direction,
    counterparty,
    reference,
    description: [description, extra && extra !== description ? extra : null].filter(Boolean).join(' · ') || null,
    duplicate: raw.isDuplicate === true,
  }
}

export async function loadBankLinks(admin: SupabaseClient, clientId: string): Promise<Map<string, string>> {
  const links = new Map<string, string>()
  if (!isAutomationEnabled()) return links
  const { data, error } = await admin
    .from('building_bank_links')
    .select('bank_account_id, project_id')
    .eq('client_id', clientId)
    .limit(200)
  if (error) return links
  for (const row of data ?? []) links.set(row.bank_account_id as string, row.project_id as string)
  return links
}

/** Fields to merge into a synced transaction when its account belongs to a building. */
export function buildingFieldsForTx(raw: RawTx, amount: number, projectId: string) {
  const n = normalizeOpenBankingTx(raw, amount)
  return {
    project_id: projectId,
    direction: n.direction,
    counterparty: n.counterparty,
    reference: n.reference,
    ...(n.description ? { description: n.description } : {}),
  }
}

/** Attach recently synced transactions of a newly linked account to its building. */
export async function backfillLinkedAccount(
  admin: SupabaseClient,
  clientId: string,
  bankAccountId: string,
  projectId: string
): Promise<number> {
  const { data } = await admin
    .from('bank_transactions')
    .select('id, amount, raw')
    .eq('client_id', clientId)
    .eq('bank_account_id', bankAccountId)
    .order('booked_at', { ascending: false })
    .limit(300)
  let updated = 0
  for (const row of data ?? []) {
    const raw = (row.raw ?? {}) as RawTx
    const { error } = await admin
      .from('bank_transactions')
      .update(buildingFieldsForTx(raw, Number(row.amount), projectId))
      .eq('id', row.id)
      .eq('client_id', clientId)
    if (!error) updated++
  }
  return updated
}
