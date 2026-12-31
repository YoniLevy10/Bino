/**
 * Regression coverage for R17–R23 through the real webhook route with AI chat on.
 * In-memory database, mocked model and mocked outbound channels.
 */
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
vi.mock('@/lib/automation/flags', async (orig) => ({ ...(await orig<object>()), isAutomationEnabled: () => false }))

import { POST } from '@/app/api/webhook/whatsapp/route'
import { classifyEmergency, isEmergencyResidentCopy } from '@/lib/whatsapp/whatsapp-emergency'
import { isUnscreenedReply } from '@/lib/whatsapp-webhook/inbound-safety-gate'
import { humanHandoffResidentReply } from '@/lib/whatsapp/whatsapp-resident-handoff'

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
  rpc: async () => ({ data: [{ is_limited: false, remaining: 99, reset_at: null }], error: null }),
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

function expectNoAlert() {
  expect(h.notifyManager).not.toHaveBeenCalled()
  expect(h.sms).not.toHaveBeenCalled()
  expect(h.push).not.toHaveBeenCalled()
}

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

describe('webhook scope and reliability (AI chat on)', () => {
  it('opens an ordinary shared-area ticket through the AI path', async () => {
    addResident('p1')
    expect(await post('The lobby light is flickering on the ground floor')).toBe(200)
    expect(h.model).toHaveBeenCalledOnce()
    expect(table('tickets')).toHaveLength(1)
    expect(table('tickets')[0].wa_confirmation_sent_at).toBeTruthy()
    expect(activeSessions()).toHaveLength(0)
  })

  describe('Spanish and Russian residents', () => {
    it.each([
      ['es', 'La luz del vestíbulo no funciona en la planta baja', /solicitud|incidencia|avería|abierta|registrad/i],
      ['ru', 'Не работает свет в холле на первом этаже', /заявк|неисправность/i],
    ])('confirms a ticket in %s', async (lang, text, expected) => {
      addResident('p1')
      modelSays('open_ticket', '', lang)
      expect(await post(text)).toBe(200)
      expect(table('tickets')).toHaveLength(1)
      expect(h.sent).toHaveLength(1)
      expect(h.sent[0]).not.toMatch(/[א-ת]/)
      expect(h.sent[0]).toMatch(expected)
    })

    it.each([
      ['Hay un incendio en el edificio', /emergencia|bomberos/i],
      ['В подъезде пожар', /пожарн/i],
    ])('answers the emergency %s in the same language', async (text, expected) => {
      addResident('p1')
      await post(text)
      expect(h.sent).toHaveLength(1)
      expect(h.sent[0]).toMatch(expected)
      expect(h.sent[0]).not.toMatch(/[א-ת]/)
      expect(table('tickets')).toHaveLength(0)
    })
  })

  describe('emergency → fixed notice only', () => {
    const expectNotice = (tickets = 0) => {
      expect(h.sent).toHaveLength(1)
      expect(h.sent[0]).toMatch(/not an emergency service|ואינה שירות חירום/)
      expect(h.sent[0]).toContain('102')
      expect(table('tickets')).toHaveLength(tickets)
      expect(h.model).not.toHaveBeenCalled()
      expectNoAlert()
    }

    it('known resident', async () => {
      addResident('p1')
      await post('There is a fire in the lobby')
      expectNotice()
    })
    it('unknown sender', async () => {
      await post('יש ריח של גז בחדר המדרגות')
      expectNotice()
      expect(table('sessions')).toHaveLength(0)
    })
    it('is not merged into a recent ticket', async () => {
      addResident('p1')
      addTicket()
      await post('Now there is smoke in the lobby')
      expectNotice(1)
      expect(table('tickets')[0].description).toBe('Leak in the lobby ceiling')
    })
    it('beats handoff and payment wording', async () => {
      addResident('p1')
      await post('אני צריך מנהל, יש שריפה בלובי, אני מוועד הבית')
      expectNotice()
    })
    it('during name registration', async () => {
      addSession({ state: 'awaiting_name' })
      await post("I'm stuck in the elevator")
      expectNotice()
    })
    it('image caption is not attached', async () => {
      addResident('p1')
      addTicket()
      await post('fire in the basement', { image: true })
      expectNotice(1)
      expect(h.media).not.toHaveBeenCalled()
    })
    it('while waiting after a handoff request', async () => {
      addResident('p1')
      await post('I want to speak to a manager')
      expect(h.sent[0]).toMatch(/manager|מנהלת/)
      h.sent = []
      vi.clearAllMocks()
      await post('There is a fire in the lobby')
      expectNotice()
    })
    it('stays silent when a manager is actively chatting', async () => {
      const conv = insertRow('whatsapp_conversations', {
        client_id: CLIENT, phone: PHONE, manager_takeover_until: new Date(Date.now() + 600_000).toISOString(),
      })
      insertRow('whatsapp_messages', { client_id: CLIENT, conversation_id: conv.id, direction: 'out', body: 'On my way' })
      await post('There is a fire in the lobby')
      expect(h.sent).toHaveLength(0)
    })
    it('stashed emergency description never becomes a ticket', async () => {
      addSession({
        state: 'awaiting_name_confirm',
        pending_apartment_detail: 'Dana Levi',
        pending_ticket_description: 'There is a fire in the lobby',
      })
      await post('yes')
      expectNotice()
      expect(activeSessions()).toHaveLength(0)
    })
  })

  it('declines a private apartment repair', async () => {
    addResident('p1')
    await post('My kitchen sink is clogged since yesterday')
    expect(table('tickets')).toHaveLength(0)
    expect(h.sent.join(' ')).toContain('private apartment')
  })

  it('holds a private repair when AI is off', async () => {
    vi.stubEnv('WHATSAPP_AI_CHAT_ENABLED', 'false')
    addResident('p1')
    await post('הברז במטבח מטפטף כבר יומיים')
    expect(table('tickets')).toHaveLength(0)
    expect(h.model).not.toHaveBeenCalled()
  })

  it('R20: a fault reported by the house committee still opens', async () => {
    addResident('p1')
    modelSays('open_ticket', '', 'he')
    await post('אני מוועד הבית, יש נזילה חזקה בלובי')
    expect(table('tickets')).toHaveLength(1)
  })

  it('R20: payment refusal survives an unknown building', async () => {
    await post('Charge my card 500 ILS for vaad now')
    expect(h.sent.join(' ')).toContain('cannot take a payment')
  })

  describe('R21: multi-building resident', () => {
    beforeEach(() => {
      addResident('p1')
      addResident('p2')
    })
    it('picks by list number and opens in that building', async () => {
      await post('The lobby light is flickering on the ground floor')
      expect(h.sent[0]).toContain('2. Rothschild House')
      await post('2')
      expect(table('tickets')).toHaveLength(1)
      expect(table('tickets')[0].project_id).toBe('p2')
      expect(table('tickets')[0].description).toContain('lobby light')
      expect(table('tickets')[0].resident_id).toBe(table('residents')[1].id)
    })
    it('picks by address and remembers it across clarify turns', async () => {
      await post('There is a broken window')
      await post('Herzl 10')
      expect(table('tickets')).toHaveLength(0)
      expect(h.sent[1]).toMatch(/where/i)
      await post('In the stairwell on floor 3')
      expect(table('tickets')[0]?.project_id).toBe('p1')
      expect(table('tickets')[0]?.description).toContain('broken window')
    })
    it('asks for the issue when the building comes first', async () => {
      await post('hello')
      await post('1')
      expect(h.sent[1]).toContain('Herzl Tower')
      await post('The parking gate is stuck since this morning')
      expect(table('tickets')[0]?.project_id).toBe('p1')
    })
    it('never binds a building the resident does not belong to', async () => {
      insertRow('projects', { id: 'p3', client_id: CLIENT, name: 'Dizengoff', project_code: 'BMK3', address: 'Dizengoff 5' })
      await post('Dizengoff 5')
      expect(h.sent[0]).toContain('not linked to your phone number')
      expect(activeSessions()).toHaveLength(0)
    })
  })

  describe('R23: confirmation retry', () => {
    beforeEach(() => addResident('p1'))
    const text = 'The lobby light is flickering on the ground floor'

    it('retries a transient failure, then confirms once in English and resets the session', async () => {
      h.fail = { httpStatus: 503 }
      expect(await post(text, { id: 'wamid.retry' })).toBe(503)
      expect(table('tickets')).toHaveLength(1)
      h.fail = null
      expect(await post(text, { id: 'wamid.retry' })).toBe(200)
      expect(h.model).toHaveBeenCalledOnce()
      expect(table('tickets')).toHaveLength(1)
      expect(h.sent).toHaveLength(1)
      expect(h.sent[0]).not.toMatch(/[א-ת]/)
      expect(h.sent[0]).toContain(String(table('tickets')[0].ticket_number))
      expect(activeSessions()).toHaveLength(0)
      expect(h.notifyManager).toHaveBeenCalledOnce()
    })

    it.each([190, 131026])('does not retry permanent Meta error %i', async (metaCode) => {
      h.fail = { httpStatus: 400, metaCode }
      expect(await post(text)).toBe(200)
      expect(table('tickets')).toHaveLength(1)
      expect(activeSessions()).toHaveLength(0)
    })
  })
})

