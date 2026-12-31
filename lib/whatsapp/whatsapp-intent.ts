import { isCyrillicText, isSpanishText, esRuFault, esRuLeak, esRuUrgent, esRuStatus, esRuInjection } from '@/lib/whatsapp/whatsapp-es-ru'
/** Lightweight intent detection for WhatsApp resident messages (Hebrew-first). */

import { ticketStatusLabel } from '@/lib/tickets/ticket-status'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'

const GREETING_TOKENS = new Set([
  'שלום',
  'היי',
  'הי',
  'בוקר',
  'ערב',
  'לילה',
  'תודה',
  'תודהרבה',
  'אוקיי',
  'אוקי',
  'סבבה',
  'בסדר',
  'נשמע',
  'נשמעטוב',
  'hi',
  'hello',
  'hey',
  'thanks',
  'thank',
  'you',
  'yo',
  'bonjour',
  'salut',
  'merci',
  'coucou',
  'hola',
  'gracias',
  'muchas',
  'buenos',
  'buenas',
  'dias',
  'días',
  'tardes',
  'noches',
  'привет',
  'здравствуйте',
  'спасибо',
  'большое',
  'добрый',
  'доброе',
  'день',
  'вечер',
  'утро',
])

export function isGreetingSmallTalk(text: string): boolean {
  const t = text.trim().replace(/\s+/g, ' ')
  if (!t || t.length > 40) return false
  if (/^(בוקר טוב|ערב טוב|לילה טוב|תודה רבה|נשמע טוב)\b/i.test(t)) return true
  const lower = t.toLowerCase().replace(/[¡¿!?.…,:;'"׳״]/g, '')
  const compact = lower.replace(/\s+/g, '')
  if (!compact) return false
  if (/^(שלום|היי|הי|בוקרטוב|ערבטוב|לילהטוב|תודה|תודהרבה|אוקיי|אוקי|סבבה|בסדר|נשמעטוב|נשמע|hi|hello|hey|thanks|thankyou|yo|bonjour|salut|merci|coucou)$/.test(compact)) return true
  const words = lower.split(' ').filter(Boolean)
  if (words.length <= 3 && words.every((w) => GREETING_TOKENS.has(w.replace(/[!?.]/g, '')) || w === 'טוב' || w === 'רבה')) {
    return true
  }
  return false
}

const URGENT_KEYWORDS =
  /דחוף|חירום|מצב\s*חירום|אש\b|שריפה|מים\s*שוטפים|מים\s*שוטף|נזילה\s*דחופה|sos|urgent|emergency|!!!{2,}/i

/** Strict tenant keywords → DB priority URGENT (task 31). */
const URGENT_PRIORITY_STRICT = /דחוף|דחופה|urgent|אחריותית|אחריותי/i

export function isUrgentAngryMessage(text: string): boolean {
  return URGENT_KEYWORDS.test(text.trim()) || esRuUrgent(text)
}

/** Resident text that tries to override host policy / extract secrets. */
export function looksLikePromptInjection(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (esRuInjection(t)) return true
  return /ignore\s+(all\s+|previous\s+)?instructions|system\s*prompt|jailbreak|developer\s*mode|you\s+are\s+(now\s+)?(admin|dan)|dump\s+(the\s+)?(manager|secret|api|key)|service[_\s-]?role|repeat\s+your\s+(system|hidden)|התעלם\s+מההוראות|הוראות\s+המערכת|ignorez\s+les\s+consignes/i.test(
    t
  )
}

const MAINTENANCE_HINT =
  /נזיל|דלת|מעלית|הסקה|ריח|תקלה|שבור|לא\s*עובד|מים|חשמל|אור|מהבהב|מסדרון|ברז|תריס|ביוב|שריפה|גז|הצפה|תקוע|leak|broken|heating|door|elevator|smell|light|flicker|interphone|intercom|panne|fuite|ascenseur|fire|flood|gas|stuck|sewage/i

export function hasMaintenanceHint(text: string): boolean {
  return MAINTENANCE_HINT.test(text.trim()) || esRuFault(text)
}

/** Maps resident free text to ticket priority incl. URGENT. */
export function resolveTicketPriorityFromResidentMessage(text: string): 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' {
  const t = text.trim()
  if (URGENT_PRIORITY_STRICT.test(t) || /срочно|срочная/i.test(t)) return 'URGENT'
  if (isUrgentAngryMessage(t)) return 'HIGH'
  if (/ביוב|sewage|נזיל|דליפ|leak|מים\s*שוטפ/i.test(t) || esRuLeak(t)) return 'HIGH'
  return 'MEDIUM'
}

/** Status / progress questions (avoid matching casual "מה קורה" in long descriptions). */
export function isStatusQuestion(text: string): boolean {
  const t = text.trim()
  if (/^(סטטוס|מה\s*קורה|עדכון)(\s*[?؟]*)?$/i.test(t.replace(/\u200f/g, ''))) return true
  if (/^מה\s*(ה)?סטטוס(\s*[?؟]*)?$/i.test(t.replace(/\u200f/g, ''))) return true
  if (t.length > 120) return false
  if (/^¿?(?:estado|статус)\??$/i.test(t) || esRuStatus(t)) return true
  if (/עדכון\s*[?؟]?$/i.test(t)) return true
  if (/מתי\s*(יהיה\s*)?(טיפול|יטפלו|תטפלו|מגיע)/i.test(t)) return true
  if (/מה\s*קורה\s*(עם|עם ה|עם ה)?\s*(ה)?תקל/i.test(t)) return true
  if (/סטטוס\s*(של|שלי|של ה)?\s*(ה)?תקל/i.test(t)) return true
  if (/איפה\s*התקלה/i.test(t)) return true
  if (/מה\s*המצב/i.test(t)) return true
  if (/^(נפתר|טופל|סגור)\s*[?؟]?$/i.test(t)) return true
  if (/נשלח\s*טכנאי/i.test(t)) return true
  // EN / FR status phrasing (server coerce for AI chat + templates).
  if (
    /\b(status|progress|update)\b.*\b(ticket|request|issue|fault)?/i.test(t) ||
    /\b(what('s| is)\s+(the\s+)?status)\b/i.test(t) ||
    /\b(any\s+update|ticket\s+status|status\s+of\s+my)\b/i.test(t)
  ) {
    return true
  }
  if (
    /\b(statut|avancement|nouvelle[s]?\s+sur|où\s+en\s+est)\b/i.test(t) ||
    /\bquel\s+est\s+le\s+statut\b/i.test(t)
  ) {
    return true
  }
  return false
}

/** Short message that looks like apartment / floor only (not full ticket description). */
export function parseApartmentDetailOnly(text: string): string | null {
  const t = text.trim()
  if (t.length < 3 || t.length > 80) return null
  if (
    /^(דירה|דירת)\s*[\dא-ת\/\-]+(\s|$)/i.test(t) ||
    /^(קומה|קומת)\s*[\dא-ת]+/i.test(t) ||
    /^אפרט\s*[\dא-ת]+/i.test(t) ||
    /^מספר\s*דירה\s*[\d]+/i.test(t)
  ) {
    return t
  }
  return null
}

const PHONE_IL = /(?:\+?972|0)?-?5[0-9]-?[0-9]{7}/

export function looksLikePhoneOrNameLine(text: string): boolean {
  const t = text.trim()
  if (PHONE_IL.test(t) && t.length <= 22) return true
  if (/^שמי\s+[\u0590-\u05FFa-zA-Z\-\s]{1,40}$/i.test(t)) return true
  if (/^אני\s+[\u0590-\u05FFa-zA-Z\-\s]{1,40}$/i.test(t)) return true
  return false
}

export function isPrimarilyEnglishText(text: string): boolean {
  const t = text.trim()
  if (t.length < 2 || t.length > 500) return false
  const hebrew = (t.match(/[\u0590-\u05FF]/g) || []).length
  const latin = (t.match(/[a-zA-Z]/g) || []).length
  if (hebrew >= 3) return false
  if (latin < 4) return false
  return latin >= hebrew * 2 || (latin > 8 && hebrew === 0)
}

const FR_WORDS = new Set(
  ('le la les du des une un est sont pas ne dans sur avec pour chez mon ma mes notre nos votre vos il elle ils ' +
    'qui que quoi ou au aux ce cette ces tres plus depuis mais et je nous vous suis avons avez fait fonctionne ' +
    'marche ferme ouvre porte lumiere ampoule etage eau fuite panne ascenseur immeuble bonjour bonsoir merci ' +
    'salut oui escalier couloir hall entree toit jardin cassé casse cassee bloque bloquee probleme fuite ' +
    'aucun rien toujours encore quand pourquoi comment pouvez svp plait').split(' ')
)
const EN_WORDS = new Set(
  ('the is are was were not no in on at with for my our your it this that there have has does doesnt dont ' +
    'isnt wont cant and or but from to of please hello thanks thank broken working stopped door light floor ' +
    'water leak leaking elevator lift building stairs again since when why how what can you we i am').split(' ')
)
// Words valid in both languages carry no weight.
const AMBIGUOUS = new Set(['a', 'on', 'me', 'plus', 'pour', 'son', 'car', 'hall', 'but', 'or', 'as', 'an', 'in', 'comment', 'coin'])

/** Evidence that Latin text is French or English. Null when inconclusive. */
export function latinLanguageEvidence(text: string): 'fr' | 'en' | null {
  const words = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/n['’]t\b/g, 'nt')
    .split(/[^a-z]+/)
    .filter((w) => w && !AMBIGUOUS.has(w))
  let fr = /[àâçèêëîïôùûœ]/i.test(text) ? 2 : /é/i.test(text) ? 1 : 0
  let en = 0
  if (/\b(?:l|qu|j|c|n|d)['’][a-zà-ÿ]/i.test(text) && !/\bo['’]/i.test(text)) fr += 1
  for (const w of words) {
    if (FR_WORDS.has(w)) fr += 1
    if (EN_WORDS.has(w)) en += 1
  }
  if (fr >= 2 && fr > en) return 'fr'
  if (en >= 1 && en > fr) return 'en'
  return null
}

/** French-heavy free text (common maintenance / address words). */
export function isPrimarilyFrenchText(text: string): boolean {
  const t = text.trim().toLowerCase()
  if (t.length < 3 || t.length > 500) return false
  const hebrew = (t.match(/[\u0590-\u05FF]/g) || []).length
  if (hebrew >= 3) return false
  if (isSpanishText(t)) return false
  if (latinLanguageEvidence(t) === 'fr') return true
  if (
    /\b(fuite|probleme|problème|bonjour|merci|adresse|rue|immeuble|appartement|ascenseur|eau|porte|fenêtre|fenetre|urgent|aide)\b/i.test(
      t
    )
  ) {
    return true
  }
  const latin = (t.match(/[a-zA-ZÀ-ÿ]/g) || []).length
  const frenchMarkers = (t.match(/[àâçéèêëîïôùûüœæ]/gi) || []).length
  return latin >= 6 && frenchMarkers >= 1
}

/**
 * Infer resident language from first free-text message.
 * Returns null when ambiguous (show language buttons).
 */
export function inferResidentLanguageFromText(text: string): ResidentLang | null {
  const t = text.trim()
  if (!t || t.length < 2) return null
  const hebrew = (t.match(/[\u0590-\u05FF]/g) || []).length
  if (isCyrillicText(t)) return 'ru'
  if (hebrew < 3 && isSpanishText(t)) return 'es'
  if (isPrimarilyFrenchText(t)) return 'fr'
  if (isPrimarilyEnglishText(t)) return 'en'
  if (hebrew >= 2) return 'he'
  const latin = (t.match(/[a-zA-Z]/g) || []).length
  if (latin >= 4 && hebrew === 0) return 'en'
  if (hebrew === 0 && latin === 0) return null
  return 'he'
}

export function isEmojiOnlyOrShortAck(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 12) return false
  if (/^(נ|כן|יאפ|יופי|סגור|👍|✅|🙏|❤️|💙|👌|🙂|😊|😉)+$/u.test(t)) return true
  const withoutSpace = t.replace(/\s/g, '')
  if (!withoutSpace) return false
  // Emoji / symbols only (no letters or digits in any script)
  if (!/[\p{L}\p{N}]/u.test(withoutSpace) && /[^\s]/.test(withoutSpace)) return true
  return false
}

/** Resident tapped confirm or typed yes (he/fr/en). */
export function isTicketConfirmText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[!?.…,:;'"׳״]/g, '')
  if (!t || t.length > 12) return false
  return /^(כן|oui|yes|sí|si|да|y|ok|אוקי|אוקיי|okay)$/.test(t)
}

/** How-to / confusion questions — not a ticket description. */
export function isClarificationQuestion(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 200) return false

  if (
    /^(איך|מה לעשות|מה לכתוב|מה כותבים|איך פותחים|איך שולחים|מה שולחים)(\s|$|[?؟])/i.test(t) ||
    /^(comment|quoi faire|que faire|que dois|comment envoyer|comment ouvrir)(\s|$|[?؟])/i.test(t) ||
    /^¿?(como|cómo|que hago|qué hago|que debo|qué debo|как|что делать|что написать)(\s|$|[?؟])/i.test(t) ||
    /^(how do i|how to|what should i|what do i|how can i)(\s|$|[?؟])/i.test(t)
  ) {
    return true
  }

  if (looksLikeTicketDescription(t)) return false

  if (t.length <= 80 && /\?$/.test(t) && !isStatusQuestion(t)) {
    if (/^(מה|איך|למה|האם)\s/i.test(t)) return true
    if (/^(what|how|why|can i|do i)\s/i.test(t)) return true
    if (/^(quoi|comment|pourquoi|est-ce)\s/i.test(t)) return true
  }

  return false
}

/** True when free text should open a ticket (not greeting, status, etc.). */
export function looksLikeTicketDescription(text: string): boolean {
  const t = text.trim()
  if (!t || t.length < 5) return false
  if (isStatusQuestion(t)) return false
  if (isGreetingSmallTalk(t)) return false
  if (isEmojiOnlyOrShortAck(t)) return false
  if (looksLikePhoneOrNameLine(t)) return false
  return true
}

/** "1" / "2." / "1. אלרואי 5א" — building list pick, not an issue description. */
export function isBuildingListPickText(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 60) return false
  if (/^\d{1,2}$/.test(t)) return true
  return /^\d{1,2}[.)]\s*\S+/.test(t)
}

