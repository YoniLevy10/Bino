import type { SupabaseClient } from '@supabase/supabase-js'
import { payerTokens } from '@/lib/bank-match/known-payers'
import { senderAddress, vendorKey } from '@/lib/automation/expense-extract'

export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/["'׳״]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function containsPhrase(haystack: string, phrase: string | null | undefined): boolean {
  const p = normalizeText(phrase ?? '')
  if (p.length < 3) return false
  const hay = ` ${haystack} `
  if (hay.includes(` ${p} `)) return true
  // Hebrew attaches short prepositions to the following word.
  return /^[\u05D0-\u05EA]/.test(p) && ['ו', 'ב', 'ל', 'מ', 'ה', 'ש', 'וב', 'ול', 'מה', 'שה', 'כש'].some((x) => hay.includes(` ${x}${p} `))
}

export type BuildingHint = { id: string; name: string; address?: string | null; keywords?: string[] }

/** Find the single building named or addressed inside a document. */
export function buildingFromText(text: string, buildings: BuildingHint[]): string | null {
  const hay = normalizeText(text.slice(0, 30_000))
  if (!hay) return null
  const kw = buildings.filter((b) => b.keywords?.some((k) => containsPhrase(hay, k)))
  if (kw.length === 1) return kw[0].id
  if (kw.length > 1) return null
  const hits = buildings.filter((b) => containsPhrase(hay, b.name) || containsPhrase(hay, b.address?.split(',')[0]))
  return hits.length === 1 ? hits[0].id : null
}

export async function loadBuildingHints(admin: SupabaseClient, clientId: string): Promise<BuildingHint[]> {
  const [projects, inboxes] = await Promise.all([
    admin.from('projects').select('id, name, address').eq('client_id', clientId).limit(300),
    admin.from('building_expense_inboxes').select('project_id, match_keywords').eq('client_id', clientId).eq('is_active', true).limit(300),
  ])
  const kw = new Map((inboxes.data ?? []).map((i) => [i.project_id as string, (i.match_keywords as string[]) ?? []]))
  return (projects.data ?? []).map((p) => ({
    id: p.id as string,
    name: (p.name as string) ?? '',
    address: (p.address as string | null) ?? null,
    keywords: kw.get(p.id as string) ?? [],
  }))
}

/** Learn from past choices: a vendor booked only in one building belongs there. */
export async function learnedBuilding(admin: SupabaseClient, clientId: string, sender: string | null | undefined, vendor: string | null) {
  const keys = [vendorKey(vendor), senderAddress(sender)].filter((k): k is string => Boolean(k))
  if (!keys.length) return null
  const { data } = await admin
    .from('building_vendor_memory')
    .select('project_id, vendor_key, times_seen')
    .eq('client_id', clientId)
    .in('vendor_key', keys)
    .limit(20)
  for (const key of keys) {
    const rows = (data ?? []).filter((r) => r.vendor_key === key)
    if (rows.length === 1 && Number(rows[0].times_seen) >= 2) return rows[0].project_id as string
  }
  return null
}

export type TicketCandidate = {
  id: string
  assigned_worker_id: string | null
  created_at: string | null
  closed_at: string | null
  vendor_name?: string | null
}

/** Link an expense to the ticket it most likely paid for. */
export function pickTicketForExpense(
  e: { date: string; vendor: string | null; workerId?: string | null },
  tickets: TicketCandidate[]
): string | null {
  const day = Date.parse(e.date)
  const near = tickets.filter((t) => {
    const opened = t.created_at ? Date.parse(t.created_at) : NaN
    const closed = t.closed_at ? Date.parse(t.closed_at) : Date.now()
    return Number.isFinite(opened) && day >= opened - 86_400_000 && day <= closed + 14 * 86_400_000
  })
  const vendor = new Set(payerTokens(e.vendor))
  const byVendor = near.filter((t) => payerTokens(t.vendor_name).some((x) => x.length >= 3 && vendor.has(x)))
  if (byVendor.length === 1) return byVendor[0].id
  if (e.workerId) {
    const byWorker = near.filter((t) => t.assigned_worker_id === e.workerId)
    if (byWorker.length === 1) return byWorker[0].id
  }
  return null
}

export async function findTicketForExpense(
  admin: SupabaseClient,
  input: { clientId: string; projectId: string; date: string; vendor: string | null; workerId?: string | null }
): Promise<string | null> {
  const from = new Date(Date.parse(input.date) - 60 * 86_400_000).toISOString()
  const to = new Date(Date.parse(input.date) + 2 * 86_400_000).toISOString()
  const { data } = await admin
    .from('tickets')
    .select('id, assigned_worker_id, created_at, closed_at')
    .eq('client_id', input.clientId)
    .eq('project_id', input.projectId)
    .is('deleted_at', null)
    .gte('created_at', from)
    .lte('created_at', to)
    .limit(100)
  const tickets = (data ?? []) as TicketCandidate[]
  if (!tickets.length) return null
  const { data: dispatches } = await admin
    .from('ticket_dispatches')
    .select('ticket_id, professionals ( full_name )')
    .eq('client_id', input.clientId)
    .in('ticket_id', tickets.map((t) => t.id))
    .in('status', ['accepted', 'completed'])
    .not('professional_id', 'is', null)
  const vendors = new Map<string, string>()
  for (const d of dispatches ?? []) {
    const p = d.professionals as unknown as { full_name?: string } | Array<{ full_name?: string }> | null
    const name = (Array.isArray(p) ? p[0] : p)?.full_name
    if (name) vendors.set(d.ticket_id as string, name)
  }
  return pickTicketForExpense(input, tickets.map((t) => ({ ...t, vendor_name: vendors.get(t.id) ?? null })))
}