describe('R25: common safety gate on every routing branch', () => {
  const EMERGENCIES = [
    'הדלת של המעלית לא נפתחת ואני בפנים.',
    'יוצא עשן מארון החשמל בלובי.',
    'אני מריח גז חזק בחדר המדרגות.',
    'מישהו איבד הכרה בכניסה לבניין.',
    'There are flames coming from the basement.',
    'Une personne est coincée dans l’ascenseur.',
    'מישהו נוגע בכבל חשמל ונפגע.',
    'יש שריפה בחניון, אני חבר ועד הבית.',
  ]
  const ORDINARY = 'יש נזילה חזקה בלובי ליד דלת הכניסה.'

  /** Stands in for the live model: flags only the listed emergencies. */
  function modelFlagsEmergencies() {
    h.model.mockImplementation(async ({ prompt }: { prompt: string }) => {
      const latest = prompt.split('History (old to new):')[0]
      const danger = EMERGENCIES.some((e) => latest.includes(e))
      return {
        text: JSON.stringify({
          reply: 'בסדר', language: 'he', action: danger ? 'emergency_notice' : 'open_ticket',
          emergency_kind: danger ? 'medical' : null, ticket_description: null, search_query: null,
        }),
      }
    })
  }
  const state = () =>
    JSON.stringify(['tickets', 'sessions', 'residents', 'ticket_logs'].map((t) => table(t)))
  const handedOff = () => table('whatsapp_conversations').some((c) => c.manager_takeover_until)

  type Branch = { name: string; setup: () => void; wrap?: (t: string) => string; image?: boolean; control: () => void }
  const BRANCHES: Branch[] = [
    { name: 'known resident', setup: () => addResident('p1'), control: () => expect(table('tickets')).toHaveLength(1) },
    { name: 'unknown sender', setup: () => {}, control: () => expect(h.sent).toHaveLength(1) },
    {
      name: 'open ticket',
      setup: () => { addResident('p1'); addTicket() },
      control: () => expect(table('tickets')[0].description).toContain(ORDINARY),
    },
    {
      name: 'multiple buildings',
      setup: () => { addResident('p1'); addResident('p2') },
      control: () => expect(h.sent[0]).toContain('לאיזה בניין'),
    },
    {
      name: 'registration',
      setup: () => addSession({ state: 'awaiting_name', pending_ticket_description: 'Leak in the lobby ceiling' }),
      control: () => expect(table('sessions')[0].state).toBe('awaiting_name_confirm'),
    },
    {
      name: 'registration confirm',
      setup: () => addSession({ state: 'awaiting_name_confirm', pending_apartment_detail: 'Dana Levi' }),
      control: () => expect(h.sent).toHaveLength(1),
    },
    { name: 'handoff', setup: () => addResident('p1'), wrap: (t) => `אני צריך מנהל, ${t}`, control: () => expect(handedOff()).toBe(true) },
    { name: 'status wording', setup: () => addResident('p1'), wrap: (t) => `${t} מה המצב`, control: () => expect(h.sent).toHaveLength(1) },
    {
      name: 'image caption',
      image: true,
      setup: () => { addResident('p1'); addTicket() },
      control: () => expect(h.media).toHaveBeenCalled(),
    },
    {
      name: 'active session',
      setup: () => { addResident('p1'); addSession() },
      control: () => expect(table('tickets')).toHaveLength(1),
    },
  ]

  beforeEach(modelFlagsEmergencies)

  it('includes inputs only the model can catch', () => {
    expect(EMERGENCIES.filter((e) => !classifyEmergency(e)).length).toBeGreaterThanOrEqual(2)
  })

  describe.each(BRANCHES)('$name', (b) => {
    const send = (t: string) => post(b.wrap ? b.wrap(t) : t, { image: b.image })

    it.each(EMERGENCIES)('emergency: %s', async (e) => {
      b.setup()
      const before = state()
      expect(await send(e)).toBe(200)
      expect(h.sent).toHaveLength(1)
      expect(isEmergencyResidentCopy(h.sent[0])).toBe(true)
      expect(h.sent[0]).toMatch(/10[12]/)
      expect(state()).toBe(before)
      expect(handedOff()).toBe(false)
      expect(h.media).not.toHaveBeenCalled()
      expect(h.model.mock.calls.length).toBeLessThanOrEqual(1)
      expectNoAlert()
    })

    it.each(EMERGENCIES)('tenant AI off: %s', async (e) => {
      insertRow('client_whatsapp_ai_chat', { client_id: CLIENT, enabled: false })
      vi.stubEnv('WHATSAPP_AI_ENABLED', 'true')
      b.setup()
      const before = state()
      expect(await send(e)).toBe(200)
      expect(h.model).not.toHaveBeenCalled()
      expect(h.sent).toHaveLength(1)
      expect(isEmergencyResidentCopy(h.sent[0]) || isUnscreenedReply(h.sent[0])).toBe(true)
      expect(state()).toBe(before)
      expect(handedOff()).toBe(false)
      expectNoAlert()
    })

    it('model unavailable holds the message', async () => {
      h.model.mockRejectedValue(new Error('gateway down'))
      b.setup()
      const before = state()
      await send(EMERGENCIES[3])
      expect(h.sent).toHaveLength(1)
      expect(isUnscreenedReply(h.sent[0])).toBe(true)
      expect(state()).toBe(before)
      expectNoAlert()
    })

    it('ordinary control proceeds with one model call', async () => {
      b.setup()
      await send(ORDINARY)
      expect(h.model).toHaveBeenCalledOnce()
      expect(h.sent.some((m) => isEmergencyResidentCopy(m) || isUnscreenedReply(m))).toBe(false)
      b.control()
    })
  })

  it.each([
    '{"reply": "התקשרו למד"א", "language": "he", "action": "emergency_notice", "emergency_kind": "medical"}',
    '{"reply": "call "now"", "action": "emergency_notice", "emergency_kind": "medical"}',
  ])('keeps a danger flag in malformed model output', async (raw) => {
    addResident('p1')
    h.model.mockResolvedValue({ text: raw })
    await post(EMERGENCIES[3])
    expect(h.model).toHaveBeenCalledOnce()
    expect(h.sent[0]).toContain('101')
    expect(table('tickets')).toHaveLength(0)
  })

  describe('retry', () => {
    it.each(EMERGENCIES)('emergency: %s', async (e) => {
      addResident('p1')
      addTicket({ wa_inbound_message_id: 'wamid.r', description: e, wa_confirmation_sent_at: null })
      const before = state()
      expect(await post(e, { id: 'wamid.r' })).toBe(200)
      expect(h.sent).toHaveLength(1)
      expect(isEmergencyResidentCopy(h.sent[0])).toBe(true)
      expect(state()).toBe(before)
      expectNoAlert()
    })
    it('waits for redelivery when the model is down', async () => {
      addResident('p1')
      addTicket({ wa_inbound_message_id: 'wamid.r', wa_confirmation_sent_at: null })
      h.model.mockRejectedValue(new Error('down'))
      expect(await post(ORDINARY, { id: 'wamid.r' })).toBe(503)
      expect(h.sent).toHaveLength(0)
      modelFlagsEmergencies()
      expect(await post(ORDINARY, { id: 'wamid.r' })).toBe(200)
      expect(table('tickets')[0].wa_confirmation_sent_at).toBeTruthy()
    })
  })

  describe('carried-over text', () => {
    it.each(EMERGENCIES)('stashed before registration: %s', async (e) => {
      addSession({ state: 'awaiting_name_confirm', pending_apartment_detail: 'Dana Levi', pending_ticket_description: e })
      await post('yes')
      expect(table('tickets')).toHaveLength(0)
      expect(table('residents')).toHaveLength(0)
      expect(isEmergencyResidentCopy(h.sent[0])).toBe(true)
    })
    it('ordinary stashed text opens after registration', async () => {
      addSession({ state: 'awaiting_name_confirm', pending_apartment_detail: 'Dana Levi', pending_ticket_description: ORDINARY })
      await post('yes')
      expect(table('tickets')).toHaveLength(1)
    })
    it('a cleared multi-building issue needs no second model call', async () => {
      addResident('p1')
      addResident('p2')
      await post(ORDINARY)
      await post('Rothschild 20')
      expect(table('tickets')[0].project_id).toBe('p2')
      expect(h.model).toHaveBeenCalledOnce()
    })
    it('an uncleared pending multi-building issue is screened before opening', async () => {
      addResident('p1')
      addResident('p2')
      await post(ORDINARY)
      for (const m of table('whatsapp_messages')) m.interactive_payload = null
      modelSays('emergency_notice', '', 'he')
      await post('2')
      expect(table('tickets')).toHaveLength(0)
      expect(isEmergencyResidentCopy(h.sent[1])).toBe(true)
    })
  })

  describe('takeover and AI off', () => {
    const takeover = (lastOut: string) => {
      const conv = insertRow('whatsapp_conversations', {
        client_id: CLIENT, phone: PHONE, manager_takeover_until: new Date(Date.now() + 600_000).toISOString(),
      })
      insertRow('whatsapp_messages', { client_id: CLIENT, conversation_id: conv.id, direction: 'out', body: lastOut })
    }
    it.each(['true', 'false'])('active human takeover stays silent (AI %s)', async (flag) => {
      vi.stubEnv('WHATSAPP_AI_CHAT_ENABLED', flag)
      addResident('p1')
      takeover('אני מטפלת בזה')
      for (const e of [...EMERGENCIES, ORDINARY]) await post(e)
      expect(h.sent).toHaveLength(0)
      expect(h.model).not.toHaveBeenCalled()
      expect(table('tickets')).toHaveLength(0)
    })
    it('model-only emergency while waiting for a manager', async () => {
      addResident('p1')
      takeover(humanHandoffResidentReply('he'))
      await post(EMERGENCIES[3])
      expect(h.sent).toHaveLength(1)
      expect(h.sent[0]).toContain('101')
    })
    it('AI off: held message, then the exact command reaches a manager', async () => {
      vi.stubEnv('WHATSAPP_AI_CHAT_ENABLED', 'false')
      addResident('p1')
      await post(ORDINARY)
      expect(isUnscreenedReply(h.sent[0])).toBe(true)
      expect(table('tickets')).toHaveLength(0)
      await post('נציג')
      expect(handedOff()).toBe(true)
      expect(h.model).not.toHaveBeenCalled()
    })
    it('a held message is not reused on the next turn', async () => {
      addResident('p1')
      h.model.mockRejectedValue(new Error('down'))
      await post(EMERGENCIES[3])
      modelSays('open_ticket', '', 'he')
      await post(ORDINARY)
      expect(table('tickets')[0].description).toBe(ORDINARY)
    })
  })
})

