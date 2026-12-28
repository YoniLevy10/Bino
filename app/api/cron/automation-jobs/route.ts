import { NextRequest, NextResponse } from 'next/server'
import { verifyCronRequest } from '@/lib/cron-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { JOB_HANDLERS } from '@/lib/automation/job-handlers'
import { drainJobs } from '@/lib/automation/jobs'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (!verifyCronRequest(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAutomationEnabled()) return NextResponse.json({ ok: true, skipped: true, reason: 'disabled' })
  const counts = await drainJobs(getSupabaseAdmin(), JOB_HANDLERS, { budgetMs: 200_000, batch: 4 })
  return NextResponse.json({ ok: true, counts })
}
