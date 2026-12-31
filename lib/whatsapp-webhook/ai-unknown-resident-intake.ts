import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * AI intake for unknown (unregistered) WhatsApp residents.
 * Replaces language→building FSM when WHATSAPP_AI_ENABLED=true + AI Gateway auth.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  decideUnknownResidentAiTurn,
  fallbackUnknownResidentPrompt,
  isWhatsAppAiIntakeEnabled,
  resolveBuildingSearchQuery,
  type AiIntakeBuildingCandidate,
  type AiIntakeDecision,
  type AiIntakeHistoryItem,
} from '@/lib/whatsapp/whatsapp-ai'
import {
  normalizeResidentLang,
  type ResidentLang,
} from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  acceptTicketDescriptionInSession,
  inferResidentLanguageFromText,
  isBuildingListPickText,
} from '@/lib/whatsapp/whatsapp-intent'
import { mergeResidentTicketDescription } from '@/lib/whatsapp-ai-chat/decision'
import { filterAiChatHistoryMessages } from '@/lib/whatsapp-ai-chat/run'
import { getLogger } from '@/lib/shared/logging'
import type { ProjectRow } from '@/lib/whatsapp/whatsapp-interactive'
import {
  extractMetaWaMessageId,
  loadWhatsAppThreadForPhone,
  persistWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-message-store'
import { saveResidentLanguage } from '@/lib/whatsapp/whatsapp-resident-language'
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-send'
import { isStashRow } from '@/lib/whatsapp-webhook/building-search-stash'
import { readLastReporterProject } from '@/lib/whatsapp-webhook/flow-ticket'
import {
  clearPendingSelection,
  createPendingSelection,
  getPendingSelection,
  searchProjectsByBuilding,
} from '@/lib/whatsapp-webhook/project-selection'
import {
  getActiveSession,
  type SessionRow,
} from '@/lib/whatsapp-webhook/session-expire'
import {
  askResidentNamePrompt,
  beginUnknownResidentNameRegistration,
} from '@/lib/whatsapp-webhook/unknown-resident-register'
import {
  findApprovedResidentByPhoneClient,
  type ResidentRow,
} from '@/lib/residents/residents-whatsapp'
import {
  fallbackAskIssue,
  sanitizeResidentFacingAiText,
} from '@/lib/whatsapp-ai-chat/outbound-truth'
import { needBuildingReply } from '@/lib/whatsapp-ai-chat/decision'

const logger = getLogger()

export type UnknownResidentAiIntakeResult =
  | { kind: 'handled' }
  | {
      kind: 'open_ticket'
      session: SessionRow
      language: ResidentLang
      description: string
    }

export type UnknownResidentAiIntakeArgs = {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  textBody: string
  waCreds?: { phoneNumberId?: string; accessToken?: string }
  decideTurn?: typeof decideUnknownResidentAiTurn
  /** Test seam — defaults to searchProjectsByBuilding */
  searchBuildings?: typeof searchProjectsByBuilding
  /** Test seam — defaults to WhatsApp thread history */
  historyOverride?: AiIntakeHistoryItem[]
  /** Test seam — defaults to findApprovedResidentByPhoneClient */
  findApprovedResident?: (
    supabase: SupabaseClient,
    clientId: string,
    dbPhone: string,
    projectId?: string
  ) => Promise<ResidentRow | null>
}

function toCandidate(p: ProjectRow): AiIntakeBuildingCandidate {
  return {
    id: p.id,
    name: p.name,
    address: p.address ?? p.address_en ?? null,
  }
}

function formatBuildingList(projects: ProjectRow[], lang: ResidentLang): string {
  const lines = projects.map((p, i) => {
    const addr = (p.address || p.address_en || '').trim()
    return `${i + 1}. ${p.name}${addr ? ` — ${addr}` : ''}`
  })
  if (lang === 'fr') return `${lines.join('\n')}\nRépondez 1, 2, …`
  if (lang === 'en') return `${lines.join('\n')}\nReply 1, 2, …`
  return `${lines.join('\n')}\n${hostCopy(lang, 'השיבו 1, 2, …')}`
}

async function sendAiText(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  text: string
  lang?: ResidentLang
  fallbackText?: string
  waCreds?: { phoneNumberId?: string; accessToken?: string }
}): Promise<void> {
  const { supabaseAdmin, clientId, from, text, waCreds } = args
  const lang = args.lang || 'he'
  const sanitized = sanitizeResidentFacingAiText(text, {
    language: lang,
    fallbackText: args.fallbackText || needBuildingReply(lang),
  })
  const body = sanitized.text.trim()
  if (!body) return
  if (sanitized.replaced) {
    logger.warn('WEBHOOK', 'blocked unverified AI intake open/attach claim', {
      phoneTail: from.slice(-4),
    })
  }
  const result = await sendWhatsAppTextMessage(from, body, waCreds, { clientId })
  if (!result) {
    logger.warn('WEBHOOK', 'AI intake Meta send failed', {
      phoneTail: from.slice(-4),
    })
  }
  // Await so Vercel does not freeze before the inbox mirror row lands (same class as #359).
  try {
    await persistWhatsAppMessage(supabaseAdmin, {
      clientId,
      phone: from,
      direction: 'out',
      body,
      messageType: 'text',
      waMessageId: extractMetaWaMessageId(result),
      outboundSource: 'ai_chat',
    })
  } catch (e) {
    logger.warn('WEBHOOK', 'AI intake inbox persist failed', {
      err: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200),
      phoneTail: from.slice(-4),
      metaOk: Boolean(result),
    })
  }
}

