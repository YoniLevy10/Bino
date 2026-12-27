/**
 * Opt-in WhatsApp chatbot for one client.
 * Replies, attaches a server-built resident-portal link, or hands a
 * description to the existing ticket-open path. Never runs unless the gate is on.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'
import { getResidentPortalJoinUrl } from '@/lib/shared/public-origin'
import {
  findApprovedResidentByPhoneClient,
  type ResidentRow,
} from '@/lib/residents/residents-whatsapp'
import {
  extractMetaWaMessageId,
  loadWhatsAppThreadForPhone,
  persistWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-message-store'
import { saveResidentLanguage } from '@/lib/whatsapp/whatsapp-resident-language'
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-send'
import { getActiveSession, type SessionRow } from '@/lib/whatsapp-webhook/session-expire'
import { searchProjectsByBuilding } from '@/lib/whatsapp-webhook/project-selection'
import type { ProjectRow } from '@/lib/whatsapp/whatsapp-interactive'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  decideClientAiChatTurn,
  needBuildingReply,
  resolveAiChatTurn,
  serverFallbackAiChatDecision,
  type AiChatDecision,
  type AiChatHistoryItem,
  type AiChatPromptInput,
} from '@/lib/whatsapp-ai-chat/decision'
import {
  formatOpenTicketsStatusReply,
  loadOpenTicketsStatusLines,
} from '@/lib/whatsapp/whatsapp-ticket-status-reply'
import { handoffResidentToManager } from '@/lib/whatsapp/whatsapp-resident-handoff'
import {
  askResidentNamePrompt,
  beginUnknownResidentNameRegistration,
} from '@/lib/whatsapp-webhook/unknown-resident-register'
import {
  fallbackAskIssue,
  sanitizeResidentFacingAiText,
} from '@/lib/whatsapp-ai-chat/outbound-truth'

const logger = getLogger()

export type ClientAiChatResult =
  | { kind: 'handled' }
  | { kind: 'passthrough' }
  | { kind: 'open_ticket'; description: string; language: ResidentLang }

export type RunClientAiChatArgs = {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  textBody: string
  waCreds?: { phoneNumberId?: string; accessToken?: string }
  decideTurn?: (input: AiChatPromptInput) => Promise<AiChatDecision | null>
  searchBuildings?: typeof searchProjectsByBuilding
  findResident?: typeof findApprovedResidentByPhoneClient
  sendText?: (text: string) => Promise<void>
  /** Test / lab seam — skip inbox load when provided. */
  historyOverride?: AiChatHistoryItem[]
}

async function defaultSendText(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  text: string
  waCreds?: { phoneNumberId?: string; accessToken?: string }
}): Promise<void> {
  const body = args.text.trim()
  if (!body) return
  const result = await sendWhatsAppTextMessage(args.from, body, args.waCreds, {
    clientId: args.clientId,
  })
  const metaOk = Boolean(result)
  if (!metaOk) {
    // Still persist + mark handled upstream so templates do not double-reply.
    logger.warn('WEBHOOK', 'WhatsApp AI chat Meta send failed (turn still handled to avoid double-reply)', {
      phoneTail: args.from.slice(-4),
    })
  }
  // Await so Vercel does not freeze before the inbox mirror row lands (same class as #359).
  try {
    await persistWhatsAppMessage(args.supabaseAdmin, {
      clientId: args.clientId,
      phone: args.from,
      direction: 'out',
      body,
      messageType: 'text',
      waMessageId: extractMetaWaMessageId(result),
      outboundSource: 'ai_chat',
    })
  } catch (e) {
    logger.warn('WEBHOOK', 'WhatsApp AI chat inbox persist failed', {
      err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      phoneTail: args.from.slice(-4),
      metaOk,
    })
  }
}

/** Drop months-old WA inbox rows so closed tickets are not re-opened as "history". */
export const AI_CHAT_HISTORY_MAX_AGE_MS = 2 * 60 * 60 * 1000

export type AiChatHistorySourceMessage = {
  direction?: string
  body?: string | null
  created_at?: string | null
}

/** Assistant copy that marks a prior ticket was already opened in this thread. */
const PRIOR_TICKET_OPENED_HINT =
  /התקלה נפתחה|ticket (?:was |has been )?opened|demande (?:a été |est )?ouverte|✅\s*\*?#?\d{2,}/i

/**
 * Drop turns before the last "ticket opened" bot confirmation so a new issue
 * does not inherit an unrelated prior maintenance description.
 */
export function sliceHistoryAfterPriorTicketOpened(
  history: AiChatHistoryItem[]
): AiChatHistoryItem[] {
  let cut = -1
  for (let i = 0; i < history.length; i++) {
    const h = history[i]
    if (h.role === 'assistant' && PRIOR_TICKET_OPENED_HINT.test(h.text)) {
      cut = i
    }
  }
  if (cut < 0) return history
  return history.slice(cut + 1)
}

