import { describe, expect, it } from 'vitest'
import { WHATSAPP_AI_LAB_SCENARIOS } from '@/lib/whatsapp-ai-lab/scenarios'
import { runAllLabScenarios, runLabScenario } from '@/lib/whatsapp-ai-lab/run-scenario'

describe('WhatsApp AI lab scenarios', () => {
  it('has predefined scenarios', () => {
    expect(WHATSAPP_AI_LAB_SCENARIOS.length).toBeGreaterThanOrEqual(5)
  })

  it('passes all deterministic lab scenarios', async () => {
    const results = await runAllLabScenarios()
    const failed = results.filter((r) => !r.ok)
    expect(failed, JSON.stringify(failed, null, 2)).toEqual([])
  })

  it('unknown resident asks for name before opening', async () => {
    const r = await runLabScenario('unknown-asks-name')
    expect(r.ok).toBe(true)
  })
})
