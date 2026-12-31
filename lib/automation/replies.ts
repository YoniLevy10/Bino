import { outboundFor } from '@/lib/i18n/outbound'
import { withTenantScope } from '@/lib/i18n/tenant-scope'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'
import {
  isOptedOut,
  MESSAGE_SELECT,
  parseReplyButtonId,
  parseReplyLinkToken,
  setOptOut,
  type AutomationMessageRow,
  type ReplyOption,
} from '@/lib/automation/messaging'

const OPT_OUT = /^(הסר|הסירו אותי|הסרה|הפסק|stop|unsubscribe|arrêt|arret|désabonner|baja|parar|стоп|отписаться)$/i
const OPT_IN = /^(החזר|החזירו אותי|start|reprendre|alta|старт)$/i

const ALIASES: Record<string, string[]> = {
  paid: ['שילמתי', 'העברתי', 'paid', 'i paid', 'payé', "j'ai payé", 'pagado', 'ya pagué', 'оплатил', 'оплачено'],
  defer: ['דחייה', 'בקשת דחייה', 'דחיה', 'defer', 'extension', 'report', 'délai', 'aplazar', 'prórroga', 'отсрочка'],
  yes: ['כן', 'תוקן', 'כן תוקן', 'yes', 'fixed', 'oui', 'sí', 'si', 'да'],
  no: ['לא', 'לא תוקן', 'no', 'not fixed', 'non', 'нет'],
  accept: ['לוקח', 'מאשר', 'כן', 'yes', 'accept', 'oui', 'sí', 'si', 'acepto', 'да', 'беру'],
  decline: ['לא יכול', 'לא', 'מסרב', 'no', "can't", 'non', 'no puedo', 'нет', 'не могу'],
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Match a short typed answer to one of the offered options. */
export function matchTypedReply(text: string, options: ReplyOption[]): string | null {
  const t = norm(text)
  if (!t || t.length > 40) return null
  const hits = options.filter((o) => norm(o.label) === t || (ALIASES[o.key] ?? []).some((a) => norm(a) === t))
  return hits.length === 1 ? hits[0].key : null
}

function isLive(m: AutomationMessageRow) {
  return Boolean(m.reply_kind) && !m.replied_at && (!m.reply_expires_at || Date.parse(m.reply_expires_at) > Date.now())
}

async function dispatchReply(admin: SupabaseClient, m: AutomationMessageRow, choice: string): Promise<string> {
  const d = m.reply_payload?.data ?? {}
  switch (m.reply_kind) {
    case 'debt': {
      const { handleDebtReply } = await import('@/lib/automation/collections')
      return handleDebtReply(admin, m.client_id, (d.charge_ids as string[]) ?? [], choice)
    }
    case 'dispatch': {
      const { respondToDispatch } = await import('@/lib/automation/tickets')
      return (await respondToDispatch(admin, m.client_id, String(d.dispatch_id), choice === 'accept' ? 'accepted' : 'declined')).message
    }
    case 'visit': {
      const { chooseVisit } = await import('@/lib/automation/tickets')
      return chooseVisit(admin, m.client_id, String(d.visit_id), choice)
    }
    case 'verify': {
      const { handleVerification } = await import('@/lib/automation/tickets')
      return handleVerification(admin, m.client_id, String(d.ticket_id), choice)
    }
    case 'expense_building': {
      const projectId = ((d.projects as string[]) ?? [])[Number(choice.slice(1))]
      if (!projectId) return 'הבניין לא נמצא.'
      const { assignInboxProject } = await import('@/lib/automation/expense-inbox')
      const res = await assignInboxProject(admin, m.client_id, String(d.item_id), projectId)
      if (!res.ok) return res.error
      const label = m.reply_payload?.options?.find((o) => o.key === choice)?.label ?? 'הבניין'
      return res.recorded ? `ההוצאה נרשמה בבניין ${label}.` : `ההוצאה שויכה ל${label} וממתינה לאישור.`
    }
    default:
      return 'תודה על העדכון.'
  }
}

/** Apply a reply once. */
export async function applyReply(admin: SupabaseClient, m: AutomationMessageRow, choice: string): Promise<string> {
  if (!m.reply_payload?.options?.some((o) => o.key === choice)) return 'התשובה לא זוהתה.'
  if (!isLive(m)) return m.replied_at ? 'כבר קיבלנו את התשובה שלך.' : 'פג תוקף ההודעה הזו.'
  const { data } = await admin
    .from('automation_messages')
    .update({ replied_at: new Date().toISOString(), reply_choice: choice, updated_at: new Date().toISOString() })
    .eq('id', m.id)
    .eq('client_id', m.client_id)
    .is('replied_at', null)
    .select('id')
  if (!data?.length) return 'כבר קיבלנו את התשובה שלך.'
  try {
    return await withTenantScope(admin, m.client_id, () => dispatchReply(admin, m, choice))
  } catch (e) {
    await admin.from('automation_messages').update({ replied_at: null, reply_choice: null }).eq('id', m.id)
    throw e
  }
}

function recentAutomationMessages(admin: SupabaseClient, clientId: string, phone: string) {
  return admin
    .from('automation_messages')
    .select(MESSAGE_SELECT)
    .eq('client_id', clientId)
    .eq('phone', phone)
    .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(5)
}

/** Read-only: could handleAutomationInbound act on this typed text? */
export async function mayBeAutomationReply(
  admin: SupabaseClient,
  input: { clientId: string; phone: string; text: string; inSession?: boolean }
): Promise<boolean> {
  const text = input.text.trim()
  if (!text || text.length > 40) return false
  const { data, error } = await recentAutomationMessages(admin, input.clientId, normalizePhone(input.phone))
  if (error) return true
  const recent = (data ?? []) as AutomationMessageRow[]
  if (!recent.length) return false
  if (OPT_OUT.test(text) || OPT_IN.test(text)) return true
  const live = recent.find(isLive)
  return Boolean(live && !input.inSession && matchTypedReply(text, live.reply_payload?.options ?? []))
}

type InboundReply = { clientId: string; phone: string; replyId: string | null; text: string; inSession?: boolean }

export async function handleAutomationInbound(admin: SupabaseClient, input: InboundReply): Promise<string | null> {
  const reply = await inboundReply(admin, input)
  if (!reply) return reply
  return (await outboundFor(admin, input.clientId, { phone: normalizePhone(input.phone) })).t(reply)
}

async function inboundReply(admin: SupabaseClient, input: InboundReply): Promise<string | null> {
  const phone = normalizePhone(input.phone)
  if (input.replyId?.startsWith('bauto:')) {
    const parsed = parseReplyButtonId(input.replyId)
    if (!parsed) return 'הכפתור הזה כבר לא פעיל.'
    const { data } = await admin.from('automation_messages').select(MESSAGE_SELECT).eq('id', parsed.messageId).eq('client_id', input.clientId).maybeSingle()
    const m = data as AutomationMessageRow | null
    if (!m || m.phone !== phone) return 'הכפתור הזה כבר לא פעיל.'
    return applyReply(admin, m, parsed.choice)
  }
  if (input.replyId) return null
  const text = input.text.trim()
  if (!text || text.length > 40) return null

  const { data } = await recentAutomationMessages(admin, input.clientId, phone)
  const recent = (data ?? []) as AutomationMessageRow[]
  if (!recent.length) return null

  if (recent.some((m) => m.audience === 'resident')) {
    if (OPT_OUT.test(text)) {
      await setOptOut(admin, input.clientId, phone, true)
      return 'הוסרת מהודעות אוטומטיות של הבניין. כדי לחזור, שלחו "החזר".'
    }
    if (OPT_IN.test(text) && (await isOptedOut(admin, input.clientId, phone))) {
      await setOptOut(admin, input.clientId, phone, false)
      return 'חזרת לקבל הודעות מהבניין.'
    }
  }
  const live = recent.find(isLive)
  // Inside an open ticket conversation, short answers belong to that conversation.
  if (!live || input.inSession) return null
  const choice = matchTypedReply(text, live.reply_payload?.options ?? [])
  return choice ? applyReply(admin, live, choice) : null
}

export async function loadReplyLink(admin: SupabaseClient, token: string): Promise<AutomationMessageRow | null> {
  const id = parseReplyLinkToken(token)
  if (!id) return null
  const { data } = await admin.from('automation_messages').select(MESSAGE_SELECT).eq('id', id).maybeSingle()
  return (data as AutomationMessageRow | null) ?? null
}

export function replyLinkView(m: AutomationMessageRow) {
  return {
    body: m.body,
    options: isLive(m) ? (m.reply_payload?.options ?? []) : [],
    replied: Boolean(m.replied_at),
    can_opt_out: m.audience === 'resident',
  }
}
