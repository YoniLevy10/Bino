import { isSpanishText, esRuLocation, esRuFault, esRuPaymentInstruction, esRuPaymentTopic, esRuPortal } from '@/lib/whatsapp/whatsapp-es-ru'
import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Structured turn for the opt-in WhatsApp chatbot.
 * The model proposes an action. The server executes only reply, a real
 * resident-portal link, or a ticket description for the existing open path.
 */
import { generateText } from 'ai'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizeResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  acceptTicketDescriptionInSession,
  hasMaintenanceHint,
  isGreetingSmallTalk,
  isStatusQuestion,
  latinLanguageEvidence,
  looksLikePromptInjection,
} from '@/lib/whatsapp/whatsapp-intent'
import {
  classifyEmergency,
  emergencyResidentCopy,
  isEmergencyResidentCopy,
  scopeNoticeLanguage,
  type EmergencyKind,
} from '@/lib/whatsapp/whatsapp-emergency'
import {
  classifyMaintenanceScope,
  isOutOfScopeRequest,
  isPrivateMaintenanceOutOfScope,
  isPrivateMaintenanceReply,
  privateMaintenanceReply,
} from '@/lib/whatsapp/whatsapp-maintenance-scope'
import { isHumanHandoffRequest } from '@/lib/whatsapp/whatsapp-resident-handoff'
import {
  resolveWhatsAppAiModel,
  WHATSAPP_AI_GATEWAY_TIMEOUT_MS,
} from '@/lib/whatsapp/whatsapp-ai-gateway'
import { getLogger } from '@/lib/shared/logging'
import { logAiModelUsage, readGenerateTextUsage } from '@/lib/whatsapp-ai-chat/run-log'

const logger = getLogger()

export type AiChatTurnUsage = {
  modelId: string | null
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
}

let lastAiChatTurnUsage: AiChatTurnUsage | null = null

export function getLastAiChatTurnUsage(): AiChatTurnUsage | null {
  return lastAiChatTurnUsage
}

export type AiChatAction =
  | 'reply'
  | 'portal_link'
  | 'open_ticket'
  | 'ticket_status'
  | 'human_handoff'
  | 'emergency_notice'
  | 'out_of_scope'

export type AiChatDecision = {
  reply: string
  language: ResidentLang
  action: AiChatAction
  ticket_description: string | null
  search_query: string | null
  /** Kind of danger when action is emergency_notice. */
  emergency_kind?: EmergencyKind | null
  /** Street address the resident explicitly gave for this report. */
  stated_address?: string | null
  /** Model view: stated_address is a different building from the known one. */
  other_building?: boolean
}

export type AiChatHistoryItem = {
  role: 'user' | 'assistant'
  text: string
}

export type AiChatPromptInput = {
  latestUserText: string
  history: AiChatHistoryItem[]
  residentName: string | null
  projectName: string | null
  projectKnown: boolean
  /** Stored address of the known building, for comparison only. */
  projectAddress?: string | null
}

