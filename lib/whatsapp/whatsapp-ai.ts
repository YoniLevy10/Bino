import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * AI-powered WhatsApp helpers via Vercel AI Gateway.
 *
 * Enable:
 *   WHATSAPP_AI_ENABLED=true
 *   AI_GATEWAY_API_KEY=…  (or VERCEL_OIDC_TOKEN on Vercel)
 *
 * Intake also respects WHATSAPP_AI_INTAKE_ENABLED
 * (default on when AI enabled; set "false" to keep rewrite-only).
 */
import { generateText } from 'ai'
import { interpolateWhatsAppTemplate } from '@/lib/whatsapp/whatsapp-templates'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  hasAiGatewayAuth,
  resolveWhatsAppAiModel,
  WHATSAPP_AI_GATEWAY_TIMEOUT_MS,
} from '@/lib/whatsapp/whatsapp-ai-gateway'
import { getLogger } from '@/lib/shared/logging'
import { extractInlineAddressPhrases } from '@/lib/whatsapp/whatsapp-address-extract'
import { logAiModelUsage, readGenerateTextUsage } from '@/lib/whatsapp-ai-chat/run-log'

const logger = getLogger()

const REWRITE_SYSTEM = `אתה עוזר WhatsApp של מערכת ניהול בניינים בישראל.
תפקידך לשלוח הודעות קצרות, ידידותיות ומקצועיות לדיירים בעברית.
כללים:
- עברית בלבד
- מקסימום 4 משפטים
- שמור על כל הפרטים החשובים מהתבנית (מספר תקלה, שם פרויקט וכו')
- אל תוסיף ברכות ארוכות
- אמוג'י — רק אם הם בתבנית המקורית`

const INTAKE_SYSTEM = `אתה נציג WhatsApp קצר של Bino לדייר עדיין לא רשום.
המטרה היחידה כאן: לזהות בניין. אחרי זיהוי הבניין השרת שואל שם / מאשר / שומר דייר / פותח תקלה — אל תוסיף שלבים.

חוקים:
1. שפת הדייר (he/fr/en). ברירת מחדל he. הודעה אחת קצרה.
2. אל תמציא בניינים. חיפוש רק דרך search_query.
3. רחוב/כתובת/קוד → חובה search_query (גם בלי מספר בית). דוגמה: "חלץ" → search_query="חלץ".
4. אל תבקש שוב כתובת אם כבר יש רמז — קודם חפש. רק אם החיפוש נכשל בקש מספר בית.
5. ברכה בלבד → search_query=null ובקש כתובת קצרה.
6. כמה מועמדים → select_project_index / select_project_id. מספר בלבד (למשל "2") → select_project_index.
7. אל תמציא תקלה. ticket_description רק ממילות הדייר. אל תכתוב שנפתחה תקלה, שאני פותח, או שיש מספר. השרת שולח אישור רק אחרי יצירה.
8. אל תשאל שם דייר ואל תאשר פרטים — השרת עושה זאת.
9. JSON בלבד לפי הסכמה.
10. Bino מטפלת רק בתחזוקה בשטחים משותפים ואינה שירות חירום. אל תכתוב שמישהו עודכן או בדרך.`

export function isWhatsAppAiEnabled(): boolean {
  return process.env.WHATSAPP_AI_ENABLED === 'true' && hasAiGatewayAuth()
}

export function isWhatsAppAiIntakeEnabled(): boolean {
  if (process.env.WHATSAPP_AI_INTAKE_ENABLED === 'false') return false
  if (process.env.WHATSAPP_AI_INTAKE_ENABLED === 'true') return isWhatsAppAiEnabled()
  return isWhatsAppAiEnabled()
}

export async function generateAIWhatsAppResponse(
  templateText: string,
  vars: Record<string, string>,
  context?: { situation?: string }
): Promise<string> {
  const fallback = interpolateWhatsAppTemplate(templateText, vars)
  if (!isWhatsAppAiEnabled()) return fallback

  const resolved = resolveWhatsAppAiModel('rewrite')
  if (!resolved) return fallback

  try {
    const { text } = await generateText({
      model: resolved.model,
      system: REWRITE_SYSTEM,
      prompt:
        `צור הודעת WhatsApp טבעית ויפה למצב הזה.\n` +
        (context?.situation ? `מצב: ${context.situation}\n` : '') +
        `תבנית בסיסית:\n${fallback}\n\nהחזר רק את טקסט ההודעה, ללא הסברים.`,
      maxOutputTokens: 300,
      abortSignal: AbortSignal.timeout(WHATSAPP_AI_GATEWAY_TIMEOUT_MS),
    })
    if (text?.trim()) return text.trim()
  } catch (e) {
    logger.warn('WA_AI', 'rewrite failed; using template fallback', {
      err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
    })
  }
  return fallback
}

