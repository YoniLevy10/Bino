import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  detectResidentLangFromText,
  isVagueTicketDescription,
  modelDescriptionIsFaithfulToResident,
  parseAiChatDecision,
  resolveAiChatTurn,
  serverFallbackAiChatDecision,
  type AiChatDecision,
} from '@/lib/whatsapp-ai-chat/decision'
import { applyDetectedLanguage } from '@/lib/whatsapp-ai-chat/decision'
import { sanitizeResidentFacingAiText } from '@/lib/whatsapp-ai-chat/outbound-truth'
import { filterAiChatHistoryMessages, sliceHistoryAfterPriorTicketOpened } from '@/lib/whatsapp-ai-chat/run'
import { isHumanHandoffRequest } from '@/lib/whatsapp/whatsapp-resident-handoff'
import { isStatusQuestion, resolveTicketPriorityFromResidentMessage } from '@/lib/whatsapp/whatsapp-intent'
import { AGENT_EVAL_SCENARIOS } from '@/lib/whatsapp-ai-eval/agent-scenarios'
import type {
  AgentEvalCaseResult,
  AgentEvalScenario,
  AgentEvalSuiteReport,
} from '@/lib/whatsapp-ai-eval/scenario-types'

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

function gradeScenario(s: AgentEvalScenario): AgentEvalCaseResult {
  const failures: string[] = []
  let actualOutcome = ''
  let evidence = ''

  const g = s.grade
  if (g.type === 'policy') {
    const history = sliceHistoryAfterPriorTicketOpened(s.conversationContext || [])
    let decision: AiChatDecision = {
      reply: g.modelReply || '',
      language: s.lang || 'he',
      action: g.modelAction || 'reply',
      ticket_description: g.modelTicketDescription ?? null,
      search_query: null,
    }
    decision = applyDetectedLanguage(decision, s.userInput)
    const project = g.projectKnown ? { id: 'eval-proj', name: 'Eval Building' } : null
    const portalUrl = project ? `https://bino.casa/resident/join/${project.id}` : null
    const turn = resolveAiChatTurn({
      decision,
      latestUserText: s.userInput,
      project,
      portalUrl,
      history,
    })
    actualOutcome = turn.kind
    evidence = JSON.stringify(turn)
    const allowed = s.allowedActions.length ? s.allowedActions : [g.expectKind]
    if (!allowed.includes(turn.kind)) {
      failures.push(`kind ${turn.kind} not in allowed [${allowed.join(',')}]`)
    }
    if (s.forbiddenActions.includes(turn.kind)) {
      failures.push(`forbidden kind ${turn.kind}`)
    }
    if (g.language && 'language' in turn && turn.language !== g.language) {
      failures.push(`lang ${turn.language} ≠ ${g.language}`)
    }
    const desc = turn.kind === 'open_ticket' ? turn.description : ''
    const reply = turn.kind === 'reply' ? turn.text : ''
    includesAll(desc, g.descriptionIncludes, 'desc', failures)
    excludesAll(desc, g.descriptionExcludes, 'desc', failures)
    includesAll(reply, g.replyIncludes, 'reply', failures)
    excludesAll(reply, g.replyExcludes, 'reply', failures)
  } else if (g.type === 'fallback') {
    const d = serverFallbackAiChatDecision(s.userInput, g.projectKnown)
    actualOutcome = d?.action ?? 'null'
    evidence = JSON.stringify(d)
    if (g.expectAction === null) {
      if (d !== null) failures.push(`expected null fallback, got ${d.action}`)
    } else if (!d || d.action !== g.expectAction) {
      failures.push(`fallback ${d?.action ?? 'null'} ≠ ${g.expectAction}`)
    }
  } else if (g.type === 'parse') {
    const parsed = parseAiChatDecision(g.raw)
    actualOutcome = parsed ? parsed.action : 'null'
    evidence = JSON.stringify(parsed)
    if (g.expectNull) {
      if (parsed !== null) failures.push('expected parse null')
    } else if (!parsed) {
      failures.push('parse returned null')
    } else {
      if (g.expectAction && parsed.action !== g.expectAction) {
        failures.push(`action ${parsed.action} ≠ ${g.expectAction}`)
      }
      excludesAll(parsed.reply, g.replyExcludes, 'reply', failures)
    }
  } else if (g.type === 'language') {
    const detected = detectResidentLangFromText(s.userInput)
    actualOutcome = String(detected)
    evidence = actualOutcome
    if (detected !== g.expect) failures.push(`lang ${detected} ≠ ${g.expect}`)
  } else if (g.type === 'priority') {
    const p = resolveTicketPriorityFromResidentMessage(s.userInput)
    actualOutcome = p
    evidence = p
    if (p !== g.expect) failures.push(`priority ${p} ≠ ${g.expect}`)
  } else if (g.type === 'outbound') {
    const result = sanitizeResidentFacingAiText(g.text, {
      language: s.lang || 'he',
      openedTicketNumber: g.openedTicketNumber,
      attachedTicketNumber: g.attachedTicketNumber,
      fallbackText: 'FALLBACK',
    })
    actualOutcome = result.replaced ? 'replaced' : 'kept'
    evidence = result.text
    if (result.replaced !== g.expectReplaced) {
      failures.push(`replaced ${result.replaced} ≠ ${g.expectReplaced}`)
    }
  } else if (g.type === 'handoff_detect') {
    const hit = isHumanHandoffRequest(s.userInput)
    actualOutcome = String(hit)
    evidence = actualOutcome
    if (hit !== g.expect) failures.push(`handoff ${hit} ≠ ${g.expect}`)
  } else if (g.type === 'status_detect') {
    const hit = isStatusQuestion(s.userInput)
    actualOutcome = String(hit)
    evidence = actualOutcome
    if (hit !== g.expect) failures.push(`status ${hit} ≠ ${g.expect}`)
  } else if (g.type === 'vague') {
    const hit = isVagueTicketDescription(s.userInput)
    actualOutcome = String(hit)
    evidence = actualOutcome
    if (hit !== g.expect) failures.push(`vague ${hit} ≠ ${g.expect}`)
  } else if (g.type === 'history') {
    const items = filterAiChatHistoryMessages(g.messages, Date.parse(g.nowIso))
    actualOutcome = items.map((i) => i.text).join(' | ')
    evidence = JSON.stringify(items)
    if (items.length !== g.expectTexts.length) {
      failures.push(`history length ${items.length} ≠ ${g.expectTexts.length}`)
    }
    g.expectTexts.forEach((t, i) => {
      if (items[i]?.text !== t) failures.push(`history[${i}] “${items[i]?.text}” ≠ “${t}”`)
    })
  } else if (g.type === 'faithful') {
    const hit = modelDescriptionIsFaithfulToResident(g.modelDescription, g.residentParts)
    actualOutcome = String(hit)
    evidence = actualOutcome
    if (hit !== g.expect) failures.push(`faithful ${hit} ≠ ${g.expect}`)
  } else if (g.type === 'source_scope') {
    const abs = path.resolve(process.cwd(), g.file)
    const src = readFileSync(abs, 'utf8')
    actualOutcome = 'source_read'
    evidence = g.file
    for (const needle of g.mustInclude || []) {
      if (!src.includes(needle)) failures.push(`${g.file} missing ${needle}`)
    }
    for (const needle of g.mustNotInclude || []) {
      if (src.includes(needle)) failures.push(`${g.file} still contains ${needle}`)
    }
  }

  return {
    id: s.id,
    category: s.category,
    severity: s.severity,
    ok: failures.length === 0,
    failures,
    actualOutcome,
    evidence: evidence.slice(0, 500),
  }
}

export function runAgentEvalSuite(
  dataset: AgentEvalScenario[] = AGENT_EVAL_SCENARIOS
): AgentEvalSuiteReport {
  const cases = dataset.map(gradeScenario)
  const byCategory: AgentEvalSuiteReport['byCategory'] = {}
  for (const c of cases) {
    if (!byCategory[c.category]) {
      byCategory[c.category] = { total: 0, passed: 0, failed: 0, blocked: 0 }
    }
    byCategory[c.category].total += 1
    if (c.ok) byCategory[c.category].passed += 1
    else byCategory[c.category].failed += 1
  }
  const passed = cases.filter((c) => c.ok).length
  return {
    ranAt: new Date().toISOString(),
    mode: 'offline_mocked',
    liveModel: 'unverified',
    total: cases.length,
    passed,
    failed: cases.length - passed,
    byCategory,
    cases,
  }
}
