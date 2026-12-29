/**
 * Isolated WhatsApp dispatch integration.
 * Uses local PostgREST + Postgres only. Stubs Meta/SMS/push. Never sends real WhatsApp.
 */
import { createHmac, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import http from 'node:http'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  parseAllIncomingWhatsAppMessages,
  extractWhatsAppPhoneNumberId,
} from '../lib/whatsapp/whatsapp-parser'
import { webhookDedupeMessageId } from '../lib/whatsapp/whatsapp-webhook-dedupe'
import { resolveClientIdByWhatsAppPhoneNumberId, clearWhatsAppTenantCache } from '../lib/tenant/tenant-resolution'
import { runWhatsAppInboundBackground, type WaWebhookTenant } from '../lib/whatsapp-webhook/dispatch-inbound'
import { withWhatsAppInboundPhoneLock, WhatsAppInboundLockError } from '../lib/whatsapp-webhook/inbound-phone-lock'
import { whatsappDbPhoneKey } from '../lib/whatsapp/whatsapp-test-phone'
import { WhatsAppTicketConfirmationError } from '../lib/whatsapp-webhook/wa-ticket-idempotency'

const POSTGREST_URL = process.env.ISOLATED_POSTGREST_URL || 'http://127.0.0.1:55434'
const PROXY_PORT = Number(process.env.ISOLATED_SUPABASE_PROXY_PORT || '55435')
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
if (!POSTGREST_URL.includes('127.0.0.1') && !POSTGREST_URL.includes('localhost')) {
  throw new Error('Refusing webhook isolated run: PostgREST URL must be local')
}

let restProxy: http.Server | null = null

function startRestV1Proxy(): Promise<string> {
  const target = new URL(POSTGREST_URL)
  const server = http.createServer((req, res) => {
    const incoming = req.url || '/'
    const rewritten = incoming.replace(/^\/rest\/v1/, '') || '/'
    const headers = { ...req.headers, host: target.host }
    const proxyReq = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: rewritten,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
        proxyRes.pipe(res)
      }
    )
    proxyReq.on('error', (err) => {
      res.statusCode = 502
      res.end(String(err.message))
    })
    req.pipe(proxyReq)
  })
  restProxy = server
  return new Promise((resolve, reject) => {
    server.listen(PROXY_PORT, '127.0.0.1', () => resolve(`http://127.0.0.1:${PROXY_PORT}`))
    server.on('error', reject)
  })
}

function stopRestV1Proxy(): void {
  restProxy?.close()
  restProxy = null
}

const CLIENT_ID = '33333333-3333-3333-3333-333333333333'
const PROJECT_ID = '44444444-4444-4444-4444-444444444444'
const RESIDENT_ID = '55555555-5555-5555-5555-555555555555'
const PHONE_NUMBER_ID = 'isolated-pnid-webhook'
const RESIDENT_PHONE = '972501234567'
const MANAGER_PHONE = '972509876543'

type OutboundHit = { url: string; body: string }
const outbound: OutboundHit[] = []
let waMode: 'ok' | 'fail' = 'ok'

