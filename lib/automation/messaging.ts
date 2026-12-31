import { outboundFor, type OutboundLocale } from '@/lib/i18n/outbound'
import { withTenantScope } from '@/lib/i18n/tenant-scope'
import { createHmac, randomUUID, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'
import { getPublicAppUrl } from '@/lib/shared/public-app-url'
import { sendResidentSMS, sendWorkerSMS } from '@/lib/sms/sms-send'
import { sendResidentTextOrTemplate } from '@/lib/whatsapp/whatsapp-resident-outbound'
import { enqueueJob } from '@/lib/automation/jobs'
import {
  AUTOMATION_TEMPLATES,
  renderTemplate,
  type AutomationTemplate,
  type AutomationTemplateKey,
} from '@/lib/automation/message-templates'
import { isMessagingWindow, nextMessagingWindow } from '@/lib/automation/schedule'
import { loadSettings } from '@/lib/automation/store'
import { resolveTemplateName } from '@/lib/automation/template-approval'

export type ReplyOption = { key: string; label: string }

export type AutomationMessageInput = {
  clientId: string
  dedupeKey: string
  phone: string
  audience: 'resident' | 'worker' | 'vendor'
  template: AutomationTemplateKey
  params: string[]
  smsBody?: string
  entityType?: string
  entityId?: string
  ticketId?: string | null
  urgent?: boolean
  /** Manager-initiated sends skip quiet hours. */
  manual?: boolean
  reply?: { kind: string; payload?: Record<string, unknown>; options?: ReplyOption[]; ttlHours?: number }
}

export type SendResult = { ok: boolean; channel?: 'whatsapp' | 'sms' | 'demo'; status: string; messageId?: string; error?: string }

export type AutomationMessageRow = {
  id: string
  client_id: string
  phone: string
  audience: 'resident' | 'worker' | 'vendor'
  template: string
  body: string
  sms_body: string
  channel: string | null
  status: string
  wa_message_id: string | null
  entity_type: string | null
  entity_id: string | null
  reply_kind: string | null
  reply_payload: { options?: ReplyOption[]; data?: Record<string, unknown> } | null
  reply_expires_at: string | null
  replied_at: string | null
  created_at: string
}

export const MESSAGE_SELECT =
  'id, client_id, phone, audience, template, body, sms_body, channel, status, wa_message_id, entity_type, entity_id, reply_kind, reply_payload, reply_expires_at, replied_at, created_at'

function signingKey(): string {
  const key =
    process.env.AUTOMATION_REPLY_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!key) throw new Error('automation reply secret missing')
  return key
}

function sign(value: string): string {
  return createHmac('sha256', signingKey()).update(`automation-reply:${value}`).digest('base64url').slice(0, 16)
}

function verify(value: string, sig: string): boolean {
  const a = Buffer.from(sign(value))
  const b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function replyButtonId(messageId: string, choice: string): string {
  const v = `${messageId}:${choice}`
  return `bauto:${v}:${sign(v)}`
}

export function parseReplyButtonId(id: string | null | undefined): { messageId: string; choice: string } | null {
  const m = /^bauto:([0-9a-f-]{36}):([a-z0-9_]{1,24}):([\w-]{16})$/.exec(id ?? '')
  if (!m || !verify(`${m[1]}:${m[2]}`, m[3])) return null
  return { messageId: m[1], choice: m[2] }
}

export function replyLinkToken(messageId: string): string {
  return `${messageId}.${sign(`link:${messageId}`)}`
}

export function parseReplyLinkToken(token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([\w-]{16})$/.exec(token)
  return m && verify(`link:${m[1]}`, m[2]) ? m[1] : null
}

export function publicLink(path: string): string {
  return `${getPublicAppUrl() || 'https://bino.casa'}${path}`
}

/** 019SMS rejects emoji and some symbols. */
export function toSmsText(s: string): string {
  return s
    .replace(/₪/g, /[\u05d0-\u05ea]/.test(s) ? 'ש"ח' : 'ILS')
    .replace(/[־–—]/g, '-')
    .replace(/[״“”]/g, '"')
    .replace(/[׳‘’]/g, "'")
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[^\n\x20-\x7E\u0590-\u05FF\u00c0-\u024f\u0400-\u04ff¡¿«»№]/g, '')
    .trim()
}

