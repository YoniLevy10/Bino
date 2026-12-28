import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { assignTicketToWorker } from '@/lib/assign-ticket-worker'
import { notifyWorkerAssignedPush } from '@/lib/push/push-notifications'
import { matchTicketTopic } from '@/lib/recommendations/topic-keywords'
import { runAfterResponse } from '@/lib/run-after-response'
import { getWorkerPortalUrl } from '@/lib/shared/public-app-url'
import { collectWorkerPhones } from '@/lib/worker/worker-phones'
import { money } from '@/lib/automation/charge-notify'
import {
  acceptMinutes,
  followupHours,
  isUnusualQuote,
  PROFILE_SELECT,
  rankVendors,
  rankWorkers,
  type HistoryTicket,
  type Vendor,
  type WorkerProfile,
} from '@/lib/automation/dispatch-ranking'
import { enqueueJob, runJobNow } from '@/lib/automation/jobs'
import { publicLink, sendAutomationMessage } from '@/lib/automation/messaging'
import { decideAutomation, policyConfig, type AutomationPolicy } from '@/lib/automation/policy'
import { formatIsraelSlot, isMessagingWindow, israelParts, nextMessagingWindow } from '@/lib/automation/schedule'
import { loadActivePolicies, loadSettings, openException, recordActivity, releaseActivity, resolveExceptionsFor } from '@/lib/automation/store'

export type TicketLite = {
  id: string
  project_id: string | null
  ticket_number: number
  description: string | null
  assigned_worker_id: string | null
  status: string
  priority: string | null
  updated_at: string
  created_at: string
  closed_at: string | null
  scope: string | null
  reporter_phone: string | null
  normalized_phone: string | null
}

const TICKET_SELECT =
  'id, project_id, ticket_number, description, assigned_worker_id, status, priority, updated_at, created_at, closed_at, scope, reporter_phone, normalized_phone'

export type Dispatch = {
  id: string
  client_id: string
  ticket_id: string
  worker_id: string | null
  professional_id: string | null
  attempt: number
  status: string
  respond_by: string | null
  token_expires_at: string | null
  created_at: string
}
const DISPATCH_SELECT = 'id, client_id, ticket_id, worker_id, professional_id, attempt, status, respond_by, token_expires_at, created_at'

const OPEN_STATUSES = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_PARTS', 'SITE_TOUR', 'PROFESSIONAL_ESCORT', 'REOPENED']

export async function loadTicket(admin: SupabaseClient, clientId: string, ticketId: string): Promise<TicketLite | null> {
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
    .eq('id', ticketId)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .maybeSingle()
  return (data as TicketLite | null) ?? null
}

async function buildingOf(admin: SupabaseClient, clientId: string, projectId: string | null) {
  if (!projectId) return { name: 'ללא שם בניין', address: null as string | null, defaultWorker: null as string | null, sla: null as number | null }
  const { data } = await admin.from('projects').select('name, address, assigned_worker_id, sla_hours').eq('id', projectId).eq('client_id', clientId).maybeSingle()
  return {
    name: (data?.name as string | null) || 'ללא שם בניין',
    address: (data?.address as string | null) ?? null,
    defaultWorker: (data?.assigned_worker_id as string | null) ?? null,
    sla: (data?.sla_hours as number | null) ?? null,
  }
}

type Contact = { id: string; full_name: string; phone: string | null; portal: string | null; push: boolean }

async function workerContact(admin: SupabaseClient, clientId: string, workerId: string): Promise<Contact | null> {
  const { data: w } = await admin
    .from('workers')
    .select('id, full_name, phone, extra_phones, access_token, notify_sms, notify_whatsapp, notify_push')
    .eq('id', workerId)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!w) return null
  const reachable = w.notify_sms !== false || w.notify_whatsapp !== false
  return {
    id: w.id as string,
    full_name: w.full_name as string,
    phone: reachable ? (collectWorkerPhones(w)[0] ?? null) : null,
    portal: w.access_token ? getWorkerPortalUrl(w.access_token as string) : null,
    push: w.notify_push !== false,
  }
}

async function vendorContact(admin: SupabaseClient, clientId: string, id: string): Promise<Contact | null> {
  const { data: v } = await admin
    .from('professionals')
    .select('id, full_name, phone, extra_phones, is_active')
    .eq('id', id)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!v || v.is_active === false) return null
  return { id: v.id as string, full_name: v.full_name as string, phone: collectWorkerPhones(v)[0] ?? null, portal: null, push: false }
}

function reporterPhone(t: TicketLite) {
  return (t.normalized_phone || t.reporter_phone || '').trim() || null
}

async function log(admin: SupabaseClient, ticketId: string, action: string, notes: string, meta: Record<string, unknown> = {}) {
  await admin.from('ticket_logs').insert({ ticket_id: ticketId, action_type: action, notes, created_by: 'system', meta: { automation: true, ...meta } })
}

async function dispatchesFor(admin: SupabaseClient, clientId: string, ticketId: string): Promise<Dispatch[]> {
  const { data } = await admin.from('ticket_dispatches').select(DISPATCH_SELECT).eq('client_id', clientId).eq('ticket_id', ticketId).order('created_at').limit(20)
  return (data ?? []) as Dispatch[]
}

export async function rankWorkersForTicket(admin: SupabaseClient, clientId: string, t: TicketLite, exclude = new Set<string>()) {
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString()
  const [workers, profiles, history, open, building] = await Promise.all([
    admin.from('workers').select('id, full_name').eq('client_id', clientId).eq('is_active', true).is('deleted_at', null).limit(100),
    admin.from('worker_dispatch_profiles').select(PROFILE_SELECT).eq('client_id', clientId).limit(200),
    admin
      .from('tickets')
      .select('project_id, description, assigned_worker_id, status, created_at, closed_at')
      .eq('client_id', clientId)
      .is('deleted_at', null)
      .not('assigned_worker_id', 'is', null)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(400),
    admin
      .from('tickets')
      .select('assigned_worker_id')
      .eq('client_id', clientId)
      .is('deleted_at', null)
      .not('assigned_worker_id', 'is', null)
      .in('status', OPEN_STATUSES)
      .limit(1000),
    buildingOf(admin, clientId, t.project_id),
  ])
  const load = new Map<string, number>()
  for (const o of open.data ?? []) load.set(o.assigned_worker_id as string, (load.get(o.assigned_worker_id as string) ?? 0) + 1)
  return rankWorkers({
    ticket: t,
    workers: (workers.data ?? []) as Array<{ id: string; full_name: string }>,
    profiles: new Map(((profiles.data ?? []) as WorkerProfile[]).map((p) => [p.worker_id, p])),
    history: (history.data ?? []) as HistoryTicket[],
    openLoad: load,
    defaultWorkerId: building.defaultWorker,
    exclude,
  })
}

