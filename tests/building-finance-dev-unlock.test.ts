import { afterEach, describe, expect, it, vi } from 'vitest'
import { isBuildingFinanceDevUnlocked } from '@/lib/building-finance/dev-unlock'
import { isNavFeatureEnabled } from '@/lib/client/client-nav-features'

describe('isBuildingFinanceDevUnlocked (retired no-op)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('is always false even when BUILDING_FINANCE_DEV_UNLOCK=true', () => {
    vi.stubEnv('BUILDING_FINANCE_DEV_UNLOCK', 'true')
    expect(isBuildingFinanceDevUnlocked()).toBe(false)
  })

  it('finance/reports follow exact allowlist (not forced on)', () => {
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'finance')).toBe(false)
    expect(isNavFeatureEnabled(['dashboard', 'tickets', 'finance', 'reports'], 'finance')).toBe(true)
    expect(isNavFeatureEnabled(['dashboard', 'tickets', 'finance', 'reports'], 'reports')).toBe(true)
    expect(isNavFeatureEnabled(null, 'finance')).toBe(true)
  })
})
