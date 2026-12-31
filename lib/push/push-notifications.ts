import type { SupabaseClient } from '@supabase/supabase-js'
import webpush from 'web-push'
import { isApnsConfigured, sendApnsNotification, type ApnsPayload } from '@/lib/push/apns'
import { listNativePushTokensForClient } from '@/lib/push/native-push-tokens'
import { ticketDetailPath } from '@/lib/tickets/ticket-deep-link'
import { outboundCopy } from '@/lib/i18n/outbound'
import { loadTenantLocale, managerLocaleForClient, pushDeviceLocales, workerUiLocale } from '@/lib/i18n/recipient-locale'
import type { AppLocale } from '@/lib/i18n/locales'
import { formatTime } from '@/lib/i18n/format'

function initWebPush() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (!publicKey || !privateKey) return false
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:support@bino.app'
  webpush.setVapidDetails(subject, publicKey, privateKey)
  return true
}

type PushRow = { id?: string; subscription: unknown }
type Copy = { title: string; body: string }
type Compose = (t: (text: string) => string) => Copy

const compose = (fn: Compose, locale: AppLocale): Copy => fn((text) => outboundCopy(locale, text))

async function sendPushPayload(
  rows: PushRow[],
  payload: string | ((row: PushRow) => string),
  onExpired?: (row: PushRow) => Promise<void>
): Promise<void> {
  await Promise.allSettled(
    rows.map(async (row) => {
      const sub = row.subscription
      if (!sub || typeof sub !== 'object') return
      try {
        const data = typeof payload === 'string' ? payload : payload(row)
        await webpush.sendNotification(sub as webpush.PushSubscription, data, { TTL: 86400 })
      } catch (e) {
        const status =
          e && typeof e === 'object' && 'statusCode' in e
            ? (e as { statusCode?: number }).statusCode
            : undefined
        if (status === 404 || status === 410) {
          await onExpired?.(row)
        }
      }
    })
  )
}

/** Fan out to every device of a tenant, each in its owner's language. */
async function sendPerDevice(
  admin: SupabaseClient,
  clientId: string,
  table: 'push_subscriptions' | 'worker_push_subscriptions',
  rows: PushRow[],
  fallback: AppLocale,
  fn: Compose,
  extra: Record<string, unknown>
) {
  if (!rows.length) return
  const locales = await pushDeviceLocales(admin, clientId, table)
  await sendPushPayload(
    rows,
    (row) => JSON.stringify({ ...compose(fn, (row.id && locales.get(row.id)) || fallback), ...extra }),
    async (row) => {
      if (row.id) await admin.from(table).delete().eq('id', row.id)
    }
  )
}

async function sendApnsPayloadToClient(
  admin: SupabaseClient,
  clientId: string,
  fallback: AppLocale,
  fn: Compose,
  extra: Omit<ApnsPayload, 'title' | 'body'>
): Promise<void> {
  if (!isApnsConfigured()) return
  const rows = await listNativePushTokensForClient(admin, clientId)
  if (!rows.length) return
  const locales = await pushDeviceLocales(admin, clientId, 'native_push_tokens')

  await Promise.allSettled(
    rows.map(async (row) => {
      const payload = { ...compose(fn, (row.id && locales.get(row.id)) || fallback), ...extra }
      const result = await sendApnsNotification(row.device_token, payload, row.environment)
      if (!result.ok && result.expired && row.id) {
        await admin.from('native_push_tokens').delete().eq('id', row.id)
      }
    })
  )
}

type NewTicketPushOpts = {
  ticketNumber?: number | null
  ticketId?: string | null
}

function managerTicketUrl(opts?: NewTicketPushOpts): string {
  const id = typeof opts?.ticketId === 'string' ? opts.ticketId.trim() : ''
  if (id) return ticketDetailPath(id)
  return '/tickets'
}

function buildNewTicketPushTitle(clientName: string, ticketLabel: string): string {
  const name = clientName.trim()
  if (ticketLabel && name) return `טיקט חדש ${ticketLabel} · ${name}`
  if (ticketLabel) return `טיקט חדש ${ticketLabel}`
  if (name) return `טיקט חדש · ${name}`
  return 'טיקט חדש נפתח'
}

