import type { SupabaseClient } from '@supabase/supabase-js'
import webpush from 'web-push'
import { isApnsConfigured, sendApnsNotification, type ApnsPayload } from '@/lib/push/apns'
import { listNativePushTokensForClient } from '@/lib/push/native-push-tokens'
import { ticketDetailPath } from '@/lib/tickets/ticket-deep-link'

function initWebPush() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (!publicKey || !privateKey) return false
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:support@bino.app'
  webpush.setVapidDetails(subject, publicKey, privateKey)
  return true
}

async function sendPushPayload(
  rows: { id?: string; subscription: unknown }[],
  payload: string,
  onExpired?: (row: { id?: string; subscription: unknown }) => Promise<void>
): Promise<void> {
  await Promise.allSettled(
    rows.map(async (row) => {
      const sub = row.subscription
      if (!sub || typeof sub !== 'object') return
      try {
        await webpush.sendNotification(sub as webpush.PushSubscription, payload, { TTL: 86400 })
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

async function sendApnsPayloadToClient(
  admin: SupabaseClient,
  clientId: string,
  payload: ApnsPayload
): Promise<void> {
  if (!isApnsConfigured()) return
  const rows = await listNativePushTokensForClient(admin, clientId)
  if (!rows.length) return

  await Promise.allSettled(
    rows.map(async (row) => {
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

  const title = buildNewTicketPushTitle(clientName, ticketLabel)
  const body = (description || '').trim().slice(0, 60) || 'תקלה חדשה'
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

    if (managerRows.length) {
      const payload = JSON.stringify({
        title,
        body,
        url: managerUrl,
        tag,
        badge: 1,
      })
      await sendPushPayload(managerRows, payload, async (row) => {
        if (row.id) {
          await admin.from('push_subscriptions').delete().eq('id', row.id)
        }
      })
    }

    if (workerRows.length) {
      const payload = JSON.stringify({
        title,
        body,
        url: '/worker',
        tag: `worker-${tag}`,
        badge: 1,
      })
      await sendPushPayload(workerRows, payload, async (row) => {
        if (row.id) {
          await admin.from('worker_push_subscriptions').delete().eq('id', row.id)
        }
      })
    }
  }

  if (apnsOk) {
    try {
      await sendApnsPayloadToClient(admin, clientId, {
        title,
        body,
        url: managerUrl,
        badge: 1,
        tag,
      })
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

  const title = clientName ? `דייר מחכה · ${clientName}` : 'דייר מחכה לתשובה'
  const url = inboxPath.startsWith('/') ? inboxPath : `/${inboxPath}`
  const truncated = body.trim().slice(0, 80) || 'פתחו את השיחה בוואטסאפ'

  if (vapidOk) {
    const { data: managerRows, error } = await admin
      .from('push_subscriptions')
      .select('id, subscription')
      .eq('client_id', clientId)

    if (!error && managerRows?.length) {
      const payload = JSON.stringify({
        title,
        body: truncated,
        url,
        tag: `wa-handoff-${clientId}`,
        badge: 1,
      })
      await sendPushPayload(managerRows, payload, async (row) => {
        if (row.id) {
          await admin.from('push_subscriptions').delete().eq('id', row.id)
        }
      })
    }
  }

  if (apnsOk) {
    await sendApnsPayloadToClient(admin, clientId, {
      title,
      body: truncated,
      url,
      badge: 1,
      tag: `wa-handoff-${clientId}`,
    })
  }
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
  const title = `תקלה #${ticketNumber} שויכה אליך`
  const body = (description || '').trim().slice(0, 60) || 'תקלה חדשה'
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

  const started = new Date(startedAt).toLocaleTimeString('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
  })
  const payload = JSON.stringify({
    title: 'שכחת לצאת?',
    body: `נראה שאתה עדיין רשום בעבודה מ-${started}. הצמד את הטלפון למדבקה ביציאה.`,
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
  const title = count === 1 ? 'פריט אחד מחכה לאישורך' : `${count} פריטים מחכים לאישורך`
  const body = first.trim().slice(0, 80) || 'פתחו את מרכז האוטומציה'
  const url = '/automation'
  const tag = `automation-${clientId}`
  if (vapidOk) {
    const { data: rows, error } = await admin.from('push_subscriptions').select('id, subscription').eq('client_id', clientId)
    if (!error && rows?.length) {
      await sendPushPayload(rows, JSON.stringify({ title, body, url, tag, badge: count }), async (row) => {
        if (row.id) await admin.from('push_subscriptions').delete().eq('id', row.id)
      })
    }
  }
  if (apnsOk) await sendApnsPayloadToClient(admin, clientId, { title, body, url, badge: count, tag })
}
