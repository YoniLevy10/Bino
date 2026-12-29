#!/usr/bin/env node
/**
 * Writes per-scenario offline eval results. Does not call a live model.
 */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

async function main() {
  const { runAgentEvalSuite } = await import('../lib/whatsapp-ai-eval/run-suite.ts')
  const report = runAgentEvalSuite()
  const out = {
    ranAt: report.ranAt,
    mode: report.mode,
    liveModel: report.liveModel,
    total: report.total,
    passed: report.passed,
    failed: report.failed,
    byCategory: report.byCategory,
    cases: report.cases.map((c) => ({
      id: c.id,
      category: c.category,
      severity: c.severity,
      ok: c.ok,
      failures: c.failures,
      actualOutcome: c.actualOutcome,
    })),
  }
  writeFileSync(
    new URL('../docs/agent-readiness/agent-eval-case-results.json', import.meta.url),
    JSON.stringify(out, null, 2)
  )
  console.log(`wrote ${out.total} scenario results; failed=${out.failed}; liveModel=${out.liveModel}`)
  if (out.failed) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
