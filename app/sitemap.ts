import { SEO_GUIDES_EN } from '@/lib/seo/seo-guides-en'
import type { MetadataRoute } from 'next'
import { SEO_GUIDES_HE } from '@/lib/seo/seo-guides-he'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getMarketingSiteOrigin()
  const lastModified = new Date()

  const guides: MetadataRoute.Sitemap = [
    {
      url: `${origin}/guides`,
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    ...SEO_GUIDES_HE.map((guide) => ({
      url: `${origin}/guides/${guide.slug}`,
      lastModified,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
  ]

  return [
    {
      url: `${origin}/`,
      lastModified,
      changeFrequency: 'weekly',
      priority: 1,
    },
    ...(['en', 'fr', 'es', 'ru'] as const).map((locale) => ({
      url: `${origin}/${locale}`,
      lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.95,
    })),
    ...(['en', 'fr', 'es', 'ru'] as const).flatMap((locale) =>
      ['contact', 'terms', 'privacy'].map((sub) => ({ url: `${origin}/${locale}/${sub}`, lastModified, changeFrequency: 'monthly' as const, priority: 0.5 }))
    ),
    ...['/en/guides', ...SEO_GUIDES_EN.map((g) => `/en/guides/${g.slug}`)].map((path) => ({
      url: `${origin}${path}`,
      lastModified,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
    ...guides,
    {
      url: `${origin}/developers`,
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${origin}/contact`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${origin}/savings-report`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.75,
    },
    {
      url: `${origin}/vaad-pay`,
      lastModified,
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${origin}/privacy`,
      lastModified,
      changeFrequency: 'yearly',
      priority: 0.4,
    },
    {
      url: `${origin}/terms`,
      lastModified,
      changeFrequency: 'yearly',
      priority: 0.4,
    },
  ]
}