async function loadHistory(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  from: string
): Promise<AiIntakeHistoryItem[]> {
  try {
    const thread = await loadWhatsAppThreadForPhone(supabaseAdmin, clientId, from, 16)
    // Drop months-old WA rows so closed tickets are not reopened as "history" (#357 parity).
    return filterAiChatHistoryMessages(thread.messages || [])
  } catch {
    return []
  }
}

async function createSessionForProject(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  projectId: string
  lang: ResidentLang
}): Promise<SessionRow | null> {
  const { supabaseAdmin, clientId, from, projectId, lang } = args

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
    logger.warn('WEBHOOK', 'AI intake session create failed', { err: error.message })
    return null
  }

  await clearPendingSelection(from, supabaseAdmin, clientId)
  return getActiveSession(from, supabaseAdmin, clientId)
}


/** When the resident replies "1"/"2" and a pending list exists, bind that building even if the model forgot select_project_index. */
function resolveNumericCandidatePick(text: string, candidates: ProjectRow[]): ProjectRow | null {
  const trimmed = text.trim()
  if (!/^\d{1,2}$/.test(trimmed)) return null
  const idx = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(idx) || idx < 1 || idx > candidates.length) return null
  return candidates[idx - 1] ?? null
}


function defaultAskIssuePrompt(lang: ResidentLang, _buildingName: string): string {
  if (lang === 'fr') return 'Quelle est la panne ?'
  if (lang === 'en') return 'What is the issue?'
  return hostCopy(lang, 'מה התקלה?')
}

/**
 * After a building is bound, open only from resident-authored text (history + latest).
 * Model ticket_description is polish only — never the sole source (parity with known AI chat #357).
 */
function resolveHostTicketDescription(
  textBody: string,
  selected: ProjectRow,
  decision: AiIntakeDecision,
  history: AiIntakeHistoryItem[]
): string | null {
  const historyForMerge = history.filter((h) => {
    if (h.role !== 'user') return false
    const t = h.text.trim()
    if (!t || isBuildingListPickText(t)) return false
    const compact = t.replace(/\s+/g, '')
    const name = (selected.name || '').replace(/\s+/g, '')
    const addr = (selected.address || selected.address_en || '').replace(/\s+/g, '')
    if (compact && (compact === name || (addr && compact === addr))) return false
    return true
  })

  const latest = textBody.trim()
  const latestForMerge =
    latest && !isBuildingListPickText(latest) ? latest : ''

  const merged = mergeResidentTicketDescription(
    latestForMerge,
    historyForMerge,
    decision.open_ticket ? decision.ticket_description : null
  )
  if (merged.length >= 3) return merged

  // Host fallback when model forgot open_ticket but latest text is a real issue.
  if (!latestForMerge || !acceptTicketDescriptionInSession(latestForMerge)) return null
  const compact = latestForMerge.replace(/\s+/g, '')
  const name = (selected.name || '').replace(/\s+/g, '')
  const addr = (selected.address || selected.address_en || '').replace(/\s+/g, '')
  if (compact && (compact === name || (addr && compact === addr))) return null
  return latestForMerge
}

function resolveSelectedProject(
  decision: AiIntakeDecision,
  candidates: ProjectRow[]
): ProjectRow | null {
  if (decision.select_project_id) {
    const byId = candidates.find((p) => p.id === decision.select_project_id)
    if (byId) return byId
  }
  if (
    decision.select_project_index != null &&
    decision.select_project_index >= 1 &&
    decision.select_project_index <= candidates.length
  ) {
    return candidates[decision.select_project_index - 1] ?? null
  }
  return null
}

