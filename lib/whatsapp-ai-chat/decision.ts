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
  isGreetingSmallTalk,
  isStatusQuestion,
} from '@/lib/whatsapp/whatsapp-intent'
import { isHumanHandoffRequest } from '@/lib/whatsapp/whatsapp-resident-handoff'
import {
  resolveWhatsAppAiModel,
  WHATSAPP_AI_GATEWAY_TIMEOUT_MS,
} from '@/lib/whatsapp/whatsapp-ai-gateway'
import { getLogger } from '@/lib/shared/logging'

const logger = getLogger()

export type AiChatAction = 'reply' | 'portal_link' | 'open_ticket' | 'ticket_status' | 'human_handoff'

export type AiChatDecision = {
  reply: string
  language: ResidentLang
  action: AiChatAction
  ticket_description: string | null
  search_query: string | null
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
}

const CHAT_SYSTEM = `You are Bino WhatsApp support for building maintenance.
LANGUAGE (critical): Match the Latest resident message only.
- English text → language="en" and reply in English.
- French text → language="fr" and reply in French.
- Hebrew text → language="he" and reply in Hebrew.
Do NOT keep answering in Hebrew just because earlier history was Hebrew.
Max 2 short sentences. Professional tone.

ONLY job: open a maintenance ticket, give resident-area link, report ticket status from server, or hand off to a human manager.

ALLOWED:
1) If building is UNKNOWN: ask for street+number OR set search_query from their text.
2) If the issue is NOT detailed enough for a technician (missing where in the building and/or what exactly broke): action=reply and ask 1 short clarifying question (location, then what/urgency). Cap at 2–3 questions total in the whole chat, then open.
3) When detailed enough for a tech (what + where, or a long clear description): action=open_ticket + ticket_description (merge details from earlier messages).
4) Resident asks for portal/resident area: action=portal_link.
5) Resident asks about ticket progress / status: action=ticket_status (short reply OK; server fills real statuses — never invent numbers).
6) Resident asks for a human / manager / agent: action=human_handoff (short polite reply WITHOUT a phone number — server notifies the manager).
7) Greeting only on first turn; do not re-greet if history already has a greeting.

HARD RULES when Known building is set:
- NEVER ask which building.
- NEVER set search_query.
- Do not restart the flow or re-ask "do you want to open a ticket?".
- A problem description in ANY language (e.g. "There is a broken window") is NOT a greeting — clarify or open_ticket; never a generic "how can I help".
- Naming the manager (e.g. "שרה אנא פעלי") inside a maintenance report is open_ticket, NOT human_handoff.

FORBIDDEN:
- Invent ticket numbers, statuses, building names, addresses, worker names, phone numbers, or URLs.
- Never say a ticket was opened, is opening, or has a number. The server sends that confirmation after insert.
- Promise arrival times, prices, or outcomes.
- Free chat off maintenance / ticket / portal / human handoff.
- Put a URL or phone number in reply (server adds portal link / handoff).
- Repeating the same generic help line after the resident already described a problem.

Vague issues (e.g. TV / door / water / broken window without location): ask clarifying questions first; keep their words; open when location + issue are clear OR after 2–3 bot turns.

Actions:
- greeting / clarify: reply
- portal link: portal_link
- clear issue: open_ticket + ticket_description
- status / progress question: ticket_status
- ask for human/manager: human_handoff
- building text while building unknown: search_query

Return JSON only, no markdown.`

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
  const latin = (t.match(/[A-Za-zÀ-ÿ]/g) || []).length
  if (hebrew === 0 && latin === 0) return null
  if (hebrew >= 2 && hebrew >= latin) return 'he'
  if (latin >= 2 && latin > hebrew) {
    const lower = t.toLowerCase()
    // Accents OR common FR maintenance / chat tokens (incl. unaccented).
    if (
      /[àâäéèêëïîôùûüçœ]/i.test(t) ||
      /\b(bonjour|bonsoir|merci|salut|oui|non|appartement|immeuble|panne|ascenseur|s['’]il|svp|fenetre|fenêtre|etage|étage|fuite|plomberie|chauffage|couloir|probleme|problème|l['’]ascenseur|l['’]eau|chez\s+moi|je\s+(suis|vais|vois|ai)|nous\s+avons)\b/i.test(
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
  const latin = (t.match(/[A-Za-zÀ-ÿ]/g) || []).length
  if (lang === 'he') return hebrew > 0
  return latin > 0 && hebrew === 0
}

/** Prefer script of latest message over model language / stale Hebrew history. */
export function applyDetectedLanguage(
  decision: AiChatDecision,
  latestUserText: string
): AiChatDecision {
  const detected = detectResidentLangFromText(latestUserText)
  if (!detected) return decision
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

export function parseAiChatDecision(
  raw: string,
  fallbackLang: ResidentLang = 'he'
): AiChatDecision | null {
  try {
    const parsed = JSON.parse(stripJsonFence(raw)) as Record<string, unknown>
    const language = normalizeResidentLang(
      typeof parsed.language === 'string' ? parsed.language : fallbackLang
    )
    const actionRaw = String(parsed.action ?? 'reply')
    const action: AiChatAction =
      actionRaw === 'portal_link' ||
      actionRaw === 'open_ticket' ||
      actionRaw === 'ticket_status' ||
      actionRaw === 'human_handoff'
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
    return { reply, language, action, ticket_description, search_query }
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
  return 'כדי להמשיך כתבו את כתובת הבניין (רחוב ומספר).'
}

export function needIssueReply(lang: ResidentLang, buildingName: string): string {
  if (lang === 'fr') {
    return `Immeuble : ${buildingName}. Décrivez brièvement le problème et j'ouvre la demande.`
  }
  if (lang === 'en') {
    return `Building: ${buildingName}. Briefly describe the problem and I will open the request.`
  }
  return `הבניין: ${buildingName}. כתבו בקצרה מה התקלה ואפתח אותה.`
}

const LOCATION_HINT =
  /\b(floor|apt|apartment|living\s*room|room|lobby|hallway|parking|elevator|kitchen|bathroom|basement|roof|stair|entrance|unit)\b|קומה|דירה|חדר|סלון|לובי|מסדרון|חניה|מעלית|מטבח|שירותים|מרתף|גג|מדרגות|כניסה|שטח\s*משותף|\b(étage|etage|appartement|pi[eè]ce|salon|couloir|ascenseur|cuisine|salle|parking|hall|entr[ée]e|interphone|sous-sol|rez-de-chauss)\b/i

/** Too thin for a technician alone — ask where / what before opening. */
export function isVagueTicketDescription(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (t.length < 10) return true
  const words = t.split(/\s+/).filter(Boolean)
  if (words.length <= 2 && t.length < 24) return true
  // Short reports without a place in the building still need a follow-up.
  if (t.length < 80 && words.length <= 8 && !LOCATION_HINT.test(t)) return true
  return false
}

/**
 * Image/video caption is enough to open a ticket (no "please describe" loop).
 * Used by inbound media so a clear caption never falls through to AI handoff.
 */
export function isMediaCaptionReadyToOpenTicket(caption: string | null | undefined): boolean {
  const t = (caption || '').trim()
  if (!acceptTicketDescriptionInSession(t)) return false
  return !isVagueTicketDescription(t)
}

export function needClarifyIssueReply(lang: ResidentLang, partial: string): string {
  const hint = partial.trim().slice(0, 40)
  if (lang === 'fr') {
    return hint
      ? `Compris : « ${hint} ». Où exactement (étage / appartement / parties communes) ? Y a-t-il un danger immédiat ?`
      : 'Pouvez-vous préciser où et ce qui ne fonctionne pas ?'
  }
  if (lang === 'en') {
    return hint
      ? `Got it: “${hint}”. Where exactly (floor / apt / common area)? Any immediate danger or leak?`
      : 'Can you say where it is and what exactly is wrong?'
  }
  return hint
    ? `הבנתי: «${hint}». איפה בדיוק (קומה / דירה / שטח משותף)? יש סכנה מיידית או נזילה?`
    : 'אפשר לפרט איפה זה ומה בדיוק לא תקין?'
}

/** Second clarify — access / urgency so a tech can prepare. */
export function needClarifyAccessReply(lang: ResidentLang): string {
  if (lang === 'fr') {
    return "Merci. Faut-il entrer chez vous, et c'est urgent aujourd'hui ?"
  }
  if (lang === 'en') {
    return 'Thanks. Do we need access to your apartment, and is it urgent today?'
  }
  return 'תודה. צריך כניסה לדירה, והאם זה דחוף להיום?'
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
  return LOCATION_HINT.test(t)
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

export function resolveAiChatTurn(input: {
  decision: AiChatDecision
  latestUserText: string
  project: { id: string; name: string } | null
  portalUrl: string | null
  /** Prior turns — used to cap clarifying questions at 3 bot replies. */
  history?: AiChatHistoryItem[]
}): ResolvedAiChatTurn {
  const { decision, latestUserText, project, portalUrl, history = [] } = input
  const lang = decision.language
  const reply = stripModelUrls(decision.reply)
  const botTurns = history.filter((h) => h.role === 'assistant').length

  // Explicit resident handoff only. Model often mis-labels issue reports that
  // address the manager by name ("שרה אנא…") as human_handoff — that must open
  // a ticket, not silence the bot under manager takeover.
  if (isHumanHandoffRequest(latestUserText)) {
    return { kind: 'human_handoff', language: lang }
  }
  if (decision.action === 'human_handoff') {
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
            : 'הנה האזור האישי של הדיירים בבניין שלכם:')
      return { kind: 'reply', language: lang, text: `${intro}\n${portalUrl}` }
    }
    return { kind: 'reply', language: lang, text: reply || needBuildingReply(lang) }
  }

  if (decision.action === 'open_ticket') {
    if (!project) {
      const safe =
        reply && !/התקלה נפתחה|ticket (?:was |has been |is )?opened|i(?:'m| am) opening|אני פותח|אפתח דיווח/i.test(reply)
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
      decision.ticket_description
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
      const clarify =
        reply ||
        (botTurns >= 1
          ? needClarifyAccessReply(lang)
          : needClarifyIssueReply(lang, latestUserText.trim() || description))
      return {
        kind: 'reply',
        language: lang,
        text: clarify,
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
  if (project && residentPartsForReply.length > 0) {
    const description = mergeResidentTicketDescription(latestUserText, history)
    if (isVagueTicketDescription(description) && botTurns < 3) {
      return {
        kind: 'reply',
        language: lang,
        text:
          reply ||
          (botTurns >= 1
            ? needClarifyAccessReply(lang)
            : needClarifyIssueReply(lang, latestUserText.trim())),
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
          : 'איך אפשר לעזור? אפשר לתאר תקלה או לבקש את הקישור לאזור הדיירים.'),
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
Known building: ${input.projectKnown ? input.projectName || '(yes)' : '(none)'}
${input.projectKnown ? 'Building already known — do not ask about building or set search_query.' : 'Building unknown — ask address or set search_query.'}
Reply language MUST match the Latest resident message (not older history).

Return JSON:
{
  "reply": string,
  "language": "he" | "fr" | "en",
  "action": "reply" | "portal_link" | "open_ticket" | "ticket_status" | "human_handoff",
  "ticket_description": string | null,
  "search_query": string | null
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
  if (!resolved) return null
  const detected = detectResidentLangFromText(input.latestUserText)
  try {
    const { text } = await generateText({
      model: resolved.model,
      system: CHAT_SYSTEM,
      prompt: buildChatPrompt(input),
      maxOutputTokens: 500,
      temperature: 0.3,
      abortSignal: AbortSignal.timeout(WHATSAPP_AI_GATEWAY_TIMEOUT_MS),
    })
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
