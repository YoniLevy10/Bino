import { describe, expect, it } from 'vitest'
import {
  estimateGatewayCostUsd,
  logAiChatTurn,
  logAiModelUsage,
  newAiChatRunId,
} from '@/lib/whatsapp-ai-chat/run-log'

describe('logAiChatTurn', () => {
  it('creates a run id and never logs a full phone or body', () => {
    const runId = newAiChatRunId()
    expect(runId.startsWith('wa-ai-')).toBe(true)
    const lines: string[] = []
    const orig = console.warn
    console.warn = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '))
    }
    try {
      logAiChatTurn({
        runId,
        clientId: 'client-1',
        phoneTail: '1111',
        action: 'open_ticket',
        outcome: 'open_ticket',
        latencyMs: 40,
        fallback: false,
      })
    } finally {
      console.warn = orig
    }
    const joined = lines.join('\n')
    expect(joined).toContain(runId)
    expect(joined).toContain('client-1')
    expect(joined).not.toContain('972501111111')
    expect(joined).not.toContain('elevator')
  })

  it('logs token usage without resident text', () => {
    const lines: string[] = []
    const orig = console.warn
    console.warn = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '))
    }
    try {
      logAiModelUsage({
        surface: 'chat',
        modelId: 'anthropic/claude-haiku-4.5',
        inputTokens: 1000,
        outputTokens: 200,
        totalTokens: 1200,
      })
    } finally {
      console.warn = orig
    }
    const joined = lines.join('\n')
    expect(joined).toContain('ai_model_usage')
    expect(joined).toContain('1000')
    expect(joined).not.toContain('9725')
    expect(estimateGatewayCostUsd('anthropic/claude-haiku-4.5', 1_000_000, 0)).toBe(1)
    expect(estimateGatewayCostUsd('unknown/model', 10, 10)).toBeNull()
  })
})
