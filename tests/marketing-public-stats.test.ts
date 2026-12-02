import { describe, expect, it } from 'vitest'
import {
  PROD_CLIENT_FILTER,
  applyProdClientFilters,
  publicStatsForApi,
  type MarketingPublicStatsPayload,
} from '@/lib/marketing/public-stats'

describe('PROD_CLIENT_FILTER', () => {
  it('documents demo/test/trial exclusions alongside sandbox', () => {
    expect(PROD_CLIENT_FILTER).toContain("NOT ILIKE '%sandbox%'")
    expect(PROD_CLIENT_FILTER).toContain("NOT ILIKE '%demo%'")
    expect(PROD_CLIENT_FILTER).toContain("NOT ILIKE '%test%'")
    expect(PROD_CLIENT_FILTER).toContain("name <> 'ניסיון'")
  })
})

describe('applyProdClientFilters', () => {
  it('chains the expected PostgREST exclusion filters', () => {
    const calls: { method: string; args: unknown[] }[] = []
    const chain = {
      eq: (...args: unknown[]) => {
        calls.push({ method: 'eq', args })
        return chain
      },
      not: (...args: unknown[]) => {
        calls.push({ method: 'not', args })
        return chain
      },
      neq: (...args: unknown[]) => {
        calls.push({ method: 'neq', args })
        return chain
      },
    }
    applyProdClientFilters(chain as never)
    expect(calls).toEqual([
      { method: 'eq', args: ['is_active', true] },
      { method: 'not', args: ['name', 'ilike', '%sandbox%'] },
      { method: 'not', args: ['slug', 'like', 'bino-sandbox-%'] },
      { method: 'not', args: ['name', 'ilike', '%demo%'] },
      { method: 'not', args: ['name', 'ilike', '%test%'] },
      { method: 'neq', args: ['name', 'ניסיון'] },
    ])
  })
})

describe('publicStatsForApi', () => {
  it('hides null and zero metrics', () => {
    const stats: MarketingPublicStatsPayload = {
      computed_at: '2026-12-02T00:00:00.000Z',
      tickets_closed: 179,
      projects_active: 0,
      whatsapp_messages_12m: null,
      residents_connected: 780,
    }
    const body = publicStatsForApi(stats)
    expect(body.metrics.map((m) => m.label)).toEqual([
      'תקלות שטופלו בפלטפורמה',
      'דיירים רשומים במערכת',
    ])
    expect(body.metrics[0]?.value).toContain('179')
    expect(body.metrics[1]?.value).toContain('780')
  })

  it('uses research-aligned Hebrew labels and WA note', () => {
    const stats: MarketingPublicStatsPayload = {
      computed_at: '2026-12-02T00:00:00.000Z',
      tickets_closed: 10,
      projects_active: 34,
      whatsapp_messages_12m: 899,
      residents_connected: 10,
    }
    const body = publicStatsForApi(stats)
    const wa = body.metrics.find((m) => m.label.includes('וואטסאפ'))
    expect(wa?.label).toBe('הודעות וואטסאפ תפעוליות (12 חודשים)')
    expect(wa?.note).toMatch(/לא כל הודעה/)
  })

  it('returns empty for null snapshot', () => {
    expect(publicStatsForApi(null)).toEqual({ computed_at: null, metrics: [] })
  })
})