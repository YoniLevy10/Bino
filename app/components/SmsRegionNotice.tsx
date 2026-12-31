'use client'

import { useTenantLocale } from '@/app/components/TenantLocaleContext'
import { SMS_REGION_UNAVAILABLE, tenantUsesIsraeliSms } from '@/lib/i18n/tenant-locale'

/** Shown where SMS is offered but no provider exists for the tenant's region. */
export function SmsRegionNotice({ show }: { show?: boolean }) {
  const { country } = useTenantLocale()
  if (!(show ?? !tenantUsesIsraeliSms(country))) return null
  return (
    <p
      role="status"
      data-testid="sms-region-notice"
      style={{ margin: '8px 0 12px', padding: '10px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', fontSize: 13, lineHeight: 1.5 }}
    >
      {SMS_REGION_UNAVAILABLE}
    </p>
  )
}
