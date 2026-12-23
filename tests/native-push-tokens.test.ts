import { describe, expect, it, vi } from 'vitest'
import { upsertExclusiveNativePushToken } from '@/lib/push/native-push-tokens'

describe('upsertExclusiveNativePushToken', () => {
  it('rejects non-hex tokens', async () => {
    const admin = { from: vi.fn() }
    const result = await upsertExclusiveNativePushToken(admin as never, {
      clientId: 'c1',
      userId: 'u1',
      deviceToken: 'not-a-token',
    })
    expect(result).toEqual({ ok: false, error: 'device_token לא תקין' })
    expect(admin.from).not.toHaveBeenCalled()
  })

  it('upserts and revokes the same device token elsewhere', async () => {
    const token = 'ab'.repeat(32)
    const upsert = vi.fn(async () => ({ error: null }))
    const deleteIn = vi.fn(async () => ({ error: null }))
    const admin = {
      from: vi.fn((table: string) => {
        expect(table).toBe('native_push_tokens')
        return {
          upsert,
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: [
                { id: 'keep', user_id: 'u1', client_id: 'c1' },
                { id: 'drop', user_id: 'u2', client_id: 'c2' },
              ],
              error: null,
            })),
          })),
          delete: vi.fn(() => ({ in: deleteIn })),
        }
      }),
    }

    const result = await upsertExclusiveNativePushToken(admin as never, {
      clientId: 'c1',
      userId: 'u1',
      deviceToken: token,
      environment: 'sandbox',
    })

    expect(result).toEqual({ ok: true })
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'c1',
        user_id: 'u1',
        device_token: token,
        environment: 'sandbox',
      }),
      { onConflict: 'user_id,client_id,platform' }
    )
    expect(deleteIn).toHaveBeenCalledWith('id', ['drop'])
  })
})
