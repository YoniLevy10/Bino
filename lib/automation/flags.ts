/** Platform switch for the automation engine. Off unless explicitly enabled. */
export function isAutomationEnabled(): boolean {
  return process.env.AUTOMATION_ENABLED === 'true'
}

/** Optional AI reading of expense documents. Off by default because it bills per call. */
export function isExpenseAiEnabled(): boolean {
  return process.env.EXPENSE_INBOX_AI_ENABLED === 'true'
}

/** Live writes to an external finance provider. Off by default. */
export function isFinanceSyncEnabled(): boolean {
  return process.env.FINANCE_SYNC_ENABLED === 'true'
}

export function expenseInboxDomain(): string | null {
  return process.env.EXPENSE_INBOX_DOMAIN?.trim().toLowerCase() || null
}