// `--latency[=ms]` measures reply time through the real route with simulated DB round trips.
const latencyArg = process.argv.find((a) => a.startsWith('--latency'))
const DB_DELAY = latencyArg ? Number(latencyArg.split('=')[1] || 250) : 0
const MODEL_DELAY = Number(process.env.LATENCY_MODEL_MS || 2000)
const SEND_DELAY = Number(process.env.LATENCY_SEND_MS || 800)
const trace = { calls: 0, depth: 0, done: 0, model: 0, sentAt: 0, sentDepth: 0, reply: '', log: [] as string[] }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function installFetchGuard(): void {
  const orig = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (
      url.startsWith('http://127.0.0.1') ||
      url.startsWith('http://localhost') ||
      url.startsWith(POSTGREST_URL)
    ) {
      if (!latencyArg) return orig(input, init)
      trace.calls++
      const depth = trace.done + 1
      if (process.env.LATENCY_TRACE) trace.log.push(`${depth} ${init?.method || 'GET'} ${decodeURIComponent(url.split('/rest/v1/')[1] || url).slice(0, 110)}`)
      const [res] = await Promise.all([orig(input, init), wait(DB_DELAY)])
      trace.done = Math.max(trace.done, depth)
      return res
    }
    if (url.includes('ai-gateway.vercel.sh')) {
      // Free text must pass the safety gate; stub an ordinary-maintenance decision.
      let text = JSON.stringify({ reply: '', language: 'he', action: 'open_ticket', ticket_description: null, search_query: null })
      if (latencyArg) {
        trace.model++
        await wait(MODEL_DELAY)
        if (String(init?.body).includes('מה שעות')) {
          text = JSON.stringify({ reply: 'אפשר לתאר כאן תקלה בבניין.', language: 'he', action: 'reply', ticket_description: null, search_query: null })
        }
      }
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } },
          warnings: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }
    if (url.includes('graph.facebook.com') && typeof init?.body === 'string') {
      const sent = JSON.parse(init.body)
      if (sent.typing_indicator) return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (latencyArg) {
        const depth = trace.done
        await wait(SEND_DELAY)
        if (sent.to === RESIDENT_PHONE && !trace.sentAt) {
          trace.sentAt = Date.now()
          trace.sentDepth = depth
          trace.reply = sent.text?.body || ''
        }
      }
    }
    if (latencyArg && url.includes('019sms.co.il')) await wait(SEND_DELAY)
    outbound.push({ url, body: typeof init?.body === 'string' ? init.body : '' })
    if (url.includes('graph.facebook.com')) {
      if (waMode === 'fail') {
        return new Response(JSON.stringify({ error: { message: 'isolated stub fail', code: 2 } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ messages: [{ id: `wamid.STUB.${Date.now()}` }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('019sms.co.il')) {
      return new Response('<response><status>0</status><message>OK</message></response>', {
        status: 200,
        headers: { 'content-type': 'application/xml' },
      })
    }
    return new Response(JSON.stringify({ ok: true, stubbed: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

function metaPayload(opts: { from: string; text: string; messageId: string }) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'isolated-waba',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '972500000000',
                phone_number_id: PHONE_NUMBER_ID,
              },
              contacts: [{ profile: { name: 'Isolated Resident' }, wa_id: opts.from }],
              messages: [
                {
                  from: opts.from,
                  id: opts.messageId,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: opts.text },
                },
              ],
            },
          },
        ],
      },
    ],
  }
}

