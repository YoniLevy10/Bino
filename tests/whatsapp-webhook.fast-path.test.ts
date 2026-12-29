/** Fast path through the real webhook route: ordering, freshness, fixed replies, typing, kill switch. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
type MetaErr = { httpStatus: number; metaCode?: number }

const h = vi.hoisted(() => ({
  db: {} as Record<string, Array<Record<string, unknown>>>,
  sent: [] as string[],
  fail: null as null | { httpStatus: number; metaCode?: number },
  model: vi.fn(),
  notifyManager: vi.fn(),
  sms: vi.fn(),
  push: vi.fn(),
  media: vi.fn(),
  client: null as unknown,
  typing: vi.fn(),
  events: [] as string[],
  limited: false,
  automation: false,
}))

vi.mock('@/lib/supabase-admin', () => ({ getSupabaseAdmin: () => h.client }))
vi.mock('ai', async (orig) => ({ ...(await orig<object>()), generateText: h.model }))
vi.mock('@/lib/whatsapp/whatsapp-ai-gateway', async (orig) => ({
  ...(await orig<object>()),
  hasAiGatewayAuth: () => true,
  resolveWhatsAppAiModel: () => ({ model: 'mock', modelId: 'mock' }),
}))
vi.mock('@/lib/whatsapp/whatsapp-send', async (orig) => {
  const deliver = (body: string, out?: { current?: MetaErr }) => {
    h.events.push('send')
    if (h.fail) {
      if (out) out.current = h.fail
      return null
    }
    h.sent.push(body)
    return { messages: [{ id: `out-${h.sent.length}` }] }
  }
  return {
    ...(await orig<object>()),
    sendWhatsAppTextMessage: async (_to: string, body: string, _c: unknown, _l: unknown, out?: { current?: MetaErr }) =>
      deliver(body, out),
    sendWhatsAppTemplateMessageWithCredentials: async (
      _to: string, name: string, _p: unknown, _c: unknown, _lang: unknown, _l: unknown, out?: { current?: MetaErr }
    ) => deliver(`[template:${name}]`, out),
    sendWhatsAppTypingIndicator: h.typing,
    sendWhatsAppInteractivePayloadWithCredentials: async () => deliver('[interactive]'),
  }
})
vi.mock('@/lib/sms/sms-send', async (orig) => ({
  ...(await orig<object>()),
  sendManagerSMS: h.sms,
  sendWorkerSMS: h.sms,
  sendResidentSMS: h.sms,
  getManagerPhoneFromEnv: () => undefined,
}))
vi.mock('@/lib/notify/notify-manager-new-ticket', () => ({
  notifyManagerNewTicket: h.notifyManager,
  readWaNotifyManagerOnTicketOpen: async () => false,
}))
vi.mock('@/lib/notify/notify-field-workers-new-ticket', () => ({ notifyAlertWorkersOnNewTicket: async () => {} }))
vi.mock('@/lib/push/push-notifications', async (orig) => ({
  ...(await orig<object>()),
  notifyNewTicketPush: async () => {},
  notifyManagerWhatsAppHandoffPush: h.push,
}))
vi.mock('@/lib/assign-ticket-worker', async (orig) => ({
  ...(await orig<object>()),
  autoAssignTicketFromProject: async () => ({ assigned: false }),
}))
vi.mock('@/lib/ops/predictive-alerts', async (orig) => ({
  ...(await orig<object>()),
  checkAndFlagRecurringIssue: async () => {},
}))
vi.mock('@/lib/whatsapp/whatsapp-media', async (orig) => ({
  ...(await orig<object>()),
  downloadWhatsAppMedia: h.media,
}))
vi.mock('@/lib/errors/error-logs-db', async (orig) => ({
  ...(await orig<object>()),
  insertOperationalErrorLog: async () => {},
  logCriticalOperationalFailure: async () => {},
}))
vi.mock('@/lib/google/google-translate', async (orig) => ({
  ...(await orig<object>()),
  translateToHebrew: async () => null,
}))
vi.mock('@/lib/automation/flags', async (orig) => ({ ...(await orig<object>()), isAutomationEnabled: () => h.automation }))

import { POST } from '@/app/api/webhook/whatsapp/route'
import { getLogger } from '@/lib/shared/logging'
import { isUnscreenedReply } from '@/lib/whatsapp-webhook/inbound-safety-gate'

const CLIENT = 'client-1'
const PHONE = '972501234567'
let seq = 0
const table = (name: string) => (h.db[name] ??= [])

function insertRow(name: string, row: Row): Row {
  seq += 1
  const full: Row = { id: `${name}-${seq}`, created_at: new Date().toISOString(), deleted_at: null, ...row }
  if (name === 'tickets') full.ticket_number = 100 + seq
  table(name).push(full)
  return full
}

const UNIQUE: Record<string, string[]> = {
  processed_webhooks: ['message_id'],
  whatsapp_inbound_locks: ['client_id', 'phone'],
  tickets: ['client_id', 'wa_inbound_message_id'],
}

function query(name: string) {
  const filters: Array<(r: Row) => boolean> = []
  const orders: Array<[string, boolean]> = []
  let limit = Infinity
  let op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  let payload: Row = {}
  let conflict: string[] = []

  const cmp = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)
  const run = () => {
    vi.setSystemTime(Date.now() + 1)
    h.events.push(`${op}:${name}`)
    const rows = table(name)
    if (op === 'insert') {
      const keys = UNIQUE[name]
      if (keys && keys.every((k) => payload[k] != null) && rows.some((r) => keys.every((k) => r[k] === payload[k]))) {
        return { data: null, error: { code: '23505', message: `duplicate key ${keys.join(',')}` } }
      }
      return { data: [insertRow(name, payload)], error: null }
    }
    if (op === 'upsert') {
      const hit = rows.find((r) => conflict.length && conflict.every((k) => r[k] === payload[k]))
      return { data: [hit ? Object.assign(hit, payload) : insertRow(name, payload)], error: null }
    }
    let out = rows.filter((r) => filters.every((f) => f(r)))
    if (op === 'update') out.forEach((r) => Object.assign(r, payload))
    if (op === 'delete') h.db[name] = rows.filter((r) => !out.includes(r))
    for (const [col, asc] of [...orders].reverse()) {
      out = [...out].sort((a, b) => (asc ? 1 : -1) * cmp(a[col], b[col]))
    }
    return { data: out.slice(0, limit).map((r) => ({ ...r })), error: null }
  }
  const one = async (strict: boolean) => {
    const { data, error } = run()
    if (error) return { data: null, error }
    if (data!.length > 1 || (strict && data!.length === 0)) return { data: null, error: { message: 'row count' } }
    return { data: data![0] ?? null, error: null }
  }
  const where = (f: (r: Row) => boolean) => {
    filters.push(f)
    return q
  }
  const q: Record<string, unknown> = {
    select: () => q,
    insert: (r: Row) => ((op = 'insert'), (payload = r), q),
    update: (r: Row) => ((op = 'update'), (payload = r), q),
    upsert: (r: Row, o?: { onConflict?: string }) => ((op = 'upsert'), (payload = r), (conflict = o?.onConflict?.split(',') ?? []), q),
    delete: () => ((op = 'delete'), q),
    eq: (c: string, v: unknown) => where((r) => r[c] === v),
    neq: (c: string, v: unknown) => where((r) => r[c] !== v),
    is: (c: string, v: unknown) => where((r) => (r[c] ?? null) === v),
    in: (c: string, v: unknown[]) => where((r) => v.includes(r[c])),
    lt: (c: string, v: unknown) => where((r) => r[c] != null && cmp(r[c], v) < 0),
    lte: (c: string, v: unknown) => where((r) => r[c] != null && cmp(r[c], v) <= 0),
    gt: (c: string, v: unknown) => where((r) => r[c] != null && cmp(r[c], v) > 0),
    gte: (c: string, v: unknown) => where((r) => r[c] != null && cmp(r[c], v) >= 0),
    not: (c: string, o: string, v: unknown) => (o === 'is' ? where((r) => (r[c] ?? null) !== v) : q),
    or: () => q,
    ilike: () => q,
    like: () => q,
    order: (c: string, o?: { ascending?: boolean }) => (orders.push([c, o?.ascending !== false]), q),
    limit: (n: number) => ((limit = n), q),
    maybeSingle: () => one(false),
    single: () => one(true),
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  }
  return q
}

h.client = {
  from: query,
  rpc: async () => ({ data: [{ is_limited: h.limited, remaining: 99, reset_at: null }], error: null }),
}

function modelSays(action: string, reply = '', language = 'en') {
  h.model.mockResolvedValue({
    text: JSON.stringify({ reply, language, action, ticket_description: null, search_query: null }),
  })
}

async function post(text: string, opts: { id?: string; image?: boolean } = {}) {
  seq += 1
  // Keep message timestamps strictly increasing for history ordering.
  vi.setSystemTime(Date.now() + 1000)
  const id = opts.id ?? `wamid.${seq}`
  const msg = opts.image
    ? { id, from: PHONE, type: 'image', image: { id: 'media-1', caption: text } }
    : { id, from: PHONE, type: 'text', text: { body: text } }
  const body = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'pnid-scope' }, messages: [msg] } }] }] }
  const res = await POST(new NextRequest('http://localhost/api/webhook/whatsapp', { method: 'POST', body: JSON.stringify(body) }))
  return res.status
}

const addResident = (projectId: string) =>
  insertRow('residents', { client_id: CLIENT, project_id: projectId, phone: PHONE, normalized_phone: PHONE, full_name: 'Dana Levi' })
const addTicket = (extra: Row = {}) =>
  insertRow('tickets', {
    client_id: CLIENT, project_id: 'p1', reporter_phone: PHONE, status: 'NEW', source: 'whatsapp',
    description: 'Leak in the lobby ceiling', ...extra,
  })
const addSession = (extra: Row = {}) =>
  insertRow('sessions', {
    client_id: CLIENT, project_id: 'p1', phone_number: PHONE, is_active: true, preferred_language: 'en',
    last_activity_at: new Date().toISOString(), ...extra,
  })
const activeSessions = () => table('sessions').filter((s) => s.is_active)


beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubEnv('WHATSAPP_AI_CHAT_ENABLED', 'true')
  vi.stubEnv('WHATSAPP_AI_CHAT_PILOT_PHONES', '')
  vi.stubEnv('WHATSAPP_APP_SECRET', '')
  vi.stubEnv('WHATSAPP_AI_ENABLED', 'false')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://bino.casa')
  vi.clearAllMocks()
  h.db = {}
  h.sent = []
  h.fail = null
  h.events = []
  h.limited = false
  h.automation = false
  h.typing.mockResolvedValue(undefined)
  vi.stubEnv('WHATSAPP_FAST_PATH', '')
  vi.stubEnv('WHATSAPP_TEST_PHONE_NUMBERS', '')
  h.notifyManager.mockResolvedValue({ smsSent: true })
  h.media.mockResolvedValue(null)
  modelSays('open_ticket')
  insertRow('clients', {
    id: CLIENT, name: 'Test', whatsapp_phone_number_id: 'pnid-scope', whatsapp_access_token: 'tok',
    manager_phone: '972509999999', sms_on_ticket_open: true,
  })
  insertRow('projects', { id: 'p1', client_id: CLIENT, name: 'Herzl Tower', project_code: 'BMK1', address: 'Herzl 10' })
  insertRow('projects', { id: 'p2', client_id: CLIENT, name: 'Rothschild House', project_code: 'BMK2', address: 'Rothschild 20' })
})
afterAll(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const ISSUE = 'The lobby light is flickering on the ground floor'
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

describe('early confirmation', () => {
  beforeEach(() => addResident('p1'))

  it('confirms to the resident while staff notification is still running', async () => {
    let sentDuringNotify = 0
    h.notifyManager.mockImplementation(async () => {
      await tick()
      sentDuringNotify = h.sent.length
      return { smsSent: true }
    })
    expect(await post(ISSUE)).toBe(200)
    expect(sentDuringNotify).toBe(1)
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]).toContain('Herzl Tower')
    expect(table('tickets')[0].wa_confirmation_sent_at).toBeTruthy()
    expect(activeSessions()).toHaveLength(0)
    expect(table('whatsapp_messages').map((m) => m.direction)).toEqual(['in', 'out'])
    expect(table('whatsapp_conversations')[0].last_message_preview).toBeTruthy()
  })

  it('finishes staff work once before surfacing a retryable confirmation failure', async () => {
    h.fail = { httpStatus: 503 }
    let notified = false
    h.notifyManager.mockImplementation(async () => {
      await tick()
      notified = true
      return { smsSent: true }
    })
    expect(await post(ISSUE, { id: 'wamid.f' })).toBe(503)
    expect(notified).toBe(true)
    expect(table('ticket_logs').some((l) => l.action_type === 'CREATED_FROM_WHATSAPP')).toBe(true)
    expect(table('whatsapp_messages')[0].interactive_payload).toMatchObject({ safety_cleared: true })
    expect(activeSessions()).toHaveLength(1)
    h.fail = null
    expect(await post(ISSUE, { id: 'wamid.f' })).toBe(200)
    expect(h.notifyManager).toHaveBeenCalledOnce()
    expect(table('tickets')).toHaveLength(1)
  })

  it('still blocks a duplicate ticket', async () => {
    addTicket({ description: ISSUE, created_at: new Date(Date.now() - 3600_000).toISOString() })
    await post(ISSUE)
    expect(table('tickets')).toHaveLength(1)
  })

  it('gives the model the same history as the sequential path', async () => {
    const conv = insertRow('whatsapp_conversations', { client_id: CLIENT, phone: PHONE })
    insertRow('whatsapp_messages', { client_id: CLIENT, conversation_id: conv.id, direction: 'in', body: 'There is a broken window' })
    vi.setSystemTime(Date.now() + 10)
    insertRow('whatsapp_messages', { client_id: CLIENT, conversation_id: conv.id, direction: 'out', body: 'Where is it?' })
    modelSays('reply', 'Which floor?')
    await post('In the stairwell')
    const prompt = h.model.mock.calls[0][0].prompt as string
    const history = prompt.split('History (old to new):')[1]
    expect(history).toContain('broken window')
    expect(history).toContain('Where is it?')
    expect(history).not.toContain('In the stairwell')
  })

  it('leaves automation replies to automation without calling the model', async () => {
    h.automation = true
    insertRow('automation_messages', {
      client_id: CLIENT, phone: PHONE, audience: 'resident', reply_kind: 'other', replied_at: null,
      reply_payload: { options: [{ key: 'paid', label: 'שילמתי' }] },
    })
    await post('שילמתי')
    expect(h.sent).toEqual(['תודה על העדכון.'])
    expect(h.model).not.toHaveBeenCalled()
    expect(h.typing).not.toHaveBeenCalled()
  })
})

it('uses the resident created by registration in the same turn', async () => {
  addSession({ state: 'awaiting_name_confirm', pending_apartment_detail: 'Dana Levi', pending_ticket_description: ISSUE })
  await post('yes')
  expect(table('residents')).toHaveLength(1)
  expect(table('tickets')[0].resident_id).toBe(table('residents')[0].id)
  expect(table('tickets')[0].reporter_name).toBe('Dana Levi')
})

it('keeps the rate-limit response', async () => {
  h.limited = true
  expect(await post(ISSUE)).toBe(429)
  expect(table('processed_webhooks')).toHaveLength(0)
})

it('logs one timing line without content or phone', async () => {
  addResident('p1')
  const warn = vi.spyOn(getLogger(), 'warn')
  await post(ISSUE)
  const lines = warn.mock.calls.filter((c) => c[1] === 'wa_turn_timing')
  warn.mockRestore()
  expect(lines).toHaveLength(1)
  expect(Object.keys(lines[0][2] as object)).toEqual(
    expect.arrayContaining(['entry', 'prep', 'modelStart', 'modelEnd', 'ticketCreated', 'sent', 'total'])
  )
  const raw = JSON.stringify(lines[0][2])
  expect(raw).not.toContain(PHONE)
  expect(raw).not.toContain('lobby')
})

describe('fixed greetings', () => {
  beforeEach(() => addResident('p1'))

  it.each([
    ['היי', 'שלום!'], ['בוקר טוב', 'שלום!'], ['Hello!', 'Hello!'], ['bonjour', 'Bonjour !'],
    ['תודה רבה', 'בשמחה'], ['thank you', "You're welcome"], ['merci', 'Avec plaisir'],
  ])('%s needs no model', async (text, start) => {
    await post(text)
    expect(h.model).not.toHaveBeenCalled()
    expect(h.typing).not.toHaveBeenCalled()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].startsWith(start)).toBe(true)
    expect(table('tickets')).toHaveLength(0)
  })

  it('answers a repeated greeting and skips the unchanged language save', async () => {
    await post('hello')
    h.events = []
    await post('thanks')
    expect(h.model).not.toHaveBeenCalled()
    expect(h.events.filter((e) => e === 'insert:pending_selections' || e === 'update:pending_selections')).toEqual([])
  })

  it.each(['סבבה', 'בסדר', 'אוקיי', 'hello, there is a leak'])('%s goes to the model', async (text) => {
    modelSays('reply', 'ok', 'he')
    await post(text)
    expect(h.model).toHaveBeenCalledOnce()
  })

  it('a greeting mid-clarification goes to the model', async () => {
    await post('There is a broken window')
    expect(table('tickets')).toHaveLength(0)
    modelSays('reply', 'Where is the window?')
    await post('hello')
    expect(h.model).toHaveBeenCalledTimes(2)
  })

  it('does not answer when AI is off', async () => {
    vi.stubEnv('WHATSAPP_AI_CHAT_ENABLED', 'false')
    await post('hello')
    expect(h.sent.join(' ')).not.toContain('Hello! Building')
  })
})

describe('typing indicator', () => {
  beforeEach(() => addResident('p1'))

  it('is shown once and does not delay the reply', async () => {
    h.typing.mockImplementation(() => tick(5))
    await post(ISSUE, { id: 'wamid.t' })
    expect(h.typing).toHaveBeenCalledOnce()
    expect(h.typing.mock.calls[0][0]).toBe('wamid.t')
  })
  it('is skipped for duplicates', async () => {
    await post(ISSUE, { id: 'wamid.d' })
    h.typing.mockClear()
    await post(ISSUE, { id: 'wamid.d' })
    expect(h.typing).not.toHaveBeenCalled()
  })
  it('is skipped during takeover', async () => {
    insertRow('whatsapp_conversations', { client_id: CLIENT, phone: PHONE, manager_takeover_until: new Date(Date.now() + 600_000).toISOString() })
    await post(ISSUE)
    expect(h.typing).not.toHaveBeenCalled()
    expect(h.model).not.toHaveBeenCalled()
  })
  it('is skipped when AI is off', async () => {
    insertRow('client_whatsapp_ai_chat', { client_id: CLIENT, enabled: false })
    await post(ISSUE)
    expect(isUnscreenedReply(h.sent[0])).toBe(true)
    expect(h.typing).not.toHaveBeenCalled()
  })
  it('is skipped for test senders', async () => {
    vi.stubEnv('WHATSAPP_TEST_PHONE_NUMBERS', PHONE)
    await post(ISSUE)
    expect(h.typing).not.toHaveBeenCalled()
  })
})

describe('kill switch', () => {
  beforeEach(() => {
    vi.stubEnv('WHATSAPP_FAST_PATH', 'false')
    addResident('p1')
  })
  it('restores the model greeting and sequential confirmation', async () => {
    modelSays('reply', 'Hi there')
    await post('hello')
    expect(h.model).toHaveBeenCalledOnce()
    expect(h.sent).toEqual(['Hi there'])
    modelSays('open_ticket')
    h.notifyManager.mockImplementation(async () => {
      h.events.push('notify')
      return { smsSent: true }
    })
    h.events = []
    await post(ISSUE)
    expect(h.typing).not.toHaveBeenCalled()
    expect(h.events.indexOf('notify')).toBeGreaterThan(-1)
    expect(h.events.indexOf('notify')).toBeLessThan(h.events.indexOf('send'))
  })
})
