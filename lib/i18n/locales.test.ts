import { describe, expect, it } from 'vitest'
import {
  dirForLocale,
  localeFromAcceptLanguage,
  normalizeAppLocale,
  resolveAppLocale,
} from '@/lib/i18n/locales'
import { flattenKeys, getCatalog, translate } from '@/lib/i18n/messages'
import { APP_LOCALES } from '@/lib/i18n/locales'

describe('locale helpers', () => {
  it('normalizes regional tags onto app locales', () => {
    expect(normalizeAppLocale('en-US')).toBe('en')
    expect(normalizeAppLocale('fr-CA')).toBe('fr')
    expect(normalizeAppLocale('es-MX')).toBe('es')
    expect(normalizeAppLocale('ru-RU')).toBe('ru')
    expect(normalizeAppLocale('he-IL')).toBe('he')
    expect(normalizeAppLocale('de')).toBe('he')
  })

  it('uses rtl only for Hebrew', () => {
    expect(dirForLocale('he')).toBe('rtl')
    expect(dirForLocale('en')).toBe('ltr')
    expect(dirForLocale('fr')).toBe('ltr')
    expect(dirForLocale('es')).toBe('ltr')
    expect(dirForLocale('ru')).toBe('ltr')
  })

  it('resolves locale in plan order', () => {
    expect(resolveAppLocale({ explicit: 'ru', cookie: 'en' })).toBe('ru')
    expect(resolveAppLocale({ cookie: 'fr', tenant: 'es' })).toBe('fr')
    expect(resolveAppLocale({ tenant: 'es', acceptLanguage: 'en' })).toBe('es')
    expect(resolveAppLocale({ acceptLanguage: 'ru-RU,ru;q=0.9,en;q=0.8' })).toBe('ru')
    expect(resolveAppLocale({})).toBe('he')
  })

  it('reads the first supported Accept-Language tag', () => {
    expect(localeFromAcceptLanguage('de-DE,es;q=0.8,en;q=0.7')).toBe('es')
    expect(localeFromAcceptLanguage('zh-CN')).toBeNull()
  })
})

describe('catalogs', () => {
  it('keeps identical keys across all five locales', () => {
    const baseline = flattenKeys(getCatalog('he'))
    expect(baseline.length).toBeGreaterThan(20)
    for (const locale of APP_LOCALES) {
      expect(flattenKeys(getCatalog(locale))).toEqual(baseline)
    }
  })

  it('does not fall back to another language when a key exists', () => {
    expect(translate('en', 'nav.dashboard')).toBe('Dashboard')
    expect(translate('he', 'nav.dashboard')).toBe('לוח בקרה')
    expect(translate('ru', 'status.NEW')).toBe('Новая')
  })
})
