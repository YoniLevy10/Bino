/**
 * Minimal APNs HTTP/2 sender (token auth / .p8).
 * No-ops when APNs env is incomplete — keep VAPID web push independent.
 *
 * Required env (never commit values):
 * - APNS_KEY_ID — 10-char Key ID from Apple Developer → Keys
 * - APNS_TEAM_ID — 10-char Team ID (may match APPLE_TEAM_ID)
 * - APNS_PRIVATE_KEY — .p8 PEM contents (use \n for newlines in Vercel)
 * Optional:
 * - APNS_BUNDLE_ID — default casa.bino.app
 * - APNS_PRODUCTION — "true" for api.push.apple.com; else sandbox
 */

import crypto from 'node:crypto'
import http2 from 'node:http2'

export type ApnsEnvironment = 'sandbox' | 'production'

export type ApnsPayload = {
  title: string
  body: string
  url: string
  badge?: number
  tag?: string
}

type ApnsConfig = {
  keyId: string
  teamId: string
  bundleId: string
  privateKeyPem: string
  production: boolean
}

let cachedJwt: { token: string; expiresAtMs: number } | null = null

export function isApnsConfigured(): boolean {
  return readApnsConfig() != null
}

export function defaultApnsEnvironment(): ApnsEnvironment {
  return process.env.APNS_PRODUCTION?.trim() === 'true' ? 'production' : 'sandbox'
}

function readApnsConfig(): ApnsConfig | null {
  const keyId = process.env.APNS_KEY_ID?.trim() || ''
  const teamId = (process.env.APNS_TEAM_ID || process.env.APPLE_TEAM_ID || '').trim()
  const rawKey = process.env.APNS_PRIVATE_KEY?.trim() || ''
  if (!/^[A-Z0-9]{10}$/i.test(keyId) || !/^[A-Z0-9]{10}$/i.test(teamId) || !rawKey) {
    return null
  }
  const privateKeyPem = normalizePem(rawKey)
  if (!privateKeyPem.includes('BEGIN PRIVATE KEY')) return null
  return {
    keyId: keyId.toUpperCase(),
    teamId: teamId.toUpperCase(),
    bundleId: (process.env.APNS_BUNDLE_ID || 'casa.bino.app').trim() || 'casa.bino.app',
    privateKeyPem,
    production: process.env.APNS_PRODUCTION?.trim() === 'true',
  }
}

function normalizePem(raw: string): string {
  let value = raw.trim()
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1)
  }
  return value.replace(/\\n/g, '\n')
}

function base64url(buf: Buffer | string): string {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  return b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

/** Convert OpenSSL ECDSA DER signature to JOSE raw r||s (64 bytes for P-256). */
function ecdsaDerToJose(der: Buffer): Buffer {
  let offset = 0
  if (der[offset++] !== 0x30) throw new Error('APNs JWT: bad DER')
  const seqLen = der[offset++]
  if (seqLen & 0x80) {
    const n = seqLen & 0x7f
    offset += n
  }
  if (der[offset++] !== 0x02) throw new Error('APNs JWT: bad DER r')
  const rLen = der[offset++]
  let r = der.subarray(offset, offset + rLen)
  offset += rLen
  if (der[offset++] !== 0x02) throw new Error('APNs JWT: bad DER s')
  const sLen = der[offset++]
  let s = der.subarray(offset, offset + sLen)
  // Strip leading zero padding; left-pad to 32 bytes
  while (r.length > 1 && r[0] === 0x00) r = r.subarray(1)
  while (s.length > 1 && s[0] === 0x00) s = s.subarray(1)
  const out = Buffer.alloc(64)
  r.copy(out, 32 - r.length)
  s.copy(out, 64 - s.length)
  return out
}

function createApnsJwt(config: ApnsConfig): string {
  const now = Math.floor(Date.now() / 1000)
  if (cachedJwt && cachedJwt.expiresAtMs > Date.now() + 30_000) {
    return cachedJwt.token
  }
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }))
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat: now }))
  const signingInput = `${header}.${claims}`
  const sign = crypto.createSign('SHA256')
  sign.update(signingInput)
  sign.end()
  const der = sign.sign(config.privateKeyPem)
  const jose = ecdsaDerToJose(der)
  const token = `${signingInput}.${base64url(jose)}`
  // Apple allows up to 1 hour; refresh earlier.
  cachedJwt = { token, expiresAtMs: Date.now() + 50 * 60 * 1000 }
  return token
}

export type ApnsSendResult =
  | { ok: true }
  | { ok: false; expired: boolean; status: number; reason?: string }

/**
 * Send one alert to a device token. Returns expired=true on BadDeviceToken / Unregistered.
 */
export async function sendApnsNotification(
  deviceToken: string,
  payload: ApnsPayload,
  environment?: ApnsEnvironment
): Promise<ApnsSendResult> {
  const config = readApnsConfig()
  if (!config) return { ok: false, expired: false, status: 0, reason: 'not_configured' }

  const token = deviceToken.replace(/\s+/g, '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(token)) {
    return { ok: false, expired: true, status: 400, reason: 'BadDeviceToken' }
  }

  const useProduction =
    environment === 'production' ? true : environment === 'sandbox' ? false : config.production
  const host = useProduction ? 'api.push.apple.com' : 'api.sandbox.push.apple.com'
  const path = `/3/device/${token}`

  const body = JSON.stringify({
    aps: {
      alert: { title: payload.title, body: payload.body },
      badge: typeof payload.badge === 'number' ? payload.badge : 1,
      sound: 'default',
    },
    url: payload.url,
    tag: payload.tag || undefined,
  })

  const jwt = createApnsJwt(config)

  return await new Promise<ApnsSendResult>((resolve) => {
    const client = http2.connect(`https://${host}`)
    client.on('error', () => {
      resolve({ ok: false, expired: false, status: 0, reason: 'connection_error' })
    })

    const req = client.request({
      ':method': 'POST',
      ':path': path,
      authorization: `bearer ${jwt}`,
      'apns-topic': config.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    })

    let status = 0
    const chunks: Buffer[] = []
    req.on('response', (headers) => {
      status = Number(headers[':status'] || 0)
    })
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      client.close()
      if (status === 200) {
        resolve({ ok: true })
        return
      }
      let reason: string | undefined
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { reason?: string }
        reason = parsed.reason
      } catch {
        /* ignore */
      }
      const expired =
        status === 410 ||
        reason === 'BadDeviceToken' ||
        reason === 'Unregistered' ||
        reason === 'ExpiredToken'
      resolve({ ok: false, expired, status, reason })
    })
    req.on('error', () => {
      client.close()
      resolve({ ok: false, expired: false, status: 0, reason: 'request_error' })
    })
    req.end(body)
  })
}

/** Test helper — clear JWT cache between tests. */
export function resetApnsJwtCacheForTests(): void {
  cachedJwt = null
}