/**
 * Notify everyone who installed the PWA and enabled push when a new ticket opens
 * (dashboard managers + subscribed field workers for THIS client_id only).
 */
export async function notifyNewTicketPush(
  admin: SupabaseClient,
  clientId: string,
  description: string | null,
  opts?: NewTicketPushOpts
): Promise<void> {
  const vapidOk = initWebPush()
  const apnsOk = isApnsConfigured()
  if (!vapidOk && !apnsOk) return

  const ticketLabel =
    typeof opts?.ticketNumber === 'number' && opts.ticketNumber > 0
      ? `#${opts.ticketNumber}`
      : ''

  const { data: clientRow } = await admin
    .from('clients')
    .select('name')
    .eq('id', clientId)
    .maybeSingle()
  const clientName =
    clientRow && typeof (clientRow as { name?: unknown }).name === 'string'
      ? String((clientRow as { name: string }).name)
      : ''

  const managerLang = await managerLocaleForClient(admin, clientId)
  const copy: Compose = (t) => ({
    title: t(buildNewTicketPushTitle(clientName, ticketLabel)),
    body: (description === 'ללא פירוט' ? t(description) : (description || '').trim().slice(0, 60)) || t('תקלה חדשה'),
  })
  const tag =
    typeof opts?.ticketNumber === 'number' && opts.ticketNumber > 0
      ? `new-ticket-${clientId}-${opts.ticketNumber}`
      : `new-ticket-${clientId}`
  const managerUrl = managerTicketUrl(opts)

  if (vapidOk) {
    const [managerRes, workerRes] = await Promise.all([
      admin.from('push_subscriptions').select('id, subscription').eq('client_id', clientId),
      admin.from('worker_push_subscriptions').select('id, subscription').eq('client_id', clientId),
    ])

    const managerRows = managerRes.error ? [] : managerRes.data || []
    const workerRows = workerRes.error ? [] : workerRes.data || []

    await sendPerDevice(admin, clientId, 'push_subscriptions', managerRows, managerLang, copy, { url: managerUrl, tag, badge: 1 })
    await sendPerDevice(admin, clientId, 'worker_push_subscriptions', workerRows, managerLang, copy, {
      url: '/worker',
      tag: `worker-${tag}`,
      badge: 1,
    })
  }

  if (apnsOk) {
    try {
      await sendApnsPayloadToClient(admin, clientId, managerLang, copy, { url: managerUrl, badge: 1, tag })
    } catch {
      // APNs is additive. VAPID already sent; never fail ticket create.
    }
  }
}

/**
 * Manager-only push: resident asked for a human — open the WhatsApp thread.
 * Does not notify field workers.
 */
export async function notifyManagerWhatsAppHandoffPush(
  admin: SupabaseClient,
  clientId: string,
  body: string,
  inboxPath: string
): Promise<void> {
  const vapidOk = initWebPush()
  const apnsOk = isApnsConfigured()
  if (!vapidOk && !apnsOk) return

  const { data: clientRow } = await admin
    .from('clients')
    .select('name')
    .eq('id', clientId)
    .maybeSingle()
  const clientName =
    clientRow && typeof (clientRow as { name?: unknown }).name === 'string'
      ? String((clientRow as { name: string }).name).trim()
      : ''

  const managerLang = await managerLocaleForClient(admin, clientId)
  const copy: Compose = (t) => ({
    title: t(clientName ? `דייר מחכה · ${clientName}` : 'דייר מחכה לתשובה'),
    body: t(body.trim()).slice(0, 80) || t('פתחו את השיחה בוואטסאפ'),
  })
  const url = inboxPath.startsWith('/') ? inboxPath : `/${inboxPath}`
  const tag = `wa-handoff-${clientId}`

  if (vapidOk) {
    const { data: managerRows, error } = await admin
      .from('push_subscriptions')
      .select('id, subscription')
      .eq('client_id', clientId)
    if (!error && managerRows?.length) {
      await sendPerDevice(admin, clientId, 'push_subscriptions', managerRows, managerLang, copy, { url, tag, badge: 1 })
    }
  }

  if (apnsOk) await sendApnsPayloadToClient(admin, clientId, managerLang, copy, { url, badge: 1, tag })
}