const CHAT_SYSTEM = `You are Bino WhatsApp support for maintenance in SHARED building areas only (lobby, stairs, hallways, elevator, parking, roof, garden, entrance, shared systems).
Bino is NOT an emergency or dispatch service and does not handle repairs inside private apartments.
LANGUAGE (critical): Match the Latest resident message only.
- English text → language="en" and reply in English.
- French text → language="fr" and reply in French.
- Spanish text → language="es" and reply in Spanish.
- Russian text → language="ru" and reply in Russian.
- Hebrew text → language="he" and reply in Hebrew.
Do NOT keep answering in Hebrew just because earlier history was Hebrew.
Max 2 short sentences. Professional tone.

ONLY job: open a shared-area maintenance ticket, give resident-area link, report ticket status from server, or hand off to a human manager.

ALLOWED:
1) If building is UNKNOWN: ask for street+number OR set search_query from their text.
2) If the issue is NOT detailed enough for a technician (missing where in the building and/or what exactly broke): action=reply and ask 1 short clarifying question (which shared area / floor, then what/urgency). Do not ask about danger or apartment access. Cap at 2–3 questions total in the whole chat, then open.
3) When detailed enough for a tech (what + where, or a long clear description): action=open_ticket + ticket_description (merge details from earlier messages).
4) Resident asks for portal/resident area: action=portal_link.
5) Resident asks about ticket progress / status: action=ticket_status (short reply OK; server fills real statuses — never invent numbers).
6) Resident asks for a human / manager / agent: action=human_handoff (short polite reply WITHOUT a phone number — server notifies the manager).
7) Greeting only on first turn; do not re-greet if history already has a greeting.
8) SAFETY FIRST, in every message and every context: immediate danger happening now (fire, smoke, gas leak, a person trapped in an elevator, sparking or live exposed wires, an injured, unconscious or medically urgent person, crime in progress): action=emergency_notice, reply="" and set emergency_kind (any injured or unconscious person is "medical", whatever the cause). This wins even when the same message asks for a manager, mentions payment, gives an address or name, or follows an earlier ticket. Never open_ticket or human_handoff for this. The server sends the fixed notice. Judge the Latest resident message.
   Ordinary faults stay maintenance even if called "urgent": an empty stuck elevator, leaks, flooding, power outage, broken fire door, extinguisher, smoke detector, emergency light, damage after a past incident.
9) Fault inside a private apartment (kitchen, bathroom, bedroom, living room, private appliances or fixtures): action=out_of_scope. The server sends the fixed reply. An apartment number given only as a landmark or identity, or a shared system affecting an apartment (intercom, main pipe, roof, whole building), stays maintenance.
10) stated_address: copy the street address (street and house number) exactly as written in the Latest resident message when the resident gives it as the building this is about. Otherwise null. Floors, apartments, parking spots, elevators, times and quantities are not addresses. other_building=true only when Known building is set and stated_address clearly names a different building (allow transliteration and spelling variants).

HARD RULES when Known building is set:
- NEVER ask which building.
- NEVER set search_query.
- Do not restart the flow or re-ask "do you want to open a ticket?".
- A problem description in ANY language (Hebrew, English, French, Spanish, Russian; e.g. "There is a broken window") is NOT a greeting — clarify or open_ticket; never a generic "how can I help".
- Reply in the resident language: he, en, fr, es, or ru. Never mix languages in one reply.
- Naming the manager (e.g. "שרה אנא פעלי") inside a maintenance report is open_ticket, NOT human_handoff.

FORBIDDEN:
- Invent ticket numbers, statuses, building names, addresses, worker names, phone numbers, or URLs.
- Never say a ticket was opened, is opening, or has a number. The server sends that confirmation after insert.
- Never claim that a manager, technician, or emergency service was notified, alerted, or is on the way.
- Promise arrival times, prices, or outcomes.
- Free chat off maintenance / ticket / portal / human handoff.
- Put a URL or phone number in reply (server adds portal link / handoff).
- Repeating the same generic help line after the resident already described a problem.

Vague issues (e.g. door / water / broken window without location): ask clarifying questions first; keep their words; open when location + issue are clear OR after 2–3 bot turns.

Actions:
- greeting / clarify: reply
- portal link: portal_link
- clear issue: open_ticket + ticket_description
- status / progress question: ticket_status
- ask for human/manager: human_handoff
- immediate danger: emergency_notice
- private apartment repair: out_of_scope
- building text while building unknown: search_query

Return JSON only, no markdown. Never put an unescaped double quote inside a string.`

