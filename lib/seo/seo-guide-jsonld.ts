import type { SeoGuide } from '@/lib/seo/seo-guides-he'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'

export function buildSeoGuideJsonLd(guide: SeoGuide, locale: 'he' | 'en' = 'he') {
  const origin = getMarketingSiteOrigin()
  const en = locale === 'en'
  const home = en ? `${origin}/en` : `${origin}/`
  const base = en ? `${origin}/en/guides` : `${origin}/guides`
  const url = `${base}/${guide.slug}`

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'BINO',
            item: home,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: en ? 'Guides' : 'מדריכים',
            item: base,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: guide.title,
            item: url,
          },
        ],
      },
      {
        '@type': 'Article',
        '@id': `${url}#article`,
        headline: guide.title,
        description: guide.description,
        inLanguage: en ? 'en-US' : 'he-IL',
        mainEntityOfPage: url,
        author: {
          '@type': 'Organization',
          name: 'BINO',
          url: `${origin}/`,
        },
        publisher: {
          '@type': 'Organization',
          name: 'BINO',
          logo: {
            '@type': 'ImageObject',
            url: `${origin}/bino-mark.png`,
          },
        },
        about: {
          '@type': 'Thing',
          name: guide.primaryKeyword,
        },
        keywords: [guide.primaryKeyword, ...guide.secondaryKeywords].join(', '),
        areaServed: {
          '@type': 'Country',
          name: en ? 'United States' : 'Israel',
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: guide.faq.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  }
}
