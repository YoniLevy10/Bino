import { regionalNotice } from '@/lib/whatsapp/whatsapp-regional-notice'
import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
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
  listApprovedResidentsByPhoneClient,
  type ResidentRow,
} from '@/lib/residents/residents-whatsapp'
import { logAiChatTurn, newAiChatRunId } from '@/lib/whatsapp-ai-chat/run-log'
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
  detectResidentLangFromText,
  looksLikePaymentRequest,
  needBuildingReply,
  needIssueReply,
  residentTicketDescriptionParts,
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
import { handoffResidentToManager, isHumanHandoffRequest } from '@/lib/whatsapp/whatsapp-resident-handoff'
import {
  askResidentNamePrompt,
  beginUnknownResidentNameRegistration,
} from '@/lib/whatsapp-webhook/unknown-resident-register'
import {
  isMultiBuildingPrompt,
  matchResidentBuilding,
  multiBuildingPrompt,
  multiBuildingPromptLanguage,
} from '@/lib/whatsapp-ai-chat/multi-building'
import {
  classifyEmergency,
  emergencyResidentCopy,
  isEmergencyResidentCopy,
  scopeNoticeLanguage,
} from '@/lib/whatsapp/whatsapp-emergency'
import {
  isOutOfScopeRequest,
  isPrivateMaintenanceReply,
  privateMaintenanceReply,
} from '@/lib/whatsapp/whatsapp-maintenance-scope'
import { isStatusQuestion } from '@/lib/whatsapp/whatsapp-intent'
import { closesThread, unscreenedReply, wasClearedEarlier } from '@/lib/whatsapp-webhook/inbound-safety-gate'
import {
  fallbackAskIssue,
  sanitizeResidentFacingAiText,
} from '@/lib/whatsapp-ai-chat/outbound-truth'

