import { regionalNotice } from '@/lib/whatsapp/whatsapp-regional-notice'
import { outboundCopy } from '@/lib/i18n/outbound'
﻿import { SupabaseClient } from '@supabase/supabase-js'
import { resolveClientIdByWhatsAppPhoneNumberId } from '@/lib/tenant/tenant-resolution'
import {
  parseIncomingWhatsAppMessage,
  extractWhatsAppPhoneNumberId,
  type ParsedWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-parser'
import { webhookDedupeMessageId } from '@/lib/whatsapp/whatsapp-webhook-dedupe'
import {
  isStatusQuestion,
  looksLikeTicketDescription,
  acceptTicketDescriptionInSession,
  resolveTicketPriorityFromResidentMessage,
  isClarificationQuestion,
  isGreetingSmallTalk,
  inferResidentLanguageFromText,
} from '@/lib/whatsapp/whatsapp-intent'
import {
  classifyEmergency,
  emergencyResidentCopy,
  scopeNoticeLanguage,
} from '@/lib/whatsapp/whatsapp-emergency'
import {
  isPrivateMaintenanceOutOfScope,
  privateMaintenanceReply,
} from '@/lib/whatsapp/whatsapp-maintenance-scope'
import {
  CONFIRMATION_RETRY_WINDOW_MS,
  findTicketByWaInboundMessageId,
  isRetryableConfirmationFailure,
  isUniqueWaInboundConflict,
  WhatsAppTicketConfirmationError,
} from '@/lib/whatsapp-webhook/wa-ticket-idempotency'
import { resolveMessageForLanguage, normalizeResidentLang, type ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  getResidentLanguage,
  prefetchResidentLanguage,
  saveResidentLanguage,
  hasExplicitResidentLanguage,
  preferredLanguageForNewSession,
} from '@/lib/whatsapp/whatsapp-resident-language'
import { messageContainsBuildingHint } from '@/lib/whatsapp/whatsapp-address-extract'
import { RESIDENT_UI_COPY, residentGreetingPrefix } from '@/lib/whatsapp/whatsapp-resident-copy'
import { fetchWithTimeout as fetchTimeout } from '@/lib/shared/fetch-timeout'
import {
  parseStartCode,
  isNumericSelection,
  searchProjectsByBuilding,
  searchProjectsInList,
  fetchAllProjectsForClient,
  WA_PROJECT_LIST_MAX_ROWS,
  createPendingSelection,
  getPendingSelection,
  clearPendingSelection,
  expireInactiveSessions,
  getActiveSession,
  type SessionRow,
} from '@/lib/whatsapp-webhook'
import {
  findDuplicateOpenWhatsAppTicket,
  findOpenTicketForReporterInWindow,
  parseRecentDuplicateWhatsAppTicketError,
  readLastReporterProject,
} from '@/lib/whatsapp-webhook/flow-ticket'
import {
  isStashedBuildingSearchRow,
  readStashedBuildingSearchText,
  readStashedProblemDescription,
  stashBuildingSearchText,
  stashProblemDescription,
  stashPreSessionMedia,
  promoteStashedMediaToSession,
} from '@/lib/whatsapp-webhook/building-search-stash'
import type { ProjectRow } from '@/lib/whatsapp/whatsapp-interactive'
import {
  buildProjectSelectionListPayload,
  buildLanguageButtonsPayload,
  buildLastProjectConfirmButtonsPayload,
  parseProjectListReplyId,
  parseLanguageButtonReplyId,
  parseLastProjectButtonReplyId,
} from '@/lib/whatsapp/whatsapp-interactive'
import {
  persistWhatsAppMessage,
  extractMetaWaMessageId,
  loadWhatsAppThreadForPhone,
  whatsAppConversationPhoneKey,
} from '@/lib/whatsapp/whatsapp-message-store'
import {
  sendWhatsAppTextMessage,
  sendWhatsAppTypingIndicator,
  sendWhatsAppInteractivePayloadWithCredentials,
} from '@/lib/whatsapp/whatsapp-send'
import type { WhatsAppTemplateKey } from '@/lib/whatsapp/whatsapp-template-keys'
import { WHATSAPP_TEMPLATE_EDITOR_DEFAULTS, SMS_TEMPLATE_EDITOR_DEFAULTS } from '@/lib/whatsapp/whatsapp-template-keys'
import { resolveWhatsAppTemplateMessage, resolveSmsTemplateMessage } from '@/lib/whatsapp/whatsapp-templates'
import { sendResidentTextOrTemplate } from '@/lib/whatsapp/whatsapp-resident-outbound'
import { buildTicketOpenedResidentMessage } from '@/lib/whatsapp/whatsapp-ticket-opened-message'
import { getManagerPhoneFromEnv } from '@/lib/sms/sms-send'
import { autoAssignTicketFromProject } from '@/lib/assign-ticket-worker'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { notifyAlertWorkersOnNewTicket } from '@/lib/notify/notify-field-workers-new-ticket'
import {
  notifyManagerNewTicket,
  readWaNotifyManagerOnTicketOpen,
} from '@/lib/notify/notify-manager-new-ticket'
import { notifyNewTicketPush } from '@/lib/push/push-notifications'
import {
  downloadWhatsAppMedia,
  uploadWhatsAppMediaToStorage,
  createAttachmentRecord,
} from '@/lib/whatsapp/whatsapp-media'
import { getLogger } from '@/lib/shared/logging'
import { logCriticalOperationalFailure } from '@/lib/errors/error-logs-db'
import { getPublicTicketsUrl } from '@/lib/shared/public-app-url'
import { isWhatsAppTestSender, whatsappDbPhoneKey } from '@/lib/whatsapp/whatsapp-test-phone'
import { queuePendingResidentApproval, reporterListedInProjectResidents } from '@/lib/residents/pending-resident-from-ticket'
import { recoverAllWhatsAppMediaForTicket } from '@/lib/whatsapp/whatsapp-recover-stashed-media'
import { checkAndFlagRecurringIssue } from '@/lib/ops/predictive-alerts'
import {
  findApprovedResidentByPhoneClient,
  findResidentByPhoneClient,
  listApprovedResidentsByPhoneClient,
  reporterDisplayNameForNotification,
} from '@/lib/residents/residents-whatsapp'
import { isWhatsAppAiIntakeEnabled } from '@/lib/whatsapp/whatsapp-ai'
import { isWhatsAppAiChatEnabledForInbound } from '@/lib/whatsapp-ai-chat/gate'
import { isMultiBuildingPrompt } from '@/lib/whatsapp-ai-chat/multi-building'
import { loadHistoryWithPendingInbound, prepareAiChatTurn, runClientWhatsAppAiChat, type PreparedAiChatTurn } from '@/lib/whatsapp-ai-chat/run'
import { isExactOwnAddress, findForeignAddress, foreignAddressReply, mayStateAddress } from '@/lib/whatsapp-ai-chat/address-guard'
import { decideClientAiChatTurn, looksLikePaymentRequest, type AiChatDecision, type AiChatPromptInput } from '@/lib/whatsapp-ai-chat/decision'
import { createTurnScope, logTurnTiming, markTiming, newTurnTiming, type TurnScope, type TurnTiming } from '@/lib/whatsapp-webhook/turn-scope'
import {
  blockingNotice,
  coveredByScreening,
  isControlInput,
  isHandoffCommand,
  recordClearance,
  wasClearedEarlier,
  screenInboundText,
  unscreenedReply,
  type SafetyVerdict,
} from '@/lib/whatsapp-webhook/inbound-safety-gate'
import { runUnknownResidentAiIntake } from '@/lib/whatsapp-webhook/ai-unknown-resident-intake'
import {
  isNameConfirmAffirmative,
  isUnknownResidentRegisterState,
  runUnknownResidentRegisterTurn,
} from '@/lib/whatsapp-webhook/unknown-resident-register'
import {
  appendFollowUpToTicket,
  classifyPostOpenFollowUp,
  findRecentOpenTicketForFollowUp,
} from '@/lib/whatsapp-webhook/post-open-followup'
import { sanitizeTicketDescriptionForTechnician } from '@/lib/whatsapp-webhook/ticket-intake-sanitize'
import { markTicketRecurringByBuildingIssue } from '@/lib/whatsapp-webhook/mark-building-recurring'
import { isManagerTakeoverActiveUntil, refreshManagerTakeoverIfActive } from '@/lib/whatsapp/whatsapp-manager-takeover'
import {
  handoffResidentToManager,
  humanHandoffResidentReply,
  isHumanHandoffRequest,
} from '@/lib/whatsapp/whatsapp-resident-handoff'
import {
  formatOpenTicketsStatusReply,
  loadOpenTicketsStatusLines,
} from '@/lib/whatsapp/whatsapp-ticket-status-reply'
import { translateToHebrew } from '@/lib/google/google-translate'
import { managerOutreachAckInboundBody } from '@/lib/whatsapp/whatsapp-manager-outreach'

const logger = getLogger()

import {
  afterResidentSessionCreated,
  resetSessionCompletely,
} from '@/lib/whatsapp-webhook/inbound-session'
import {
  handleWhatsAppInboundMedia,
  attachPendingWhatsAppMediaToTicketIfAny,
  logWebhookOperationalError,
  type WaInboundMediaKind,
} from '@/lib/whatsapp-webhook/inbound-media'

/** אופציונלי: טננט שנפתר ב-route לפני background — למניעת כפילות DB */
export type WaWebhookTenant = { clientId: string; row: Record<string, unknown> }

export async function runWhatsAppInboundBackground(
  body: unknown,
  requestId: string,
  parsedMessage: ParsedWhatsAppMessage,
  supabaseAdmin: SupabaseClient,
  tenantPreResolved?: WaWebhookTenant,
  timing: TurnTiming = newTurnTiming()
): Promise<void> {
  markTiming(timing, 'entry')
  const scope = timing.fast ? createTurnScope(supabaseAdmin, timing) : null
  try {
    await handleInbound(body, requestId, parsedMessage, scope?.db ?? supabaseAdmin, tenantPreResolved, timing, scope)
  } finally {
    await scope?.flush()
    logTurnTiming(timing, requestId)
  }
}

async function handleInbound(
  body: unknown,
  requestId: string,
  parsedMessage: ParsedWhatsAppMessage,
  supabaseAdmin: SupabaseClient,
  tenantPreResolved: WaWebhookTenant | undefined,
  timing: TurnTiming,
  scope: TurnScope | null
): Promise<void> {
  try {
    let webhookClientId: string
    let waClient: {
      id: string
      name?: string | null
      sms_sender_name?: string | null
      whatsapp_phone_number_id?: string | null
      whatsapp_access_token?: string | null
      manager_phone?: string | null
      default_worker_phone?: string | null
      sms_on_ticket_open?: boolean | null
      sms_on_ticket_close?: boolean | null
    } | null

    if (tenantPreResolved) {
      webhookClientId = tenantPreResolved.clientId
      waClient = tenantPreResolved.row as typeof waClient
    } else {
      const phoneNumberId = extractWhatsAppPhoneNumberId(body)
      if (!phoneNumberId) {
        logger.error('WEBHOOK', 'missing phone_number_id in webhook metadata', new Error('missing_phone_number_id'))
        return
      }

      const waResolved = await resolveClientIdByWhatsAppPhoneNumberId(supabaseAdmin, phoneNumberId)
      if (!waResolved) {
        logger.error(
          'WEBHOOK',
          'No client for WhatsApp phone_number_id',
          new Error('no_client_for_phone_number_id'),
          { requestId, phoneNumberId }
        )
        void logWebhookOperationalError(
          'tenant_resolve',
          `No client for WhatsApp phone_number_id ${phoneNumberId}`,
          undefined,
          { requestId, phoneNumberId }
        )
        return
      }
      webhookClientId = waResolved.clientId
      waClient = waResolved.row as typeof waClient
    }

    const residentWhatsAppCreds = {
      phoneNumberId: (waClient as { whatsapp_phone_number_id?: string | null } | null)
        ?.whatsapp_phone_number_id || undefined,
      accessToken: (waClient as { whatsapp_access_token?: string | null } | null)
        ?.whatsapp_access_token || undefined,
    }

    const clientName = (waClient as { name?: string | null } | null)?.name || 'המערכת'
    const smsSenderName = (waClient as { sms_sender_name?: string | null } | null)?.sms_sender_name || null
    const clientManagerPhone = (waClient as { manager_phone?: string | null } | null)?.manager_phone || null
    const smsOnTicketOpen = (waClient as { sms_on_ticket_open?: boolean | null } | null)?.sms_on_ticket_open !== false

    type WaTemplateVars = Partial<
      Record<'project_name' | 'ticket_number' | 'description' | 'reporter_name' | 'building_line' | 'list', string>
    >

    async function sendWa(
      to: string,
      templateKey: WhatsAppTemplateKey,
      creds?: { phoneNumberId?: string; accessToken?: string },
      vars: WaTemplateVars = {},
      lang: ResidentLang = residentLang
    ) {
      const raw = await resolveWhatsAppTemplateMessage(
        supabaseAdmin,
        webhookClientId,
        templateKey,
        WHATSAPP_TEMPLATE_EDITOR_DEFAULTS[templateKey],
        vars
      )
      const msg = resolveMessageForLanguage(raw, lang)
      logger.info('WEBHOOK', 'WA template send', {
        requestId,
        templateKey,
        lang,
        to: isWhatsAppTestSender(to) ? '(test)' : `…${to.slice(-4)}`,
      })
      const result = await sendWhatsAppTextMessage(to, msg, creds, { clientId: webhookClientId })
      await persistWhatsAppMessage(supabaseAdmin, {
        clientId: webhookClientId,
        phone: from,
        direction: 'out',
        body: msg,
        messageType: 'text',
        waMessageId: extractMetaWaMessageId(result),
        outboundSource: 'automation',
      })
      return result
    }

    async function resolveWaBodyForLang(
      templateKey: WhatsAppTemplateKey,
      lang: ResidentLang,
      vars: WaTemplateVars = {}
    ): Promise<string> {
      const raw = await resolveWhatsAppTemplateMessage(
        supabaseAdmin,
        webhookClientId,
        templateKey,
        WHATSAPP_TEMPLATE_EDITOR_DEFAULTS[templateKey],
        vars
      )
      return resolveMessageForLanguage(raw, lang)
    }

    async function sendWaInteractiveList(
      to: string,
      projects: ProjectRow[],
      bodyText: string,
      creds?: { phoneNumberId?: string; accessToken?: string },
      lang: ResidentLang = residentLang
    ) {
      if (!creds?.phoneNumberId || !creds?.accessToken) return null
      const payload = buildProjectSelectionListPayload(to, projects, bodyText, lang)
      const result = await sendWhatsAppInteractivePayloadWithCredentials(
        creds.phoneNumberId,
        creds.accessToken,
        payload
      )
      await persistWhatsAppMessage(supabaseAdmin, {
        clientId: webhookClientId,
        phone: from,
        direction: 'out',
        body: bodyText,
        messageType: 'interactive',
        interactivePayload: payload.interactive as Record<string, unknown>,
        waMessageId: extractMetaWaMessageId(result),
        outboundSource: 'automation',
      })
      return result
    }

    async function sendWaLanguageButtons(
      to: string,
      creds?: { phoneNumberId?: string; accessToken?: string }
    ) {
      if (!creds?.phoneNumberId || !creds?.accessToken) return null
      const raw = await resolveWhatsAppTemplateMessage(
        supabaseAdmin,
        webhookClientId,
        'choose_language',
        WHATSAPP_TEMPLATE_EDITOR_DEFAULTS.choose_language,
        {}
      )
      const bodyText = resolveMessageForLanguage(raw, residentLang) || 'BINO'
      const payload = buildLanguageButtonsPayload(to, bodyText, residentLang)
      const result = await sendWhatsAppInteractivePayloadWithCredentials(
        creds.phoneNumberId,
        creds.accessToken,
        payload
      )
      await persistWhatsAppMessage(supabaseAdmin, {
        clientId: webhookClientId,
        phone: from,
        direction: 'out',
        body: bodyText,
        messageType: 'interactive',
        interactivePayload: payload.interactive as Record<string, unknown>,
        waMessageId: extractMetaWaMessageId(result),
        outboundSource: 'automation',
      })
      return result
    }

    let openTicketAfterBuildingSearch: string | null = null
    /** Image/video caption was enough to open — skip AI (prevents wrong manager handoff). */
    let skipClientAiChatAfterMediaCaption = false

    async function finalizeProjectSelection(
      matchedProject: ProjectRow,
      lang: ResidentLang,
      /** Original resident text — used to auto-open when one message has both address + fault. */
      sourceText?: string | null
    ): Promise<void> {
      residentLang = lang
      await supabaseAdmin
        .from('sessions')
        .update({ is_active: false, active_ticket_id: null, last_activity_at: new Date().toISOString() })
        .eq('phone_number', from)
        .eq('client_id', webhookClientId)
        .eq('is_active', true)

      const sessionLang = await preferredLanguageForNewSession(
        supabaseAdmin,
        webhookClientId,
        from,
        lang
      )

      const stashedDesc = await readStashedProblemDescription(from, supabaseAdmin, webhookClientId)
      if (stashedDesc && !(await clearCarriedText(stashedDesc))) {
        await clearPendingSelection(from, supabaseAdmin, webhookClientId)
        gate.stopped = true
        return
      }
      const combinedSource = sourceText?.trim() || null
      const autoDescription =
        stashedDesc ||
        (combinedSource &&
        looksLikeTicketDescription(combinedSource) &&
        messageContainsBuildingHint(combinedSource)
          ? combinedSource
          : null)

      const { data: createdSession, error: sessionCreateError } = await supabaseAdmin
        .from('sessions')
        .insert({
          phone_number: from,
          client_id: webhookClientId,
          project_id: matchedProject.id,
          is_active: true,
          active_ticket_id: null,
          preferred_language: sessionLang,
          last_activity_at: new Date().toISOString(),
        })
        .select('id')
        .single()

      if (sessionCreateError) {
        logger.error('WEBHOOK', 'session create from project selection failed', new Error(sessionCreateError.message))
        try {
          await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds)
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      if (createdSession?.id) {
        await afterResidentSessionCreated(from, createdSession.id, supabaseAdmin, webhookClientId)
      }

      await clearPendingSelection(from, supabaseAdmin, webhookClientId)

      if (autoDescription) {
        openTicketAfterBuildingSearch = autoDescription
        residentLang = sessionLang
        return
      }

      try {
        await sendWa(waRecipient, 'session_created', residentWhatsAppCreds, {
          project_name: matchedProject.name,
        }, sessionLang)
      } catch { /* WA send failure is non-fatal */ }
    }

    async function sendWaLastProjectConfirm(
      to: string,
      projectName: string,
      lang: ResidentLang,
      creds?: { phoneNumberId?: string; accessToken?: string }
    ) {
      if (!creds?.phoneNumberId || !creds?.accessToken) return null
      const bodyText = await resolveWaBodyForLang('last_project_confirm', lang, {
        project_name: projectName,
      })
      const payload = buildLastProjectConfirmButtonsPayload(to, bodyText, lang)
      const result = await sendWhatsAppInteractivePayloadWithCredentials(
        creds.phoneNumberId,
        creds.accessToken,
        payload
      )
      await persistWhatsAppMessage(supabaseAdmin, {
        clientId: webhookClientId,
        phone: from,
        direction: 'out',
        body: bodyText,
        messageType: 'interactive',
        interactivePayload: payload.interactive as Record<string, unknown>,
        waMessageId: extractMetaWaMessageId(result),
        outboundSource: 'automation',
      })
      return result
    }

    async function continueAfterLanguageResolved(lang: ResidentLang): Promise<void> {
      residentLang = lang
      const allProjects = await fetchAllProjectsForClient(supabaseAdmin, webhookClientId)

      if (allProjects.length === 1) {
        await finalizeProjectSelection(allProjects[0], lang)
        return
      }

      const lastProject = await readLastReporterProject(supabaseAdmin, webhookClientId, from)
      if (lastProject) {
        const fullProject = allProjects.find((p) => p.id === lastProject.projectId)
        if (fullProject) {
          const pendingCreated = await createPendingSelection(
            from,
            [fullProject],
            supabaseAdmin,
            webhookClientId,
            lang
          )
          if (!pendingCreated) {
            try {
              await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds)
            } catch { /* WA send failure is non-fatal */ }
            return
          }
          try {
            await sendWaLastProjectConfirm(
              waRecipient,
              lastProject.projectName,
              lang,
              residentWhatsAppCreds
            )
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      }

      try {
        await sendWa(waRecipient, 'ask_building', residentWhatsAppCreds, {}, lang)
      } catch { /* WA send failure is non-fatal */ }
    }

    async function completeBuildingSearchForResident(searchText: string, lang: ResidentLang): Promise<void> {
      residentLang = lang
      if (!(await clearCarriedText(searchText))) {
        await clearPendingSelection(from, supabaseAdmin, webhookClientId)
        gate.stopped = true
        return
      }
      let searchResults = await searchProjectsByBuilding(searchText, supabaseAdmin, webhookClientId)

      if (searchResults.length === 0) {
        try {
          const hebrew = await translateToHebrew(searchText, 5000)
          if (hebrew && hebrew !== searchText) {
            const translatedResults = await searchProjectsByBuilding(hebrew, supabaseAdmin, webhookClientId)
            if (translatedResults.length > 0) searchResults = translatedResults
          }
        } catch { /* translation failure is non-fatal */ }
      }

      if (searchResults.length === 0) {
        try {
          await sendWa(waRecipient, 'building_not_found', residentWhatsAppCreds, {}, lang)
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      if (searchResults.length === 1) {
        await finalizeProjectSelection(searchResults[0], lang, searchText)
        return
      }

      const matches = searchResults.slice(0, WA_PROJECT_LIST_MAX_ROWS)
      const pendingCreated = await createPendingSelection(
        from,
        matches,
        supabaseAdmin,
        webhookClientId,
        lang
      )
      if (!pendingCreated) {
        try {
          await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds)
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      try {
        await sendWaInteractiveList(
          waRecipient,
          matches,
          await resolveWaBodyForLang('building_list_body', lang),
          residentWhatsAppCreds,
          lang
        )
      } catch { /* WA send failure is non-fatal */ }
    }

    // Expire temporary WhatsApp session state if inactive (scoped to this tenant)
    // Fire-and-forget: don't block the critical message-handling path if Supabase is slow/ETIMEDOUT
    if (!scope) void expireInactiveSessions(supabaseAdmin, webhookClientId)

    const { from: waFrom, messageType, textBody, mediaId, mediaType, location: waLocation, interactiveReplyId } = parsedMessage
    const waRecipient = waFrom
    const from = whatsappDbPhoneKey(waFrom)
    const inboundEventId = webhookDedupeMessageId(parsedMessage)
    const isTestWhatsAppSender = isWhatsAppTestSender(waFrom)
    const managerAckBody = managerOutreachAckInboundBody(
      interactiveReplyId,
      parsedMessage.interactiveReplyTitle
    )
    const isManagerAck = Boolean(managerAckBody)

    const automationProbe = async (inSession: boolean): Promise<boolean> => {
      if (!isAutomationEnabled() || isTestWhatsAppSender || interactiveReplyId || !textBody) return false
      const { mayBeAutomationReply } = await import('@/lib/automation/replies')
      return mayBeAutomationReply(supabaseAdmin, { clientId: webhookClientId, phone: from, text: textBody, inSession })
    }
    const readTakeover = () =>
      supabaseAdmin
        .from('whatsapp_conversations')
        .select('id, manager_takeover_until')
        .eq('client_id', webhookClientId)
        .eq('phone', whatsAppConversationPhoneKey(from))
        .maybeSingle()

    if (scope) {
      // Read-only warm-up. Every decision below still runs in its original order.
      const warm = scope.prefetch
      warm(() => prefetchResidentLanguage(supabaseAdmin, webhookClientId, from))
      warm(() => findTicketByWaInboundMessageId(supabaseAdmin, webhookClientId, inboundEventId))
      warm(() => findResidentByPhoneClient(supabaseAdmin, webhookClientId, from))
      warm(() => isWhatsAppAiChatEnabledForInbound(supabaseAdmin, webhookClientId, from))
      warm(async () => {
        const { data } = await readTakeover()
        const id = (data as { id?: string } | null)?.id
        if (id) scope.conversations.set(whatsAppConversationPhoneKey(from), id)
        await loadWhatsAppThreadForPhone(supabaseAdmin, webhookClientId, from, 12)
      })
      if (textBody?.trim()) {
        warm(() => findRecentOpenTicketForFollowUp(supabaseAdmin, webhookClientId, from))
        warm(() => automationProbe(false))
      }
      if (textBody?.trim() && !interactiveReplyId) {
        warm(() => prepareAiChatTurn({ supabaseAdmin, clientId: webhookClientId, from, text: textBody.trim(), historyOverride: [] }))
      }
    }

    let session = await getActiveSession(from, supabaseAdmin, webhookClientId)
    if (scope) {
      // With no active session for this sender the sweep leaves this turn's reads unchanged.
      if (session) void expireInactiveSessions(supabaseAdmin, webhookClientId)
      else scope.defer(expireInactiveSessions(scope.quiet, webhookClientId))
    }
    let residentLang: ResidentLang = await getResidentLanguage(
      supabaseAdmin,
      webhookClientId,
      from,
      session
    )

    /** Fixed host copy, mirrored to the inbox. Never throws. */
    async function sendFixedNotice(body: string): Promise<void> {
      try {
        body = await regionalNotice(supabaseAdmin, webhookClientId, body)
        const result = await sendWhatsAppTextMessage(waRecipient, body, residentWhatsAppCreds, {
          clientId: webhookClientId,
        })
        await persistWhatsAppMessage(supabaseAdmin, {
          clientId: webhookClientId,
          phone: from,
          direction: 'out',
          body,
          messageType: 'text',
          waMessageId: extractMetaWaMessageId(result),
          outboundSource: 'automation',
        })
      } catch (noticeErr) {
        logger.warn('WEBHOOK', 'scope notice send failed', {
          requestId,
          err: noticeErr instanceof Error ? noticeErr.message.slice(0, 200) : String(noticeErr).slice(0, 200),
        })
      }
    }

    /**
     * Sends the ticket-opened confirmation. Throws only for transient failures
     * so Meta redelivers; permanent failures end the turn.
     */
    async function deliverTicketConfirmation(t: {
      id: string
      ticketNumber: number
      projectId: string | null
      buildingNumber: string | null
      description: string
      reporterName: string
      lang: ResidentLang
      createdAt?: string | null
      /** Already loaded on the fast path. */
      known?: { projectName: string; listed: Promise<boolean> | null }
    }): Promise<void> {
      const phoneNumberId = residentWhatsAppCreds.phoneNumberId
      const accessToken = residentWhatsAppCreds.accessToken
      if (!phoneNumberId || !accessToken) {
        logger.warn('WEBHOOK', 'ticket_opened notify skipped, WhatsApp credentials missing', {
          clientId: webhookClientId,
          ticketNumber: t.ticketNumber,
        })
        return
      }
      let sent = false
      try {
        let listedEarly = t.known?.listed ?? null
        if (scope && !listedEarly && t.projectId && !isTestWhatsAppSender) {
          listedEarly = reporterListedInProjectResidents(supabaseAdmin, webhookClientId, t.projectId, waRecipient)
          listedEarly.catch(() => {})
        }
        let projectNameForWa = t.known?.projectName ?? ''
        if (!t.known) {
          const { data: projRow } = await supabaseAdmin
            .from('projects')
            .select('name')
            .eq('id', t.projectId)
            .eq('client_id', webhookClientId)
            .maybeSingle()
          projectNameForWa = (projRow as { name?: string } | null)?.name || ''
        }

        let ticketOpenedBody = buildTicketOpenedResidentMessage(
          await resolveWhatsAppTemplateMessage(
            supabaseAdmin,
            webhookClientId,
            'ticket_opened',
            WHATSAPP_TEMPLATE_EDITOR_DEFAULTS['ticket_opened'],
            {
              building_line: t.buildingNumber ? outboundCopy(t.lang, `\nבניין: ${t.buildingNumber}`) : '',
              ticket_number: String(t.ticketNumber),
              description: t.description,
              reporter_name: t.reporterName,
              project_name: projectNameForWa,
            }
          ),
          t.lang
        )

        if (
          t.projectId &&
          !isTestWhatsAppSender &&
          !(await (listedEarly ?? reporterListedInProjectResidents(supabaseAdmin, webhookClientId, t.projectId, waRecipient)))
        ) {
          ticketOpenedBody += resolveMessageForLanguage(
            await resolveWhatsAppTemplateMessage(
              supabaseAdmin,
              webhookClientId,
              'pending_approval_note',
              WHATSAPP_TEMPLATE_EDITOR_DEFAULTS['pending_approval_note'],
              {}
            ),
            t.lang
          )
        }

        const send = await sendResidentTextOrTemplate(supabaseAdmin, {
          clientId: webhookClientId,
          phone: waRecipient,
          textBody: ticketOpenedBody,
          templateName: 'ticket_opened',
          templateParams: [String(t.ticketNumber), projectNameForWa || 'הבניין'],
          recipientLocale: t.lang,
          creds: { phoneNumberId, accessToken },
          failureLog: { clientId: webhookClientId },
          persistOutbound: true,
          ticketId: t.id,
        })
        if (!send.sent) {
          const retryable = isRetryableConfirmationFailure(send, t.createdAt)
          logger.warn('WEBHOOK', 'ticket_opened notify failed', {
            clientId: webhookClientId,
            ticketNumber: t.ticketNumber,
            mode: send.mode,
            error: send.errorMessage,
            retryable,
          })
          if (retryable) {
            throw new WhatsAppTicketConfirmationError(t.id, t.ticketNumber, send.errorMessage || 'unsent')
          }
          return
        }
        sent = true
        await supabaseAdmin
          .from('tickets')
          .update({ wa_confirmation_sent_at: new Date().toISOString() })
          .eq('id', t.id)
          .eq('client_id', webhookClientId)
      } catch (openedErr) {
        if (openedErr instanceof WhatsAppTicketConfirmationError) throw openedErr
        const detail = openedErr instanceof Error ? openedErr.message : String(openedErr)
        logger.warn('WEBHOOK', 'ticket_opened notify threw', {
          clientId: webhookClientId,
          ticketNumber: t.ticketNumber,
          err: detail,
        })
        const expired =
          t.createdAt && Date.now() - Date.parse(t.createdAt) > CONFIRMATION_RETRY_WINDOW_MS
        if (!sent && !expired) {
          throw new WhatsAppTicketConfirmationError(t.id, t.ticketNumber, detail)
        }
      }
    }

    const freeText = interactiveReplyId ? '' : (textBody || '').trim()
    const emergency = freeText ? classifyEmergency(freeText) : null
    const noticeLang = (text: string): ResidentLang =>
      scopeNoticeLanguage(text, inferResidentLanguageFromText(text) || residentLang)

    // Common safety gate. Evaluated once per message and reused by every branch.
    let aiAllowedCache: boolean | null = null
    async function aiAllowed(): Promise<boolean> {
      if (aiAllowedCache === null) {
        try {
          aiAllowedCache = await isWhatsAppAiChatEnabledForInbound(supabaseAdmin, webhookClientId, from)
        } catch (chatGateErr) {
          logger.warn('WEBHOOK', 'WhatsApp AI chat gate failed; treating as disabled', {
            err: chatGateErr instanceof Error ? chatGateErr.message : String(chatGateErr),
          })
          aiAllowedCache = false
        }
      }
      return aiAllowedCache
    }
    let preparedTurn: PreparedAiChatTurn | undefined
    const gate: { verdict: SafetyVerdict | null; decision: AiChatDecision | null; stopped: boolean } = {
      verdict: null,
      decision: null,
      stopped: false,
    }
    let carriedLang: ResidentLang | null = null
    const screenedTexts: string[] = []

    async function markMediaRejected(): Promise<void> {
      if (!mediaId || !parsedMessage.messageId || (mediaType !== 'image' && mediaType !== 'video')) return
      await supabaseAdmin
        .from('whatsapp_messages')
        .update({ interactive_payload: { whatsapp_media_id: mediaId, whatsapp_media_kind: mediaType, safety_rejected: true } })
        .eq('client_id', webhookClientId)
        .eq('wa_message_id', parsedMessage.messageId)
        .eq('direction', 'in')
    }

    async function stopWithNotice(body: string): Promise<void> {
      gate.stopped = true
      await markMediaRejected()
      await sendFixedNotice(body)
    }

    function gateLang(text: string): ResidentLang {
      const modelLang = gate.decision?.language
      return modelLang && modelLang !== 'he' && !/[\u0590-\u05FF]/.test(text) ? modelLang : noticeLang(text)
    }

    // Set only after the takeover check passed.
    let botMayReply = false
    let typingShown = false
    const decide = async (input: AiChatPromptInput): Promise<AiChatDecision | null> => {
      markTiming(timing, 'modelStart')
      if (scope && botMayReply && !typingShown && !isTestWhatsAppSender && parsedMessage.messageId) {
        typingShown = true
        try {
          scope.defer(sendWhatsAppTypingIndicator(parsedMessage.messageId, residentWhatsAppCreds))
        } catch { /* cosmetic */ }
      }
      try {
        return await decideClientAiChatTurn(input)
      } finally {
        timing.marks.modelEnd = Date.now() - timing.startedAt
      }
    }

    // Clearance writes stay ordered with each other and finish before the lock is released.
    let clearance: Promise<void> = Promise.resolve()
    const clearanceId = () => (mediaId ? null : parsedMessage.messageId)
    async function saveClearance(covers?: string): Promise<void> {
      if (!scope) return recordClearance(supabaseAdmin, webhookClientId, clearanceId(), covers)
      clearance = clearance.then(() => recordClearance(supabaseAdmin, webhookClientId, clearanceId(), covers)).catch(() => {})
    }

    async function evaluateGate(
      historyBeforeInbound?: PreparedAiChatTurn['history']
    ): Promise<{ verdict: SafetyVerdict; prepared?: PreparedAiChatTurn }> {
      let prepared: PreparedAiChatTurn | undefined
      const prepare = () =>
        prepareAiChatTurn({ supabaseAdmin, clientId: webhookClientId, from, text: freeText, historyBeforeInbound })
      let needsModel = !emergency && !isControlInput(freeText)
      // Answering the building prompt with one of the resident's own addresses verbatim.
      if (needsModel && !mediaId && freeText.length <= 60 && !isTestWhatsAppSender && (await aiAllowed())) {
        prepared = await prepare()
        if (!prepared.resident && prepared.approved.length > 1 && !prepared.project) {
          const ids = new Set(prepared.approved.map((r) => r.project_id))
          const all = await fetchAllProjectsForClient(supabaseAdmin, webhookClientId)
          if (isExactOwnAddress(freeText, all.filter((p) => ids.has(p.id)))) needsModel = false
        }
      }
      const verdict: SafetyVerdict = !needsModel && !emergency ? { kind: 'cleared', decision: null, outOfScope: false } : await screenInboundText({
        text: freeText,
        aiEnabled: needsModel ? await aiAllowed() : false,
        prompt: async () => {
          prepared ??= await prepare()
          return prepared.prompt
        },
        decide,
      })
      return { verdict, prepared }
    }

    let earlyGate: Promise<{ verdict: SafetyVerdict; prepared?: PreparedAiChatTurn } | null> | null = null

    async function runGate(): Promise<SafetyVerdict> {
      if (gate.verdict) return gate.verdict
      markTiming(timing, 'prep')
      const evaluated = (await earlyGate) ?? (await evaluateGate())
      preparedTurn = evaluated.prepared
      if (!preparedTurn && historyBeforeInbound && scope?.inboundStoredFor && !session && isGreetingSmallTalk(freeText)) {
        try {
          preparedTurn = await prepareAiChatTurn({ supabaseAdmin, clientId: webhookClientId, from, text: freeText, historyBeforeInbound })
        } catch { /* the runner prepares again */ }
      }
      gate.verdict = evaluated.verdict
      if (gate.verdict.kind === 'cleared') {
        gate.decision = gate.verdict.decision
        screenedTexts.push(freeText)
        if (gate.decision && !mediaId) await saveClearance()
        if (gate.decision && preparedTurn) {
          screenedTexts.push(...preparedTurn.history.filter((h) => h.role === 'user').map((h) => h.text))
          if (gate.decision.ticket_description) screenedTexts.push(gate.decision.ticket_description)
        }
      } else {
        logger.info('WEBHOOK', 'inbound safety gate stopped message', {
          requestId,
          verdict: gate.verdict.kind,
          detail: gate.verdict.kind === 'emergency' ? `${gate.verdict.source}:${gate.verdict.emergency}` : gate.verdict.reason,
        })
      }
      return gate.verdict
    }

    /** Free text stored on an earlier turn must also have passed the gate. */
    async function clearCarriedText(carried: string): Promise<boolean> {
      if (coveredByScreening(carried, screenedTexts)) return true
      await clearance
      if ((await aiAllowed()) && (await wasClearedEarlier(supabaseAdmin, webhookClientId, from, carried))) {
        screenedTexts.push(carried)
        return true
      }
      const v = await screenInboundText({
        text: carried,
        aiEnabled: classifyEmergency(carried) || isControlInput(carried) ? false : await aiAllowed(),
      })
      const notice = blockingNotice(v, noticeLang(carried))
      if (notice) {
        await stopWithNotice(notice)
        return false
      }
      screenedTexts.push(carried)
      return true
    }

    // Redelivery of an event that already created its ticket: finish that turn only.
    const existingInboundTicket = await findTicketByWaInboundMessageId(
      supabaseAdmin,
      webhookClientId,
      inboundEventId
    )
    if (existingInboundTicket) {
      if (!existingInboundTicket.wa_confirmation_sent_at) {
        const retryText = freeText || existingInboundTicket.description || ''
        const retryNeedsModel = !classifyEmergency(retryText) && !isControlInput(retryText)
        const retryAi = retryNeedsModel ? await aiAllowed() : false
        const retryVerdict: SafetyVerdict =
          retryAi && parsedMessage.messageId &&
          (await wasClearedEarlier(supabaseAdmin, webhookClientId, from, retryText, parsedMessage.messageId))
            ? { kind: 'cleared', decision: null, outOfScope: false }
            : await screenInboundText({ text: retryText, aiEnabled: retryAi })
        if (retryVerdict.kind === 'emergency') {
          await sendFixedNotice(emergencyResidentCopy(retryVerdict.emergency, noticeLang(retryText)))
          return
        }
        if (retryVerdict.kind === 'unscreened' && retryVerdict.reason === 'model_unavailable') {
          const created = existingInboundTicket.created_at ? Date.parse(existingInboundTicket.created_at) : Date.now()
          if (Date.now() - created <= CONFIRMATION_RETRY_WINDOW_MS) {
            throw new WhatsAppTicketConfirmationError(
              existingInboundTicket.id,
              existingInboundTicket.ticket_number,
              'safety_screen_unavailable'
            )
          }
          return
        }
        await deliverTicketConfirmation({
          id: existingInboundTicket.id,
          ticketNumber: existingInboundTicket.ticket_number,
          projectId: existingInboundTicket.project_id,
          buildingNumber: existingInboundTicket.building_number ?? null,
          description: existingInboundTicket.description || '',
          reporterName: reporterDisplayNameForNotification(waRecipient, existingInboundTicket.reporter_name),
          lang: existingInboundTicket.language
            ? normalizeResidentLang(existingInboundTicket.language)
            : residentLang,
          createdAt: existingInboundTicket.created_at,
        })
      }
      if (session && (!session.project_id || session.project_id === existingInboundTicket.project_id)) {
        await resetSessionCompletely(from, supabaseAdmin, webhookClientId, 'ticket_confirmation_retry_reset')
      }
      return
    }

    // Fast path: screen in parallel with the inbound mirror, only when nothing
    // before the gate can claim this message. The mirror is still awaited below.
    let historyBeforeInbound: PreparedAiChatTurn['history'] | null = null
    if (scope && messageType === 'text' && freeText && !mediaId && parsedMessage.messageId && !emergency) {
      try {
        const [{ data: conv, error: convErr }, ai, automation, history] = await Promise.all([
          readTakeover(),
          aiAllowed(),
          automationProbe(Boolean(session)),
          loadHistoryWithPendingInbound(supabaseAdmin, webhookClientId, from, textBody, parsedMessage.messageId),
        ])
        const row = conv as { id?: string; manager_takeover_until?: string | null } | null
        if (row?.id) scope.conversations.set(whatsAppConversationPhoneKey(from), row.id)
        if (!convErr && !isManagerTakeoverActiveUntil(row?.manager_takeover_until) && ai && !automation && history && isControlInput(freeText)) {
          historyBeforeInbound = history
        } else if (!convErr && !isManagerTakeoverActiveUntil(row?.manager_takeover_until) && ai && !automation && history) {
          markTiming(timing, 'prep')
          botMayReply = true
          if (mayStateAddress(freeText)) scope.prefetch(() => fetchAllProjectsForClient(supabaseAdmin, webhookClientId))
          earlyGate = evaluateGate(history).catch(() => null)
        }
      } catch { /* fall back to the sequential order */ }
    }

    // Await inbound mirror before AI chat loads history (audit #9 race).
    try {
      await persistWhatsAppMessage(supabaseAdmin, {
        clientId: webhookClientId,
        phone: from,
        direction: 'in',
        body:
          managerAckBody ||
          textBody ||
          (messageType === 'image' && mediaId ? '📷 תמונה' : null) ||
          (messageType === 'video' && mediaId ? '🎬 וידאו' : null) ||
          (interactiveReplyId ? `[${interactiveReplyId}]` : null),
        messageType: messageType || 'text',
        waMessageId: parsedMessage.messageId ?? null,
        whatsappMediaId:
          mediaId && (mediaType === 'image' || mediaType === 'video') ? mediaId : null,
        whatsappMediaKind:
          mediaType === 'image' || mediaType === 'video' ? mediaType : null,
        interactivePayload: interactiveReplyId
          ? {
              reply_id: interactiveReplyId,
              title: parsedMessage.interactiveReplyTitle,
              ...(isManagerAck ? { manager_outreach_ack: true } : {}),
            }
          : null,
      })
    } catch (persistInErr) {
      logger.warn('WEBHOOK', 'Inbound WhatsApp persist failed; continuing handle', {
        err:
          persistInErr instanceof Error
            ? persistInErr.message.slice(0, 200)
            : String(persistInErr).slice(0, 200),
        requestId,
      })
    }

    // Template QUICK_REPLY «קיבלתי» — engage 24h session only; do not open tickets / AI intake.
    if (isManagerAck) {
      logger.info('WEBHOOK', 'Manager outreach ack — session engaged', {
        requestId,
        from: isTestWhatsAppSender ? '(test)' : waRecipient,
        replyId: interactiveReplyId ?? null,
      })
      return
    }

    // Manager owns this thread — inbox only; no AI / auto open-close / template prompts.
    // Fail closed on check errors: never bot-reply while takeover state is unknown.
    try {
      const takeover = await refreshManagerTakeoverIfActive(supabaseAdmin, webhookClientId, from)
      if (takeover) {
        botMayReply = false
        earlyGate = null
        // Still waiting after a handoff request: no human is answering yet.
        if (freeText && !isControlInput(freeText)) {
          const thread = await loadWhatsAppThreadForPhone(supabaseAdmin, webhookClientId, from, 20)
          const lastOut = [...(thread.messages || [])].reverse().find((m) => m.direction === 'out')
          const waiting = (['he', 'en', 'fr', 'es', 'ru'] as ResidentLang[]).some(
            (l) => lastOut?.body === humanHandoffResidentReply(l)
          )
          if (waiting) {
            const v = await runGate()
            if (v.kind === 'emergency') await stopWithNotice(emergencyResidentCopy(v.emergency, noticeLang(freeText)))
          }
        }
        logger.info('WEBHOOK', 'Manager takeover active — skipping bot automation', {
          requestId,
          from: isTestWhatsAppSender ? '(test)' : waRecipient,
        })
        return
      }
    } catch (takeoverErr) {
      logger.warn('WEBHOOK', 'Manager takeover check failed; skipping bot automation (fail-closed)', {
        err: takeoverErr instanceof Error ? takeoverErr.message : String(takeoverErr),
        requestId,
        from: isTestWhatsAppSender ? '(test)' : waRecipient,
      })
      return
    }

    // Immediate danger: one limitation notice. No ticket, merge, handoff, or alert.
    if (emergency) {
      logger.info('WEBHOOK', 'emergency limitation notice', { requestId, kind: emergency.kind })
      await stopWithNotice(emergencyResidentCopy(emergency.kind, noticeLang(freeText)))
      return
    }

    if (isAutomationEnabled() && !isTestWhatsAppSender && (interactiveReplyId || textBody)) {
      try {
        const { handleAutomationInbound } = await import('@/lib/automation/replies')
        const reply = await handleAutomationInbound(supabaseAdmin, {
          clientId: webhookClientId,
          phone: from,
          replyId: interactiveReplyId ?? null,
          text: textBody ?? '',
          inSession: Boolean(session),
        })
        if (reply) {
          try {
            const result = await sendWhatsAppTextMessage(waRecipient, reply, residentWhatsAppCreds, {
              clientId: webhookClientId,
            })
            await persistWhatsAppMessage(supabaseAdmin, {
              clientId: webhookClientId,
              phone: from,
              direction: 'out',
              body: reply,
              messageType: 'text',
              waMessageId: extractMetaWaMessageId(result),
              outboundSource: 'automation',
            })
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      } catch (autoErr) {
        scope?.clearCache()
        logger.warn('WEBHOOK', 'automation reply failed', {
          err: autoErr instanceof Error ? autoErr.message : String(autoErr),
          requestId,
        })
        if (interactiveReplyId?.startsWith('bauto:')) return
      }
    }

    const mediaCaption = mediaType === 'document' ? parsedMessage.documentCaption : textBody
    if (
      isAutomationEnabled() &&
      mediaId &&
      (mediaType === 'image' || mediaType === 'document') &&
      /^(?:הוצאה|חשבונית|expense|invoice)/i.test(mediaCaption ?? '')
    ) {
      try {
        const { handleWhatsAppExpense } = await import('@/lib/automation/whatsapp-expense')
        const reply = await handleWhatsAppExpense(supabaseAdmin, {
          clientId: webhookClientId,
          message: parsedMessage,
          managerPhone: clientManagerPhone,
          accessToken: residentWhatsAppCreds.accessToken,
        })
        if (reply === '') return
        if (reply) {
          try {
            const result = await sendWhatsAppTextMessage(waRecipient, reply, residentWhatsAppCreds, {
              clientId: webhookClientId,
            })
            await persistWhatsAppMessage(supabaseAdmin, {
              clientId: webhookClientId,
              phone: from,
              direction: 'out',
              body: reply,
              messageType: 'text',
              waMessageId: extractMetaWaMessageId(result),
              outboundSource: 'automation',
            })
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      } catch (expenseErr) {
        scope?.clearCache()
        logger.warn('WEBHOOK', 'WhatsApp expense intake failed', {
          err: expenseErr instanceof Error ? expenseErr.message : String(expenseErr),
          requestId,
        })
      }
    }

    botMayReply = true

    // Nothing below may act on free text the gate has not cleared.
    if (freeText) {
      const verdict = await runGate()
      const notice = blockingNotice(verdict, noticeLang(freeText))
      if (notice || verdict.kind !== 'cleared') {
        await stopWithNotice(notice || unscreenedReply('model_unavailable', noticeLang(freeText)))
        return
      }
    }
    const wantsHandoff = Boolean(textBody) && (isHumanHandoffRequest(textBody) || isHandoffCommand(textBody))

    // A known resident naming someone else's address must not be filed under their own building.
    if (
      freeText &&
      gate.decision &&
      !isTestWhatsAppSender &&
      !wantsHandoff &&
      !isStatusQuestion(freeText) &&
      !looksLikePaymentRequest(freeText) &&
      !isUnknownResidentRegisterState(session?.state) &&
      mayStateAddress(freeText)
    ) {
      const ownIds = new Set(
        (await listApprovedResidentsByPhoneClient(supabaseAdmin, webhookClientId, from))
          .map((r) => r.project_id)
          .filter(Boolean)
      )
      if (ownIds.size > 0) {
        const all = await fetchAllProjectsForClient(supabaseAdmin, webhookClientId)
        const own = all.filter((p) => ownIds.has(p.id))
        const foreign = findForeignAddress({
          text: freeText,
          own,
          others: all.filter((p) => !ownIds.has(p.id)),
          modelAddress: gate.decision.stated_address || gate.decision.search_query,
          askedForBuilding: isMultiBuildingPrompt(
            [...(preparedTurn?.history ?? [])].reverse().find((h) => h.role === 'assistant')?.text ?? ''
          ),
          modelSaysOther: own.length === 1 && gate.decision.other_building === true,
        })
        if (foreign) {
          await stopWithNotice(foreignAddressReply(own, gateLang(freeText)))
          return
        }
      }
    }

    // Resident asks for a human — hand off to manager inbox (official channel).
    if (wantsHandoff) {
      try {
        const handoffResident = !isTestWhatsAppSender
          ? await findApprovedResidentByPhoneClient(supabaseAdmin, webhookClientId, from)
          : null
        await handoffResidentToManager(supabaseAdmin, {
          clientId: webhookClientId,
          phone: from,
          lang: residentLang,
          clientManagerPhone,
          smsSenderName,
          residentLabel: handoffResident?.full_name || from,
          waRecipient,
          waCreds: residentWhatsAppCreds,
          outboundSource: 'automation',
        })
      } catch (handoffErr) {
        logger.warn('WEBHOOK', 'Human handoff failed', {
          err: handoffErr instanceof Error ? handoffErr.message : String(handoffErr),
        })
      }
      return
    }

    logger.info('WEBHOOK', 'Parsed incoming message', {
      requestId,
      from: isTestWhatsAppSender ? '(test)' : waRecipient,
      messageType,
      hasText: !!textBody,
      hasMedia: !!mediaId,
    })

    // Meta sends type=unsupported placeholders (often 131060) before the real image/video webhook — ignore silently.
    if (messageType === 'unsupported') {
      logger.info('WEBHOOK', 'Meta unsupported webhook ignored', {
        requestId,
        unsupportedErrorCode: parsedMessage.unsupportedErrorCode ?? null,
      })
      return
    }

    if (messageType === 'location') {
      try {
        await sendWa(waRecipient, 'redirect_to_text', residentWhatsAppCreds)
      } catch { /* WA send failure is non-fatal */ }
      return
    }

    if (messageType === 'sticker') {
      try {
        await sendWa(waRecipient, 'redirect_to_text', residentWhatsAppCreds)
      } catch { /* WA send failure is non-fatal */ }
      return
    }

    if (messageType === 'contacts') {
      try {
        await sendWa(waRecipient, 'redirect_to_text', residentWhatsAppCreds)
      } catch { /* WA send failure is non-fatal */ }
      return
    }

    if (messageType === 'audio') {
      try {
        await sendWa(waRecipient, 'redirect_to_text', residentWhatsAppCreds)
      } catch { /* WA send failure is non-fatal */ }
      return
    }

    if (messageType === 'document') {
      try {
        await sendWa(waRecipient, 'unsupported_message', residentWhatsAppCreds)
      } catch { /* WA send failure is non-fatal */ }
      return
    }

    if (mediaId && freeText && gate.verdict?.kind === 'cleared' && gate.verdict.outOfScope) {
      await stopWithNotice(privateMaintenanceReply(gateLang(freeText)))
      return
    }

    if (
      (messageType === 'image' && mediaId && mediaType === 'image') ||
      (messageType === 'video' && mediaId && mediaType === 'video')
    ) {
      const mediaResult = await handleWhatsAppInboundMedia(
        from,
        webhookClientId,
        supabaseAdmin,
        mediaId,
        mediaType as WaInboundMediaKind,
        waRecipient,
        sendWa,
        residentWhatsAppCreds,
        isTestWhatsAppSender,
        textBody || undefined,
        async () => {
          const hasLang = await hasExplicitResidentLanguage(
            supabaseAdmin,
            webhookClientId,
            from,
            null
          )
          if (!hasLang) {
            await sendWaLanguageButtons(waRecipient, residentWhatsAppCreds)
            return
          }
          const lang = await getResidentLanguage(supabaseAdmin, webhookClientId, from, null)
          await continueAfterLanguageResolved(lang)
        }
      )
      // Clear caption → open ticket with media attached (no "please describe", no AI handoff).
      if (mediaResult.outcome === 'stashed_ready_to_open') {
        openTicketAfterBuildingSearch = mediaResult.description
        skipClientAiChatAfterMediaCaption = true
        carriedLang = gate.decision?.language ?? null
      } else {
        // attached / failed / pre-session / awaiting description — stop (do not AI).
        return
      }
    }

    if (!textBody) {
      if (messageType === 'reaction') {
        try {
          await sendWa(waRecipient, 'redirect_to_text', residentWhatsAppCreds)
        } catch (sendError) {
          // WA send failure is non-fatal
        }
        return
      }
      const knownEmptyBodyTypes = new Set([
        'text',
        'image',
        'location',
        'contacts',
        'sticker',
        'audio',
        'video',
        'document',
        'reaction',
        'interactive',
        'button',
      ])
      if (!knownEmptyBodyTypes.has(messageType)) {
        try {
          await sendWa(
            waRecipient,
            'unsupported_message',
            residentWhatsAppCreds
          )
        } catch { /* WA send failure is non-fatal */ }
      }
      return
    }

    if (interactiveReplyId) {
      const lastProjectPick = parseLastProjectButtonReplyId(interactiveReplyId)
      if (lastProjectPick) {
        const pendingLast = await getPendingSelection(from, supabaseAdmin, webhookClientId)
        const sessionLang = pendingLast?.preferred_language?.trim()
          ? normalizeResidentLang(pendingLast.preferred_language)
          : residentLang

        if (lastProjectPick === 'other') {
          await clearPendingSelection(from, supabaseAdmin, webhookClientId)
          try {
            await sendWa(waRecipient, 'ask_building', residentWhatsAppCreds, {}, sessionLang)
          } catch { /* WA send failure is non-fatal */ }
          return
        }

        const candidates = (pendingLast?.candidate_projects || []).filter(
          (p) => !isStashedBuildingSearchRow(p)
        )
        if (candidates.length === 1) {
          await finalizeProjectSelection(candidates[0], sessionLang)
          if (openTicketAfterBuildingSearch) {
            session = await getActiveSession(from, supabaseAdmin, webhookClientId)
            residentLang = sessionLang
          } else {
            return
          }
        } else {
          await clearPendingSelection(from, supabaseAdmin, webhookClientId)
          try {
            await sendWa(waRecipient, 'ask_building', residentWhatsAppCreds, {}, sessionLang)
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      }

      const pickedLang = parseLanguageButtonReplyId(interactiveReplyId)
      if (pickedLang) {
        residentLang = pickedLang
        await saveResidentLanguage(supabaseAdmin, webhookClientId, from, pickedLang, session?.id)
        const stashedSearch = await readStashedBuildingSearchText(from, supabaseAdmin, webhookClientId)
        if (stashedSearch) {
          await completeBuildingSearchForResident(stashedSearch, pickedLang)
          if (openTicketAfterBuildingSearch) {
            session = await getActiveSession(from, supabaseAdmin, webhookClientId)
            residentLang = pickedLang
          } else {
            return
          }
        } else {
          await continueAfterLanguageResolved(pickedLang)
          if (openTicketAfterBuildingSearch) {
            session = await getActiveSession(from, supabaseAdmin, webhookClientId)
            residentLang = pickedLang
          } else {
            return
          }
        }
      }
    }

    // Short status keywords — open tickets for this reporter + tenant
    if (!textBody.toUpperCase().startsWith('START_') && isStatusQuestion(textBody)) {
      const lines = await loadOpenTicketsStatusLines(supabaseAdmin, webhookClientId, from, 5, residentLang)
      try {
        if (lines.length > 0) {
          await sendWa(waRecipient, 'ticket_status_list', residentWhatsAppCreds, {
            list: lines.join('\n'),
          })
        } else {
          await sendWa(waRecipient, 'no_open_tickets', residentWhatsAppCreds)
        }
      } catch { /* WA send failure is non-fatal */ }

      return
    }

    // Product rule: WhatsApp session is single-purpose and short-lived.
    // Free-text should never be auto-logged into a previous ticket; after reset, it restarts project search flow.
    // STEP 1: START_<PROJECT_CODE> or START_<PROJECT_CODE>_<BUILDING>
    if (textBody.toUpperCase().startsWith('START_')) {
      const parsedStart = parseStartCode(textBody)

      if (!parsedStart) {
        try {
          await sendWa(waRecipient, 'qr_invalid', residentWhatsAppCreds)
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      const { projectCode, buildingNumber } = parsedStart

      logger.info('WEBHOOK', 'START flow', { projectCode, hasBuilding: !!buildingNumber })

      const { data: project, error: projectError } = await supabaseAdmin
        .from('projects')
        .select('id, name, project_code')
        .eq('project_code', projectCode)
        .eq('client_id', webhookClientId)
        .maybeSingle()

      if (projectError) {
        logger.error('WEBHOOK', 'project lookup failed', new Error(projectError.message), { projectCode })
        try { await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds) } catch {}
        return
      }

      if (!project) {
        try {
          await sendWa(waRecipient, 'project_not_found', residentWhatsAppCreds)
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      const { error: deactivateError } = await supabaseAdmin
        .from('sessions')
        .update({
          is_active: false,
          last_activity_at: new Date().toISOString(),
        })
        .eq('phone_number', from)
        .eq('client_id', webhookClientId)
        .eq('is_active', true)

      if (deactivateError) {
        // Non-fatal: old sessions may linger, but we still create a new one and reply
        logger.warn('WEBHOOK', 'deactivate old sessions failed (continuing)', { err: deactivateError.message })
      }

      const qrLang = await preferredLanguageForNewSession(
        supabaseAdmin,
        webhookClientId,
        from,
        residentLang
      )
      residentLang = qrLang

      const { data: createdSession, error: sessionInsertError } = await supabaseAdmin
        .from('sessions')
        .insert({
          phone_number: from,
          client_id: webhookClientId,
          project_id: project.id,
          is_active: true,
          active_ticket_id: null,
          preferred_language: qrLang,
          last_activity_at: new Date().toISOString(),
        })
        .select('id, phone_number, project_id, is_active, preferred_language')
        .single()

      if (sessionInsertError) {
        logger.error('WEBHOOK', 'session insert failed', new Error(sessionInsertError.message))
        try { await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds) } catch {}
        return
      }

      logger.info('WEBHOOK', 'session created', { sessionId: createdSession.id, project: project.name })

      await afterResidentSessionCreated(from, createdSession.id, supabaseAdmin, webhookClientId)

      try {
        const buildingLine = buildingNumber
          ? RESIDENT_UI_COPY[qrLang].buildingLine(buildingNumber)
          : ''
        await sendWa(waRecipient, 'session_created', residentWhatsAppCreds, {
          project_name: project.name,
          building_line: buildingLine,
        }, qrLang)
      } catch { /* WA send failure is non-fatal */ }

      return
    }

    // Unknown-resident name ask → confirm → save (must run before AI chat steals the turn).
    let skipClientAiChat = skipClientAiChatAfterMediaCaption
    session = await getActiveSession(from, supabaseAdmin, webhookClientId)
    if (
      session &&
      isUnknownResidentRegisterState(session.state) &&
      (textBody || '').trim()
    ) {
      try {
        const regLang = normalizeResidentLang(
          session.preferred_language || residentLang
        )
        const stashed = (session.pending_ticket_description || '').trim()
        if (stashed && isNameConfirmAffirmative(textBody) && !(await clearCarriedText(stashed))) {
          await resetSessionCompletely(from, supabaseAdmin, webhookClientId, 'out_of_scope_description')
          return
        }
        const regResult = await runUnknownResidentRegisterTurn({
          supabaseAdmin,
          clientId: webhookClientId,
          from,
          textBody: textBody.trim(),
          session,
          language: regLang,
          waCreds: residentWhatsAppCreds,
        })
        if (regResult.kind === 'handled') {
          return
        }
        session = regResult.session
        residentLang = regResult.language
        skipClientAiChat = true
        if (regResult.description) {
          openTicketAfterBuildingSearch = regResult.description
        } else {
          return
        }
      } catch (regErr) {
        logger.warn('WEBHOOK', 'Unknown-resident name registration failed', {
          err: regErr instanceof Error ? regErr.message : String(regErr),
        })
      }
    }

    let hadRecentTicket = false
    if (textBody?.trim()) {
      const recentFollowUpTicket = await findRecentOpenTicketForFollowUp(
        supabaseAdmin,
        webhookClientId,
        from
      )
      hadRecentTicket = Boolean(recentFollowUpTicket)
      if (recentFollowUpTicket) {
        const followLang = gate.decision?.language ?? residentLang
        const decision = classifyPostOpenFollowUp({
          text: textBody,
          ticket: recentFollowUpTicket,
          language: followLang,
        })
        if (decision.kind === 'ack' || decision.kind === 'append') {
          if (decision.kind === 'append') {
            await appendFollowUpToTicket(
              supabaseAdmin,
              recentFollowUpTicket,
              textBody,
              webhookClientId
            )
          }
          try {
            await sendWhatsAppTextMessage(waRecipient, decision.text, residentWhatsAppCreds, {
              clientId: webhookClientId,
            })
            await persistWhatsAppMessage(supabaseAdmin, {
              clientId: webhookClientId,
              phone: from,
              direction: 'out',
              body: decision.text,
              messageType: 'text',
              outboundSource: 'automation',
            })
          } catch { /* non-fatal */ }
          return
        }
      }
    }

    // AI chat is on for every client when the master flag is true, unless that
    // client opted out. Reaching here without AI means closed-form control input.
    const clientAiChatOn = !skipClientAiChat && !interactiveReplyId && (await aiAllowed())
    let aiLanguageLocked = false
    if (carriedLang) {
      residentLang = carriedLang
      aiLanguageLocked = true
    }
    const PROJECT_COLUMNS = 'project_code, qr_identifier, name, manager_phone, assigned_worker_id'
    type ProjectDetails = {
      project_code: string | null; qr_identifier: string | null; name: string
      manager_phone: string | null; assigned_worker_id: string | null
    }
    const loadMembership = (residentId: string, projectId: string | null) =>
      supabaseAdmin
        .from('resident_portal_memberships')
        .select('id')
        .eq('resident_id', residentId)
        .eq('project_id', projectId)
        .eq('status', 'active')
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    const loadProjectDetails = (projectId: string | null) =>
      supabaseAdmin.from('projects').select(PROJECT_COLUMNS).eq('id', projectId).eq('client_id', webhookClientId).maybeSingle()

    let listedEarly: Promise<boolean> | null = null
    let listedFor: string | null = null
    const startPreInsertReads = (projectId: string | null, description: string) => {
      if (!scope) return
      markTiming(timing, 'ticketStart')
      const warm = scope.prefetch
      warm(() => loadProjectDetails(projectId))
      warm(() => resolveWhatsAppTemplateMessage(supabaseAdmin, webhookClientId, 'ticket_opened', WHATSAPP_TEMPLATE_EDITOR_DEFAULTS['ticket_opened'], {}))
      if (!projectId) return
      if (!isTestWhatsAppSender) warm(() => findApprovedResidentByPhoneClient(supabaseAdmin, webhookClientId, from, projectId))
      warm(() => findDuplicateOpenWhatsAppTicket(from, webhookClientId, description, supabaseAdmin))
      warm(() => findOpenTicketForReporterInWindow(from, webhookClientId, 90, supabaseAdmin))
      if (listedFor !== projectId && !isTestWhatsAppSender) {
        listedFor = projectId
        listedEarly = reporterListedInProjectResidents(supabaseAdmin, webhookClientId, projectId, waRecipient)
        listedEarly.catch(() => {})
      }
    }
    if (clientAiChatOn) {
      try {
        const chatResult = await runClientWhatsAppAiChat({
          supabaseAdmin,
          clientId: webhookClientId,
          from,
          textBody,
          waCreds: residentWhatsAppCreds,
          prepared: preparedTurn,
          screened: {
            decision: gate.decision,
            cover: saveClearance,
          },
          fast: scope
            ? {
                allowFixedReply: !mediaId && !session?.state && !session?.pending_ticket_description && !session?.pending_apartment_detail,
                decide,
                onOpening: (projectId, description, residentId) => {
                  startPreInsertReads(projectId, sanitizeTicketDescriptionForTechnician(description) || description)
                  scope.prefetch(() => loadMembership(residentId, projectId))
                },
              }
            : undefined,
        })
        if (chatResult.kind === 'handled') return
        if (chatResult.kind === 'open_ticket') {
          // The runner only returns text covered by a model decision.
          screenedTexts.push(chatResult.description)
          openTicketAfterBuildingSearch = chatResult.description
          residentLang = chatResult.language
          aiLanguageLocked = true
        }
      } catch (chatErr) {
        logger.warn('WEBHOOK', 'WhatsApp AI chat failed; using existing flow', {
          err: chatErr instanceof Error ? chatErr.message : String(chatErr),
        })
      }
    }

    if (
      !openTicketAfterBuildingSearch &&
      freeText &&
      ((gate.verdict?.kind === 'cleared' && gate.verdict.outOfScope) ||
        (hadRecentTicket && isPrivateMaintenanceOutOfScope(freeText)))
    ) {
      await sendFixedNotice(privateMaintenanceReply(gateLang(freeText)))
      return
    }

    // Prefer merged AI/register description + latest turn so urgency said earlier is not dropped.
    const ticketPriority = resolveTicketPriorityFromResidentMessage(
      [openTicketAfterBuildingSearch, textBody].filter(Boolean).join('\n')
    )

    // סשן פעיל = אחרי סריקת QR או אחרי בחירת בניין בחיפוש (1/2/3 / התאמה אוטומטית)
    session = await getActiveSession(from, supabaseAdmin, webhookClientId)
    if (!aiLanguageLocked) {
      residentLang = await getResidentLanguage(supabaseAdmin, webhookClientId, from, session)
    }

    // זיכרון דייר: אם הטלפון כבר ב-residents — דלג על QR / חיפוש בניין
    if (!session && !isTestWhatsAppSender) {
      const knownResident = await findApprovedResidentByPhoneClient(supabaseAdmin, webhookClientId, from)
      if (knownResident?.project_id) {
        await supabaseAdmin
          .from('sessions')
          .update({
            is_active: false,
            last_activity_at: new Date().toISOString(),
          })
          .eq('phone_number', from)
          .eq('client_id', webhookClientId)
          .eq('is_active', true)

        const sessionLang = await preferredLanguageForNewSession(
          supabaseAdmin,
          webhookClientId,
          from,
          residentLang
        )

        const { error: insErr } = await supabaseAdmin.from('sessions').insert({
          phone_number: from,
          client_id: webhookClientId,
          project_id: knownResident.project_id,
          is_active: true,
          active_ticket_id: null,
          preferred_language: sessionLang,
          last_activity_at: new Date().toISOString(),
        })

        if (!insErr) {
          session = await getActiveSession(from, supabaseAdmin, webhookClientId)
          if (!aiLanguageLocked) residentLang = sessionLang
          if (session?.id) {
            await afterResidentSessionCreated(from, session.id, supabaseAdmin, webhookClientId)
          }
          if (session && !openTicketAfterBuildingSearch) {
            if (isClarificationQuestion(textBody)) {
              try {
                await sendWa(waRecipient, 'clarification_reply', residentWhatsAppCreds, {}, sessionLang)
              } catch { /* WA send failure is non-fatal */ }
              return
            }
            if (!looksLikeTicketDescription(textBody)) {
              try {
                await sendWa(waRecipient, 'resident_prompt', residentWhatsAppCreds, {
                  reporter_name: residentGreetingPrefix(sessionLang, knownResident.full_name),
                }, sessionLang)
              } catch { /* WA send failure is non-fatal */ }
              return
            }
            // else: fall through to ticket creation with textBody as description
          }
        }
      }
    }

    if (!session) {
      const isKnownResidentEarly =
        !isTestWhatsAppSender &&
        !!(await findApprovedResidentByPhoneClient(supabaseAdmin, webhookClientId, from))
      const isProjectListPick =
        !!interactiveReplyId &&
        (parseProjectListReplyId(interactiveReplyId) !== null ||
          parseLastProjectButtonReplyId(interactiveReplyId) !== null)

      // AI chatbot intake for unknown residents (replaces language→building FSM)
      if (!isKnownResidentEarly && isWhatsAppAiIntakeEnabled()) {
        const aiText =
          (textBody || '').trim() ||
          (parsedMessage.interactiveReplyTitle || '').trim() ||
          (interactiveReplyId || '').trim()
        if (!aiText) {
          return
        }
        try {
          const aiResult = await runUnknownResidentAiIntake({
            supabaseAdmin,
            clientId: webhookClientId,
            from,
            textBody: aiText,
            waCreds: residentWhatsAppCreds,
          })
          if (aiResult.kind === 'handled') {
            return
          }
          session = aiResult.session
          residentLang = aiResult.language
          openTicketAfterBuildingSearch = aiResult.description
        } catch (aiErr) {
          logger.warn('WEBHOOK', 'AI unknown-resident intake failed; falling back to FSM', {
            err: aiErr instanceof Error ? aiErr.message : String(aiErr),
          })
          // fall through to legacy FSM below
        }
      }

      // Legacy FSM — only when still no session (AI disabled, or AI failed)
      if (!session && !isKnownResidentEarly && !isProjectListPick) {
        const hasLang = await hasExplicitResidentLanguage(
          supabaseAdmin,
          webhookClientId,
          from,
          null
        )
        if (!hasLang) {
          if (messageContainsBuildingHint(textBody)) {
            await stashBuildingSearchText(from, textBody, supabaseAdmin, webhookClientId)
          } else if (looksLikeTicketDescription(textBody)) {
            await stashProblemDescription(from, textBody, supabaseAdmin, webhookClientId)
          }
          const inferred = inferResidentLanguageFromText(textBody)
          if (!inferred) {
            try {
              await sendWaLanguageButtons(waRecipient, residentWhatsAppCreds)
            } catch { /* WA send failure is non-fatal */ }
            return
          }
          await saveResidentLanguage(supabaseAdmin, webhookClientId, from, inferred, null)
          residentLang = inferred
          const stashedSearch = await readStashedBuildingSearchText(from, supabaseAdmin, webhookClientId)
          if (stashedSearch) {
            await completeBuildingSearchForResident(stashedSearch, inferred)
            if (openTicketAfterBuildingSearch) {
              session = await getActiveSession(from, supabaseAdmin, webhookClientId)
              if (!aiLanguageLocked) residentLang = inferred
            } else {
              return
            }
          } else {
            await continueAfterLanguageResolved(inferred)
            if (openTicketAfterBuildingSearch) {
              session = await getActiveSession(from, supabaseAdmin, webhookClientId)
              if (!aiLanguageLocked) residentLang = inferred
            } else {
              return
            }
          }
        }
      }

      // If AI already created a session for immediate ticket open, skip legacy pending/building steps
      if (session) {
        // fall through to ticket creation below
      } else {
      // STEP 2.5: PENDING SELECTION (list reply or numeric 1/2/3)
      let selectedIndex: number | null = null
      if (interactiveReplyId) {
        const listIdx = parseProjectListReplyId(interactiveReplyId)
        if (listIdx !== null) selectedIndex = listIdx
      } else {
        const numericSelection = isNumericSelection(textBody)
        if (numericSelection !== null) selectedIndex = numericSelection - 1
      }
      const pendingSelection = await getPendingSelection(from, supabaseAdmin, webhookClientId)

      if (selectedIndex !== null && pendingSelection) {
        const candidates = (pendingSelection.candidate_projects || []).filter(
          (p) => !isStashedBuildingSearchRow(p)
        )

        if (selectedIndex >= 0 && selectedIndex < candidates.length) {
          const selectedProject = candidates[selectedIndex]

          const sessionLang = pendingSelection.preferred_language?.trim()
            ? normalizeResidentLang(pendingSelection.preferred_language)
            : residentLang

          await finalizeProjectSelection(selectedProject, sessionLang)

          if (openTicketAfterBuildingSearch) {
            session = await getActiveSession(from, supabaseAdmin, webhookClientId)
            residentLang = sessionLang
          } else {
            return
          }
        } else {
          const sessionLang = pendingSelection.preferred_language?.trim()
            ? normalizeResidentLang(pendingSelection.preferred_language)
            : residentLang
          try {
            await sendWa(waRecipient, 'selection_invalid', residentWhatsAppCreds, {}, sessionLang)
            if (candidates.length > 0) {
              await sendWaInteractiveList(
                waRecipient,
                candidates,
                await resolveWaBodyForLang('building_list_body', sessionLang),
                residentWhatsAppCreds,
                sessionLang
              )
            }
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      }

      // Pending selection + non-selection text: refine search matches only
      if (pendingSelection && selectedIndex === null) {
        const candidates = (pendingSelection.candidate_projects || []).filter(
          (p) => !isStashedBuildingSearchRow(p)
        )
        const sessionLang = pendingSelection.preferred_language?.trim()
          ? normalizeResidentLang(pendingSelection.preferred_language)
          : residentLang

        if (messageContainsBuildingHint(textBody)) {
          let refined = searchProjectsInList(candidates, textBody)
          if (refined.length === 0) {
            refined = await searchProjectsByBuilding(textBody, supabaseAdmin, webhookClientId)
          }

          if (refined.length === 1) {
            await finalizeProjectSelection(refined[0], sessionLang, textBody)
            if (openTicketAfterBuildingSearch) {
              session = await getActiveSession(from, supabaseAdmin, webhookClientId)
              residentLang = sessionLang
            } else {
              return
            }
          } else if (refined.length > 1) {
            await clearPendingSelection(from, supabaseAdmin, webhookClientId)
            const pendingCreated = await createPendingSelection(
              from,
              refined.slice(0, WA_PROJECT_LIST_MAX_ROWS),
              supabaseAdmin,
              webhookClientId,
              sessionLang
            )
            if (!pendingCreated) {
              try {
                await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds)
              } catch { /* WA send failure is non-fatal */ }
              return
            }
            try {
              await sendWaInteractiveList(
                waRecipient,
                refined.slice(0, WA_PROJECT_LIST_MAX_ROWS),
                await resolveWaBodyForLang('building_list_body', sessionLang),
                residentWhatsAppCreds,
                sessionLang
              )
            } catch { /* WA send failure is non-fatal */ }
            return
          } else {
            try {
              await sendWa(waRecipient, 'building_not_found', residentWhatsAppCreds, {}, sessionLang)
            } catch { /* WA send failure is non-fatal */ }
            return
          }
        } else {
          try {
            await sendWa(waRecipient, 'selection_invalid', residentWhatsAppCreds, {}, sessionLang)
            if (candidates.length > 0) {
              await sendWaInteractiveList(
                waRecipient,
                candidates,
                await resolveWaBodyForLang('building_list_body', sessionLang),
                residentWhatsAppCreds,
                sessionLang
              )
            }
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      }

      if (!session) {
        if (isClarificationQuestion(textBody)) {
          const lang = await getResidentLanguage(supabaseAdmin, webhookClientId, from, null)
          try {
            await sendWa(waRecipient, 'clarification_reply', residentWhatsAppCreds, {}, lang)
          } catch { /* WA send failure is non-fatal */ }
          return
        }

        const lang = await getResidentLanguage(supabaseAdmin, webhookClientId, from, null)

        if (messageContainsBuildingHint(textBody)) {
          await completeBuildingSearchForResident(textBody, lang)
          if (openTicketAfterBuildingSearch) {
            session = await getActiveSession(from, supabaseAdmin, webhookClientId)
            if (!aiLanguageLocked) residentLang = lang
          } else {
            return
          }
        } else {
          if (looksLikeTicketDescription(textBody)) {
            await stashProblemDescription(from, textBody, supabaseAdmin, webhookClientId)
          }
          try {
            await sendWa(waRecipient, 'ask_building', residentWhatsAppCreds, {}, lang)
          } catch { /* WA send failure is non-fatal */ }
          return
        }
      }
      } // end else: legacy pending/building (skipped when AI already set session)
    }

    if (!session) return

    // Product rule: never keep active_ticket_id for text follow-ups.
    // Session is only used to bridge: (project identified) -> (ticket description) -> ticket created.

    if (gate.stopped) return
    let ticketDescription: string | null = openTicketAfterBuildingSearch
    const rawDescription = ticketDescription || textBody

    if (scope && ticketDescription) {
      startPreInsertReads(session.project_id, sanitizeTicketDescriptionForTechnician(ticketDescription) || ticketDescription)
    }

    const knownResidentForSession =
      !isTestWhatsAppSender
        ? await findApprovedResidentByPhoneClient(supabaseAdmin, webhookClientId, from, session.project_id ?? undefined)
        : null
    if (scope && knownResidentForSession?.id) {
      const pid = session.project_id
      scope.prefetch(() => loadMembership(knownResidentForSession.id, pid))
    }

    if (!ticketDescription && !acceptTicketDescriptionInSession(textBody)) {
      try {
        await sendWa(waRecipient, 'resident_prompt', residentWhatsAppCreds, {
          reporter_name: residentGreetingPrefix(residentLang, knownResidentForSession?.full_name),
        })
      } catch { /* WA send failure is non-fatal */ }
      await supabaseAdmin
        .from('sessions')
        .update({ last_activity_at: new Date().toISOString() })
        .eq('id', session.id)
      return
    }

    if (!ticketDescription) ticketDescription = textBody
    if (ticketDescription) {
      ticketDescription = sanitizeTicketDescriptionForTechnician(ticketDescription) || ticketDescription
    }
    openTicketAfterBuildingSearch = null

    // Last gate for every intake path (stashed, registration, media, AI, legacy).
    if (!(await clearCarriedText(rawDescription))) {
      await resetSessionCompletely(from, supabaseAdmin, webhookClientId, 'out_of_scope_description')
      return
    }
    const lateEmergency = classifyEmergency(ticketDescription)
    if (lateEmergency || isPrivateMaintenanceOutOfScope(ticketDescription)) {
      const lang = noticeLang(ticketDescription)
      await sendFixedNotice(
        lateEmergency ? emergencyResidentCopy(lateEmergency.kind, lang) : privateMaintenanceReply(lang)
      )
      await resetSessionCompletely(from, supabaseAdmin, webhookClientId, 'out_of_scope_description')
      return
    }

    startPreInsertReads(session.project_id, ticketDescription)

    if (session.project_id) {
      const dupTicket = await findDuplicateOpenWhatsAppTicket(
        from,
        webhookClientId,
        ticketDescription,
        supabaseAdmin
      )
      // Concurrency / near-retry: any recent open ticket from same phone (not only exact desc).
      const recentOpen =
        dupTicket ||
        (await findOpenTicketForReporterInWindow(from, webhookClientId, 90, supabaseAdmin))
      if (recentOpen) {
        await supabaseAdmin
          .from('sessions')
          .update({ last_activity_at: new Date().toISOString() })
          .eq('id', session.id)
        try {
          await sendWa(waRecipient, 'duplicate_ticket', residentWhatsAppCreds, {
            ticket_number: String(recentOpen.ticket_number),
          })
        } catch { /* WA send failure is non-fatal */ }
        return
      }
    }

    const { data: existingProject, error: existingProjectError } = scope
      ? await loadProjectDetails(session.project_id)
      : await supabaseAdmin
          .from('projects')
          .select('project_code, qr_identifier')
          .eq('id', session.project_id)
          .eq('client_id', webhookClientId)
          .maybeSingle()
    const projectDetails = scope && !existingProjectError ? (existingProject as ProjectDetails | null) : null

    if (existingProjectError) {
      logger.warn('WEBHOOK', 'fetch project for building extraction failed', { err: existingProjectError.message })
    }

    let buildingNumber: string | null = null

    if (existingProject?.qr_identifier) {
      const parsedStart = parseStartCode(existingProject.qr_identifier)
      buildingNumber = parsedStart?.buildingNumber || null
    }

    const reporterDisplayName = reporterDisplayNameForNotification(
      waRecipient,
      knownResidentForSession?.full_name
    )
    const reporterNameForTicket =
      knownResidentForSession?.full_name?.trim() &&
      knownResidentForSession.full_name.trim() !== 'דייר WhatsApp'
        ? knownResidentForSession.full_name.trim()
        : null

    // Link to portal resident when known so /resident/tickets shows WhatsApp opens.
    let reporterMembershipId: string | null = null
    if (knownResidentForSession?.id) {
      const { data: mem } = await loadMembership(knownResidentForSession.id, session.project_id)
      reporterMembershipId = (mem as { id?: string } | null)?.id ?? null
    }

    // From here on two branches run side by side and DB triggers fire: read live.
    scope?.disableCache()
    const { data: createdTicket, error: ticketError } = await supabaseAdmin
      .from('tickets')
      .insert({
        client_id: webhookClientId,
        project_id: session.project_id,
        reporter_phone: from,
        reporter_name: reporterNameForTicket,
        description: ticketDescription,
        status: 'NEW',
        priority: ticketPriority,
        language: residentLang,
        source: 'whatsapp',
        building_number: buildingNumber,
        resident_id: knownResidentForSession?.id ?? null,
        reporter_membership_id: reporterMembershipId,
        wa_inbound_message_id: inboundEventId,
      })
      .select('id, ticket_number, project_id, building_number')
      .single()

    if (ticketError) {
      if (isUniqueWaInboundConflict(ticketError.message)) {
        const raced = await findTicketByWaInboundMessageId(
          supabaseAdmin,
          webhookClientId,
          inboundEventId
        )
        if (raced) {
          throw new WhatsAppTicketConfirmationError(
            raced.id,
            raced.ticket_number,
            'insert_race_retry_confirmation'
          )
        }
      }
      const duplicateTicketNumber = parseRecentDuplicateWhatsAppTicketError(ticketError.message)
      if (duplicateTicketNumber) {
        logger.info('WEBHOOK', 'duplicate ticket blocked at insert', {
          ticketNumber: duplicateTicketNumber,
          clientId: webhookClientId,
        })
        await supabaseAdmin
          .from('sessions')
          .update({ last_activity_at: new Date().toISOString() })
          .eq('id', session.id)
        try {
          await sendWa(waRecipient, 'duplicate_ticket', residentWhatsAppCreds, {
            ticket_number: String(duplicateTicketNumber),
          })
        } catch { /* WA send failure is non-fatal */ }
        return
      }

      logger.error('WEBHOOK', 'ticket insert failed', new Error(ticketError.message))
      void logWebhookOperationalError('ticket_create', ticketError.message, webhookClientId, {
        requestId,
        phone: from,
        projectId: session.project_id,
      }, clientName)
      try {
        await sendWa(waRecipient, 'technical_error', residentWhatsAppCreds)
      } catch { /* non-fatal */ }
      return
    }

    markTiming(timing, 'ticketCreated')
    const confirmation = {
      id: createdTicket.id as string,
      ticketNumber: createdTicket.ticket_number as number,
      projectId: (session.project_id as string | null) ?? null,
      buildingNumber,
      description: ticketDescription || '',
      reporterName: reporterDisplayName,
      lang: residentLang,
    }
    let earlyConfirmation: Promise<{ error: unknown } | null> | null = null
    if (scope) {
      scope.defer(clearance)
      earlyConfirmation = deliverTicketConfirmation({
        ...confirmation,
        known: projectDetails
          ? { projectName: projectDetails.name || '', listed: listedFor === confirmation.projectId ? listedEarly : null }
          : undefined,
      }).then(() => null, (error: unknown) => ({ error }))
      // Also covers an unexpected throw from the staff branch.
      scope.defer(earlyConfirmation)
    }

    await attachPendingWhatsAppMediaToTicketIfAny(
      from,
      webhookClientId,
      createdTicket.id,
      supabaseAdmin,
      residentWhatsAppCreds.accessToken
    )
    const mediaRecoverResult = await recoverAllWhatsAppMediaForTicket(
      supabaseAdmin,
      webhookClientId,
      createdTicket.id,
      from,
      residentWhatsAppCreds.accessToken
    )
    if (mediaRecoverResult.recovered && (mediaRecoverResult.attachments_added ?? 0) > 0) {
      logger.info('WEBHOOK', 'media attached at ticket create via recovery', {
        ticketId: createdTicket.id,
        method: mediaRecoverResult.method,
        added: mediaRecoverResult.attachments_added,
      })
    }

    if (session.project_id) {
      void queuePendingResidentApproval({
        supabase: supabaseAdmin,
        clientId: webhookClientId,
        projectId: session.project_id as string,
        ticketId: createdTicket.id,
        waFrom: waRecipient,
        suggestedName: parsedMessage.profileName ?? null,
      })
    }

    if (session.project_id) {
      const autoAssign = await autoAssignTicketFromProject(supabaseAdmin, {
        ticketId: createdTicket.id,
        clientId: webhookClientId,
        projectId: session.project_id as string,
        ticketNumber: createdTicket.ticket_number as number,
        description: ticketDescription || null,
        smsSenderName,
      })
      if (autoAssign.assigned && autoAssign.assign && !autoAssign.assign.ok) {
        logger.warn('WEBHOOK', 'auto-assign from project failed', {
          ticketId: createdTicket.id,
          workerId: autoAssign.workerId,
          err: autoAssign.assign.error,
        })
      } else if (autoAssign.assigned) {
        logger.info('WEBHOOK', 'auto-assigned ticket from project worker', {
          ticketNumber: createdTicket.ticket_number,
          workerId: autoAssign.workerId,
        })
      }
    }

    // Predictive alert — fire-and-forget, never blocks the response
    if (session.project_id && ticketDescription) {
      void markTicketRecurringByBuildingIssue({
        supabaseAdmin,
        clientId: webhookClientId,
        projectId: session.project_id as string,
        ticketId: createdTicket.id,
        description: ticketDescription,
      })
    }

    void checkAndFlagRecurringIssue({
      supabase: supabaseAdmin,
      ticketId: createdTicket.id,
      clientId: webhookClientId,
      projectId: session.project_id as string,
      projectName: '',
      reporterPhone: from,
      ticketNumber: createdTicket.ticket_number,
      clientManagerPhone: clientManagerPhone ?? null,
      smsSenderName: smsSenderName ?? null,
    }).catch((e) => logger.warn('WEBHOOK', 'predictive-alert error', { err: e instanceof Error ? e.message : String(e) }))

    const { error: logError } = await supabaseAdmin
      .from('ticket_logs')
      .insert({
        ticket_id: createdTicket.id,
        action_type: 'CREATED_FROM_WHATSAPP',
        notes: `Ticket opened from WhatsApp by ${from}`,
        created_by: 'system',
        meta: {
          phone: from,
          source: 'whatsapp',
          building_number: buildingNumber,
        },
      })

    if (logError) {
      logger.warn('WEBHOOK', 'ticket_logs insert failed (non-blocking)', { err: logError.message })
    }

    logger.info('WEBHOOK', 'ticket created', { ticketNumber: createdTicket.ticket_number, clientId: webhookClientId })

    try {
      const { data: projectForNotification, error: projectNotificationError } = projectDetails
        ? { data: projectDetails, error: null }
        : await supabaseAdmin
            .from('projects')
            .select('name, manager_phone, assigned_worker_id')
            .eq('id', session.project_id)
            .eq('client_id', webhookClientId)
            .single()

      if (projectNotificationError) {
        logger.warn('WEBHOOK', 'fetch project for notification failed', { err: projectNotificationError.message })
      } else if (projectForNotification) {
        const buildingLine = buildingNumber ? `בניין: ${buildingNumber}\n` : ''
        const { managerLocaleForClient } = await import('@/lib/i18n/recipient-locale')
        const managerLang = await managerLocaleForClient(supabaseAdmin, webhookClientId)
        const smsMessage = await resolveSmsTemplateMessage(
          supabaseAdmin, webhookClientId,
          'sms_manager_new_ticket',
          SMS_TEMPLATE_EDITOR_DEFAULTS.sms_manager_new_ticket,
          {
            project_name: projectForNotification.name,
            building_line: outboundCopy(managerLang, buildingLine),
            ticket_number: String(createdTicket.ticket_number),
            description: ticketDescription || outboundCopy(managerLang, 'ללא פירוט'),
            reporter_name: reporterDisplayName,
            dashboard_url: getPublicTicketsUrl(),
            client_name: clientName,
          },
          managerLang
        )

        const managerDestination =
          clientManagerPhone || projectForNotification.manager_phone || getManagerPhoneFromEnv()
        const waNotifyManagerOnTicketOpen = await readWaNotifyManagerOnTicketOpen(
          supabaseAdmin,
          webhookClientId
        )

        if (smsOnTicketOpen || waNotifyManagerOnTicketOpen) {
          const notified = await notifyManagerNewTicket(supabaseAdmin, {
            clientId: webhookClientId,
            managerPhone: managerDestination,
            smsOnTicketOpen,
            waNotifyManagerOnTicketOpen,
            message: smsMessage,
            smsSenderName,
            waCreds: residentWhatsAppCreds,
            ticketId: createdTicket.id,
          })
          if (smsOnTicketOpen && managerDestination && !notified.smsSent) {
            logger.warn('WEBHOOK', 'manager SMS failed', { ticketNumber: createdTicket.ticket_number })
          }
        }

        if (smsOnTicketOpen) {
          await notifyAlertWorkersOnNewTicket(supabaseAdmin, webhookClientId, {
            project_name: projectForNotification.name,
            ticket_number: createdTicket.ticket_number,
            description: ticketDescription || 'ללא פירוט',
            reporter_name: reporterDisplayName,
            sms_sender_name: smsSenderName,
            client_name: clientName,
          })
        }

        void notifyNewTicketPush(
          supabaseAdmin,
          webhookClientId,
          ticketDescription || 'ללא פירוט',
          {
            ticketNumber: createdTicket.ticket_number,
            ticketId: createdTicket.id as string,
          }
        ).catch((pushErr) =>
          logger.warn('WEBHOOK', 'new-ticket push failed', {
            err: pushErr instanceof Error ? pushErr.message : String(pushErr),
          })
        )
      }
    } catch (notifyManagerError) {
      logger.warn('WEBHOOK', 'manager notification error', { err: notifyManagerError instanceof Error ? notifyManagerError.message : String(notifyManagerError) })
    }

    if (earlyConfirmation) {
      const failed = await earlyConfirmation
      if (failed) throw failed.error
    } else {
      await deliverTicketConfirmation(confirmation)
    }

    // Product rule: if no image is sent, session must reset after ticket creation confirmation.
    // Later images attach only to a ticket opened in the last hour, never to a days-old open ticket.
    await resetSessionCompletely(from, supabaseAdmin, webhookClientId, 'ticket_created_text_flow_reset')

    return

  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err))
    logger.error('WEBHOOK', 'Inbound background error', e, { requestId })
    void logWebhookOperationalError('unhandled', e.message, undefined, {
      requestId,
      stack: e.stack?.slice(0, 2000),
    })
    // Audit #12: surface failure so the route can return non-2xx and reclaim dedupe.
    throw e
  }
}

