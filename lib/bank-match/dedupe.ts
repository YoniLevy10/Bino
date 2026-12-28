import type { SupabaseClient } from '@supabase/supabase-js'

type Tx = { id: string; amount: number; direction?: string | null; booked_at: string | null; source: string; match_status: string; external_sk: string | null }

export function txFingerprint(amount: number, bookedAt: string | null, direction?: string | null): string {
  const dir = direction || (Number(amount) < 0 ? 'debit' : 'credit')
  return `${(bookedAt ?? '').slice(0, 10)}|${dir}|${Math.abs(Number(amount)).toFixed(2)}`
}

/**
 * Pair file-imported and open-banking copies of the same movement one to one.
 * Returns the ids that should be ignored as duplicates.
 */
export function findCrossSourceDuplicates(rows: Tx[]): string[] {
  const groups = new Map<string, { csv: Tx[]; fin: Tx[] }>()
  for (const r of rows) {
    if (!r.booked_at) continue
    const k = txFingerprint(r.amount, r.booked_at, r.direction)
    const g = groups.get(k) ?? { csv: [], fin: [] }
    if (r.source === 'financy') g.fin.push(r)
    else if (r.source === 'csv') g.csv.push(r)
    groups.set(k, g)
  }
  const matched = (t: Tx) => t.match_status === 'matched_charge' || t.match_status === 'matched_expense'
  const out: string[] = []
  for (const g of groups.values()) {
    const order = (a: Tx, b: Tx) => Number(matched(b)) - Number(matched(a)) || (a.external_sk ?? '').localeCompare(b.external_sk ?? '')
    const csv = [...g.csv].sort(order)
    const fin = [...g.fin].sort(order)
    for (let i = 0; i < Math.min(csv.length, fin.length); i++) {
      const drop = matched(csv[i]) && !matched(fin[i]) ? fin[i] : csv[i]
      if (!matched(drop) && drop.match_status !== 'ignored') out.push(drop.id)
    }
  }
  return out
}

export async function dedupeBuildingTransactions(admin: SupabaseClient, clientId: string, projectId: string, since: string) {
  const { data } = await admin
    .from('bank_transactions')
    .select('id, amount, direction, booked_at, source, match_status, external_sk')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .gte('booked_at', since)
    .limit(2000)
  const rows = (data ?? []) as Tx[]
  if (!rows.some((r) => r.source === 'csv') || !rows.some((r) => r.source === 'financy')) return 0
  const ids = findCrossSourceDuplicates(rows)
  if (!ids.length) return 0
  await admin
    .from('bank_transactions')
    .update({ match_status: 'ignored', suggested_charge_id: null })
    .eq('client_id', clientId)
    .in('id', ids)
    .in('match_status', ['unmatched', 'suggested', 'unmatched_after_revoke'])
  return ids.length
}
