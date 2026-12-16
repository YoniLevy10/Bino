import type { AiChatDecision, AiChatHistoryItem } from '@/lib/whatsapp-ai-chat/decision'
import type { ClientAiChatResult } from '@/lib/whatsapp-ai-chat/run'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'

export type LabResidentMode = 'known' | 'unknown'

export type LabSimulatedTicket = {
  id: string
  description: string
  language: ResidentLang
  projectId: string
  createdAt: string
}

export type LabTurnTrace = {
  at: string
  userText: string
  modelDecision: AiChatDecision | null
  serverResult: ClientAiChatResult
  botReplies: string[]
  latencyMs: number
  sessionState: LabSessionSnapshot
}

export type LabSessionSnapshot = {
  history: AiChatHistoryItem[]
  projectId: string | null
  projectName: string | null
  residentName: string | null
  registerState: string | null
  tickets: LabSimulatedTicket[]
  handoffs: number
}

export type LabScenarioExpectation = {
  /** Final server result kind after last turn */
  finalKind?: ClientAiChatResult['kind']
  /** Substring(s) that must appear in some bot reply */
  replyIncludes?: string[]
  /** Ticket description must match */
  ticketDescriptionIncludes?: string[]
  /** Must NOT invent */
  ticketDescriptionExcludes?: string[]
  language?: ResidentLang
  mustAskName?: boolean
  mustHandoff?: boolean
}

export type LabScenario = {
  id: string
  title: string
  language: ResidentLang
  residentMode: LabResidentMode
  projectKnown: boolean
  turns: string[]
  expect: LabScenarioExpectation
}

export type LabExportPayload = {
  exportedAt: string
  scenarioId: string | null
  config: {
    residentMode: LabResidentMode
    language: ResidentLang
    projectKnown: boolean
    simulateModelFailure: boolean
    simulateMetaFailure: boolean
  }
  turns: LabTurnTrace[]
  session: LabSessionSnapshot
}
