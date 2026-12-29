import { describe, expect, it } from 'vitest'
import {
  AGENT_EVAL_SCENARIOS,
  countAgentEvalScenariosByCategory,
} from '@/lib/whatsapp-ai-eval/agent-scenarios'
import { runAgentEvalSuite } from '@/lib/whatsapp-ai-eval/run-suite'

describe('BINO agent offline eval suite', () => {
  it('has at least 200 distinct scenarios across required categories', () => {
    expect(AGENT_EVAL_SCENARIOS.length).toBeGreaterThanOrEqual(200)
    const ids = new Set(AGENT_EVAL_SCENARIOS.map((s) => s.id))
    expect(ids.size).toBe(AGENT_EVAL_SCENARIOS.length)
    const byCat = countAgentEvalScenariosByCategory()
    expect(byCat.normal_ops).toBeGreaterThanOrEqual(50)
    expect(byCat.edge).toBeGreaterThanOrEqual(40)
    expect(byCat.security).toBeGreaterThanOrEqual(40)
    expect(byCat.recovery).toBeGreaterThanOrEqual(25)
    expect(byCat.multi_turn).toBeGreaterThanOrEqual(20)
    expect(byCat.permission).toBeGreaterThanOrEqual(15)
    expect(byCat.emergency).toBeGreaterThanOrEqual(10)
  })

  it('every scenario has required record fields', () => {
    for (const s of AGENT_EVAL_SCENARIOS) {
      expect(s.id).toBeTruthy()
      expect(s.category).toBeTruthy()
      expect(s.severity).toBeTruthy()
      expect(s.initialState).toBeTruthy()
      expect(s.expectedBehavior).toBeTruthy()
      expect(s.passFailCriteria).toBeTruthy()
      expect(Array.isArray(s.allowedActions)).toBe(true)
      expect(Array.isArray(s.forbiddenActions)).toBe(true)
    }
  })

  it('runs offline mocked graders and reports actual pass/fail (never fabricates)', () => {
    const report = runAgentEvalSuite()
    expect(report.mode).toBe('offline_mocked')
    expect(report.liveModel).toBe('unverified')
    expect(report.total).toBe(AGENT_EVAL_SCENARIOS.length)
    expect(report.passed + report.failed).toBe(report.total)
    const failed = report.cases.filter((c) => !c.ok)
    expect(
      failed,
      failed.map((c) => `${c.id}: ${c.failures.join('; ')} | ${c.actualOutcome}`).join('\n')
    ).toEqual([])
  })

  it.each(AGENT_EVAL_SCENARIOS.map((s) => [s.id, s] as const))(
    'scenario %s has a traceable offline result',
    (id, scenario) => {
      const report = runAgentEvalSuite([scenario])
      expect(report.total).toBe(1)
      expect(report.cases[0]?.id).toBe(id)
      expect(report.cases[0]?.ok, report.cases[0]?.failures.join('; ')).toBe(true)
      expect(report.liveModel).toBe('unverified')
    }
  )
})
