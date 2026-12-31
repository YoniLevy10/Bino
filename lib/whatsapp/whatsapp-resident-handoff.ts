import { esRuHandoff } from '@/lib/whatsapp/whatsapp-es-ru'
import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Resident asked for a human — silence bot and ping manager (throttled).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { enterManagerTakeover } from '@/lib/whatsapp/whatsapp-manager-takeover'
import {
  extractMetaWaMessageId,
  persistWhatsAppMessage,
  whatsAppConversationPhoneKey,
} from '@/lib/whatsapp/whatsapp-message-store'
import { whatsappInboxConversationPath } from '@/lib/whatsapp/whatsapp-inbox-deep-link'
import { sendManagerSMS, getManagerPhoneFromEnv } from '@/lib/sms/sms-send'
import { notifyManagerWhatsAppHandoffPush } from '@/lib/push/push-notifications'
import { getPublicWhatsAppInboxConversationUrl } from '@/lib/shared/public-app-url'
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-send'
import { getLogger } from '@/lib/shared/logging'

export const MANAGER_HANDOFF_THROTTLE_MS = 30 * 60 * 1000

export function isHumanHandoffRequest(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 200) return false
  if (esRuHandoff(t)) return true
  if (
    /נציג|מנהל[ת]?|אדם|בן\s*אדם|מישהו\s*(אנושי|אמיתי)|דבר[ו]?י?\s*עם|לדבר\s*עם|מענה\s*אנושי|שירות\s*לקוחות/i.test(
      t
    )
  ) {
    return true
  }
  if (
    /\b(human|agent|operator|real\s*person|speak\s*to\s*(a\s*)?(person|manager|someone)|talk\s*to\s*(a\s*)?(person|manager))\b/i.test(
      t
    )
  ) {
    return true
  }
  if (/\b(humain|conseiller|parler\s*[aà]\s*(un\s*)?(humain|conseiller|quelqu))/i.test(t)) {
    return true
  }
  return false
}

export function humanHandoffResidentReply(lang: ResidentLang): string {
  if (lang === 'fr') {
    return "J'ai transmis votre message à la gestion. Elle vous répondra ici sur WhatsApp."
  }
  if (lang === 'en') {
    return 'I passed this to your building manager. They will reply here on WhatsApp.'
  }
  return hostCopy(lang, 'העברתי למנהלת — היא תענה כאן בוואטסאפ.')
}

async function shouldThrottleHandoff(
  admin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<boolean> {
  const storagePhone = whatsAppConversationPhoneKey(phone)
  const { data } = await admin
    .from('whatsapp_conversations')
    .select('last_manager_handoff_at')
    .eq('client_id', clientId)
    .eq('phone', storagePhone)
    .maybeSingle()

  const last = (data as { last_manager_handoff_at?: string | null } | null)?.last_manager_handoff_at
  if (!last) return false
  const t = Date.parse(last)
  return Number.isFinite(t) && Date.now() - t < MANAGER_HANDOFF_THROTTLE_MS
}

async function markHandoffNotified(
  admin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<void> {
  const storagePhone = whatsAppConversationPhoneKey(phone)
  const now = new Date().toISOString()
  await admin.from('whatsapp_conversations').upsert(
    {
      client_id: clientId,
      phone: storagePhone,
      last_manager_handoff_at: now,
      updated_at: now,
    },
    { onConflict: 'client_id,phone' }
  )
}

/**
 * Enter takeover, tell resident (await inbox persist), then (throttled) push/SMS manager.
 * Persist must complete before manager notify so deep-link opens a full thread mirror.
 */
export async function handoffResidentToManager(
  admin: SupabaseClient,
  opts: {
    clientId: string
    phone: string
    lang: ResidentLang
    clientManagerPhone?: string | null
    projectManagerPhone?: string | null
    smsSenderName?: string | null
    residentLabel?: string | null
    /** Meta send address (may differ from storage `phone` for test senders). */
    waRecipient?: string
    waCreds?: { phoneNumberId?: string; accessToken?: string }
    outboundSource?: 'ai_chat' | 'automation'
    /**
     * When false, skip Meta send + persist (caller owns outbound — tests only).
     * Default true.
     */
    sendResidentReply?: boolean
  }
): Promise<{ reply: string; notified: boolean; persisted: boolean }> {
  const reply = humanHandoffResidentReply(opts.lang)
  const conversationId = await enterManagerTakeover(admin, opts.clientId, opts.phone)
  const logger = getLogger()
  let persisted = false

  if (opts.sendResidentReply !== false) {
    const to = (opts.waRecipient ?? opts.phone).trim()
    try {
      const result = await sendWhatsAppTextMessage(to, reply, opts.waCreds, {
        clientId: opts.clientId,
      })
      const persistResult = await persistWhatsAppMessage(admin, {
        clientId: opts.clientId,
        phone: opts.phone,
        direction: 'out',
        body: reply,
        messageType: 'text',
        waMessageId: extractMetaWaMessageId(result),
        outboundSource: opts.outboundSource ?? 'automation',
      })
      persisted = Boolean(persistResult)
      if (result && !persistResult) {
        logger.warn('WA_INBOX', 'handoff Meta send ok but inbox persist failed', {
          clientId: opts.clientId,
          phoneTail: opts.phone.slice(-4),
          waMessageId: extractMetaWaMessageId(result),
        })
      }
    } catch (e) {
      logger.warn('WEBHOOK', 'handoff resident reply send/persist failed', {
        err: e instanceof Error ? e.message : String(e),
      })
    }
  }

  const throttled = await shouldThrottleHandoff(admin, opts.clientId, opts.phone)
  if (throttled) {
    return { reply, notified: false, persisted }
  }

  const label = (opts.residentLabel || opts.phone).trim() || 'דייר'
  const inboxPath = conversationId
    ? whatsappInboxConversationPath(conversationId)
    : '/whatsapp-inbox'
  const pushBody = `דייר מחכה לתשובה שלך: ${label}`
  try {
    await notifyManagerWhatsAppHandoffPush(admin, opts.clientId, pushBody, inboxPath)
  } catch (e) {
    logger.warn('WEBHOOK', 'handoff push failed', {
      err: e instanceof Error ? e.message : String(e),
    })
  }

  const dest =
    opts.clientManagerPhone?.trim() ||
    opts.projectManagerPhone?.trim() ||
    getManagerPhoneFromEnv()
  if (dest) {
    let chatUrl = ''
    try {
      chatUrl = conversationId ? getPublicWhatsAppInboxConversationUrl(conversationId) : ''
    } catch {
      chatUrl = ''
    }
    const sms = chatUrl
      ? `דייר מחכה לתשובה ב-WhatsApp: ${label}. פתחו את השיחה: ${chatUrl}`
      : `דייר מחכה לתשובה ב-WhatsApp: ${label}. היכנסו לשיחות ב-BINO.`
    try {
      await sendManagerSMS(dest, sms, opts.smsSenderName ?? null, opts.clientId)
    } catch (e) {
      logger.warn('WEBHOOK', 'handoff SMS failed', {
        err: e instanceof Error ? e.message : String(e),
      })
    }
  }

  await markHandoffNotified(admin, opts.clientId, opts.phone)
  return { reply, notified: true, persisted }
}
