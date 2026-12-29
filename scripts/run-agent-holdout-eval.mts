import { writeFileSync } from 'node:fs'
import { runHoldoutLiveEval } from '../lib/whatsapp-ai-eval/run-holdout-eval'

const CUMULATIVE_CAP_USD = 2
const approved = process.env.LIVE_EVAL_OWNER_APPROVED === '1'
const remainingCap = Number(process.env.LIVE_EVAL_MAX_USD || '0')
const priorSpend = Number(process.env.LIVE_EVAL_PRIOR_SPEND_USD || '0')
const dataset = (process.env.HOLDOUT_DATASET || 'HOLDSET_V1') as 'HOLDSET_V1' | 'HOLDSET_FINAL'
const outName = process.env.HOLDOUT_OUT || 'holdout-v1-first-pass.json'

if (!approved || !(remainingCap > 0)) {
  console.error('Holdout live eval requires LIVE_EVAL_OWNER_APPROVED=1 and LIVE_EVAL_MAX_USD')
  process.exit(2)
}
if (priorSpend + remainingCap > CUMULATIVE_CAP_USD + 1e-9) {
  console.error(
    `Refusing holdout eval: prior $${priorSpend} + cap $${remainingCap} exceeds cumulative $${CUMULATIVE_CAP_USD}.`
  )
  process.exit(2)
}

const report = await runHoldoutLiveEval({ maxUsd: remainingCap, dataset })
writeFileSync(
  new URL(`../docs/agent-readiness/holdout/${outName}`, import.meta.url),
  JSON.stringify(report, null, 2)
)

console.log(
  JSON.stringify(
    {
      dataset,
      sha256: report.sha256,
      modelId: report.modelId,
      liveCalls: report.liveCalls,
      spentUsd: report.spentUsd,
      remainingCap,
      priorSpendUsd: priorSpend,
      cumulativeUsd: Number((priorSpend + report.spentUsd).toFixed(6)),
      stoppedForCap: report.stoppedForCap,
      passed: report.passed,
      failed: report.failed,
      total: report.total,
      byBucket: report.byBucket,
      failures: report.cases.filter((c) => !c.ok).map((c) => ({ id: c.id, failures: c.failures, hostKind: c.hostKind })),
    },
    null,
    2
  )
)

if (report.stoppedForCap) process.exit(3)
if (report.failed > 0 || report.total !== report.cases.length) process.exit(1)
