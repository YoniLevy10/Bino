import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { publicStatsForApi, readMarketingPublicStats } from '@/lib/marketing/public-stats'

export const dynamic = 'force-dynamic'
export const revalidate = 3600

/** Public aggregates for landing social proof — no PII, last-good snapshot only. */
export async function GET() {
  try {
    const admin = getSupabaseAdmin()
    const stats = await readMarketingPublicStats(admin)
    const body = publicStatsForApi(stats)
    if (!body.metrics.length) {
      return NextResponse.json({ computed_at: null, metrics: [] }, { status: 404 })
    }
    return NextResponse.json(body, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    })
  } catch {
    return NextResponse.json({ computed_at: null, metrics: [] }, { status: 404 })
  }
}
