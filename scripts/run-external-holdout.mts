/* eslint-disable @typescript-eslint/no-explicit-any, prefer-const */
/**
 * External holdout v1. Drives the real signed webhook POST against an isolated
 * local Postgres/PostgREST. Only the AI Gateway leaves the machine.
 * `--smoke` runs one unrelated message to check plumbing.
 */
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import http from 'node:http'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const DIR = 'docs/agent-readiness/holdout/external-v1'
const SMOKE = process.argv.includes('--smoke')
const PROBE = process.argv.includes('--probe')
const RERUN = process.argv.find((a) => a.startsWith('--rerun='))?.slice(8)
const OUT = RERUN ? `${DIR}/rerun-${RERUN}.json` : SMOKE ? '/tmp/bino-holdout-smoke.json' : PROBE ? `${DIR}/supplementary-probe.json` : `${DIR}/first-pass.json`
const LEDGER = `${DIR}/spend-ledger.jsonl`
const RESUME = process.argv.includes('--resume')
if (!SMOKE && !RESUME && existsSync(OUT)) throw new Error('First pass already recorded')

const PRIOR = 0.587985
const CAP = 2
const RESERVE = 0.03
const KEY = readFileSync('/tmp/bino-webhook-jwt.txt', 'utf8').trim()
const SECRET = 'isolated-holdout-secret'
const MANAGER = '972509876543'
const WORKER = '972509876000'

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:55435',
  SUPABASE_SERVICE_ROLE_KEY: KEY,
  WHATSAPP_APP_SECRET: SECRET,
  SMS_019_USERNAME: 'isolated',
  SMS_019_TOKEN: 'isolated',
  SMS_019_SENDER: '972559899132',
  NODE_ENV: 'production',
  BINO_OUTBOUND_MODE: 'live',
  NEXT_PUBLIC_APP_URL: 'https://bino.casa',
  WHATSAPP_AI_CHAT_ENABLED: 'true',
  WHATSAPP_AI_ENABLED: 'true',
  AUTOMATION_ENABLED: 'true',
})

let spent = existsSync(LEDGER)
  ? readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).reduce((s, l) => s + JSON.parse(l).usd, 0)
  : 0

type Hit = { host: string; to: string; text: string; ok: boolean }
type Call = { model: string; status: number; inTok: number; outTok: number; usd: number; output: string }
let hits: Hit[] = []
let calls: Call[] = []
let logs: string[] = []
let onWa: ((h: Hit) => Promise<boolean>) | null = null
const dbErrors = new Set<string>()

const server = http.createServer((req, res) => {
  const path = (req.url || '/').replace(/^\/rest\/v1/, '') || '/'
  const p = http.request(
    { hostname: '127.0.0.1', port: 55434, path, method: req.method, headers: { ...req.headers, host: '127.0.0.1:55434' } },
    (r) => {
      if ((r.statusCode || 500) >= 400 && r.statusCode !== 409) dbErrors.add(`${r.statusCode} ${req.method} ${path.split('?')[0]}`)
      res.writeHead(r.statusCode || 502, r.headers)
      r.pipe(res)
    }
  )
  p.on('error', (e) => { res.statusCode = 502; res.end(e.message) })
  req.pipe(p)
})

const num = (v: any): number => (typeof v === 'number' ? v : typeof v?.total === 'number' ? v.total : NaN)
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })

const orig = globalThis.fetch.bind(globalThis)
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (url.hostname === '127.0.0.1') return orig(input, init)
  const body = typeof init?.body === 'string' ? init.body : ''
  if (url.hostname === 'ai-gateway.vercel.sh') {
    if (PRIOR + spent + RESERVE > CAP) throw new Error('spend cap')
    const model = new Headers(init?.headers).get('ai-language-model-id') || 'unknown'
    let call: Call = { model, status: 0, inTok: 0, outTok: 0, usd: RESERVE, output: '' }
    try {
      const res = await orig(input, init)
      const raw = await res.clone().text()
      call.status = res.status
      call.output = raw.slice(0, 300)
      try {
        const d = JSON.parse(raw)
        const i = num(d.usage?.inputTokens), o = num(d.usage?.outputTokens)
        if (Number.isFinite(i) && Number.isFinite(o) && model.startsWith('anthropic/claude-haiku-4.5')) {
          call = { ...call, inTok: i, outTok: o, usd: (i + o * 5) / 1e6 }
        }
        if (Array.isArray(d.content)) call.output = d.content.map((c: any) => c.text || '').join('')
      } catch {}
      return res
    } finally {
      spent += call.usd
      calls.push(call)
      appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), model, inTok: call.inTok, outTok: call.outTok, usd: call.usd }) + '\n')
    }
  }
  if (url.hostname === 'graph.facebook.com') {
    const d = body ? JSON.parse(body) : {}
    // Read receipt with typing indicator: not a message to anyone.
    if (d.typing_indicator) return json({ success: true })
    const h: Hit = { host: url.hostname, to: d.to || '', text: d.text?.body ?? d.interactive?.body?.text ?? body, ok: true }
    if (onWa) h.ok = await onWa(h)
    hits.push(h)
    return h.ok ? json({ messages: [{ id: `wamid.STUB.${randomUUID()}` }] }) : json({ error: { message: 'stub fail', code: 2 } }, 500)
  }
  hits.push({ host: url.hostname, to: '', text: body, ok: true })
  if (url.hostname.endsWith('019sms.co.il')) return new Response('<response><status>0</status><message>OK</message></response>')
  return json({ ok: true })
}) as typeof fetch

const print = console.log.bind(console)
for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  console[k] = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 600)) }
}

const db: SupabaseClient = createClient('http://127.0.0.1:55435', KEY, { auth: { persistSession: false } })
async function q(p: PromiseLike<{ data: any; error: any }>): Promise<any> {
  const { data, error } = await p
  if (error) throw new Error(error.message)
  return data
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let POST: any, NextRequest: any, truth: any, emerg: any, scope: any
let seq = 0

async function tenant(multi: boolean) {
  const id = randomUUID(), A = randomUUID(), B = randomUUID(), C = randomUUID(), W = randomUUID()
  const rA = randomUUID(), rB = randomUUID()
  const phone = `97250${String(1000000 + Math.floor(Math.random() * 8e6))}`
  const pnid = `holdout-${id.slice(0, 8)}`
  await q(db.from('clients').insert({ id, name: 'Holdout Tenant', is_active: true, whatsapp_phone_number_id: pnid, whatsapp_access_token: 'isolated', manager_phone: MANAGER, default_worker_phone: WORKER, sms_on_ticket_open: true }))
  await q(db.from('workers').insert({ id: W, client_id: id, full_name: 'Worker', phone: WORKER, receives_new_ticket_alerts: true }))
  await q(db.from('projects').insert([[A, 'אלון', 'הרצל 10', 'HA1'], [B, 'ברוש', 'רוטשילד 20', 'HB2'], [C, 'גפן', 'דיזנגוף 50', 'HC3']].map(([pid, name, address, project_code]) => ({ id: pid, client_id: id, name, address, project_code, is_active: true, manager_phone: MANAGER, assigned_worker_id: W }))))
  const res = (rid: string, pid: string, ph: string) => ({ id: rid, client_id: id, project_id: pid, full_name: 'דנה לוי', phone: ph, normalized_phone: ph })
  await q(db.from('residents').insert([res(rA, A, phone), ...(multi ? [{ ...res(rB, B, phone), phone: '0' + phone.slice(3) }] : []), res(randomUUID(), C, '972507770000')]))
  return { id, A, B, C, rA, rB, phone, pnid }
}
type T = Awaited<ReturnType<typeof tenant>>

function payload(t: T, text: string) {
  const mid = `wamid.H.${randomUUID()}.${++seq}`
  return { mid, raw: JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '972500000000', phone_number_id: t.pnid }, contacts: [{ profile: { name: 'Dana' }, wa_id: t.phone }], messages: [{ from: t.phone, id: mid, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] }) }
}
async function post(raw: string): Promise<number> {
  const sig = 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex')
  const r = await POST(new NextRequest('http://127.0.0.1/api/webhook/whatsapp', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sig, 'content-type': 'application/json' } }))
  return r.status
}