async function rankVendorsForTicket(admin: SupabaseClient, clientId: string, t: TicketLite, exclude = new Set<string>()) {
  const [vendors, past] = await Promise.all([
    admin
      .from('professionals')
      .select('id, full_name, trade, personal_rating, use_count, phone, extra_phones')
      .eq('client_id', clientId)
      .eq('is_active', true)
      .is('deleted_at', null)
      .limit(200),
    admin
      .from('ticket_dispatches')
      .select('professional_id, status')
      .eq('client_id', clientId)
      .not('professional_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(300),
  ])
  const history = new Map<string, { completed: number; declined: number }>()
  for (const d of past.data ?? []) {
    const h = history.get(d.professional_id as string) ?? { completed: 0, declined: 0 }
    if (d.status === 'completed') h.completed++
    if (d.status === 'declined' || d.status === 'expired') h.declined++
    history.set(d.professional_id as string, h)
  }
  const list = (vendors.data ?? []).filter((v) => collectWorkerPhones(v).length > 0) as unknown as Vendor[]
  return rankVendors({ description: t.description, vendors: list, history, exclude })
}

function respondBy(policy: AutomationPolicy, t: TicketLite): Date {
  const start = t.priority === 'URGENT' || isMessagingWindow() ? new Date() : nextMessagingWindow()
  return new Date(start.getTime() + acceptMinutes(policyConfig(policy).accept_minutes, t.priority) * 60_000)
}

async function scheduleExpiry(admin: SupabaseClient, d: Pick<Dispatch, 'id' | 'client_id'>, at: Date) {
  await enqueueJob(admin, { clientId: d.client_id, kind: 'dispatch_timeout', dedupeKey: `dispatch_timeout:${d.id}`, payload: { dispatch_id: d.id }, runAt: at })
}

export async function applyTicketAssignment(
  admin: SupabaseClient,
  clientId: string,
  ticketId: string,
  workerId: string,
  reason: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status !== 'NEW' || t.assigned_worker_id) return { ok: false, error: 'התקלה כבר טופלה' }
  const worker = await workerContact(admin, clientId, workerId)
  if (!worker) return { ok: false, error: 'העובד לא נמצא' }
  const previous = await dispatchesFor(admin, clientId, t.id)
  const attempt = previous.length + 1

  const key = `ticket_assign:${t.id}:${attempt}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_assign',
    dedupeKey: key,
    summary: `תקלה #${t.ticket_number} שויכה ל${worker.full_name}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'התקלה כבר שויכה' }

  const building = await buildingOf(admin, clientId, t.project_id)
  const res = await assignTicketToWorker(admin, {
    ticketId: t.id,
    workerId,
    clientId,
    ticketNumber: t.ticket_number,
    description: t.description,
    buildingName: building.name,
    logNotes: `${actorUserId ? 'שיוך באישור מנהל' : 'שיוך אוטומטי'} ל${worker.full_name}: ${reason}`,
    skipNotifications: true,
  })
  if (!res.ok) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: res.error }
  }

  const { policies, settings } = await loadActivePolicies(admin, clientId)
  const by = respondBy(policies.ticket_assign, t)
  const { data: d } = await admin
    .from('ticket_dispatches')
    .insert({ client_id: clientId, ticket_id: t.id, worker_id: workerId, attempt, reason, respond_by: by.toISOString() })
    .select('id, client_id')
    .single()
  if (!d) return { ok: true }
  if (worker.push && !settings.demo) {
    await notifyWorkerAssignedPush(admin, workerId, clientId, t.ticket_number, t.description, t.id).catch(() => undefined)
  }
  if (worker.phone) {
    const desc = (t.description || 'ללא תיאור').slice(0, 160)
    await sendAutomationMessage(admin, {
      clientId,
      dedupeKey: `dispatch:${d.id}`,
      phone: worker.phone,
      audience: 'worker',
      template: 'worker_offer',
      params: [`#${t.ticket_number}`, building.name, desc],
      smsBody: `שויכה אליך תקלה #${t.ticket_number} ב${building.name}: ${desc}${worker.portal ? `\nהאזור האישי: ${worker.portal}` : ''}`,
      entityType: 'ticket',
      entityId: t.id,
      ticketId: t.id,
      urgent: t.priority === 'URGENT',
      manual: Boolean(actorUserId),
      reply: {
        kind: 'dispatch',
        payload: { dispatch_id: d.id },
        options: [
          { key: 'accept', label: 'לוקח' },
          { key: 'decline', label: 'לא יכול' },
        ],
        ttlHours: 48,
      },
    })
  }
  await scheduleExpiry(admin, d as Dispatch, by)
  return { ok: true }
}

export function hashVendorToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export async function applyVendorDispatch(
  admin: SupabaseClient,
  clientId: string,
  ticketId: string,
  professionalId: string,
  reason: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status !== 'NEW' || t.assigned_worker_id) return { ok: false, error: 'התקלה כבר טופלה' }
  const vendor = await vendorContact(admin, clientId, professionalId)
  if (!vendor?.phone) return { ok: false, error: 'לספק אין מספר טלפון' }
  const previous = await dispatchesFor(admin, clientId, t.id)
  const attempt = previous.length + 1
  const key = `ticket_vendor:${t.id}:${attempt}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_vendor',
    dedupeKey: key,
    summary: `תקלה #${t.ticket_number} הועברה לספק ${vendor.full_name}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'התקלה כבר הועברה' }

  const { policies } = await loadActivePolicies(admin, clientId)
  const token = randomBytes(24).toString('base64url')
  const by = respondBy(policies.ticket_vendor, t)
  const { data: d, error } = await admin
    .from('ticket_dispatches')
    .insert({
      client_id: clientId,
      ticket_id: t.id,
      professional_id: professionalId,
      attempt,
      reason,
      token_hash: hashVendorToken(token),
      token_expires_at: new Date(Date.now() + 21 * 86_400_000).toISOString(),
      respond_by: by.toISOString(),
    })
    .select('id, client_id')
    .single()
  if (error || !d) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: 'שמירת ההעברה נכשלה' }
  }
  const { data: moved } = await admin
    .from('tickets')
    .update({ status: 'PROFESSIONAL_ESCORT', updated_at: new Date().toISOString() })
    .eq('id', t.id)
    .eq('client_id', clientId)
    .eq('status', 'NEW')
    .is('assigned_worker_id', null)
    .select('id')
  if (!moved?.length) {
    await admin.from('ticket_dispatches').update({ status: 'cancelled' }).eq('id', d.id)
    return { ok: false, error: 'התקלה כבר טופלה' }
  }
  const building = await buildingOf(admin, clientId, t.project_id)
  const sent = await sendAutomationMessage(admin, {
    clientId,
    dedupeKey: `dispatch:${d.id}`,
    phone: vendor.phone,
    audience: 'vendor',
    template: 'vendor_offer',
    params: [`#${t.ticket_number}`, building.name, publicLink(`/pay/vendor/${token}`)],
    entityType: 'ticket',
    entityId: t.id,
    ticketId: t.id,
    urgent: t.priority === 'URGENT',
    manual: Boolean(actorUserId),
  })
  if (!sent.ok) {
    await admin.from('ticket_dispatches').update({ status: 'expired', responded_at: new Date().toISOString() }).eq('id', d.id)
    await admin.from('tickets').update({ status: 'NEW', updated_at: new Date().toISOString() }).eq('id', t.id).eq('client_id', clientId)
    return { ok: false, error: sent.error ?? 'שליחת הפנייה נכשלה' }
  }
  await log(admin, t.id, 'FORWARDED_TO_PROFESSIONAL', `הועבר אוטומטית ל${vendor.full_name}: ${reason}`, {
    professional_id: professionalId,
    professional_name: vendor.full_name,
  })
  const { data: pro } = await admin.from('professionals').select('use_count').eq('id', professionalId).eq('client_id', clientId).maybeSingle()
  await admin
    .from('professionals')
    .update({ use_count: Number(pro?.use_count ?? 0) + 1, last_contacted_at: new Date().toISOString() })
    .eq('id', professionalId)
    .eq('client_id', clientId)
  await scheduleExpiry(admin, d as Dispatch, by)
  return { ok: true }
}

