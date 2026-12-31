import { describe, expect, it } from 'vitest'
import { normalizePhoneForTenant, normalizePhoneUs } from '@/lib/phone/normalize-phone'
import { normalizeTenantLocale } from '@/lib/i18n/tenant-locale'

describe('US phone normalization', () => {
  it('accepts 10-digit and +1 numbers', () => {
    expect(normalizePhoneUs('(415) 555-2671')).toBe('14155552671')
    expect(normalizePhoneUs('+1 415 555 2671')).toBe('14155552671')
    expect(normalizePhoneUs('123')).toBe('')
  })

  it('keeps Israeli normalization for IL tenants', () => {
    expect(normalizePhoneForTenant('0501234567', 'IL')).toBe('972501234567')
    expect(normalizePhoneForTenant('4155552671', 'US')).toBe('14155552671')
  })
})

describe('tenant locale defaults', () => {
  it('keeps Israel defaults for existing tenants', () => {
    expect(normalizeTenantLocale(null)).toEqual({
      country: 'IL',
      currency: 'ILS',
      timezone: 'Asia/Jerusalem',
    })
  })

  it('defaults US tenants to USD and New York', () => {
    expect(normalizeTenantLocale({ country: 'US' })).toEqual({
      country: 'US',
      currency: 'USD',
      timezone: 'America/New_York',
    })
  })
})
