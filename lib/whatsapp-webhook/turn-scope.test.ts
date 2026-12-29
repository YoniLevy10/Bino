import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { createTurnScope, isWhatsAppFastPathEnabled } from '@/lib/whatsapp-webhook/turn-scope'

const failure = vi.hoisted(() => vi.fn())
vi.mock('@/lib/errors/error-logs-db', () => ({ insertWhatsAppSendFailure: failure }))
import { sendWhatsAppTypingIndicator } from '@/lib/whatsapp/whatsapp-send'

function fakeDb() {
  const calls: string[] = []
  let rows: Array<{ id: string }> = []
  const db = createClient('http://db.test', 'k', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const method = init?.method || 'GET'
        calls.push(`${method} ${new URL(String(input)).pathname.split('/').pop()}`)
        if (method === 'POST') rows = [{ id: 'r1' }]
        return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
      },
    },
  })
  return { db, calls }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('turn scope', () => {
  it('shares identical reads and drops them after a write', async () => {
    const { db, calls } = fakeDb()
    const s = createTurnScope(db)
    const read = () => s.db.from('residents').select('id').eq('client_id', 'c').limit(8)
    s.prefetch(read)
    expect((await read()).data).toEqual([])
    expect(calls).toEqual(['GET residents'])
    await s.db.from('residents').insert({ id: 'r1' })
    const { data } = await read()
    expect(data).toEqual([{ id: 'r1' }])
    data![0].id = 'mutated'
    expect((await read()).data).toEqual([{ id: 'r1' }])
    expect(calls).toHaveLength(3)
  })

  it('keeps takeover state across mirror writes only', async () => {
    const { db, calls } = fakeDb()
    const s = createTurnScope(db)
    const read = () => s.db.from('whatsapp_conversations').select('id, manager_takeover_until').eq('phone', '1').maybeSingle()
    await read()
    await s.db.from('whatsapp_conversations').update({ last_message_preview: 'x' }).eq('id', '1')
    await read()
    expect(calls.filter((c) => c.startsWith('GET'))).toHaveLength(1)
    await s.db.from('whatsapp_conversations').update({ manager_takeover_until: 'x' }).eq('id', '1')
    await read()
    expect(calls.filter((c) => c.startsWith('GET'))).toHaveLength(2)
  })

  it('flushes deferred work', async () => {
    const s = createTurnScope(fakeDb().db)
    const done: number[] = []
    s.chain(async () => { await new Promise((r) => setTimeout(r, 5)); done.push(1) })
    s.chain(async () => { done.push(2) })
    s.defer(Promise.reject(new Error('x')))
    await s.flush()
    expect(done).toEqual([1, 2])
  })

  it('honours the kill switch', () => {
    vi.stubEnv('WHATSAPP_FAST_PATH', 'false')
    expect(isWhatsAppFastPathEnabled()).toBe(false)
  })
})

describe('typing indicator transport', () => {
  const creds = { phoneNumberId: 'p', accessToken: 't' }
  it('sends one attempt and records no failure', async () => {
    vi.stubEnv('BINO_OUTBOUND_MODE', 'live')
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 2 } }), { status: 503 }))
    vi.stubGlobal('fetch', f)
    await sendWhatsAppTypingIndicator('wamid.1', creds)
    expect(f).toHaveBeenCalledOnce()
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.1', typing_indicator: { type: 'text' },
    })
    expect(failure).not.toHaveBeenCalled()
  })
  it('respects mock outbound mode', async () => {
    vi.stubEnv('BINO_OUTBOUND_MODE', 'mock')
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    await sendWhatsAppTypingIndicator('wamid.1', creds)
    expect(f).not.toHaveBeenCalled()
  })
})
