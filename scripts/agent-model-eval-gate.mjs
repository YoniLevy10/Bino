#!/usr/bin/env node
/**
 * Live Gateway evals. Default: refuse (exit 2).
 * Run only with owner approval env:
 *   LIVE_EVAL_OWNER_APPROVED=1 LIVE_EVAL_MAX_USD=2 npm run test:agent:model
 * Hard cap is $2 unless a later owner turn raises it.
 */
import { spawnSync } from 'node:child_process'

const approved = process.env.LIVE_EVAL_OWNER_APPROVED === '1'
const maxUsd = Number(process.env.LIVE_EVAL_MAX_USD || '0')

if (!approved || !(maxUsd > 0)) {
  console.error(
    [
      'Live WhatsApp/Gateway model evals are UNVERIFIED.',
      'Set LIVE_EVAL_OWNER_APPROVED=1 and LIVE_EVAL_MAX_USD after written owner approval.',
      'Use: npm run test:agent   (offline suite)',
    ].join('\n')
  )
  process.exit(2)
}

if (maxUsd > 2) {
  console.error('Refusing live eval: this approval caps spend at $2.')
  process.exit(2)
}

const result = spawnSync(
  'npx',
  ['tsx', 'scripts/run-agent-live-eval.mts'],
  { stdio: 'inherit', env: process.env }
)
process.exit(result.status ?? 1)