export type AiIntakeBuildingCandidate = {
  id: string
  name: string
  address?: string | null
}

export type AiIntakeHistoryItem = {
  role: 'user' | 'assistant'
  text: string
}

export type AiIntakeDecision = {
  reply: string
  language: ResidentLang
  search_query: string | null
  select_project_id: string | null
  /** 1-based index into candidate list */
  select_project_index: number | null
  ticket_description: string | null
  open_ticket: boolean
}

export type AiIntakePromptInput = {
  latestUserText: string
  history: AiIntakeHistoryItem[]
  candidateBuildings: AiIntakeBuildingCandidate[]
  activeProject: { id: string; name: string; address?: string | null } | null
  lastReporterProject: { id: string; name: string } | null
}

export function emptyAiIntakeDecision(
  reply: string,
  language: ResidentLang = 'he'
): AiIntakeDecision {
  return {
    reply,
    language,
    search_query: null,
    select_project_id: null,
    select_project_index: null,
    ticket_description: null,
    open_ticket: false,
  }
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i)
  return (fenced?.[1] ?? trimmed).trim()
}

export function parseAiIntakeDecision(
  raw: string,
  fallbackLang: ResidentLang = 'he'
): AiIntakeDecision | null {
  try {
    const parsed = JSON.parse(stripJsonFence(raw)) as Record<string, unknown>
    const languageRaw = String(parsed.language ?? fallbackLang).toLowerCase()
    const language: ResidentLang =
      languageRaw === 'fr' || languageRaw === 'en' || languageRaw === 'he' || languageRaw === 'es' || languageRaw === 'ru'
        ? languageRaw
        : fallbackLang

    const reply = String(parsed.reply ?? '').trim()
    const search_query = parsed.search_query
      ? String(parsed.search_query).trim() || null
      : null
    const select_project_id = parsed.select_project_id
      ? String(parsed.select_project_id).trim() || null
      : null
    const idxRaw = parsed.select_project_index
    const select_project_index =
      typeof idxRaw === 'number' && Number.isFinite(idxRaw)
        ? Math.trunc(idxRaw)
        : typeof idxRaw === 'string' && /^\d+$/.test(idxRaw.trim())
          ? parseInt(idxRaw.trim(), 10)
          : null
    const ticket_description = parsed.ticket_description
      ? String(parsed.ticket_description).trim() || null
      : null
    const open_ticket = parsed.open_ticket === true

    if (!reply && !open_ticket) return null

    return {
      reply:
        reply ||
        (language === 'fr'
          ? 'Un instant, je traite votre demande.'
          : language === 'en'
            ? 'One moment while I process your request.'
            : hostCopy(language, 'רגע, מטפל בבקשה שלכם.')),
      language,
      search_query,
      select_project_id,
      select_project_index,
      ticket_description,
      open_ticket,
    }
  } catch {
    return null
  }
}

function buildIntakeUserPrompt(input: AiIntakePromptInput): string {
  const historyLines =
    input.history.length === 0
      ? '(אין היסטוריה)'
      : input.history
          .map((h) => `${h.role === 'user' ? 'דייר' : 'בוט'}: ${h.text}`)
          .join('\n')

  const candidates =
    input.candidateBuildings.length === 0
      ? '(אין מועמדים כרגע)'
      : input.candidateBuildings
          .map(
            (b, i) =>
              `${i + 1}. id=${b.id} | ${b.name}${b.address ? ` | ${b.address}` : ''}`
          )
          .join('\n')

  const active = input.activeProject
    ? `id=${input.activeProject.id} | ${input.activeProject.name}${
        input.activeProject.address ? ` | ${input.activeProject.address}` : ''
      }`
    : '(אין)'

  const last = input.lastReporterProject
    ? `id=${input.lastReporterProject.id} | ${input.lastReporterProject.name}`
    : '(אין)'

  return `הודעת דייר אחרונה:
${input.latestUserText}

היסטוריית שיחה (ישן→חדש):
${historyLines}

בניין פעיל בסשן:
${active}

בניין אחרון שעליו דיווח בעבר:
${last}

מועמדי בניין נוכחיים (אם יש רשימה פתוחה):
${candidates}

חשוב:
- אם הודעת הדייר מכילה רחוב/כתובת/שם בניין (גם בלי מספר) — חובה search_query (לא null).
- ברכה בלבד → search_query=null.
- אל תמציא בניינים בתשובה; החיפוש ירוץ בשרת על search_query.

החזר JSON עם השדות:
{
  "reply": string,
  "language": "he" | "fr" | "en" | "es" | "ru",
  "search_query": string | null,
  "select_project_id": string | null,
  "select_project_index": number | null,
  "ticket_description": string | null,
  "open_ticket": boolean
}`
}


