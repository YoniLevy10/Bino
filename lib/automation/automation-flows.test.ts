import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sms = vi.fn()
const wa = vi.fn()
const ledger = vi.fn()
const disconnect = vi.fn()

vi.mock('@/lib/sms/sms-send', () => ({
  sendResidentSMS: (...a: unknown[]) => sms(...a),
  sendWorkerSMS: (...a: unknown[]) => sms(...a),
}))
vi.mock('@/lib/whatsapp/whatsapp-resident-outbound', () => ({ sendResidentTextOrTemplate: (...a: unknown[]) => wa(...a) }))
vi.mock('@/lib/push/push-notifications', () => ({ notifyWorkerAssignedPush: async () => undefined, notifyAutomationExceptionsPush: async () => undefined }))
vi.mock('@/lib/unit-ledger', () => ({ postLedgerPaymentForCharge: (...a: unknown[]) => ledger(...a) }))
vi.mock('@/lib/composio/composio-connections', async (orig) => ({
  ...(await orig<typeof import('@/lib/composio/composio-connections')>()),
  deleteConnectedAccount: (...a: unknown[]) => disconnect(...a),
}))
vi.mock('@/lib/assign-ticket-worker', () => ({
  assignTicketToWorker: async (db: SupabaseClient, p: { ticketId: string; workerId: string }) => {
    await db.from('tickets').update({ status: 'ASSIGNED', assigned_worker_id: p.workerId }).eq('id', p.ticketId)
    return { ok: true }
  },
}))

import { syncBuildingExpense, voidBuildingExpense } from '@/lib/automation/accounting'
import { cleanupAutomationForUser, shutdownClientAutomation } from '@/lib/automation/cleanup'
import { handleChargeOpened, sendCollectionReminder } from '@/lib/automation/collections'
import { defaultProfile } from '@/lib/automation/dispatch-ranking'
import { claimExpenseAi } from '@/lib/automation/expense-reader'
import { encryptProviderCredentials, retryFinanceSync, syncMarker } from '@/lib/automation/finance-provider'
import { enqueueJob, runJobNow } from '@/lib/automation/jobs'
import { handleWaStatuses, replyButtonId, sendAutomationMessage } from '@/lib/automation/messaging'
import { resolvePolicies } from '@/lib/automation/policy'
import { cancelReceiptsForTransaction, issueReceiptsForCharge } from '@/lib/automation/receipts'
import { handleAutomationInbound } from '@/lib/automation/replies'
import { israelTime } from '@/lib/automation/schedule'
import { dispatchTicket, expireDispatch, handleTicketClosed, proposeVisit, submitQuote, vendorView } from '@/lib/automation/tickets'

type Row = Record<string, unknown>

const DEFAULTS: Record<string, Row> = {
  automation_jobs: { status: 'pending', attempts: 0, max_attempts: 5 },
  automation_exceptions: { status: 'open' },
  finance_sync_outbox: { status: 'pending', result: null },
  ticket_dispatches: { status: 'offered', worker_id: null, professional_id: null },
  ticket_visits: { status: 'proposed' },
  ticket_quotes: { status: 'pending' },
  automation_messages: { replied_at: null },
}

