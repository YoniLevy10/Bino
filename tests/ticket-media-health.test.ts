import { describe, expect, it, vi } from 'vitest'
import {
  STUCK_WHATSAPP_MEDIA_MS,
  clearStuckWhatsAppMediaSessions,
} from '@/lib/tickets/ticket-media-health'

type Check = { id: string; ok: boolean }

function deriveStatus(checks: Check[], issues: string[]): 'ok' | 'degraded' | 'error' {
  const critical = ['db_tickets', 'db_attachments', 'storage_bucket']
  if (critical.some((id) => checks.find((c) => c.id === id && !c.ok))) return 'error'
  if (issues.length > 0) return 'degraded'
  return 'ok'
}

describe('ticket media health status', () => {
  it('returns error when critical DB check fails', () => {
    expect(
      deriveStatus(
        [
          { id: 'db_tickets', ok: false },
          { id: 'db_attachments', ok: true },
          { id: 'storage_bucket', ok: true },
        ],
        []
      )
    ).toBe('error')
  })

  it('returns degraded when non-critical issues exist', () => {
    expect(
      deriveStatus(
        [
          { id: 'db_tickets', ok: true },
          { id: 'db_attachments', ok: true },
          { id: 'storage_bucket', ok: true },
        ],
        ['טוקן פג תוקף']
      )
    ).toBe('degraded')
  })

  it('returns ok when all clear', () => {
    expect(deriveStatus([], [])).toBe('ok')
  })

  it('uses a 2h stuck-media threshold', () => {
    expect(STUCK_WHATSAPP_MEDIA_MS).toBe(2 * 3_600_000)
  })
})

describe('clearStuckWhatsAppMediaSessions', () => {
  it('clears pending media on stuck sessions and returns count', async () => {
    const limit = vi.fn().mockResolvedValue({
      data: [{ id: 's1' }, { id: 's2' }],
      error: null,
    })
    const select = vi.fn().mockReturnValue({ limit })
    const lt = vi.fn().mockReturnValue({ select })
    const not = vi.fn().mockReturnValue({ lt })
    const update = vi.fn().mockReturnValue({ not })
    const from = vi.fn().mockReturnValue({ update })
    const admin = { from } as unknown as Parameters<typeof clearStuckWhatsAppMediaSessions>[0]

    const cleared = await clearStuckWhatsAppMediaSessions(admin)
    expect(cleared).toBe(2)
    expect(from).toHaveBeenCalledWith('sessions')
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        is_active: false,
        pending_whatsapp_media_id: null,
        pending_whatsapp_media_type: null,
      })
    )
  })

  it('throws when supabase update fails', async () => {
    const limit = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'permission denied' },
    })
    const select = vi.fn().mockReturnValue({ limit })
    const lt = vi.fn().mockReturnValue({ select })
    const not = vi.fn().mockReturnValue({ lt })
    const update = vi.fn().mockReturnValue({ not })
    const from = vi.fn().mockReturnValue({ update })
    const admin = { from } as unknown as Parameters<typeof clearStuckWhatsAppMediaSessions>[0]

    await expect(clearStuckWhatsAppMediaSessions(admin)).rejects.toThrow(/permission denied/)
  })
})
