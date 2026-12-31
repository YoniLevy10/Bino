/** Shared client/server validation for the reporter's contact details on /report. */

export const REPORTER_NAME_MAX = 80
export const REPORTER_NAME_ERROR = 'נא למלא שם מלא'
export const REPORTER_PHONE_ERROR = 'נא למלא מספר טלפון תקין, למשל 050-1234567'

export function cleanReporterName(raw: string | null | undefined): string | null {
  const name = (raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (name.length < 2 || name.length > REPORTER_NAME_MAX) return null
  if (name === 'דייר WhatsApp') return null
  if (!/\p{L}/u.test(name)) return null
  return name
}

/** Returns digits in international form without "+" (e.g. 972501234567), or null. */
export function normalizeReporterPhone(raw: string | null | undefined): string | null {
  const value = (raw || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  if (!value || value.length > 40) return null
  if (!/^\+?[\d\s\-().]+$/.test(value)) return null

  let digits = value.replace(/\D/g, '')
  let international = value.startsWith('+')
  if (!international && digits.startsWith('00')) {
    digits = digits.slice(2)
    international = true
  }

  if (digits.startsWith('972') || (!international && digits.startsWith('0'))) {
    const local = digits.startsWith('972') ? digits.slice(3).replace(/^0/, '') : digits.slice(1)
    const valid = /^[57]\d{8}$/.test(local) || /^[2-489]\d{7}$/.test(local)
    return valid ? `972${local}` : null
  }

  if (digits.length === 10 && /^[2-9]\d{9}$/.test(digits)) return `1${digits}`
  if (digits.length === 11 && digits.startsWith('1') && /^1[2-9]\d{9}$/.test(digits)) return digits

  if (international && /^[1-9]\d{9,14}$/.test(digits)) return digits
  return null
}