/** One AI intake turn for an unknown resident with no active session. */
export async function runUnknownResidentAiIntake(
  args: UnknownResidentAiIntakeArgs
): Promise<UnknownResidentAiIntakeResult> {
  if (!isWhatsAppAiIntakeEnabled()) {
    return { kind: 'handled' }
  }

  const {
    supabaseAdmin,
    clientId,
    from,
    textBody,
    waCreds,
    decideTurn = decideUnknownResidentAiTurn,
    searchBuildings = searchProjectsByBuilding,
    historyOverride,
    findApprovedResident = findApprovedResidentByPhoneClient,
  } = args

  const pending = await getPendingSelection(from, supabaseAdmin, clientId)
  let candidates = ((pending?.candidate_projects || []) as ProjectRow[]).filter(
    (p) => !isStashRow(p)
  )

  const lastReporter = await readLastReporterProject(supabaseAdmin, clientId, from)
  const history =
    historyOverride ?? (await loadHistory(supabaseAdmin, clientId, from))

  let decision =
    (await decideTurn({
      latestUserText: textBody,
      history,
      candidateBuildings: candidates.map(toCandidate),
      activeProject: null,
      lastReporterProject: lastReporter
        ? { id: lastReporter.projectId, name: lastReporter.projectName }
        : null,
    })) || null

  if (!decision) {
    logger.warn('WEBHOOK', 'AI intake model unavailable; soft host fallback', {
      phoneTail: from.slice(-4),
    })
    const inferred = inferResidentLanguageFromText(textBody) || 'he'
    decision = fallbackUnknownResidentPrompt(inferred)
  }

  const lang = normalizeResidentLang(decision.language)
  await saveResidentLanguage(supabaseAdmin, clientId, from, lang, null)

  let selected = resolveSelectedProject(decision, candidates)
  if (!selected && candidates.length > 0) {
    selected = resolveNumericCandidatePick(textBody, candidates)
  }

  const searchQuery = resolveBuildingSearchQuery(decision, textBody)

  if (!selected && searchQuery) {
    const results = await searchBuildings(
      searchQuery,
      supabaseAdmin,
      clientId
    )
    candidates = results.slice(0, 10)

    if (candidates.length === 1) {
      selected = candidates[0]
      await clearPendingSelection(from, supabaseAdmin, clientId)
    } else if (candidates.length > 1) {
      await createPendingSelection(from, candidates, supabaseAdmin, clientId, lang)
      const listText = formatBuildingList(candidates, lang)
      const reply = decision.reply.trim()
        ? `${decision.reply.trim()}\n\n${listText}`
        : listText
      await sendAiText({
        supabaseAdmin,
        clientId,
        from,
        text: reply,
        lang,
        fallbackText: listText,
        waCreds,
      })
      return { kind: 'handled' }
    } else {
      const notFound =
        lang === 'fr'
          ? 'Immeuble introuvable. Rue + numéro, ou QR.'
          : lang === 'en'
            ? 'Building not found. Street + number, or QR.'
            : hostCopy(lang, 'לא מצאתי. רחוב + מספר, או QR.')
      await sendAiText({
        supabaseAdmin,
        clientId,
        from,
        text: decision.reply.trim() || notFound,
        lang,
        fallbackText: notFound,
        waCreds,
      })
      return { kind: 'handled' }
    }
  }

  if (!selected) {
    selected = resolveSelectedProject(decision, candidates)
  }
  if (!selected && candidates.length > 0) {
    selected = resolveNumericCandidatePick(textBody, candidates)
  }

  if (selected) {
    const session = await createSessionForProject({
      supabaseAdmin,
      clientId,
      from,
      projectId: selected.id,
      lang,
    })
    if (!session) {
      await sendAiText({
        supabaseAdmin,
        clientId,
        from,
        lang,
        text:
          lang === 'en'
            ? 'Technical error. Please try again or scan the building QR.'
            : lang === 'fr'
              ? 'Erreur technique. Réessayez ou scannez le QR.'
              : hostCopy(lang, 'תקלה טכנית. נסו שוב או סרקו את קוד ה-QR בבניין.'),
        waCreds,
      })
      return { kind: 'handled' }
    }

    const description = resolveHostTicketDescription(
      textBody,
      selected,
      decision,
      history
    )

    // Unknown phone: collect + confirm name before opening a ticket / asking for the issue.
    const approved = await findApprovedResident(supabaseAdmin, clientId, from, selected.id)
    if (!approved) {
      await beginUnknownResidentNameRegistration({
        supabaseAdmin,
        sessionId: session.id,
        pendingDescription: description,
      })
      await sendAiText({
        supabaseAdmin,
        clientId,
        from,
        lang,
        text: askResidentNamePrompt(lang),
        fallbackText: askResidentNamePrompt(lang),
        waCreds,
      })
      return { kind: 'handled' }
    }

    if (description && description.length >= 3) {
      return {
        kind: 'open_ticket',
        session,
        language: lang,
        description,
      }
    }

    await sendAiText({
      supabaseAdmin,
      clientId,
      from,
      lang,
      text: defaultAskIssuePrompt(lang, selected.name),
      fallbackText: defaultAskIssuePrompt(lang, selected.name),
      waCreds,
    })
    return { kind: 'handled' }
  }

  const unresolvedFallback =
    decision.ticket_description || textBody.trim().length >= 8
      ? fallbackAskIssue(lang)
      : needBuildingReply(lang)
  await sendAiText({
    supabaseAdmin,
    clientId,
    from,
    lang,
    text: decision.reply,
    fallbackText: unresolvedFallback,
    waCreds,
  })
  return { kind: 'handled' }
}
