import type { Metadata } from 'next'
import { MarketingLanding } from '@/app/components/marketing/MarketingLanding'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { buildMarketingJsonLd } from '@/lib/marketing/marketing-jsonld'
import { MARKETING_COPY, waDemoUrl, type MarketingLocale } from '@/lib/marketing/marketing-copy'
import { marketingAlternates, marketingHome } from '@/lib/marketing/marketing-routes'
import { BINO_OG_SIZE, getMarketingOgImageUrl, getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'
import type { MarketingPagePath } from '@/lib/marketing/marketing-analytics'
import { redirectIosAppAwayFromMarketing } from '@/lib/ios-app-marketing-gate'
import { MarketingLocaleCookie } from '@/app/components/marketing/MarketingLocaleCookie'

const origin = getMarketingSiteOrigin()

export function marketingLocaleMetadata(locale: MarketingLocale): Metadata {
  const copy = MARKETING_COPY[locale]
  const url = `${origin}${marketingHome(locale)}`
  const title = `${copy.headline} | BINO`
  return {
    title: copy.headline,
    description: copy.support,
    alternates: { canonical: url, languages: marketingAlternates(origin) },
    openGraph: {
      title,
      description: copy.support,
      locale: locale === 'en' ? 'en_US' : locale,
      url,
      type: 'website',
      siteName: 'BINO',
      images: [{ url: getMarketingOgImageUrl(), width: BINO_OG_SIZE.width, height: BINO_OG_SIZE.height, alt: 'BINO', type: 'image/png' }],
    },
    twitter: { card: 'summary_large_image', title, description: copy.support, images: [getMarketingOgImageUrl()] },
    robots: { index: true, follow: true },
  }
}

export async function MarketingLocalePage({ locale }: { locale: MarketingLocale }) {
  await redirectIosAppAwayFromMarketing()
  const jsonLd = buildMarketingJsonLd(locale)
  return (
    <>
      <MarketingLocaleCookie locale={locale} />
      <MarketingAnalytics pagePath={marketingHome(locale) as MarketingPagePath} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <MarketingLanding whatsappHref={waDemoUrl(locale)} locale={locale} />
    </>
  )
}
