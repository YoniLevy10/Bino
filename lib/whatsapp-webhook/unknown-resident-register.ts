import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Unknown-resident WhatsApp registration — keep it short:
 * ask name → confirm name+phone → upsert → continue to ticket.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  upsertWhatsAppResidentWithName,
  WHATSAPP_PLACEHOLDER_RESIDENT_NAME,
} from '@/lib/residents/residents-whatsapp'
import {
  normalizeResidentLang,
  type ResidentLang,
} from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  isEmojiOnlyOrShortAck,
  isTicketConfirmText,
} from '@/lib/whatsapp/whatsapp-intent'
import { sanitizeWhatsAppProfileName } from '@/lib/whatsapp/whatsapp-profile-name'
import {
  extractMetaWaMessageId,
  persistWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-message-store'
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-send'
import { getLogger } from '@/lib/shared/logging'
import type { SessionRow } from '@/lib/whatsapp-webhook/session-expire'

const logger = getLogger()

export const SESSION_STATE_AWAITING_NAME = 'awaiting_name'
export const SESSION_STATE_AWAITING_NAME_CONFIRM = 'awaiting_name_confirm'

export function isUnknownResidentRegisterState(state: string | null | undefined): boolean {
  const s = (state || '').trim()
  return s === SESSION_STATE_AWAITING_NAME || s === SESSION_STATE_AWAITING_NAME_CONFIRM
}

/** Display WhatsApp `from` digits as a familiar IL mobile when possible. */
export function formatResidentPhoneForDisplay(waPhone: string): string {
  const digits = waPhone.replace(/\D/g, '')
  if (digits.startsWith('972') && digits.length === 12) {
    const local = `0${digits.slice(3)}`
    return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`
  }
  return waPhone.trim() || digits
}

export function askResidentNamePrompt(lang: ResidentLang): string {
  if (lang === 'fr') return 'Pour vous mettre à jour dans le système — quel est votre nom ?'
  if (lang === 'en') return 'To update you in the system — what is your name?'
  return hostCopy(lang, 'כדי לעדכן אותך במערכת — מה שמך?')
}

export function confirmResidentDetailsPrompt(
  lang: ResidentLang,
  name: string,
  phoneDisplay: string
): string {
  if (lang === 'fr') {
    return `Veuillez confirmer — nom : ${name}, téléphone : ${phoneDisplay}. (oui / non)`
  }
  if (lang === 'en') {
    return `Please confirm — name: ${name}, phone: ${phoneDisplay}. (yes / no)`
  }
  return hostCopy(lang, `אנא אשר את הפרטים — השם שלך: ${name}, טלפון: ${phoneDisplay}. (כן / לא)`)
}

export function defaultAskIssueAfterRegisterPrompt(lang: ResidentLang): string {
  if (lang === 'fr') return 'Merci. Quelle est la panne ?'
  if (lang === 'en') return 'Thanks. What is the issue?'
  return hostCopy(lang, 'תודה. מה התקלה?')
}

export function parseResidentNameReply(text: string): string | null {
  let t = text.trim().replace(/\s+/g, ' ')
  if (!t) return null
  if (isEmojiOnlyOrShortAck(t) || isTicketConfirmText(t) || isNameConfirmNegative(t)) {
    return null
  }
  if (/^(ok|okay|אוקי|אוקיי|merci|thanks|תודה)$/i.test(t)) return null
  t = t
    .replace(/^(שמי[:\s]+|אני[:\s]+|my name is\s+|i am\s+|i'm\s+|je m['’]appelle\s+|je suis\s+|me llamo\s+|mi nombre es\s+|меня зовут\s+|моё имя\s+|мое имя\s+)/i, '')
    .trim()
  const sanitized = sanitizeWhatsAppProfileName(t)
  if (!sanitized) return null
  if (sanitized === WHATSAPP_PLACEHOLDER_RESIDENT_NAME) return null
  // Single short Latin token like "ok" / "hi" — not a real name.
  if (sanitized.length < 2) return null
  if (/^(ok|okay|hi|hey|yo|oui|yes|no|non)$/i.test(sanitized)) return null
  return sanitized
}

export function isNameConfirmAffirmative(text: string): boolean {
  if (isTicketConfirmText(text)) return true
  const t = text.trim().toLowerCase().replace(/[!?.…,:;'"׳״]/g, '')
  if (!t || t.length > 16) return false
  return /^(מאשר|מאשרת|אשר|confirm|confirmed|d['’]?accord|confirmo|подтверждаю)$/i.test(t)
}

export function isNameConfirmNegative(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[!?.…,:;'"׳״]/g, '')
  if (!t || t.length > 16) return false
  return /^(לא|לא נכון|no|non|нет)$/i.test(t)
}

async function sendRegisterText(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  text: string
  waCreds?: { phoneNumberId?: string; accessToken?: string }
}): Promise<void> {
  const { supabaseAdmin, clientId, from, text, waCreds } = args
  const body = text.trim()
  if (!body) return
  const result = await sendWhatsAppTextMessage(from, body, waCreds, { clientId })
  await persistWhatsAppMessage(supabaseAdmin, {
    clientId,
    phone: from,
    direction: 'out',
    body,
    messageType: 'text',
    waMessageId: extractMetaWaMessageId(result),
    outboundSource: 'ai_chat',
  })
}

export async function beginUnknownResidentNameRegistration(args: {
  supabaseAdmin: SupabaseClient
  sessionId: string
  /** Stash ticket description until registration completes. */
  pendingDescription?: string | null
}): Promise<void> {
  const { supabaseAdmin, sessionId, pendingDescription } = args
  const patch: Record<string, unknown> = {
    state: SESSION_STATE_AWAITING_NAME,
    pending_apartment_detail: null,
    last_activity_at: new Date().toISOString(),
  }
  const desc = (pendingDescription || '').trim()
  if (desc) {
    patch.pending_ticket_description = desc
  }
  const { error } = await supabaseAdmin.from('sessions').update(patch).eq('id', sessionId)
  if (error) {
    logger.warn('WEBHOOK', 'begin name registration failed', { err: error.message })
  }
}

export type UnknownResidentRegisterResult =
  | { kind: 'handled' }
  | {
      kind: 'registered'
      session: SessionRow
      language: ResidentLang
      /** Stashed issue text, if any — caller may open ticket immediately. */
      description: string | null
    }

export async function runUnknownResidentRegisterTurn(args: {
  supabaseAdmin: SupabaseClient
  clientId: string
  from: string
  textBody: string
  session: SessionRow
  language: ResidentLang
  waCreds?: { phoneNumberId?: string; accessToken?: string }
  upsertResident?: typeof upsertWhatsAppResidentWithName
}): Promise<UnknownResidentRegisterResult> {
  const {
    supabaseAdmin,
    clientId,
    from,
    textBody,
    session,
    waCreds,
    upsertResident = upsertWhatsAppResidentWithName,
  } = args
  const lang = normalizeResidentLang(args.language)
  const state = (session.state || '').trim()
  const projectId = session.project_id
  if (!projectId || !isUnknownResidentRegisterState(state)) {
    return { kind: 'handled' }
  }

  const phoneDisplay = formatResidentPhoneForDisplay(from)
  const send = (text: string) =>
    sendRegisterText({ supabaseAdmin, clientId, from, text, waCreds })

  if (state === SESSION_STATE_AWAITING_NAME) {
    const name = parseResidentNameReply(textBody)
    if (!name) {
      await send(askResidentNamePrompt(lang))
      return { kind: 'handled' }
    }

    const { error } = await supabaseAdmin
      .from('sessions')
      .update({
        state: SESSION_STATE_AWAITING_NAME_CONFIRM,
        pending_apartment_detail: name,
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', session.id)
    if (error) {
      logger.warn('WEBHOOK', 'stash pending name failed', { err: error.message })
    }

    await send(confirmResidentDetailsPrompt(lang, name, phoneDisplay))
    return { kind: 'handled' }
  }

  // awaiting_name_confirm — only כן / לא (or type a corrected name)
  const pendingName = (session.pending_apartment_detail || '').trim()
  if (!pendingName || isNameConfirmNegative(textBody)) {
    await supabaseAdmin
      .from('sessions')
      .update({
        state: SESSION_STATE_AWAITING_NAME,
        pending_apartment_detail: null,
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', session.id)
    await send(askResidentNamePrompt(lang))
    return { kind: 'handled' }
  }

  if (!isNameConfirmAffirmative(textBody)) {
    const maybeName = parseResidentNameReply(textBody)
    if (maybeName && maybeName !== pendingName) {
      await supabaseAdmin
        .from('sessions')
        .update({
          state: SESSION_STATE_AWAITING_NAME_CONFIRM,
          pending_apartment_detail: maybeName,
          last_activity_at: new Date().toISOString(),
        })
        .eq('id', session.id)
      await send(confirmResidentDetailsPrompt(lang, maybeName, phoneDisplay))
      return { kind: 'handled' }
    }
    await send(confirmResidentDetailsPrompt(lang, pendingName, phoneDisplay))
    return { kind: 'handled' }
  }

  const saved = await upsertResident(supabaseAdmin, {
    clientId,
    projectId,
    dbPhone: from,
    fullName: pendingName,
  })
  if (!saved) {
    await send(askResidentNamePrompt(lang))
    await supabaseAdmin
      .from('sessions')
      .update({
        state: SESSION_STATE_AWAITING_NAME,
        pending_apartment_detail: null,
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', session.id)
    return { kind: 'handled' }
  }

  const stashedDescription = (session.pending_ticket_description || '').trim() || null
  const { error: clearErr } = await supabaseAdmin
    .from('sessions')
    .update({
      state: null,
      pending_apartment_detail: null,
      pending_ticket_description: null,
      last_activity_at: new Date().toISOString(),
    })
    .eq('id', session.id)
  if (clearErr) {
    logger.warn('WEBHOOK', 'clear register state failed', { err: clearErr.message })
  }

  const nextSession: SessionRow = {
    ...session,
    state: null,
    pending_apartment_detail: null,
    pending_ticket_description: null,
  }

  if (stashedDescription && stashedDescription.length >= 3) {
    return {
      kind: 'registered',
      session: nextSession,
      language: lang,
      description: stashedDescription,
    }
  }

  await send(defaultAskIssueAfterRegisterPrompt(lang))
  return { kind: 'handled' }
}
