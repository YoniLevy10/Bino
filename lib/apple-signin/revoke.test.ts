import { describe, expect, it, vi } from 'vitest'
import { revokeAppleForAccountDeletion, revokeAppleToken } from '@/lib/apple-signin/revoke'

describe('apple revoke helpers', () => {
  it('skips when there is no Apple identity', async () => {
    const res = await revokeAppleForAccountDeletion({ hasAppleIdentity: false })
    expect(res).toEqual({ status: 'skipped', reason: 'no_apple_identity' })
  })

  it('skips when credentials are not configured', async () => {
    const res = await revokeAppleToken('tok', 'refresh_token', { env: null })
    expect(res).toEqual({ status: 'skipped', reason: 'apple_sign_in_env_not_configured' })
  })

  it('posts revoke and returns revoked on 200', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '',
    }))
    const createSecret = vi.fn(() => 'secret.jwt')
    const res = await revokeAppleToken('refresh-1', 'refresh_token', {
      env: {
        teamId: 'AB12CD34EF',
        clientId: 'casa.bino.app.web',
        keyId: 'KEY',
        privateKeyPem: 'pem',
      },
      fetchFn: fetchFn as never,
      createSecret: createSecret as never,
    })
    expect(res).toEqual({ status: 'revoked', hint: 'refresh_token' })
    expect(fetchFn).toHaveBeenCalledWith(
      'https://appleid.apple.com/auth/revoke',
      expect.objectContaining({ method: 'POST' }),
      12_000
    )
  })

  it('uses authorization code exchange then revoke', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ refresh_token: 'rt-new' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => '',
      })

    const res = await revokeAppleForAccountDeletion({
      hasAppleIdentity: true,
      appleAuthorizationCode: 'auth-code',
      deps: {
        env: {
          teamId: 'AB12CD34EF',
          clientId: 'casa.bino.app.web',
          keyId: 'KEY',
          privateKeyPem: 'pem',
        },
        fetchFn: fetchFn as never,
        createSecret: () => 'secret.jwt',
      },
    })

    expect(res).toEqual({ status: 'revoked', hint: 'refresh_token' })
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'https://appleid.apple.com/auth/token',
      expect.anything(),
      12_000
    )
  })
})
