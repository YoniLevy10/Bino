import { MarketingLocalePage, marketingLocaleMetadata } from '@/app/components/marketing/MarketingLocalePage'

export const metadata = marketingLocaleMetadata('ru')

export default function RussianMarketingPage() {
  return <MarketingLocalePage locale="ru" />
}