/** Host-side fallback: street-only text like "חלץ" must still hit Supabase search. */
export function looksLikeBuildingSearchText(text: string): boolean {
  const t = text.trim()
  if (!t || t.length < 2 || t.length > 80) return false
  if (/^(שלום|היי|הי|בוקר\s*טוב|ערב\s*טוב|תודה|ok|okay|hi|hello|bonjour|hola|привет|здравствуйте)[!?.…]*$/i.test(t)) {
    return false
  }
  // Pure numeric selection 1..10 is list pick, not a new search.
  if (/^\d{1,2}$/.test(t)) return false
  // Project codes / START_ codes
  if (/^(START_)?BMK\d+/i.test(t)) return true
  // Hebrew / Latin street-like token (with or without house number)
  if (/[\u0590-\u05FF\u0400-\u04FFA-Za-z]{2,}/.test(t)) return true
  return false
}

/**
 * Prefer model search_query; if missing, use resident text when it looks like an address hint.
 */
export function resolveBuildingSearchQuery(
  decision: AiIntakeDecision,
  latestUserText: string
): string | null {
  const fromModel = decision.search_query?.trim() || null
  if (fromModel) return fromModel
  const raw = latestUserText.trim()
  if (!raw) return null
  if (decision.select_project_id || decision.select_project_index != null) return null
  // Never skip building search just because the model asked to open a ticket.
  // That path sent "I'm opening a ticket" with no building bound and no row created.
  const addressHints = extractInlineAddressPhrases(raw)
  if (addressHints[0]) return addressHints[0]
  if (!looksLikeBuildingSearchText(raw)) return null
  if (raw.length > 80) return null
  return raw
}

export async function decideUnknownResidentAiTurn(
  input: AiIntakePromptInput
): Promise<AiIntakeDecision | null> {
  if (!isWhatsAppAiIntakeEnabled()) return null

  const resolved = resolveWhatsAppAiModel('intake')
  if (!resolved) return null

  try {
    const generated = await generateText({
      model: resolved.model,
      system: INTAKE_SYSTEM,
      prompt: buildIntakeUserPrompt(input),
      maxOutputTokens: 600,
      temperature: 0.2,
      abortSignal: AbortSignal.timeout(WHATSAPP_AI_GATEWAY_TIMEOUT_MS),
    })
    const usage = readGenerateTextUsage(generated)
    logAiModelUsage({
      surface: 'intake',
      modelId: resolved.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
    })
    const text = generated.text
    if (!text?.trim()) return null
    const parsed = parseAiIntakeDecision(text)
    if (!parsed) {
      logger.warn('WA_AI', 'intake decision bad JSON; host will soft-fallback', {})
    }
    return parsed
  } catch (e) {
    logger.warn('WA_AI', 'intake decision failed; host will soft-fallback', {
      err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
    })
    return null
  }
}

export function fallbackUnknownResidentPrompt(lang: ResidentLang = 'he'): AiIntakeDecision {
  if (lang === 'fr') {
    return emptyAiIntakeDecision("Adresse de l'immeuble ? (rue + numéro)", 'fr')
  }
  if (lang === 'en') {
    return emptyAiIntakeDecision('Building address? (street + number)', 'en')
  }
  if (lang === 'es' || lang === 'ru') return emptyAiIntakeDecision(hostCopy(lang, 'מה כתובת הבניין? (רחוב + מספר)'), lang)
  return emptyAiIntakeDecision('מה כתובת הבניין? (רחוב + מספר)', 'he')
}