/** Notify field worker when a ticket is assigned to them. */
export async function notifyWorkerAssignedPush(
  admin: SupabaseClient,
  workerId: string,
  clientId: string,
  ticketNumber: number,
  description: string | null,
  ticketId?: string
): Promise<void> {
  if (!initWebPush()) return

  const { data: rows, error } = await admin
    .from('worker_push_subscriptions')
    .select('id, subscription')
    .eq('worker_id', workerId)
    .eq('client_id', clientId)

  if (error || !rows?.length) return

  const { count: openCount } = await admin
    .from('tickets')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('assigned_worker_id', workerId)
    .is('deleted_at', null)
    .neq('status', 'CLOSED')

  const badge = typeof openCount === 'number' && openCount > 0 ? openCount : 1
  const workerLang = await workerUiLocale(admin, workerId, clientId)
  const title = outboundCopy(workerLang, `תקלה #${ticketNumber} שויכה אליך`)
  const body = (description || '').trim().slice(0, 60) || outboundCopy(workerLang, 'תקלה חדשה')
  const payload = JSON.stringify({
    title,
    body,
    url: '/worker',
    badge,
    tag: ticketId ? `worker-assign-${ticketId}` : `worker-assign-${ticketNumber}`,
  })
  await sendPushPayload(rows, payload, async (row) => {
    if (row.id) {
      await admin.from('worker_push_subscriptions').delete().eq('id', row.id)
    } else {
      await admin
        .from('worker_push_subscriptions')
        .delete()
        .eq('worker_id', workerId)
        .eq('client_id', clientId)
    }
  })
}

/** Remind worker to clock out if shift open too long. */
export async function notifyWorkerOpenShiftReminderPush(
  admin: SupabaseClient,
  workerId: string,
  clientId: string,
  startedAt: string
): Promise<void> {
  if (!initWebPush()) return

  const { data: rows, error } = await admin
    .from('worker_push_subscriptions')
    .select('id, subscription')
    .eq('worker_id', workerId)
    .eq('client_id', clientId)

  if (error || !rows?.length) return

  const workerLang = await workerUiLocale(admin, workerId, clientId)
  const { config } = await loadTenantLocale(admin, clientId)
  const started = formatTime(startedAt, workerLang, {
    hour: '2-digit',
    minute: '2-digit',
    ...(config.country === 'IL' ? {} : { timeZone: config.timezone }),
  })
  const payload = JSON.stringify({
    title: outboundCopy(workerLang, 'שכחת לצאת?'),
    body: outboundCopy(workerLang, `נראה שאתה עדיין רשום בעבודה מ-${started}. הצמד את הטלפון למדבקה ביציאה.`),
    url: '/worker',
    tag: `open-shift-${workerId}`,
  })
  await sendPushPayload(rows, payload, async (row) => {
    if (row.id) {
      await admin.from('worker_push_subscriptions').delete().eq('id', row.id)
    }
  })
}

/** Manager-only digest of new automation exceptions. */
export async function notifyAutomationExceptionsPush(admin: SupabaseClient, clientId: string, count: number, first: string) {
  const vapidOk = initWebPush()
  const apnsOk = isApnsConfigured()
  if (!vapidOk && !apnsOk) return
  const managerLang = await managerLocaleForClient(admin, clientId)
  const copy: Compose = (t) => ({
    title: t(count === 1 ? 'פריט אחד מחכה לאישורך' : `${count} פריטים מחכים לאישורך`),
    body: t(first.trim()).slice(0, 80) || t('פתחו את מרכז האוטומציה'),
  })
  const url = '/automation'
  const tag = `automation-${clientId}`
  if (vapidOk) {
    const { data: rows, error } = await admin.from('push_subscriptions').select('id, subscription').eq('client_id', clientId)
    if (!error && rows?.length) await sendPerDevice(admin, clientId, 'push_subscriptions', rows, managerLang, copy, { url, tag, badge: count })
  }
  if (apnsOk) await sendApnsPayloadToClient(admin, clientId, managerLang, copy, { url, badge: count, tag })
}
