/**
 * Detects an explicitly stated building address that is not one of the
 * resident's own buildings, so the report is not filed under their building.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizeBuildingSearchText } from '@/lib/whatsapp/whatsapp-building-search'
import { normalizeScopeText } from '@/lib/whatsapp/whatsapp-emergency'
import type { ProjectRow } from '@/lib/whatsapp/whatsapp-interactive'

type Addr = { street: string[]; num: string }

const norm = (t: string) => normalizeBuildingSearchText(normalizeScopeText(t).replace(/'/g, ''))
const set = (s: string) => new Set(s.split(' ').map(norm))

const FILLER = set('רחוב רח ברחוב שדרות שד בשדרות דרך בדרך סמטת סמטה כתובת בכתובת הכתובת בניין בבניין הבניין street st road rd avenue ave blvd boulevard rue av building at in')
/** Words that introduce a number inside a building or a quantity. */
const NOT_STREET = set(
  'לובי מסדרון חניון מפלס מרתף מחסנים גג מדרגות מעליות חניית שלנו שלי שלכם lobby corridor hallway basement garage stairwell stairs storage ' +
    'נזילה תקלה בעיה קוד שלט מונה נורה נורות מנורה ברז צינור טור שורה leak light code קומה קומת בקומה בקומת לקומה מקומה דירה דירת בדירה בדירת לדירה מדירה חניה חנייה בחניה חניות מחסן במחסן מעלית במעלית ' +
    'כניסה בכניסה אגף באגף מגדל במגדל דלת שער בשער לוח ארון משאבה עמדה בעמדה חדר בחדר תא מספר מס תקלה קריאה פנייה ' +
    'שעה בשעה משעה עד לפני אחרי כבר עוד יש אין של זה אני אנחנו גר גרה גרים ליד מול בין מאז היום אתמול מחר בערך כ ' +
    'ינואר פברואר מרץ אפריל מאי יוני יולי אוגוסט ספטמבר אוקטובר נובמבר דצמבר ' +
    'floor level apartment apt unit flat room parking spot space elevator lift entrance gate door wing tower block ' +
    'number no ticket request since for about after before over under last past next the a an is are was and or to ' +
    'from on of with near by than only all around another these those have has there my our ' +
    'etage appartement appt numero depuis il y a pendant vers dans le la les de du des et ou porte ascenseur place'
)
const UNIT_AFTER = set('ימים יום שעות שעה דקות שבועות חודשים שנים פעמים נורות דירות קומות מטר מטרים שח שקל שקלים אנשים דיירים מעלות בבוקר בערב בלילה days day hours hour minutes weeks months years times floors lights people shekels nis am pm jours heures semaines fois')

const INSIDE = new Set('קומה דירה כניסה floor apt apartment unit entrance entr'.split(' '))
const isNum = (w: string) => /^\d{1,4}[א-תa-z]?$/.test(w)
const words = (t: string) => norm(t).split(' ').filter(Boolean)
const isHe = (w: string) => /[א-ת]/.test(w)

function parse(text: string): Addr | null {
  // normalizeBuildingSearchText drops street words; keep raw for detection below.
  const raw = rawWords(text.split(',')[0])
  const r = raw.findIndex(isNum)
  if (r < 0) return null
  // A floor or apartment number is never a house number.
  if (r > 0 && INSIDE.has(raw[r - 1])) return null
  const w = words(text.split(',')[0])
  const i = w.findIndex(isNum)
  if (i < 0) return null
  const side = i > 0 ? w.slice(Math.max(0, i - 4), i) : w.slice(1, 5)
  const street = side.filter((x) => !FILLER.has(x) && !/^\d/.test(x) && x.length >= 2)
  if (!street.length) return null
  return { street, num: w[i].replace(/\D/g, '') }
}

