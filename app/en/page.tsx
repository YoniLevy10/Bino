import { MarketingLocalePage, marketingLocaleMetadata } from '@/app/components/marketing/MarketingLocalePage'

export const metadata = marketingLocaleMetadata('en')

export default function EnglishMarketingPage() {
  return <MarketingLocalePage locale="en" />
}
