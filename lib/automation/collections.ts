import { tenantCurrency } from '@/lib/i18n/recipient-locale'
import { uiTimeZone } from '@/lib/i18n/runtime'
import { createHash, randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureLedgerChargeEntry } from '@/lib/unit-ledger'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { staleBankBuildings } from '@/lib/automation/bank-sync'
import { buildingAccountLine, money, notifyNewCharge } from '@/lib/automation/charge-notify'
import { enqueueJob } from '@/lib/automation/jobs'
import { sendAutomationMessage } from '@/lib/automation/messaging'
import { coversPeriod, loadUnitRates, unitKey } from '@/lib/automation/unit-rates'
import { decideAutomation, policyConfig, type AutomationPolicy } from '@/lib/automation/policy'
import { openException, recordActivity, releaseActivity } from '@/lib/automation/store'
import { tenantTimezone } from '@/lib/i18n/recipient-locale'

export type CollectionPlan = {
  client_id: string
  project_id: string
  default_amount: number
  billing_day: number
  due_days: number
}

export type PlanResident = {
  id: string
  unit_id: string | null
  apartment_number: string | null
  is_renter: boolean | null
  created_at: string | null
  full_name?: string | null
  phone?: string | null
  normalized_phone?: string | null
}

export function israelToday(now = new Date(), timeZone = uiTimeZone()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now)
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** One billable resident per apartment: the renter if present, otherwise the earliest resident. */
export function pickBillableResidents(residents: PlanResident[]): PlanResident[] {
  const groups = new Map<string, PlanResident[]>()
  for (const r of residents) {
    const apt = r.apartment_number?.trim().toLowerCase()
    const key = r.unit_id ? `u:${r.unit_id}` : apt ? `a:${apt}` : `r:${r.id}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups.values()].map(
    (list) =>
      [...list].sort(
        (a, b) =>
          Number(Boolean(b.is_renter)) - Number(Boolean(a.is_renter)) ||
          (a.created_at ?? '').localeCompare(b.created_at ?? '')
      )[0]
  )
}

/** Deterministic 8-char reference so a retried cycle keeps the same code. */
export function cycleReference(seed: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const digest = createHash('sha256').update(seed).digest()
  let out = ''
  for (let i = 0; i < 8; i++) out += alphabet[digest[i] % alphabet.length]
  return `BINO-${out}`
}

export async function createCollectionCycle(
  admin: SupabaseClient,
  plan: CollectionPlan,
  period: string,
  opts: { actorUserId?: string | null; today?: string } = {}
): Promise<{ created: number; skipped: number }> {
  const today = opts.today ?? israelToday(new Date(), await tenantTimezone(admin, plan.client_id))
  const currency = await tenantCurrency(admin, plan.client_id)
  const { data: residents, error } = await admin
    .from('residents')
    .select('id, unit_id, apartment_number, is_renter, created_at, full_name, phone, normalized_phone')
    .eq('client_id', plan.client_id)
    .eq('project_id', plan.project_id)
    .is('deleted_at', null)
    .limit(1000)
  if (error) throw new Error(error.message)
  const all = (residents ?? []) as PlanResident[]
  const byId = new Map(all.map((r) => [r.id, r]))
  const rates = await loadUnitRates(admin, plan.client_id, plan.project_id)

  const { data: existing, error: exErr } = await admin
    .from('collection_charges')
    .select('resident_id, unit_id, period_label, title, created_at')
    .eq('client_id', plan.client_id)
    .eq('project_id', plan.project_id)
    .neq('status', 'cancelled')
    .gte('created_at', `${addDays(`${period}-01`, -120)}T00:00:00Z`)
    .limit(3000)
  if (exErr) throw new Error(exErr.message)
  const taken = new Set<string>()
  for (const c of existing ?? []) {
    if (!coversPeriod(c as { period_label: string | null; title: string | null; created_at: string | null }, period)) continue
    if (c.resident_id) {
      taken.add(c.resident_id as string)
      const k = unitKey(byId.get(c.resident_id as string)?.apartment_number)
      if (k) taken.add(`a:${k}`)
    }
    if (c.unit_id) taken.add(c.unit_id as string)
  }

  const missing = all.filter((r) => !r.unit_id && !unitKey(r.apartment_number))
  if (missing.length) {
    await openException(admin, {
      clientId: plan.client_id,
      projectId: plan.project_id,
      kind: 'collection_setup',
      dedupeKey: `collection_setup:${plan.project_id}:${period}`,
      title: `${missing.length} דיירים בלי מספר דירה לא חויבו`,
      detail: missing.slice(0, 8).map((r) => r.full_name || 'דייר').join(', '),
      entityType: 'project',
      entityId: plan.project_id,
      payload: { period, resident_ids: missing.map((r) => r.id) },
    })
  }

  const batchId = randomUUID()
  const dueDate = addDays(today, plan.due_days)
  let created = 0
  let skipped = 0
  const billed = new Set<string>()
  for (const picked of pickBillableResidents(all.filter((r) => r.unit_id || unitKey(r.apartment_number)))) {
    const key = unitKey(picked.apartment_number) ?? `u:${picked.unit_id}`
    const rate = rates.get(key)
    const r = (rate?.payer_resident_id && byId.get(rate.payer_resident_id)) || picked
    if (rate?.exempt || billed.has(key)) {
      skipped++
      continue
    }
    billed.add(key)
    if (taken.has(r.id) || taken.has(picked.id) || taken.has(`a:${key}`) || (r.unit_id && taken.has(r.unit_id))) {
      skipped++
      continue
    }
    const amount = rate?.amount ?? Number(plan.default_amount)
    const idem = `cycle:${plan.project_id}:${period}:${r.unit_id ?? r.id}`
    const { data: charge, error: insErr } = await admin
      .from('collection_charges')
      .insert({
        client_id: plan.client_id,
        project_id: plan.project_id,
        resident_id: r.id,
        unit_id: r.unit_id,
        title: `דמי ועד ${period}`,
        amount,
        currency,
        status: 'sent',
        sent_at: new Date().toISOString(),
        published_to_portal: true,
        period_label: period,
        due_date: dueDate,
        batch_id: batchId,
        payment_reference: cycleReference(idem),
        idempotency_key: idem,
        created_by: opts.actorUserId ?? null,
      })
      .select('id, client_id, project_id, resident_id, unit_id, title, amount, period_label, status, created_at')
      .single()
    if (insErr?.code === '23505') {
      skipped++
      continue
    }
    if (insErr || !charge) throw new Error(insErr?.message ?? 'charge insert failed')
    created++
    await ensureLedgerChargeEntry(admin, { ...charge, amount: Number(charge.amount) }, { createdBy: opts.actorUserId ?? null })
    await enqueueJob(admin, {
      clientId: plan.client_id,
      kind: 'charge_opened',
      dedupeKey: `charge_opened:${charge.id}`,
      payload: { charge_id: charge.id },
    })
  }

  if (created > 0) {
    await recordActivity(admin, {
      clientId: plan.client_id,
      projectId: plan.project_id,
      action: 'collection_cycle',
      dedupeKey: `collection_cycle:${plan.project_id}:${period}:${batchId}`,
      summary: `נוצרו ${created} חיובים לחודש ${period}`,
      entityType: 'project',
      entityId: plan.project_id,
      actor: opts.actorUserId ? 'manager' : 'system',
    })
  }
  return { created, skipped }
}

export async function runCollectionCycles(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const today = israelToday(new Date(), await tenantTimezone(admin, clientId))
  const period = today.slice(0, 7)
  const day = Number(today.slice(8, 10))
  const { data: plans } = await admin
    .from('building_collection_plans')
    .select('client_id, project_id, default_amount, billing_day, due_days')
    .eq('client_id', clientId)
    .eq('is_active', true)
    .lte('billing_day', day)
    .limit(100)

  let handled = 0
  for (const plan of (plans ?? []) as CollectionPlan[]) {
    const key = `collection_cycle:${plan.project_id}:${period}`
    if (decideAutomation(policy, { confident: true }) === 'ask') {
      const opened = await openException(admin, {
        clientId,
        projectId: plan.project_id,
        kind: 'collection_cycle',
        dedupeKey: key,
        title: `פתיחת מחזור גבייה ${period}`,
        detail: `${Number(plan.default_amount)} ₪ לדירה, לפי טבלת התעריפים`,
        entityType: 'project',
        entityId: plan.project_id,
        payload: { period },
      })
      if (opened) handled++
      continue
    }
    const { data: done } = await admin
      .from('automation_activity')
      .select('id')
      .eq('client_id', clientId)
      .like('dedupe_key', `${key}:%`)
      .limit(1)
    if (done?.length) continue
    const { data: asked } = await admin
      .from('automation_exceptions')
      .select('id')
      .eq('client_id', clientId)
      .eq('dedupe_key', key)
      .limit(1)
    if (asked?.length) continue
    const res = await createCollectionCycle(admin, plan, period, { today })
    handled += res.created
  }
  return handled
}

export type ReminderStep = 'wait' | 'remind' | 'escalate'

export function nextReminderStep(
  charge: { due_date: string | null; reminder_count: number; gap_reminder_sent_at: string | null; reminder_paused_until?: string | null },
  cfg: { max_reminders: number; reminder_gap_days: number },
  now = new Date(),
  timeZone = uiTimeZone()
): ReminderStep {
  if (!charge.due_date || charge.due_date >= israelToday(now, timeZone)) return 'wait'
  if (charge.reminder_paused_until && charge.reminder_paused_until > israelToday(now, timeZone)) return 'wait'
  const last = charge.gap_reminder_sent_at ? Date.parse(charge.gap_reminder_sent_at) : 0
  if (last && now.getTime() - last < cfg.reminder_gap_days * 86_400_000) return 'wait'
  return charge.reminder_count >= cfg.max_reminders ? 'escalate' : 'remind'
}

type ResidentRef = { full_name: string | null; phone: string | null; normalized_phone: string | null; apartment_number?: string | null }

type ReminderCharge = {
  id: string
  project_id: string
  resident_id: string | null
  unit_id: string | null
  title: string
  amount: number
  paid_amount: number | null
  payment_reference: string | null
  public_token: string
  due_date: string | null
  reminder_count: number
  gap_reminder_sent_at: string | null
  reminder_paused_until: string | null
  resident_claim: string | null
  residents: ResidentRef | ResidentRef[] | null
}

const REMINDER_SELECT =
  'id, project_id, resident_id, unit_id, title, amount, paid_amount, payment_reference, public_token, due_date, reminder_count, gap_reminder_sent_at, reminder_paused_until, resident_claim, residents ( full_name, phone, normalized_phone, apartment_number )'

function residentOf(c: ReminderCharge) {
  return Array.isArray(c.residents) ? c.residents[0] : c.residents
}

function phoneOf(c: ReminderCharge) {
  const r = residentOf(c)
  return (r?.normalized_phone || r?.phone || '').trim()
}

export function remainingOf(c: { amount: number; paid_amount?: number | null }) {
  return Math.max(0, Math.round((Number(c.amount) - Number(c.paid_amount ?? 0)) * 100) / 100)
}

export function debtKey(c: { id: string; project_id: string; unit_id: string | null; resident_id: string | null }) {
  return `${c.project_id}:${c.unit_id ?? c.resident_id ?? c.id}`
}

export function groupDebts<T extends Parameters<typeof debtKey>[0]>(charges: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const c of charges) groups.set(debtKey(c), [...(groups.get(debtKey(c)) ?? []), c])
  return [...groups.values()]
}

async function openDebt(admin: SupabaseClient, clientId: string, charge: ReminderCharge): Promise<ReminderCharge[]> {
  const anchor = charge.unit_id ? ['unit_id', charge.unit_id] : charge.resident_id ? ['resident_id', charge.resident_id] : ['id', charge.id]
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('client_id', clientId)
    .eq('project_id', charge.project_id)
    .eq(anchor[0], anchor[1])
    .eq('status', 'sent')
    .is('bank_transaction_id', null)
    .order('due_date')
    .limit(50)
  const rows = (data ?? []) as unknown as ReminderCharge[]
  return rows.length ? rows : [charge]
}

export async function handleChargeOpened(admin: SupabaseClient, clientId: string, chargeId: string) {
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .eq('status', 'sent')
    .maybeSingle()
  if (!data) return
  const charge = data as unknown as ReminderCharge
  const { chargeStandingOrder } = await import('@/lib/automation/standing-orders')
  if (await chargeStandingOrder(admin, clientId, charge.id)) return
  const phone = phoneOf(charge)
  if (!phone) return
  const res = await notifyNewCharge(admin, { clientId, charge, name: residentOf(charge)?.full_name ?? null, phone })
  if (!res.ok && res.status === 'failed') throw new Error(res.error)
}

export async function sendCollectionReminder(
  admin: SupabaseClient,
  clientId: string,
  chargeId: string,
  actorUserId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('id', chargeId)
    .eq('client_id', clientId)
    .eq('status', 'sent')
    .is('bank_transaction_id', null)
    .maybeSingle()
  if (!data) return { ok: false, error: 'החיוב כבר לא פתוח' }
  const debt = await openDebt(admin, clientId, data as unknown as ReminderCharge)
  const charge = debt[0]
  const r = residentOf(charge)
  const phone = phoneOf(charge)
  if (!phone) return { ok: false, error: 'לדייר אין מספר טלפון' }
  const total = debt.reduce((s, c) => s + remainingOf(c), 0)
  if (total <= 0) return { ok: false, error: 'אין יתרה פתוחה' }

  const n = Math.max(...debt.map((c) => c.reminder_count)) + 1
  const key = `collection_reminder:${charge.id}:${n}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: charge.project_id,
    action: 'collection_reminders',
    dedupeKey: key,
    summary: `נשלחה תזכורת ${n} ל${r?.full_name || 'דייר'} על ${money(total)} ₪`,
    entityType: 'collection_charge',
    entityId: charge.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'התזכורת כבר נשלחה' }

  const [{ data: project }, account] = await Promise.all([
    admin.from('projects').select('name').eq('id', charge.project_id).eq('client_id', clientId).maybeSingle(),
    buildingAccountLine(admin, clientId, charge.project_id),
  ])
  const url = getPublicPayUrl(charge.public_token)
  const name = r?.full_name || 'דייר/ת'
  const ids = debt.map((c) => c.id)
  const res = await sendAutomationMessage(admin, {
    clientId,
    dedupeKey: key,
    phone,
    audience: 'resident',
    template: 'charge_reminder',
    params: [name, money(total), (project?.name as string) || 'הבניין', url],
    smsBody: [
      `שלום ${name}, עדיין פתוח חוב של ${money(total)} ש"ח.`,
      account ? `להעברה לחשבון הוועד: ${account}` : null,
      charge.payment_reference ? `נא לציין בהעברה: ${charge.payment_reference}` : null,
      `לתשלום: ${url}`,
    ]
      .filter(Boolean)
      .join('\n'),
    entityType: 'collection_charge',
    entityId: charge.id,
    manual: Boolean(actorUserId),
    reply: {
      kind: 'debt',
      payload: { charge_ids: ids },
      options: [
        { key: 'paid', label: 'שילמתי' },
        { key: 'defer', label: 'בקשת דחייה' },
      ],
      ttlHours: 24 * 7,
    },
  })
  if (!res.ok) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: res.error ?? 'שליחת התזכורת נכשלה' }
  }
  await admin
    .from('collection_charges')
    .update({ reminder_count: n, gap_reminder_sent_at: new Date().toISOString() })
    .in('id', ids)
    .eq('client_id', clientId)
  return { ok: true }
}

