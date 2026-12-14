/**
 * Resident portal feature flags.
 * Payments stay off until Grow collections are wired for residents in-product.
 * Flip with NEXT_PUBLIC_RESIDENT_PAYMENTS_ENABLED=true (client + server) when ready.
 */
export function isResidentPaymentsEnabled(): boolean {
  return (
    process.env.NEXT_PUBLIC_RESIDENT_PAYMENTS_ENABLED === 'true' ||
    process.env.RESIDENT_PAYMENTS_ENABLED === 'true'
  )
}
