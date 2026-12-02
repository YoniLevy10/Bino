import { NextRequest, NextResponse } from 'next/server'
import { verifyCronRequest } from '@/lib/cron-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import {
  computeMarketingPublicStats,
  upsertMarketingPublicStats,
} from '@/lib/marketing/public-stats'
import { getLogger } from '@/lib/shared/logging'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  if (!verifyCronRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const logger = getLogger()
  try {
    const admin = getSupabaseAdmin()
    const stats = await computeMarketingPublicStats(admin)
    await upsertMarketingPublicStats(admin, stats)
    logger.info('CRON', 'marketing-public-stats done', stats)
    return NextResponse.json({ ok: true, stats })
  } catch (e) {
    logger.error('CRON', 'marketing-public-stats failed', e instanceof Error ? e : new Error(String(e)))
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