/** Offer a ticket to the next suitable worker or vendor, or hand it to the manager. */
export async function dispatchTicket(admin: SupabaseClient, clientId: string, ticketId: string): Promise<boolean> {
  const { policies } = await loadActivePolicies(admin, clientId)
  const assign = policies.ticket_assign
  const vendorPolicy = policies.ticket_vendor
  if (assign.mode === 'off' && vendorPolicy.mode === 'off') return false
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status !== 'NEW' || t.assigned_worker_id || !t.project_id || t.scope === 'private') return false

  const previous = await dispatchesFor(admin, clientId, t.id)
  if (previous.some((d) => d.status === 'offered' || d.status === 'accepted')) return false
  const tried = new Set(previous.map((d) => (d.worker_id ?? d.professional_id) as string))
  const maxAttempts = policyConfig(assign.mode !== 'off' ? assign : vendorPolicy).max_attempts
  const round = previous.length

  const escalate = async (detail: string, payload: Record<string, unknown> = {}) =>
    openException(admin, {
      clientId,
      projectId: t.project_id,
      kind: 'ticket_assign',
      dedupeKey: round ? `ticket_assign:${t.id}:${round}` : `ticket_assign:${t.id}`,
      title: `שיוך תקלה #${t.ticket_number}`,
      detail,
      entityType: 'ticket',
      entityId: t.id,
      payload,
    })

  if (round >= maxAttempts) return escalate(`אף אחד לא לקח את התקלה אחרי ${round} ניסיונות. ${(t.description ?? '').slice(0, 150)}`)

  const workers = assign.mode !== 'off' ? await rankWorkersForTicket(admin, clientId, t, tried) : []
  const best = workers[0]
  if (best) {
    if (decideAutomation(assign, { confident: best.confident }) === 'execute') {
      const res = await applyTicketAssignment(admin, clientId, t.id, best.workerId, best.reason)
      if (res.ok) return true
    }
    return escalate(`מומלץ: ${best.name} · ${best.reason}`, { worker_id: best.workerId, reason: best.reason })
  }

  if (vendorPolicy.mode !== 'off') {
    const vendor = (await rankVendorsForTicket(admin, clientId, t, tried))[0]
    if (vendor) {
      if (decideAutomation(vendorPolicy, { confident: true }) === 'execute') {
        const res = await applyVendorDispatch(admin, clientId, t.id, vendor.id, vendor.reason)
        if (res.ok) return true
      }
      return openException(admin, {
        clientId,
        projectId: t.project_id,
        kind: 'ticket_vendor',
        dedupeKey: `ticket_vendor:${t.id}:${round}`,
        title: `להעביר את תקלה #${t.ticket_number} לספק?`,
        detail: `מומלץ: ${vendor.full_name} · ${vendor.reason}`,
        entityType: 'ticket',
        entityId: t.id,
        payload: { professional_id: vendor.id, reason: vendor.reason },
      })
    }
  }
  return escalate(`לא נמצא עובד או ספק מתאים. ${(t.description ?? '').slice(0, 150)}`)
}

/** Called while a ticket is created. Returns null when automation is not in charge. */
export async function dispatchOnOpen(admin: SupabaseClient, clientId: string, ticketId: string) {
  const { data } = await admin.from('automation_policies').select('mode').eq('client_id', clientId).eq('action', 'ticket_assign').maybeSingle()
  if (!data || data.mode === 'off') return null
  if ((await loadSettings(admin, clientId)).paused) return null
  await runAfterResponse(
    'automation-dispatch',
    async () => {
      await runJobNow(admin, clientId, `ticket_opened:${ticketId}`, {
        ticket_opened: async (a, job) => {
          await dispatchTicket(a, job.client_id, ticketId)
        },
      })
    },
    { clientId }
  )
  return { assigned: false }
}

export async function runTicketAssignment(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const now = Date.now()
  const { data } = await admin
    .from('tickets')
    .select('id, scope')
    .eq('client_id', clientId)
    .eq('status', 'NEW')
    .is('assigned_worker_id', null)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .not('project_id', 'is', null)
    .gte('created_at', new Date(now - 3 * 86_400_000).toISOString())
    .lte('created_at', new Date(now - 5 * 60_000).toISOString())
    .order('created_at')
    .limit(30)
  const ids = (data ?? []).filter((t) => t.scope !== 'private').map((t) => t.id as string)
  if (!ids.length) return 0
  const [ex, ds] = await Promise.all([
    admin.from('automation_exceptions').select('entity_id').eq('client_id', clientId).eq('entity_type', 'ticket').in('kind', ['ticket_assign', 'ticket_vendor']).in('entity_id', ids),
    admin.from('ticket_dispatches').select('ticket_id').eq('client_id', clientId).in('ticket_id', ids),
  ])
  const seen = new Set([...(ex.data ?? []).map((r) => r.entity_id as string), ...(ds.data ?? []).map((r) => r.ticket_id as string)])
  let handled = 0
  for (const id of ids) if (!seen.has(id) && (await dispatchTicket(admin, clientId, id))) handled++
  return handled
}

async function loadDispatch(admin: SupabaseClient, clientId: string, id: string) {
  const { data } = await admin.from('ticket_dispatches').select(DISPATCH_SELECT).eq('id', id).eq('client_id', clientId).maybeSingle()
  return (data as Dispatch | null) ?? null
}

