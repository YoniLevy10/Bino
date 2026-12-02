import { describe, expect, it } from 'vitest'
import { publicStatsForApi, type MarketingPublicStatsPayload } from '@/lib/marketing/public-stats'

describe('publicStatsForApi', () => {
  it('hides null and zero metrics', () => {
    const stats: MarketingPublicStatsPayload = {
      computed_at: '2026-12-02T00:00:00.000Z',
      tickets_closed: 179,
      projects_active: 0,
      whatsapp_messages_12m: null,
      residents_connected: 868,
    }
    const body = publicStatsForApi(stats)
    expect(body.metrics.map((m) => m.label)).toEqual(['תקלות שטופלו', 'דיירים מחוברים'])
    expect(body.metrics[0]?.value).toContain('179')
  })

  it('returns empty for null snapshot', () => {
    expect(publicStatsForApi(null)).toEqual({ computed_at: null, metrics: [] })
  })
})
