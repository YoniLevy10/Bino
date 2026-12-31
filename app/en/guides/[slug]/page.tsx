import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { MarketingLocaleCookie } from '@/app/components/marketing/MarketingLocaleCookie'
import { SeoGuideArticle } from '@/app/components/marketing/SeoGuideArticle'
import { buildSeoGuideJsonLd } from '@/lib/seo/seo-guide-jsonld'
import { SEO_GUIDES_EN } from '@/lib/seo/seo-guides-en'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'

type Props = { params: Promise<{ slug: string }> }
const find = (slug: string) => SEO_GUIDES_EN.find((g) => g.slug === slug)

export function generateStaticParams() {
  return SEO_GUIDES_EN.map(({ slug }) => ({ slug }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = find((await params).slug)
  if (!guide) return {}
  const url = `${getMarketingSiteOrigin()}/en/guides/${guide.slug}`
  return {
    title: guide.title,
    description: guide.description,
    keywords: [guide.primaryKeyword, ...guide.secondaryKeywords],
    alternates: { canonical: url },
    openGraph: { title: guide.title, description: guide.description, url, locale: 'en_US', type: 'article', siteName: 'BINO' },
    twitter: { card: 'summary_large_image', title: guide.title, description: guide.description },
    robots: { index: true, follow: true },
  }
}

export default async function EnglishGuidePage({ params }: Props) {
  const guide = find((await params).slug)
  if (!guide) notFound()
  return (
    <>
      <MarketingLocaleCookie locale="en" />
      <MarketingAnalytics pagePath={`/en/guides/${guide.slug}`} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(buildSeoGuideJsonLd(guide, 'en')) }} />
      <SeoGuideArticle guide={guide} locale="en" />
    </>
  )
}
