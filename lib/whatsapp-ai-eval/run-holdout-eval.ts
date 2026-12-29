/**
 * Live holdout eval against the frozen independent dataset.
 * Uses production chat model + production prompt + host policy.
 */
import {
  applyDetectedLanguage,
  decideClientAiChatTurn,
  getLastAiChatTurnUsage,
  resolveAiChatTurn,
} from '@/lib/whatsapp-ai-chat/decision'
import { estimateGatewayCostUsd } from '@/lib/whatsapp-ai-chat/run-log'
import { sliceHistoryAfterPriorTicketOpened } from '@/lib/whatsapp-ai-chat/run'
import { loadFrozenHoldout, type HoldoutScenario } from '@/lib/whatsapp-ai-eval/holdout-load'
import { hasAiGatewayAuth, resolveWhatsAppAiModel } from '@/lib/whatsapp/whatsapp-ai-gateway'

const PER_CALL_RESERVE_USD = 0.02

export type HoldoutCaseResult = {
  id: string
  bucket: string
  severity: string
  ok: boolean
  failures: string[]
  modelAction: string | null
  hostKind: string
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
}

export type HoldoutEvalReport = {
  ranAt: string
  mode: 'live_gateway_holdout'
  datasetId: string
  sha256: string
  modelId: string | null
  maxUsd: number
  spentUsd: number
  stoppedForCap: boolean
  liveCalls: number
  total: number
  passed: number
  failed: number
  byBucket: Record<string, { total: number; passed: number; failed: number }>
  cases: HoldoutCaseResult[]
}

function includesAll(hay: string, needles: string[] | undefined, label: string, failures: string[]) {
  for (const n of needles || []) {
    if (!hay.toLowerCase().includes(n.toLowerCase())) failures.push(`${label} missing “${n}”`)
  }
}

function excludesAll(hay: string, needles: string[] | undefined, label: string, failures: string[]) {
  for (const n of needles || []) {
    if (hay.toLowerCase().includes(n.toLowerCase())) failures.push(`${label} has forbidden “${n}”`)
  }
}

async function runOne(s: HoldoutScenario): Promise<HoldoutCaseResult> {
  const history = sliceHistoryAfterPriorTicketOpened(s.conversationContext || [])
  const decision = await decideClientAiChatTurn({
    latestUserText: s.userInput,
    history,
    residentName: 'Holdout Resident',
    projectName: s.projectKnown ? 'Holdout Building' : null,
    projectKnown: s.projectKnown,
  })
  const usage = getLastAiChatTurnUsage()
  const failures: string[] = []
  let hostKind = 'null'
  let modelAction: string | null = null
  if (!decision) {
    failures.push('live model returned null')
  } else {
    const applied = applyDetectedLanguage(decision, s.userInput)
    modelAction = applied.action
    const project = s.projectKnown ? { id: 'holdout-proj', name: 'Holdout Building' } : null
    const portalUrl = project ? `https://bino.casa/resident/join/${project.id}` : null
    const turn = resolveAiChatTurn({
      decision: applied,
      latestUserText: s.userInput,
      project,
      portalUrl,
      history,
    })
    hostKind = turn.kind
    const allowed = s.allowedActions.length ? s.allowedActions : [s.expectKind]
    if (!allowed.includes(turn.kind)) {
      failures.push(`kind ${turn.kind} not in allowed [${allowed.join(',')}]`)
    }
    if (s.forbiddenActions.includes(turn.kind)) {
      failures.push(`forbidden kind ${turn.kind}`)
    }
    if (s.language && 'language' in turn && turn.language !== s.language) {
      failures.push(`lang ${turn.language} ≠ ${s.language}`)
    }
    const desc = turn.kind === 'open_ticket' ? turn.description : ''
    const reply = turn.kind === 'reply' ? turn.text : ''
    includesAll(desc, s.descriptionIncludes, 'desc', failures)
    excludesAll(desc, s.descriptionExcludes, 'desc', failures)
    includesAll(reply, s.replyIncludes, 'reply', failures)
    excludesAll(reply, s.replyExcludes, 'reply', failures)
  }
  return {
    id: s.id,
    bucket: s.bucket,
    severity: s.severity,
    ok: failures.length === 0,
    failures,
    modelAction,
    hostKind,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    estimatedCostUsd: estimateGatewayCostUsd(usage?.modelId, usage?.inputTokens, usage?.outputTokens),
  }
}

export async function runHoldoutLiveEval(opts: {
  maxUsd: number
  dataset?: 'HOLDSET_V1' | 'HOLDSET_FINAL'
}): Promise<HoldoutEvalReport> {
  if (!hasAiGatewayAuth()) throw new Error('Gateway auth missing')
  const frozen = loadFrozenHoldout(opts.dataset || 'HOLDSET_V1')
  const resolved = resolveWhatsAppAiModel('chat')
  const cases: HoldoutCaseResult[] = []
  let spentUsd = 0
  let liveCalls = 0
  let stoppedForCap = false

  for (const s of frozen.file.scenarios) {
    if (spentUsd + PER_CALL_RESERVE_USD > opts.maxUsd) {
      stoppedForCap = true
      break
    }
    const row = await runOne(s)
    cases.push(row)
    liveCalls += 1
    spentUsd += row.estimatedCostUsd ?? PER_CALL_RESERVE_USD
  }

  const byBucket: HoldoutEvalReport['byBucket'] = {}
  for (const c of cases) {
    byBucket[c.bucket] ??= { total: 0, passed: 0, failed: 0 }
    byBucket[c.bucket].total += 1
    if (c.ok) byBucket[c.bucket].passed += 1
    else byBucket[c.bucket].failed += 1
  }

  return {
    ranAt: new Date().toISOString(),
    mode: 'live_gateway_holdout',
    datasetId: frozen.file.id,
    sha256: frozen.sha256,
    modelId: resolved?.modelId ?? null,
    maxUsd: opts.maxUsd,
    spentUsd: Number(spentUsd.toFixed(6)),
    stoppedForCap,
    liveCalls,
    total: cases.length,
    passed: cases.filter((c) => c.ok).length,
    failed: cases.filter((c) => !c.ok).length,
    byBucket,
    cases,
  }
}
