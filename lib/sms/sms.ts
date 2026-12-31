import { getSupabaseAdmin } from '@/lib/supabase-admin'
import {
  normalizePhone019,
  post019SmsOnce,
  resolve019SmsSource,
  is019UnverifiedSourceError,
  is019SmsConfigured,
  SMS_019_FALLBACK_SENDER,
  SMS_019_SENDER,
} from '@/lib/sms/sms-019-core'
import { sanitizeSmsCampaignBody } from '@/lib/sms/sms-campaign-message'
import { isOutboundLiveAllowed, outboundMockResult } from '@/lib/shared/outbound-mode'
import { normalizePhoneUs } from '@/lib/phone/normalize-phone'
import type { AppLocale } from '@/lib/i18n/locales'

const RETRIES = 3
const BETWEEN_MS = 2000

const DEFAULT_MAX_SMS_CHARS = 900

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function getMaxSmsChars(): number {
  const raw = process.env.SMS_019_MAX_CHARS
  const n = raw ? Number(String(raw).trim()) : NaN
  // keep this conservative; 019SMS rejects oversized payloads with status 989
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_SMS_CHARS
  return Math.max(50, Math.floor(n))
}

function clampSmsMessage(message: string): { message: string; truncated: boolean; originalLength: number } {
  const originalLength = message.length
  const max = getMaxSmsChars()

  // Normalize newlines and trim. Keep content as-is otherwise (Hebrew is supported).
  const normalized = message.replace(/\r\n/g, '\n').trim()
  if (normalized.length <= max) {
    return { message: normalized, truncated: normalized.length !== originalLength, originalLength }
  }

  // Use ASCII suffix to avoid any provider quirks.
  const suffix = '...'
  const sliceTo = Math.max(1, max - suffix.length)
  return {
    message: `${normalized.slice(0, sliceTo)}${suffix}`,
    truncated: true,
    originalLength,
  }
}

export type Send019SmsRetryContext = {
  clientId?: string | null
  channel: string
  /** Recipient locale when the caller already resolved it. */
  locale?: AppLocale
  /** Manager-written content (campaigns) is delivered verbatim. */
  verbatim?: boolean
}

const AUDIENCE: Record<string, 'worker' | 'resident' | 'manager'> = {
  worker_sms: 'worker',
  manager_sms: 'manager',
  resident_sms: 'resident',
  document_sign: 'resident',
}

/**
 * 019SMS: up to 3 attempts, 2s backoff, 10s timeout per attempt.
 * Logs to failed_notifications after final failure.
 * Returns ok + last error so callers can fall back to the platform sender on 512/515.
 */
export async function send019SmsWithRetries(
  normalizedPhone: string,
  message: string,
  from: string,
  ctx: Send019SmsRetryContext,
  opts?: { persistFailure?: boolean }
): Promise<{ ok: boolean; lastErr: string }> {
  if (!isOutboundLiveAllowed()) {
    outboundMockResult('sms', {
      channel: ctx.channel,
      destination: normalizedPhone,
      source: from,
      messageLength: message.length,
    })
    return { ok: true, lastErr: '' }
  }

  let lastErr = 'unknown'
  const persistFailure = opts?.persistFailure !== false

  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const result = await post019SmsOnce(normalizedPhone, message, from)
    if (result.ok) {
      console.log('✅ SMS_019_SENT', {
        channel: ctx.channel,
        destination: normalizedPhone,
        source: from,
      })
      return { ok: true, lastErr: '' }
    }
    lastErr = result.error
    console.error(`❌ SMS_019_ATTEMPT_${attempt}_${RETRIES}_FAILED`, {
      channel: ctx.channel,
      destination: normalizedPhone,
      source: from,
      detail: lastErr,
    })
    // Unverified source never recovers on retry with the same sender — abort early.
    if (is019UnverifiedSourceError(lastErr)) break
    if (attempt < RETRIES) await sleep(BETWEEN_MS)
  }

  console.error('❌ SMS_019_FINAL_FAILURE after retries', {
    channel: ctx.channel,
    destination: normalizedPhone,
    source: from,
    lastErr,
  })

  if (persistFailure) {
    try {
      const admin = getSupabaseAdmin()
      await admin.from('failed_notifications').insert({
        client_id: ctx.clientId ?? null,
        channel: ctx.channel,
        destination: normalizedPhone,
        payload: message.length > 2000 ? `${message.slice(0, 2000)}…` : message,
        error_message: lastErr.length > 2000 ? `${lastErr.slice(0, 2000)}…` : lastErr,
      })

      const { notifyPlatformOps } = await import('@/lib/ops/platform-ops-alert')
      void notifyPlatformOps({
        kind: 'sms_failure',
        title: 'כשל שליחת SMS',
        message: lastErr,
        clientId: ctx.clientId ?? null,
        details: { channel: ctx.channel, destination: normalizedPhone, source: from },
      })
    } catch (e) {
      console.error('⚠️ failed_notifications insert skipped or failed:', e instanceof Error ? e.message : String(e))
    }
  }

  return { ok: false, lastErr }
}

