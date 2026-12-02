import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendResendEmail = vi.fn()

vi.mock('@/lib/email-resend', () => ({
  sendResendEmail: (...args: unknown[]) => sendResendEmail(...args),
}))

vi.mock('@/lib/client/client-email-from', () => ({
  buildClientResendFrom: () => 'Bino <noreply@bino.casa>',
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
          redirectTo: 'https://bino.casa/auth/callback?next=/onboarding',
        },
      })
    )
    expect(sendResendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'admin@example.com',
        subject: 'השלמת הרשמה ל-BINO',
        body: expect.stringContaining('https://auth.example/magic'),
      })
    )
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