import { fixedSmallTalkDecision } from '@/lib/whatsapp-ai-chat/fixed-replies'
import { turnScopeOf } from '@/lib/whatsapp-webhook/turn-scope'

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
  /** Context and decision already produced by the inbound safety gate. */
  prepared?: PreparedAiChatTurn
  screened?: { decision: AiChatDecision | null; cover?: (text: string) => Promise<void> }
  /** Fast path only: fixed small-talk replies and a wrapped model call. */
  fast?: {
    allowFixedReply: boolean
    decide: (input: AiChatPromptInput) => Promise<AiChatDecision | null>
    /** Read-only warm-up while the session for an upcoming ticket is written. */
    onOpening?: (projectId: string, description: string, residentId: string) => void
  }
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
    if (
      h.role === 'assistant' &&
      (PRIOR_TICKET_OPENED_HINT.test(h.text) || closesThread(h.text))
    ) {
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

/**
 * The history loadHistory would return after `body` is stored. Null when the
 * thread cannot be read or already holds this message.
 */
export async function loadHistoryWithPendingInbound(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string,
  body: string,
  waMessageId: string
): Promise<AiChatHistoryItem[] | null> {
  try {
    const thread = await loadWhatsAppThreadForPhone(supabaseAdmin, clientId, from, 12)
    const prior = (thread.messages || []) as Array<AiChatHistorySourceMessage & { wa_message_id?: string | null }>
    if (prior.some((m) => m.wa_message_id === waMessageId)) return null
    const now = Date.now()
    return filterAiChatHistoryMessages(
      [...prior, { direction: 'in', body, created_at: new Date(now).toISOString() }].slice(-12),
      now
    )
  } catch {
    return null
  }
}

async function loadProject(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  projectId: string
): Promise<{ id: string; name: string; address?: string | null } | null> {
  const { data, error } = await supabaseAdmin
    .from('projects')
    .select('id, name, address')
    .eq('id', projectId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { id?: string; name?: string | null; address?: string | null }
  if (!row.id) return null
  return { id: row.id, name: (row.name || '').trim() || row.id, address: row.address ?? null }
}

async function loadResidentBuildings(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  residents: ResidentRow[]
): Promise<ProjectRow[]> {
  const ids = [...new Set(residents.map((r) => r.project_id).filter(Boolean))] as string[]
  if (ids.length === 0) return []
  try {
    const { data, error } = await supabaseAdmin
      .from('projects')
      .select('id, name, project_code, address, address_en')
      .eq('client_id', clientId)
      .in('id', ids)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
    if (error || !data) return []
    return data as ProjectRow[]
  } catch {
    return []
  }
}

async function createSession(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string,
  projectId: string,
  lang: ResidentLang
): Promise<SessionRow | null> {
  const fast = Boolean(turnScopeOf(supabaseAdmin))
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

  const row = {
    phone_number: from,
    client_id: clientId,
    project_id: projectId,
    is_active: true,
    active_ticket_id: null,
    preferred_language: lang,
    last_activity_at: new Date().toISOString(),
  }
  if (fast) {
    const { data, error: fastError } = await supabaseAdmin
      .from('sessions')
      .insert(row)
      .select('id, phone_number, project_id, active_ticket_id, is_active, preferred_language, pending_apartment_detail, pending_ticket_description, state')
      .single()
    if (fastError) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat session create failed', { err: fastError.message })
      return null
    }
    return (data as SessionRow | null) || null
  }
  const { error } = await supabaseAdmin.from('sessions').insert(row)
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
        : hostCopy(lang, 'נמצאו כמה בניינים:')
  const tail =
    lang === 'fr'
      ? "Répondez avec le nom de l'immeuble."
      : lang === 'en'
        ? 'Reply with the building name.'
        : hostCopy(lang, 'השיבו עם שם הבניין.')
  return `${head}\n${lines.join('\n')}\n${tail}`
}

export type PreparedAiChatTurn = {
  resident: ResidentRow | null
  approved: ResidentRow[]
  project: { id: string; name: string; address?: string | null } | null
  history: AiChatHistoryItem[]
  prompt: AiChatPromptInput
}

/** Read-only context for one turn. The safety gate and the chat runner share it. */
export async function prepareAiChatTurn(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  text: string
  findResident?: typeof findApprovedResidentByPhoneClient
  historyOverride?: AiChatHistoryItem[]
  /** History as it will look once this turn's inbound row is stored. */
  historyBeforeInbound?: AiChatHistoryItem[]
}): Promise<PreparedAiChatTurn> {
  const { supabaseAdmin, clientId, from, text, historyOverride, findResident = findApprovedResidentByPhoneClient } = args
  const earlyHistory =
    historyOverride || args.historyBeforeInbound || !turnScopeOf(supabaseAdmin)
      ? null
      : loadHistory(supabaseAdmin, clientId, from)
  let resident: ResidentRow | null = await findResident(supabaseAdmin, clientId, from)
  let approved: ResidentRow[] = []
  if (!resident) {
    try {
      approved = await listApprovedResidentsByPhoneClient(supabaseAdmin, clientId, from)
    } catch {
      // Test doubles may not implement residents.limit — continue as unknown.
    }
    // One building despite several rows (duplicate or stub rows) is not ambiguous.
    if (approved.length > 0 && new Set(approved.map((r) => r.project_id)).size === 1) {
      resident = approved[0]
    }
  }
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

  let history =
    historyOverride ?? args.historyBeforeInbound ?? (await (earlyHistory ?? loadHistory(supabaseAdmin, clientId, from)))
  // The webhook mirrors the inbound message before this runs.
  const tail = history[history.length - 1]
  if (tail?.role === 'user' && tail.text.trim() === text) history = history.slice(0, -1)

  // Mirror the runner: a stale session on another building does not count.
  const bound = project
  const known = !resident && approved.length > 1 && bound ? approved.some((r) => r.project_id === bound.id) : Boolean(bound)
  return {
    resident,
    approved,
    project,
    history,
    prompt: {
      latestUserText: text,
      history,
      residentName: resident?.full_name?.trim() || null,
      projectName: known ? bound?.name ?? null : null,
      projectKnown: known,
      projectAddress: known ? bound?.address ?? null : null,
    },
  }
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
    await sendTextRaw(await regionalNotice(supabaseAdmin, clientId, sanitized.text))
  }

  const text = textBody.trim()
  if (!text) return { kind: 'passthrough' }

  const startedAt = Date.now()
  const runId = newAiChatRunId()
  const phoneTail = from.slice(-4)
  const finish = (outcome: string, extra?: { action?: string | null; fallback?: boolean; escalation?: boolean; err?: string }) => {
    logAiChatTurn({
      runId,
      clientId,
      phoneTail,
      action: extra?.action ?? null,
      outcome,
      fallback: extra?.fallback,
      latencyMs: Date.now() - startedAt,
      escalation: extra?.escalation,
      err: extra?.err,
    })
  }

  // Immediate danger: fixed notice before any lookup, model call, or routing.
  const emergency = classifyEmergency(text)
  if (emergency) {
    const lang = scopeNoticeLanguage(text, detectResidentLangFromText(text))
    await sendTextRaw(emergencyResidentCopy(emergency.kind, lang))
    finish('handled', { action: 'emergency_notice' })
    return { kind: 'handled' }
  }

  const prepared =
    args.prepared ??
    (await prepareAiChatTurn({ supabaseAdmin, clientId, from, text, findResident, historyOverride: args.historyOverride }))
  let { resident, project, history } = prepared
  const { approved } = prepared
  let turnText = text
  let carriedLang: ResidentLang = 'he'

  if (!resident && approved.length > 1) {
    if (project) {
      const boundId = project.id
      resident = approved.find((r) => r.project_id === boundId) ?? null
      // A stale session on someone else's building must not bind this resident.
      if (!resident) project = null
    }
    const selfContained =
      isStatusQuestion(text) || isHumanHandoffRequest(text) || looksLikePaymentRequest(text)
    if (!project && !selfContained) {
      const choices = await loadResidentBuildings(supabaseAdmin, clientId, approved)
      const last = history[history.length - 1]
      const prompted = last?.role === 'assistant' && isMultiBuildingPrompt(last.text)
      const lang =
        (prompted
          ? multiBuildingPromptLanguage(last.text)
          : args.screened?.decision?.language || detectResidentLangFromText(text)) || 'he'
      const reply = async (body: string, action: string): Promise<ClientAiChatResult> => {
        try {
          await sendTextRaw(body)
        } catch (e) {
          logger.warn('WEBHOOK', 'WhatsApp AI chat multi-building reply failed', {
            err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
          })
        }
        finish('handled', { action })
        return { kind: 'handled' }
      }
      if (isOutOfScopeRequest(text, args.screened?.decision?.action === 'out_of_scope')) {
        return reply(privateMaintenanceReply(scopeNoticeLanguage(text, lang)), 'out_of_scope')
      }
      const match = matchResidentBuilding(text, choices, prompted)
      if (!match) {
        return reply(
          choices.length > 0 ? multiBuildingPrompt(choices, lang) : needBuildingReply(lang),
          'ask_building'
        )
      }
      carriedLang = lang
      project = { id: match.project.id, name: match.project.name }
      resident = approved.find((r) => r.project_id === match.project.id) ?? null
      if (match.choiceOnly) {
        const pending = residentTicketDescriptionParts('', history)
        if (pending.length === 0) {
          await createSession(supabaseAdmin, clientId, from, project.id, lang)
          return reply(needIssueReply(lang, project.name), 'building_chosen')
        }
        turnText = pending[pending.length - 1]
        history = history.slice(0, history.findLastIndex((h) => h.role === 'user' && h.text.trim() === turnText))
      }
      // Keep the choice for the following clarify turns.
      await createSession(supabaseAdmin, clientId, from, project.id, lang)
    }
  }

  const promptInput: AiChatPromptInput = {
    latestUserText: turnText,
    history,
    residentName: resident?.full_name?.trim() || null,
    projectName: project?.name ?? null,
    projectKnown: Boolean(project),
    projectAddress: project?.address ?? null,
  }
  let decision: AiChatDecision | null
  if (args.screened) {
    // Reuse the gate's decision. Only a carried-over issue needs its own call.
    const carried = turnText !== text
    if (carried && (await wasClearedEarlier(supabaseAdmin, clientId, from, turnText))) {
      // Cleared when it arrived; host policy continues without another model call.
      decision = { reply: '', language: carriedLang, action: 'open_ticket', ticket_description: null, search_query: null }
    } else if (!carried && args.screened.decision) {
      decision = args.screened.decision
    } else {
      const fixed =
        !carried && args.fast?.allowFixedReply
          ? fixedSmallTalkDecision({ text, history, project, portalUrl: project ? getResidentPortalJoinUrl(project.id) : null })
          : null
      decision = fixed ?? (await (args.fast?.decide ?? decideTurn)(promptInput))
    }
    if (!decision && carried) {
      await sendTextRaw(unscreenedReply('model_unavailable', detectResidentLangFromText(turnText) || 'he'))
      finish('handled', { action: 'unscreened', fallback: true })
      return { kind: 'handled' }
    }
  } else {
    decision = await decideTurn(promptInput)
  }
  if (!decision) {
    // Model/gateway down — still hand off / status / open via server policy when safe.
    decision = serverFallbackAiChatDecision(turnText, Boolean(project))
    // Behind the gate, only a model decision may open a ticket.
    if (args.screened && decision?.action === 'open_ticket') {
      await sendTextRaw(unscreenedReply('model_unavailable', detectResidentLangFromText(turnText) || 'he'))
      finish('handled', { action: 'unscreened', fallback: true })
      return { kind: 'handled' }
    }
    if (!decision) {
      finish('passthrough', { fallback: true })
      return { kind: 'passthrough' }
    }
    logger.warn('WEBHOOK', 'WhatsApp AI chat model unavailable; server policy fallback', {
      action: decision.action,
    })
  }

  // Never re-search buildings when the resident/session already has a project.
  if (!project && decision.search_query && approved.length === 0 && decision.action !== 'emergency_notice') {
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
      finish('handled', { action: 'building_choices' })
      return { kind: 'handled' }
    }
  }

  const portalUrl = project ? getResidentPortalJoinUrl(project.id) : null
  const turn = resolveAiChatTurn({
    decision,
    latestUserText: turnText,
    project,
    portalUrl,
    history,
  })

  if (turn.kind === 'reply') {
    // Host policy already turns missing-building intake into the address prompt.
    const fixedNotice = isEmergencyResidentCopy(turn.text) || isPrivateMaintenanceReply(turn.text)
    try {
      if (fixedNotice) await sendTextRaw(turn.text)
      else await sendText(turn.text, turn.language, !project ? needBuildingReply(turn.language) : fallbackAskIssue(turn.language))
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, null)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat reply send failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    finish('handled', { action: 'reply' })
    return { kind: 'handled' }
  }

  if (turn.kind === 'ticket_status') {
    try {
      const lines = await loadOpenTicketsStatusLines(supabaseAdmin, clientId, from, 5, turn.language)
      await sendText(formatOpenTicketsStatusReply(lines, turn.language), turn.language)
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, null)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat ticket_status send failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    finish('handled', { action: 'ticket_status' })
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
    finish('handled', { action: 'human_handoff', escalation: true })
    return { kind: 'handled' }
  }

  if (args.fast?.onOpening && resident?.id && resident.project_id === turn.projectId) {
    args.fast.onOpening(turn.projectId, turn.description, resident.id)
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
            : hostCopy(turn.language, 'תקלה טכנית. נסו שוב עוד רגע.'),
        turn.language
      )
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat session-error reply failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    finish('handled', { action: 'session_error' })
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
      await args.screened?.cover?.(turn.description)
      await sendText(askResidentNamePrompt(turn.language), turn.language, askResidentNamePrompt(turn.language))
      await rememberLanguage(supabaseAdmin, clientId, from, turn.language, session.id)
    } catch (e) {
      logger.warn('WEBHOOK', 'WhatsApp AI chat name-registration handoff failed', {
        err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      })
    }
    finish('handled', { action: 'name_register' })
    return { kind: 'handled' }
  }

  // createSession just stored this language on the new row.
  if (!(turnScopeOf(supabaseAdmin) && session.preferred_language === turn.language)) {
    await rememberLanguage(supabaseAdmin, clientId, from, turn.language, session.id)
  }
  finish('open_ticket', { action: 'open_ticket' })
  return {
    kind: 'open_ticket',
    description: turn.description,
    language: turn.language,
  }
}
