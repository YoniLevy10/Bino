import { createHash, randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureLedgerChargeEntry } from '@/lib/unit-ledger'
import { sendResidentSMS } from '@/lib/sms/sms-send'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { findFinanceConnection } from '@/lib/automation/finance-provider'
import { isFinanceSyncEnabled } from '@/lib/automation/flags'
import { decideAutomation, policyConfig, type AutomationPolicy } from '@/lib/automation/policy'
import { openException, recordActivity, releaseActivity } from '@/lib/automation/store'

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
}

export function israelToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(now)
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
  const today = opts.today ?? israelToday()
  const { data: residents, error } = await admin
    .from('residents')
    .select('id, unit_id, apartment_number, is_renter, created_at')
    .eq('client_id', plan.client_id)
    .eq('project_id', plan.project_id)
    .is('deleted_at', null)
    .limit(500)
  if (error) throw new Error(error.message)

  const { data: existing, error: exErr } = await admin
    .from('collection_charges')
    .select('resident_id, unit_id')
    .eq('client_id', plan.client_id)
    .eq('project_id', plan.project_id)
    .eq('period_label', period)
    .neq('status', 'cancelled')
    .limit(1000)
  if (exErr) throw new Error(exErr.message)
  const taken = new Set<string>()
  for (const c of existing ?? []) {
    if (c.resident_id) taken.add(c.resident_id as string)
    if (c.unit_id) taken.add(c.unit_id as string)
  }

  const batchId = randomUUID()
  const amount = Number(plan.default_amount)
  const dueDate = addDays(today, plan.due_days)
  let created = 0
  let skipped = 0
  for (const r of pickBillableResidents((residents ?? []) as PlanResident[])) {
    if (taken.has(r.id) || (r.unit_id && taken.has(r.unit_id))) {
      skipped++
      continue
    }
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
        currency: 'ILS',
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
  const today = israelToday()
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
        detail: `${Number(plan.default_amount)} ₪ לכל דירה`,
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
  charge: { due_date: string | null; reminder_count: number; gap_reminder_sent_at: string | null },
  cfg: { max_reminders: number; reminder_gap_days: number },
  now = new Date()
): ReminderStep {
  if (!charge.due_date || charge.due_date >= israelToday(now)) return 'wait'
  const last = charge.gap_reminder_sent_at ? Date.parse(charge.gap_reminder_sent_at) : 0
  if (last && now.getTime() - last < cfg.reminder_gap_days * 86_400_000) return 'wait'
  return charge.reminder_count >= cfg.max_reminders ? 'escalate' : 'remind'
}

type ReminderCharge = {
  id: string
  project_id: string
  title: string
  amount: number
  payment_reference: string | null
  public_token: string
  due_date: string | null
  reminder_count: number
  gap_reminder_sent_at: string | null
  residents:
    | { full_name: string | null; phone: string | null; normalized_phone: string | null }
    | Array<{ full_name: string | null; phone: string | null; normalized_phone: string | null }>
    | null
}

const REMINDER_SELECT =
  'id, project_id, title, amount, payment_reference, public_token, due_date, reminder_count, gap_reminder_sent_at, residents ( full_name, phone, normalized_phone )'

function residentOf(c: ReminderCharge) {
  return Array.isArray(c.residents) ? c.residents[0] : c.residents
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
  const charge = data as unknown as ReminderCharge
  const r = residentOf(charge)
  const phone = (r?.normalized_phone || r?.phone || '').trim()
  if (!phone) return { ok: false, error: 'לדייר אין מספר טלפון' }

  const n = charge.reminder_count + 1
  const key = `collection_reminder:${charge.id}:${n}`
  const claimed = await recordActivity(admin, {
    clientId,
    projectId: charge.project_id,
    action: 'collection_reminders',
    dedupeKey: key,
    summary: `נשלחה תזכורת ${n} ל${r?.full_name || 'דייר'}`,
    entityType: 'collection_charge',
    entityId: charge.id,
    actor: actorUserId ? 'manager' : 'system',
  })
  if (!claimed) return { ok: false, error: 'התזכורת כבר נשלחה' }

  const [{ data: client }, { data: bank }] = await Promise.all([
    admin.from('clients').select('sms_sender_name').eq('id', clientId).maybeSingle(),
    admin
      .from('building_bank_accounts')
      .select('bank_code, branch_number, account_number, iban')
      .eq('client_id', clientId)
      .eq('project_id', charge.project_id)
      .eq('is_active', true)
      .maybeSingle(),
  ])
  const account = [bank?.bank_code, bank?.branch_number, bank?.account_number].filter(Boolean).join('-') || bank?.iban
  const card = isFinanceSyncEnabled()
    ? await findFinanceConnection(admin, clientId, charge.project_id, { cardOnly: true })
    : null
  const body = [
    `שלום ${r?.full_name || 'דייר/ת'},`,
    `${charge.title} בסך ${Number(charge.amount).toFixed(2)} שח עדיין פתוח.`,
    account ? `להעברה לחשבון הוועד: ${account}` : null,
    charge.payment_reference ? `נא לציין בהעברה: ${charge.payment_reference}` : null,
    card ? `לתשלום באשראי: ${getPublicPayUrl(charge.public_token)}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  const ok = await sendResidentSMS(phone, body, client?.sms_sender_name ?? null, clientId)
  if (!ok) {
    await releaseActivity(admin, clientId, key)
    return { ok: false, error: 'שליחת התזכורת נכשלה' }
  }
  await admin
    .from('collection_charges')
    .update({ reminder_count: n, gap_reminder_sent_at: new Date().toISOString() })
    .eq('id', charge.id)
    .eq('client_id', clientId)
  return { ok: true }
}

export async function runCollectionReminders(admin: SupabaseClient, clientId: string, policy: AutomationPolicy) {
  if (policy.mode === 'off') return 0
  const cfg = policyConfig(policy)
  const { data } = await admin
    .from('collection_charges')
    .select(REMINDER_SELECT)
    .eq('client_id', clientId)
    .eq('status', 'sent')
    .is('bank_transaction_id', null)
    .lt('due_date', israelToday())
    .gte('due_date', addDays(israelToday(), -90))
    .order('due_date')
    .limit(200)

  let handled = 0
  let sent = 0
  for (const charge of (data ?? []) as unknown as ReminderCharge[]) {
    const step = nextReminderStep(charge, cfg)
    if (step === 'wait') continue
    const name = residentOf(charge)?.full_name || 'דייר'
    const detail = `${charge.title} · ${Number(charge.amount)} ₪`
    if (step === 'escalate') {
      if (
        await openException(admin, {
          clientId,
          projectId: charge.project_id,
          kind: 'collection_debt',
          dedupeKey: `collection_debt:${charge.id}`,
          title: `חוב פתוח אחרי ${charge.reminder_count} תזכורות: ${name}`,
          detail,
          entityType: 'collection_charge',
          entityId: charge.id,
        })
      )
        handled++
      continue
    }
    const r = residentOf(charge)
    const decision = decideAutomation(policy, { confident: Boolean(r?.normalized_phone || r?.phone) })
    if (decision === 'ask') {
      if (
        await openException(admin, {
          clientId,
          projectId: charge.project_id,
          kind: 'collection_reminder',
          dedupeKey: `collection_reminder:${charge.id}:${charge.reminder_count + 1}`,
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