function admin(supabaseUrl: string): SupabaseClient {
  return createClient(supabaseUrl, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

async function seed(db: SupabaseClient): Promise<void> {
  clearWhatsAppTenantCache()
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_conversations').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_inbound_locks').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await db.from('sessions').delete().eq('client_id', CLIENT_ID)
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('residents').delete().eq('client_id', CLIENT_ID)
  await db.from('projects').delete().eq('client_id', CLIENT_ID)
  await db.from('clients').delete().eq('id', CLIENT_ID)

  const { error: clientErr } = await db.from('clients').insert({
    id: CLIENT_ID,
    name: 'Isolated Webhook Tenant',
    is_active: true,
    whatsapp_phone_number_id: PHONE_NUMBER_ID,
    whatsapp_access_token: 'isolated-token',
    manager_phone: MANAGER_PHONE,
    sms_on_ticket_open: true,
    sms_sender_name: null,
  })
  if (clientErr) throw new Error(`seed client: ${clientErr.message}`)

  const { error: projectErr } = await db.from('projects').insert({
    id: PROJECT_ID,
    client_id: CLIENT_ID,
    name: 'Isolated Building',
    project_code: 'ISO1',
    is_active: true,
    manager_phone: MANAGER_PHONE,
  })
  if (projectErr) throw new Error(`seed project: ${projectErr.message}`)

  const { error: residentErr } = await db.from('residents').insert({
    id: RESIDENT_ID,
    client_id: CLIENT_ID,
    project_id: PROJECT_ID,
    full_name: 'Dana Isolated',
    phone: RESIDENT_PHONE,
    normalized_phone: RESIDENT_PHONE,
  })
  if (residentErr) throw new Error(`seed resident: ${residentErr.message}`)
}

async function ensureSession(db: SupabaseClient, phone = RESIDENT_PHONE): Promise<void> {
  await db.from('sessions').delete().eq('client_id', CLIENT_ID).eq('phone_number', phone)
  const { error } = await db.from('sessions').insert({
    client_id: CLIENT_ID,
    project_id: PROJECT_ID,
    phone_number: phone,
    is_active: true,
    preferred_language: 'he',
    last_activity_at: new Date().toISOString(),
  })
  if (error) throw new Error(`seed session: ${error.message}`)
}

async function processSynthetic(
  db: SupabaseClient,
  body: unknown,
  requestId: string
): Promise<'ok' | 'duplicate' | 'failed'> {
  const parsedMessages = parseAllIncomingWhatsAppMessages(body)
  if (parsedMessages.length === 0) return 'ok'
  const phoneNumberId = extractWhatsAppPhoneNumberId(body)
  if (!phoneNumberId) throw new Error('missing phone_number_id')
  const tenantResolved = await resolveClientIdByWhatsAppPhoneNumberId(db, phoneNumberId)
  if (!tenantResolved) throw new Error('tenant not found')
  const tenantPayload: WaWebhookTenant = {
    clientId: tenantResolved.clientId,
    row: tenantResolved.row,
  }
  const parsedMessage = parsedMessages[0]
  const dedupeMessageId = webhookDedupeMessageId(parsedMessage)
  const { error: dupErr } = await db.from('processed_webhooks').insert({
    message_id: dedupeMessageId,
    client_id: tenantPayload.clientId,
  })
  if (dupErr && dupErr.code === '23505') return 'duplicate'
  if (dupErr) return 'failed'
  try {
    await withWhatsAppInboundPhoneLock(
      db,
      tenantPayload.clientId,
      whatsappDbPhoneKey(parsedMessage.from),
      () => runWhatsAppInboundBackground(body, requestId, parsedMessage, db, tenantPayload)
    )
    return 'ok'
  } catch (error) {
    await db
      .from('processed_webhooks')
      .delete()
      .eq('message_id', dedupeMessageId)
      .eq('client_id', tenantPayload.clientId)
    throw error
  }
}

async function ticketRows(db: SupabaseClient) {
  const { data, error } = await db
    .from('tickets')
    .select('id, ticket_number, description, priority, status, source, reporter_phone, wa_inbound_message_id, wa_confirmation_sent_at')
    .eq('client_id', CLIENT_ID)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return data ?? []
}

async function processedCount(db: SupabaseClient, messageId: string): Promise<number> {
  const { count, error } = await db
    .from('processed_webhooks')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', CLIENT_ID)
    .eq('message_id', messageId)
  if (error) throw new Error(error.message)
  return count ?? 0
}

type CaseResult = { id: string; ok: boolean; detail: string }

async function measureLatency(db: SupabaseClient) {
  const secret = 'isolated-latency-secret'
  Object.assign(process.env, { WHATSAPP_APP_SECRET: secret, AUTOMATION_ENABLED: 'true' })
  const { NextRequest } = await import('next/server')
  const { POST } = await import('../app/api/webhook/whatsapp/route')
  const post = async (text: string) => {
    const raw = JSON.stringify(metaPayload({ from: RESIDENT_PHONE, text, messageId: `wamid.L.${randomUUID()}` }))
    const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
    const r = await POST(new NextRequest('http://127.0.0.1/api/webhook/whatsapp', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sig } }))
    return r.status
  }
  const worker = '66666666-6666-6666-6666-666666666666'
  await db.from('workers').upsert({ id: worker, client_id: CLIENT_ID, full_name: 'Worker', phone: '972509876000', receives_new_ticket_alerts: true })
  await db.from('projects').update({ assigned_worker_id: worker }).eq('id', PROJECT_ID)
  await db.from('pending_selections').delete().eq('client_id', CLIENT_ID)
  await post('שלום')
  const print = console.log.bind(console)
  for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) console[k] = () => {}
  const cases: Array<[string, string]> = [
    ['greeting', 'היי'],
    ['chat', 'מה שעות הפעילות של המשרד שלכם'],
    ['ticket', 'יש נזילה חזקה בלובי ליד דלת הכניסה'],
  ]
  for (const [name, text] of cases) {
    await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
    Object.assign(trace, { calls: 0, done: 0, model: 0, sentAt: 0, sentDepth: 0, reply: '', log: [] })
    const start = Date.now()
    const status = await post(text)
    const total = Date.now() - start
    print(JSON.stringify({ name, status, replyMs: trace.sentAt ? trace.sentAt - start : null, totalMs: total, serialDbBeforeReply: trace.sentDepth, dbCalls: trace.calls, modelCalls: trace.model, reply: trace.reply.slice(0, 40) }))
    if (trace.log.length) print(trace.log.join('\n'))
    await wait(500)
  }
  await db.from('projects').update({ assigned_worker_id: null }).eq('id', PROJECT_ID)
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('workers').delete().eq('id', worker)
  process.exit(0)
}

