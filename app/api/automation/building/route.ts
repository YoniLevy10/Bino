import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isComposioMailEnabled } from '@/lib/composio/composio-connections'
import { plusAddress } from '@/lib/automation/mailbox'
import { automationBuildingBodySchema } from '@/lib/api-body-schemas'
import { PAID_ADDON_KEYS } from '@/lib/addons/paid-addons'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { requireClientPaidAddon } from '@/lib/require-paid-addon'
import { INBOX_ITEM_SELECT, inboxAddress, newInboxLocalPart } from '@/lib/automation/expense-inbox'
import { backfillLinkedAccount } from '@/lib/automation/open-banking'
import { fillBuildingAccountFromFinancy } from '@/lib/automation/bank-sync'
import { automationError, automationRead, automationWrite, projectIdParam } from '@/lib/automation/route'
import { projectBelongsToClient } from '@/lib/automation/store'
import { cancelStandingOrder } from '@/lib/automation/standing-orders'
import { loadUnitRates, parseUnitRatesCsv, unitKey } from '@/lib/automation/unit-rates'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

type InboxRow = { local_part: string; allowed_senders: string[]; match_keywords: string[]; is_active: boolean }

async function inboxView(admin: SupabaseClient, clientId: string, row: InboxRow | null) {
  if (!row) return null
  let address = inboxAddress(row.local_part)
  if (!address && isComposioMailEnabled()) {
    const { data } = await admin
      .from('expense_mailboxes')
      .select('email_address')
      .eq('client_id', clientId)
      .eq('status', 'active')
      .order('created_at')
      .limit(1)
    address = plusAddress((data?.[0]?.email_address as string | null) ?? null, row.local_part)
  }
  return {
    address,
    allowed_senders: row.allowed_senders,
    match_keywords: row.match_keywords ?? [],
    is_active: row.is_active,
  }
}

type ResidentRow = { id: string; full_name: string | null; apartment_number: string | null }

function unitRows(residents: ResidentRow[], rates: Awaited<ReturnType<typeof loadUnitRates>>) {
  const units = new Map<string, { unit_label: string; residents: Array<{ id: string; name: string }> }>()
  for (const r of residents) {
    const k = unitKey(r.apartment_number)
    if (!k) continue
    const u = units.get(k) ?? { unit_label: r.apartment_number!.trim(), residents: [] }
    u.residents.push({ id: r.id, name: r.full_name || 'דייר' })
    units.set(k, u)
  }
  for (const [k, r] of rates) if (!units.has(k)) units.set(k, { unit_label: r.unit_label, residents: [] })
  return [...units.entries()]
    .map(([k, u]) => ({
      unit_key: k,
      ...u,
      amount: rates.get(k)?.amount ?? null,
      payer_resident_id: rates.get(k)?.payer_resident_id ?? null,
      exempt: rates.get(k)?.exempt ?? false,
    }))
    .sort((a, b) => a.unit_label.localeCompare(b.unit_label, 'he', { numeric: true }))
}

