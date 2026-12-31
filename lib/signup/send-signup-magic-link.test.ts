import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendResendEmail = vi.fn()

vi.mock('@/lib/email-resend', () => ({
  sendResendEmail: (...args: unknown[]) => sendResendEmail(...args),
}))

vi.mock('@/lib/client/client-email-from', () => ({
  buildClientResendFrom: () => 'Bino By OpsBrain <noreply@bino.casa>',
}))

vi.mock('@/lib/shared/public-app-url', () => ({
  getPublicAppUrl: () => 'https://bino.casa',
}))

import { sendSignupMagicLink } from '@/lib/signup/send-signup-magic-link'

describe('sendSignupMagicLink', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sendResendEmail.mockResolvedValue({ ok: true, id: 'email-1' })
  })

  it('generates magic link and sends via Resend', async () => {
    const generateLink = vi.fn().mockResolvedValue({
      data: { properties: { action_link: 'https://auth.example/magic' } },
      error: null,
    })
    const admin = { auth: { admin: { generateLink } } } as never

    const res = await sendSignupMagicLink(admin, 'Admin@Example.com')
    expect(res).toEqual({ ok: true })
    expect(generateLink).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'magiclink',
        email: 'admin@example.com',
        options: {
          redirectTo: 'https://bino.casa/auth/magic?next=/setup',
        },
      })
    )
    expect(sendResendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'admin@example.com',
        subject: 'כניסה ל-BINO',
        body: expect.stringContaining('https://auth.example/magic'),
      })
    )
  })

  it('sends a first-party link and a code so signup can finish inside the iOS app', async () => {
    const generateLink = vi.fn().mockResolvedValue({
      data: { properties: { action_link: 'https://auth.example/magic', hashed_token: 'abc', email_otp: '123456' } },
      error: null,
    })
    const admin = { auth: { admin: { generateLink } } } as never

    expect(await sendSignupMagicLink(admin, 'a@example.com')).toEqual({ ok: true })
    const body = sendResendEmail.mock.calls[0][0].body as string
    expect(body).toContain('https://bino.casa/auth/magic?next=%2Fsetup#token_hash=abc')
    expect(body).toContain('123456')
    expect(body).not.toContain('auth.example')
  })

  it('returns error when generateLink fails', async () => {
    const generateLink = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'rate limited' },
    })
    const admin = { auth: { admin: { generateLink } } } as never
    const res = await sendSignupMagicLink(admin, 'a@b.com')
    expect(res).toEqual({ ok: false, error: 'rate limited' })
    expect(sendResendEmail).not.toHaveBeenCalled()
  })
})
