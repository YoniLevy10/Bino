import { describe, expect, it, vi } from 'vitest'
import {
  WhatsAppInboundLockError,
  withWhatsAppInboundPhoneLock,
} from '@/lib/whatsapp-webhook/inbound-phone-lock'

function lockClient(opts: {
  readError?: string
  busyUntil?: string
  claimError?: string
  insertError?: string
  insertDuplicate?: boolean
  claimed?: boolean
  released?: string[]
}) {
  const busyUntil = opts.busyUntil
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () =>
              opts.readError
                ? { data: null, error: { message: opts.readError } }
                : {
                    data: busyUntil ? { locked_until: busyUntil } : null,
                    error: null,
                  },
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            eq: async (_col: string, lease: string) => {
              opts.released?.push(lease)
              return { error: null }
            },
            lt: () => ({
              select: () => ({
                maybeSingle: async () =>
                  opts.claimError
                    ? { data: null, error: { message: opts.claimError } }
                    : {
                        data: opts.claimed ? { phone: '972501111111' } : null,
                        error: null,
                      },
              }),
            }),
          }),
        }),
      }),
      insert: async () => {
        if (opts.insertError) return { error: { message: opts.insertError } }
        if (opts.insertDuplicate || busyUntil) {
          return { error: { message: 'duplicate key', code: '23505' } }
        }
        return { error: null }
      },
    }),
  }
}

describe('withWhatsAppInboundPhoneLock', () => {
  it('serializes work so manager takeover and inbound handling stay inside the lock', async () => {
    const order: string[] = []
    await withWhatsAppInboundPhoneLock(lockClient({}) as never, 'c1', '972501111111', async () => {
      order.push('takeover-check')
      order.push('handle')
      return 'ok'
    })
    expect(order).toEqual(['takeover-check', 'handle'])
  })

  it('releases only the lease it acquired', async () => {
    const released: string[] = []
    await withWhatsAppInboundPhoneLock(lockClient({ released }) as never, 'c1', '972501111111', async () => 'ok')
    expect(released).toHaveLength(1)
    expect(Date.parse(released[0])).toBeGreaterThan(Date.now())
  })

  it('runs the handler when the lock is acquired', async () => {
    const fn = vi.fn(async () => 'ok')
    const result = await withWhatsAppInboundPhoneLock(
      lockClient({}) as never,
      'c1',
      '972501111111',
      fn
    )
    expect(result).toBe('ok')
    expect(fn).toHaveBeenCalledOnce()
  })

  it('runs the handler when an expired lock row is claimed', async () => {
    const fn = vi.fn(async () => 'ok')
    const result = await withWhatsAppInboundPhoneLock(
      lockClient({ claimed: true }) as never,
      'c1',
      '972501111111',
      fn
    )
    expect(result).toBe('ok')
    expect(fn).toHaveBeenCalledOnce()
  })

  it('fails closed on repeated lock claim errors and does not run the handler', async () => {
    const fn = vi.fn(async () => 'ok')
    await expect(
      withWhatsAppInboundPhoneLock(
        lockClient({ claimError: 'db down' }) as never,
        'c1',
        '972501111111',
        fn
      )
    ).rejects.toBeInstanceOf(WhatsAppInboundLockError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('fails closed when another turn holds the lock past the wait window', async () => {
    const fn = vi.fn(async () => 'ok')
    const busyUntil = new Date(Date.now() + 60_000).toISOString()
    await expect(
      withWhatsAppInboundPhoneLock(
        lockClient({ busyUntil }) as never,
        'c1',
        '972501111111',
        fn,
        { waitMaxMs: 40, waitStepMs: 10 }
      )
    ).rejects.toMatchObject({ code: 'lock_busy' })
    expect(fn).not.toHaveBeenCalled()
  })
})