async function clientChannels(admin: SupabaseClient, clientId: string) {
  const { data } = await admin
    .from('clients')
    .select('whatsapp_phone_number_id, whatsapp_access_token, sms_sender_name')
    .eq('id', clientId)
    .maybeSingle()
  return (data ?? {}) as {
    whatsapp_phone_number_id?: string | null
    whatsapp_access_token?: string | null
    sms_sender_name?: string | null
  }
}

async function update(admin: SupabaseClient, id: string, patch: Record<string, unknown>) {
  await admin.from('automation_messages').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
}

async function sendSms(row: Pick<AutomationMessageRow, 'audience' | 'phone' | 'sms_body' | 'client_id'>, sender: string | null) {
  const send = row.audience === 'resident' ? sendResidentSMS : sendWorkerSMS
  return send(row.phone, row.sms_body, sender, row.client_id)
}

export async function isOptedOut(admin: SupabaseClient, clientId: string, phone: string): Promise<boolean> {
  const { data } = await admin
    .from('automation_opt_outs')
    .select('phone')
    .eq('client_id', clientId)
    .eq('phone', normalizePhone(phone))
    .maybeSingle()
  return Boolean(data)
}

export async function setOptOut(admin: SupabaseClient, clientId: string, phone: string, out: boolean) {
  const p = normalizePhone(phone)
  if (out) await admin.from('automation_opt_outs').upsert({ client_id: clientId, phone: p }, { onConflict: 'client_id,phone' })
  else await admin.from('automation_opt_outs').delete().eq('client_id', clientId).eq('phone', p)
}

/**
 * Send one automation message: WhatsApp first, SMS as fallback.
 * The dedupe key guarantees a single delivery per logical message.
 */
const audienceOf = (a: string) => (a === 'resident' ? 'resident' : a === 'worker' ? 'worker' : undefined)

function localizeMessage(out: OutboundLocale, input: AutomationMessageInput) {
  const tpl: AutomationTemplate = AUTOMATION_TEMPLATES[input.template]
  const params = input.params.map((p) => out.t(p))
  const body = out.locale !== 'he'
    ? out.t(tpl.body).replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '')
    : out.t(renderTemplate(input.template, input.params))
  return { params, body }
}

export async function sendAutomationMessage(admin: SupabaseClient, input: AutomationMessageInput): Promise<SendResult> {
  return withTenantScope(admin, input.clientId, () => deliver(admin, input))
}