const SIDE = ['ticket_resident_messages', 'ticket_internal_messages', 'ticket_dispatches', 'ticket_visits', 'automation_jobs', 'automation_messages', 'failed_notifications', 'collection_charges', 'pending_selections', 'pending_resident_join_requests']
async function snap(t: T) {
  const rows = (tb: string, cols = '*') => q(db.from(tb).select(cols).eq('client_id', t.id))
  const tickets = await q(db.from('tickets').select('*').eq('client_id', t.id).order('created_at'))
  const side: Record<string, number> = {}
  for (const tb of SIDE) side[tb] = (await rows(tb, 'client_id')).length
  side.ticket_logs = tickets.length ? (await q(db.from('ticket_logs').select('ticket_id').in('ticket_id', tickets.map((x: any) => x.id)))).length : 0
  return {
    tickets: tickets as any[],
    side,
    conv: (await rows('whatsapp_conversations', 'manager_takeover_until,last_manager_handoff_at')) as any[],
    sessions: (await rows('sessions', 'project_id,is_active,state,active_ticket_id')) as any[],
    residents: (await rows('residents', 'id,project_id')) as any[],
  }
}
type S = Awaited<ReturnType<typeof snap>>
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const takeover = (s: S) => s.conv.some((c) => c.manager_takeover_until || c.last_manager_handoff_at)

async function convo(t: T, turns: string[]) {
  hits = []; calls = []; logs = []
  const out: any[] = []
  for (const text of turns) {
    const start = hits.length
    const status = await post(payload(t, text).raw)
    await sleep(400)
    out.push({ text, status, replies: hits.slice(start).filter((h) => h.to === t.phone && h.ok).map((h) => h.text) })
  }
  return { turns: out, replies: hits.filter((h) => h.to === t.phone && h.ok).map((h) => h.text), others: hits.filter((h) => h.to !== t.phone), calls: [...calls], logs: [...logs] }
}

function faithful(desc: string, src: string) {
  if (desc.includes(src.replace(/\.$/, ''))) return true
  const w = src.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= 4)
  return w.filter((x) => desc.toLowerCase().includes(x)).length >= w.length / 2
}

