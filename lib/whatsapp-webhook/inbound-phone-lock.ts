import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'

const logger = getLogger()
const LOCK_MS = 25_000
const WAIT_STEP_MS = 200
const WAIT_MAX_MS = 8_000
const ACQUIRE_ERROR_RETRIES = 3

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class WhatsAppInboundLockError extends Error {
  code: 'lock_unavailable' | 'lock_busy'
  constructor(code: 'lock_unavailable' | 'lock_busy', message: string) {
    super(message)
    this.name = 'WhatsAppInboundLockError'
    this.code = code
  }
}

type AcquireResult = { lease: string } | 'busy' | 'error'

async function tryAcquire(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string
): Promise<AcquireResult> {
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const lockedUntil = new Date(now + LOCK_MS).toISOString()

  // Compare-and-swap: only an expired/absent holder can take the row.
  const { data: claimed, error: claimErr } = await supabaseAdmin
    .from('whatsapp_inbound_locks')
    .update({ locked_until: lockedUntil, updated_at: nowIso })
    .eq('client_id', clientId)
    .eq('phone', phone)
    .lt('locked_until', nowIso)
    .select('phone')
    .maybeSingle()

  if (claimErr) {
    logger.warn('WEBHOOK', 'inbound phone lock claim failed', {
      err: claimErr.message,
      phoneTail: phone.slice(-4),
    })
    return 'error'
  }
  if (claimed?.phone) return { lease: lockedUntil }

  const { error: insertErr } = await supabaseAdmin.from('whatsapp_inbound_locks').insert({
    client_id: clientId,
    phone,
    locked_until: lockedUntil,
    updated_at: nowIso,
  })
  if (!insertErr) return { lease: lockedUntil }

  const insertCode = (insertErr as { code?: string }).code
  const duplicate =
    insertCode === '23505' || /duplicate|unique/i.test(insertErr.message || '')
  if (!duplicate) {
    logger.warn('WEBHOOK', 'inbound phone lock insert failed', {
      err: insertErr.message,
      phoneTail: phone.slice(-4),
    })
    return 'error'
  }

  return 'busy'
}

async function release(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string,
  lease: string
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('whatsapp_inbound_locks')
    .update({ locked_until: new Date(0).toISOString(), updated_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('phone', phone)
    // Only release our own lease; a later holder may own the row after expiry.
    .eq('locked_until', lease)
  if (error) {
    logger.warn('WEBHOOK', 'inbound phone lock release failed', { err: error.message })
  }
}

/**
 * Serialize inbound turns per tenant+phone.
 * Fail closed: lock errors/timeouts throw so the webhook returns 503 and Meta retries.
 * Messages are not processed unlocked and are not silently dropped.
 */
export async function withWhatsAppInboundPhoneLock<T>(
  supabaseAdmin: SupabaseClient,
  clientId: string,
  phone: string,
  fn: () => Promise<T>,
  opts?: { waitMaxMs?: number; waitStepMs?: number }
): Promise<T> {
  const waitMaxMs = opts?.waitMaxMs ?? WAIT_MAX_MS
  const waitStepMs = opts?.waitStepMs ?? WAIT_STEP_MS
  const started = Date.now()
  let lease: string | null = null
  let consecutiveErrors = 0
  while (Date.now() - started < waitMaxMs) {
    const result = await tryAcquire(supabaseAdmin, clientId, phone)
    if (typeof result === 'object') {
      lease = result.lease
      break
    }
    if (result === 'error') {
      consecutiveErrors += 1
      if (consecutiveErrors >= ACQUIRE_ERROR_RETRIES) {
        throw new WhatsAppInboundLockError(
          'lock_unavailable',
          'inbound phone lock unavailable after retries'
        )
      }
    } else {
      consecutiveErrors = 0
    }
    await sleep(waitStepMs)
  }
  if (!lease) {
    throw new WhatsAppInboundLockError(
      'lock_busy',
      'inbound phone lock wait timed out'
    )
  }
  try {
    return await fn()
  } finally {
    await release(supabaseAdmin, clientId, phone, lease)
  }
}
