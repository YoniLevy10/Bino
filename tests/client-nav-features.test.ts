import { describe, expect, it } from 'vitest'
import {
  describeClientNavFeaturesMode,
  getSetupPackageNavFeatures,
  getTicketsHubNavFeatures,
  isLegacyUnlimitedNavFeatures,
  isNavFeatureEnabled,
  isSetupPackageNavFeatures,
  normalizeEnabledNavFeaturesPayload,
  PREMIUM_NAV_FEATURE_IDS,
  SETUP_PACKAGE_NAV_FEATURE_IDS,
} from '@/lib/client/client-nav-features'
import { DEFAULT_SIDEBAR_NAV_ORDER, resolveSidebarNavItems } from '@/lib/sidebar-nav'
import { paidAddonKeyForNavId } from '@/lib/addons/paid-addons'

describe('client nav features', () => {
  it('null enabled list allows all features (legacy / until first save)', () => {
    expect(isLegacyUnlimitedNavFeatures(null)).toBe(true)
    expect(isNavFeatureEnabled(null, 'calendar')).toBe(true)
    expect(describeClientNavFeaturesMode(null)).toBe('legacy_unlimited')
  })

  it('setup package constant still excludes premium (historical)', () => {
    expect(PREMIUM_NAV_FEATURE_IDS).toEqual([
      'attendance',
      'professionals',
      'pilot_sms',
      'project_documents',
      'whatsapp_inbox',
      'campaigns',
      'collections',
    ])
    for (const premium of PREMIUM_NAV_FEATURE_IDS) {
      expect(SETUP_PACKAGE_NAV_FEATURE_IDS).not.toContain(premium)
    }
    expect(isSetupPackageNavFeatures(getSetupPackageNavFeatures())).toBe(true)
    expect(describeClientNavFeaturesMode(getSetupPackageNavFeatures())).toBe('setup_package')
  })

  it('exact allowlist filters sidebar — no forced core tabs', () => {
    const items = resolveSidebarNavItems(null, ['dashboard', 'tickets', 'projects'])
    expect(items.map((i) => i.id)).toEqual(['dashboard', 'tickets', 'projects'])
  })

  it('respects allowlist for calendar/tasks/finance', () => {
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'calendar')).toBe(false)
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'tasks')).toBe(false)
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'finance')).toBe(false)
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'reports')).toBe(false)
    expect(isNavFeatureEnabled(['dashboard', 'tickets'], 'bank')).toBe(false)
  })

  it('normalize requires at least one tab and does not force required set', () => {
    expect(normalizeEnabledNavFeaturesPayload([])).toEqual({
      ok: false,
      error: 'נדרש לפחות לשונית אחת',
    })
    const ok = normalizeEnabledNavFeaturesPayload(['tickets'])
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.value).toEqual(['tickets'])
  })

  it('tickets hub draft helper is non-empty and excludes premium by default', () => {
    const hub = getTicketsHubNavFeatures()
    expect(hub).toContain('tickets')
    expect(hub).toContain('dashboard')
    for (const premium of PREMIUM_NAV_FEATURE_IDS) {
      expect(hub).not.toContain(premium)
    }
  })

  it('maps collections nav id to paid addon key', () => {
    expect(paidAddonKeyForNavId('collections')).toBe('collections')
    expect(paidAddonKeyForNavId('attendance')).toBe('worker_stamp')
    expect(paidAddonKeyForNavId('dashboard')).toBeNull()
  })

  it('setup package constant keeps free tools list stable', () => {
    expect(SETUP_PACKAGE_NAV_FEATURE_IDS).toEqual([
      'dashboard',
      'tasks',
      'calendar',
      'tickets',
      'projects',
      'residents',
      'workers',
      'site_tours',
      'summary',
      'finance',
      'bank',
      'qr',
      'whatsapp_templates',
      'pending_residents',
    ])
    expect(DEFAULT_SIDEBAR_NAV_ORDER).not.toContain('qr')
  })
})