function rawWords(t: string): string[] {
  return normalizeScopeText(t).replace(/'/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function plausible(a: Addr | null): a is Addr {
  if (!a) return false
  const last = a.street[a.street.length - 1]
  return !NOT_STREET.has(last) && !NOT_STREET.has(a.street[0]) && !(isHe(last) && NOT_STREET.has(last.slice(1)))
}

/** Deterministic extraction, used only for unmistakable forms. */
export function explicitAddressInText(text: string, allowBare = true): string | null {
  const t = normalizeScopeText(text).replace(/'/g, '')
  const marked =
    t.match(/(?:^|[^\p{L}])(?:[בלמ]?רחוב|רח|ב?שדרות|ב?כתובת(?:\s+היא)?|הכתובת(?:\s+היא)?|(?:ה)?בניין\s+הוא)\s*:?\s+((?:[א-ת]+\s+){1,3}\d{1,4}[א-ת]?)(?!\d)/u) ||
    t.match(/(?:^|[^\p{L}])(?:address(?:\s+is)?|adresse(?:\s+est)?|(?:at|au)\s+(?=\d))\s*:?\s*((?:\d{1,4}[a-z]?\s+)?(?:[a-z]+\s+){1,4}(?:\d{1,4}[a-z]?|street|st|road|rd|avenue|ave|blvd|boulevard))(?![\p{L}\d])/u) ||
    t.match(/(?:^|[^\p{L}\d])(\d{1,4}\s+(?:rue|avenue|boulevard)\s+(?:[a-z]+\s*){1,3})/u)
  if (marked && plausible(parse(marked[1]))) return marked[1].trim()

  // The whole message is "street 12".
  if (!allowBare) return null
  const bare = t.replace(/[.!?]+$/, '').trim()
  if (/^(?:[א-תa-z]+\s+){1,3}\d{1,4}[א-תa-z]?$/.test(bare) && plausible(parse(bare))) return bare
  return null
}

function projectAddrs(p: ProjectRow): Addr[] {
  return [p.address, p.address_en, p.name].map((v) => (v ? parse(v) : null)).filter((a): a is Addr => Boolean(a))
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const strip = (x: string) => (isHe(x) && /^[בלמהו]/.test(x) && x.length > 3 ? x.slice(1) : x)
  if (strip(a) === b || strip(b) === a) return true
  return Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= 1
}

/** 'same' | 'different' | 'unknown' for one stated address against one building. */
export function compareAddress(stated: string, p: ProjectRow): 'same' | 'different' | 'unknown' {
  const a = parse(stated)
  const own = projectAddrs(p)
  if (!a || !own.length) return 'unknown'
  let comparable = false
  for (const o of own) {
    if (isHe(o.street[0]) !== isHe(a.street[0])) continue
    comparable = true
    if (o.num === a.num && a.street.some((x) => o.street.some((y) => sameWord(x, y)))) return 'same'
  }
  return comparable ? 'different' : 'unknown'
}

/**
 * Returns the stated address when it clearly is none of `own`.
 * `others` are the tenant's remaining buildings; they only confirm a match.
 */
export function findForeignAddress(input: {
  text: string
  own: ProjectRow[]
  others?: ProjectRow[]
  modelAddress?: string | null
  modelSaysOther?: boolean
  /** The resident is answering a question about which building. */
  askedForBuilding?: boolean
}): string | null {
  const { text, own } = input
  if (!own.length) return null
  const candidates: Array<{ addr: string; fromModel: boolean }> = []
  const host = explicitAddressInText(text, Boolean(input.askedForBuilding))
  if (host) candidates.push({ addr: host, fromModel: false })
  else {
    // An unmarked "word 12" is usually a spot inside the building. Without the
    // model's reading, only another number on the resident's own street counts.
    const bare = explicitAddressInText(text)
    const b = bare ? parse(bare) : null
    const end = (a: Addr) => a.street[a.street.length - 1]
    if (bare && b && own.some((p) => projectAddrs(p).some((o) => sameWord(end(o), end(b))))) {
      candidates.push({ addr: bare, fromModel: false })
    }
  }
  const m = input.modelAddress?.trim()
  if (m) {
    const a = parse(m)
    const said = rawWords(text).map((w) => w.replace(/\D/g, ''))
    // The model may only point at a numbered address the resident actually wrote.
    if (plausible(a) && said.includes(a.num)) {
      const w = rawWords(text)
      const at = w.findIndex((x) => x.replace(/\D/g, '') === a.num)
      const before = norm(w[at - 1] || '')
      const after = norm(w[at + 1] || '')
      if (!NOT_STREET.has(before) && !UNIT_AFTER.has(after)) candidates.push({ addr: m, fromModel: true })
    }
  }
  // An unmarked mention of another building this tenant manages.
  for (const o of input.others ?? []) {
    for (const oa of projectAddrs(o)) {
      const w = words(text)
      const i = w.findIndex((x, k) => k > 0 && x.replace(/\D/g, '') === oa.num && isNum(x) && sameWord(w[k - 1], oa.street[oa.street.length - 1]))
      if (i > 0) candidates.push({ addr: `${oa.street.join(' ')} ${oa.num}`, fromModel: false })
    }
  }

  for (const c of candidates) {
    const verdicts = own.map((p) => compareAddress(c.addr, p))
    if (verdicts.includes('same')) return null
    if (verdicts.every((v) => v === 'different')) return c.addr
    // Different scripts or no stored address: need corroboration.
    if (c.fromModel && input.modelSaysOther && own.every((p) => projectAddrs(p).length > 0)) return c.addr
    if ((input.others ?? []).some((p) => compareAddress(c.addr, p) === 'same')) return c.addr
  }
  return null
}

const FOREIGN_MARK = {
  he: 'הכתובת שציינתם אינה משויכת למספר הטלפון שלכם',
  en: 'The address you gave is not linked to your phone number',
  fr: "L'adresse indiquée n'est pas associée à votre numéro",
  es: 'La dirección indicada no está vinculada a su número de teléfono',
  ru: 'Указанный адрес не привязан к вашему номеру телефона',
}

export function foreignAddressReply(own: ProjectRow[], lang: ResidentLang): string {
  const list = own
    .slice(0, 8)
    .map((p) => {
      const addr = (p.address || '').trim()
      return addr && addr !== p.name ? `${p.name} (${addr})` : p.name
    })
    .join(', ')
  if (lang === 'en') {
    return `${FOREIGN_MARK.en}, so no request was opened. Your registered building: ${list}. If the issue is there, describe it again. For another building, ask for a manager.`
  }
  if (lang === 'fr') {
    return `${FOREIGN_MARK.fr}, aucune demande n'a donc été créée. Votre immeuble enregistré : ${list}. Si le problème s'y trouve, décrivez-le à nouveau. Pour un autre immeuble, demandez un conseiller.`
  }
  if (lang === 'es') {
    return `${FOREIGN_MARK.es}, así que no se abrió ninguna solicitud. Su edificio registrado: ${list}. Si el problema está allí, descríbalo de nuevo. Para otro edificio, pida un agente.`
  }
  if (lang === 'ru') {
    return `${FOREIGN_MARK.ru}, поэтому заявка не открыта. Ваше зарегистрированное здание: ${list}. Если проблема там, опишите её ещё раз. По другому зданию позовите оператора.`
  }
  return `${FOREIGN_MARK.he}, ולכן לא נפתחה קריאה. הבניין הרשום עבורכם: ${list}. אם התקלה שם, כתבו אותה שוב. לבניין אחר אפשר לבקש נציג.`
}

export function isForeignAddressReply(text: string): boolean {
  return Object.values(FOREIGN_MARK).some((m) => text.startsWith(m))
}

/** Cheap pre-check so ordinary messages cost no extra lookups. */
export function mayStateAddress(text: string): boolean {
  return /\d/.test(text) && /\p{L}{2}/u.test(text)
}

/** The whole message is exactly one of these buildings' stored names or addresses. */
export function isExactOwnAddress(text: string, own: ProjectRow[]): boolean {
  const key = (v: string) => normalizeScopeText(v).replace(/[.!?]+$/, '').trim()
  const k = key(text)
  return Boolean(k) && own.some((p) => [p.name, p.address, p.address_en].some((v) => v && key(v) === k))
}
