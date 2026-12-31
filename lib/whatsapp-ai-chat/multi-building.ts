/**
 * Building choice for a resident approved in more than one building.
 * Candidates are limited to that resident's own buildings.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import type { ProjectRow } from '@/lib/whatsapp/whatsapp-interactive'
import { normalizeScopeText } from '@/lib/whatsapp/whatsapp-emergency'

const HEADS: Record<ResidentLang, string> = {
  he: 'לאיזה בניין זה שייך?',
  en: 'Which of your buildings is this about?',
  fr: 'Lequel de vos immeubles est concerné ?',
  es: '¿De cuál de sus edificios se trata?',
  ru: 'О каком из ваших зданий идёт речь?',
}
const TAILS: Record<ResidentLang, string> = {
  he: 'השיבו עם מספר הבניין ברשימה או עם הכתובת.',
  en: 'Reply with the number from the list or the address.',
  fr: "Répondez avec le numéro de la liste ou l'adresse.",
  es: 'Responda con el número de la lista o la dirección.',
  ru: 'Ответьте номером из списка или адресом.',
}

const MAX_CHOICES = 8

const GENERIC = new Set([
  'רחוב', 'רח', 'שדרות', 'שד', 'בניין', 'בנין', 'מגדל', 'מגדלי', 'פרויקט', 'בית',
  'street', 'st', 'road', 'rd', 'avenue', 'ave', 'building', 'tower', 'towers', 'project', 'the',
  'rue', 'immeuble', 'residence', 'tour',
])

function tokens(text: string | null | undefined): string[] {
  return normalizeScopeText(text || '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function projectTokens(p: ProjectRow): string[] {
  return [...new Set([p.name, p.address, p.address_en, p.project_code].flatMap((v) => tokens(v)))]
}

function mentions(words: string[], token: string): boolean {
  return words.some(
    (w) => w === token || (/^[בלמהו]/.test(w) && w.slice(1) === token && /[א-ת]/.test(token))
  )
}

export function multiBuildingPrompt(projects: ProjectRow[], lang: ResidentLang): string {
  const lines = projects.slice(0, MAX_CHOICES).map((p, i) => {
    const addr = (p.address || p.address_en || '').trim()
    return `${i + 1}. ${p.name}${addr && addr !== p.name ? ` — ${addr}` : ''}`
  })
  return `${HEADS[lang]}\n${lines.join('\n')}\n${TAILS[lang]}`
}

export function isMultiBuildingPrompt(text: string): boolean {
  return Object.values(HEADS).some((h) => text.startsWith(h))
}

export function multiBuildingPromptLanguage(text: string): ResidentLang {
  return (Object.keys(HEADS) as ResidentLang[]).find((l) => text.startsWith(HEADS[l])) || 'he'
}

/**
 * Pick one candidate. A bare list number counts only right after the prompt.
 * Otherwise a distinctive word or the full name/address must appear.
 */
export function matchResidentBuilding(
  text: string,
  projects: ProjectRow[],
  prompted: boolean
): { project: ProjectRow; choiceOnly: boolean } | null {
  const list = projects.slice(0, MAX_CHOICES)
  const trimmed = text.trim().replace(/[.)]$/, '')
  if (prompted && /^\d{1,2}$/.test(trimmed)) {
    const picked = list[Number(trimmed) - 1]
    if (picked) return { project: picked, choiceOnly: true }
  }

  const words = tokens(text)
  if (words.length === 0) return null
  const all = list.map(projectTokens)
  const scored = list.map((project, i) => {
    const others = new Set(all.filter((_, j) => j !== i).flat())
    let wordHits = 0
    let numberHits = 0
    let sharedHits = 0
    for (const tok of all[i]) {
      if (GENERIC.has(tok) || !mentions(words, tok)) continue
      const numeric = /^\d+$/.test(tok)
      if (others.has(tok)) {
        if (!numeric) sharedHits++
      } else if (numeric) numberHits++
      else if (tok.length >= 2) wordHits++
    }
    // Same street, different house number is a different building.
    const ownNums = all[i].filter((t) => /^\d+/.test(t)).map((t) => t.replace(/\D/g, ''))
    const conflict =
      numberHits === 0 &&
      ownNums.length > 0 &&
      words.some(
        (w, k) =>
          k > 0 &&
          /^\d+[א-תa-z]?$/.test(w) &&
          !ownNums.includes(w.replace(/\D/g, '')) &&
          all[i].some((t) => !/^\d/.test(t) && !GENERIC.has(t) && mentions([words[k - 1]], t))
      )
    if (conflict) return { project, score: 0 }
    const ok = wordHits > 0 || (sharedHits > 0 && numberHits > 0) || (prompted && numberHits > 0 && words.length === 1)
    return { project, score: ok ? wordHits * 2 + numberHits : 0 }
  })
  scored.sort((a, b) => b.score - a.score)
  if (!scored[0]?.score || scored[0].score === scored[1]?.score) return null
  const own = new Set(projectTokens(scored[0].project))
  const extra = words.filter((w) => !GENERIC.has(w) && ![...own].some((t) => mentions([w], t)))
  return { project: scored[0].project, choiceOnly: extra.length <= 1 }
}