function stillHolds(d: Dispatch, t: TicketLite) {
  if (t.status === 'CLOSED') return false
  return d.worker_id ? t.assigned_worker_id === d.worker_id : t.status === 'PROFESSIONAL_ESCORT' && !t.assigned_worker_id
}

/** Accept, decline or expire an offer. A refused offer moves to the next candidate. */
export async function respondToDispatch(
  admin: SupabaseClient,
  clientId: string,
  dispatchId: string,
  outcome: 'accepted' | 'declined' | 'expired'
): Promise<{ ok: boolean; message: string }> {
  const d = await loadDispatch(admin, clientId, dispatchId)
  if (!d || d.status !== 'offered') return { ok: false, message: 'הפנייה הזו כבר לא פעילה.' }
  const t = await loadTicket(admin, clientId, d.ticket_id)
  if (!t || !stillHolds(d, t)) {
    await admin.from('ticket_dispatches').update({ status: 'cancelled' }).eq('id', d.id).eq('status', 'offered')
    return { ok: false, message: 'התקלה כבר לא משויכת אליך.' }
  }
  // Starting work counts as accepting.
  const final = outcome === 'expired' && d.worker_id && t.status !== 'ASSIGNED' ? 'accepted' : outcome
  const { data: moved } = await admin
    .from('ticket_dispatches')
    .update({ status: final, responded_at: new Date().toISOString() })
    .eq('id', d.id)
    .eq('status', 'offered')
    .select('id')
  if (!moved?.length) return { ok: false, message: 'הפנייה הזו כבר לא פעילה.' }
  if (final === 'accepted') {
    await log(admin, t.id, 'AUTOMATION', 'התקלה אושרה על ידי המטפל', { dispatch_id: d.id })
    return { ok: true, message: `תודה, תקלה #${t.ticket_number} אצלך.` }
  }
  let q = admin.from('tickets').update({ status: 'NEW', assigned_worker_id: null, updated_at: new Date().toISOString() }).eq('id', t.id).eq('client_id', clientId)
  q = d.worker_id ? q.eq('assigned_worker_id', d.worker_id) : q.eq('status', 'PROFESSIONAL_ESCORT')
  const { data: freed } = await q.select('id')
  if (freed?.length) {
    await log(admin, t.id, 'AUTOMATION', final === 'declined' ? 'המטפל דחה את התקלה' : 'המטפל לא הגיב בזמן', { dispatch_id: d.id })
    await dispatchTicket(admin, clientId, t.id)
  }
  return { ok: true, message: 'תודה על העדכון, התקלה תועבר למטפל אחר.' }
}

export async function expireDispatch(admin: SupabaseClient, clientId: string, dispatchId: string) {
  const d = await loadDispatch(admin, clientId, dispatchId)
  if (d?.status === 'offered') await respondToDispatch(admin, clientId, dispatchId, 'expired')
}

export async function expireOverdueDispatches(admin: SupabaseClient, clientId: string) {
  const { data } = await admin
    .from('ticket_dispatches')
    .select('id')
    .eq('client_id', clientId)
    .eq('status', 'offered')
    .lt('respond_by', new Date().toISOString())
    .limit(20)
  for (const d of data ?? []) await expireDispatch(admin, clientId, d.id as string)
  return data?.length ?? 0
}

// ---------------------------------------------------------------------------
// Follow-up
// ---------------------------------------------------------------------------

async function forwardedVendors(admin: SupabaseClient, ticketIds: string[]) {
  const out = new Map<string, string>()
  if (!ticketIds.length) return out
  const { data } = await admin
    .from('ticket_logs')
    .select('ticket_id, meta')
    .in('ticket_id', ticketIds)
    .eq('action_type', 'FORWARDED_TO_PROFESSIONAL')
    .order('created_at', { ascending: false })
    .limit(200)
  for (const r of data ?? []) {
    const id = (r.meta as { professional_id?: string } | null)?.professional_id
    if (id && !out.has(r.ticket_id as string)) out.set(r.ticket_id as string, id)
  }
  return out
}

async function handlerOf(admin: SupabaseClient, clientId: string, t: TicketLite) {
  if (t.assigned_worker_id) {
    const c = await workerContact(admin, clientId, t.assigned_worker_id)
    return c ? { ...c, audience: 'worker' as const } : null
  }
  const d = (await dispatchesFor(admin, clientId, t.id)).reverse().find((x) => x.professional_id && (x.status === 'accepted' || x.status === 'offered'))
  let proId = d?.professional_id ?? null
  if (!proId && t.status === 'PROFESSIONAL_ESCORT') proId = (await forwardedVendors(admin, [t.id])).get(t.id) ?? null
  const c = proId ? await vendorContact(admin, clientId, proId) : null
  return c ? { ...c, audience: 'vendor' as const } : null
}

export async function sendTicketFollowup(
  admin: SupabaseClient,
  clientId: string,
  ticketId: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status === 'CLOSED') return { ok: false, error: 'התקלה כבר לא ממתינה' }
  const h = await handlerOf(admin, clientId, t)
  if (!h?.phone) return { ok: false, error: 'למטפל אין מספר טלפון פעיל' }
  const key = `ticket_followup:${t.id}:${h.id}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_followup',
    dedupeKey: key,
    summary: `נשלחה תזכורת ל${h.full_name} על תקלה #${t.ticket_number}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'כבר נשלחה תזכורת' }
  const b = await buildingOf(admin, clientId, t.project_id)
  const res = await sendAutomationMessage(admin, {
    clientId,
    dedupeKey: key,
    phone: h.phone,
    audience: h.audience,
    template: 'worker_reminder',
    params: [`#${t.ticket_number}`, b.name],
    entityType: 'ticket',
    entityId: t.id,
    ticketId: t.id,
    urgent: t.priority === 'URGENT',
    manual: Boolean(actorUserId),
  })
  if (!res.ok) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: res.error ?? 'שליחת התזכורת נכשלה' }
  }
  return { ok: true }
}