export async function handleDebtReply(admin: SupabaseClient, clientId: string, chargeIds: string[], choice: string) {
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('client_id', clientId)
    .in('id', chargeIds)
    .eq('status', 'sent')
  const debt = (data ?? []) as unknown as ReminderCharge[]
  if (!debt.length) return 'תודה, החוב כבר סגור.'
  const today = israelToday(new Date(), await tenantTimezone(admin, clientId))
  const paid = choice === 'paid'
  await admin
    .from('collection_charges')
    .update({ resident_claim: paid ? 'paid' : 'defer', reminder_paused_until: addDays(today, paid ? 5 : 7) })
    .eq('client_id', clientId)
    .in('id', debt.map((c) => c.id))
  const name = residentOf(debt[0])?.full_name || 'דייר'
  const total = debt.reduce((s, c) => s + remainingOf(c), 0)
  await openException(admin, {
    clientId,
    projectId: debt[0].project_id,
    kind: 'collection_debt',
    dedupeKey: `debt_reply:${debt[0].id}:${choice}:${today}`,
    title: paid ? `${name} מדווח ששילם` : `${name} מבקש דחייה בתשלום`,
    detail: `חוב פתוח ${money(total)} ₪. התזכורות הושהו ל־${paid ? 5 : 7} ימים.`,
    entityType: 'collection_charge',
    entityId: debt[0].id,
    payload: { claim: choice, charge_ids: debt.map((c) => c.id) },
  })
  return paid ? 'תודה על העדכון. נבדוק את התשלום מול הבנק.' : 'הבקשה הועברה להנהלת הבניין. התזכורות הושהו לשבוע.'
}