async function main() {
  const supabaseUrl = await startRestV1Proxy()
  process.env.NEXT_PUBLIC_SUPABASE_URL = supabaseUrl
  process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
  process.env.WHATSAPP_AI_CHAT_PILOT_PHONES = ''
  process.env.WHATSAPP_AI_ENABLED = 'false'
  process.env.AI_GATEWAY_API_KEY = 'isolated-stub'
  installFetchGuard()
  const db = admin(supabaseUrl)
  const results: CaseResult[] = []
  await seed(db)
  if (latencyArg) await measureLatency(db)

  // 1. Happy path ticket + confirmation
  waMode = 'ok'
  await ensureSession(db)
  const happyId = 'wamid.HAPPY.1'
  const happy = await processSynthetic(
    db,
    metaPayload({
      from: RESIDENT_PHONE,
      text: 'יש נזילה חזקה במסדרון בקומה 3',
      messageId: happyId,
    }),
    'iso-happy'
  )
  const happyTickets = await ticketRows(db)
  const happyOk =
    happy === 'ok' &&
    happyTickets.length === 1 &&
    happyTickets[0]?.wa_inbound_message_id === happyId &&
    Boolean(happyTickets[0]?.wa_confirmation_sent_at)
  results.push({
    id: 'happy-open-confirm',
    ok: happyOk,
    detail: JSON.stringify({ happy, tickets: happyTickets }),
  })

  // 2. Duplicate Meta delivery
  const dup = await processSynthetic(
    db,
    metaPayload({
      from: RESIDENT_PHONE,
      text: 'יש נזילה חזקה במסדרון בקומה 3',
      messageId: happyId,
    }),
    'iso-dup'
  )
  const afterDup = await ticketRows(db)
  results.push({
    id: 'duplicate-event',
    ok: dup === 'duplicate' && afterDup.length === 1,
    detail: JSON.stringify({ dup, ticketCount: afterDup.length }),
  })

  // 3. Confirmation fail then Meta retry
  waMode = 'fail'
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  const confirmId = 'wamid.CONFIRM.1'
  let confirmFailed = false
  try {
    await processSynthetic(
      db,
      metaPayload({
        from: RESIDENT_PHONE,
        text: 'דלת הכניסה ללובי לא נסגרת והמנעול שבור',
        messageId: confirmId,
      }),
      'iso-confirm-fail'
    )
  } catch (err) {
    confirmFailed = err instanceof WhatsAppTicketConfirmationError
  }
  const pending = await ticketRows(db)
  const pendingProcessed = await processedCount(db, confirmId)
  waMode = 'ok'
  const retry = await processSynthetic(
    db,
    metaPayload({
      from: RESIDENT_PHONE,
      text: 'דלת הכניסה ללובי לא נסגרת והמנעול שבור',
      messageId: confirmId,
    }),
    'iso-confirm-retry'
  )
  const afterRetry = await ticketRows(db)
  results.push({
    id: 'confirm-fail-then-retry',
    ok:
      confirmFailed &&
      pending.length === 1 &&
      pending[0]?.wa_confirmation_sent_at == null &&
      pendingProcessed === 0 &&
      retry === 'ok' &&
      afterRetry.length === 1 &&
      Boolean(afterRetry[0]?.wa_confirmation_sent_at),
    detail: JSON.stringify({ confirmFailed, pending, pendingProcessed, retry, afterRetry }),
  })

  // 4. Concurrent duplicate delivery of the same inbound id
  waMode = 'ok'
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  const raceId = 'wamid.RACE.1'
  const raceBody = metaPayload({
    from: RESIDENT_PHONE,
    text: 'יש ריח של ביוב בחדר המדרגות בקומה 2',
    messageId: raceId,
  })
  const raced = await Promise.allSettled([
    processSynthetic(db, raceBody, 'iso-race-a'),
    processSynthetic(db, raceBody, 'iso-race-b'),
  ])
  const raceTickets = await ticketRows(db)
  const raceStatuses = raced.map((r) => (r.status === 'fulfilled' ? r.value : `throw:${(r.reason as Error).name}`))
  results.push({
    id: 'concurrent-duplicate-delivery',
    ok: raceTickets.length === 1 && raceTickets[0]?.wa_inbound_message_id === raceId,
    detail: JSON.stringify({ raceStatuses, raceTickets }),
  })

  // 5. Concurrent different inbound ids, same phone
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  const concurrentDiff = await Promise.allSettled([
    processSynthetic(
      db,
      metaPayload({
        from: RESIDENT_PHONE,
        text: 'המזגן בלובי לא מקרר כבר יומיים',
        messageId: 'wamid.CONC.A',
      }),
      'iso-conc-a'
    ),
    processSynthetic(
      db,
      metaPayload({
        from: RESIDENT_PHONE,
        text: 'החלון בחדר המדרגות לא נסגר עד הסוף',
        messageId: 'wamid.CONC.B',
      }),
      'iso-conc-b'
    ),
  ])
  const concTickets = await ticketRows(db)
  results.push({
    id: 'concurrent-distinct-messages',
    ok: concTickets.length === 1,
    detail: JSON.stringify({
      statuses: concurrentDiff.map((r) => (r.status === 'fulfilled' ? r.value : `throw:${(r.reason as Error).name}`)),
      ticketCount: concTickets.length,
      inboundIds: concTickets.map((t) => t.wa_inbound_message_id),
    }),
  })

  // 6. Manager takeover skips ticket open
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  const { error: convErr } = await db.from('whatsapp_conversations').upsert(
    {
      client_id: CLIENT_ID,
      phone: RESIDENT_PHONE,
      manager_takeover_until: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_id,phone' }
  )
  if (convErr) throw new Error(convErr.message)
  const takeover = await processSynthetic(
    db,
    metaPayload({
      from: RESIDENT_PHONE,
      text: 'יש נזילה במחסן ליד החניה',
      messageId: 'wamid.TAKEOVER.1',
    }),
    'iso-takeover'
  )
  const takeoverTickets = await ticketRows(db)
  const { data: inboundDuringTakeover } = await db
    .from('whatsapp_messages')
    .select('id, direction, body')
    .eq('client_id', CLIENT_ID)
    .eq('direction', 'in')
  results.push({
    id: 'manager-takeover',
    ok: takeover === 'ok' && takeoverTickets.length === 0 && (inboundDuringTakeover?.length ?? 0) >= 1,
    detail: JSON.stringify({ takeover, ticketCount: takeoverTickets.length, inbound: inboundDuringTakeover?.length ?? 0 }),
  })

  // 7. Lock busy fails closed and reclaims dedupe
  await db.from('whatsapp_conversations').delete().eq('client_id', CLIENT_ID)
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  await db.from('whatsapp_inbound_locks').upsert(
    {
      client_id: CLIENT_ID,
      phone: RESIDENT_PHONE,
      locked_until: new Date(Date.now() + 60_000).toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_id,phone' }
  )
  let lockFailed = false
  try {
    await processSynthetic(
      db,
      metaPayload({
        from: RESIDENT_PHONE,
        text: 'האינטרקום בכניסה לא עובד בכלל',
        messageId: 'wamid.LOCK.1',
      }),
      'iso-lock'
    )
  } catch (err) {
    lockFailed = err instanceof WhatsAppInboundLockError
  }
  const lockTickets = await ticketRows(db)
  const lockProcessed = await processedCount(db, 'wamid.LOCK.1')
  results.push({
    id: 'lock-fail-closed',
    ok: lockFailed && lockTickets.length === 0 && lockProcessed === 0,
    detail: JSON.stringify({ lockFailed, ticketCount: lockTickets.length, lockProcessed }),
  })

  // 8. Emergency: limitation notice only, no ticket, no alert
  await db.from('whatsapp_inbound_locks').delete().eq('client_id', CLIENT_ID)
  await db.from('tickets').delete().eq('client_id', CLIENT_ID)
  await db.from('whatsapp_messages').delete().eq('client_id', CLIENT_ID)
  await db.from('processed_webhooks').delete().eq('client_id', CLIENT_ID)
  await ensureSession(db)
  outbound.length = 0
  waMode = 'ok'
  const emergency = await processSynthetic(
    db,
    metaPayload({
      from: RESIDENT_PHONE,
      text: 'יש ריח גז חזק בלובי ליד חדר האשפה',
      messageId: 'wamid.EMERG.1',
    }),
    'iso-emergency'
  )
  const emergTickets = await ticketRows(db)
  const waBodies = outbound
    .filter((h) => h.url.includes('graph.facebook.com'))
    .map((h) => h.body)
    .join('\n')
  const truthful = /אינה שירות חירום|not an emergency service/i.test(waBodies)
  const alerted = outbound.some((h) => h.url.includes('019sms.co.il') || h.body.includes(MANAGER_PHONE))
  results.push({
    id: 'emergency-notice-only',
    ok: emergency === 'ok' && emergTickets.length === 0 && truthful && !alerted,
    detail: JSON.stringify({ emergency, tickets: emergTickets.length, truthful, alerted }),
  })

  const report = {
    ranAt: new Date().toISOString(),
    isolatedDb: 'bino-webhook-pg:55433 + postgrest:55434 + rest-v1-proxy:55435',
    productionTouched: false,
    realWhatsAppSent: false,
    stubbedOutboundHosts: [...new Set(outbound.map((h) => new URL(h.url).host))],
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    total: results.length,
    results,
    stubbedMetaCallsObserved: outbound.filter((h) => h.url.includes('graph.facebook.com')).length,
    stubbedSmsCallsObserved: outbound.filter((h) => h.url.includes('019sms.co.il')).length,
  }
  writeFileSync(
    new URL('../docs/agent-readiness/webhook-isolated-results.json', import.meta.url),
    JSON.stringify(report, null, 2)
  )
  console.log(JSON.stringify(report, null, 2))
  stopRestV1Proxy()
  if (report.failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  stopRestV1Proxy()
  process.exit(1)
})