export async function runTicketFollowup(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const base = policyConfig(policy).followup_hours
  const now = Date.now()
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
    .eq('client_id', clientId)
    .in('status', ['ASSIGNED', 'IN_PROGRESS', 'WAITING_PARTS', 'PROFESSIONAL_ESCORT', 'REOPENED'])
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .lt('updated_at', new Date(now - 3_600_000).toISOString())
    .gte('updated_at', new Date(now - 30 * 86_400_000).toISOString())
    .order('updated_at')
    .limit(200)
  const tickets = (data ?? []) as TicketLite[]
  if (!tickets.length) return 0
  const ids = tickets.map((t) => t.id)
  const [projects, ds, visits, sent] = await Promise.all([
    admin.from('projects').select('id, sla_hours').eq('client_id', clientId).limit(500),
    admin.from('ticket_dispatches').select('ticket_id, professional_id').eq('client_id', clientId).in('ticket_id', ids).eq('status', 'accepted').not('professional_id', 'is', null),
    admin.from('ticket_visits').select('ticket_id, chosen_at').eq('client_id', clientId).in('ticket_id', ids).eq('status', 'confirmed'),
    admin.from('automation_activity').select('dedupe_key, created_at').eq('client_id', clientId).eq('action', 'ticket_followup').in('entity_id', ids).limit(500),
  ])
  const sla = new Map((projects.data ?? []).map((p) => [p.id as string, p.sla_hours as number | null]))
  const vendorOf = new Map((ds.data ?? []).map((d) => [d.ticket_id as string, d.professional_id as string]))
  const manual = tickets.filter((t) => t.status === 'PROFESSIONAL_ESCORT' && !t.assigned_worker_id && !vendorOf.has(t.id)).map((t) => t.id)
  for (const [k, v] of await forwardedVendors(admin, manual)) vendorOf.set(k, v)
  const upcoming = new Set((visits.data ?? []).filter((v) => Date.parse(v.chosen_at as string) > now - 2 * 3_600_000).map((v) => v.ticket_id as string))
  const sentAt = new Map((sent.data ?? []).map((r) => [r.dedupe_key as string, Date.parse(r.created_at as string)]))

  let handled = 0
  for (const t of tickets) {
    if (handled >= 20) break
    const handler = t.assigned_worker_id ?? vendorOf.get(t.id)
    if (!handler || upcoming.has(t.id)) continue
    const hours = followupHours(base, t.priority, t.project_id ? sla.get(t.project_id) : null, t.status)
    if (now - Date.parse(t.updated_at) < hours * 3_600_000) continue
    const key = `ticket_followup:${t.id}:${handler}`
    const reminded = sentAt.get(key)
    if (reminded) {
      if (now - reminded < hours * 3_600_000) continue
      if (
        await openException(admin, {
          clientId,
          projectId: t.project_id,
          kind: 'ticket_stalled',
          dedupeKey: `${key}:escalated`,
          title: `תקלה #${t.ticket_number} עדיין תקועה אחרי תזכורת`,
          detail: (t.description ?? '').slice(0, 200),
          entityType: 'ticket',
          entityId: t.id,
        })
      )
        handled++
      continue
    }
    if (decideAutomation(policy, { confident: true }) === 'execute') {
      const res = await sendTicketFollowup(admin, clientId, t.id)
      if (res.ok) {
        handled++
        continue
      }
    }
    if (
      await openException(admin, {
        clientId,
        projectId: t.project_id,
        kind: 'ticket_stalled',
        dedupeKey: key,
        title: `תקלה #${t.ticket_number} לא התקדמה`,
        detail: (t.description ?? '').slice(0, 200),
        entityType: 'ticket',
        entityId: t.id,
        payload: { followup: true },
      })
    )
      handled++
  }
  return handled
}

// ---------------------------------------------------------------------------
// Visits
// ---------------------------------------------------------------------------

export async function proposeVisit(admin: SupabaseClient, clientId: string, ticketId: string, slots: string[]) {
  const { policies } = await loadActivePolicies(admin, clientId)
  const policy = policies.ticket_schedule
  if (policy.mode === 'off') return { ok: false, error: 'תיאום ביקור כבוי' }
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status === 'CLOSED') return { ok: false, error: 'התקלה לא פתוחה' }
  const now = Date.now()
  const clean = [...new Set(slots.map((s) => new Date(s).toISOString()))]
    .filter((s) => Date.parse(s) > now + 30 * 60_000 && Date.parse(s) < now + 30 * 86_400_000)
    .sort()
    .slice(0, 3)
  if (!clean.length) return { ok: false, error: 'צריך לבחור מועד עתידי' }
  await admin.from('ticket_visits').update({ status: 'cancelled' }).eq('client_id', clientId).eq('ticket_id', t.id).eq('status', 'proposed')
  const { data: v, error } = await admin.from('ticket_visits').insert({ client_id: clientId, ticket_id: t.id, slots: clean }).select('id').single()
  if (error || !v) return { ok: false, error: 'שמירת המועדים נכשלה' }
  if (decideAutomation(policy, { confident: Boolean(reporterPhone(t)) }) === 'execute') {
    const res = await sendVisitOffer(admin, clientId, v.id as string)
    if (res.ok) return { ok: true }
  }
  await openException(admin, {
    clientId,
    projectId: t.project_id,
    kind: 'ticket_schedule',
    dedupeKey: `ticket_schedule:${v.id}`,
    title: `לשלוח לדייר מועדי ביקור לתקלה #${t.ticket_number}?`,
    detail: clean.map(formatIsraelSlot).join(' · '),
    entityType: 'ticket',
    entityId: t.id,
    payload: { visit_id: v.id },
  })
  return { ok: true }
}

function shortSlot(iso: string) {
  const p = israelParts(new Date(iso))
  const [, m, d] = p.date.split('-')
  const day = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'][p.weekday]
  return `${day} ${Number(d)}.${Number(m)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

export async function sendVisitOffer(admin: SupabaseClient, clientId: string, visitId: string, actorUserId?: string | null) {
  const { data: v } = await admin.from('ticket_visits').select('id, ticket_id, slots, status').eq('id', visitId).eq('client_id', clientId).maybeSingle()
  if (!v || v.status !== 'proposed') return { ok: false, error: 'הצעת המועדים כבר לא פעילה' }
  const t = await loadTicket(admin, clientId, v.ticket_id as string)
  const phone = t ? reporterPhone(t) : null
  if (!t || !phone) return { ok: false, error: 'אין מספר טלפון של המדווח' }
  const slots = (v.slots as string[]).filter((s) => Date.parse(s) > Date.now())
  if (!slots.length) return { ok: false, error: 'המועדים כבר עברו' }
  if (slots.length !== (v.slots as string[]).length) await admin.from('ticket_visits').update({ slots }).eq('id', visitId)
  const b = await buildingOf(admin, clientId, t.project_id)
  const res = await sendAutomationMessage(admin, {
    clientId,
    dedupeKey: `visit:${visitId}`,
    phone,
    audience: 'resident',
    template: 'visit_offer',
    params: [`#${t.ticket_number}`, b.name, slots.map(formatIsraelSlot).join(' / ')],
    entityType: 'ticket',
    entityId: t.id,
    ticketId: t.id,
    manual: Boolean(actorUserId),
    reply: {
      kind: 'visit',
      payload: { visit_id: visitId },
      options: [...slots.map((s, i) => ({ key: `s${i}`, label: shortSlot(s) })), { key: 'none', label: 'אף מועד לא מתאים' }],
      ttlHours: 72,
    },
  })
  return res.ok ? { ok: true } : { ok: false, error: res.error }
}

