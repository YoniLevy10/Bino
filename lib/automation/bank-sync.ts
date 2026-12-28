import type { SupabaseClient } from '@supabase/supabase-js'
import { isFinancyBankSyncEnabled } from '@/lib/bank/flags'
import { isFinancyCredentialsComplete } from '@/lib/bank/financy-auth'
import { extractDebtorPaymentAccount } from '@/lib/bank/financy-gateway'
import { syncFinancyAccountsAndTransactions } from '@/lib/bank/sync-accounts-transactions'
import { buildIsraeliBban, parseIsraeliBban } from '@/lib/bank-match/bban'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { loadActivePolicies, openException, resolveExceptionsFor } from '@/lib/automation/store'

const HOUR = 3_600_000

export async function syncClientBank(admin: SupabaseClient, clientId: string, days = 30) {
  if (!isBuildingFinancePlatformEnabled() || !isFinancyBankSyncEnabled()) return null
  const { data: row } = await admin
    .from('clients')
    .select('financy_enabled, financy_client_id, financy_client_secret, financy_user_id')
    .eq('id', clientId)
    .maybeSingle()
  if (!row?.financy_enabled) return null
  const creds = {
    clientId: (row.financy_client_id as string) || '',
    clientSecret: (row.financy_client_secret as string) || '',
    userId: (row.financy_user_id as string) || '',
  }
  if (!isFinancyCredentialsComplete(creds)) return null
  const dateFrom = new Date(Date.now() - days * 24 * HOUR).toISOString().slice(0, 10)
  return syncFinancyAccountsAndTransactions({ admin, clientId, creds, dateFrom })
}

export function isBankDataStale(input: { linked: boolean; syncedAt: string | null; importedAt: string | null }, now = Date.now()) {
  const age = (t: string | null) => (t ? now - Date.parse(t) : Infinity)
  if (input.linked) return age(input.syncedAt) > 36 * HOUR && age(input.importedAt) > 36 * HOUR
  return age(input.importedAt) > 7 * 24 * HOUR
}

/**
 * Refresh open banking and return buildings whose bank data is too old to
 * trust for payment reminders.
 */
export async function staleBankBuildings(admin: SupabaseClient, clientId: string): Promise<Set<string>> {
  const stale = new Set<string>()
  const [links, accounts] = await Promise.all([
    admin.from('building_bank_links').select('project_id, bank_account_id').eq('client_id', clientId).limit(200),
    admin.from('building_bank_accounts').select('project_id, last_import_at').eq('client_id', clientId).eq('is_active', true).limit(200),
  ])
  const linkRows = links.data ?? []
  const imported = new Map((accounts.data ?? []).map((a) => [a.project_id as string, (a.last_import_at as string | null) ?? null]))
  const ids = linkRows.map((l) => l.bank_account_id as string)
  const readSync = async () => {
    if (!ids.length) return new Map<string, string | null>()
    const { data } = await admin.from('bank_accounts').select('id, synced_at').eq('client_id', clientId).in('id', ids)
    return new Map((data ?? []).map((a) => [a.id as string, (a.synced_at as string | null) ?? null]))
  }
  let synced = await readSync()
  if (ids.some((id) => Date.now() - Date.parse(synced.get(id) ?? '1970-01-01') > 3 * HOUR)) {
    await syncClientBank(admin, clientId, 14)
    synced = await readSync()
  }
  const byProject = new Map<string, string | null>()
  for (const l of linkRows) {
    const p = l.project_id as string
    const t = synced.get(l.bank_account_id as string) ?? null
    const prev = byProject.get(p)
    if (!prev || (t && t > prev)) byProject.set(p, t)
  }
  const week = new Date().toISOString().slice(0, 10)
  for (const projectId of new Set([...byProject.keys(), ...imported.keys()])) {
    const linked = byProject.has(projectId)
    if (isBankDataStale({ linked, syncedAt: byProject.get(projectId) ?? null, importedAt: imported.get(projectId) ?? null })) {
      stale.add(projectId)
      await openException(admin, {
        clientId,
        projectId,
        kind: 'bank_stale',
        dedupeKey: `bank_stale:${projectId}:${week.slice(0, 7)}:${Math.floor(Number(week.slice(8)) / 7)}`,
        title: 'נתוני הבנק לא מעודכנים',
        detail: linked
          ? 'הסנכרון מול הבנק לא עודכן יותר מיום. תזכורות התשלום ממתינות.'
          : 'עבר יותר משבוע מאז ייבוא קובץ הבנק. תזכורות התשלום ממתינות.',
        entityType: 'bank_data',
        entityId: projectId,
      })
    } else {
      await resolveExceptionsFor(admin, clientId, 'bank_data', projectId)
    }
  }
  return stale
}

/** Whether a file import may apply matches on its own for this tenant. */
export async function bankAutoApplyAllowed(admin: SupabaseClient, clientId: string): Promise<boolean> {
  if (!isAutomationEnabled()) return false
  const { policies } = await loadActivePolicies(admin, clientId)
  return policies.bank_match.mode === 'auto'
}

export function accountDetailsFromFinancy(raw: Record<string, unknown> | null | undefined) {
  const acct = extractDebtorPaymentAccount(raw)
  if (!acct) return null
  const iban = typeof raw?.iban === 'string' && raw.iban.trim() ? raw.iban.replace(/\s+/g, '').toUpperCase() : null
  if (acct.accountType === 'bban') {
    const p = parseIsraeliBban(acct.accountNumber)
    if (p) {
      return {
        bank_code: p.bankCode,
        branch_number: p.branchNumber,
        account_number: p.accountNumber,
        bban: buildIsraeliBban(p),
        iban,
      }
    }
  }
  const value = acct.accountType === 'iban' ? acct.accountNumber : iban
  if (!value) return null
  const m = /^IL\d{2}(\d{3})(\d{3})(\d{13})$/.exec(value)
  if (m) {
    const p = { bankCode: m[1].slice(1), branchNumber: m[2], accountNumber: m[3].replace(/^0+/, '') }
    return { bank_code: p.bankCode, branch_number: p.branchNumber, account_number: p.accountNumber, bban: buildIsraeliBban(p), iban: value }
  }
  return { iban: value }
}

export async function fillBuildingAccountFromFinancy(admin: SupabaseClient, clientId: string, projectId: string, accountId: string) {
  const { data: existing } = await admin
    .from('building_bank_accounts')
    .select('id, account_number, iban')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('is_active', true)
    .maybeSingle()
  if (existing?.account_number || existing?.iban) return false
  const { data: acct } = await admin.from('bank_accounts').select('raw, display_name').eq('id', accountId).eq('client_id', clientId).maybeSingle()
  const details = accountDetailsFromFinancy(acct?.raw as Record<string, unknown> | null)
  if (!details) return false
  const row = { ...details, display_name: acct?.display_name ?? null, updated_at: new Date().toISOString() }
  const { error } = existing
    ? await admin.from('building_bank_accounts').update(row).eq('id', existing.id).eq('client_id', clientId)
    : await admin.from('building_bank_accounts').insert({ ...row, client_id: clientId, project_id: projectId, is_active: true })
  return !error
}