/** In-memory stand-in for the Supabase query builder. */
function fakeDb(tables: Record<string, Row[]>, rpc: Record<string, (args: Row) => unknown> = {}) {
  let clock = 0
  const get = (r: Row, k: string) => {
    const [col, key] = k.split('->>')
    return key ? (r[col] as Row | undefined)?.[key] : r[col]
  }
  const from = (name: string) => {
    const rows = (tables[name] ??= [])
    const filters: Array<(r: Row) => boolean> = []
    let op = 'select'
    let values: Row = {}
    let conflict: string[] = []
    let ignore = false
    let single = false
    let sort: [string, boolean] | null = null
    let max = Infinity
    const run = () => {
      let out = rows.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') out.forEach((r) => Object.assign(r, values))
      if (op === 'delete') for (const r of out) rows.splice(rows.indexOf(r), 1)
      if (op === 'insert' || op === 'upsert') {
        const dup = op === 'upsert' ? rows.find((r) => conflict.every((k) => r[k] === values[k])) : undefined
        if (dup) {
          if (!ignore) Object.assign(dup, values)
          out = ignore ? [] : [dup]
        } else {
          const at = new Date(Date.now() + ++clock).toISOString()
          const row = { id: randomUUID(), created_at: at, updated_at: at, ...DEFAULTS[name], ...values }
          rows.push(row)
          out = [row]
        }
      }
      if (sort) {
        const [k, asc] = sort
        out = [...out].sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? '')) * (asc ? 1 : -1))
      }
      const copy = out.slice(0, max).map((r) => ({ ...r }))
      return { data: single ? (copy[0] ?? null) : copy, count: copy.length, error: null }
    }
    const where = (f: (r: Row) => boolean) => (filters.push(f), q)
    const q: Record<string, unknown> = {
      select: () => q,
      order: (k: string, o?: { ascending?: boolean }) => ((sort = [k, o?.ascending !== false]), q),
      limit: (n: number) => ((max = n), q),
      eq: (k: string, v: unknown) => where((r) => get(r, k) === v),
      neq: (k: string, v: unknown) => where((r) => get(r, k) !== v),
      is: (k: string, v: unknown) => where((r) => (get(r, k) ?? null) === v),
      not: (k: string, _o: string, v: unknown) => where((r) => (get(r, k) ?? null) !== v),
      in: (k: string, v: unknown[]) => where((r) => v.includes(get(r, k))),
      gte: (k: string, v: string) => where((r) => String(get(r, k)) >= v),
      gt: (k: string, v: string) => where((r) => String(get(r, k)) > v),
      lte: (k: string, v: string) => where((r) => String(get(r, k)) <= v),
      lt: (k: string, v: string) => where((r) => String(get(r, k)) < v),
      like: (k: string, v: string) => where((r) => String(get(r, k)).startsWith(v.replace('%', ''))),
      update: (v: Row) => ((op = 'update'), (values = v), q),
      insert: (v: Row) => ((op = 'insert'), (values = v), q),
      upsert: (v: Row, o: { onConflict: string; ignoreDuplicates?: boolean }) => ((op = 'upsert'), (values = v), (conflict = o.onConflict.split(',')), (ignore = Boolean(o.ignoreDuplicates)), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: () => ((single = true), q),
      single: () => ((single = true), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    }
    return q
  }
  return {
    from,
    rpc: async (name: string, args: Row) => ({ data: rpc[name]?.(args) ?? null, error: null }),
    storage: { from: () => ({ download: async () => ({ data: new Blob(['%PDF-1.4']) }) }) },
  } as unknown as SupabaseClient
}

function sumit(handler: (path: string, body: Row) => unknown) {
  const calls: Array<{ path: string; body: Row }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    const body = JSON.parse(String(init?.body ?? '{}')) as Row
    calls.push({ path, body })
    const data = handler(path, body)
    if (data instanceof Error) throw data
    return new Response(JSON.stringify({ Status: 0, Data: data ?? {} }), { status: 200 })
  }))
  return calls
}

