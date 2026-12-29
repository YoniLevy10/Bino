import * as Sentry from '@sentry/nextjs'
import { getLogger } from '@/lib/shared/logging'

const logger = getLogger()

export type AiChatTurnLog = {
  runId: string
  clientId: string
  phoneTail: string
  modelId?: string | null
  action?: string | null
  outcome: string
  fallback?: boolean
  latencyMs: number
  escalation?: boolean
  err?: string
  inputTokens?: number | null
  outputTokens?: number | null
  totalTokens?: number | null
  estimatedCostUsd?: number | null
}

function redactTurn(entry: AiChatTurnLog): Record<string, unknown> {
  return {
    runId: entry.runId,
    clientId: entry.clientId,
    phoneTail: entry.phoneTail.slice(-4),
    modelId: entry.modelId ?? null,
    action: entry.action ?? null,
    outcome: entry.outcome,
    fallback: Boolean(entry.fallback),
    latencyMs: entry.latencyMs,
    escalation: Boolean(entry.escalation),
    err: entry.err ? entry.err.slice(0, 200) : undefined,
    inputTokens: entry.inputTokens ?? null,
    outputTokens: entry.outputTokens ?? null,
    totalTokens: entry.totalTokens ?? null,
    estimatedCostUsd: entry.estimatedCostUsd ?? null,
  }
}

/** Local list-price estimate only. Not a billing API call. Unknown models stay null. */
export function estimateGatewayCostUsd(
  modelId: string | null | undefined,
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined
): number | null {
  if (!modelId || inputTokens == null || outputTokens == null) return null
  // Conservative public Haiku-class list prices (USD / 1M tokens). Not a live quote.
  const table: Record<string, { in: number; out: number }> = {
    'anthropic/claude-haiku-4.5': { in: 1, out: 5 },
    'anthropic/claude-haiku-4.5-20251001': { in: 1, out: 5 },
  }
  const price = table[modelId]
  if (!price) return null
  return Number(((inputTokens * price.in + outputTokens * price.out) / 1_000_000).toFixed(6))
}

export type AiModelUsageLog = {
  surface: 'chat' | 'intake' | 'rewrite' | 'worker' | 'expense'
  modelId: string
  clientId?: string | null
  runId?: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  totalTokens?: number | null
}

export function logAiModelUsage(entry: AiModelUsageLog): void {
  const inputTokens = entry.inputTokens ?? null
  const outputTokens = entry.outputTokens ?? null
  const data = {
    surface: entry.surface,
    modelId: entry.modelId,
    clientId: entry.clientId ?? null,
    runId: entry.runId ?? null,
    inputTokens,
    outputTokens,
    totalTokens: entry.totalTokens ?? (inputTokens != null && outputTokens != null ? inputTokens + outputTokens : null),
    estimatedCostUsd: estimateGatewayCostUsd(entry.modelId, inputTokens, outputTokens),
  }
  logger.warn('WA_AI', 'ai_model_usage', data)
  try {
    Sentry.addBreadcrumb({
      category: 'WA_AI',
      message: 'ai_model_usage',
      level: 'info',
      data,
    })
  } catch {
    // optional
  }
}

export function readGenerateTextUsage(result: {
  usage?: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
    promptTokens?: number
    completionTokens?: number
  }
}): { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } {
  const usage = result.usage
  if (!usage) return { inputTokens: null, outputTokens: null, totalTokens: null }
  const inputTokens = usage.inputTokens ?? usage.promptTokens ?? null
  const outputTokens = usage.outputTokens ?? usage.completionTokens ?? null
  const totalTokens =
    usage.totalTokens ??
    (inputTokens != null && outputTokens != null ? inputTokens + outputTokens : null)
  return { inputTokens, outputTokens, totalTokens }
}

/** Production logger minLevel is WARN — turn traces must use warn to be visible. */
export function logAiChatTurn(entry: AiChatTurnLog): void {
  const data = redactTurn(entry)
  logger.warn('WA_AI', 'ai_chat_turn', data)
  try {
    Sentry.addBreadcrumb({
      category: 'WA_AI',
      message: 'ai_chat_turn',
      level: 'info',
      data,
    })
  } catch {
    // Sentry is optional in unit tests / local without DSN.
  }
}

export function newAiChatRunId(): string {
  return `wa-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}
