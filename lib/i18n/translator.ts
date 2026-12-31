/**
 * Source-keyed translator. Hebrew is the canonical source language of the
 * codebase; this maps rendered Hebrew to the active locale using a static
 * catalog (exact strings + `{0}` patterns). Unknown text is user content and
 * is returned unchanged.
 */
export type Catalog = Record<string, string>

export type Translator = {
  (text: string): string
  /** Translate only when the whole string is known; otherwise null. */
  lookup: (text: string) => string | null
}

const HEBREW = /[\u05d0-\u05ea]/
export const hasHebrew = (s: string) => HEBREW.test(s)
export const normalizeSource = (s: string) => s.replace(/\s+/g, ' ').trim()

const PLACEHOLDER = /\{(\d+)\}/
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Pattern = { re: RegExp; anchor: string; out: string; weight: number; strict: boolean; open: boolean }

const SEPARATORS = /(\s+[·•|—–]\s+|\s+-\s+|:\s+|\s+\/\s+|\s*[←→]\s*)/
const EDGES = /^([^\p{L}\p{N}{("'\[]*)([\s\S]*?)([\s:.!?…,;←→›‹»«*]*)$/u

function buildPattern(key: string, out: string): Pattern | null {
  const parts = key.split(/\{(\d+)\}/)
  let src = '^'
  let weight = 0
  let anchor = ''
  let literal = ''
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      const edge = (i === 1 && !parts[0]) || (i === parts.length - 2 && !parts[i + 1])
      src += edge ? '(.*?)' : '(.+?)'
    } else {
      src += escapeRe(parts[i])
      literal += parts[i]
      const w = (parts[i].match(/[\u05d0-\u05ea]/g) || []).length
      weight += w
      if (parts[i].trim().length > anchor.length) anchor = parts[i].trim()
    }
  }
  if (!anchor) return null
  // Short, open-ended patterns ("{0} ימים", "של {0}") must not swallow user prose.
  const openEnded = /^\{\d+\}|\{\d+\}$/.test(key)
  const strict = weight < 5 || (openEnded && weight < 9 && !literal.includes(':'))
  return { re: new RegExp(src + '$'), anchor, out, weight, strict, open: openEnded }
}

export function createTranslator(catalog: Catalog): Translator {
  const exact = new Map<string, string>()
  const patterns: Pattern[] = []
  for (const key of Object.keys(catalog)) {
    if (PLACEHOLDER.test(key)) {
      const p = buildPattern(key, catalog[key])
      if (p) patterns.push(p)
    } else exact.set(key, catalog[key])
  }
  patterns.sort((a, b) => b.weight - a.weight)
  const cache = new Map<string, string>()

  const matchPattern = (key: string, depth: number): string | null => {
    if (key.length > 1200) return null
    for (const p of patterns) {
      if (!key.includes(p.anchor)) continue
      // Inside composite text, "בניין {0}" would mangle names such as "סביון — בניין דמו".
      if (depth > 0 && p.open && p.strict && HEBREW.test(key.replace(p.anchor, ''))) continue
      const m = p.re.exec(key)
      if (!m) continue
      const values: string[] = []
      let ok = true
      for (let i = 1; i < m.length; i++) {
        const raw = m[i]
        if (!HEBREW.test(raw)) {
          values.push(raw)
          continue
        }
        const inner = depth < 3 ? resolve(raw.trim(), depth + 1) : null
        if (inner == null && p.strict) {
          ok = false
          break
        }
        const value = inner ?? (depth < 3 ? compose(raw.trim(), depth + 1) : raw.trim())
        values.push(raw.replace(raw.trim(), () => value))
      }
      if (!ok) continue
      return p.out.replace(/\{(\d+)\}/g, (_, n) => values[Number(n)] ?? '')
    }
    return null
  }

  const resolve = (key: string, depth: number): string | null => {
    const hit = exact.get(key)
    if (hit !== undefined) return hit
    const edges = EDGES.exec(key)
    if (edges && edges[2] !== key && edges[2]) {
      const inner = exact.get(edges[2])
      if (inner !== undefined) return edges[1] + inner + edges[3]
    }
    const paren = /^(.+?)\s*\(([^()]+)\)$/.exec(key)
    const patterned = matchPattern(key, depth)
    if (patterned !== null) return patterned
    if (paren && !HEBREW.test(paren[2])) {
      const inner = exact.get(paren[1])
      if (inner !== undefined) return `${inner} (${paren[2]})`
    }
    if (edges && edges[2] !== key && edges[2] && depth < 3) {
      const inner = matchPattern(edges[2], depth + 1)
      if (inner !== null) return edges[1] + inner + edges[3]
    }
    return null
  }

  /** Composite labels such as "בניין · 3 תקלות" or "סטטוס: פתוח". */
  const compose = (key: string, depth: number): string => {
    if (depth > 3) return key
    const parts = key.split(SEPARATORS)
    if (parts.length > 1) {
      let changed = false
      const out = parts.map((part, i) => {
        if (i % 2 === 1 || !HEBREW.test(part)) return part
        const next = resolve(part.trim(), depth + 1) ?? compose(part.trim(), depth + 1)
        if (next !== part.trim()) changed = true
        return next
      })
      // Half-translated prose reads worse than the original; keep it only around a clear label.
      if (changed && out.some((part) => HEBREW.test(part))) {
        const labelled = parts.some((part, i) => i % 2 === 0 && (part.match(/[\u05d0-\u05ea]/g) || []).length >= 6 && exact.has(part.trim()))
        if (!labelled && !parts.some((part, i) => i % 2 === 1 && part.startsWith(':'))) return key
      }
      if (changed) return out.join('')
    }
    const paren = /^(.+?)\s*\(([^()]+)\)$/.exec(key)
    if (paren) {
      const a = HEBREW.test(paren[1]) ? resolve(paren[1], depth + 1) : paren[1]
      const b = HEBREW.test(paren[2]) ? resolve(paren[2], depth + 1) : paren[2]
      if (a !== null && b !== null) return `${a} (${b})`
    }
    if (key.includes(', ')) {
      const items = key.split(', ').map((part) => (HEBREW.test(part) ? resolve(part, depth + 1) : part))
      if (items.every((x) => x !== null)) return items.join(', ')
    }
    return key
  }

  const translateLine = (key: string): string => resolve(key, 0) ?? compose(key, 0)

  const translate = ((text: string) => {
    if (!text || !HEBREW.test(text)) return text
    const cached = cache.get(text)
    if (cached !== undefined) return cached
    const key = normalizeSource(text)
    let out = resolve(key, 0)
    if (out === null) {
      out = text.trim().includes('\n')
        ? text
            .trim()
            .split('\n')
            .map((line) => (HEBREW.test(line) ? translateLine(normalizeSource(line)) : line))
            .join('\n')
        : compose(key, 0)
      if (out === key) out = text.trim()
    }
    const lead = /^\s*/.exec(text)![0]
    const trail = /\s*$/.exec(text)![0]
    const result = lead + out + trail
    if (cache.size > 5000) cache.clear()
    cache.set(text, result)
    return result
  }) as Translator

  translate.lookup = (text: string) => (HEBREW.test(text) ? resolve(normalizeSource(text), 0) : null)
  return translate
}

/** Translate text nodes and display attributes of a generated HTML document. */
export function translateHtml(html: string, t: (s: string) => string, locale: string): string {
  const decode = (s: string) =>
    s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const encode = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const conv = (s: string) => {
    if (!HEBREW.test(s)) return s
    const decoded = decode(s)
    const out = t(decoded)
    return out === decoded ? s : encode(out)
  }
  return html
    .replace(/(<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>)|(<[^>]+>)|([^<]+)/gi, (m, raw, tag, text) => {
      if (raw) {
        return locale === 'he' ? raw : String(raw).replace(/direction:\s*rtl/g, 'direction:ltr').replace(/text-align:\s*right/g, 'text-align:left')
      }
      if (tag) {
        let next = String(tag).replace(/((?:placeholder|title|alt|aria-label)=)(["'])([^"']*)\2/g, (_, a, q, v) => a + q + conv(v) + q)
        if (locale !== 'he') {
          next = next
            .replace(/dir=(["'])rtl\1/g, 'dir="ltr"')
            .replace(/direction:\s*rtl/g, 'direction:ltr')
            .replace(/text-align:\s*right/g, 'text-align:left')
          if (/^<html/i.test(next)) next = next.replace(/lang=(["'])he(-IL)?\1/, `lang="${locale}"`)
        }
        return next
      }
      return text ? conv(text) : m
    })
}