const C = 'c1'
const policies = (...actions: string[]) => actions.map((action) => ({ client_id: C, action, mode: 'auto', config: {} }))
const policy = (action: string) => resolvePolicies([{ action, mode: 'auto', config: {} }])[action as 'ticket_assign']
const connection = (extra: Row = {}): Row => ({
  id: 'conn', client_id: C, project_id: null, provider: 'sumit', external_company_id: '42',
  credentials_enc: encryptProviderCredentials('key'), is_test: true, is_active: true,
  card_payments_enabled: true, documents_final: true, standing_orders_enabled: true, ...extra,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(israelTime('2026-12-28', 10))
  vi.stubEnv('AUTOMATION_ENABLED', 'true')
  vi.stubEnv('AUTOMATION_REPLY_SECRET', 'secret')
  vi.stubEnv('FINANCE_SYNC_ENABLED', 'true')
  vi.stubEnv('BUILDING_FINANCE_ENABLED', 'true')
  vi.stubEnv('BUILDING_BANK_SCRAPER_SECRET', 'secret')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://bino.example')
  sms.mockReset().mockResolvedValue(true)
  wa.mockReset().mockResolvedValue({ sent: true, waMessageId: 'wamid.1' })
  ledger.mockReset()
  disconnect.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('messaging', () => {
  const msg = { clientId: C, dedupeKey: 'k1', phone: '0501234567', audience: 'resident' as const, template: 'charge_new' as const, params: ['דנה', 'ועד', '300', 'https://x'] }
  const client = { id: C, whatsapp_phone_number_id: 'p', whatsapp_access_token: 't' }

  it('sends once over WhatsApp and falls back to SMS on a late failure', async () => {
    const tables: Record<string, Row[]> = { clients: [{ ...client }] }
    const db = fakeDb(tables)
    expect((await sendAutomationMessage(db, msg)).channel).toBe('whatsapp')
    expect((await sendAutomationMessage(db, msg)).status).toBe('duplicate')
    await handleWaStatuses(db, [{ id: 'wamid.1', status: 'failed' }])
    await handleWaStatuses(db, [{ id: 'wamid.1', status: 'failed' }])
    expect(sms).toHaveBeenCalledTimes(1)
    expect(tables.automation_messages[0]).toMatchObject({ channel: 'sms', status: 'sent' })
  })

  it('uses SMS when WhatsApp is unavailable', async () => {
    wa.mockResolvedValue({ sent: false, errorMessage: 'no template' })
    expect((await sendAutomationMessage(fakeDb({ clients: [{ ...client }] }), msg)).channel).toBe('sms')
  })

  it('defers during quiet hours, honours opt-out and never sends in demo', async () => {
    vi.setSystemTime(israelTime('2026-12-28', 22))
    const tables: Record<string, Row[]> = { clients: [{ ...client }] }
    const db = fakeDb(tables)
    expect((await sendAutomationMessage(db, msg)).status).toBe('deferred')
    expect(tables.automation_jobs[0].kind).toBe('send_message')

    vi.setSystemTime(israelTime('2026-12-29', 10))
    await sendAutomationMessage(db, { ...msg, dedupeKey: 'k2' })
    await handleAutomationInbound(db, { clientId: C, phone: '0501234567', replyId: null, text: 'הסר' })
    expect((await sendAutomationMessage(db, { ...msg, dedupeKey: 'k3' })).status).toBe('skipped')

    wa.mockClear()
    const demo = fakeDb({ clients: [{ ...client }], automation_settings: [{ client_id: C, demo: true }] })
    expect((await sendAutomationMessage(demo, msg)).channel).toBe('demo')
    expect(wa).not.toHaveBeenCalled()
  })

  it('runs a queued job once and retries failures', async () => {
    const tables: Record<string, Row[]> = {}
    const db = fakeDb(tables)
    await enqueueJob(db, { clientId: C, kind: 'x', dedupeKey: 'j' })
    expect(await enqueueJob(db, { clientId: C, kind: 'x', dedupeKey: 'j' })).toBe(false)
    expect(await runJobNow(db, C, 'j', { x: async () => { throw new Error('boom') } })).toBe('retry')
    expect(tables.automation_jobs[0]).toMatchObject({ status: 'pending', last_error: 'boom' })
  })
})

describe('ticket flow', () => {
  const worker = (id: string, phone: string) => ({ id, client_id: C, full_name: id, phone, extra_phones: [], is_active: true, notify_push: false })
  const setup = (actions: string[]) => {
    const tables: Record<string, Row[]> = {
      clients: [{ id: C }],
      automation_policies: policies(...actions),
      projects: [{ id: 'p1', client_id: C, name: 'הרצל 10', assigned_worker_id: 'w1' }],
      workers: [worker('w1', '0501111111'), worker('w2', '0502222222')],
      worker_dispatch_profiles: ['w1', 'w2'].map((id) => ({ ...defaultProfile(id), client_id: C })),
      tickets: [{
        id: 't1', client_id: C, project_id: 'p1', ticket_number: 7, description: 'נזילה בצינור מים', status: 'NEW',
        priority: 'MEDIUM', assigned_worker_id: null, reporter_phone: '0503333333', created_at: new Date().toISOString(),
      }],
    }
    return { tables, db: fakeDb(tables) }
  }
  const lastMessage = (tables: Record<string, Row[]>) => tables.automation_messages[tables.automation_messages.length - 1]

  it('moves a declined ticket to the next worker and then to the manager', async () => {
    const { tables, db } = setup(['ticket_assign'])
    await dispatchTicket(db, C, 't1')
    expect(tables.tickets[0].assigned_worker_id).toBe('w1')
    const offer = lastMessage(tables)
    const decline = replyButtonId(offer.id as string, 'decline')
    expect(await handleAutomationInbound(db, { clientId: C, phone: '0509999999', replyId: decline, text: '' })).toContain('לא פעיל')
    await handleAutomationInbound(db, { clientId: C, phone: '0501111111', replyId: decline, text: '' })
    expect(tables.tickets[0].assigned_worker_id).toBe('w2')
    await expireDispatch(db, C, tables.ticket_dispatches[1].id as string)
    expect(tables.tickets[0].status).toBe('NEW')
    expect(tables.automation_exceptions[0].kind).toBe('ticket_assign')
  })

  it('sends a secure link to an external vendor', async () => {
    const { tables, db } = setup(['ticket_assign', 'ticket_vendor'])
    tables.workers = []
    tables.professionals = [{ id: 'v1', client_id: C, full_name: 'כהן', trade: 'אינסטלטור', phone: '0504444444', extra_phones: [], is_active: true, use_count: 0 }]
    await dispatchTicket(db, C, 't1')
    expect(tables.tickets[0].status).toBe('PROFESSIONAL_ESCORT')
    const token = /\/pay\/vendor\/([\w-]+)/.exec(String(lastMessage(tables).body))![1]
    expect(await vendorView(db, token)).toMatchObject({ ticket_number: 7, reporter_phone: null })
    expect(await vendorView(db, 'x'.repeat(32))).toBeNull()
  })

  it('schedules a visit, approves quotes under the cap and reopens a failed fix', async () => {
    const { tables, db } = setup(['ticket_schedule', 'ticket_quote', 'ticket_verify'])
    Object.assign(tables.tickets[0], { status: 'IN_PROGRESS', assigned_worker_id: 'w1' })
    const slot = israelTime('2026-12-30', 12).toISOString()
    await proposeVisit(db, C, 't1', [slot])
    await handleAutomationInbound(db, { clientId: C, phone: '0503333333', replyId: replyButtonId(lastMessage(tables).id as string, 's0'), text: '' })
    expect(tables.ticket_visits[0]).toMatchObject({ status: 'confirmed', chosen_at: slot })
    expect(tables.calendar_events[0].starts_at).toBe(slot)

    expect(await submitQuote(db, { clientId: C, ticketId: 't1', workerId: 'w1', amount: 400 })).toMatchObject({ status: 'approved' })
    expect(await submitQuote(db, { clientId: C, ticketId: 't1', workerId: 'w1', amount: 5000 })).toMatchObject({ status: 'pending' })
    await submitQuote(db, { clientId: C, ticketId: 't1', workerId: 'w1', amount: 4500 })
    expect(tables.automation_exceptions.filter((e) => e.kind === 'ticket_quote' && e.status === 'open')).toHaveLength(1)

    Object.assign(tables.tickets[0], { status: 'CLOSED', closed_at: new Date().toISOString() })
    await handleTicketClosed(db, C, 't1')
    await handleAutomationInbound(db, { clientId: C, phone: '0503333333', replyId: null, text: 'לא תוקן' })
    expect(tables.tickets[0]).toMatchObject({ status: 'ASSIGNED', is_recurring: true })
  })
})

describe('collections flow', () => {
  const resident = { full_name: 'דנה', phone: '0501234567', normalized_phone: null, apartment_number: '4', email: null }
  const charge = (id: string, due: string, extra: Row = {}): Row => ({
    id, client_id: C, project_id: 'p1', resident_id: 'r1', unit_id: null, title: 'ועד בית', amount: 300, paid_amount: 0,
    status: 'sent', due_date: due, reminder_count: 0, public_token: `tok-${id}`, payment_reference: 'REF1', residents: resident, ...extra,
  })

  it('notifies a new charge and sends one consolidated reminder', async () => {
    const tables: Record<string, Row[]> = {
      clients: [{ id: C }],
      projects: [{ id: 'p1', client_id: C, name: 'הרצל 10' }],
      building_bank_accounts: [{ client_id: C, project_id: 'p1', is_active: true, bank_code: '12', branch_number: '600', account_number: '12345' }],
      collection_charges: [charge('a', '2026-11-01', { paid_amount: 100 }), charge('b', '2026-12-01')],
    }
    const db = fakeDb(tables)
    await handleChargeOpened(db, C, 'b')
    expect(String(tables.automation_messages[0].sms_body)).toContain('12-600-12345')
    await sendCollectionReminder(db, C, 'b')
    const reminder = tables.automation_messages[1]
    expect(String(reminder.body)).toContain('500')
    await handleAutomationInbound(db, { clientId: C, phone: '0501234567', replyId: replyButtonId(reminder.id as string, 'paid'), text: '' })
    expect(tables.collection_charges.every((c) => c.resident_claim === 'paid')).toBe(true)
    expect(tables.automation_exceptions[0].kind).toBe('collection_debt')
  })

  it('issues a receipt for a bank transfer and cancels it on revoke', async () => {
    const calls = sumit((path) => (path.includes('getdetails') ? { Document: { IsDraft: false } } : { DocumentID: 11, DocumentDownloadURL: 'https://sumit.example/r.pdf' }))
    const tables: Record<string, Row[]> = {
      clients: [{ id: C }],
      finance_provider_connections: [connection()],
      collection_charges: [charge('a', '2026-12-01', { status: 'paid', paid_amount: 300, payment_confirm_source: 'bank_match' })],
      bank_payment_allocations: [{ id: 'al1', client_id: C, transaction_id: 'tx1', charge_id: 'a', amount: 300, created_at: new Date().toISOString() }],
    }
    const db = fakeDb(tables)
    expect(await issueReceiptsForCharge(db, C, 'a', policy('payment_receipts'))).toBe(1)
    expect(await issueReceiptsForCharge(db, C, 'a', policy('payment_receipts'))).toBe(0)
    expect(tables.payment_receipts[0]).toMatchObject({ provider: 'sumit', status: 'issued', document_id: '11' })
    await cancelReceiptsForTransaction(db, C, 'tx1')
    expect(tables.payment_receipts[0].status).toBe('cancelled')
    expect(tables.finance_sync_outbox.some((o) => o.operation === 'cancel')).toBe(true)
    expect(calls.filter((c) => c.path === '/accounting/documents/create/')).toHaveLength(1)
  })

  it('checks an uncertain standing-order charge before charging again', async () => {
    let attempts = 0
    const calls = sumit((path) => {
      if (path === '/billing/payments/charge/') {
        attempts++
        return new Error('network')
      }
      if (path === '/billing/payments/list/') return { Payments: [{ ID: 9, ValidPayment: true, CustomerID: 7, Amount: 300, DocumentID: 21 }] }
      if (path.includes('getdetails')) return { Document: { DocumentID: 21, Description: `ועד בית ${syncMarker('a')}` } }
      return {}
    })
    const tables: Record<string, Row[]> = {
      clients: [{ id: C }],
      finance_provider_connections: [connection()],
      collection_charges: [charge('a', '2026-12-01')],
      collection_standing_orders: [{ id: 'so', client_id: C, project_id: 'p1', resident_id: 'r1', connection_id: 'conn', external_customer_id: '7', max_amount: 300, status: 'active' }],
    }
    const db = fakeDb(tables)
    await handleChargeOpened(db, C, 'a')
    const row = tables.finance_sync_outbox[0]
    expect(row.status).toBe('uncertain')
    expect(tables.automation_messages ?? []).toHaveLength(0)
    expect(await retryFinanceSync(db, C, row.id as string)).toEqual({ ok: true })
    expect(attempts).toBe(1)
    expect(calls.some((c) => c.path === '/billing/payments/list/')).toBe(true)
    expect(tables.collection_charges[0]).toMatchObject({ status: 'paid', payment_confirm_source: 'sumit' })
  })
})

describe('expenses and accounting flow', () => {
  it('syncs a manual expense with its file and cancels it when voided', async () => {
    const calls = sumit((path) => (path.includes('getdetails') ? { Document: { IsDraft: false } } : { DocumentID: 5 }))
    const tables: Record<string, Row[]> = {
      finance_provider_connections: [connection()],
      building_expenses: [{ id: 'e1', client_id: C, project_id: 'p1', vendor_name: 'כהן', amount: 400, currency: 'ILS', expense_date: '2026-12-20', receipt_url: `storage:${C}/p1/a.pdf`, payment_status: 'paid' }],
    }
    const db = fakeDb(tables)
    await syncBuildingExpense(db, C, 'e1', policy('accounting_sync'))
    const sent = calls.find((c) => c.path === '/accounting/documents/addexpense/')!.body
    expect(sent).toMatchObject({ IsDraft: false, ExpenseFilename: 'a.pdf' })
    expect(sent.Payments).toBeTruthy()
    await voidBuildingExpense(db, C, 'e1')
    expect(calls.some((c) => c.path === '/accounting/documents/cancel/')).toBe(true)
  })

  it('enforces the monthly AI quota', async () => {
    vi.stubEnv('EXPENSE_INBOX_AI_ENABLED', 'true')
    let used = 0
    const db = fakeDb({ automation_settings: [{ client_id: C, expense_ai_enabled: true, expense_ai_quota: 1 }] }, {
      consume_expense_ai_quota: (a) => (used < Number(a.p_quota) ? (++used, true) : false),
    })
    expect(await claimExpenseAi(db, C)).toBe('ok')
    expect(await claimExpenseAi(db, C)).toBe('quota')
  })
})

describe('account deletion', () => {
  it('disconnects mailboxes and stops standing orders', async () => {
    sumit(() => ({}))
    const tables: Record<string, Row[]> = {
      organizations: [{ id: 'o1', client_id: C }],
      organization_users: [{ organization_id: 'o1', user_id: 'u1' }, { organization_id: 'o1', user_id: 'u2' }],
      expense_mailboxes: [{ id: 'm1', client_id: C, connected_account_id: 'ca1', created_by: 'u1' }, { id: 'm2', client_id: C, connected_account_id: 'ca2', created_by: 'u2' }],
      finance_provider_connections: [connection()],
      collection_standing_orders: [{ id: 'so', client_id: C, connection_id: 'conn', external_customer_id: '7', status: 'active' }],
    }
    const db = fakeDb(tables)
    await cleanupAutomationForUser(db, C, 'u1')
    expect(disconnect.mock.calls).toEqual([['ca1']])
    expect(tables.collection_standing_orders[0].status).toBe('active')
    await shutdownClientAutomation(db, C)
    expect(disconnect).toHaveBeenCalledWith('ca2')
    expect(tables.collection_standing_orders[0].status).toBe('cancelled')
    expect(tables.automation_settings[0].paused).toBe(true)
  })
})