async function deliver(admin: SupabaseClient, input: AutomationMessageInput): Promise<SendResult> {
  const phone = normalizePhone(input.phone.trim())
  if (!phone || phone.length < 9) return { ok: false, status: 'failed', error: 'מספר טלפון לא תקין' }
  const settings = await loadSettings(admin, input.clientId)
  if (settings.paused && !input.manual) return { ok: false, status: 'skipped', error: 'האוטומציה מושהית' }
  if (input.audience === 'resident' && (await isOptedOut(admin, input.clientId, phone))) {
    return { ok: false, status: 'skipped', error: 'הדייר ביקש להסיר את עצמו מהודעות' }
  }
  const bypass = input.manual || (input.urgent && input.audience !== 'resident')
  if (!bypass && !settings.demo && !isMessagingWindow()) {
    await enqueueJob(admin, {
      clientId: input.clientId,
      kind: 'send_message',
      dedupeKey: `msg:${input.dedupeKey}`,
      payload: input as unknown as Record<string, unknown>,
      runAt: nextMessagingWindow(),
    })
    return { ok: true, status: 'deferred' }
  }

  const id = randomUUID()
  const tpl: AutomationTemplate = AUTOMATION_TEMPLATES[input.template]
  const out = await outboundFor(admin, input.clientId, { phone, audience: audienceOf(input.audience) })
  const options: ReplyOption[] = (
    input.reply?.options ?? (input.reply ? (tpl.buttons ?? []).map((label, i) => ({ key: `o${i}`, label })) : [])
  ).map((o) => ({ ...o, label: out.t(o.label) }))
  const { params, body } = localizeMessage(out, input)
  let sms = toSmsText(input.smsBody ? out.t(input.smsBody) : body)
  const replyLink = input.reply && options.length ? publicLink(`/pay/reply/${replyLinkToken(id)}`) : null
  if (replyLink) sms += `\n${toSmsText(out.t(`למענה: ${replyLink}`))}`

  const { data: claimed, error } = await admin
    .from('automation_messages')
    .upsert(
      {
        id,
        client_id: input.clientId,
        dedupe_key: input.dedupeKey,
        phone,
        audience: input.audience,
        template: input.template,
        body,
        sms_body: sms,
        status: 'sending',
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        reply_kind: input.reply?.kind ?? null,
        reply_payload: input.reply ? { options, data: input.reply.payload ?? {} } : null,
        reply_expires_at: input.reply ? new Date(Date.now() + (input.reply.ttlHours ?? 72) * 3_600_000).toISOString() : null,
      },
      { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true }
    )
    .select('id')
  if (error) throw new Error(error.message)
  if (!claimed?.length) return { ok: true, status: 'duplicate' }

  if (settings.demo) {
    await update(admin, id, { channel: 'demo', status: 'sent' })
    return { ok: true, channel: 'demo', status: 'sent', messageId: id }
  }

  const ch = await clientChannels(admin, input.clientId)
  let waError: string | null = null
  if (ch.whatsapp_phone_number_id && ch.whatsapp_access_token) {
    const approved = await resolveTemplateName(input.template, ch.whatsapp_phone_number_id, ch.whatsapp_access_token)
    const templateButtons = Boolean(tpl.buttons?.length) && tpl.buttons!.length === options.length
    const res = await sendResidentTextOrTemplate(admin, {
      clientId: input.clientId,
      phone,
      textBody: body,
      templateName: approved ?? '',
      recipientLocale: out.locale,
      templateParams: params.map((p, i) => (replyLink && i === tpl.linkParam ? replyLink : p.replace(/\s+/g, ' ').trim().slice(0, 300) || '-')),
      creds: { phoneNumberId: ch.whatsapp_phone_number_id, accessToken: ch.whatsapp_access_token },
      persistOutbound: true,
      outboundSource: 'automation',
      ticketId: input.ticketId ?? null,
      strict: true,
      templateButtons,
      replyButtons: options.map((o) => ({ id: replyButtonId(id, o.key), title: o.label })),
    })
    if (res.sent) {
      await update(admin, id, { channel: 'whatsapp', status: 'sent', wa_message_id: res.waMessageId ?? null })
      return { ok: true, channel: 'whatsapp', status: 'sent', messageId: id }
    }
    waError = res.errorMessage ?? 'whatsapp_failed'
  }

  await update(admin, id, { channel: 'sms', last_error: waError })
  const ok = await sendSms({ audience: input.audience, phone, sms_body: sms, client_id: input.clientId }, ch.sms_sender_name ?? null)
  if (!ok) {
    // Release the key so a later attempt can retry.
    await admin.from('automation_messages').delete().eq('id', id)
    return { ok: false, status: 'failed', error: 'שליחת ההודעה נכשלה' }
  }
  await update(admin, id, { status: 'sent' })
  return { ok: true, channel: 'sms', status: 'sent', messageId: id }
}