/** Pure filter used by loadHistory — exported for ticket #357 regression tests. */
export function filterAiChatHistoryMessages(
  messages: AiChatHistorySourceMessage[],
  nowMs = Date.now(),
  maxAgeMs = AI_CHAT_HISTORY_MAX_AGE_MS
): AiChatHistoryItem[] {
  const cutoff = nowMs - maxAgeMs
  // Thread is chronological (oldest→newest). Keep only recent, then last 8 turns.
  const recent = messages
    .filter((m) => {
      const at = m.created_at ? new Date(m.created_at).getTime() : NaN
      return Number.isFinite(at) && at >= cutoff
    })
    .map((m) => ({
      role: (String(m.direction) === 'out' ? 'assistant' : 'user') as 'user' | 'assistant',
      text: String(m.body || '').trim(),
    }))
    .filter((h) => h.text.length > 0)
    .slice(-8)
  return sliceHistoryAfterPriorTicketOpened(recent)
}

async function loadHistory(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string
): Promise<AiChatHistoryItem[]> {
  try {
    const thread = await loadWhatsAppThreadForPhone(supabaseAdmin, clientId, from, 12)
    return filterAiChatHistoryMessages(thread.messages || [])
  } catch {
    return []
  }
}

async function loadProject(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  projectId: string
): Promise<{ id: string; name: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('projects')
    .select('id, name')
    .eq('id', projectId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { id?: string; name?: string | null }
  if (!row.id) return null
  return { id: row.id, name: (row.name || '').trim() || row.id }
}

async function createSession(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string,
  projectId: string,
  lang: ResidentLang
): Promise<SessionRow | null> {
  await supabaseAdmin
    .from('sessions')
    .update({
      is_active: false,
      active_ticket_id: null,
      last_activity_at: new Date().toISOString(),
    })
    .eq('phone_number', from)
    .eq('client_id', clientId)
    .eq('is_active', true)

  const { error } = await supabaseAdmin.from('sessions').insert({
    phone_number: from,
    client_id: clientId,
    project_id: projectId,
    is_active: true,
    active_ticket_id: null,
    preferred_language: lang,
    last_activity_at: new Date().toISOString(),
  })
  if (error) {
    logger.warn('WEBHOOK', 'WhatsApp AI chat session create failed', { err: error.message })
    return null
  }
  return getActiveSession(from, supabaseAdmin, clientId)
}

async function rememberLanguage(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string,
  lang: ResidentLang,
  sessionId: string | null
): Promise<void> {
  try {
    await saveResidentLanguage(supabaseAdmin, clientId, from, lang, sessionId)
  } catch (e) {
    logger.warn('WEBHOOK', 'WhatsApp AI chat language save failed', {
      err: e instanceof Error ? e.message : String(e),
    })
  }
}

function formatBuildingChoices(projects: ProjectRow[], lang: ResidentLang): string {
  const lines = projects.slice(0, 8).map((p, i) => {
    const addr = (p.address || p.address_en || '').trim()
    return `${i + 1}. ${p.name}${addr ? ` — ${addr}` : ''}`
  })
  const head =
    lang === 'fr'
      ? 'Plusieurs immeubles correspondent :'
      : lang === 'en'
        ? 'Several buildings match:'
        : 'נמצאו כמה בניינים:'
  const tail =
    lang === 'fr'
      ? "Répondez avec le nom de l'immeuble."
      : lang === 'en'
        ? 'Reply with the building name.'
        : 'השיבו עם שם הבניין.'
  return `${head}\n${lines.join('\n')}\n${tail}`
}

export async function runClientWhatsAppAiChat(
  args: RunClientAiChatArgs
): Promise<ClientAiChatResult> {
  const {
    supabaseAdmin,
    clientId,
    from,
    textBody,
    waCreds,
    decideTurn = decideClientAiChatTurn,
    searchBuildings = searchProjectsByBuilding,
    findResident = findApprovedResidentByPhoneClient,
  } = args
  const sendTextRaw =
    args.sendText ??
    ((text: string) =>
      defaultSendText({ supabaseAdmin, clientId, from, text, waCreds }))
  const sendText = async (text: string, language: ResidentLang = 'he', fallbackText?: string) => {
    const sanitized = sanitizeResidentFacingAiText(text, {
      language,
      fallbackText: fallbackText || fallbackAskIssue(language),
    })
    if (sanitized.replaced) {
      logger.warn('WEBHOOK', 'blocked unverified WhatsApp AI open/attach claim', {
        phoneTail: from.slice(-4),
      })
    }
    await sendTextRaw(sanitized.text)
  }

  const text = textBody.trim()
  if (!text) return { kind: 'passthrough' }

  const resident: ResidentRow | null = await findResident(supabaseAdmin, clientId, from)
  let project = resident?.project_id
    ? await loadProject(supabaseAdmin, clientId, resident.project_id)
    : null

  // Unknown-resident AI intake may already have bound a building into an active
  // session before asking for the issue. Prefer that project so the next turn
  // does not re-ask "which building?" when WHATSAPP_AI_CHAT is also on.
  if (!project) {
    try {
      const session = await getActiveSession(from, supabaseAdmin, clientId)
      if (session?.project_id) {
        project = await loadProject(supabaseAdmin, clientId, session.project_id)
      }
    } catch {
      // ignore — fall through without session project
    }
  }

  const history =
    args.historyOverride ?? (await loadHistory(supabaseAdmin, clientId, from))
  let decision = await decideTurn({
    latestUserText: text,
    history,
    residentName: resident?.full_name?.trim() || null,
    projectName: project?.name ?? null,
    projectKnown: Boolean(project),
  })
  if (!decision) {
    // Model/gateway down — still hand off / status / open via server policy when safe.
    decision = serverFallbackAiChatDecision(text, Boolean(project))
    if (!decision) return { kind: 'passthrough' }
    logger.warn('WEBHOOK', 'WhatsApp AI chat model unavailable; server policy fallback', {
      action: decision.action,
    })
  }

  // Never re-search buildings when the resident/session already has a project.
  if (!project && decision.search_query) {
    const matches = await searchBuildings(decision.search_query, supabaseAdmin, clientId)
    if (matches.length === 1) {
      project = { id: matches[0].id, name: matches[0].name }
    } else if (matches.length > 1) {
      try {
        await sendText(formatBuildingChoices(matches, decision.language), decision.language)
        await rememberLanguage(supabaseAdmin, clientId, from, decision.language, null)
      } catch (e) {
        logger.warn('WEBHOOK', 'WhatsApp AI chat building-list send failed', {
          err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
        })
      }
      // Handled even if Meta failed — avoid template double-send.
      return { kind: 'handled' }
    }
  }

  const portalUrl = project ? getResidentPortalJoinUrl(project.id) : null
  const turn = resolveAiChatTurn({
    decision,
    latestUserText: text,
    project,
    portalUrl,
    history,
  })

  if (turn.kind === 'reply') {
    const textOut =
      !project && decision.action !== 'reply' && !decision.reply.trim()
        ? needBuildingReply(turn.language)
        : turn.text
    try {
      await sendText(textOut, turn.language, !project ? needBuildingReply(turn.language) : fallbackAskIssue(turn.language))
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, null)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat reply send failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    return { kind: 'handled' }
  }

  if (turn.kind === 'ticket_status') {
    try {
      const lines = await loadOpenTicketsStatusLines(supabaseAdmin, clientId, from)
      await sendText(formatOpenTicketsStatusReply(lines, turn.language), turn.language)
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, null)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat ticket_status send failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    return { kind: 'handled' }
  }

  if (turn.kind === 'human_handoff') {
    try {
      const { data: clientRow } = await supabaseAdmin
        .from('clients')
        .select('manager_phone, sms_sender_name')
        .eq('id', clientId)
        .maybeSingle()
      // Handoff owns Meta send + awaited inbox persist (before manager push/SMS).
      await handoffResidentToManager(supabaseAdmin, {
        clientId,
        phone: from,
        lang: turn.language,
        clientManagerPhone:
          (clientRow as { manager_phone?: string | null } | null)?.manager_phone ?? null,
        smsSenderName:
          (clientRow as { sms_sender_name?: string | null } | null)?.sms_sender_name ?? null,
        residentLabel: resident?.full_name || from,
        waRecipient: from,
        waCreds: args.waCreds,
        outboundSource: 'ai_chat',
      })
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, null)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat human_handoff failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    return { kind: 'handled' }
  }

  const session = await createSession(
    supabaseAdmin,
    clientId,
    from,
    turn.projectId,
    turn.language
  )
  if (!session?.project_id) {
    try {
      await sendText(
        turn.language === 'fr'
          ? 'Erreur technique. Réessayez dans un instant.'
          : turn.language === 'en'
            ? 'Technical error. Please try again in a moment.'
            : 'תקלה טכנית. נסו שוב עוד רגע.',
        turn.language
      )
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat session-error reply failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    return { kind: 'handled' }
  }

  // Unknown phone for this building: name → confirm before opening (mirror intake).
  // Prevents AI chat search/bind from opening tickets without registration.
  const approvedForProject =
    resident &&
    (!resident.project_id || resident.project_id === turn.projectId)
      ? resident
      : null
  if (!approvedForProject) {
    try {
      await beginUnknownResidentNameRegistration({
        supabaseAdmin,
        sessionId: session.id,
        pendingDescription: turn.description,
      })
      await sendText(askResidentNamePrompt(turn.language), turn.language, askResidentNamePrompt(turn.language))
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, session.id)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat name-registration handoff failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    return { kind: 'handled' }
  }

  await rememberLanguage(supabaseAdmin, clientId, from, turn.language, session.id)
  return {
    kind: 'open_ticket',
    description: turn.description,
    language: turn.language,
  }
}