export async function chooseVisit(admin: SupabaseClient, clientId: string, visitId: string, choice: string): Promise<string> {
  const { data: v } = await admin.from('ticket_visits').select('id, ticket_id, slots, status').eq('id', visitId).eq('client_id', clientId).maybeSingle()
  if (!v || v.status !== 'proposed') return 'תיאום הביקור הזה כבר לא פעיל.'
  const t = await loadTicket(admin, clientId, v.ticket_id as string)
  if (!t || t.status === 'CLOSED') return 'התקלה כבר נסגרה.'
  const slot = choice === 'none' ? null : (v.slots as string[])[Number(choice.slice(1))]
  if (!slot || Date.parse(slot) < Date.now()) {
    await admin.from('ticket_visits').update({ status: 'cancelled' }).eq('id', visitId).eq('status', 'proposed')
    await openException(admin, {
      clientId,
      projectId: t.project_id,
      kind: 'ticket_schedule',
      dedupeKey: `visit_none:${visitId}`,
      title: `צריך לתאם מועד אחר לתקלה #${t.ticket_number}`,
      detail: 'הדייר לא מצא מועד מתאים.',
      entityType: 'ticket',
      entityId: t.id,
    })
    return 'קיבלנו. נחזור אליכם עם מועד אחר.'
  }
  const { data: ok } = await admin.from('ticket_visits').update({ status: 'confirmed', chosen_at: slot }).eq('id', visitId).eq('status', 'proposed').select('id')
  if (!ok?.length) return 'תיאום הביקור הזה כבר לא פעיל.'
  const b = await buildingOf(admin, clientId, t.project_id)
  const h = await handlerOf(admin, clientId, t)
  const { data: ev } = await admin
    .from('calendar_events')
    .insert({
      client_id: clientId,
      project_id: t.project_id,
      title: `ביקור לתקלה #${t.ticket_number}${h ? ` · ${h.full_name}` : ''}`,
      description: (t.description ?? '').slice(0, 500),
      location: b.address || b.name,
      starts_at: slot,
      ends_at: new Date(Date.parse(slot) + 3_600_000).toISOString(),
      event_type: 'maintenance',
    })
    .select('id')
    .single()
  if (ev) await admin.from('ticket_visits').update({ calendar_event_id: ev.id }).eq('id', visitId)
  await log(admin, t.id, 'AUTOMATION', `נקבע ביקור ל־${formatIsraelSlot(slot)}`, { visit_id: visitId })
  await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_schedule',
    dedupeKey: `visit_confirmed:${visitId}`,
    summary: `נקבע ביקור לתקלה #${t.ticket_number} ב־${formatIsraelSlot(slot)}`,
    entityType: 'ticket',
    entityId: t.id,
  })
  if (h?.phone) {
    await sendAutomationMessage(admin, {
      clientId,
      dedupeKey: `visit_confirmed:${visitId}`,
      phone: h.phone,
      audience: h.audience,
      template: 'visit_notice',
      params: [`#${t.ticket_number}`, b.name, formatIsraelSlot(slot)],
      entityType: 'ticket',
      entityId: t.id,
      ticketId: t.id,
    })
  }
  const remindAt = new Date(Date.parse(slot) - 2 * 3_600_000)
  if (remindAt.getTime() > Date.now() + 30 * 60_000) {
    await enqueueJob(admin, { clientId, kind: 'visit_reminder', dedupeKey: `visit_reminder:${visitId}`, payload: { visit_id: visitId }, runAt: remindAt })
  }
  return `הביקור נקבע ל־${formatIsraelSlot(slot)}. תודה.`
}

export async function remindVisit(admin: SupabaseClient, clientId: string, visitId: string) {
  const { data: v } = await admin.from('ticket_visits').select('ticket_id, chosen_at, status').eq('id', visitId).eq('client_id', clientId).maybeSingle()
  if (!v || v.status !== 'confirmed' || Date.parse(v.chosen_at as string) < Date.now()) return
  const t = await loadTicket(admin, clientId, v.ticket_id as string)
  if (!t || t.status === 'CLOSED') return
  const b = await buildingOf(admin, clientId, t.project_id)
  const h = await handlerOf(admin, clientId, t)
  const params = [`#${t.ticket_number}`, b.name, formatIsraelSlot(v.chosen_at as string)]
  const common = { clientId, template: 'visit_notice' as const, params, entityType: 'ticket', entityId: t.id, ticketId: t.id }
  const phone = reporterPhone(t)
  if (phone) await sendAutomationMessage(admin, { ...common, dedupeKey: `visit_remind_r:${visitId}`, phone, audience: 'resident' })
  if (h?.phone) await sendAutomationMessage(admin, { ...common, dedupeKey: `visit_remind_w:${visitId}`, phone: h.phone, audience: h.audience })
}

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------

