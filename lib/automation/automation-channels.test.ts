import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ingest = vi.fn()
const ledger = vi.fn()
const media = vi.fn()

vi.mock('@/lib/automation/expense-inbox', async (orig) => ({
  ...(await orig<typeof import('@/lib/automation/expense-inbox')>()),
  ingestExpenseDocument: (...a: unknown[]) => ingest(...a),
}))
vi.mock('@/lib/unit-ledger', () => ({ postLedgerPaymentForCharge: (...a: unknown[]) => ledger(...a) }))
vi.mock('@/lib/addons/paid-addons', async (orig) => ({
  ...(await orig<typeof import('@/lib/addons/paid-addons')>()),
  clientHasPaidAddon: async () => true,
}))
vi.mock('@/lib/whatsapp/whatsapp-media', () => ({ downloadWhatsAppMedia: (...a: unknown[]) => media(...a) }))

import { confirmCardPayment, reconcileCardPayments, startCardPayment } from '@/lib/automation/card-payments'
import { isMessagingWindow } from '@/lib/automation/engine'
import { encryptProviderCredentials } from '@/lib/automation/finance-provider'
import { looksLikeExpense, parseGmailMessage, parseOutlookMessage, plusAddress, routeMailToBuilding, syncClientMailboxes, type BuildingMailRule } from '@/lib/automation/mailbox'
import { findExpenseBuilding, handleWhatsAppExpense, parseExpenseCaption } from '@/lib/automation/whatsapp-expense'
import { createMailConnectLink, isComposioMailEnabled } from '@/lib/composio/composio-connections'
import { parseIncomingWhatsAppMessage } from '@/lib/whatsapp/whatsapp-parser'

type Row = Record<string, unknown>

