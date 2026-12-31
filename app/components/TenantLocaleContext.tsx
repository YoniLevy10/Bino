'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { formatMoney } from '@/lib/i18n/format'
import { readClientLocale } from '@/lib/i18n/client-locale'
import { getRuntimeTenant } from '@/lib/i18n/runtime'
import type { TenantLocaleConfig } from '@/lib/i18n/tenant-locale'

const TenantLocaleContext = createContext<TenantLocaleConfig | null>(null)

/** Tenant country/currency/timezone, resolved on the server with the request locale. */
export function TenantLocaleProvider({ children, value }: { children: ReactNode; value?: TenantLocaleConfig }) {
  return <TenantLocaleContext.Provider value={value ?? null}>{children}</TenantLocaleContext.Provider>
}

export function useTenantLocale(): TenantLocaleConfig {
  return useContext(TenantLocaleContext) ?? getRuntimeTenant()
}

export function useFormatMoney() {
  const locale = readClientLocale()
  const { currency } = useTenantLocale()
  return (amount: number) => formatMoney(amount, locale, currency)
}
