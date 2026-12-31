import type { SupabaseClient } from '@supabase/supabase-js'
import { translateHtmlSource, translateSource } from '@/lib/i18n/gettext'
import { intlLocale, normalizeAppLocale, type AppLocale } from '@/lib/i18n/locales'
import { loadTenantLocale, recipientLocaleByEmail, recipientLocaleByPhone } from '@/lib/i18n/recipient-locale'
import { applyCurrency } from '@/lib/i18n/runtime'

export type Audience = 'worker' | 'resident' | 'manager'

/** Translate a Hebrew system string into the recipient locale. */
export function outboundCopy(locale: string | null | undefined, hebrewSource: string): string {
  return translateWithSlots(normalizeAppLocale(locale), hebrewSource)
}

const HE_DAYS = 'אבגדהוש'
const SLOT = /(?:יום )?([אבגדהוש])[׳'],? (\d{1,2})\.(\d{1,2}),? (\d{1,2}:\d{2})/g

/** Re-render canonical Hebrew visit slots ("יום ד׳, 30.12, 12:20") for the recipient. */
export function localizeSlots(locale: AppLocale, text: string): string {
  if (locale === 'he' || !text) return text
  return text.replace(SLOT, (_, d: string, day: string, month: string, time: string) => {
    const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + HE_DAYS.indexOf(d)))
    const date = locale === 'en' ? `${month}/${day}` : locale === 'ru' ? `${day}.${month}` : `${day}/${month}`
    return `${weekday} ${date} ${time}`
  })
}

function translateWithSlots(locale: AppLocale, text: string): string {
  return locale === 'he' || !text ? text : translateSource(locale, localizeSlots(locale, text))
}

export type OutboundLocale = {
  locale: AppLocale
  t: (text: string) => string
  html: (html: string) => string
}

function build(locale: AppLocale, currency: string): OutboundLocale {
  const t = (text: string) => (text ? applyCurrency(translateWithSlots(locale, text), currency) : text)
  return {
    locale,
    t,
    html: (html) => {
      const out = translateHtmlSource(locale, html)
      return currency === 'USD' ? out.replace(/₪/g, '$') : out
    },
  }
}

export const HEBREW_OUTBOUND: OutboundLocale = build('he', 'ILS')

/** Localizer for one recipient of a tenant message. Never throws. */
export async function outboundFor(
  admin: SupabaseClient,
  clientId: string | null | undefined,
  to: { phone?: string | null; email?: string | null; audience?: Audience; locale?: AppLocale | null }
): Promise<OutboundLocale> {
  if (!clientId) return to.locale ? build(to.locale, 'ILS') : HEBREW_OUTBOUND
  try {
    const tenant = await loadTenantLocale(admin, clientId)
    const locale =
      to.locale ??
      (to.email
        ? await recipientLocaleByEmail(admin, clientId, to.email)
        : await recipientLocaleByPhone(admin, clientId, to.phone ?? '', to.audience))
    return build(locale, tenant.config.currency)
  } catch {
    return HEBREW_OUTBOUND
  }
}

/**
 * Meta templates exist in Hebrew only until localized ones are approved.
 * WHATSAPP_META_APPROVED_LANGS="en,fr" unlocks `<template>_<lang>` variants.
 */
export function metaTemplateForLocale(templateName: string, locale: AppLocale): { name: string; language: string } | null {
  if (locale === 'he') return { name: templateName, language: 'he' }
  const approved = (process.env.WHATSAPP_META_APPROVED_LANGS ?? '').split(',').map((s) => s.trim())
  return approved.includes(locale) ? { name: `${templateName}_${locale}`, language: locale } : null
}

/** Localizer for a known locale and currency. */
export function outboundIn(locale: AppLocale, currency = 'ILS'): OutboundLocale {
  return build(locale, currency)
}

/** Localizer for a resident recipient identified by record. */
export async function outboundForResident(
  admin: SupabaseClient,
  clientId: string | null | undefined,
  residentId: string | null | undefined,
  phone?: string | null
): Promise<OutboundLocale> {
  if (!clientId) return HEBREW_OUTBOUND
  const { residentLocaleById } = await import('@/lib/i18n/recipient-locale')
  try {
    const tenant = await loadTenantLocale(admin, clientId)
    const locale = residentId ? await residentLocaleById(admin, clientId, residentId, phone) : (tenant.language ?? 'he')
    return build(locale, tenant.config.currency)
  } catch {
    return HEBREW_OUTBOUND
  }
}
