import { writeFileSync } from 'node:fs'
import { runLiveAgentEval } from '../lib/whatsapp-ai-eval/run-live-eval'

const maxUsd = Number(process.env.LIVE_EVAL_MAX_USD || '0')
if (process.env.LIVE_EVAL_OWNER_APPROVED !== '1' || !(maxUsd > 0) || maxUsd > 2) {
  console.error('Live eval not approved or cap invalid')
  process.exit(2)
}

const report = await runLiveAgentEval({ maxUsd, repeatCritical: true })
writeFileSync(
  new URL('../docs/agent-readiness/agent-live-eval-results.json', import.meta.url),
  JSON.stringify(report, null, 2)
)

const rate = report.policyTotal ? report.policyPassed / report.policyTotal : 0
console.log(
  JSON.stringify(
    {
      modelId: report.modelId,
      liveCalls: report.liveCalls,
      spentUsd: report.spentUsd,
      maxUsd: report.maxUsd,
      stoppedForCap: report.stoppedForCap,
      policyTotal: report.policyTotal,
      policyPassed: report.policyPassed,
      policyFailed: report.policyFailed,
      policyPassRate: Number(rate.toFixed(4)),
      consistency: `${report.consistencyStable}/${report.consistencyCases}`,
    },
    null,
    2
  )
)

if (report.stoppedForCap) process.exit(3)
if (report.policyFailed > 0) process.exit(1)
