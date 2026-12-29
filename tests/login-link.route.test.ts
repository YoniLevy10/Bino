import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildLoginLink, needsPasswordPrompt, safeNextPath, validateNewPassword } from '@/lib/account/login-link'

const m = vi.hoisted(() => ({
  limit: vi.fn(),
  find: vi.fn(),
  clients: vi.fn(),
  generate: vi.fn(),
  mail: vi.fn(),
}))
vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdmin: () => ({ auth: { admin: { generateLink: m.generate } } }),
}))
vi.mock('@/lib/shared/rate-limit', () => ({ checkRateLimit: m.limit }))
vi.mock('@/lib/run-after-response', () => ({ runAfterResponse: (_: string, work: () => Promise<void>) => work() }))
vi.mock('@/lib/ensure-organization-user-password', () => ({ findAuthUserIdByEmail: m.find }))
vi.mock('@/lib/tenant/tenant-resolution', () => ({ listClientIdsForUserId: m.clients }))
vi.mock('@/lib/email-resend', () => ({ sendResendEmail: m.mail }))

import { POST } from '@/app/api/public/login-link/route'

const post = (body: unknown) =>
  POST(new Request('http://localhost/api/public/login-link', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.resetAllMocks()
  m.limit.mockResolvedValue({ isLimited: false })
  m.find.mockResolvedValue('u1')
  m.clients.mockResolvedValue(['c1'])
  m.generate.mockResolvedValue({ data: { properties: { hashed_token: 'abc', email_otp: '123456' } }, error: null })
  m.mail.mockResolvedValue({ ok: true })
})

describe('POST /api/public/login-link', () => {
  it('emails a link and code to an existing manager', async () => {
    expect((await post({ email: ' Dana@Example.com ', next: '//evil.com' })).status).toBe(200)
    const mail = m.mail.mock.calls[0][0]
    expect(mail.to).toBe('dana@example.com')
    expect(mail.body).toContain('123456')
    expect(mail.body).toContain('/auth/magic?next=%2Fdashboard#token_hash=abc')
  })

  it('answers the same for unknown users and users without a company', async () => {
    m.find.mockResolvedValueOnce(null)
    expect(await (await post({ email: 'x@example.com' })).json()).toEqual({ ok: true })
    m.clients.mockResolvedValueOnce([])
    expect(await (await post({ email: 'y@example.com' })).json()).toEqual({ ok: true })
    expect(m.generate).not.toHaveBeenCalled()
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('rejects bad input and rate-limited requests', async () => {
    expect((await post({ email: 'nope' })).status).toBe(400)
    m.limit.mockResolvedValue({ isLimited: true })
    expect((await post({ email: 'dana@example.com' })).status).toBe(429)
    expect(m.mail).not.toHaveBeenCalled()
  })
})

describe('login link helpers', () => {
  it('keeps redirects inside the app', () => {
    expect(safeNextPath('/tickets?x=1')).toBe('/tickets?x=1')
    expect(safeNextPath('/\\evil.com')).toBe('/dashboard')
    expect(safeNextPath('https://evil.com')).toBe('/dashboard')
    expect(buildLoginLink('https://bino.casa/', 'h', '/setup')).toBe(
      'https://bino.casa/auth/magic?next=%2Fsetup#token_hash=h'
    )
  })
  it('validates new passwords', () => {
    expect(validateNewPassword('short', 'short')).toBeTruthy()
    expect(validateNewPassword('longenough', 'different1')).toBeTruthy()
    expect(validateNewPassword('longenough', 'longenough')).toBeNull()
  })
})

describe('password prompt', () => {
  it('targets only self-serve users without a password', () => {
    expect(needsPasswordPrompt({ signup_flow: 'self_serve' })).toBe(true)
    expect(needsPasswordPrompt({ signup_flow: 'self_serve', password_set: true })).toBe(false)
    expect(needsPasswordPrompt({})).toBe(false)
    expect(needsPasswordPrompt(undefined)).toBe(false)
  })
})
