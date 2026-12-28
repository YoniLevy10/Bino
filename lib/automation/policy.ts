export const AUTOMATION_ACTIONS = [
  'ticket_assign',
  'ticket_followup',
  'collection_cycle',
  'collection_reminders',
  'bank_match',
  'expense_intake',
  'expense_reconcile',
  'accounting_sync',
  'payment_receipts',
  'ticket_vendor',
  'ticket_schedule',
  'ticket_quote',
  'ticket_verify',
  'ticket_prevent',
] as const
export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number]

export const AUTOMATION_MODES = ['off', 'approve', 'auto'] as const
export type AutomationMode = (typeof AUTOMATION_MODES)[number]

export type AutomationConfig = {
  max_amount?: number
  followup_hours?: number
  max_reminders?: number
  reminder_gap_days?: number
  accept_minutes?: number
  max_attempts?: number
  missing_days?: number
}

export type AutomationPolicy = {
  action: AutomationAction
  mode: AutomationMode
  config: AutomationConfig
}

export const AUTOMATION_ACTION_LABELS: Record<AutomationAction, string> = {
  ticket_assign: 'שיוך תקלה לעובד',
  ticket_followup: 'מעקב אחרי תקלה תקועה',
  collection_cycle: 'מחזור גבייה חודשי',
  collection_reminders: 'תזכורות לחייבים',
  bank_match: 'התאמת העברות בנקאיות',
  expense_intake: 'קליטת הוצאות',
  expense_reconcile: 'התאמת הוצאות מול הבנק',
  accounting_sync: 'העברה להנהלת חשבונות',
  payment_receipts: 'שליחת קבלות לדיירים',
  ticket_vendor: 'העברה לספק חיצוני',
  ticket_schedule: 'תיאום מועד ביקור',
  ticket_quote: 'אישור הצעות מחיר',
  ticket_verify: 'אימות תיקון מול הדייר',
  ticket_prevent: 'תחזוקה מונעת לתקלות חוזרות',
}

/** Estimated manual minutes each automated action replaces. */
export const AUTOMATION_MINUTES_SAVED: Record<AutomationAction, number> = {
  ticket_assign: 4,
  ticket_followup: 5,
  collection_cycle: 2,
  collection_reminders: 3,
  bank_match: 3,
  expense_intake: 5,
  expense_reconcile: 3,
  accounting_sync: 3,
  payment_receipts: 3,
  ticket_vendor: 10,
  ticket_schedule: 8,
  ticket_quote: 6,
  ticket_verify: 4,
  ticket_prevent: 10,
}

export const DEFAULT_AUTOMATION_CONFIG: Required<AutomationConfig> = {
  max_amount: 1500,
  followup_hours: 24,
  max_reminders: 3,
  reminder_gap_days: 7,
  accept_minutes: 120,
  max_attempts: 3,
  missing_days: 5,
}

export const COLLECTIONS_ACTIONS: ReadonlySet<AutomationAction> = new Set([
  'collection_cycle',
  'collection_reminders',
  'bank_match',
  'payment_receipts',
])

export function isAutomationAction(v: unknown): v is AutomationAction {
  return typeof v === 'string' && (AUTOMATION_ACTIONS as readonly string[]).includes(v)
}

export function isAutomationMode(v: unknown): v is AutomationMode {
  return typeof v === 'string' && (AUTOMATION_MODES as readonly string[]).includes(v)
}

export function resolvePolicies(
  rows: Array<{ action: string; mode: string; config?: unknown }>
): Record<AutomationAction, AutomationPolicy> {
  const out = {} as Record<AutomationAction, AutomationPolicy>
  for (const action of AUTOMATION_ACTIONS) out[action] = { action, mode: 'off', config: {} }
  for (const row of rows) {
    if (!isAutomationAction(row.action) || !isAutomationMode(row.mode)) continue
    const config = row.config && typeof row.config === 'object' ? (row.config as AutomationConfig) : {}
    out[row.action] = { action: row.action, mode: row.mode, config }
  }
  return out
}

export function policyConfig(policy: AutomationPolicy): Required<AutomationConfig> {
  const merged = { ...DEFAULT_AUTOMATION_CONFIG }
  for (const key of Object.keys(merged) as Array<keyof AutomationConfig>) {
    const v = policy.config[key]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) merged[key] = v
  }
  return merged
}

export type AutomationDecision = 'skip' | 'execute' | 'ask'

/**
 * Decide what to do with one candidate action.
 * Anything uncertain or above the configured ceiling goes to the manager.
 */
export function decideAutomation(
  policy: AutomationPolicy,
  candidate: { confident: boolean; amount?: number | null }
): AutomationDecision {
  if (policy.mode === 'off') return 'skip'
  if (policy.mode === 'approve' || !candidate.confident) return 'ask'
  if (candidate.amount != null && candidate.amount > policyConfig(policy).max_amount) return 'ask'
  return 'execute'
}