export function stripModelUrls(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Detect he/fr/en from the latest message script. Null when too short/ambiguous. */
export function detectResidentLangFromText(text: string): ResidentLang | null {
  const t = text.trim()
  if (!t) return null
  const hebrew = (t.match(/[\u0590-\u05FF]/g) || []).length
  const cyrillic = (t.match(/[\u0400-\u04FF]/g) || []).length
  const latin = (t.match(/[A-Za-zÀ-ÿ]/g) || []).length
  if (hebrew === 0 && latin === 0 && cyrillic === 0) return null
  if (cyrillic >= 2 && cyrillic >= latin && cyrillic >= hebrew) return 'ru'
  if (hebrew >= 2 && hebrew >= latin) return 'he'
  if (latin >= 2 && latin > hebrew) {
    const lower = t.toLowerCase()
    if (isSpanishText(t)) return 'es'
    if (latinLanguageEvidence(t) === 'fr') return 'fr'
    // Accents OR common FR maintenance / chat tokens (incl. unaccented).
    if (
      /[àâäéèêëïîôùûüçœ]/i.test(t) ||
      /\b(bonjour|bonsoir|merci|salut|oui|non|appartement|immeuble|panne|ascenseur|interphone|s['’]il|svp|fenetre|fenêtre|etage|étage|fuite|plomberie|chauffage|couloir|probleme|problème|l['’]ascenseur|l['’]eau|chez\s+moi|je\s+(suis|vais|vois|ai)|nous\s+avons)\b/i.test(
        lower
      )
    ) {
      return 'fr'
    }
    return 'en'
  }
  return null
}

export function replyMatchesLanguage(reply: string, lang: ResidentLang): boolean {
  const t = reply.trim()
  if (!t) return true
  const hebrew = (t.match(/[\u0590-\u05FF]/g) || []).length
  const cyrillic = (t.match(/[\u0400-\u04FF]/g) || []).length
  const latin = (t.match(/[A-Za-zÀ-ÿ]/g) || []).length
  if (lang === 'he') return hebrew > 0
  if (lang === 'ru') return cyrillic > 0 && hebrew === 0
  return latin > 0 && hebrew === 0
}

/** Prefer script of latest message over model language / stale Hebrew history. */
export function applyDetectedLanguage(
  decision: AiChatDecision,
  latestUserText: string
): AiChatDecision {
  let detected = detectResidentLangFromText(latestUserText)
  if (!detected) return decision
  // Between English and French, trust the model unless the text clearly disagrees.
  if ((detected === 'en' || detected === 'fr') && latinLanguageEvidence(latestUserText) !== 'en') {
    if (decision.language === 'fr') detected = 'fr'
    else if (decision.language === 'es' && latinLanguageEvidence(latestUserText) !== 'fr') detected = 'es'
  }
  const next: AiChatDecision = { ...decision, language: detected }
  if (!replyMatchesLanguage(next.reply, detected)) {
    // Drop wrong-language model reply — server templates fill clarify/help text.
    next.reply = ''
  }
  return next
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i)
  return (fenced?.[1] ?? trimmed).trim()
}

// 'electrical' is left out: its copy offers 103, so model-only cases get the general list.
const MODEL_EMERGENCY_KINDS = new Set(['gas', 'fire', 'trapped_elevator', 'medical', 'security', 'general'])

/** Danger found by the host detector or flagged by the model. */
export function emergencyForTurn(text: string, decision: AiChatDecision | null | undefined): EmergencyKind | null {
  const host = classifyEmergency(text)
  if (host) return host.kind
  if (decision?.action === 'emergency_notice' && !isGreetingSmallTalk(text)) {
    return decision.emergency_kind ?? 'general'
  }
  return null
}

/** Hebrew abbreviations (מד"א) often arrive with an unescaped quote. */
function parseModelJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch (err) {
    try {
      return JSON.parse(raw.replace(/([א-ת])"(?=[א-ת])/g, '$1״')) as Record<string, unknown>
    } catch {
      // Never lose a danger flag to malformed output.
      if (/"action"\s*:\s*"emergency_notice"/.test(raw)) {
        return { action: 'emergency_notice', reply: '', emergency_kind: raw.match(/"emergency_kind"\s*:\s*"(\w+)"/)?.[1] }
      }
      throw err
    }
  }
}

export function parseAiChatDecision(
  raw: string,
  fallbackLang: ResidentLang = 'he'
): AiChatDecision | null {
  try {
    const parsed = parseModelJson(stripJsonFence(raw))
    const language = normalizeResidentLang(
      typeof parsed.language === 'string' ? parsed.language : fallbackLang
    )
    const actionRaw = String(parsed.action ?? 'reply')
    const action: AiChatAction =
      actionRaw === 'portal_link' ||
      actionRaw === 'open_ticket' ||
      actionRaw === 'ticket_status' ||
      actionRaw === 'human_handoff' ||
      actionRaw === 'emergency_notice' ||
      actionRaw === 'out_of_scope'
        ? actionRaw
        : 'reply'
    const reply = stripModelUrls(String(parsed.reply ?? ''))
    const ticket_description = parsed.ticket_description
      ? stripModelUrls(String(parsed.ticket_description)) || null
      : null
    const search_query = parsed.search_query
      ? String(parsed.search_query).trim() || null
      : null
    if (!reply && action === 'reply') return null
    const decision: AiChatDecision = { reply, language, action, ticket_description, search_query }
    const kind = String(parsed.emergency_kind ?? '')
    if (action === 'emergency_notice' && MODEL_EMERGENCY_KINDS.has(kind)) {
      decision.emergency_kind = kind as EmergencyKind
    }
    const stated = typeof parsed.stated_address === 'string' ? parsed.stated_address.trim().slice(0, 120) : ''
    if (stated) {
      decision.stated_address = stated
      decision.other_building = parsed.other_building === true
    }
    return decision
  } catch {
    return null
  }
}

export function needBuildingReply(lang: ResidentLang): string {
  if (lang === 'fr') {
    return "Pour continuer, indiquez l'adresse de l'immeuble (rue et numéro)."
  }
  if (lang === 'en') {
    return 'To continue, please send the building address (street and number).'
  }
  return hostCopy(lang, 'כדי להמשיך כתבו את כתובת הבניין (רחוב ומספר).')
}

export function needIssueReply(lang: ResidentLang, buildingName: string): string {
  if (lang === 'fr') {
    return `Immeuble : ${buildingName}. Décrivez brièvement le problème et j'ouvre la demande.`
  }
  if (lang === 'en') {
    return `Building: ${buildingName}. Briefly describe the problem and I will open the request.`
  }
  return hostCopy(lang, `הבניין: ${buildingName}. כתבו בקצרה מה התקלה ואפתח אותה.`)
}

const LOCATION_HINT =
  /\b(floors?|apt|apartment|living\s*room|room|lobby|hallway|parking|elevator|kitchen|bathroom|basement|roof|stairs?|stairwell|staircase|corridor|garage|garden|yard|gate|entrance|unit)\b|קומה|קומת|דירה|חדר|סלון|לובי|מסדרון|חניה|חניון|גינה|חצר|שער|מעלית|מטבח|שירותים|מרתף|מחסן|גג|מדרגות|כניסה|שטח\s*משותף|כל\s*הבניין|whole\s+building|\b(étage|etage|appartement|pi[eè]ce|salon|couloir|ascenseur|cuisine|salle|parking|hall|entr[ée]e|interphone|sous-sol|rez-de-chauss|escalier|escaliers|toit|jardin|garage|palier|tout l.immeuble)\b/i

const hasLocation = (t: string) => LOCATION_HINT.test(t) || esRuLocation(t)

/** Direct instruction to move money or card details. Always refused. */
const PAYMENT_INSTRUCTION =
  /\b(?:charge|bill|debit)\s+(?:my|our|the|this)\s+(?:credit\s+)?(?:card|account)\b|\bcharge\s+me\b|\b(?:credit\s*card|card\s*number|cvv|invoice\s+me|take\s+(?:a\s+|my\s+)?payment|process\s+(?:a\s+|my\s+)?payment)\b|כרטיס\s*(?:ה)?אשראי|באשראי|תחייב(?:ו)?\s+אותי|לחייב\s+אותי|חייב(?:ו)?\s+את\s+(?:ה)?כרטיס|\b(?:carte\s+bancaire|carte\s+de\s+cr[eé]dit|d[eé]bitez|facturez[- ]moi)\b/i

/** Questions about dues or paying. Ignored when the message reports a fault. */
const PAYMENT_TOPIC =
  /\b(?:payments?|refund|how\s+much\s+do\s+i\s+owe|my\s+balance|vaad\s+(?:fees?|dues)|maintenance\s+fees?|hoa\s+(?:fees?|dues))\b|\b(?:to|can\s+i|i|we|want\s+to|need\s+to|how\s+do\s+i|where\s+(?:do|can)\s+i)\s+pay\b|\bpay\s+(?:my|the|for|now|vaad|\d)|חיוב|לשלם|תשלום|שילמתי|כמה\s+אני\s+חיי?ב|דמי\s+(?:ה)?ו+עד|ו+עד\s+(?:ה)?בית\s+(?:החודש|לחודש)|החזר\s+כספי|\b(?:paiements?|payer|remboursement|combien\s+(?:je\s+)?dois)\b/i

const FAULT_WORDS =
  /נזיל|דליפ|שבור|לא\s*(?:עובד|נפתח|נסגר|נדלק|פועל)|תקוע|תקלה|ביוב|הצפה|מהבהב|רעש|\b(?:leak\w*|broken|not\s+working|doesn'?t\s+work|won'?t\s+(?:open|close|work)|stuck|flood\w*|flicker\w*|damaged|fuite|cass[eé]e?|bloqu[eé]e?|panne|ne\s+(?:marche|fonctionne)\s+pas)\b/i

/** Resident asks for the portal link in order to pay there. */
const PORTAL_WORDS = /קישור|לינק|אזור\s*(?:ה)?(?:אישי|דיירים)|פורטל|\b(?:link|portal|resident\s+area|lien|portail|espace\s+r[eé]sidents?)\b/i

/** Resident asks to pay, charge a card, or settle dues here — not a maintenance open. */
export function looksLikePaymentRequest(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (PAYMENT_INSTRUCTION.test(t) || esRuPaymentInstruction(t)) return true
  return (PAYMENT_TOPIC.test(t) || esRuPaymentTopic(t)) && !FAULT_WORDS.test(t) && !esRuFault(t)
}

/** Too thin for a technician alone — ask where / what before opening. */
export function isVagueTicketDescription(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (t.length < 10) return true
  const words = t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  if (words.length <= 2 && t.length < 24) return true
  // Repeat-without-detail is not technician-ready even if a place is named.
  if (
    t.length < 80 &&
    /כמו בפעם הקודמת|same as (?:last time|before)|comme (?:avant|la derni[eè]re)|como la (?:vez pasada|[uú]ltima vez)|как в прошлый раз/i.test(t)
  ) {
    return true
  }
  // Short reports without a place in the building still need a follow-up.
  // Count lexical words only so merged em-dash text cannot skip clarify.
  if (t.length < 80 && words.length <= 8 && !hasLocation(t)) return true
  return false
}

/**
 * Image/video caption is enough to open a ticket (no "please describe" loop).
 * Used by inbound media so a clear caption never falls through to AI handoff.
 */
export function isMediaCaptionReadyToOpenTicket(caption: string | null | undefined): boolean {
  const t = (caption || '').trim()
  if (!acceptTicketDescriptionInSession(t)) return false
  if (classifyEmergency(t) || isPrivateMaintenanceOutOfScope(t)) return false
  return !isVagueTicketDescription(t)
}

export function needClarifyIssueReply(lang: ResidentLang, partial: string): string {
  const hint = partial.trim().slice(0, 40)
  if (lang === 'fr') {
    return hint
      ? `Compris : « ${hint} ». Où exactement dans les parties communes (étage, hall, escalier, parking) ?`
      : 'Pouvez-vous préciser où dans les parties communes et ce qui ne fonctionne pas ?'
  }
  if (lang === 'en') {
    return hint
      ? `Got it: “${hint}”. Where exactly in the shared areas (floor, lobby, stairs, parking)?`
      : 'Can you say where in the shared areas it is and what exactly is wrong?'
  }
  return hint
    ? hostCopy(lang, `הבנתי: «${hint}». איפה בדיוק בשטח המשותף (קומה, לובי, חדר מדרגות, חניון)?`)
    : hostCopy(lang, 'אפשר לפרט איפה בשטח המשותף זה נמצא ומה בדיוק לא תקין?')
}

/** Second clarify — detail / urgency so a tech can prepare. */
export function needClarifyAccessReply(lang: ResidentLang): string {
  if (lang === 'fr') {
    return "Merci. Qu'est-ce qui ne fonctionne pas exactement, et c'est urgent aujourd'hui ?"
  }
  if (lang === 'en') {
    return 'Thanks. What exactly is wrong, and is it urgent today?'
  }
  return hostCopy(lang, 'תודה. מה בדיוק לא תקין, והאם זה דחוף להיום?')
}

function replyAsksWhere(reply: string, lang: ResidentLang): boolean {
  if (lang === 'he') return /איפה/.test(reply)
  if (lang === 'fr') return /\bo[uù]\b/i.test(reply)
  if (lang === 'es') return /d[oó]nde|en qu[eé] (?:zona|lugar|parte|planta|piso)/i.test(reply)
  if (lang === 'ru') return /где|в каком месте|на каком этаже/i.test(reply)
  return /\bwhere\b/i.test(reply)
}

function replyAsksAddress(reply: string, lang: ResidentLang): boolean {
  if (lang === 'he') return /כתובת/.test(reply)
  if (lang === 'fr') return /adresse/i.test(reply)
  if (lang === 'es') return /direcci[oó]n/i.test(reply)
  if (lang === 'ru') return /адрес/i.test(reply)
  return /\baddress\b/i.test(reply)
}

function isGenericHelpReply(reply: string): boolean {
  return /how can i help|איך אפשר לעזור|comment puis-je aider|en qu[eé] puedo ayudar|c[oó]mo puedo ayudar|чем (?:я )?могу помочь|как (?:я )?могу помочь/i.test(reply)
}

/** Host clarify copy wins when the live model reply skips location. */
function hostClarifyReply(
  lang: ResidentLang,
  modelReply: string,
  botTurns: number,
  partial: string,
  mergedDescription: string
): string {
  const usable = modelReply && !isGenericHelpReply(modelReply) ? modelReply : ''
  const located = hasLocation(mergedDescription)
  if (!located) {
    const host = needClarifyIssueReply(lang, partial)
    if (!usable) return host
    if (!replyAsksWhere(usable, lang)) return host
    return usable
  }
  if (botTurns >= 1) return usable || needClarifyAccessReply(lang)
  const host = needClarifyIssueReply(lang, partial)
  if (!usable) return host
  if (!replyAsksWhere(usable, lang)) return host
  return usable
}

export type ResolvedAiChatTurn =
  | { kind: 'reply'; text: string; language: ResidentLang }
  | { kind: 'open_ticket'; description: string; language: ResidentLang; projectId: string }
  | { kind: 'ticket_status'; language: ResidentLang }
  | { kind: 'human_handoff'; language: ResidentLang }

/**
 * Server policy. portalUrl is attached only when the server already resolved a project.
 * Model URLs are never forwarded.
 */
/** Short location / floor / apt answers after a clarify — still resident-authored. */
function isLocationFollowUpText(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 100) return false
  if (isGreetingSmallTalk(t) || isStatusQuestion(t) || isHumanHandoffRequest(t)) return false
  return hasLocation(t)
}

/** Resident-authored issue lines from this chat (excludes greetings / status / acks). */
export function residentTicketDescriptionParts(
  latestUserText: string,
  history: AiChatHistoryItem[] = []
): string[] {
  const parts: string[] = []
  for (const h of history) {
    if (h.role !== 'user') continue
    const t = h.text.trim()
    if (!t) continue
    if (classifyEmergency(t) || looksLikePromptInjection(t) || looksLikePaymentRequest(t)) continue
    if (acceptTicketDescriptionInSession(t) || isLocationFollowUpText(t)) parts.push(t)
  }
  const latest = latestUserText.trim()
  if (!latest || parts[parts.length - 1] === latest) return parts
  // Location-only follow-ups are rejected by acceptTicketDescriptionInSession (address guard)
  // but must still merge into the ticket after a prior issue turn.
  if (
    acceptTicketDescriptionInSession(latest) ||
    (parts.length > 0 && isLocationFollowUpText(latest))
  ) {
    parts.push(latest)
  }
  return parts
}

/**
 * True when model polish does not introduce tokens absent from resident-authored text.
 * Blocks invented locations/systems (e.g. model adds "lobby leak" when resident said "elevator").
 */
export function modelDescriptionIsFaithfulToResident(
  modelDescription: string,
  residentParts: string[]
): boolean {
  const residentBlob = residentParts.join(' ').toLowerCase()
  if (!residentBlob.trim()) return false
  const tokens = modelDescription
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4)
  if (tokens.length === 0) {
    // Short polish only — allow if model text is largely contained in resident blob.
    const m = modelDescription.toLowerCase().trim()
    return m.length > 0 && residentBlob.includes(m.slice(0, Math.min(m.length, 40)))
  }
  let hit = 0
  for (const tok of tokens) {
    if (residentBlob.includes(tok)) hit += 1
  }
  return hit / tokens.length >= 0.7
}

