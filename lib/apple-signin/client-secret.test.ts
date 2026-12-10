import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createAppleClientSecret,
  normalizeApplePrivateKeyPem,
  readAppleSignInEnv,
} from '@/lib/apple-signin/client-secret'

function samplePem(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

describe('apple client secret', () => {
  it('normalizes escaped newlines from env', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----'
    expect(normalizeApplePrivateKeyPem(pem)).toContain('\nABC\n')
  })

  it('builds a three-part ES256 JWT', () => {
    const pem = samplePem()
    const jwt = createAppleClientSecret({
      teamId: 'AB12CD34EF',
      clientId: 'casa.bino.app.web',
      keyId: 'KEY1234567',
      privateKeyPem: pem,
      nowSec: 1_700_000_000,
      ttlSec: 3600,
    })
    const parts = jwt.split('.')
    expect(parts).toHaveLength(3)
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg: string
      kid: string
    }
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      iss: string
      sub: string
      aud: string
      exp: number
    }
    expect(header).toEqual({ alg: 'ES256', kid: 'KEY1234567' })
    expect(payload.iss).toBe('AB12CD34EF')
    expect(payload.sub).toBe('casa.bino.app.web')
    expect(payload.aud).toBe('https://appleid.apple.com')
    expect(payload.exp).toBe(1_700_003_600)
  })

  it('readAppleSignInEnv returns null when incomplete', () => {
    expect(readAppleSignInEnv({})).toBeNull()
    expect(
      readAppleSignInEnv({
        APPLE_TEAM_ID: 'AB12CD34EF',
        APPLE_SIGN_IN_CLIENT_ID: 'casa.bino.app.web',
        APPLE_SIGN_IN_KEY_ID: 'KEY',
        // missing private key
      })
    ).toBeNull()
  })
})
