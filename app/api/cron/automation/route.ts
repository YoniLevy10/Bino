import { NextRequest, NextResponse } from 'next/server'
import { verifyCronRequest } from '@/lib/cron-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getLogger } from '@/lib/shared/logging'
import { runAutomationForClient } from '@/lib/automation/engine'
import { isAutomationEnabled, isFinanceSyncEnabled } from '@/lib/automation/flags'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  if (!verifyCronRequest(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!isAutomationEnabled()) return NextResponse.json({ ok: true, skipped: true, reason: 'disabled' })

  const admin = getSupabaseAdmin()
  const { data, error } = await admin
    .from('automation_policies')
    .select('client_id')
    .neq('mode', 'off')
    .order('client_id')
    .limit(400)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const { data: cards } = isFinanceSyncEnabled()
    ? await admin
        .from('finance_provider_connections')
        .select('client_id')
        .eq('is_active', true)
        .eq('card_payments_enabled', true)
        .limit(100)
    : { data: [] }
  const clientIds = [...new Set([...(data ?? []), ...(cards ?? [])].map((r) => r.client_id as string))].slice(0, 25)
  const started = Date.now()
  const results: Array<Record<string, unknown>> = []
  for (const clientId of clientIds) {
    if (Date.now() - started > 240_000) break
    try {
      results.push({ client_id: clientId, ...(await runAutomationForClient(admin, clientId)) })
    } catch (e) {
      getLogger().warn('AUTOMATION', 'client run failed', { clientId, err: e instanceof Error ? e.message : String(e) })
      results.push({ client_id: clientId, error: true })
    }
  }
  return NextResponse.json({ ok: true, results })
}
