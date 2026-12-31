import { withTenantScope } from '@/lib/i18n/tenant-scope'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'

export type AutomationJob = {
  id: string
  client_id: string
  kind: string
  dedupe_key: string
  payload: Record<string, unknown>
  attempts: number
  max_attempts: number
}

export type JobOutcome = void | { retryAt: Date }
export type JobHandler = (admin: SupabaseClient, job: AutomationJob) => Promise<JobOutcome>

export async function enqueueJob(
  admin: SupabaseClient,
  input: { clientId: string; kind: string; dedupeKey: string; payload?: Record<string, unknown>; runAt?: Date }
): Promise<boolean> {
  const { data, error } = await admin
    .from('automation_jobs')
    .upsert(
      {
        client_id: input.clientId,
        kind: input.kind,
        dedupe_key: input.dedupeKey,
        payload: input.payload ?? {},
        run_at: (input.runAt ?? new Date()).toISOString(),
      },
      { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true }
    )
    .select('id')
  if (error) throw new Error(error.message)
  return (data?.length ?? 0) > 0
}

export function retryDelayMs(attempt: number): number {
  return Math.min(60, 2 ** Math.max(0, attempt - 1)) * 60_000
}

async function finish(admin: SupabaseClient, job: AutomationJob, patch: Record<string, unknown>) {
  await admin
    .from('automation_jobs')
    .update({ ...patch, locked_until: null, updated_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('status', 'running')
    .eq('attempts', job.attempts)
}

export async function runJob(admin: SupabaseClient, job: AutomationJob, handlers: Record<string, JobHandler>) {
  const handler = handlers[job.kind]
  if (!handler) {
    await finish(admin, job, { status: 'failed', last_error: `unknown job ${job.kind}` })
    return 'failed'
  }
  try {
    const out = await withTenantScope(admin, job.client_id, async () => handler(admin, job))
    if (out?.retryAt) {
      // Deferral is not a failure, so it does not consume an attempt.
      await finish(admin, job, { status: 'pending', run_at: out.retryAt.toISOString(), attempts: Math.max(0, job.attempts - 1) })
      return 'deferred'
    }
    await finish(admin, job, { status: 'done', last_error: null })
    return 'done'
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500)
    const dead = job.attempts >= job.max_attempts
    getLogger().warn('AUTOMATION', `job ${job.kind} failed`, { clientId: job.client_id, attempt: job.attempts, err: msg })
    await finish(admin, job, {
      status: dead ? 'failed' : 'pending',
      last_error: msg,
      run_at: new Date(Date.now() + retryDelayMs(job.attempts)).toISOString(),
    })
    return dead ? 'failed' : 'retry'
  }
}

/** Drain due jobs in small parallel batches until the time budget runs out. */
export async function drainJobs(
  admin: SupabaseClient,
  handlers: Record<string, JobHandler>,
  opts: { budgetMs?: number; batch?: number } = {}
) {
  const started = Date.now()
  const budget = opts.budgetMs ?? 240_000
  const counts: Record<string, number> = {}
  while (Date.now() - started < budget) {
    const { data, error } = await admin.rpc('claim_automation_jobs', { p_limit: opts.batch ?? 4, p_lease_seconds: 360 })
    if (error) throw new Error(error.message)
    const jobs = (data ?? []) as AutomationJob[]
    if (!jobs.length) break
    const results = await Promise.all(jobs.map((j) => runJob(admin, j, handlers)))
    for (const r of results) counts[r] = (counts[r] ?? 0) + 1
  }
  return counts
}

/** Run one specific job immediately when it is still pending. */
export async function runJobNow(admin: SupabaseClient, clientId: string, dedupeKey: string, handlers: Record<string, JobHandler>) {
  const { data } = await admin
    .from('automation_jobs')
    .update({ status: 'running', attempts: 1, locked_until: new Date(Date.now() + 360_000).toISOString(), updated_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('dedupe_key', dedupeKey)
    .eq('status', 'pending')
    .eq('attempts', 0)
    .select('id, client_id, kind, dedupe_key, payload, attempts, max_attempts')
  const job = data?.[0] as AutomationJob | undefined
  return job ? runJob(admin, job, handlers) : null
}

export async function pruneJobs(admin: SupabaseClient) {
  await admin
    .from('automation_jobs')
    .delete()
    .in('status', ['done', 'failed'])
    .lt('updated_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
}