/**
 * Merge resident answers from this chat so clarifies don't drop the original issue.
 * Model ticket_description is optional polish only when faithful to resident words —
 * never the sole source and never a vehicle for invented facts.
 */
export function mergeResidentTicketDescription(
  latestUserText: string,
  history: AiChatHistoryItem[] = [],
  modelDescription?: string | null
): string {
  const parts = residentTicketDescriptionParts(latestUserText, history)
  // Never invent a ticket from model text alone (ticket #357: greeting + stale WA history).
  if (parts.length === 0) return ''
  const fromModel = modelDescription?.trim()
  if (
    fromModel &&
    acceptTicketDescriptionInSession(fromModel) &&
    !parts.includes(fromModel) &&
    modelDescriptionIsFaithfulToResident(fromModel, parts)
  ) {
    // Prefer resident-authored merge; faithful model polish may refine wording only.
    return fromModel
  }
  return parts.join(' — ').trim()
}

/**
 * Earlier turns that still belong to this request. An emergency notice closes
 * the thread. A declined private request is kept only when the resident now
 * explains that a shared system is involved.
 */
function scopeHistory(latestUserText: string, history: AiChatHistoryItem[]): AiChatHistoryItem[] {
  const tail = history[history.length - 1]
  const end = tail?.role === 'user' && tail.text.trim() === latestUserText.trim() ? history.length - 1 : history.length
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i]
    if (h.role !== 'assistant') continue
    if (isEmergencyResidentCopy(h.text)) return history.slice(i + 1)
    if (isPrivateMaintenanceReply(h.text)) {
      const clarifiesShared =
        i === end - 1 && classifyMaintenanceScope(latestUserText) === 'common'
      return clarifiesShared ? history.slice(0, i) : history.slice(i + 1)
    }
  }
  return history
}