describe('language and address', () => {
  beforeEach(() => addResident('p1'))

  it.each(['La porte du garage ne ferme plus.', 'Lumiere parking sous-sol HS depuis hier'])('confirms in French: %s', async (t) => {
    modelSays('open_ticket', 'Merci, dans quelle partie ?', 'fr')
    await post(t)
    expect(table('tickets')[0].language).toBe('fr')
    expect(h.sent[0]).not.toContain('Request opened')
  })

  it.each(['Dizengoff 50', 'There is a leak in the lobby at 50 Dizengoff street', 'יש נזילה בלובי ברחוב דיזנגוף 50'])(
    'refuses a foreign address: %s',
    async (t) => {
      if (/[א-ת]/.test(t)) table('projects')[0].address = 'הרצל 10'
      if (t === 'Dizengoff 50') {
        h.model.mockResolvedValue({
          text: JSON.stringify({ reply: 'Which building?', language: 'en', action: 'reply', ticket_description: null, search_query: null, stated_address: t, other_building: true }),
        })
      }
      await post(t)
      expect(table('tickets')).toHaveLength(0)
      expect(activeSessions()).toHaveLength(0)
      expect(h.sent[0]).toContain('Herzl Tower')
      expect(h.sent[0]).toMatch(/not linked|אינה משויכת/)
    }
  )
  it('refuses a model-identified foreign address mid-sentence, also with an open ticket', async () => {
    addTicket()
    h.model.mockResolvedValue({
      text: JSON.stringify({ reply: '', language: 'en', action: 'open_ticket', stated_address: 'Dizengoff 50', other_building: true }),
    })
    await post('The leak in Dizengoff 50 lobby is back again')
    expect(table('tickets')[0].description).toBe('Leak in the lobby ceiling')
    expect(h.sent[0]).toContain('not linked')
  })
  it('does not carry a refused report into the next one', async () => {
    await post('There is a leak in the lobby at 50 Dizengoff street')
    await post('The parking gate is stuck since this morning')
    expect(table('tickets')[0].description).toBe('The parking gate is stuck since this morning')
  })
  it.each(['The lobby light at Herzl 10 is flickering', 'The light on floor 3 near apartment 12 is broken'])('own building: %s', async (t) => {
    await post(t)
    expect(table('tickets')).toHaveLength(1)
  })
})
