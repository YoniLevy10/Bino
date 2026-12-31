import { formatMoney } from './format'
import { getRuntimeLocale, getRuntimeTenant } from './runtime'

/** Format an amount using the active UI locale and tenant currency. */
export function formatTenantMoney(amount: number): string {
  return formatMoney(amount, getRuntimeLocale(), getRuntimeTenant().currency)
}
