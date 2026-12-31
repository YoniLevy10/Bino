import {
  BINO_MARKETING_DESCRIPTION,
  BINO_MARKETING_TITLE,
  getMarketingOgImageUrl,
  getMarketingSiteOrigin,
} from '@/lib/marketing/marketing-site'
import { MARKETING_COPY, waDemoUrl } from '@/lib/marketing/marketing-copy'
import { getLegalSiteConfig } from '@/lib/legal-site-config'
import { getMarketingSocialSameAs } from '@/lib/marketing/marketing-social'

export function buildMarketingJsonLd(locale: 'he' | 'en' | 'fr' | 'es' | 'ru' = 'he') {
  const origin = getMarketingSiteOrigin()
  const copy = MARKETING_COPY[locale]
  const pageUrl = locale === 'he' ? `${origin}/` : `${origin}/${locale}`
  const inLanguage = locale
  const description = locale === 'he' ? BINO_MARKETING_DESCRIPTION : copy.support
  const legal = getLegalSiteConfig()
  const social = getMarketingSocialSameAs()
  const whatsappUrl = waDemoUrl(locale)
  const sameAs = [whatsappUrl.split('?')[0], ...social]

  const graph: Record<string, unknown>[] = [
    {
      '@type': 'Organization',
      '@id': `${origin}/#organization`,
      name: legal.businessName || 'BINO',
      legalName: 'BINO — Building Intelligence & Operations',
      url: `${origin}/`,
      logo: {
        '@type': 'ImageObject',
        url: `${origin}/bino-mark.png`,
        width: 160,
        height: 160,
      },
      description,
      foundingDate: '2024',
      areaServed: [
        {
          '@type': 'Country',
          name: 'Israel',
        },
      ],
      knowsLanguage: ['he', 'en', 'fr', 'es', 'ru'],
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'sales',
          availableLanguage: ['Hebrew', 'English', 'French', 'Spanish', 'Russian'],
          areaServed: ['IL', 'US'],
          url: `${origin}/contact`,
          telephone: legal.phoneConfigured ? legal.phone : '+972-54-810-2688',
        },
      ],
      sameAs,
    },
    {
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      url: `${origin}/`,
      name: 'BINO',
      alternateName: 'Building Intelligence & Operations',
      description,
      inLanguage,
      publisher: { '@id': `${origin}/#organization` },
    },
    {
      '@type': 'WebPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: locale === 'he' ? BINO_MARKETING_TITLE : `${copy.headline} | BINO`,
      description: copy.support,
      isPartOf: { '@id': `${origin}/#website` },
      about: { '@id': `${origin}/#software` },
      inLanguage,
      primaryImageOfPage: {
        '@type': 'ImageObject',
        url: getMarketingOgImageUrl(),
      },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${origin}/#software`,
      name: 'BINO',
      alternateName:
        locale === 'he'
          ? ['מערכת ניהול פרויקטים', 'מערכת ניהול בניינים', 'ניהול שטחים', 'Building Intelligence & Operations']
          : ['Building Intelligence & Operations'],
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Property / facilities / multi-site operations',
      operatingSystem: 'Web',
      url: `${origin}/`,
      description,
      inLanguage,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'ILS',
        description: locale === 'he' ? 'תיאום הדגמה' : copy.ctaDemoShort,
      },
      featureList: [
        ...copy.benefits.map((b) => b.title),
        ...copy.steps.map((s) => s.title),
      ],
      publisher: { '@id': `${origin}/#organization` },
    },
    {
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      mainEntity: copy.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ]

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  }
}
