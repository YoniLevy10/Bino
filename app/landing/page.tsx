import type { Metadata } from 'next'
import { MarketingLanding } from '@/app/components/marketing/MarketingLanding'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { waDemoUrl } from '@/lib/marketing/marketing-copy'
import {
  BINO_MARKETING_DESCRIPTION,
  BINO_MARKETING_TITLE,
  getMarketingSiteOrigin,
} from '@/lib/marketing/marketing-site'
import { redirectIosAppAwayFromMarketing } from '@/lib/ios-app-marketing-gate'

const origin = getMarketingSiteOrigin()

/** Always-visible marketing home for logged-in previews (middleware skips / → dashboard). */
export const metadata: Metadata = {
  title: BINO_MARKETING_TITLE,
  description: BINO_MARKETING_DESCRIPTION,
  alternates: { canonical: `${origin}/` },
  robots: { index: false, follow: false },
}

export default async function MarketingLandingPreviewPage() {
  await redirectIosAppAwayFromMarketing()
  const whatsappHref = waDemoUrl('he')

  return (
    <>
      <MarketingAnalytics pagePath="/landing" />
      <MarketingLanding whatsappHref={whatsappHref} />
    </>
  )
}