export async function GET(req: Request) {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const projectId = projectIdParam(req)
  if (!projectId) return automationError('חסר project_id')
  if (!(await projectBelongsToClient(admin, clientId, projectId))) return automationError('הבניין לא נמצא', 404)

  const [accounts, links, inbox, items, plan, bank, residents, orders, rules, rates] = await Promise.all([
    admin.from('bank_accounts').select('id, display_name, account_type, currency').eq('client_id', clientId).neq('provider', 'csv').limit(200),
    admin.from('building_bank_links').select('bank_account_id, project_id').eq('client_id', clientId).limit(200),
    admin
      .from('building_expense_inboxes')
      .select('local_part, allowed_senders, match_keywords, is_active')
      .eq('client_id', clientId)
      .eq('project_id', projectId)
      .maybeSingle(),
    admin
      .from('expense_inbox_items')
      .select(INBOX_ITEM_SELECT)
      .eq('client_id', clientId)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(50),
    admin
      .from('building_collection_plans')
      .select('default_amount, billing_day, due_days, is_active')
      .eq('client_id', clientId)
      .eq('project_id', projectId)
      .maybeSingle(),
    admin
      .from('building_bank_accounts')
      .select('display_name, bank_code, branch_number, account_number, iban, last_import_at, last_sync_at')
      .eq('client_id', clientId)
      .eq('project_id', projectId)
      .eq('is_active', true)
      .maybeSingle(),
    admin.from('residents').select('id, full_name, apartment_number').eq('client_id', clientId).eq('project_id', projectId).is('deleted_at', null).limit(1000),
    admin.from('collection_standing_orders').select('id, resident_id, card_last4, max_amount, status, consent_at').eq('client_id', clientId).eq('project_id', projectId).neq('status', 'cancelled').limit(500),
    admin.from('bank_ignore_rules').select('id, label, reason').eq('client_id', clientId).eq('project_id', projectId).limit(100),
    loadUnitRates(admin, clientId, projectId).catch(() => null),
  ])
  if (!rates || [accounts, links, inbox, items, plan, bank, residents, orders, rules].some((r) => r.error)) return automationError('טעינת הגדרות הבניין נכשלה', 500)
  const linked = new Map((links.data ?? []).map((l) => [l.bank_account_id as string, l.project_id as string]))
  return NextResponse.json({
    bank_accounts: (accounts.data ?? []).map((a) => ({ ...a, linked_project_id: linked.get(a.id as string) ?? null })),
    expense_inbox: await inboxView(admin, clientId, inbox.data),
    expense_items: items.data ?? [],
    collection_plan: plan.data ?? null,
    bank_account: bank.data ?? null,
    units: unitRows((residents.data ?? []) as ResidentRow[], rates),
    missing_units: (residents.data ?? []).filter((r) => !unitKey(r.apartment_number as string | null)).map((r) => r.full_name as string),
    standing_orders: (orders.data ?? []).map((o) => ({
      ...o,
      resident_name: (residents.data ?? []).find((r) => r.id === o.resident_id)?.full_name ?? '',
    })),
    ignore_rules: rules.data ?? [],
  })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-building', automationBuildingBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId, userId } = auth.ctx
  const body = auth.body
  const projectId = body.project_id
  if (!(await projectBelongsToClient(admin, clientId, projectId))) return automationError('הבניין לא נמצא', 404)

  switch (body.action) {
    case 'link_bank': {
      const { data: account } = await admin
        .from('bank_accounts')
        .select('id')
        .eq('id', body.bank_account_id)
        .eq('client_id', clientId)
        .maybeSingle()
      if (!account) return automationError('חשבון הבנק לא נמצא', 404)
      const { error } = await admin
        .from('building_bank_links')
        .insert({ client_id: clientId, project_id: projectId, bank_account_id: body.bank_account_id, created_by: userId })
      if (error?.code === '23505') return automationError('החשבון כבר מקושר לבניין', 409)
      if (error) return automationError('קישור החשבון נכשל', 500)
      const updated = await backfillLinkedAccount(admin, clientId, body.bank_account_id, projectId)
      const filled = await fillBuildingAccountFromFinancy(admin, clientId, projectId, body.bank_account_id)
      return NextResponse.json({ ok: true, transactions_linked: updated, account_filled: filled })
    }
    case 'unlink_bank': {
      const { data: removed, error } = await admin
        .from('building_bank_links')
        .delete()
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .eq('bank_account_id', body.bank_account_id)
        .select('id')
      if (error) return automationError('ניתוק החשבון נכשל', 500)
      if (removed?.length) {
        await admin
          .from('bank_transactions')
          .update({ project_id: null })
          .eq('client_id', clientId)
          .eq('project_id', projectId)
          .eq('bank_account_id', body.bank_account_id)
          .in('match_status', ['unmatched', 'suggested'])
      }
      return NextResponse.json({ ok: true })
    }
    case 'expense_inbox': {
      if (!isBuildingFinancePlatformEnabled()) return automationError('הנהלת חשבונות בניין כבויה', 503)
      const patch = {
        ...(body.allowed_senders ? { allowed_senders: body.allowed_senders.map((s) => s.toLowerCase()) } : {}),
        ...(body.match_keywords ? { match_keywords: body.match_keywords } : {}),
        ...(body.is_active !== undefined ? { is_active: body.is_active } : {}),
      }
      const { error: insErr } = await admin.from('building_expense_inboxes').upsert(
        { client_id: clientId, project_id: projectId, local_part: newInboxLocalPart() },
        { onConflict: 'client_id,project_id', ignoreDuplicates: true }
      )
      if (insErr) return automationError('יצירת תיבת ההוצאות נכשלה', 500)
      if (Object.keys(patch).length) {
        const { error } = await admin
          .from('building_expense_inboxes')
          .update(patch)
          .eq('client_id', clientId)
          .eq('project_id', projectId)
        if (error) return automationError('עדכון תיבת ההוצאות נכשל', 500)
      }
      const { data } = await admin
        .from('building_expense_inboxes')
        .select('local_part, allowed_senders, match_keywords, is_active')
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .maybeSingle()
      return NextResponse.json({ ok: true, expense_inbox: await inboxView(admin, clientId, data) })
    }
    case 'collection_plan': {
      const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
      if (!addon.ok) return addon.response
      const { error } = await admin.from('building_collection_plans').upsert(
        {
          client_id: clientId,
          project_id: projectId,
          default_amount: body.default_amount,
          billing_day: body.billing_day,
          due_days: body.due_days,
          is_active: body.is_active,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'client_id,project_id' }
      )
      return error ? automationError('שמירת תוכנית הגבייה נכשלה', 500) : NextResponse.json({ ok: true })
    }
    case 'unit_rates':
    case 'unit_rates_csv': {
      const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
      if (!addon.ok) return addon.response
      const input: Array<{ unit_label: string; amount: number | null; exempt: boolean; payer_resident_id?: string | null }> =
        body.action === 'unit_rates' ? body.rates : parseUnitRatesCsv(body.csv)
      if (!input.length) return automationError('לא נמצאו שורות תקינות. כל שורה צריכה דירה וסכום.')
      const payers = input.flatMap((r) => (r.payer_resident_id ? [r.payer_resident_id] : []))
      if (payers.length) {
        const { data } = await admin.from('residents').select('id').eq('client_id', clientId).eq('project_id', projectId).in('id', payers)
        if ((data?.length ?? 0) !== new Set(payers).size) return automationError('המשלם לא נמצא בבניין')
      }
      const existing = await loadUnitRates(admin, clientId, projectId)
      const rows = new Map<string, Record<string, unknown>>()
      for (const r of input) {
        const k = unitKey(r.unit_label)
        if (!k) continue
        rows.set(k, {
          client_id: clientId,
          project_id: projectId,
          unit_key: k,
          unit_label: r.unit_label,
          amount: r.exempt ? null : r.amount,
          exempt: r.exempt,
          payer_resident_id: r.payer_resident_id === undefined ? (existing.get(k)?.payer_resident_id ?? null) : r.payer_resident_id,
          updated_at: new Date().toISOString(),
        })
      }
      const { error } = await admin.from('building_unit_rates').upsert([...rows.values()], { onConflict: 'client_id,project_id,unit_key' })
      return error ? automationError('שמירת התעריפים נכשלה', 500) : NextResponse.json({ ok: true, saved: rows.size })
    }
    case 'standing_order': {
      const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
      if (!addon.ok) return addon.response
      const { data: order } = await admin
        .from('collection_standing_orders')
        .select('id')
        .eq('id', body.order_id)
        .eq('client_id', clientId)
        .eq('project_id', projectId)
        .neq('status', 'cancelled')
        .maybeSingle()
      if (!order) return automationError('הוראת הקבע לא נמצאה', 404)
      if (body.status === 'cancelled') await cancelStandingOrder(admin, clientId, body.order_id)
      else await admin.from('collection_standing_orders').update({ status: body.status, updated_at: new Date().toISOString() }).eq('id', body.order_id).eq('client_id', clientId)
      return NextResponse.json({ ok: true })
    }
    case 'remove_ignore_rule': {
      await admin.from('bank_ignore_rules').delete().eq('id', body.rule_id).eq('client_id', clientId).eq('project_id', projectId)
      return NextResponse.json({ ok: true })
    }
  }
}
