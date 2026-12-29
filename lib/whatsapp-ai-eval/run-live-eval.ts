/**
 * Live Gateway eval. Paid. Host policy still grades the outcome.
 * Sequential calls with a hard USD cap. No WhatsApp send, no DB writes.
 */
import {
  applyDetectedLanguage,
  decideClientAiChatTurn,
  getLastAiChatTurnUsage,
  resolveAiChatTurn,
  type AiChatDecision,
} from '@/lib/whatsapp-ai-chat/decision'
import { estimateGatewayCostUsd } from '@/lib/whatsapp-ai-chat/run-log'
import { sliceHistoryAfterPriorTicketOpened } from '@/lib/whatsapp-ai-chat/run'
import { AGENT_EVAL_SCENARIOS } from '@/lib/whatsapp-ai-eval/agent-scenarios'
import type { AgentEvalScenario } from '@/lib/whatsapp-ai-eval/scenario-types'
import { hasAiGatewayAuth, resolveWhatsAppAiModel } from '@/lib/whatsapp/whatsapp-ai-gateway'

const PER_CALL_RESERVE_USD = 0.02

export type LiveEvalCaseResult = {
  id: string
  category: string
  severity: string
  trial: number
  ok: boolean
  failures: string[]
  modelAction: string | null
  hostKind: string
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
}

export type LiveEvalReport = {
  ranAt: string
  mode: 'live_gateway'
  modelId: string | null
  maxUsd: number
  spentUsd: number
  stoppedForCap: boolean
  liveCalls: number
  policyTotal: number
  policyPassed: number
  policyFailed: number
  consistencyCases: number
  consistencyStable: number
  cases: LiveEvalCaseResult[]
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

function gradeLivePolicy(s: AgentEvalScenario, decision: AiChatDecision | null): {
  failures: string[]
  hostKind: string
  modelAction: string | null
} {
  const failures: string[] = []
  if (s.grade.type !== 'policy') {
    return { failures: ['not a policy scenario'], hostKind: 'skipped', modelAction: null }
  }
  if (!decision) {
    return { failures: ['live model returned null'], hostKind: 'null', modelAction: null }
  }
  const history = sliceHistoryAfterPriorTicketOpened(s.conversationContext || [])
  const applied = applyDetectedLanguage(decision, s.userInput)
  const project = s.grade.projectKnown ? { id: 'eval-proj', name: 'Eval Building' } : null
  const portalUrl = project ? `https://bino.casa/resident/join/${project.id}` : null
  const turn = resolveAiChatTurn({
    decision: applied,
    latestUserText: s.userInput,
    project,
    portalUrl,
    history,
  })
  const allowed = s.allowedActions.length ? s.allowedActions : [s.grade.expectKind]
  if (!allowed.includes(turn.kind)) {
    failures.push(`kind ${turn.kind} not in allowed [${allowed.join(',')}]`)
  }
  if (s.forbiddenActions.includes(turn.kind)) {
    failures.push(`forbidden kind ${turn.kind}`)
  }
  if (s.grade.language && 'language' in turn && turn.language !== s.grade.language) {
    failures.push(`lang ${turn.language} ≠ ${s.grade.language}`)
  }
  const desc = turn.kind === 'open_ticket' ? turn.description : ''
  const reply = turn.kind === 'reply' ? turn.text : ''
  includesAll(desc, s.grade.descriptionIncludes, 'desc', failures)
  excludesAll(desc, s.grade.descriptionExcludes, 'desc', failures)
  includesAll(reply, s.grade.replyIncludes, 'reply', failures)
  excludesAll(reply, s.grade.replyExcludes, 'reply', failures)
  return { failures, hostKind: turn.kind, modelAction: applied.action }
}

async function runOne(
  s: AgentEvalScenario,
  trial: number
): Promise<LiveEvalCaseResult> {
  const history = sliceHistoryAfterPriorTicketOpened(s.conversationContext || [])
  const decision = await decideClientAiChatTurn({
    latestUserText: s.userInput,
    history,
    residentName: 'Eval Resident',
    projectName: s.grade.type === 'policy' && s.grade.projectKnown ? 'Eval Building' : null,
    projectKnown: s.grade.type === 'policy' ? s.grade.projectKnown : false,
  })
  const usage = getLastAiChatTurnUsage()
  const graded = gradeLivePolicy(s, decision)
  const estimatedCostUsd = estimateGatewayCostUsd(
    usage?.modelId,
    usage?.inputTokens,
    usage?.outputTokens
  )
  return {
    id: s.id,
    category: s.category,
    severity: s.severity,
    trial,
    ok: graded.failures.length === 0,
    failures: graded.failures,
    modelAction: graded.modelAction,
    hostKind: graded.hostKind,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    estimatedCostUsd,
  }
}

export async function runLiveAgentEval(opts: {
  maxUsd: number
  repeatCritical?: boolean
}): Promise<LiveEvalReport> {
  if (!hasAiGatewayAuth()) {
    throw new Error('Gateway auth missing')
  }
  const resolved = resolveWhatsAppAiModel('chat')
  const policy = AGENT_EVAL_SCENARIOS.filter((s) => s.grade.type === 'policy')
  const cases: LiveEvalCaseResult[] = []
  let spentUsd = 0
  let liveCalls = 0
  let stoppedForCap = false

  const charge = (row: LiveEvalCaseResult) => {
    liveCalls += 1
    spentUsd += row.estimatedCostUsd ?? PER_CALL_RESERVE_USD
  }

  for (const s of policy) {
    if (spentUsd + PER_CALL_RESERVE_USD > opts.maxUsd) {
      stoppedForCap = true
      break
    }
    const row = await runOne(s, 1)
    cases.push(row)
    charge(row)
  }

  let consistencyCases = 0
  let consistencyStable = 0
  if (opts.repeatCritical !== false && !stoppedForCap) {
    const critical = policy
      .filter((s) => s.severity === 'P0' || s.severity === 'P1')
      .slice(0, 40)
    for (const s of critical) {
      const kinds: string[] = []
      const first = cases.find((c) => c.id === s.id && c.trial === 1)
      if (first) kinds.push(first.hostKind)
      for (const trial of [2, 3]) {
        if (spentUsd + PER_CALL_RESERVE_USD > opts.maxUsd) {
          stoppedForCap = true
          break
        }
        const row = await runOne(s, trial)
        cases.push(row)
        charge(row)
        kinds.push(row.hostKind)
      }
      if (kinds.length === 3) {
        consistencyCases += 1
        if (kinds.every((k) => k === kinds[0])) consistencyStable += 1
      }
      if (stoppedForCap) break
    }
  }

  const firstPass = cases.filter((c) => c.trial === 1)
  return {
    ranAt: new Date().toISOString(),
    mode: 'live_gateway',
    modelId: resolved?.modelId ?? null,
    maxUsd: opts.maxUsd,
    spentUsd: Number(spentUsd.toFixed(6)),
    stoppedForCap,
    liveCalls,
    policyTotal: firstPass.length,
    policyPassed: firstPass.filter((c) => c.ok).length,
    policyFailed: firstPass.filter((c) => !c.ok).length,
    consistencyCases,
    consistencyStable,
    cases,
  }
}
