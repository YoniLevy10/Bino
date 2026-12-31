import { MarketingLocalePage, marketingLocaleMetadata } from '@/app/components/marketing/MarketingLocalePage'

export const metadata = marketingLocaleMetadata('es')

export default function SpanishMarketingPage() {
  return <MarketingLocalePage locale="es" />
}
