import { intlLocale, type AppLocale } from '@/lib/i18n/locales'

export function formatDateTime(
  value: string | number | Date,
  locale: AppLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(intlLocale(locale), options)
}

export function formatDate(
  value: string | number | Date,
  locale: AppLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(intlLocale(locale), options)
}

export function formatTime(
  value: string | number | Date,
  locale: AppLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(intlLocale(locale), options)
}

export function formatNumber(value: number, locale: AppLocale, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(intlLocale(locale), options)
}

export function formatMoney(
  amount: number,
  locale: AppLocale,
  currency: string = 'ILS'
): string {
  try {
    return new Intl.NumberFormat(intlLocale(locale), {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${formatNumber(amount, locale)} ${currency}`
  }
}
