import { MarketingLocalePage, marketingLocaleMetadata } from '@/app/components/marketing/MarketingLocalePage'

export const metadata = marketingLocaleMetadata('fr')

export default function FrenchMarketingPage() {
  return <MarketingLocalePage locale="fr" />
}
