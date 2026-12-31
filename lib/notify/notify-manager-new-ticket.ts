import { outboundFor } from '@/lib/i18n/outbound'
/**
 * Manager new-ticket alerts: SMS by default; WhatsApp only when the tenant opts in.
 * Bamakor keeps wa_notify_manager_on_ticket_open = false (SMS only).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendManagerSMS } from '@/lib/sms/sms-send'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-send'
import {
  extractMetaWaMessageId,
  persistWhatsAppMessage,
} from '@/lib/whatsapp/whatsapp-message-store'
import { getLogger } from '@/lib/shared/logging'

export type NotifyManagerNewTicketResult = {
  smsSent: boolean
  waSent: boolean
}

/** Soft-read opt-in flag; missing column / errors → false (SMS-only). */
export async function readWaNotifyManagerOnTicketOpen(
  admin: SupabaseClient,
  clientId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('clients')
    .select('wa_notify_manager_on_ticket_open')
    .eq('id', clientId)
    .maybeSingle()
  if (error) return false
  return (
    (data as { wa_notify_manager_on_ticket_open?: boolean | null } | null)
      ?.wa_notify_manager_on_ticket_open === true
  )
}

export async function notifyManagerNewTicket(
  admin: SupabaseClient,
  opts: {
    clientId: string
    managerPhone: string | null | undefined
    smsOnTicketOpen: boolean
    /** Opt-in; default/false = SMS only (Bamakor). */
    waNotifyManagerOnTicketOpen: boolean
    message: string
    smsSenderName?: string | null
    waCreds?: { phoneNumberId?: string; accessToken?: string }
    ticketId?: string | null
  }
): Promise<NotifyManagerNewTicketResult> {
  const logger = getLogger()
  const result: NotifyManagerNewTicketResult = { smsSent: false, waSent: false }
  const dest = opts.managerPhone?.trim()
  if (!dest) return result

  if (opts.smsOnTicketOpen) {
    try {
      result.smsSent = await sendManagerSMS(
        dest,
        opts.message,
        opts.smsSenderName ?? null,
        opts.clientId
      )
    } catch (e) {
      logger.warn('NOTIFY', 'manager new-ticket SMS failed', {
        clientId: opts.clientId,
        err: e instanceof Error ? e.message : String(e),
      })
    }
  }

  if (opts.waNotifyManagerOnTicketOpen !== true) {
    return result
  }

  const to = normalizePhone(dest)
  const phoneNumberId = opts.waCreds?.phoneNumberId?.trim()
  const accessToken = opts.waCreds?.accessToken?.trim()
  if (!to || !phoneNumberId || !accessToken) {
    logger.warn('NOTIFY', 'manager new-ticket WA skipped (missing phone/creds)', {
      clientId: opts.clientId,
    })
    return result
  }

  try {
    const body = (await outboundFor(admin, opts.clientId, { audience: 'manager' })).t(opts.message)
    const wa = await sendWhatsAppTextMessage(to, body, { phoneNumberId, accessToken }, {
      clientId: opts.clientId,
    })
    if (wa) {
      result.waSent = true
      await persistWhatsAppMessage(admin, {
        clientId: opts.clientId,
        phone: to,
        direction: 'out',
        body,
        messageType: 'text',
        waMessageId: extractMetaWaMessageId(wa),
        ticketId: opts.ticketId ?? null,
        outboundSource: 'automation',
      })
    }
  } catch (e) {
    logger.warn('NOTIFY', 'manager new-ticket WA failed', {
      clientId: opts.clientId,
      err: e instanceof Error ? e.message : String(e),
    })
  }

  return result
}
