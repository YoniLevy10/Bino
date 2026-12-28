import type { SupabaseClient } from '@supabase/supabase-js'

export type UnitRate = {
  unit_key: string
  unit_label: string
  amount: number | null
  payer_resident_id: string | null
  exempt: boolean
}

export function unitKey(label: string | null | undefined): string | null {
  const k = (label ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(דירה|דירת|apt\.?|apartment)\s*/i, '')
    .replace(/^0+(?=\d)/, '')
    .replace(/\s+/g, ' ')
  return k || null
}

const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** Normalize free-form period labels such as 12/2026, 2026-12 or דצמבר 2026 to YYYY-MM. */
export function normalizePeriod(label: string | null | undefined, fallbackYear?: number): string | null {
  const s = (label ?? '').trim().toLowerCase()
  if (!s) return null
  const fmt = (y: number, m: number) => (m >= 1 && m <= 12 ? `${y < 100 ? 2000 + y : y}-${String(m).padStart(2, '0')}` : null)
  let m = /(20\d{2})[-/.](\d{1,2})(?!\d)/.exec(s)
  if (m) return fmt(Number(m[1]), Number(m[2]))
  m = /(?<!\d)(\d{1,2})[-/.](20\d{2}|\d{2})(?!\d)/.exec(s)
  if (m) return fmt(Number(m[2]), Number(m[1]))
  const year = Number(/20\d{2}/.exec(s)?.[0] ?? fallbackYear)
  if (!year) return null
  const he = HE_MONTHS.findIndex((x) => s.includes(x))
  if (he >= 0) return fmt(year, he + 1)
  if (s.includes('מרס')) return fmt(year, 3)
  const en = EN_MONTHS.findIndex((x) => new RegExp(`\\b${x}`).test(s))
  return en >= 0 ? fmt(year, en + 1) : null
}

/** Whether an existing charge already covers this billing month. */
export function coversPeriod(
  charge: { period_label: string | null; title?: string | null; created_at?: string | null },
  period: string
): boolean {
  const createdYear = charge.created_at ? Number(charge.created_at.slice(0, 4)) : undefined
  if (charge.period_label?.trim()) return normalizePeriod(charge.period_label, createdYear) === period
  const fromTitle = normalizePeriod(charge.title, createdYear)
  if (fromTitle) return fromTitle === period
  // An unlabeled manual charge created this month is treated as this month's charge.
  return Boolean(charge.created_at?.startsWith(period))
}

export function parseUnitRatesCsv(text: string): Array<{ unit_label: string; amount: number | null; exempt: boolean }> {
  const out: Array<{ unit_label: string; amount: number | null; exempt: boolean }> = []
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''))
    if (cells.length < 2 || !cells[0]) continue
    const raw = cells[1].replace(/[₪\s]/g, '')
    if (/^(פטור|exempt|0)$/i.test(raw)) {
      out.push({ unit_label: cells[0], amount: null, exempt: true })
      continue
    }
    const amount = Number(raw)
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) continue
    out.push({ unit_label: cells[0], amount, exempt: false })
  }
  return out
}

export async function loadUnitRates(admin: SupabaseClient, clientId: string, projectId: string): Promise<Map<string, UnitRate>> {
  const { data, error } = await admin
    .from('building_unit_rates')
    .select('unit_key, unit_label, amount, payer_resident_id, exempt')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .limit(1000)
  if (error) throw new Error(error.message)
  return new Map(
    ((data ?? []) as UnitRate[]).map((r) => [r.unit_key, { ...r, amount: r.amount == null ? null : Number(r.amount) }])
  )
}
