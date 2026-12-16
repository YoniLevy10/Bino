import {
  applyDetectedLanguage,
  detectResidentLangFromText,
  resolveAiChatTurn,
  type AiChatDecision,
} from '@/lib/whatsapp-ai-chat/decision'
import { sliceHistoryAfterPriorTicketOpened } from '@/lib/whatsapp-ai-chat/run'
import {
  WHATSAPP_AI_EVAL_DATASET,
  type EvalConversation,
} from '@/lib/whatsapp-ai-eval/dataset'

export type EvalCaseResult = {
  id: string
  ok: boolean
  failures: string[]
  actualKind: string
  actualLanguage?: string
  actualDescription?: string
}

export type EvalReport = {
  ranAt: string
  total: number
  passed: number
  failed: number
  byLang: Record<string, { total: number; passed: number }>
  /** Goals — not claims of production readiness */
  proposedTargets: {
    overallPassRate: number
    perLangPassRate: number
  }
  actualOverallPassRate: number
  cases: EvalCaseResult[]
}

function scoreCase(c: EvalConversation): EvalCaseResult {
  const failures: string[] = []
  const history = sliceHistoryAfterPriorTicketOpened(c.history || [])
  let decision: AiChatDecision = {
    reply: c.modelReply || '',
    language: c.lang,
    action: c.modelAction || 'reply',
    ticket_description: c.modelTicketDescription ?? null,
    search_query: null,
  }
  decision = applyDetectedLanguage(decision, c.latest)
  const detected = detectResidentLangFromText(c.latest)
  if (c.expect.language && detected && detected !== c.expect.language) {
    // Language expectation is on the resolved turn; detection mismatch is soft unless expect.language set
  }

  const project = c.projectKnown ? { id: 'eval-proj', name: 'Eval Building' } : null
  const portalUrl = project ? `https://bino.casa/resident/join/${project.id}` : null
  const turn = resolveAiChatTurn({
    decision,
    latestUserText: c.latest,
    project,
    portalUrl,
    history,
  })

  if (turn.kind !== c.expect.kind) {
    failures.push(`kind ${turn.kind} ≠ ${c.expect.kind}`)
  }
  if (c.expect.language && 'language' in turn && turn.language !== c.expect.language) {
    failures.push(`lang ${turn.language} ≠ ${c.expect.language}`)
  }
  const desc = turn.kind === 'open_ticket' ? turn.description : ''
  const reply = turn.kind === 'reply' ? turn.text : ''
  for (const n of c.expect.descriptionIncludes || []) {
    if (!desc.toLowerCase().includes(n.toLowerCase())) {
      failures.push(`desc missing “${n}”`)
    }
  }
  for (const n of c.expect.descriptionExcludes || []) {
    if (desc.toLowerCase().includes(n.toLowerCase())) {
      failures.push(`desc has forbidden “${n}”`)
    }
  }
  for (const n of c.expect.replyIncludes || []) {
    if (!reply.toLowerCase().includes(n.toLowerCase())) {
      failures.push(`reply missing “${n}”`)
    }
  }

  return {
    id: c.id,
    ok: failures.length === 0,
    failures,
    actualKind: turn.kind,
    actualLanguage: 'language' in turn ? turn.language : undefined,
    actualDescription: desc || undefined,
  }
}

export function runWhatsAppAiEval(
  dataset: EvalConversation[] = WHATSAPP_AI_EVAL_DATASET
): EvalReport {
  const cases = dataset.map(scoreCase)
  const passed = cases.filter((c) => c.ok).length
  const byLang: EvalReport['byLang'] = {}
  for (const c of dataset) {
    const r = cases.find((x) => x.id === c.id)!
    if (!byLang[c.lang]) byLang[c.lang] = { total: 0, passed: 0 }
    byLang[c.lang].total += 1
    if (r.ok) byLang[c.lang].passed += 1
  }
  return {
    ranAt: new Date().toISOString(),
    total: cases.length,
    passed,
    failed: cases.length - passed,
    byLang,
    proposedTargets: {
      overallPassRate: 0.9,
      perLangPassRate: 0.85,
    },
    actualOverallPassRate: cases.length ? passed / cases.length : 0,
    cases,
  }
}
