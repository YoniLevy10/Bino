import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'
import {
  AUTOMATION_MINUTES_SAVED,
  resolvePolicies,
  type AutomationAction,
  type AutomationPolicy,
} from '@/lib/automation/policy'

export type ExceptionKind =
  | 'ticket_assign'
  | 'ticket_stalled'
  | 'collection_cycle'
  | 'collection_reminder'
  | 'collection_debt'
  | 'bank_unmatched'
  | 'expense_review'
  | 'expense_reconcile'
  | 'accounting_sync'
  | 'ticket_vendor'
  | 'ticket_quote'
  | 'ticket_schedule'
  | 'ticket_reopened'
  | 'ticket_prevent'
  | 'bank_stale'
  | 'collection_setup'
  | 'expense_missing'
  | 'expense_link'
  | 'standing_order'

export type AutomationException = {
  id: string
  client_id: string
  project_id: string | null
  kind: ExceptionKind
  dedupe_key: string
  title: string
  detail: string | null
  entity_type: string | null
  entity_id: string | null
  payload: Record<string, unknown>
  status: string
  created_at: string
}

export const EXCEPTION_SELECT =
  'id, client_id, project_id, kind, dedupe_key, title, detail, entity_type, entity_id, payload, status, created_at'

export async function loadPolicies(
  admin: SupabaseClient,
  clientId: string
): Promise<Record<AutomationAction, AutomationPolicy>> {
  const { data, error } = await admin
    .from('automation_policies')
    .select('action, mode, config')
    .eq('client_id', clientId)
  if (error) throw new Error(error.message)
  return resolvePolicies(data ?? [])
}

export async function openException(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId?: string | null
    kind: ExceptionKind
    dedupeKey: string
    title: string
    detail?: string | null
    entityType?: string | null
    entityId?: string | null
    payload?: Record<string, unknown>
  }
): Promise<boolean> {
  const { data, error } = await admin
    .from('automation_exceptions')
    .upsert(
      {
        client_id: input.clientId,
        project_id: input.projectId ?? null,
        kind: input.kind,
        dedupe_key: input.dedupeKey,
        title: input.title,
        detail: input.detail ?? null,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        payload: input.payload ?? {},
      },
      { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true }
    )
    .select('id')
  if (error) {
    getLogger().warn('AUTOMATION', 'open exception failed', { err: error.message })
    return false
  }
  return (data?.length ?? 0) > 0
}

/** Close open exceptions whose underlying item was handled elsewhere. */
export async function resolveExceptionsFor(
  admin: SupabaseClient,
  clientId: string,
  entityType: string,
  entityId: string
): Promise<void> {
  await admin
    .from('automation_exceptions')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('client_id', clientId)
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .eq('status', 'open')
}

/**
 * Record an action once. Returns false when the same key was already recorded,
 * so callers can use it as a claim before sending messages.
 */
export async function recordActivity(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId?: string | null
    action: AutomationAction
    dedupeKey: string
    summary: string
    entityType?: string | null
    entityId?: string | null
    actor?: 'system' | 'manager'
  }
): Promise<boolean> {
  const actor = input.actor ?? 'system'
  const { data, error } = await admin
    .from('automation_activity')
    .upsert(
      {
        client_id: input.clientId,
        project_id: input.projectId ?? null,
        action: input.action,
        dedupe_key: input.dedupeKey,
        summary: input.summary,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        actor,
        minutes_saved: actor === 'system' ? AUTOMATION_MINUTES_SAVED[input.action] : 0,
      },
      { onConflict: 'client_id,dedupe_key', ignoreDuplicates: true }
    )
    .select('id')
  if (error) {
    getLogger().warn('AUTOMATION', 'record activity failed', { err: error.message })
    return false
  }
  return (data?.length ?? 0) > 0
}

export async function releaseActivity(admin: SupabaseClient, clientId: string, dedupeKey: string) {
  await admin.from('automation_activity').delete().eq('client_id', clientId).eq('dedupe_key', dedupeKey)
}

export async function projectBelongsToClient(
  admin: SupabaseClient,
  clientId: string,
  projectId: string
): Promise<boolean> {
  const { data } = await admin
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .eq('client_id', clientId)
    .maybeSingle()
  return Boolean(data)
}

export type AutomationSettings = {
  paused: boolean
  demo: boolean
  expense_ai_enabled: boolean
  expense_ai_quota: number
  last_exception_push_at: string | null
}

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  paused: false,
  demo: false,
  expense_ai_enabled: true,
  expense_ai_quota: 200,
  last_exception_push_at: null,
}

export async function loadSettings(admin: SupabaseClient, clientId: string): Promise<AutomationSettings> {
  const { data, error } = await admin
    .from('automation_settings')
    .select('paused, demo, expense_ai_enabled, expense_ai_quota, last_exception_push_at')
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return { ...DEFAULT_AUTOMATION_SETTINGS, ...((data as Partial<AutomationSettings> | null) ?? {}) }
}

/** Policies that may act right now. A paused tenant behaves as if everything is off. */
export async function loadActivePolicies(admin: SupabaseClient, clientId: string) {
  const [policies, settings] = await Promise.all([loadPolicies(admin, clientId), loadSettings(admin, clientId)])
  return { policies: settings.paused ? resolvePolicies([]) : policies, settings }
}