export type WaStatus = { id?: string; status?: string; errors?: Array<{ title?: string; code?: number }> }

export function extractWaStatuses(payload: unknown): WaStatus[] {
  const out: WaStatus[] = []
  const entries = (payload as { entry?: Array<{ changes?: Array<{ value?: { statuses?: WaStatus[] } }> }> })?.entry ?? []
  for (const e of entries) for (const c of e.changes ?? []) for (const s of c.value?.statuses ?? []) out.push(s)
  return out
}

/** Track delivery and fall back to SMS once when WhatsApp reports a late failure. */
export async function handleWaStatuses(admin: SupabaseClient, statuses: WaStatus[]) {
  for (const s of statuses.slice(0, 20)) {
    if (!s.id) continue
    if (s.status === 'delivered' || s.status === 'read') {
      await admin
        .from('automation_messages')
        .update({ status: 'delivered', updated_at: new Date().toISOString() })
        .eq('wa_message_id', s.id)
        .eq('status', 'sent')
      continue
    }
    if (s.status !== 'failed') continue
    const { data } = await admin
      .from('automation_messages')
      .update({
        channel: 'sms',
        status: 'sending',
        last_error: s.errors?.[0]?.title ?? 'whatsapp_failed',
        updated_at: new Date().toISOString(),
      })
      .eq('wa_message_id', s.id)
      .eq('channel', 'whatsapp')
      .eq('status', 'sent')
      .select(MESSAGE_SELECT)
    const row = data?.[0] as AutomationMessageRow | undefined
    if (!row) continue
    const settings = await loadSettings(admin, row.client_id)
    if (settings.paused || settings.demo) {
      await update(admin, row.id, { status: 'failed' })
      continue
    }
    const ch = await clientChannels(admin, row.client_id)
    const ok = await sendSms(row, ch.sms_sender_name ?? null)
    await update(admin, row.id, { status: ok ? 'sent' : 'failed' })
  }
}

/** Ask a question inside an open WhatsApp session and remember the expected reply. */
export async function askInSession(
  admin: SupabaseClient,
  input: { clientId: string; phone: string; audience: 'resident' | 'worker' | 'vendor'; body: string; kind: string; data: Record<string, unknown>; options: ReplyOption[] }
): Promise<boolean> {
  const ch = await clientChannels(admin, input.clientId)
  if (!ch.whatsapp_phone_number_id || !ch.whatsapp_access_token) return false
  const id = randomUUID()
  const phone = normalizePhone(input.phone)
  const out = await outboundFor(admin, input.clientId, { phone, audience: audienceOf(input.audience) })
  input = { ...input, body: out.t(input.body), options: input.options.map((o) => ({ ...o, label: out.t(o.label) })) }
  const { error } = await admin.from('automation_messages').insert({
    id,
    client_id: input.clientId,
    dedupe_key: `ask:${id}`,
    phone,
    audience: input.audience,
    template: input.kind,
    body: input.body,
    sms_body: toSmsText(input.body),
    channel: 'whatsapp',
    status: 'sending',
    reply_kind: input.kind,
    reply_payload: { options: input.options, data: input.data },
    reply_expires_at: new Date(Date.now() + 24 * 3_600_000).toISOString(),
  })
  if (error) return false
  const res = await sendResidentTextOrTemplate(admin, {
    clientId: input.clientId,
    phone,
    textBody: input.body,
    recipientLocale: out.locale,
    templateName: '',
    templateParams: [],
    creds: { phoneNumberId: ch.whatsapp_phone_number_id, accessToken: ch.whatsapp_access_token },
    persistOutbound: true,
    outboundSource: 'automation',
    strict: true,
    replyButtons: input.options.map((o) => ({ id: replyButtonId(id, o.key), title: o.label })),
  })
  await update(admin, id, { status: res.sent ? 'sent' : 'failed', wa_message_id: res.waMessageId ?? null })
  return res.sent
}
