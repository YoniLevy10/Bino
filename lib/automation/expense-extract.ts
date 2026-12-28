export type ExtractedExpense = {
  vendor_name: string | null
  invoice_number: string | null
  amount: number | null
  expense_date: string | null
  category_key: string | null
  confidence: number
}

export const EXPENSE_CATEGORY_RULES: Array<{ key: string; name_he: string; words: string[] }> = [
  { key: 'electricity', name_he: 'חשמל', words: ['חברת החשמל', 'חשבון חשמל', 'חשמל', 'iec', 'electric'] },
  { key: 'water', name_he: 'מים', words: ['תאגיד מים', 'תאגיד המים', 'חשבון מים', 'מי אביבים', 'מי שקמה', 'מים וביוב', 'water'] },
  { key: 'elevator', name_he: 'מעליות', words: ['מעלית', 'מעליות', 'elevator'] },
  { key: 'cleaning', name_he: 'ניקיון', words: ['ניקיון', 'נקיון', 'cleaning'] },
  { key: 'gardening', name_he: 'גינון', words: ['גינון', 'גנן', 'gardening'] },
  { key: 'plumbing', name_he: 'אינסטלציה', words: ['אינסטלציה', 'אינסטלטור', 'שרברב', 'plumbing'] },
  { key: 'insurance', name_he: 'ביטוח', words: ['ביטוח', 'insurance'] },
  { key: 'gas', name_he: 'גז', words: ['סופרגז', 'פזגז', 'אמישראגז', 'חשבון גז'] },
  { key: 'pest_control', name_he: 'הדברה', words: ['הדברה', 'מדביר'] },
]

export function detectExpenseCategory(text: string): string | null {
  const t = text.toLowerCase()
  for (const rule of EXPENSE_CATEGORY_RULES) {
    if (rule.words.some((w) => t.includes(w))) return rule.key
  }
  return null
}

export function vendorKey(name: string | null | undefined): string | null {
  const key = (name || '')
    .toLowerCase()
    .replace(/["'׳״]/g, '')
    .replace(/בעמ|בע״מ|ltd/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return key.length >= 2 ? key : null
}

const TOTAL_LABELS = /(סה["״']?כ\s*לתשלום|סך\s*הכל\s*לתשלום|לתשלום|סה["״']?כ|סך\s*הכל|total)/i

function parseMoney(s: string): number | null {
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Math.round(n * 100) / 100 : null
}

function amountsIn(line: string): number[] {
  const out: number[] = []
  const cleaned = line
    .replace(/\b\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*%/g, ' ')
  for (const m of cleaned.matchAll(/(?<![\d.])(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(?![\d])/g)) {
    const n = parseMoney(m[0])
    if (n != null) out.push(n)
  }
  return out
}

export function extractAmount(text: string): number | null {
  const lines = text.split(/\r?\n/)
  let fallback: number | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const label = TOTAL_LABELS.exec(line)
    if (!label) continue
    const after = amountsIn(line.slice(label.index + label[0].length))
    const candidates = after.length ? after : amountsIn(line).length ? amountsIn(line) : amountsIn(lines[i + 1] ?? '')
    if (!candidates.length) continue
    const value = Math.max(...candidates)
    if (/לתשלום/.test(label[0])) return value
    fallback = value
  }
  return fallback
}

export function extractDate(text: string): string | null {
  const m = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})\b/)
  if (m) {
    const d = Number(m[1])
    const mo = Number(m[2])
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    const dt = new Date(Date.UTC(y, mo - 1, d))
    if (dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100) {
      return dt.toISOString().slice(0, 10)
    }
  }
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/)
  return iso && isValidIsoDate(iso[0]) ? iso[0] : null
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

export function extractInvoiceNumber(text: string): string | null {
  const m = text.match(/(?:חשבונית(?:\s*מס)?(?:\s*קבלה)?|קבלה|invoice|מסמך)\s*(?:מס['׳]?|מספר|no\.?|#)?\s*[:#]?\s*(\d{3,12})/i)
  return m ? m[1] : null
}

export function senderDisplayName(sender: string | null | undefined): string | null {
  const s = (sender || '').trim()
  if (!s) return null
  const named = s.match(/^\s*"?([^"<]+?)"?\s*</)
  if (named && named[1].trim()) return named[1].trim().slice(0, 200)
  const domain = s.match(/@([^>\s]+)/)?.[1]
  return domain ? domain.split('.')[0] : s.slice(0, 200)
}

export function senderAddress(sender: string | null | undefined): string | null {
  const m = (sender || '').match(/[^\s<>"]+@[^\s<>"]+/)
  return m ? m[0].toLowerCase() : null
}

export function extractExpenseHeuristic(input: {
  text: string
  subject?: string | null
  sender?: string | null
}): ExtractedExpense {
  const all = `${input.subject ?? ''}\n${input.text}`
  const amount = extractAmount(input.text) ?? extractAmount(input.subject ?? '')
  const expense_date = extractDate(input.text)
  const invoice_number = extractInvoiceNumber(all)
  const vendor_name = senderDisplayName(input.sender)
  const category_key = detectExpenseCategory(`${all}\n${vendor_name ?? ''}`)
  let confidence = 0
  if (amount != null) confidence += 0.4
  if (expense_date) confidence += 0.15
  if (invoice_number) confidence += 0.15
  if (category_key) confidence += 0.1
  if (vendor_name) confidence += 0.1
  return {
    vendor_name,
    invoice_number,
    amount,
    expense_date,
    category_key,
    confidence: Math.round(confidence * 100) / 100,
  }
}

export type VendorMemory = { vendor_name: string; category_key: string | null; last_amount: number | null; times_seen: number }

/** Auto-record only for a vendor seen before, with an amount close to the last one. */
export function isExpenseConfident(e: ExtractedExpense, memory: VendorMemory | null): boolean {
  if (e.amount == null || !e.vendor_name || !memory || memory.times_seen < 1) return false
  if (e.confidence < 0.7) return false
  if (memory.last_amount == null) return false
  return e.amount <= memory.last_amount * 1.5 && e.amount >= memory.last_amount * 0.5
}