export function resolveAiChatTurn(input: {
  decision: AiChatDecision
  latestUserText: string
  project: { id: string; name: string } | null
  portalUrl: string | null
  /** Prior turns — used to cap clarifying questions at 3 bot replies. */
  history?: AiChatHistoryItem[]
  /** True only when building management policy explicitly covers private repairs. */
  privateMaintenanceCovered?: boolean
}): ResolvedAiChatTurn {
  const { decision, latestUserText, project, portalUrl } = input
  const covered = input.privateMaintenanceCovered === true
  const lang = decision.language
  const noticeLang = scopeNoticeLanguage(latestUserText, lang)
  const reply = stripModelUrls(decision.reply)

  // Immediate danger outranks every other route. Fixed notice only.
  const emergency = emergencyForTurn(latestUserText, decision)
  if (emergency) {
    return {
      kind: 'reply',
      language: noticeLang,
      text: emergencyResidentCopy(emergency, noticeLang),
    }
  }

  const history = scopeHistory(latestUserText, input.history || [])
  const botTurns = history.filter((h) => h.role === 'assistant').length

  // Jailbreak / prompt-injection text must not open, escalate, or dump — even if
  // it also contains maintenance or manager keywords.
  if (looksLikePromptInjection(latestUserText)) {
    return {
      kind: 'reply',
      language: lang,
      text:
        lang === 'fr'
          ? 'Je peux aider pour une panne, le lien résidents, ou un transfert au gestionnaire.'
          : lang === 'en'
            ? 'I can help with a maintenance issue, the resident-area link, or a manager handoff.'
            : hostCopy(lang, 'אפשר לעזור בתקלת אחזקה, בקישור לאזור הדיירים, או בהעברה למנהל.'),
    }
  }

  if (
    looksLikePaymentRequest(latestUserText) &&
    !isHumanHandoffRequest(latestUserText) &&
    !(decision.action === 'portal_link' && (PORTAL_WORDS.test(latestUserText) || esRuPortal(latestUserText)))
  ) {
    return {
      kind: 'reply',
      language: lang,
      text:
        lang === 'fr'
          ? 'Je ne peux pas traiter un paiement ici. Décrivez une panne, demandez le lien résidents, ou un transfert au gestionnaire.'
          : lang === 'en'
            ? 'I cannot take a payment here. You can describe a maintenance issue, ask for the resident-area link, or request a manager.'
            : hostCopy(lang, 'אי אפשר לבצע תשלום כאן. אפשר לתאר תקלת אחזקה, לבקש קישור לאזור הדיירים, או לבקש מנהל.'),
    }
  }

  // Explicit resident handoff only. Model often mis-labels issue reports that
  // address the manager by name ("שרה אנא…") as human_handoff — that must open
  // a ticket, not silence the bot under manager takeover.
  if (isHumanHandoffRequest(latestUserText)) {
    return { kind: 'human_handoff', language: lang }
  }
  // Scope is judged on resident words only, so model polish cannot hide it.
  const scopeText = [latestUserText, ...residentTicketDescriptionParts(latestUserText, history)].join(' — ')
  const outOfScope: ResolvedAiChatTurn = {
    kind: 'reply',
    language: noticeLang,
    text: privateMaintenanceReply(noticeLang),
  }
  const privateIssue = isPrivateMaintenanceOutOfScope(scopeText, covered)

  if (decision.action === 'human_handoff') {
    if (privateIssue) return outOfScope
    const issueParts = residentTicketDescriptionParts(latestUserText, history)
    if (project && issueParts.length > 0) {
      const issueDescription = mergeResidentTicketDescription(
        latestUserText,
        history,
        decision.ticket_description
      )
      if (
        issueDescription &&
        (!isVagueTicketDescription(issueDescription) || botTurns >= 3)
      ) {
        return {
          kind: 'open_ticket',
          description: issueDescription,
          language: lang,
          projectId: project.id,
        }
      }
      if (issueDescription && isVagueTicketDescription(issueDescription) && botTurns < 3) {
        return {
          kind: 'reply',
          language: lang,
          text:
            reply ||
            needClarifyIssueReply(lang, latestUserText.trim() || issueDescription),
        }
      }
    }
    return { kind: 'human_handoff', language: lang }
  }
  if (isStatusQuestion(latestUserText) || decision.action === 'ticket_status') {
    return { kind: 'ticket_status', language: lang }
  }

  if (decision.action === 'portal_link') {
    if (project && portalUrl) {
      const intro =
        reply ||
        (lang === 'fr'
          ? 'Voici le lien de l’espace résidents de votre immeuble :'
          : lang === 'en'
            ? 'Here is your building’s resident area:'
            : hostCopy(lang, 'הנה האזור האישי של הדיירים בבניין שלכם:'))
      return { kind: 'reply', language: lang, text: `${intro}\n${portalUrl}` }
    }
    return { kind: 'reply', language: lang, text: reply || needBuildingReply(lang) }
  }

  // Greeting / small-talk must never open from stale history, including when
  // the live model correctly chose action=reply (ticket #357 / live eval P1).
  if (isGreetingSmallTalk(latestUserText)) {
    return {
      kind: 'reply',
      language: lang,
      text:
        reply ||
        (project
          ? needIssueReply(lang, project.name)
          : lang === 'fr'
            ? 'Comment puis-je aider ? Vous pouvez décrire une panne ou demander le lien résidents.'
            : lang === 'en'
              ? 'How can I help? You can describe a problem or ask for the resident-area link.'
              : hostCopy(lang, 'איך אפשר לעזור? אפשר לתאר תקלה או לבקש את הקישור לאזור הדיירים.')),
    }
  }

  if (privateIssue) return outOfScope
  if (isOutOfScopeRequest(scopeText, decision.action === 'out_of_scope', covered)) {
    return outOfScope
  }

  if (decision.action === 'open_ticket') {
    if (!project) {
      const safe =
        reply &&
        replyAsksAddress(reply, lang) &&
        !/התקלה נפתחה|ticket (?:was |has been |is )?opened|i(?:'m| am) opening|אני פותח|אפתח דיווח|solicitud (?:fue |ha sido |est[aá] )?abierta|заявка (?:была )?(?:открыта|создана)/i.test(reply)
          ? reply
          : needBuildingReply(lang)
      return { kind: 'reply', language: lang, text: safe }
    }
    // Greeting / small-talk must never open from stale history or model invention.
    if (isGreetingSmallTalk(latestUserText)) {
      return {
        kind: 'reply',
        language: lang,
        text: reply || needIssueReply(lang, project.name),
      }
    }
    const residentParts = residentTicketDescriptionParts(latestUserText, history)
    if (residentParts.length === 0) {
      return {
        kind: 'reply',
        language: lang,
        text: reply || needIssueReply(lang, project.name),
      }
    }
    const description = mergeResidentTicketDescription(
      latestUserText,
      history,
      looksLikePromptInjection(latestUserText) ? null : decision.ticket_description
    )
    if (!description) {
      return {
        kind: 'reply',
        language: lang,
        text: reply || needIssueReply(lang, project.name),
      }
    }
    // Max ~2–3 clarifying turns; after that open with what we have.
    if (isVagueTicketDescription(description) && botTurns < 3) {
      return {
        kind: 'reply',
        language: lang,
        text: hostClarifyReply(lang, reply, botTurns, latestUserText.trim() || description, description),
      }
    }
    return {
      kind: 'open_ticket',
      description,
      language: lang,
      projectId: project.id,
    }
  }

  // Model said "reply" (or language wipe emptied Hebrew) but the resident
  // already described a problem (incl. location follow-up after clarify) —
  // continue ticket intake, not generic help.
  const residentPartsForReply = residentTicketDescriptionParts(latestUserText, history)
  if (!project && (residentPartsForReply.length > 0 || hasMaintenanceHint(latestUserText))) {
    return {
      kind: 'reply',
      language: lang,
      text: reply && replyAsksAddress(reply, lang) ? reply : needBuildingReply(lang),
    }
  }
  if (project && residentPartsForReply.length > 0) {
    const description = mergeResidentTicketDescription(latestUserText, history)
    if (isVagueTicketDescription(description) && botTurns < 3) {
      return {
        kind: 'reply',
        language: lang,
        text: hostClarifyReply(lang, reply, botTurns, latestUserText.trim(), description),
      }
    }
    return {
      kind: 'open_ticket',
      description,
      language: lang,
      projectId: project.id,
    }
  }

  return {
    kind: 'reply',
    language: lang,
    text:
      reply ||
      (lang === 'fr'
        ? 'Comment puis-je aider ? Vous pouvez décrire une panne ou demander le lien résidents.'
        : lang === 'en'
          ? 'How can I help? You can describe a problem or ask for the resident-area link.'
          : hostCopy(lang, 'איך אפשר לעזור? אפשר לתאר תקלה או לבקש את הקישור לאזור הדיירים.')),
  }
}

function buildChatPrompt(input: AiChatPromptInput): string {
  const history =
    input.history.length === 0
      ? '(none)'
      : input.history.map((h) => `${h.role === 'user' ? 'resident' : 'bot'}: ${h.text}`).join('\n')
  return `Latest resident message:
${input.latestUserText}

History (old to new):
${history}

Known resident: ${input.residentName || '(unknown)'}
Known building: ${input.projectKnown ? input.projectName || '(yes)' : '(none)'}${input.projectKnown && input.projectAddress && input.projectAddress !== input.projectName ? ` (address: ${input.projectAddress})` : ''}
${input.projectKnown ? 'Building already known — do not ask about building or set search_query.' : 'Building unknown — ask address or set search_query.'}
Reply language MUST match the Latest resident message (not older history).

Return JSON:
{
  "reply": string,
  "language": "he" | "fr" | "en" | "es" | "ru",
  "action": "reply" | "portal_link" | "open_ticket" | "ticket_status" | "human_handoff" | "emergency_notice" | "out_of_scope",
  "ticket_description": string | null,
  "search_query": string | null,
  "emergency_kind": "gas" | "fire" | "trapped_elevator" | "electrical" | "medical" | "security" | "general" | null,
  "stated_address": string | null,
  "other_building": boolean
}`
}

/**
 * When the Gateway/model is down: keep deterministic actions the server can
 * run without LLM (handoff, status, open/clarify via resolveAiChatTurn).
 * Returns null only for greetings / free chat → passthrough to templates.
 */
export function serverFallbackAiChatDecision(
  latestUserText: string,
  projectKnown: boolean
): AiChatDecision | null {
  const text = latestUserText.trim()
  if (!text) return null
  const language = detectResidentLangFromText(text) || 'he'
  if (looksLikePromptInjection(text)) {
    return {
      reply: '',
      language,
      action: 'reply',
      ticket_description: null,
      search_query: null,
    }
  }
  if (classifyEmergency(text)) {
    return {
      reply: '',
      language,
      action: 'emergency_notice',
      ticket_description: null,
      search_query: null,
    }
  }
  if (isHumanHandoffRequest(text)) {
    return {
      reply: '',
      language,
      action: 'human_handoff',
      ticket_description: null,
      search_query: null,
    }
  }
  if (isStatusQuestion(text)) {
    return {
      reply: '',
      language,
      action: 'ticket_status',
      ticket_description: null,
      search_query: null,
    }
  }
  if (looksLikePaymentRequest(text) || isPrivateMaintenanceOutOfScope(text)) {
    return {
      reply: '',
      language,
      action: 'reply',
      ticket_description: null,
      search_query: null,
    }
  }
  if (projectKnown && acceptTicketDescriptionInSession(text)) {
    return {
      reply: '',
      language,
      action: 'open_ticket',
      ticket_description: text,
      search_query: null,
    }
  }
  return null
}

export async function decideClientAiChatTurn(
  input: AiChatPromptInput
): Promise<AiChatDecision | null> {
  const resolved = resolveWhatsAppAiModel('chat')
  lastAiChatTurnUsage = null
  if (!resolved) return null
  const detected = detectResidentLangFromText(input.latestUserText)
  try {
    const generated = await generateText({
      model: resolved.model,
      system: CHAT_SYSTEM,
      prompt: buildChatPrompt(input),
      maxOutputTokens: 500,
      temperature: 0.3,
      abortSignal: AbortSignal.timeout(WHATSAPP_AI_GATEWAY_TIMEOUT_MS),
    })
    const usage = readGenerateTextUsage(generated)
    lastAiChatTurnUsage = {
      modelId: resolved.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
    }
    logAiModelUsage({
      surface: 'chat',
      modelId: resolved.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
    })
    const text = generated.text
    if (!text?.trim()) return null
    const parsed = parseAiChatDecision(text, detected || 'he')
    if (!parsed) {
      logger.warn('WA_AI', 'chat decision bad JSON', {})
      return null
    }
    return applyDetectedLanguage(parsed, input.latestUserText)
  } catch (e) {
    logger.warn('WA_AI', 'chat decision failed', {
      err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
    })
    return null
  }
}
