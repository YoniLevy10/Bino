import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'

const logger = getLogger()
const LOCK_MS = 25_000
const WAIT_STEP_MS = 200
const WAIT_MAX_MS = 8_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function tryAcquire(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<boolean> {
  const now = Date.now()
  const lockedUntil = new Date(now + LOCK_MS).toISOString()
  const { data: existing, error: readErr } = await supabaseAdmin
    .from('whatsapp_inbound_locks')
    .select('locked_until')
    .eq('client_id', clientId)
    .eq('phone', phone)
    .maybeSingle()

  if (readErr) {
    logger.warn('WEBHOOK', 'inbound phone lock read failed; continuing without lock', {
      err: readErr.message,
    })
    return true
  }

  const currentUntil = existing?.locked_until
    ? new Date(String(existing.locked_until)).getTime()
    : 0
  if (currentUntil > now) return false

  const { error: upsertErr } = await supabaseAdmin.from('whatsapp_inbound_locks').upsert(
    {
      client_id: clientId,
      phone,
      locked_until: lockedUntil,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_id,phone' }
  )
  if (upsertErr) {
    logger.warn('WEBHOOK', 'inbound phone lock upsert failed; continuing without lock', {
      err: upsertErr.message,
    })
    return true
  }
  return true
}

async function release(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('whatsapp_inbound_locks')
    .update({ locked_until: new Date(0).toISOString(), updated_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('phone', phone)
  if (error) {
    logger.warn('WEBHOOK', 'inbound phone lock release failed', { err: error.message })
  }
}

/** Wait briefly for the previous turn from this phone, then run. Fail-open. */
export async function withWhatsAppInboundPhoneLock<T>(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string,
  fn: () => Promise<T>
): Promise<T> {
  const started = Date.now()
  let acquired = false
  while (Date.now() - started < WAIT_MAX_MS) {
    acquired = await tryAcquire(supabaseAdmin, clientId, phone)
    if (acquired) break
    await sleep(WAIT_STEP_MS)
  }
  if (!acquired) {
    logger.warn('WEBHOOK', 'inbound phone lock wait timed out; processing anyway', {
      phoneTail: phone.slice(-4),
    })
  }
  try {
    return await fn()
  } finally {
    if (acquired) await release(supabaseAdmin, clientId, phone)
  }
}
