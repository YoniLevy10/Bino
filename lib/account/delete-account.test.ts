import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  DELETE_ACCOUNT_CONFIRM_PHRASE,
  deleteManagerAccount,
} from '@/lib/account/delete-account'

vi.mock('@/lib/apple-signin/revoke', () => ({
  revokeAppleForAccountDeletion: vi.fn(async () => ({
    status: 'skipped',
    reason: 'no_apple_identity',
  })),
}))

import { revokeAppleForAccountDeletion } from '@/lib/apple-signin/revoke'

function makeAdmin(opts?: {
  identities?: Array<{ provider: string }>
  deleteError?: { message: string } | null
}) {
  const deleteEq = vi.fn(async () => ({ error: null }))
  const from = vi.fn(() => ({
    delete: () => ({ eq: deleteEq }),
  }))
  return {
    from,
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: {
            user: {
              id: 'user-1',
              identities: opts?.identities ?? [{ provider: 'email' }],
            },
          },
          error: null,
        })),
        deleteUser: vi.fn(async () => ({
          data: {},
          error: opts?.deleteError ?? null,
        })),
      },
    },
    _deleteEq: deleteEq,
  }
}

describe('deleteManagerAccount', () => {
  beforeEach(() => {
    vi.mocked(revokeAppleForAccountDeletion).mockClear()
  })

  it('rejects wrong confirm phrase', async () => {
    const admin = makeAdmin()
    const res = await deleteManagerAccount(admin as never, {
      userId: 'user-1',
      clientId: 'client-1',
      confirmPhrase: 'מחק',
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('CONFIRM_MISMATCH')
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled()
  })

  it('deletes auth user after cleanup and SIWA revoke attempt', async () => {
    const admin = makeAdmin({ identities: [{ provider: 'apple' }] })
    vi.mocked(revokeAppleForAccountDeletion).mockResolvedValueOnce({
      status: 'revoked',
      hint: 'refresh_token',
    })

    const res = await deleteManagerAccount(admin as never, {
      userId: 'user-1',
      clientId: 'client-1',
      confirmPhrase: DELETE_ACCOUNT_CONFIRM_PHRASE,
      appleRefreshToken: 'rt-1',
    })

    expect(res.ok).toBe(true)
    expect(revokeAppleForAccountDeletion).toHaveBeenCalledWith(
      expect.objectContaining({
        hasAppleIdentity: true,
        appleRefreshToken: 'rt-1',
      })
    )
    expect(admin.from).toHaveBeenCalledWith('push_subscriptions')
    expect(admin.from).toHaveBeenCalledWith('native_push_tokens')
    expect(admin.from).toHaveBeenCalledWith('google_calendar_connections')
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('user-1')
    if (res.ok) expect(res.appleRevoke.status).toBe('revoked')
  })

  it('surfaces deleteUser failures', async () => {
    const admin = makeAdmin({ deleteError: { message: 'boom' } })
    const res = await deleteManagerAccount(admin as never, {
      userId: 'user-1',
      clientId: 'client-1',
      confirmPhrase: DELETE_ACCOUNT_CONFIRM_PHRASE,
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('DELETE_FAILED')
  })
})