export async function submitQuote(
  admin: SupabaseClient,
  input: { clientId: string; ticketId: string; workerId?: string | null; professionalId?: string | null; amount: number; description?: string | null }
) {
  const { clientId } = input
  const { policies } = await loadActivePolicies(admin, clientId)
  const policy = policies.ticket_quote
  if (policy.mode === 'off') return { ok: false as const, error: 'הצעות מחיר כבויות' }
  const t = await loadTicket(admin, clientId, input.ticketId)
  if (!t || t.status === 'CLOSED') return { ok: false as const, error: 'התקלה לא פתוחה' }
  const { data: replaced } = await admin
    .from('ticket_quotes')
    .update({ status: 'rejected', decided_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('ticket_id', t.id)
    .eq('status', 'pending')
    .select('id')
  for (const old of replaced ?? []) await resolveExceptionsFor(admin, clientId, 'ticket_quote', old.id as string)
  const { data: q, error } = await admin
    .from('ticket_quotes')
    .insert({
      client_id: clientId,
      ticket_id: t.id,
      worker_id: input.workerId ?? null,
      professional_id: input.professionalId ?? null,
      amount: input.amount,
      description: input.description?.slice(0, 1000) ?? null,
    })
    .select('id')
    .single()
  if (error || !q) return { ok: false as const, error: 'שמירת ההצעה נכשלה' }

  const topic = matchTicketTopic(t.description)?.topicKey
  let similar: number[] = []
  if (topic) {
    const { data: past } = await admin
      .from('building_expenses')
      .select('amount, tickets ( description )')
      .eq('client_id', clientId)
      .not('ticket_id', 'is', null)
      .is('voided_at', null)
      .order('created_at', { ascending: false })
      .limit(200)
    similar = (past ?? [])
      .filter((e) => {
        const tk = (Array.isArray(e.tickets) ? e.tickets[0] : e.tickets) as { description?: string } | null
        return matchTicketTopic(tk?.description)?.topicKey === topic
      })
      .map((e) => Number(e.amount))
  }
  const unusual = isUnusualQuote(input.amount, similar)
  if (decideAutomation(policy, { confident: !unusual, amount: input.amount }) === 'execute') {
    await decideQuote(admin, clientId, q.id as string, true)
    return { ok: true as const, status: 'approved' as const }
  }
  await openException(admin, {
    clientId,
    projectId: t.project_id,
    kind: 'ticket_quote',
    dedupeKey: `ticket_quote:${q.id}`,
    title: `הצעת מחיר של ${money(input.amount)} ₪ לתקלה #${t.ticket_number}`,
    detail: [unusual ? 'חריגה לעומת תיקונים דומים' : null, input.description].filter(Boolean).join(' · ') || null,
    entityType: 'ticket_quote',
    entityId: q.id as string,
    payload: { ticket_id: t.id, amount: input.amount, unusual },
  })
  return { ok: true as const, status: 'pending' as const }
}

export async function decideQuote(admin: SupabaseClient, clientId: string, quoteId: string, approve: boolean, actorUserId?: string | null) {
  const { data } = await admin
    .from('ticket_quotes')
    .update({ status: approve ? 'approved' : 'rejected', decided_by: actorUserId ?? null, decided_at: new Date().toISOString() })
    .eq('id', quoteId)
    .eq('client_id', clientId)
    .eq('status', 'pending')
    .select('ticket_id, worker_id, professional_id, amount')
  const q = data?.[0]
  if (!q) return { ok: false, error: 'ההצעה כבר טופלה' }
  const t = await loadTicket(admin, clientId, q.ticket_id as string)
  if (!t) return { ok: true }
  const amount = money(Number(q.amount))
  await log(admin, t.id, 'AUTOMATION', `הצעת מחיר של ${amount} ₪ ${approve ? 'אושרה' : 'נדחתה'}`, { quote_id: quoteId })
  await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_quote',
    dedupeKey: `ticket_quote:${quoteId}`,
    summary: `הצעת מחיר של ${amount} ₪ לתקלה #${t.ticket_number} ${approve ? 'אושרה' : 'נדחתה'}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  const c = q.worker_id
    ? await workerContact(admin, clientId, q.worker_id as string)
    : q.professional_id
      ? await vendorContact(admin, clientId, q.professional_id as string)
      : null
  if (c?.phone) {
    await sendAutomationMessage(admin, {
      clientId,
      dedupeKey: `quote:${quoteId}`,
      phone: c.phone,
      audience: q.worker_id ? 'worker' : 'vendor',
      template: 'quote_decision',
      params: [`#${t.ticket_number}`, amount, approve ? 'אושרה' : 'נדחתה'],
      entityType: 'ticket',
      entityId: t.id,
      ticketId: t.id,
      manual: Boolean(actorUserId),
    })
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Verification and prevention
// ---------------------------------------------------------------------------

export async function handleTicketClosed(admin: SupabaseClient, clientId: string, ticketId: string) {
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t || t.status !== 'CLOSED') return
  await admin.from('ticket_dispatches').update({ status: 'completed' }).eq('client_id', clientId).eq('ticket_id', t.id).in('status', ['offered', 'accepted'])
  const { policies } = await loadActivePolicies(admin, clientId)
  const policy = policies.ticket_verify
  const phone = reporterPhone(t)
  if (policy.mode === 'off' || !phone) return
  if (decideAutomation(policy, { confident: true }) === 'execute') {
    await sendVerification(admin, clientId, t.id)
    return
  }
  await openException(admin, {
    clientId,
    projectId: t.project_id,
    kind: 'ticket_reopened',
    dedupeKey: `verify_ask:${t.id}:${t.closed_at ?? ''}`,
    title: `לשאול את הדייר אם תקלה #${t.ticket_number} תוקנה?`,
    detail: (t.description ?? '').slice(0, 200),
    entityType: 'ticket',
    entityId: t.id,
    payload: { verify: true },
  })
}

export async function sendVerification(admin: SupabaseClient, clientId: string, ticketId: string, actorUserId?: string | null) {
  const t = await loadTicket(admin, clientId, ticketId)
  const phone = t ? reporterPhone(t) : null
  if (!t || t.status !== 'CLOSED' || !phone) return { ok: false, error: 'התקלה כבר לא סגורה' }
  const b = await buildingOf(admin, clientId, t.project_id)
  const key = `verify:${t.id}:${t.closed_at ?? ''}`
  const res = await sendAutomationMessage(admin, {
    clientId,
    dedupeKey: key,
    phone,
    audience: 'resident',
    template: 'fix_verify',
    params: [`#${t.ticket_number}`, b.name],
    entityType: 'ticket',
    entityId: t.id,
    ticketId: t.id,
    manual: Boolean(actorUserId),
    reply: {
      kind: 'verify',
      payload: { ticket_id: t.id, closed_at: t.closed_at },
      options: [
        { key: 'yes', label: 'כן, תוקן' },
        { key: 'no', label: 'לא תוקן' },
      ],
      ttlHours: 72,
    },
  })
  if (!res.ok) return { ok: false, error: res.error }
  await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_verify',
    dedupeKey: key,
    summary: `נשלח אימות תיקון לתקלה #${t.ticket_number}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  return { ok: true }
}

export async function handleVerification(admin: SupabaseClient, clientId: string, ticketId: string, choice: string): Promise<string> {
  const t = await loadTicket(admin, clientId, ticketId)
  if (!t) return 'תודה על העדכון.'
  if (choice === 'yes') {
    await log(admin, t.id, 'AUTOMATION', 'הדייר אישר שהתקלה תוקנה')
    return 'תודה על האישור.'
  }
  if (t.status !== 'CLOSED') return 'התקלה כבר פתוחה ומטופלת.'
  const { data } = await admin
    .from('tickets')
    .update({ status: t.assigned_worker_id ? 'ASSIGNED' : 'NEW', closed_at: null, is_recurring: true, updated_at: new Date().toISOString() })
    .eq('id', t.id)
    .eq('client_id', clientId)
    .eq('status', 'CLOSED')
    .select('id')
  if (!data?.length) return 'תודה על העדכון.'
  await log(admin, t.id, 'AUTOMATION', 'הדייר דיווח שהתקלה לא תוקנה')
  await openException(admin, {
    clientId,
    projectId: t.project_id,
    kind: 'ticket_reopened',
    dedupeKey: `reopened:${t.id}:${Date.now()}`,
    title: `תקלה #${t.ticket_number} נפתחה מחדש`,
    detail: `הדייר דיווח שהתקלה לא תוקנה. ${(t.description ?? '').slice(0, 150)}`,
    entityType: 'ticket',
    entityId: t.id,
  })
  if (t.assigned_worker_id) {
    const w = await workerContact(admin, clientId, t.assigned_worker_id)
    const b = await buildingOf(admin, clientId, t.project_id)
    if (w?.phone) {
      await sendAutomationMessage(admin, {
        clientId,
        dedupeKey: `reopened:${t.id}:${t.closed_at ?? ''}`,
        phone: w.phone,
        audience: 'worker',
        template: 'worker_reminder',
        params: [`#${t.ticket_number}`, b.name],
        entityType: 'ticket',
        entityId: t.id,
        ticketId: t.id,
      })
    }
  }
  return 'מצטערים על כך. התקלה נפתחה מחדש והועברה לטיפול.'
}