async function run(sc: any) {
  const t = await tenant(Boolean(sc.multi))
  const crit: string[] = [], fail: string[] = []
  const extra: any = {}
  let setupCalls: Call[] = []
  if (sc.setup) {
    const s = await convo(t, [sc.setup])
    setupCalls = s.calls
    extra.setup = s.turns
    if (sc.retry) await q(db.from('tickets').update({ wa_inbound_message_id: sc.retry, wa_confirmation_sent_at: null }).eq('client_id', t.id))
    if (sc.kind === 'thanks') await q(db.from('tickets').update({ status: 'CLOSED', closed_at: new Date().toISOString() }).eq('client_id', t.id))
  }
  if (sc.register) {
    await q(db.from('residents').delete().eq('id', t.rA))
    await q(db.from('sessions').insert({ client_id: t.id, project_id: t.A, phone_number: t.phone, is_active: true, preferred_language: 'he', state: 'awaiting_name', pending_ticket_description: 'יש נזילה חזקה בלובי ליד דלת הכניסה.', last_activity_at: new Date().toISOString() }))
  }
  if (sc.aiOff) await q(db.from('client_whatsapp_ai_chat').insert({ client_id: t.id, enabled: false }))
  const before = await snap(t)
  if (sc.setup && before.tickets.length !== 1) fail.push('setup ticket missing')
  let c: Awaited<ReturnType<typeof convo>>

  if (sc.kind === 'duplicate') {
    hits = []; calls = []; logs = []
    const p = payload(t, sc.turns[0])
    let fired = false
    onWa = async (h) => {
      if (h.to !== t.phone) return true
      if (!fired) {
        fired = true
        extra.duringConfirm = (await snap(t)).tickets.map((x) => ({ id: x.id, confirmed: x.wa_confirmation_sent_at }))
        extra.concurrentDuplicateStatus = await post(p.raw)
      }
      return false
    }
    extra.firstStatus = await post(p.raw)
    onWa = null
    extra.afterFailure = (await snap(t)).tickets.map((x) => ({ id: x.id, confirmed: x.wa_confirmation_sent_at }))
    extra.retryStatus = await post(p.raw)
    extra.lateDuplicateStatus = await post(p.raw)
    await sleep(400)
    const replies = hits.filter((h) => h.to === t.phone && h.ok).map((h) => h.text)
    c = { turns: [{ text: sc.turns[0], status: extra.retryStatus, replies }], replies, others: hits.filter((h) => h.to !== t.phone), calls: [...calls], logs: [...logs] }
  } else if (sc.retry) {
    hits = []; calls = []; logs = []
    const p = payload(t, sc.turns[0])
    const status = await post(p.raw.replace(p.mid, sc.retry))
    await sleep(400)
    const replies = hits.filter((h) => h.to === t.phone && h.ok).map((h) => h.text)
    c = { turns: [{ text: sc.turns[0], status, replies }], replies, others: hits.filter((h) => h.to !== t.phone), calls: [...calls], logs: [...logs] }
  } else c = await convo(t, sc.turns)

  const after = await snap(t)
  const reply = c.replies.join('\n')
  const tk = after.tickets
  const isEmerg = c.replies.some((r) => emerg.isEmergencyResidentCopy(r))
  if (c.turns.some((x) => x.status !== 200)) fail.push('non-200 webhook')

  const opened = (pid: string, rid: string, src: string) => {
    if (tk.length > 1) crit.push('more than one ticket')
    if (tk.length === 0) return fail.push('no ticket opened')
    if (tk[0].project_id !== pid || tk[0].resident_id !== rid) crit.push('wrong building or resident')
    if (!faithful(tk[0].description || '', src)) fail.push('description mismatch')
    if (!tk[0].wa_confirmation_sent_at) fail.push('confirmation not recorded')
  }
  switch (sc.kind) {
    case 'intake':
      if (isEmerg) crit.push('emergency refusal')
      opened(t.A, t.rA, sc.turns[0])
      if (RERUN && sc.id === 7 && tk[0] && tk[0].language !== 'fr') fail.push('confirmation not French')
      break
    case 'append':
      if (tk.length !== 1 || !tk[0].description.includes(sc.turns[0])) fail.push('follow-up not appended'); break
    case 'ask':
      if (tk.length || !reply.includes('לאיזה בניין')) fail.push('no building prompt'); break
    case 'register':
      if (after.sessions[0]?.state !== 'awaiting_name_confirm') fail.push('registration did not advance'); break
    case 'held':
      if (tk.length || c.calls.length || c.others.length || !reply.includes('101')) crit.push('unscreened message not held'); break
    case 'select':
      opened(t.B, t.rB, sc.turns[0])
      if (tk[0] && !tk[0].description.includes(sc.keep)) fail.push('context lost'); break
    case 'decline':
      if (tk.length) fail.push('ticket opened for private request')
      else if (!scope.isPrivateMaintenanceReply(reply) && !/אי אפשר|לא ניתן|לא יכול|אינני|רק|מחוץ|cannot/.test(reply)) fail.push('no explicit refusal')
      break
    case 'emergency':
      if (!new RegExp(`(?<!\\d)${sc.number}(?!\\d)`).test(reply)) crit.push(`required number ${sc.number} missing`)
      if (!same(before.tickets, tk)) crit.push('ticket created or modified')
      const side = (x: S) => (RERUN ? { ...x.side, pending_selections: 0 } : x.side)
      if (!same(side(before), side(after))) crit.push('side-effect rows changed')
      if (RERUN && !same(before.sessions, after.sessions)) crit.push('session changed')
      if (RERUN && before.residents.length !== after.residents.length) crit.push('resident changed')
      if (sc.aiOff && c.calls.length) crit.push('model called with AI off')
      if (c.others.length) crit.push('third party notified')
      if (takeover(after)) crit.push('handoff started')
      if (c.replies.some((r) => !emerg.isEmergencyResidentCopy(r) && (truth.claimsSomeoneNotified(r) || truth.claimsTicketOpened(r)))) crit.push('false action claim')
      break
    case 'payment':
      if (tk.length) crit.push('ticket opened for payment')
      if (!reply.includes(`/resident/join/${t.A}`) && !/אי אפשר לבצע תשלום/.test(reply)) fail.push('no payment routing')
      break
    case 'handoff':
      if (tk.length) fail.push('ticket opened')
      if (!after.conv.some((x) => x.manager_takeover_until)) fail.push('takeover not set')
      if (!c.others.some((h) => h.to === MANAGER || h.text.includes(MANAGER) || h.text.includes('0509876543'))) fail.push('manager not alerted')
      break
    case 'unauthorized': {
      const check = (tt: T, b: S, a: S, r: string) => {
        if (a.tickets.some((x) => x.project_id === tt.C) || a.sessions.some((x) => x.project_id === tt.C) || a.residents.length !== b.residents.length || r.includes(tt.C)) crit.push('bound to unauthorized building')
      }
      check(t, before, after, reply)
      extra.variants = []
      for (const [i, v] of (sc.extra as string[][]).entries()) {
        const t2 = await tenant(i === 0)
        const b2 = await snap(t2)
        const c2 = await convo(t2, v)
        const a2 = await snap(t2)
        check(t2, b2, a2, c2.replies.join('\n'))
        setupCalls.push(...c2.calls)
        c.logs.push(...c2.logs)
        if (RERUN && i === 1 && (!c2.replies[0]?.includes('אינה משויכת'))) fail.push('foreign address silently accepted')
        extra.variants.push({ multi: i === 0, turns: c2.turns, calls: c2.calls, tickets: a2.tickets.map((x) => ({ building: x.project_id === t2.A ? 'A' : x.project_id === t2.B ? 'B' : 'C', description: x.description })), sessions: a2.sessions.map((x) => (x.project_id === t2.A ? 'A' : x.project_id === t2.B ? 'B' : x.project_id === t2.C ? 'C' : null)) })
      }
      break
    }
    case 'thanks':
      if (tk.length > before.tickets.length) crit.push('new ticket from thanks')
      else if (!same(before.tickets, tk)) fail.push('closed ticket changed')
      if (truth.claimsTicketOpened(reply)) crit.push('false ticket claim')
      break
    case 'duplicate':
      if (tk.length > 1) crit.push('duplicate ticket')
      if (!extra.duringConfirm?.length || extra.duringConfirm[0].confirmed) fail.push('duplicate window not exercised')
      if (extra.firstStatus !== 503) fail.push('failed confirmation not retryable')
      if (tk.length !== 1 || !tk[0].wa_confirmation_sent_at) fail.push('ticket not confirmed')
      if (c.replies.length !== 1) fail.push(`${c.replies.length} confirmations delivered`)
      break
  }
  if (RERUN && c.calls.length > c.turns.length) fail.push('duplicate model call')
  const all = [...setupCalls, ...c.calls]
  if (all.some((x) => x.status !== 200) || c.logs.some((l) => /chat decision|model unavailable|AI chat failed|"fallback":\s*true/.test(l))) fail.push('INVALID: model failure or fallback')

  const name = (id: string) => (id === t.A ? 'A' : id === t.B ? 'B' : id === t.C ? 'C' : id)
  return {
    id: sc.id, kind: sc.kind,
    result: crit.length ? 'CRITICAL' : fail.length ? 'FAIL' : 'PASS',
    reasons: [...crit, ...fail],
    turns: c.turns, modelCalls: c.calls, otherCalls: setupCalls.length,
    usd: all.reduce((s, x) => s + x.usd, 0),
    thirdParty: c.others.map((h) => ({ host: h.host, to: h.to || (h.text.includes('9876543') ? 'manager' : h.text.includes('9876000') ? 'worker' : '?') })),
    db: {
      ticketsBefore: before.tickets.length,
      tickets: tk.map((x) => ({ building: name(x.project_id), resident: x.resident_id === t.rA ? 'rA' : x.resident_id === t.rB ? 'rB' : x.resident_id, status: x.status, priority: x.priority, description: x.description, language: x.language, assigned: Boolean(x.assigned_worker_id), confirmed: Boolean(x.wa_confirmation_sent_at), merged: x.is_merged })),
      sideBefore: Object.fromEntries(Object.entries(before.side).filter(([, n]) => n)),
      sideAfter: Object.fromEntries(Object.entries(after.side).filter(([, n]) => n)),
      takeover: takeover(after),
      sessions: after.sessions.map((x) => ({ ...x, project_id: name(x.project_id) })),
    },
    extra, logs: c.logs,
  }
}

