import type { SupabaseClient } from '@supabase/supabase-js'
import { assignTicketToWorker } from '@/lib/assign-ticket-worker'
import { suggestWorkerForTicketId } from '@/lib/recommendations/suggest-worker-for-ticket'
import { sendWorkerSMSAll } from '@/lib/sms/sms-send'
import { collectWorkerPhones } from '@/lib/worker/worker-phones'
import { decideAutomation, policyConfig, type AutomationPolicy } from '@/lib/automation/policy'
import { openException, recordActivity, releaseActivity } from '@/lib/automation/store'

type TicketLite = {
  id: string
  project_id: string | null
  ticket_number: number
  description: string | null
  assigned_worker_id: string | null
  status: string
  updated_at: string
  scope: string | null
}

const TICKET_SELECT = 'id, project_id, ticket_number, description, assigned_worker_id, status, updated_at, scope'

async function context(admin: SupabaseClient, clientId: string, projectId: string | null) {
  const [{ data: client }, { data: project }] = await Promise.all([
    admin.from('clients').select('sms_sender_name').eq('id', clientId).maybeSingle(),
    projectId
      ? admin.from('projects').select('name').eq('id', projectId).eq('client_id', clientId).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  return {
    sender: (client?.sms_sender_name as string | null) ?? null,
    building: (project?.name as string | null) || 'ללא שם בניין',
  }
}

export async function applyTicketAssignment(
  admin: SupabaseClient,
  clientId: string,
  ticketId: string,
  workerId: string,
  reason: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
    .eq('id', ticketId)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .maybeSingle()
  const t = data as TicketLite | null
  if (!t || t.status !== 'NEW' || t.assigned_worker_id) return { ok: false, error: 'התקלה כבר טופלה' }

  const key = `ticket_assign:${t.id}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_assign',
    dedupeKey: key,
    summary: `תקלה #${t.ticket_number} שויכה לעובד`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'התקלה כבר שויכה' }

  const ctx = await context(admin, clientId, t.project_id)
  const res = await assignTicketToWorker(admin, {
    ticketId: t.id,
    workerId,
    clientId,
    ticketNumber: t.ticket_number,
    description: t.description,
    buildingName: ctx.building,
    smsSenderName: ctx.sender,
    logNotes: `${actorUserId ? 'שיוך באישור מנהל' : 'שיוך אוטומטי'}: ${reason}`,
  })
  if (!res.ok) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: res.error }
  }
  return { ok: true }
}

export async function runTicketAssignment(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const now = Date.now()
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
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

  const tickets = (data ?? []) as TicketLite[]
  if (!tickets.length) return 0
  const { data: seen } = await admin
    .from('automation_exceptions')
    .select('dedupe_key')
    .eq('client_id', clientId)
    .in('dedupe_key', tickets.map((t) => `ticket_assign:${t.id}`))
  const handledKeys = new Set((seen ?? []).map((r) => r.dedupe_key as string))

  let handled = 0
  for (const t of tickets) {
    if (t.scope === 'private' || handledKeys.has(`ticket_assign:${t.id}`)) continue
    const s = await suggestWorkerForTicketId(admin, clientId, t.id)
    const decision = decideAutomation(policy, { confident: Boolean(s && s.source !== 'building_history') })
    if (decision === 'execute' && s) {
      const res = await applyTicketAssignment(admin, clientId, t.id, s.workerId, s.reasonHe)
      if (res.ok) handled++
      continue
    }
    const opened = await openException(admin, {
      clientId,
      projectId: t.project_id,
      kind: 'ticket_assign',
      dedupeKey: `ticket_assign:${t.id}`,
      title: `שיוך תקלה #${t.ticket_number}`,
      detail: s ? `מומלץ: ${s.workerName} · ${s.reasonHe}` : (t.description ?? '').slice(0, 200),
      entityType: 'ticket',
      entityId: t.id,
      payload: s ? { worker_id: s.workerId, reason: s.reasonHe } : {},
    })
    if (opened) handled++
  }
  return handled
}

export async function sendTicketFollowup(
  admin: SupabaseClient,
  clientId: string,
  ticketId: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
    .eq('id', ticketId)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .maybeSingle()
  const t = data as TicketLite | null
  if (!t || t.status === 'CLOSED' || !t.assigned_worker_id) return { ok: false, error: 'התקלה כבר לא ממתינה' }

  const { data: w } = await admin
    .from('workers')
    .select('phone, extra_phones, notify_sms')
    .eq('id', t.assigned_worker_id)
    .eq('client_id', clientId)
    .is('deleted_at', null)
    .maybeSingle()
  const phones = w && w.notify_sms !== false ? collectWorkerPhones(w) : []
  if (!phones.length) return { ok: false, error: 'לעובד אין SMS פעיל' }

  const key = `ticket_followup:${t.id}:${t.assigned_worker_id}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: t.project_id,
    action: 'ticket_followup',
    dedupeKey: key,
    summary: `נשלחה תזכורת לעובד על תקלה #${t.ticket_number}`,
    entityType: 'ticket',
    entityId: t.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'כבר נשלחה תזכורת' }
  const ctx = await context(admin, clientId, t.project_id)
  const res = await sendWorkerSMSAll(
    phones,
    `תזכורת: תקלה #${t.ticket_number} ב${ctx.building} עדיין פתוחה. נא לעדכן סטטוס.`,
    ctx.sender,
    clientId
  )
  if (res.sent === 0) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: 'שליחת התזכורת נכשלה' }
  }
  return { ok: true }
}

export async function runTicketFollowup(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const hours = policyConfig(policy).followup_hours
  const now = Date.now()
  const { data } = await admin
    .from('tickets')
    .select(TICKET_SELECT)
    .eq('client_id', clientId)
    .in('status', ['ASSIGNED', 'IN_PROGRESS'])
    .not('assigned_worker_id', 'is', null)
    .is('deleted_at', null)
    .is('merged_into_ticket_id', null)
    .lt('updated_at', new Date(now - hours * 3_600_000).toISOString())
    .gte('updated_at', new Date(now - 14 * 86_400_000).toISOString())
    .order('updated_at')
    .limit(30)
  const tickets = (data ?? []) as TicketLite[]
  if (!tickets.length) return 0

  const keys = tickets.map((t) => `ticket_followup:${t.id}:${t.assigned_worker_id}`)
  const { data: sentRows } = await admin
    .from('automation_activity')
    .select('dedupe_key, created_at')
    .eq('client_id', clientId)
    .in('dedupe_key', keys)
  const sentAt = new Map((sentRows ?? []).map((r) => [r.dedupe_key as string, Date.parse(r.created_at as string)]))

  let handled = 0
  for (const t of tickets) {
    const key = `ticket_followup:${t.id}:${t.assigned_worker_id}`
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
