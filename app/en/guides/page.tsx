import type { Metadata } from 'next'
import Link from 'next/link'
import { MarketingAnalytics } from '@/app/components/marketing/MarketingAnalytics'
import { MarketingLocaleCookie } from '@/app/components/marketing/MarketingLocaleCookie'
import { SeoGuideShell } from '@/app/components/marketing/SeoGuideArticle'
import { SEO_GUIDES_EN } from '@/lib/seo/seo-guides-en'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'

const url = `${getMarketingSiteOrigin()}/en/guides`
const title = 'Maintenance guides for US property managers'
const description = 'Practical guides on building maintenance software, recurring issues, SLA tracking, and automated work order assignment.'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, locale: 'en_US', type: 'website', siteName: 'BINO' },
  robots: { index: true, follow: true },
}

export default function EnglishGuidesIndexPage() {
  return (
    <>
      <MarketingLocaleCookie locale="en" />
      <MarketingAnalytics pagePath="/en/guides" />
      <SeoGuideShell locale="en" backHref="/en" backLabel="Home">
        <div className="bino-guide__article">
          <p className="bino-guide__kicker">Guides · United States</p>
          <h1 className="bino-guide__h1">Maintenance guides for property managers</h1>
          <p className="bino-guide__intro">
            How to build operational memory for every building, prevent repeat failures, and prove the time and money your team saves.
          </p>
          <ul className="bino-guide-index__list">
            {SEO_GUIDES_EN.map((guide) => (
              <li key={guide.slug} className="bino-guide-index__item">
                <Link href={`/en/guides/${guide.slug}`}>
                  <span className="bino-guide-index__title">{guide.title}</span>
                  <span className="bino-guide-index__desc">{guide.description}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </SeoGuideShell>
    </>
  )
}