/** Minimal in-memory stand-in for the Supabase query builder. */
function fakeDb(tables: Record<string, Row[]>) {
  let seq = 0
  const from = (name: string) => {
    const rows = (tables[name] ??= [])
    const filters: Array<(r: Row) => boolean> = []
    let op: 'select' | 'update' | 'insert' | 'upsert' | 'delete' = 'select'
    let values: Row = {}
    let conflict: string[] = []
    let single = false
    const run = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      let out: Row[] = hit
      if (op === 'update') hit.forEach((r) => Object.assign(r, values))
      if (op === 'delete') tables[name] = rows.filter((r) => !hit.includes(r))
      if (op === 'insert' || op === 'upsert') {
        const dup = op === 'upsert' && rows.some((r) => conflict.every((k) => r[k] === values[k]))
        if (dup) out = []
        else {
          const now = new Date().toISOString()
          const row = { id: `id-${++seq}`, created_at: now, updated_at: now, status: 'pending', result: null, ...values }
          rows.push(row)
          out = [row]
        }
      }
      const copy = out.map((r) => ({ ...r }))
      return { data: single ? (copy[0] ?? null) : copy, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      limit: () => q,
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), q),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      gte: (k: string, v: string) => (filters.push((r) => String(r[k]) >= v), q),
      update: (v: Row) => ((op = 'update'), (values = v), q),
      insert: (v: Row) => ((op = 'insert'), (values = v), q),
      upsert: (v: Row, o: { onConflict: string }) => ((op = 'upsert'), (values = v), (conflict = o.onConflict.split(',')), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: () => ((single = true), q),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

function mockHttp(handler: (url: string, body: Row) => unknown) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Row) : {}
    return new Response(JSON.stringify(handler(String(url), body)), { status: 200 })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => {
  vi.stubEnv('AUTOMATION_ENABLED', 'true')
  vi.stubEnv('FINANCE_SYNC_ENABLED', 'true')
  vi.stubEnv('COMPOSIO_MAIL_ENABLED', 'true')
  vi.stubEnv('COMPOSIO_API_KEY', 'test')
  vi.stubEnv('BUILDING_BANK_SCRAPER_SECRET', 'secret')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://bino.example')
  vi.stubEnv('BUILDING_FINANCE_ENABLED', 'true')
  ingest.mockReset().mockResolvedValue({ status: 'pending_review', itemId: 'i1' })
  ledger.mockReset()
  media.mockReset().mockResolvedValue({ buffer: Buffer.from('%PDF-1.4') })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const rules: BuildingMailRule[] = [
  { project_id: 'a', local_part: 'aaaaaaaaaaaa', allowed_senders: [], match_keywords: ['340123456'], project_name: 'הרצל 10' },
  { project_id: 'b', local_part: 'bbbbbbbbbbbb', allowed_senders: ['@water.co.il'], match_keywords: [], project_name: 'הרצל 1' },
]
const mail = (o: Partial<Parameters<typeof routeMailToBuilding>[0]>) => ({ from: 'x@y.com', to: ['office@gmail.com'], subject: '', body: '', filenames: [], ...o })

describe('mailbox routing', () => {
  it('builds and follows a per-building address', () => {
    const addr = plusAddress('office@gmail.com', 'aaaaaaaaaaaa')!
    expect(addr).toBe('office+aaaaaaaaaaaa@gmail.com')
    expect(routeMailToBuilding(mail({ to: [`Office <${addr}>`] }), rules)).toBe('a')
    expect(looksLikeExpense(mail({ to: [addr] }), rules)).toBe(true)
  })

  it('matches keywords, whole building names and a single allowed sender', () => {
    expect(routeMailToBuilding(mail({ body: 'מספר לקוח 340123456' }), rules)).toBe('a')
    expect(routeMailToBuilding(mail({ subject: 'חשבונית הרצל 10' }), rules)).toBe('a')
    expect(routeMailToBuilding(mail({ from: 'bill@water.co.il' }), rules)).toBe('b')
    expect(routeMailToBuilding(mail({ subject: 'חשבונית' }), rules)).toBeNull()
    expect(looksLikeExpense(mail({ subject: 'תמונות מהאירוע' }), rules)).toBe(false)
  })

  it('parses Gmail and Outlook messages', () => {
    const g = parseGmailMessage({
      id: 'g1',
      payload: {
        headers: [{ name: 'From', value: 'IEC <a@iec.co.il>' }, { name: 'Delivered-To', value: 'o+x@gmail.com' }, { name: 'Subject', value: 'חשבונית' }],
        parts: [
          { mimeType: 'text/plain', body: { data: Buffer.from('שלום').toString('base64url') } },
          { mimeType: 'application/pdf', filename: 'inv.pdf', body: { attachmentId: 'att', size: 100 } },
        ],
      },
    })
    expect(g.body).toBe('שלום')
    expect(g.to).toEqual(['o+x@gmail.com'])
    expect(g.attachments[0].id).toBe('att')
    const o = parseOutlookMessage({ id: 'o1', from: { emailAddress: { name: 'A', address: 'a@b.com' } }, toRecipients: [{ emailAddress: { address: 'c@d.com' } }] })
    expect(o.from).toBe('A <a@b.com>')
    expect(o.to).toEqual(['c@d.com'])
  })
})

describe('Composio mail intake', () => {
  it('stays off without the flag', () => {
    vi.stubEnv('COMPOSIO_MAIL_ENABLED', '')
    expect(isComposioMailEnabled()).toBe(false)
  })

  it('creates a tenant-scoped connect link without paid instant tools', async () => {
    const http = mockHttp((url) =>
      url.endsWith('/link') ? { redirect_url: 'https://connect.composio.dev/x', connected_account_id: 'ca_1' } : { session_id: 's1' }
    )
    expect(await createMailConnectLink('c1', 'gmail', 'https://bino.example/automation')).toEqual({ url: 'https://connect.composio.dev/x', accountId: 'ca_1' })
    const session = JSON.parse(String(http.mock.calls[0][1]?.body))
    expect(session).toMatchObject({ user_id: 'bino-client:c1', instant: false, toolkits: { enable: ['gmail'] } })
  })

  it('ingests a building invoice once', async () => {
    const tables: Record<string, Row[]> = {
      expense_mailboxes: [{ id: 'm1', client_id: 'c1', provider: 'gmail', connected_account_id: 'ca_1', email_address: 'o@gmail.com', status: 'active', last_synced_at: null }],
      building_expense_inboxes: [{ client_id: 'c1', project_id: 'a', local_part: 'aaaaaaaaaaaa', allowed_senders: [], match_keywords: [], is_active: true, projects: { name: 'הרצל 10' } }],
    }
    const db = fakeDb(tables)
    const http = mockHttp((_, body) => {
      const ep = String(body.endpoint)
      if (ep.endsWith('/messages')) return { status: 200, data: { messages: [{ id: 'g1' }] } }
      if (ep.includes('/attachments/')) return { status: 200, data: { data: Buffer.from('%PDF-1.4').toString('base64url') } }
      return {
        status: 200,
        data: {
          id: 'g1',
          payload: {
            headers: [{ name: 'From', value: 'a@iec.co.il' }, { name: 'Subject', value: 'חשבונית חשמל הרצל 10' }],
            parts: [{ mimeType: 'application/pdf', filename: 'inv.pdf', body: { attachmentId: 'att', size: 100 } }],
          },
        },
      }
    })
    expect(await syncClientMailboxes(db, 'c1')).toBe(1)
    expect(ingest.mock.calls[0][1]).toMatchObject({ projectId: 'a', channel: 'email', fileName: 'inv.pdf' })
    expect(await syncClientMailboxes(db, 'c1')).toBe(0)
    expect(ingest).toHaveBeenCalledTimes(1)
    const first = JSON.parse(String(http.mock.calls[0][1]?.body))
    expect(first).toMatchObject({ user_id: 'bino-client:c1', connected_account_id: 'ca_1', method: 'GET' })
  })

  it('marks a revoked mailbox as needing reconnection', async () => {
    const tables: Record<string, Row[]> = {
      expense_mailboxes: [{ id: 'm1', client_id: 'c1', provider: 'outlook', connected_account_id: 'ca_1', status: 'active', last_synced_at: null }],
      building_expense_inboxes: [{ client_id: 'c1', project_id: 'a', local_part: 'aaaaaaaaaaaa', allowed_senders: [], is_active: true }],
    }
    mockHttp(() => ({ status: 401, data: {} }))
    await syncClientMailboxes(fakeDb(tables), 'c1')
    expect(tables.expense_mailboxes[0].status).toBe('error')
  })
})

describe('WhatsApp expenses', () => {
  const doc = (caption: string, from = '972501111111') =>
    parseIncomingWhatsAppMessage({ entry: [{ changes: [{ value: { messages: [{ id: 'w1', from, type: 'document', document: { id: 'md', caption, filename: 'a.pdf' } }] } }] }] })!
  const tables = (): Record<string, Row[]> => ({
    automation_policies: [{ client_id: 'c1', action: 'expense_intake', mode: 'approve', config: {} }],
    workers: [{ client_id: 'c1', phone: '0501111111', extra_phones: [], is_active: true, deleted_at: null }],
    projects: [{ id: 'a', client_id: 'c1', name: 'הרצל 10', project_code: 'H10', is_active: true }],
  })

  it('only reacts to an explicit expense caption', () => {
    expect(parseExpenseCaption('הוצאה הרצל 10')).toBe('הרצל 10')
    expect(parseExpenseCaption('חשבונית: הרצל')).toBe('הרצל')
    expect(parseExpenseCaption('יש נזילה')).toBeNull()
    expect(parseExpenseCaption('הוצאות')).toBeNull()
    expect(findExpenseBuilding('h10', [{ id: 'a', name: 'הרצל 10', project_code: 'H10' }])?.id).toBe('a')
  })

  it('keeps document captions out of the ticket text', () => {
    const m = doc('הוצאה הרצל 10')
    expect(m.textBody).toBe('')
    expect(m.documentCaption).toBe('הוצאה הרצל 10')
  })

  it('accepts staff and ignores residents', async () => {
    const db = fakeDb(tables())
    expect(await handleWhatsAppExpense(db, { clientId: 'c1', message: doc('הוצאה הרצל 10', '972509999999'), managerPhone: null })).toBeNull()
    expect(ingest).not.toHaveBeenCalled()
    expect(await handleWhatsAppExpense(db, { clientId: 'c1', message: doc('הוצאה הרצל 10'), managerPhone: null })).toContain('הרצל 10')
    expect(ingest.mock.calls[0][1]).toMatchObject({ projectId: 'a', channel: 'whatsapp', fileName: 'a.pdf' })
  })
})

describe('card payments', () => {
  const token = '00000000-0000-4000-8000-000000000001'
  function setup() {
    const tables: Record<string, Row[]> = {
      collection_charges: [{ id: 'ch1', client_id: 'c1', project_id: 'a', resident_id: 'r1', unit_id: null, title: 'ועד', amount: 250, status: 'sent', public_token: token, residents: { full_name: 'דנה' } }],
      finance_provider_connections: [{ id: 'f1', client_id: 'c1', project_id: null, provider: 'sumit', external_company_id: '42', credentials_enc: encryptProviderCredentials('key'), is_test: true, is_active: true, card_payments_enabled: true }],
      finance_sync_outbox: [],
    }
    return { tables, db: fakeDb(tables) }
  }
  function sumit(payment: Row) {
    return mockHttp((url) => {
      if (url.includes('customers')) return { Status: 0, Data: { CustomerID: 7 } }
      if (url.includes('beginredirect')) return { Status: 0, Data: { RedirectURL: 'https://pay.sumit.example/1' } }
      if (url.includes('payments/get')) return { Status: 0, Data: { Payment: payment } }
      return { Status: 0, Data: { Payments: [payment], HasNextPage: false } }
    })
  }
  const good = { ID: 99, ValidPayment: true, ExternalIdentifier: 'ch1', CustomerID: 7, Amount: 250 }

  it('creates one link and settles only a verified payment', async () => {
    const { tables, db } = setup()
    const http = sumit(good)
    expect(await startCardPayment(db, token)).toEqual({ ok: true, url: 'https://pay.sumit.example/1' })
    const calls = http.mock.calls.length
    expect(await startCardPayment(db, token)).toEqual({ ok: true, url: 'https://pay.sumit.example/1' })
    expect(http.mock.calls.length).toBe(calls)

    sumit({ ...good, Amount: 1 })
    expect(await confirmCardPayment(db, token, 99)).toBe(false)
    expect(tables.collection_charges[0].status).toBe('sent')

    sumit(good)
    expect(await confirmCardPayment(db, token, 99)).toBe(true)
    expect(tables.collection_charges[0]).toMatchObject({ status: 'paid', payment_confirm_source: 'sumit' })
    expect(await reconcileCardPayments(db, 'c1')).toBe(0)
    expect(ledger).toHaveBeenCalledTimes(1)
  })

  it('reconciles a payment when the resident never returned', async () => {
    const { tables, db } = setup()
    sumit(good)
    await startCardPayment(db, token)
    expect(await reconcileCardPayments(db, 'c1')).toBe(1)
    expect(tables.collection_charges[0].status).toBe('paid')
  })

  it('flags a card payment on an already closed charge', async () => {
    const { tables, db } = setup()
    sumit(good)
    await startCardPayment(db, token)
    tables.collection_charges[0].status = 'paid'
    await reconcileCardPayments(db, 'c1')
    expect(tables.automation_exceptions).toHaveLength(1)
    expect(ledger).not.toHaveBeenCalled()
  })
})

describe('messaging window', () => {
  it('blocks nights and Saturdays in Israel', () => {
    expect(isMessagingWindow(new Date('2026-12-28T10:00:00Z'))).toBe(true)
    expect(isMessagingWindow(new Date('2026-12-28T20:00:00Z'))).toBe(false)
    expect(isMessagingWindow(new Date('2026-12-26T10:00:00Z'))).toBe(false)
  })
})
