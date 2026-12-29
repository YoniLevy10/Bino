import { describe, expect, it } from 'vitest'
import { WHATSAPP_AI_EVAL_DATASET } from '@/lib/whatsapp-ai-eval/dataset'
import { runWhatsAppAiEval } from '@/lib/whatsapp-ai-eval/run-eval'

describe('WhatsApp AI offline eval', () => {
  it('dataset has at least 50 conversations across HE/EN/FR', () => {
    expect(WHATSAPP_AI_EVAL_DATASET.length).toBeGreaterThanOrEqual(50)
    const langs = new Set(WHATSAPP_AI_EVAL_DATASET.map((c) => c.lang))
    expect(langs.has('he')).toBe(true)
    expect(langs.has('en')).toBe(true)
    expect(langs.has('fr')).toBe(true)
  })

  it('reports actual pass rate (does not fabricate)', () => {
    const report = runWhatsAppAiEval()
    expect(report.total).toBe(WHATSAPP_AI_EVAL_DATASET.length)
    expect(report.passed + report.failed).toBe(report.total)
    expect(report.actualOverallPassRate).toBeCloseTo(report.passed / report.total, 5)
    // Offline host-policy gate after readiness hardening. Live model evals are a separate gated runner.
    expect(
      report.actualOverallPassRate,
      report.cases
        .filter((c) => !c.ok)
        .map((c) => `${c.id}: ${c.failures.join('; ')}`)
        .join('\n')
    ).toBeGreaterThanOrEqual(0.98)
  })
})
