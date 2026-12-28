import { NextResponse } from 'next/server'
import { automationPolicyBodySchema } from '@/lib/api-body-schemas'
import { PAID_ADDON_KEYS, clientHasPaidAddon } from '@/lib/addons/paid-addons'
import { canOrgRoleWrite } from '@/lib/auth-api/org-role'
import {
  BUILDING_EXPENSE_RECEIPTS_BUCKET,
  RECEIPT_SIGNED_URL_TTL_SEC,
  decodeReceiptStoragePath,
} from '@/lib/building-finance/receipt-storage'
import { requireClientPaidAddon } from '@/lib/require-paid-addon'
import { AUTOMATION_ACTION_LABELS, COLLECTIONS_ACTIONS, policyConfig } from '@/lib/automation/policy'
import { expenseAiUsage } from '@/lib/automation/expense-reader'
import { loadSetupStatus } from '@/lib/automation/setup'
import { automationError, automationRead, automationWrite } from '@/lib/automation/route'
import { EXCEPTION_SELECT, loadPolicies, loadSettings, type AutomationException } from '@/lib/automation/store'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  const { admin, clientId } = auth.ctx
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  try {
    if (new URL(req.url).searchParams.get('summary') === '1') {
      const [open, done, policies] = await Promise.all([
        admin.from('automation_exceptions').select('id').eq('client_id', clientId).eq('status', 'open').limit(100),
        admin
          .from('automation_activity')
          .select('minutes_saved')
          .eq('client_id', clientId)
          .eq('actor', 'system')
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(1000),
        loadPolicies(admin, clientId),
      ])
      if (open.error || done.error) return automationError('טעינת האוטומציה נכשלה', 500)
      const rows = done.data ?? []
      return NextResponse.json({
        open_exceptions: open.data?.length ?? 0,
        active: Object.values(policies).some((p) => p.mode !== 'off'),
        last_30_days: {
          automatic_actions: rows.length,
          minutes_saved: rows.reduce((sum, r) => sum + Number(r.minutes_saved || 0), 0),
        },
      })
    }
    const [policies, exceptions, activity] = await Promise.all([
      loadPolicies(admin, clientId),
      admin
        .from('automation_exceptions')
        .select(EXCEPTION_SELECT)
        .eq('client_id', clientId)
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(100),
      admin
        .from('automation_activity')
        .select('id, project_id, action, summary, entity_type, entity_id, actor, minutes_saved, created_at')
        .eq('client_id', clientId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1000),
    ])
    if (exceptions.error || activity.error) return automationError('טעינת האוטומציה נכשלה', 500)
    const queue = (exceptions.data ?? []) as AutomationException[]
    const bankProjects = [...new Set(queue.filter((e) => e.kind === 'bank_unmatched' && e.project_id).map((e) => e.project_id!))]
    const expenseIds = queue.filter((e) => e.kind === 'expense_review' && e.entity_id).map((e) => e.entity_id!)
    const needsWorkers = queue.some((e) => e.kind === 'ticket_assign')
    const [projects, collections, workers, charges, items] = await Promise.all([
      admin.from('projects').select('id, name, is_active').eq('client_id', clientId).order('name').limit(500),
      clientHasPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections),
      needsWorkers
        ? admin.from('workers').select('id, full_name').eq('client_id', clientId).eq('is_active', true).is('deleted_at', null).limit(200)
        : Promise.resolve({ data: [] }),
      bankProjects.length
        ? admin
            .from('collection_charges')
            .select('id, project_id, amount, paid_amount, period_label, residents ( full_name, apartment_number )')
            .eq('client_id', clientId)
            .in('project_id', bankProjects)
            .in('status', ['sent', 'draft'])
            .order('created_at', { ascending: false })
            .limit(500)
        : Promise.resolve({ data: [] }),
      expenseIds.length
        ? admin.from('expense_inbox_items').select('id, receipt_url, channel').eq('client_id', clientId).in('id', expenseIds)
        : Promise.resolve({ data: [] }),
    ])
    const documents: Record<string, { url: string | null; channel: string }> = {}
    const paths = (items.data ?? []).map((i) => ({ id: i.id as string, channel: i.channel as string, path: decodeReceiptStoragePath(i.receipt_url as string | null) }))
    const signed = paths.some((p) => p.path)
      ? await admin.storage
          .from(BUILDING_EXPENSE_RECEIPTS_BUCKET)
          .createSignedUrls(paths.flatMap((p) => (p.path ? [p.path] : [])), RECEIPT_SIGNED_URL_TTL_SEC)
      : { data: [] }
    const urlByPath = new Map((signed.data ?? []).map((d) => [d.path, d.signedUrl]))
    for (const p of paths) documents[p.id] = { url: (p.path && urlByPath.get(p.path)) || null, channel: p.channel }

    const expenseProjects = [...new Set(queue.filter((e) => (e.kind === 'expense_missing' || e.kind === 'expense_reconcile') && e.project_id).map((e) => e.project_id!))]
    const [pros, openExpenses, settings, ai, setup] = await Promise.all([
      queue.some((e) => e.kind === 'ticket_vendor')
        ? admin.from('professionals').select('id, full_name, trade').eq('client_id', clientId).eq('is_active', true).is('deleted_at', null).limit(200)
        : Promise.resolve({ data: [] }),
      expenseProjects.length
        ? admin.from('building_expenses').select('id, project_id, amount, vendor_name, expense_date').eq('client_id', clientId).in('project_id', expenseProjects).eq('payment_status', 'unpaid').is('voided_at', null).order('expense_date', { ascending: false }).limit(200)
        : Promise.resolve({ data: [] }),
      loadSettings(admin, clientId),
      expenseAiUsage(admin, clientId),
      loadSetupStatus(admin, clientId),
    ])

    const rows = activity.data ?? []
    const automatic = rows.filter((r) => r.actor === 'system')
    return NextResponse.json({
      policies: Object.values(policies).map((p) => ({
        ...p,
        config: policyConfig(p),
        label: AUTOMATION_ACTION_LABELS[p.action],
        available: !COLLECTIONS_ACTIONS.has(p.action) || collections,
      })),
      exceptions: queue,
      projects: (projects.data ?? []).filter((p) => p.is_active !== false).map((p) => ({ id: p.id, name: p.name })),
      workers: workers.data ?? [],
      charges: charges.data ?? [],
      documents,
      professionals: pros.data ?? [],
      open_expenses: openExpenses.data ?? [],
      settings: { paused: settings.paused, demo: settings.demo },
      expense_ai: ai,
      setup,
      access: { write: canOrgRoleWrite(auth.ctx.role), admin: auth.ctx.role === 'admin', collections },
      activity: rows.slice(0, 200),
      last_30_days: {
        automatic_actions: automatic.length,
        minutes_saved: automatic.reduce((sum, r) => sum + Number(r.minutes_saved || 0), 0),
      },
    })
  } catch {
    return automationError('טעינת האוטומציה נכשלה', 500)
  }
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-policy', automationPolicyBodySchema)
  if (!auth.ok) return auth.response
  const { admin, clientId, userId } = auth.ctx
  const { action, mode, config } = auth.body
  if (mode !== 'off' && COLLECTIONS_ACTIONS.has(action)) {
    const addon = await requireClientPaidAddon(admin, clientId, PAID_ADDON_KEYS.collections)
    if (!addon.ok) return addon.response
  }
  const { error } = await admin.from('automation_policies').upsert(
    {
      client_id: clientId,
      action,
      mode,
      ...(config ? { config } : {}),
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_id,action' }
  )
  if (error) return automationError('שמירת ההגדרה נכשלה', 500)
  return NextResponse.json({ ok: true })
}
