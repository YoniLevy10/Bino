/**
 * Absolute origin for public marketing SEO (sitemap, robots, metadataBase, JSON-LD).
 * Prefers NEXT_PUBLIC_APP_URL (production: https://bino.casa).
 * Never use VERCEL_URL / *.vercel.app for canonicals or customer-facing links.
 */
export function getMarketingSiteOrigin(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/$/, '')
  if (fromEnv) return fromEnv

  // Local/dev only — never ship vercel.app as the public origin.
  if (process.env.NODE_ENV !== 'production') {
    return 'http://localhost:3000'
  }

  return 'https://bino.casa'
}

/** Display host in marketing UI (device chrome, OG art). */
export const BINO_PUBLIC_HOST = 'bino.casa'

/** ~50–60 chars for SEOptimer / SERP title length. */
export const BINO_MARKETING_TITLE =
  'BINO — יותר בניינים, פחות כאבי ראש | ניהול ואחזקה לחברות'

/** ~120–160 chars for meta description. */
export const BINO_MARKETING_DESCRIPTION =
  'BINO עוזרת לחברות ניהול ואחזקה לנהל פניות דיירים, עובדים ותקלות במקום אחד — דיווח בוואטסאפ, שיוך ומעקב. להגדיל פורטפוליו בלי להכפיל עומס.'

export const BINO_MARKETING_OG_DESCRIPTION =
  'פניות דיירים, עובדים ותקלות במקום אחד — וואטסאפ, שיוך ומעקב לחברות ניהול בישראל.'

/**
 * Bump when OG card art/copy changes so WhatsApp / social scrapers refetch.
 * Keep in sync with query used by `binoOgImagePath()` in `lib/marketing/og-card.tsx`.
 */
export const BINO_OG_IMAGE_VERSION = '2026-12-02-outcome1'

export const BINO_OG_SIZE = { width: 1200, height: 630 } as const

export const BINO_OG_ALT = 'BINO — יותר בניינים, פחות כאבי ראש לחברות ניהול'

/** Absolute og:image URL with cache-bust query (WhatsApp caches aggressively by URL). */
export function getMarketingOgImageUrl(): string {
  return `${getMarketingSiteOrigin()}/opengraph-image.png?v=${BINO_OG_IMAGE_VERSION}`
}

export const BINO_MARKETING_TITLE_EN =
  'BINO — More buildings, fewer headaches | Property ops'

export const BINO_MARKETING_DESCRIPTION_EN =
  'BINO helps management and maintenance companies handle resident requests, workers, and issues in one place — WhatsApp intake, assignment, and tracking.'

export const BINO_MARKETING_OG_DESCRIPTION_EN =
  'Resident requests, workers, and building issues in one place — for management companies in Israel.'
