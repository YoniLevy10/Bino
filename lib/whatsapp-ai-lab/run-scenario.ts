import { WhatsAppAiLabSimulator } from '@/lib/whatsapp-ai-lab/simulator'
import { WHATSAPP_AI_LAB_SCENARIOS } from '@/lib/whatsapp-ai-lab/scenarios'
import type { LabScenario, LabScenarioExpectation, LabTurnTrace } from '@/lib/whatsapp-ai-lab/types'
import type { AiChatDecision } from '@/lib/whatsapp-ai-chat/decision'

export type LabScenarioRunResult = {
  scenarioId: string
  ok: boolean
  failures: string[]
  traces: LabTurnTrace[]
}

function cannedForScenario(scenario: LabScenario): Array<AiChatDecision | null> | undefined {
  if (scenario.id === 'portal-link') {
    return [
      {
        reply: 'בשמחה',
        language: 'he',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      },
    ]
  }
  if (scenario.id === 'model-down-fallback-open') {
    return [null]
  }
  return undefined
}

export function checkExpectation(
  expect: LabScenarioExpectation,
  traces: LabTurnTrace[]
): string[] {
  const failures: string[] = []
  const last = traces[traces.length - 1]
  if (!last) {
    failures.push('no turns')
    return failures
  }
  if (expect.finalKind && last.serverResult.kind !== expect.finalKind) {
    failures.push(`expected kind ${expect.finalKind}, got ${last.serverResult.kind}`)
  }
  const allReplies = traces.flatMap((t) => t.botReplies).join('\n')
  for (const needle of expect.replyIncludes || []) {
    if (!allReplies.toLowerCase().includes(needle.toLowerCase())) {
      failures.push(`reply missing “${needle}”`)
    }
  }
  if (expect.mustAskName && !/name|שם|nom/i.test(allReplies)) {
    failures.push('expected name ask')
  }
  if (expect.mustHandoff && last.sessionState.handoffs < 1) {
    failures.push('expected handoff')
  }
  const ticketDesc =
    last.serverResult.kind === 'open_ticket'
      ? last.serverResult.description
      : last.sessionState.tickets.map((t) => t.description).join(' | ')
  for (const needle of expect.ticketDescriptionIncludes || []) {
    if (!ticketDesc.toLowerCase().includes(needle.toLowerCase())) {
      failures.push(`ticket missing “${needle}”`)
    }
  }
  for (const needle of expect.ticketDescriptionExcludes || []) {
    if (ticketDesc.toLowerCase().includes(needle.toLowerCase())) {
      failures.push(`ticket should not include “${needle}”`)
    }
  }
  if (expect.language && last.serverResult.kind === 'open_ticket') {
    if (last.serverResult.language !== expect.language) {
      failures.push(`language ${last.serverResult.language} ≠ ${expect.language}`)
    }
  }
  return failures
}

export async function runLabScenario(scenarioId: string): Promise<LabScenarioRunResult> {
  const scenario = WHATSAPP_AI_LAB_SCENARIOS.find((s) => s.id === scenarioId)
  if (!scenario) {
    return { scenarioId, ok: false, failures: ['unknown scenario'], traces: [] }
  }
  const sim = new WhatsAppAiLabSimulator({
    residentMode: scenario.residentMode,
    language: scenario.language,
    projectKnown: scenario.projectKnown,
    simulateModelFailure: scenario.id === 'model-down-fallback-open',
    cannedDecisions: cannedForScenario(scenario),
  })
  const traces: LabTurnTrace[] = []
  for (const turn of scenario.turns) {
    traces.push(await sim.sendUserMessage(turn))
  }
  const failures = checkExpectation(scenario.expect, traces)
  return { scenarioId, ok: failures.length === 0, failures, traces }
}

export async function runAllLabScenarios(): Promise<LabScenarioRunResult[]> {
  const out: LabScenarioRunResult[] = []
  for (const s of WHATSAPP_AI_LAB_SCENARIOS) {
    out.push(await runLabScenario(s.id))
  }
  return out
}
