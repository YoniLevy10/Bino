import { beforeEach, describe, expect, it, vi } from 'vitest'

const findAuthUserIdByEmail = vi.fn()
const listClientIdsForUserId = vi.fn()
const sendSignupMagicLink = vi.fn()

vi.mock('@/lib/ensure-organization-user-password', () => ({
  findAuthUserIdByEmail: (...args: unknown[]) => findAuthUserIdByEmail(...args),
}))

vi.mock('@/lib/tenant/tenant-resolution', () => ({
  listClientIdsForUserId: (...args: unknown[]) => listClientIdsForUserId(...args),
}))

vi.mock('@/lib/signup/send-signup-magic-link', () => ({
  sendSignupMagicLink: (...args: unknown[]) => sendSignupMagicLink(...args),
}))

import { createSignupAuthUser } from '@/lib/signup/create-signup-auth-user'

function makeAdmin(overrides?: {
  createUser?: ReturnType<typeof vi.fn>
}) {
  return {
    auth: {
      admin: {
        createUser: overrides?.createUser ?? vi.fn(),
      },
    },
  } as never
}

describe('createSignupAuthUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sendSignupMagicLink.mockResolvedValue({ ok: true })
  })

  it('rejects empty email', async () => {
    const res = await createSignupAuthUser(makeAdmin(), '  ')
    expect(res).toEqual({ ok: false, error: 'חסר אימייל', status: 400 })
  })

  it('returns 409 when existing user already has a client', async () => {
    findAuthUserIdByEmail.mockResolvedValue('user-existing')
    listClientIdsForUserId.mockResolvedValue(['client-1'])
    const res = await createSignupAuthUser(makeAdmin(), 'a@example.com')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.status).toBe(409)
    expect(sendSignupMagicLink).not.toHaveBeenCalled()
  })

  it('reuses existing user without clients and always sends magic link', async () => {
    findAuthUserIdByEmail.mockResolvedValue('user-existing')
    listClientIdsForUserId.mockResolvedValue([])
    const createUser = vi.fn()
    const res = await createSignupAuthUser(makeAdmin({ createUser }), 'reuse@example.com')
    expect(res).toEqual({ ok: true, userId: 'user-existing' })
    expect(createUser).not.toHaveBeenCalled()
    expect(sendSignupMagicLink).toHaveBeenCalledWith(expect.anything(), 'reuse@example.com')
  })

  it('creates new auth user then sends magic link', async () => {
    findAuthUserIdByEmail.mockResolvedValue(null)
    const createUser = vi.fn().mockResolvedValue({
      data: { user: { id: 'user-new' } },
      error: null,
    })
    const res = await createSignupAuthUser(makeAdmin({ createUser }), 'New@Example.com')
    expect(res).toEqual({ ok: true, userId: 'user-new' })
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'new@example.com',
        email_confirm: true,
      })
    )
    expect(sendSignupMagicLink).toHaveBeenCalledWith(expect.anything(), 'new@example.com')
  })

  it('fails when magic link email cannot be sent', async () => {
    findAuthUserIdByEmail.mockResolvedValue('user-existing')
    listClientIdsForUserId.mockResolvedValue([])
    sendSignupMagicLink.mockResolvedValue({ ok: false, error: 'Resend down' })
    const res = await createSignupAuthUser(makeAdmin(), 'x@example.com')
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.status).toBe(502)
      expect(res.error).toContain('Resend down')
    }
  })
})