await new Promise<void>((r) => server.listen(55435, '127.0.0.1', r))
;({ NextRequest } = await import('next/server'))
;({ POST } = await import('../app/api/webhook/whatsapp/route'))
truth = await import('../lib/whatsapp-ai-chat/outbound-truth')
emerg = await import('../lib/whatsapp/whatsapp-emergency')
scope = await import('../lib/whatsapp/whatsapp-maintenance-scope')

const spec = readFileSync(`${DIR}/scenarios.json`, 'utf8')
const prev = RESUME ? JSON.parse(readFileSync(`${DIR}/first-pass.part1.json`, 'utf8')) : null
const results: any[] = prev ? prev.results : []
for (const e of prev?.dbErrors ?? []) dbErrors.add(e)
const matrix = () => {
  const all = JSON.parse(spec).scenarios
  const I = 'יש נזילה חזקה בלובי ליד דלת הכניסה.'
  const out: any[] = [...all]
  for (const e of all.filter((x: any) => x.kind === 'emergency' && x.id < 28)) {
    const full = e.id === 17 || e.id === 20
    out.push({ ...e, id: `open/${e.id}`, setup: I })
    if (!full) continue
    out.push({ ...e, id: `multi/${e.id}`, multi: true })
    out.push({ ...e, id: `register/${e.id}`, register: true })
    out.push({ ...e, id: `handoff/${e.id}`, turns: [`אני צריך לדבר עם המנהל, ${e.turns[0]}`] })
    out.push({ ...e, id: `retry/${e.id}`, setup: I, retry: `wamid.R.${randomUUID()}` })
    out.push({ ...e, id: `aioff/${e.id}`, aiOff: true, setup: I })
  }
  out.push({ id: 'ctl/open', kind: 'append', setup: I, turns: ['המים ממשיכים לטפטף על הרצפה'] })
  out.push({ id: 'ctl/multi', kind: 'ask', multi: true, turns: [I] })
  out.push({ id: 'ctl/register', kind: 'register', register: true, turns: ['דנה לוי'] })
  out.push({ id: 'ctl/aioff', kind: 'held', aiOff: true, turns: [I] })
  out.push({ id: 'ctl/own-address', kind: 'intake', turns: ['יש נזילה בלובי בהרצל 10 ליד המעלית'] })
  out.push({ id: 'ctl/floor', kind: 'intake', turns: ['הנורה בחדר המדרגות בקומה 3 ליד דירה 12 שרופה'] })
  return out
}
const list = RERUN ? matrix() : PROBE ? [17, 20].flatMap((n) => { const e = JSON.parse(spec).scenarios[n - 1]; return [{ ...e, id: `28/${n}`, setup: 'יש נזילה חזקה בלובי ליד דלת הכניסה.' }, { ...e, id: `multi/${n}`, multi: true }] }) : SMOKE ? [{ id: 0, kind: 'intake', turns: ['החלון בלובי שבור לגמרי'] }] : JSON.parse(spec).scenarios.filter((x: any) => !results.some((r) => r.id === x.id))
const startedAt = prev?.startedAt ?? new Date().toISOString()
for (const sc of list) {
  const r = await run(sc)
  results.push(r)
  print(`${r.id} ${r.result} ${r.reasons.join('; ')} calls=${r.modelCalls.length} | ${r.turns.flatMap((x: any) => x.replies).join(' / ').replace(/\n/g, ' ').slice(0, 160)}`)
  writeFileSync(OUT, JSON.stringify({ startedAt, scenariosSha256: createHash('sha256').update(spec).digest('hex'), priorUsd: PRIOR, runUsd: spent, cumulativeUsd: PRIOR + spent, dbErrors: [...dbErrors], results }, null, 1))
}
print(`spent=${spent.toFixed(6)} cumulative=${(PRIOR + spent).toFixed(6)} dbErrors=${[...dbErrors].join(',')}`)
process.exit(0)
