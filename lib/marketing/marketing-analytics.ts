import { isBinoIosShell } from '@/lib/native-shell'

/** Public marketing paths allowed to load GA4 (not private/app routes). */
export type MarketingPagePath =
  | '/'
  | '/landing'
  | '/en'
  | '/fr'
  | '/es'
  | '/ru'
  | `/${'en' | 'fr' | 'es' | 'ru'}/${string}`
  | '/signup'
  | '/contact'
  | '/savings-report'
  | '/developers'
  | '/guides'
  | `/guides/${string}`

/**
 * Paths where tenant branding must NOT overwrite `document.title`
 * (marketing SEO / brand tab titles stay BINO).
 */
export function isMarketingDocumentTitlePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  if (
    pathname === '/' ||
    pathname === '/landing' ||
    pathname === '/en' ||
    pathname === '/fr' ||
    pathname === '/es' ||
    pathname === '/ru' ||
    pathname === '/signup' ||
    pathname === '/contact' ||
    pathname === '/savings-report' ||
    pathname === '/developers' ||
    pathname === '/guides' ||
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/vaad-pay'
  ) {
    return true
  }
  return (
    /^\/(en|fr|es|ru)\//.test(pathname) ||
    pathname.startsWith('/landing/') ||
    pathname.startsWith('/signup/') ||
    pathname.startsWith('/guides/') ||
    pathname.startsWith('/developers/') ||
    pathname.startsWith('/savings-report/') ||
    pathname.startsWith('/vaad-pay/')
  )
}

declare global {
  interface Window {
    dataLayer: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

export function getMarketingGaMeasurementId(): string | undefined {
  return process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID
}

export function isValidGaMeasurementId(id: string | undefined | null): id is string {
  return typeof id === 'string' && /^G-[A-Z0-9]+$/.test(id)
}

/**
 * GA4 / gtag only on public marketing pages in browser/PWA.
 * Never inside the iOS App Store WKWebView shell (no ATT / no tracking).
 */
export function shouldLoadMarketingGa(): boolean {
  if (!isValidGaMeasurementId(getMarketingGaMeasurementId())) return false
  if (typeof window !== 'undefined' && isBinoIosShell()) return false
  return true
}

export type MarketingLeadMethod =
  | 'whatsapp_demo'
  | 'whatsapp_savings'
  | 'contact_phone'
  | 'contact_email'
  | 'contact_nav'

/**
 * Fire a GA4 event on public marketing pages only.
 * No-ops when Measurement ID is missing, gtag is not ready, or inside the iOS shell.
 */
export function trackMarketingEvent(
  eventName: string,
  params?: Record<string, string | number | boolean | undefined>
): void {
  if (typeof window === 'undefined') return
  if (!shouldLoadMarketingGa()) return
  const measurementId = getMarketingGaMeasurementId()
  if (!isValidGaMeasurementId(measurementId)) return
  if (typeof window.gtag !== 'function') return

  window.gtag('event', eventName, {
    send_to: measurementId,
    ...params,
  })
}

/** Primary conversion: demo / contact intent from the public site. */
export function trackMarketingLead(
  method: MarketingLeadMethod,
  extras?: Record<string, string | number | boolean | undefined>
): void {
  trackMarketingEvent('generate_lead', {
    method,
    currency: 'ILS',
    value: 1,
    ...extras,
  })
}
