import { translateIn } from '@/lib/i18n/runtime'

/** Separator stored in DB between language blocks (shown as one WhatsApp message). */
export const BILINGUAL_TEMPLATE_SEPARATOR = '\n\n———\n\n'

/** Placeholder that survives trimming and keeps block positions stable. */
const EMPTY_BLOCK = '\u200b'

export type TrilingualTemplateParts = { he: string; fr: string; en: string; es: string; ru: string }

/** @deprecated use TrilingualTemplateParts — kept for existing imports */
export type BilingualTemplateParts = TrilingualTemplateParts

/** True when the line likely starts a Latin-script block (legacy HE+EN templates in DB). */
function isLikelyLatinLine(line: string): boolean {
  const t = line.trim()
  if (!t) return false
  return /^({{[^}]+}},?\s*)?[A-Za-zÀ-ÿ❌✅🖼️📍🚨]/.test(t)
}

function splitLegacyBilingual(raw: string): { he: string; fr: string; en: string } | null {
  const lines = raw.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!isLikelyLatinLine(lines[i])) continue
    if (i === 0) continue

    let blankRunStart = i
    while (blankRunStart > 0 && lines[blankRunStart - 1].trim() === '') blankRunStart--
    if (blankRunStart === 0) continue

    const he = lines.slice(0, blankRunStart).join('\n').trim()
    const en = lines.slice(i).join('\n').trim()
    if (he && en) return { he, fr: '', en }
  }
  return null
}

export function splitTrilingualTemplate(text: string): TrilingualTemplateParts {
  const empty = { he: '', fr: '', en: '', es: '', ru: '' }
  const raw = text.trim()
  if (!raw) return empty

  if (raw.includes(BILINGUAL_TEMPLATE_SEPARATOR)) {
    const parts = raw.split(BILINGUAL_TEMPLATE_SEPARATOR).map((p) => p.replace(/\u200b/g, '').trim())
    if (parts.length >= 5) {
      return { he: parts[0], fr: parts[1], en: parts[2], es: parts[3], ru: parts.slice(4).join(BILINGUAL_TEMPLATE_SEPARATOR).trim() }
    }
    if (parts.length >= 3) {
      return { he: parts[0], fr: parts[1], en: parts.slice(2).join(BILINGUAL_TEMPLATE_SEPARATOR).trim(), es: '', ru: '' }
    }
    if (parts.length === 2) {
      return { he: parts[0], fr: '', en: parts[1], es: '', ru: '' }
    }
    return { he: parts[0] ?? '', fr: '', en: '', es: '', ru: '' }
  }

  const legacy = splitLegacyBilingual(raw)
  if (legacy) return { ...legacy, es: '', ru: '' }

  return { he: raw, fr: '', en: '', es: '', ru: '' }
}

/** @deprecated use splitTrilingualTemplate */
export const splitBilingualTemplate = splitTrilingualTemplate

export function joinTrilingualTemplate(he: string, fr: string, en: string, es = '', ru = ''): string {
  const blocks = [he.trim(), fr.trim(), en.trim(), es.trim(), ru.trim()]
  // Five-language templates keep fixed positions so an empty block cannot shift the rest.
  if (blocks[3] || blocks[4]) return blocks.map((b) => b || EMPTY_BLOCK).join(BILINGUAL_TEMPLATE_SEPARATOR)
  return blocks.filter((b) => b.length > 0).join(BILINGUAL_TEMPLATE_SEPARATOR)
}

/** Fill missing FR/EN (or empty HE) from defaults — legacy DB rows are often Hebrew-only. */
export function mergeTrilingualWithDefaults(stored: string, defaults: string): string {
  const s = splitTrilingualTemplate(stored)
  const d = splitTrilingualTemplate(defaults)
  return joinTrilingualTemplate(
    s.he.trim() || d.he,
    s.fr.trim() || d.fr,
    s.en.trim() || d.en,
    s.es.trim() || d.es,
    s.ru.trim() || d.ru
  )
}

/** @deprecated use joinTrilingualTemplate */
export function joinBilingualTemplate(he: string, en: string): string {
  return joinTrilingualTemplate(he, '', en)
}

export type ResidentLang = 'he' | 'fr' | 'en' | 'es' | 'ru'

export function normalizeResidentLang(raw: string | null | undefined): ResidentLang {
  if (raw === 'fr' || raw === 'en' || raw === 'es' || raw === 'ru') return raw
  return 'he'
}

/** Pick one language block; a missing block is translated from the catalog. */
export function resolveMessageForLanguage(text: string, lang: ResidentLang): string {
  const parts = splitTrilingualTemplate(text)
  if (parts[lang]?.trim()) return parts[lang].trim()
  if (lang !== 'he' && parts.he.trim()) return translateIn(lang, parts.he.trim())
  return parts.he.trim() || parts.fr.trim() || parts.en.trim() || parts.es.trim() || parts.ru.trim()
}