async function debtSummary(admin: SupabaseClient, clientId: string, debt: ReminderCharge[]) {
  const ids = debt.map((c) => c.id)
  const { data } = await admin
    .from('automation_messages')
    .select('template, channel, created_at, reply_choice')
    .eq('client_id', clientId)
    .eq('entity_type', 'collection_charge')
    .in('entity_id', ids)
    .order('created_at')
    .limit(20)
  const history = (data ?? []).map(
    (m) => `${String(m.created_at).slice(0, 10)} ${m.template === 'charge_new' ? 'חיוב' : 'תזכורת'} (${m.channel ?? '-'})${m.reply_choice ? ` · תשובה: ${m.reply_choice === 'paid' ? 'שילמתי' : 'בקשת דחייה'}` : ''}`
  )
  return {
    total: debt.reduce((s, c) => s + remainingOf(c), 0),
    charges: debt.map((c) => ({ id: c.id, title: c.title, remaining: remainingOf(c), due_date: c.due_date })),
    history,
  }
}

export async function runCollectionReminders(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const cfg = policyConfig(policy)
  const today = israelToday(new Date(), await tenantTimezone(admin, clientId))
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('client_id', clientId)
    .eq('status', 'sent')
    .is('bank_transaction_id', null)
    .lt('due_date', today)
    .gte('due_date', addDays(today, -180))
    .order('due_date')
    .limit(1000)
  const rows = (data ?? []) as unknown as ReminderCharge[]
  if (!rows.length) return 0
  const stale = await staleBankBuildings(admin, clientId)

  let handled = 0
  let sent = 0
  for (const debt of groupDebts(rows)) {
    const charge = debt[0]
    if (stale.has(charge.project_id)) continue
    const latest = debt.reduce((a, c) => ((c.gap_reminder_sent_at ?? '') > (a.gap_reminder_sent_at ?? '') ? c : a), charge)
    const paused = debt.map((c) => c.reminder_paused_until ?? '').sort().pop() || null
    const count = Math.max(...debt.map((c) => c.reminder_count))
    const step = nextReminderStep(
      { due_date: charge.due_date, reminder_count: count, gap_reminder_sent_at: latest.gap_reminder_sent_at, reminder_paused_until: paused },
      cfg,
      new Date(),
      await tenantTimezone(admin, clientId)
    )
    if (step === 'wait') continue
    const r = residentOf(charge)
    const name = r?.full_name || 'דייר'
    const total = debt.reduce((s, c) => s + remainingOf(c), 0)
    if (total <= 0) continue
    const detail = `${debt.length} חיובים פתוחים · ${money(total)} ₪`
    if (step === 'escalate') {
      const summary = await debtSummary(admin, clientId, debt)
      if (
        await openException(admin, {
          clientId,
          projectId: charge.project_id,
          kind: 'collection_debt',
          dedupeKey: `collection_debt:${charge.id}`,
          title: `חוב פתוח אחרי ${count} תזכורות: ${name}${r?.apartment_number ? ` (דירה ${r.apartment_number})` : ''}`,
          detail: [detail, ...summary.charges.map((c) => `${c.title}: ${money(c.remaining)} ₪`), ...summary.history].join('\n'),
          entityType: 'collection_charge',
          entityId: charge.id,
          payload: summary,
        })
      )
        handled++
      continue
    }
    const decision = decideAutomation(policy, { confident: Boolean(phoneOf(charge)) })
    if (decision === 'ask') {
      if (
        await openException(admin, {
          clientId,
          projectId: charge.project_id,
          kind: 'collection_reminder',
          dedupeKey: `collection_reminder:${charge.id}:${count + 1}`,
          title: `לשלוח תזכורת תשלום ל${name}`,
          detail,
          entityType: 'collection_charge',
          entityId: charge.id,
        })
      )
        handled++
      continue
    }
    if (sent >= 50) break
    const res = await sendCollectionReminder(admin, clientId, charge.id)
    if (res.ok) {
      sent++
      handled++
    }
  }
  return handled
}
