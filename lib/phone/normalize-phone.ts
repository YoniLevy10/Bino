import { normalizePhone019 } from '@/lib/sms/sms-019-core'
import type { TenantCountry } from '@/lib/i18n/tenant-locale'
import { uiCountry } from '@/lib/i18n/runtime'

/** US NANP → 1XXXXXXXXXX. Returns empty string when invalid. */
export function normalizePhoneUs(phoneNumber: string): string {
  if (!phoneNumber) return ''
  let n = phoneNumber.replace(/[\u200e\u200f\ufeff]/g, '').replace(/\D/g, '')
  if (n.length === 10) n = '1' + n
  return /^1[2-9]\d{2}[2-9]\d{6}$/.test(n) ? n : ''
}

export function normalizePhoneForTenant(phoneNumber: string, country: TenantCountry): string {
  if (country === 'US') return normalizePhoneUs(phoneNumber)
  return normalizePhone019(phoneNumber)
}

export function isValidTenantPhone(phoneNumber: string, country: TenantCountry): boolean {
  return Boolean(normalizePhoneForTenant(phoneNumber, country))
}

/** 14155552671 → (415) 555-2671. Null when the value is not a stored US number. */
export function formatPhoneUs(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/\D/g, '')
  return /^1[2-9]\d{9}$/.test(d) ? `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}` : null
}

/**
 * Resident-style digits for a tenant. US tenants get +1 on bare 10-digit numbers;
 * null means the number is invalid for that tenant.
 */
export function residentPhoneForTenant(raw: string, digits: string, country: TenantCountry = uiCountry()): string | null {
  if (country !== 'US' || !digits) return digits
  const us = normalizePhoneUs(raw)
  if (us) return us
  // Residents who keep a foreign WhatsApp number enter it with an explicit +.
  return raw.trim().startsWith('+') && !digits.startsWith('1') && /^[2-9]\d{9,14}$/.test(digits) ? digits : null
}

/** Prefix a bare US number when the active tenant is in the US. */
export function withTenantDialCode(digits: string, country: TenantCountry = uiCountry()): string {
  return country === 'US' && digits.length === 10 ? normalizePhoneUs(digits) || digits : digits
}
