import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteConnectedAccount } from '@/lib/composio/composio-connections'
import { cancelAllStandingOrders } from '@/lib/automation/standing-orders'

async function disconnectMailboxes(admin: SupabaseClient, clientId: string, createdBy?: string) {
  let q = admin.from('expense_mailboxes').select('id, connected_account_id').eq('client_id', clientId)
  if (createdBy) q = q.eq('created_by', createdBy)
  const { data } = await q.limit(50)
  for (const box of data ?? []) {
    await deleteConnectedAccount(box.connected_account_id as string).catch((e) => {
      console.warn('[automation] mailbox disconnect failed', e instanceof Error ? e.message : 'unknown')
    })
    await admin.from('expense_mailboxes').delete().eq('id', box.id).eq('client_id', clientId)
  }
}

/** Stop everything the automation runs for a company before it is deleted. */
export async function shutdownClientAutomation(admin: SupabaseClient, clientId: string) {
  await admin.from('automation_settings').upsert({ client_id: clientId, paused: true }, { onConflict: 'client_id' })
  await admin.from('automation_jobs').delete().eq('client_id', clientId).eq('status', 'pending')
  await disconnectMailboxes(admin, clientId)
  await cancelAllStandingOrders(admin, clientId)
}

/**
 * A manager leaving removes the mailboxes they connected. When nobody else
 * remains in the company, the whole automation stops.
 */
export async function cleanupAutomationForUser(admin: SupabaseClient, clientId: string, userId: string) {
  const { data: orgs, error } = await admin.from('organizations').select('id').eq('client_id', clientId).limit(20)
  if (error || !orgs?.length) return
  const { data: others, error: othersError } = await admin
    .from('organization_users')
    .select('user_id')
    .in('organization_id', orgs.map((o) => o.id as string))
    .neq('user_id', userId)
    .limit(1)
  if (!othersError && !others?.length) await shutdownClientAutomation(admin, clientId)
  else await disconnectMailboxes(admin, clientId, userId)
}
