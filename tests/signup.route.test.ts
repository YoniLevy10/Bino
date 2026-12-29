import { beforeEach, describe, expect, it, vi } from 'vitest'

const checkIpPostRouteLimit = vi.fn()
const createSignupAuthUser = vi.fn()
const provisionPendingClient = vi.fn()
const notifyPlatformOps = vi.fn()
const fromMock = vi.fn()
const updateMock = vi.fn()

vi.mock('@/lib/shared/rate-limit', () => ({
  checkIpPostRouteLimit: (...args: unknown[]) => checkIpPostRouteLimit(...args),
}))

vi.mock('@/lib/signup/create-signup-auth-user', () => ({
  createSignupAuthUser: (...args: unknown[]) => createSignupAuthUser(...args),
}))

vi.mock('@/lib/signup/provision-pending-client', () => ({
  provisionPendingClient: (...args: unknown[]) => provisionPendingClient(...args),
}))

vi.mock('@/lib/ops/platform-ops-alert', () => ({
  notifyPlatformOps: (...args: unknown[]) => notifyPlatformOps(...args),
}))

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdmin: () => ({
    from: (...args: unknown[]) => fromMock(...args),
  }),
}))

import { POST } from '@/app/api/signup/route'

describe('POST /api/signup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    checkIpPostRouteLimit.mockResolvedValue({ isLimited: false })
    createSignupAuthUser.mockResolvedValue({ ok: true, userId: 'user-1' })
    provisionPendingClient.mockResolvedValue({ clientId: 'client-1', orgId: 'org-1' })
    updateMock.mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) })
    fromMock.mockReturnValue({ update: updateMock })
    notifyPlatformOps.mockResolvedValue(undefined)
  })

  it('rejects invalid body', async () => {
    const res = await POST(
      new Request('http://test/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName: 'x' }),
      })
    )
    expect(res.status).toBe(400)
  })

  it('returns ok for honeypot without provisioning', async () => {
    const res = await POST(
      new Request('http://test/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Acme',
          adminEmail: 'a@example.com',
          signupIntent: 'management_company',
          consent: true,
          companyUrl: 'http://spam.test',
        }),
      })
    )
    expect(res.status).toBe(200)
    expect(provisionPendingClient).not.toHaveBeenCalled()
  })

  it('provisions active client on valid submit', async () => {
    const res = await POST(
      new Request('http://test/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Acme ניהול',
          adminEmail: 'admin@example.com',
          signupIntent: 'building_vaad',
          consent: true,
          companyUrl: '',
        }),
      })
    )
    expect(res.status).toBe(200)
    expect(createSignupAuthUser).toHaveBeenCalled()
    expect(provisionPendingClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: 'user-1', signupIntent: 'building_vaad' })
    )
    const json = (await res.json()) as { ok?: boolean; clientId?: string }
    expect(json.ok).toBe(true)
    expect(json.clientId).toBe('client-1')
    await vi.waitFor(() => {
      expect(notifyPlatformOps).toHaveBeenCalled()
    })
    expect(notifyPlatformOps).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        clientName: 'Acme ניהול',
        details: expect.objectContaining({
          reason: 'new_self_serve_signup',
          adminEmail: 'admin@example.com',
        }),
      })
    )
  })

  it('succeeds when ops alert fails', async () => {
    notifyPlatformOps.mockRejectedValueOnce(new Error('resend down'))
    const res = await POST(
      new Request('http://test/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Acme',
          adminEmail: 'admin@example.com',
          signupIntent: 'management_company',
          consent: true,
          companyUrl: '',
        }),
      })
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as { ok?: boolean }
    expect(json.ok).toBe(true)
  })
})