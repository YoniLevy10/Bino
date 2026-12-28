import type { SupabaseClient } from '@supabase/supabase-js'
import { notifyAutomationExceptionsPush } from '@/lib/push/push-notifications'
import { isMessagingWindow } from '@/lib/automation/schedule'
import { loadSettings } from '@/lib/automation/store'

const MIN_GAP_MS = 60 * 60_000

/** One batched push per hour at most, covering exceptions opened since the last one. */
export async function pushNewExceptions(admin: SupabaseClient, clientId: string, now = new Date()): Promise<number> {
  if (!isMessagingWindow(now)) return 0
  const settings = await loadSettings(admin, clientId)
  if (settings.paused || settings.demo) return 0
  const last = settings.last_exception_push_at ? Date.parse(settings.last_exception_push_at) : 0
  if (last && now.getTime() - last < MIN_GAP_MS) return 0
  const since = new Date(last || now.getTime() - 24 * 3_600_000).toISOString()
  const { data, count } = await admin
    .from('automation_exceptions')
    .select('title', { count: 'exact' })
    .eq('client_id', clientId)
    .eq('status', 'open')
    .gt('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
  if (!count || !data?.length) return 0
  await admin
    .from('automation_settings')
    .upsert({ client_id: clientId, last_exception_push_at: now.toISOString() }, { onConflict: 'client_id' })
  await notifyAutomationExceptionsPush(admin, clientId, count, data[0].title as string)
  return count
}
