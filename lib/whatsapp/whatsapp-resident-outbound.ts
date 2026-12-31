import { HEBREW_OUTBOUND, metaTemplateForLocale, outboundFor } from '@/lib/i18n/outbound'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  sendRawWhatsAppPayloadWithCredentials,
  sendWhatsAppTemplateMessageWithCredentials,
  sendWhatsAppTextMessage,
  type WhatsAppFailureLog,
  type WhatsAppMetaError,
} from '@/lib/whatsapp/whatsapp-send'
import {
  extractMetaWaMessageId,
  isWithinWhatsAppSessionWindow,
  persistWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-message-store'
import { enterManagerTakeover } from '@/lib/whatsapp/whatsapp-manager-takeover'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'
import { getLogger } from '@/lib/shared/logging'
import { whatsAppMetaErrorHint } from '@/lib/whatsapp/whatsapp-meta-errors'

export type ResidentOutboundResult = {
  sent: boolean
  mode?: 'text' | 'template' | 'sms_fallback'
  errorMessage?: string
  metaErrorCode?: number
  metaHttpStatus?: number
  /** Template failed but free-text inside 24h window succeeded. */
  fallbackFromTemplate?: boolean
  waMessageId?: string | null
}

type Creds = {
  phoneNumberId: string
  accessToken: string
}

function metaFailureFields(err?: WhatsAppMetaError) {
  return {
    metaErrorCode: err?.metaCode,
    metaHttpStatus: err?.httpStatus,
    errorMessage: whatsAppMetaErrorHint(err?.metaCode, err?.httpStatus),
  }
}

/**
 * Send to a resident: free text inside Meta's 24h window; Utility template outside it (with fallback).
 * When `preferTemplate` is true — template first always; free text only as fallback inside 24h session.
 */
export async function sendResidentTextOrTemplate(
  admin: SupabaseClient,
  opts: {
    clientId: string
    phone: string
    textBody: string
    templateName: string
    templateParams: string[]
    templateLanguage?: string
    creds: Creds
    failureLog?: WhatsAppFailureLog
    persistOutbound?: boolean
    messageTypeForPersist?: string
    ticketId?: string | null
    /** Always try Meta template first; free text only as fallback inside 24h session. */
    preferTemplate?: boolean
    outboundSource?: 'manager_inbox' | 'manager_ticket' | 'ai_chat' | 'automation' | null
    /** When true, silence bot on this thread after a successful send. */
    managerTakeover?: boolean
    /** Reply buttons: interactive inside the session window, template quick replies outside it. */
    replyButtons?: Array<{ id: string; title: string }>
    /** Strict mode for automated sends that fall back to SMS. */
    strict?: boolean
    /** Whether the approved template carries matching quick-reply buttons. */
    templateButtons?: boolean
    recipientLocale?: import('@/lib/i18n/locales').AppLocale
    audience?: 'worker' | 'resident' | 'manager'
  }
): Promise<ResidentOutboundResult> {
  const to = normalizePhone(opts.phone.trim())
  if (!to || to.startsWith('wa_test_')) {
    return { sent: false, errorMessage: 'מספר דייר לא תקין לשליחת WhatsApp' }
  }

  const creds = {
    phoneNumberId: opts.creds.phoneNumberId,
    accessToken: opts.creds.accessToken,
  }
  const failureLog = opts.failureLog ?? { clientId: opts.clientId }
  const manual = opts.outboundSource === 'manager_inbox' || opts.outboundSource === 'manager_ticket' || opts.managerTakeover
  const out = opts.templateLanguage
    ? HEBREW_OUTBOUND
    : await outboundFor(admin, opts.clientId, { phone: to, audience: opts.audience ?? 'resident', locale: opts.recipientLocale })
  // An explicit templateLanguage is chosen by the caller together with its own template.
  const metaTpl = opts.templateLanguage
    ? { name: opts.templateName, language: opts.templateLanguage }
    : metaTemplateForLocale(opts.templateName, out.locale)
  const lang = metaTpl?.language ?? opts.templateLanguage ?? 'he'
  const textBody = manual ? opts.textBody : out.t(opts.textBody)
  const logger = getLogger()

  const inSession = await isWithinWhatsAppSessionWindow(admin, opts.clientId, to)

  const tryText = async (logOnFailure = true): Promise<ResidentOutboundResult> => {
    const metaErr: { current?: WhatsAppMetaError } = {}
    const buttons = (opts.replyButtons ?? []).map((b) => ({ ...b, title: out.t(b.title) }))
    const wa = buttons.length
      ? await sendRawWhatsAppPayloadWithCredentials(
          creds.phoneNumberId,
          creds.accessToken,
          {
            to,
            type: 'interactive',
            interactive:
              buttons.length <= 3
                ? {
                    type: 'button',
                    body: { text: textBody.slice(0, 1024) },
                    action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
                  }
                : {
                    type: 'list',
                    body: { text: textBody.slice(0, 1024) },
                    action: {
                      button: out.t('בחירה').slice(0, 20),
                      sections: [{ title: out.t('אפשרויות').slice(0, 24), rows: buttons.slice(0, 10).map((b) => ({ id: b.id, title: b.title.slice(0, 24) })) }],
                    },
                  },
          },
          metaErr
        )
      : await sendWhatsAppTextMessage(to, textBody, creds, { ...failureLog, logOnFailure }, metaErr)
    if (wa) {
      if (opts.persistOutbound) {
        const persisted = await persistWhatsAppMessage(admin, {
          clientId: opts.clientId,
          phone: to,
          direction: 'out',
          body: textBody,
          messageType: opts.messageTypeForPersist ?? 'text',
          waMessageId: extractMetaWaMessageId(wa),
          ticketId: opts.ticketId,
          outboundSource: opts.outboundSource ?? (opts.managerTakeover ? 'manager_ticket' : 'automation'),
        })
        if (!persisted) {
          logger.warn('WA_SEND', 'Meta text sent but inbox persist failed', {
            clientId: opts.clientId,
            to: `…${to.slice(-4)}`,
            ticketId: opts.ticketId ?? null,
            waMessageId: extractMetaWaMessageId(wa),
          })
        }
      }
      if (opts.managerTakeover) {
        void enterManagerTakeover(admin, opts.clientId, to)
      }
      return { sent: true, mode: 'text', waMessageId: extractMetaWaMessageId(wa) }
    }
    return { sent: false, ...metaFailureFields(metaErr.current) }
  }

  const tryTemplate = async (logOnFailure = true): Promise<ResidentOutboundResult> => {
    // Never send a Hebrew Meta template to a non-Hebrew recipient.
    if (!metaTpl) return { sent: false, errorMessage: 'no_approved_template' }
    const metaErr: { current?: WhatsAppMetaError } = {}
    logger.info('WA_SEND', 'trying Meta template', {
      clientId: opts.clientId,
      template: opts.templateName,
      to: `…${to.slice(-4)}`,
    })
    const wa = await sendWhatsAppTemplateMessageWithCredentials(
      to,
      metaTpl.name,
      opts.templateParams.map((v) => out.t(v)),
      creds,
      lang,
      { ...failureLog, logOnFailure },
      metaErr,
      opts.templateButtons ? opts.replyButtons?.map((b) => b.id) : undefined
    )
    if (wa) {
      const preview = `[template:${opts.templateName}] ${opts.templateParams.join(' · ')}`
      if (opts.persistOutbound) {
        const persisted = await persistWhatsAppMessage(admin, {
          clientId: opts.clientId,
          phone: to,
          direction: 'out',
          body: preview,
          messageType: 'template',
          waMessageId: extractMetaWaMessageId(wa),
          ticketId: opts.ticketId,
          outboundSource: opts.outboundSource ?? (opts.managerTakeover ? 'manager_ticket' : 'automation'),
        })
        if (!persisted) {
          logger.warn('WA_SEND', 'Meta template sent but inbox persist failed', {
            clientId: opts.clientId,
            to: `…${to.slice(-4)}`,
            template: opts.templateName,
            ticketId: opts.ticketId ?? null,
            waMessageId: extractMetaWaMessageId(wa),
          })
        }
      }
      if (opts.managerTakeover) {
        void enterManagerTakeover(admin, opts.clientId, to)
      }
      return { sent: true, mode: 'template', waMessageId: extractMetaWaMessageId(wa) }
    }
    return { sent: false, ...metaFailureFields(metaErr.current) }
  }

  if (opts.strict) {
    if (inSession) {
      const text = await tryText(false)
      if (text.sent || !opts.templateName) return text
    }
    if (!opts.templateName) return { sent: false, errorMessage: 'no_approved_template' }
    return tryTemplate(false)
  }

  if (opts.preferTemplate) {
    const templ = await tryTemplate(!inSession)
    if (templ.sent) return templ
    if (inSession) {
      const text = await tryText()
      if (text.sent) return { ...text, fallbackFromTemplate: true }
    }
    return {
      sent: false,
      errorMessage: templ.errorMessage ?? 'WhatsApp send failed (template and text)',
      metaErrorCode: templ.metaErrorCode,
      metaHttpStatus: templ.metaHttpStatus,
    }
  }

  if (inSession) {
    const text = await tryText()
    if (text.sent) return text
    const templ = await tryTemplate()
    if (templ.sent) return templ
    return {
      sent: false,
      errorMessage: text.errorMessage ?? templ.errorMessage ?? 'WhatsApp send failed (text and template)',
      metaErrorCode: text.metaHttpStatus === 0 ? undefined : (text.metaErrorCode ?? templ.metaErrorCode),
      metaHttpStatus: text.metaHttpStatus ?? templ.metaHttpStatus,
    }
  }

  const templ = await tryTemplate()
  if (templ.sent) return templ
  const text = await tryText()
  if (text.sent) return { ...text, fallbackFromTemplate: true }
  return {
    sent: false,
    errorMessage: templ.errorMessage ?? text.errorMessage ?? 'WhatsApp send failed (template and text)',
    metaErrorCode: templ.metaErrorCode ?? text.metaErrorCode,
    metaHttpStatus: templ.metaHttpStatus ?? text.metaHttpStatus,
  }
}
