import type { MetadataRoute } from 'next'
import { getMarketingSiteOrigin } from '@/lib/marketing/marketing-site'

const DISALLOW = [
  '/api/',
  '/login',
  '/dashboard',
  '/tickets',
  '/settings',
  '/superadmin',
  '/admin/',
  '/worker',
  '/workers',
  '/worker-login',
  '/whatsapp-inbox',
  '/calendar',
  '/campaigns',
  '/billing',
  '/residents',
  '/pending-residents',
  '/attendance',
  '/collections',
  '/professionals',
  '/projects',
  '/project-documents',
  '/addons',
  '/qr',
  '/summary',
  '/automation',
  '/intake',
  '/report',
  '/pilot-sms',
  '/tasks',
  '/site-tours',
  '/onboarding',
  '/pay/',
  '/auth/',
  '/resident',
  '/resident/',
] as const

export default function robots(): MetadataRoute.Robots {
  const origin = getMarketingSiteOrigin()

  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/contact',
          '/savings-report',
          '/developers',
          '/guides',
          '/guides/',
          '/privacy',
          '/terms',
          '/vaad-pay',
        ],
        disallow: [...DISALLOW],
      },
      {
        userAgent: 'GPTBot',
        allow: [
          '/',
          '/contact',
          '/savings-report',
          '/developers',
          '/guides',
          '/guides/',
          '/privacy',
          '/terms',
        ],
        disallow: [...DISALLOW],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  }
}