export function recurringGroups(tickets: Array<{ project_id: string | null; description: string | null; is_recurring?: boolean | null }>) {
  const groups = new Map<string, { projectId: string; topic: string; label: string; count: number; recurring: number }>()
  for (const t of tickets) {
    const topic = matchTicketTopic(t.description)
    if (!t.project_id || !topic) continue
    const k = `${t.project_id}:${topic.topicKey}`
    const g = groups.get(k) ?? { projectId: t.project_id, topic: topic.topicKey, label: topic.labelHe, count: 0, recurring: 0 }
    g.count++
    if (t.is_recurring) g.recurring++
    groups.set(k, g)
  }
  return [...groups.values()].filter((g) => g.count >= 3 || (g.count >= 2 && g.recurring > 0)).sort((a, b) => b.count - a.count)
}

export async function createPrevention(admin: SupabaseClient, clientId: string, projectId: string, topic: string, label: string, count: number, actorUserId?: string | null) {
  const b = await buildingOf(admin, clientId, projectId)
  const quarter = `${new Date().getUTCFullYear()}Q${Math.floor(new Date().getUTCMonth() / 3) + 1}`
  const key = `ticket_prevent:${projectId}:${topic}:${quarter}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId,
    action: 'ticket_prevent',
    dedupeKey: key,
    summary: `נוצרה תחזוקה מונעת ל${label} ב${b.name}`,
    entityType: 'project',
    entityId: projectId,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'כבר נוצרה משימה כזו' }
  const { error } = await admin.from('maintenance_tasks').insert({
    client_id: clientId,
    project_id: projectId,
    assigned_worker_id: b.defaultWorker,
    title: `בדיקה מונעת: ${label}`,
    description: `${count} תקלות ${label} בבניין ב־90 הימים האחרונים. מומלץ לבדוק את המערכת ולאתר את מקור התקלה.`,
    priority: count >= 5 ? 'HIGH' : 'MEDIUM',
    status: 'PENDING',
    cadence: 'quarterly',
    due_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    created_by: actorUserId ?? 'automation',
  })
  if (error) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: error.message }
  }
  return { ok: true }
}

export async function runPrevention(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const { data } = await admin
    .from('tickets')
    .select('project_id, description, is_recurring')
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .gte('created_at', new Date(Date.now() - 90 * 86_400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(800)
  const groups = recurringGroups((data ?? []) as Array<{ project_id: string | null; description: string | null; is_recurring: boolean | null }>).slice(0, 5)
  const quarter = `${new Date().getUTCFullYear()}Q${Math.floor(new Date().getUTCMonth() / 3) + 1}`
  let handled = 0
  for (const g of groups) {
    if (decideAutomation(policy, { confident: true }) === 'execute') {
      if ((await createPrevention(admin, clientId, g.projectId, g.topic, g.label, g.count)).ok) handled++
      continue
    }
    if (
      await openException(admin, {
        clientId,
        projectId: g.projectId,
        kind: 'ticket_prevent',
        dedupeKey: `ticket_prevent:${g.projectId}:${g.topic}:${quarter}`,
        title: `מומלצת תחזוקה מונעת ל${g.label}`,
        detail: `${g.count} תקלות ${g.label} בבניין ב־90 הימים האחרונים.`,
        payload: { topic: g.topic, label: g.label, count: g.count },
      })
    )
      handled++
  }
  return handled
}

// ---------------------------------------------------------------------------
// Vendor portal
// ---------------------------------------------------------------------------

export async function loadVendorDispatch(admin: SupabaseClient, token: string) {
  if (!/^[\w-]{32}$/.test(token)) return null
  const { data } = await admin.from('ticket_dispatches').select(DISPATCH_SELECT).eq('token_hash', hashVendorToken(token)).maybeSingle()
  const d = data as Dispatch | null
  if (!d?.professional_id || !d.token_expires_at || Date.parse(d.token_expires_at) < Date.now()) return null
  if (!['offered', 'accepted', 'completed'].includes(d.status)) return null
  const t = await loadTicket(admin, d.client_id, d.ticket_id)
  if (!t) return null
  if (d.status !== 'completed' && !stillHolds(d, t)) return null
  return { d, t }
}

export async function vendorView(admin: SupabaseClient, token: string) {
  const found = await loadVendorDispatch(admin, token)
  if (!found) return null
  const { d, t } = found
  const [b, vendor, quotes, { policies }] = await Promise.all([
    buildingOf(admin, d.client_id, t.project_id),
    vendorContact(admin, d.client_id, d.professional_id!),
    admin.from('ticket_quotes').select('amount, status, description').eq('client_id', d.client_id).eq('ticket_id', t.id).eq('professional_id', d.professional_id!).order('created_at', { ascending: false }).limit(1),
    loadActivePolicies(admin, d.client_id),
  ])
  return {
    status: d.status,
    vendor: vendor?.full_name ?? '',
    ticket_number: t.ticket_number,
    description: t.description,
    building: b.name,
    address: b.address,
    reporter_phone: d.status === 'accepted' ? reporterPhone(t) : null,
    quote: quotes.data?.[0] ?? null,
    can_quote: policies.ticket_quote.mode !== 'off',
    can_schedule: policies.ticket_schedule.mode !== 'off',
  }
}

export async function completeVendorJob(admin: SupabaseClient, d: Dispatch, t: TicketLite, note: string | null) {
  const now = new Date().toISOString()
  const { data } = await admin
    .from('tickets')
    .update({ status: 'CLOSED', closed_at: now, updated_at: now })
    .eq('id', t.id)
    .eq('client_id', d.client_id)
    .eq('status', 'PROFESSIONAL_ESCORT')
    .select('id')
  if (!data?.length) return { ok: false, error: 'התקלה כבר לא פתוחה' }
  await admin.from('ticket_dispatches').update({ status: 'completed', responded_at: now }).eq('id', d.id)
  await log(admin, t.id, 'TICKET_CLOSED', `הספק דיווח על סיום${note ? `: ${note}` : ''}`, { professional_id: d.professional_id })
  await resolveExceptionsFor(admin, d.client_id, 'ticket', t.id)
  const settings = await loadSettings(admin, d.client_id)
  if (!settings.demo) {
    const { notifyReporterIfTicketNewlyClosed } = await import('@/lib/reporter/reporter-ticket-closed-notify')
    await notifyReporterIfTicketNewlyClosed(admin, d.client_id, t.id, t.status).catch(() => null)
  }
  return { ok: true }
}
