import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanReporterName, normalizeReporterPhone } from '@/lib/residents/report-reporter-contact'

const CLIENT = '11111111-1111-1111-1111-111111111111'
const PROJECT = '22222222-2222-2222-2222-222222222222'
const PHONE = '972501234567'

type Row = Record<string, unknown>
let db: Record<string, Row[]>
let failResidents = false

function from(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  let op: 'select' | 'insert' | 'update' = 'select'
  let payload: Row = {}
  const run = () => {
    if (table === 'residents' && failResidents) return { data: null, error: { message: 'boom' } }
    const rows = (db[table] ??= [])
    if (op === 'insert') {
      const row = { id: `${table}-${rows.length + 1}`, deleted_at: null, ticket_number: 7, ...payload }
      rows.push(row)
      return { data: [row], error: null }
    }
    const hit = rows.filter((r) => filters.every((f) => f(r)))
    if (op === 'update') hit.forEach((r) => Object.assign(r, payload))
    return { data: hit, error: null }
  }
  const one = async () => {
    const { data, error } = run()
    return { data: data?.[0] ?? null, error }
  }
  const q = {
    select: () => q,
    limit: () => q,
    insert: (row: Row) => ((op = 'insert'), (payload = row), q),
    update: (row: Row) => ((op = 'update'), (payload = row), q),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
    or: (expr: string) => {
      const pairs = expr.split(',').map((part) => part.split('.eq.'))
      filters.push((r) => pairs.some(([k, v]) => r[k] === v))
      return q
    },
    single: one,
    maybeSingle: one,
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  }
  return q
}

vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdmin: () => ({ from }) }))
vi.mock('@/lib/auth-api/api-auth', () => ({
  requireSessionClientId: vi.fn().mockResolvedValue({ ok: false, response: null }),
}))
vi.mock('@/lib/shared/rate-limit', () => {
  const ok = async () => ({ isLimited: false })
  return {
    checkAuthenticatedPostRouteLimit: ok,
    checkIpPostRouteLimit: ok,
    checkPublicReportSourceBurstLimit: ok,
    checkPublicReportSourceHourlyLimit: ok,
    checkPublicReportClientHourlyCeiling: ok,
  }
})
vi.mock('@/lib/plans/plan-quota-check', () => ({
  checkTicketsMonthlyQuota: vi.fn().mockResolvedValue({ ok: true }),
}))
vi.mock('@/lib/assign-ticket-worker', () => ({ autoAssignTicketFromProject: vi.fn() }))
vi.mock('@/lib/push/push-notifications', () => ({ notifyNewTicketPush: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/shared/logging', () => ({
  getLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
  getAuditLogger: () => ({ logTicketCreated: vi.fn(), logFailedOperation: vi.fn() }),
}))

import { POST } from '@/app/api/create-ticket/route'

function post(extra: Record<string, string> = {}) {
  const body = new FormData()
  const fields = {
    client_id: CLIENT,
    project_code: 'BMK1',
    description: 'נזילה בלובי',
    source: 'web_form',
    reporter_name: 'דנה כהן',
    reporter_phone: '050-123-4567',
    ...extra,
  }
  for (const [k, v] of Object.entries(fields)) body.append(k, v)
  return POST(new Request('http://localhost/api/create-ticket', { method: 'POST', body }))
}

const resident = (extra: Row = {}) => ({
  id: 'r1',
  client_id: CLIENT,
  project_id: PROJECT,
  full_name: 'שם קיים',
  phone: `+${PHONE}`,
  normalized_phone: PHONE,
  deleted_at: null,
  ...extra,
})

beforeEach(() => {
  failResidents = false
  db = {
    projects: [{ id: PROJECT, client_id: CLIENT, project_code: 'BMK1', name: 'בניין' }],
    clients: [{ id: CLIENT }],
    residents: [],
    tickets: [],
    pending_resident_join_requests: [],
  }
})

describe('reporter contact validation', () => {
  it.each(['0501234567', '050-123-4567', '+972 50 123 4567', '+972-050-1234567', '00972501234567', '\u202a0501234567\u202c'])(
    'normalizes %s',
    (raw) => expect(normalizeReporterPhone(raw)).toBe(PHONE)
  )
  it('accepts landlines and international numbers', () => {
    expect(normalizeReporterPhone('03-1234567')).toBe('97231234567')
    expect(normalizeReporterPhone('+33 6 12 34 56 78')).toBe('33612345678')
  })
  it.each(['', '12345', '05012345', '05012345678', 'abc0501234567', '501234567'])('rejects %s', (raw) =>
    expect(normalizeReporterPhone(raw)).toBeNull()
  )
  it('cleans names', () => {
    expect(cleanReporterName('  דנה   כהן ')).toBe('דנה כהן')
    expect(cleanReporterName('12')).toBeNull()
    expect(cleanReporterName('א')).toBeNull()
  })
})

describe('POST /api/create-ticket reporter registration', () => {
  it('adds a new reporter to residents and links the ticket', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(db.residents).toHaveLength(1)
    expect(db.residents[0]).toMatchObject({
      client_id: CLIENT,
      project_id: PROJECT,
      full_name: 'דנה כהן',
      phone: `+${PHONE}`,
      normalized_phone: PHONE,
    })
    expect(db.tickets[0]).toMatchObject({ reporter_phone: PHONE, resident_id: db.residents[0].id })
    expect(db.pending_resident_join_requests).toHaveLength(0)
  })

  it('keeps an existing resident unchanged', async () => {
    db.residents.push(resident({ normalized_phone: null, phone: '0501234567' }))
    await post()
    expect(db.residents).toHaveLength(1)
    expect(db.residents[0].full_name).toBe('שם קיים')
    expect(db.tickets[0].resident_id).toBe('r1')
  })

  it('fills a WhatsApp stub and closes its pending request', async () => {
    db.residents.push(resident({ full_name: 'דייר WhatsApp' }))
    db.pending_resident_join_requests.push({
      client_id: CLIENT,
      project_id: PROJECT,
      reporter_phone_normalized: PHONE,
      status: 'pending',
    })
    await post()
    expect(db.residents[0].full_name).toBe('דנה כהן')
    expect(db.pending_resident_join_requests[0].status).toBe('approved')
  })

  it.each([{ deleted_at: '2026-01-01' }, { project_id: 'other' }])('leaves %o to the manager', async (extra) => {
    db.residents.push(resident(extra))
    const res = await post()
    expect(res.status).toBe(200)
    expect(db.residents).toEqual([resident(extra)])
    expect(db.tickets[0].resident_id).toBeNull()
    expect(db.pending_resident_join_requests[0]).toMatchObject({ status: 'pending', suggested_name: 'דנה כהן' })
  })

  it('still creates the ticket when resident lookup fails', async () => {
    failResidents = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await post()).status).toBe(200)
    expect(db.pending_resident_join_requests).toHaveLength(1)
  })

  it('rejects invalid contact details', async () => {
    expect((await post({ reporter_phone: '123' })).status).toBe(400)
    expect((await post({ reporter_name: '' })).status).toBe(400)
    expect(db.tickets).toHaveLength(0)
  })

  it('does not register reporters of manual tickets', async () => {
    expect((await post({ source: 'manual' })).status).toBe(200)
    expect(db.residents).toHaveLength(0)
    expect(db.pending_resident_join_requests).toHaveLength(1)
  })
})