export async function send019StaffSms(
  phoneNumber: string,
  message: string,
  senderPreferred: string | null | undefined,
  ctx: Send019SmsRetryContext
): Promise<boolean> {
  if (!phoneNumber) {
    console.error('❌ SMS_SEND_FAILURE: phoneNumber is missing')
    return false
  }
  if (!message) {
    console.error('❌ SMS_SEND_FAILURE: message is empty')
    return false
  }

  if (ctx.clientId) {
    try {
      const admin = getSupabaseAdmin()
      const { loadTenantLocale } = await import('@/lib/i18n/recipient-locale')
      const tenant = await loadTenantLocale(admin, ctx.clientId)
      if (tenant.config.country !== 'IL') {
        console.error('❌ SMS_SEND_FAILURE: SMS sending is not configured for this region yet', { clientId: ctx.clientId })
        return false
      }
      if (!ctx.verbatim && /[\u05d0-\u05ea]/.test(message)) {
        const { outboundFor } = await import('@/lib/i18n/outbound')
        const out = await outboundFor(admin, ctx.clientId, { phone: phoneNumber, audience: AUDIENCE[ctx.channel], locale: ctx.locale })
        message = out.t(message)
      }
    } catch {
      /* locale lookup never blocks delivery */
    }
  }

  // 019SMS rejects emoji with HTTP 200 + non-zero XML status — strip for all staff SMS.
  message = sanitizeSmsCampaignBody(message)
  if (!message) {
    console.error('❌ SMS_SEND_FAILURE: message empty after emoji sanitize')
    return false
  }

  const isProduction = process.env.NODE_ENV === 'production'

  if (!isProduction && !is019SmsConfigured()) {
    console.log('📱 SMS_DEVELOPMENT: Not sending SMS in development mode (missing credentials)')
    console.log('📱 SMS_RECIPIENT:', phoneNumber)
    console.log('📱 SMS_MESSAGE_LENGTH:', message.length)
    return true
  }

  if (!is019SmsConfigured()) {
    console.error(
      '❌ SMS_SEND_FAILURE: 019SMS credentials not configured (SMS_019_USERNAME + SMS_019_TOKEN)'
    )
    return false
  }

  const normalizedPhone = normalizePhone019(phoneNumber)
  if (!normalizedPhone) {
    if (normalizePhoneUs(phoneNumber)) {
      console.error('❌ SMS_SEND_FAILURE: SMS sending is not configured for this region yet', {
        originalPhone: phoneNumber,
      })
      return false
    }
    console.error('❌ SMS_SEND_FAILURE: phoneNumber could not be normalized', { originalPhone: phoneNumber })
    return false
  }

  const clamped = clampSmsMessage(message)
  if (!clamped.message) {
    console.error('❌ SMS_SEND_FAILURE: message became empty after normalization', {
      channel: ctx.channel,
      destination: normalizedPhone,
    })
    return false
  }

  // 019SMS only accepts registered/verified phone numbers as sender — never alphanumeric.
  const preferred = resolve019SmsSource(senderPreferred)
  const platform = normalizePhone019(SMS_019_SENDER) || SMS_019_FALLBACK_SENDER
  const canFallback = preferred !== platform

  console.log('📱 SMS_SEND_START', {
    channel: ctx.channel,
    normalizedPhone,
    source: preferred,
    messageLength: clamped.message.length,
    ...(clamped.truncated
      ? { truncated: true, originalLength: clamped.originalLength, maxChars: getMaxSmsChars() }
      : {}),
  })

  const first = await send019SmsWithRetries(normalizedPhone, clamped.message, preferred, ctx, {
    // Defer failed_notifications if we may still succeed via platform sender.
    persistFailure: !canFallback,
  })
  if (first.ok) return true

  if (canFallback && is019UnverifiedSourceError(first.lastErr)) {
    console.warn('⚠️ SMS_SENDER_UNVERIFIED_FALLBACK', {
      channel: ctx.channel,
      preferred,
      platform,
      detail: first.lastErr,
    })
    const second = await send019SmsWithRetries(normalizedPhone, clamped.message, platform, ctx)
    return second.ok
  }

  if (canFallback) {
    await persistSmsFailure(ctx, normalizedPhone, clamped.message, first.lastErr)
  }

  return false
}

async function persistSmsFailure(
  ctx: Send019SmsRetryContext,
  destination: string,
  message: string,
  lastErr: string
): Promise<void> {
  try {
    const admin = getSupabaseAdmin()
    await admin.from('failed_notifications').insert({
      client_id: ctx.clientId ?? null,
      channel: ctx.channel,
      destination,
      payload: message.length > 2000 ? `${message.slice(0, 2000)}…` : message,
      error_message: lastErr.length > 2000 ? `${lastErr.slice(0, 2000)}…` : lastErr,
    })
    const { notifyPlatformOps } = await import('@/lib/ops/platform-ops-alert')
    void notifyPlatformOps({
      kind: 'sms_failure',
      title: 'כשל שליחת SMS',
      message: lastErr,
      clientId: ctx.clientId ?? null,
      details: { channel: ctx.channel, destination },
    })
  } catch (e) {
    console.error('⚠️ failed_notifications insert skipped or failed:', e instanceof Error ? e.message : String(e))
  }
}

