import { marketingAlternates } from '@/lib/marketing/marketing-routes'
import type { Metadata } from 'next'
import { MarketingLanding } from './components/marketing/MarketingLanding'
import { MarketingAnalytics } from './components/marketing/MarketingAnalytics'
import { buildMarketingJsonLd } from '@/lib/marketing/marketing-jsonld'
import { waDemoUrl } from '@/lib/marketing/marketing-copy'
import {
  BINO_MARKETING_DESCRIPTION,
  BINO_MARKETING_OG_DESCRIPTION,
  BINO_MARKETING_TITLE,
  BINO_OG_ALT,
  BINO_OG_SIZE,
  getMarketingOgImageUrl,
  getMarketingSiteOrigin,
} from '@/lib/marketing/marketing-site'
import { redirectIosAppAwayFromMarketing } from '@/lib/ios-app-marketing-gate'

const origin = getMarketingSiteOrigin()

export const metadata: Metadata = {
  title: BINO_MARKETING_TITLE,
  description: BINO_MARKETING_DESCRIPTION,
  keywords: [
    'BINO',
    'מערכת ניהול בניינים',
    'חברת ניהול בניינים',
    'ניהול אחזקה',
    'דיווח תקלות וואטסאפ',
    'ניהול פניות דיירים',
    'מערכת קריאות שירות',
    'תוכנה לחברת ניהול',
    'ניהול עובדי שטח',
    'תחזוקת בניינים',
  ],
  alternates: { canonical: `${origin}/`, languages: marketingAlternates(origin) },
  openGraph: {
    title: BINO_MARKETING_TITLE,
    description: BINO_MARKETING_OG_DESCRIPTION,
    locale: 'he_IL',
    url: `${origin}/`,
    type: 'website',
    siteName: 'BINO',
    images: [
      {
        url: getMarketingOgImageUrl(),
        width: BINO_OG_SIZE.width,
        height: BINO_OG_SIZE.height,
        alt: BINO_OG_ALT,
        type: 'image/png',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: BINO_MARKETING_TITLE,
    description: BINO_MARKETING_OG_DESCRIPTION,
    images: [getMarketingOgImageUrl()],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
}

export default async function MarketingHomePage() {
  await redirectIosAppAwayFromMarketing()
  const jsonLd = buildMarketingJsonLd()
  // Demo CTA uses sales WhatsApp — not LEGAL_PHONE (SMS sender / ops).
  const whatsappHref = waDemoUrl('he')

  return (
    <>
      <MarketingAnalytics pagePath="/" />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <MarketingLanding whatsappHref={whatsappHref} />
    </>
  )
}
