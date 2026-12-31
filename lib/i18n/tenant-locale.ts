export type TenantCountry = 'IL' | 'US'
export type TenantCurrency = 'ILS' | 'USD'

export type TenantLocaleConfig = {
  country: TenantCountry
  currency: TenantCurrency
  timezone: string
}

export const DEFAULT_TENANT_LOCALE: TenantLocaleConfig = {
  country: 'IL',
  currency: 'ILS',
  timezone: 'Asia/Jerusalem',
}

export function normalizeTenantLocale(row?: {
  country?: string | null
  currency?: string | null
  timezone?: string | null
} | null): TenantLocaleConfig {
  const country: TenantCountry = row?.country === 'US' ? 'US' : 'IL'
  const currency: TenantCurrency =
    row?.currency === 'USD' || country === 'US' ? (row?.currency === 'ILS' ? 'ILS' : 'USD') : 'ILS'
  let timezone = row?.timezone?.trim() || (country === 'US' ? 'America/New_York' : 'Asia/Jerusalem')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  } catch {
    timezone = country === 'US' ? 'America/New_York' : 'Asia/Jerusalem'
  }
  return {
    country,
    currency: country === 'IL' && row?.currency !== 'USD' ? 'ILS' : currency,
    timezone,
  }
}

export const SMS_REGION_UNAVAILABLE = 'ערוץ ה־SMS עדיין לא הוגדר לאזור שלכם. אפשר להשתמש ב־WhatsApp או במייל.'

export function tenantUsesIsraeliSms(country: TenantCountry): boolean {
  return country === 'IL'
}

/** Mirrors the resolved tenant config so early server renders agree with the layout. */
export const TENANT_COOKIE = 'BINO_TENANT'

export function encodeTenantCookie(c: TenantLocaleConfig): string {
  return [c.country, c.currency, c.timezone].join('|')
}

export function decodeTenantCookie(raw: string | undefined): TenantLocaleConfig | null {
  if (!raw) return null
  try {
    const [country, currency, timezone] = decodeURIComponent(raw).split('|')
    return normalizeTenantLocale({ country, currency, timezone })
  } catch {
    return null
  }
}

export const US_TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu']
