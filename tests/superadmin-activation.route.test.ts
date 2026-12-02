import { beforeEach, describe, expect, it, vi } from 'vitest'

const requireSuperAdmin = vi.fn()
const updateChain = vi.fn()

vi.mock('@/lib/superadmin/superadmin-auth', () => ({
  requireSuperAdmin: (...args: unknown[]) => requireSuperAdmin(...args),
}))

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'c1', activation_status: 'pending', enabled_nav_features: null },
            error: null,
          }),
        }),
      }),
      update: (...args: unknown[]) => updateChain(...args),
    }),
  }),
}))

import { PATCH } from '@/app/api/superadmin/client/[id]/activation/route'

describe('PATCH superadmin client activation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireSuperAdmin.mockResolvedValue({ ok: true })
    updateChain.mockReturnValue({
      eq: () => ({
        select: () => ({
          single: async () => ({
            data: { id: 'c1', activation_status: 'active' },
            error: null,
          }),
        }),
      }),
    })
  })

  it('requires superadmin', async () => {
    requireSuperAdmin.mockResolvedValueOnce({
      ok: false,
      response: new Response(JSON.stringify({ error: 'nope' }), { status: 403 }),
    })
    const res = await PATCH(
      new Request('http://test', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'active' }),
      }),
      { params: Promise.resolve({ id: 'c1' }) }
    )
    expect(res.status).toBe(403)
  })

  it('activates client with notes', async () => {
    const res = await PATCH(
      new Request('http://test', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'active', notes: 'OK', seedTicketsHubNav: true }),
      }),
      { params: Promise.resolve({ id: 'c1' }) }
    )
    expect(res.status).toBe(200)
    expect(updateChain).toHaveBeenCalled()
    const json = (await res.json()) as { client?: { activation_status?: string } }
    expect(json.client?.activation_status).toBe('active')
  })
})