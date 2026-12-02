import { describe, expect, it } from 'vitest'
import { MARKETING_COPY, waDemoUrl } from './marketing-copy'

describe('marketing-copy', () => {
  it('exposes Hebrew and English packs with matching structure', () => {
    expect(MARKETING_COPY.he.dir).toBe('rtl')
    expect(MARKETING_COPY.en.dir).toBe('ltr')
    expect(MARKETING_COPY.he.metrics).toHaveLength(MARKETING_COPY.en.metrics.length)
    expect(MARKETING_COPY.he.shots).toHaveLength(3)
    expect(MARKETING_COPY.en.shots).toHaveLength(3)
    expect(MARKETING_COPY.he.faq.length).toBe(MARKETING_COPY.en.faq.length)
    expect(MARKETING_COPY.he.faq.length).toBeGreaterThanOrEqual(3)
    expect(MARKETING_COPY.he.benefits).toHaveLength(5)
    expect(MARKETING_COPY.en.benefits).toHaveLength(5)
    expect(MARKETING_COPY.he.steps).toHaveLength(5)
    expect(MARKETING_COPY.en.steps).toHaveLength(5)
    expect(MARKETING_COPY.he.headline).toBe('יותר בניינים. פחות כאבי ראש.')
    expect(MARKETING_COPY.he.ctaSignup).toBeTruthy()
    expect(MARKETING_COPY.he.ctaSignupShort).toBeTruthy()
    expect(MARKETING_COPY.en.ctaSignupShort).toBeTruthy()
    expect(MARKETING_COPY.he.metrics.every((m) => m.value === '')).toBe(true)
    expect(MARKETING_COPY.he.metrics).toHaveLength(4)
    expect(MARKETING_COPY.he.ctaTrust.length).toBeGreaterThan(10)
    expect(MARKETING_COPY.en.ctaTrust.length).toBeGreaterThan(10)
    expect(MARKETING_COPY.he.faq.some((f) => f.a.includes('/signup'))).toBe(true)
  })

  it('builds WhatsApp demo links with locale-specific text', () => {
    const he = waDemoUrl('he')
    const en = waDemoUrl('en')
    expect(he).toContain('wa.me/972548174688')
    expect(en).toContain('wa.me/972548174688')
    expect(he).not.toBe(en)
    expect(decodeURIComponent(he)).toContain('BINO')
    expect(decodeURIComponent(en)).toContain('demo of BINO')
  })
})