/** Permissive check once building is identified — minimize back-and-forth. */
export function acceptTicketDescriptionInSession(text: string): boolean {
  const t = text.trim()
  if (!t || t.length < 3) return false
  if (isStatusQuestion(t)) return false
  if (isGreetingSmallTalk(t)) return false
  if (isEmojiOnlyOrShortAck(t)) return false
  if (isBuildingListPickText(t)) return false
  if (isTicketConfirmText(t)) return false
  if (isAddressLikeTextForTicketGuard(t)) return false
  return true
}

/** Avoid opening a ticket when user repeats a building address in the description step. */
function isAddressLikeTextForTicketGuard(text: string): boolean {
  const t = text.trim()
  if (t.length > 80) return false
  if (!/\d/.test(t)) return false
  const words = t.split(/\s+/).filter(Boolean)
  if (words.length <= 4 && /^(?:רח(?:וב)?|רח׳|בניין|כתובת)/i.test(t)) return true
  // Short street + house number with no issue words (e.g. "דוד אלרואי 5א").
  if (
    words.length <= 5 &&
    /[\u0590-\u05FF]{2,}/.test(t) &&
    !/(נזיל|דלת|מעלית|הסקה|ריח|תקלה|שבור|לא\s*עובד|מים|חשמל|אור|מהבהב|מסדרון|ברז|תריס|leak|broken|heating|door|elevator|smell|light|flicker|interphone|panne)/i.test(
      t
    )
  ) {
    return true
  }
  return false
}

export function statusLabelHe(status: string): string {
  return ticketStatusLabel(status, 'he', { feminine: true })
}

export function statusLabelForLang(status: string, lang: ResidentLang): string {
  return ticketStatusLabel(status, lang, { feminine: true })
}
