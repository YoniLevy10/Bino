'use client'

import { useEffect } from 'react'
import { writeLocaleCookie } from '@/lib/i18n/client-locale'
import type { MarketingLocale } from '@/lib/marketing/marketing-copy'

/** Carry the marketing language into signup, login and the legal pages. */
export function MarketingLocaleCookie({ locale }: { locale: MarketingLocale }) {
  useEffect(() => {
    writeLocaleCookie(locale, true)
  }, [locale])
  return null
}
