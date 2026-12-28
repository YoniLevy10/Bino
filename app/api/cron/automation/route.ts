import { NextRequest, NextResponse } from 'next/server'
import { verifyCronRequest } from '@/lib/cron-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAutomationEnabled, isFinanceSyncEnabled } from '@/lib/automation/flags'
import { pruneJobs } from '@/lib/automation/jobs'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Hourly catch-up: queue one sweep per tenant that uses automation. */
export async function GET(req: NextRequest) {
  if (!verifyCronRequest(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAutomationEnabled()) return NextResponse.json({ ok: true, skipped: true, reason: 'disabled' })

  const admin = getSupabaseAdmin()
  const clients = new Set<string>()
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await admin
      .from('automation_policies')
      .select('client_id')
      .neq('mode', 'off')
      .order('client_id')
      .order('action')
      .range(from, from + 999)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    for (const r of data ?? []) clients.add(r.client_id as string)
    if ((data?.length ?? 0) < 1000) break
  }
  if (isFinanceSyncEnabled()) {
    const { data } = await admin.from('finance_provider_connections').select('client_id').eq('is_active', true).limit(1000)
    for (const r of data ?? []) clients.add(r.client_id as string)
  }
  const slot = new Date().toISOString().slice(0, 13)
  const jobs = [...clients].map((client_id) => ({ client_id, kind: 'client_sweep', dedupe_key: `sweep:${slot}`, payload: {} }))
  for (let i = 0; i < jobs.length; i += 200) {
    const { error } = await admin.from('automation_jobs').upsert(jobs.slice(i, i + 200), { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (new Date().getUTCHours() === 2) await pruneJobs(admin)
  return NextResponse.json({ ok: true, queued: jobs.length })
}
