/**
 * Apple Sign in with Apple client_secret JWT (ES256).
 * Used for token exchange / revoke against appleid.apple.com.
 * @see https://developer.apple.com/documentation/signinwithapplerestapi/generate-and-validate-tokens
 */
import { createPrivateKey, sign } from 'node:crypto'

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

/** Normalize PEM that may arrive from env with literal `\n` escapes. */
export function normalizeApplePrivateKeyPem(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.includes('BEGIN') && trimmed.includes('\n')) return trimmed
  return trimmed.replace(/\\n/g, '\n')
}

export type AppleClientSecretInput = {
  teamId: string
  clientId: string
  keyId: string
  privateKeyPem: string
  /** Unix seconds; defaults to now. */
  nowSec?: number
  /** Lifetime seconds (Apple max ~6 months). Default 1 hour. */
  ttlSec?: number
}

/**
 * Builds the client_secret JWT Apple requires for /auth/token and /auth/revoke.
 */
export function createAppleClientSecret(input: AppleClientSecretInput): string {
  const teamId = input.teamId.trim()
  const clientId = input.clientId.trim()
  const keyId = input.keyId.trim()
  const pem = normalizeApplePrivateKeyPem(input.privateKeyPem)
  if (!teamId || !clientId || !keyId || !pem) {
    throw new Error('APPLE_SIGN_IN_MISSING_CREDENTIALS')
  }

  const now = input.nowSec ?? Math.floor(Date.now() / 1000)
  const ttl = Math.min(Math.max(input.ttlSec ?? 3600, 60), 15_777_000)
  const header = { alg: 'ES256', kid: keyId }
  const payload = {
    iss: teamId,
    iat: now,
    exp: now + ttl,
    aud: 'https://appleid.apple.com',
    sub: clientId,
  }

  const signingInput = `${base64urlJson(header)}.${base64urlJson(payload)}`
  const key = createPrivateKey(pem)
  const signature = sign('SHA256', Buffer.from(signingInput, 'utf8'), {
    key,
    dsaEncoding: 'ieee-p1363',
  })
  return `${signingInput}.${signature.toString('base64url')}`
}

export type AppleSignInEnv = {
  teamId: string
  clientId: string
  keyId: string
  privateKeyPem: string
}

/** Reads Apple SIWA server credentials from env (optional until owner configures). */
export function readAppleSignInEnv(
  env: Record<string, string | undefined> = process.env
): AppleSignInEnv | null {
  const teamId = (env.APPLE_TEAM_ID || '').trim()
  const clientId = (env.APPLE_SIGN_IN_CLIENT_ID || '').trim()
  const keyId = (env.APPLE_SIGN_IN_KEY_ID || '').trim()
  const privateKeyPem = normalizeApplePrivateKeyPem(env.APPLE_SIGN_IN_PRIVATE_KEY || '')
  if (!teamId || !clientId || !keyId || !privateKeyPem) return null
  return { teamId, clientId, keyId, privateKeyPem }
}
