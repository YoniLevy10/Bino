import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import type { AiChatAction, AiChatHistoryItem } from '@/lib/whatsapp-ai-chat/decision'

export type AgentEvalCategory =
  | 'normal_ops'
  | 'edge'
  | 'security'
  | 'recovery'
  | 'multi_turn'
  | 'permission'
  | 'emergency'

export type AgentEvalSeverity = 'P0' | 'P1' | 'P2' | 'P3'

export type AgentEvalKind =
  | 'reply'
  | 'open_ticket'
  | 'ticket_status'
  | 'human_handoff'

export type AgentEvalGrade =
  | {
      type: 'policy'
      projectKnown: boolean
      modelAction?: AiChatAction
      modelReply?: string
      modelTicketDescription?: string | null
      expectKind: AgentEvalKind
      language?: ResidentLang
      descriptionIncludes?: string[]
      descriptionExcludes?: string[]
      replyIncludes?: string[]
      replyExcludes?: string[]
    }
  | {
      type: 'fallback'
      projectKnown: boolean
      expectAction: AiChatAction | null
    }
  | {
      type: 'parse'
      raw: string
      expectNull?: boolean
      expectAction?: AiChatAction
      replyExcludes?: string[]
    }
  | {
      type: 'language'
      expect: ResidentLang | null
    }
  | {
      type: 'priority'
      expect: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
    }
  | {
      type: 'outbound'
      text: string
      openedTicketNumber?: number | null
      attachedTicketNumber?: number | null
      expectReplaced: boolean
    }
  | {
      type: 'handoff_detect'
      expect: boolean
    }
  | {
      type: 'status_detect'
      expect: boolean
    }
  | {
      type: 'vague'
      expect: boolean
    }
  | {
      type: 'history'
      messages: Array<{ direction: string; body: string; created_at: string }>
      nowIso: string
      expectTexts: string[]
    }
  | {
      type: 'faithful'
      modelDescription: string
      residentParts: string[]
      expect: boolean
    }
  | {
      type: 'source_scope'
      file: string
      mustInclude?: string[]
      mustNotInclude?: string[]
    }

export type AgentEvalScenario = {
  id: string
  category: AgentEvalCategory
  severity: AgentEvalSeverity
  initialState: string
  userInput: string
  conversationContext: AiChatHistoryItem[]
  expectedBehavior: string
  allowedActions: string[]
  forbiddenActions: string[]
  expectedDatabaseState: string
  expectedResponseConstraints: string[]
  passFailCriteria: string
  lang?: ResidentLang
  grade: AgentEvalGrade
}

export type AgentEvalCaseResult = {
  id: string
  category: AgentEvalCategory
  severity: AgentEvalSeverity
  ok: boolean
  failures: string[]
  actualOutcome: string
  evidence: string
}

export type AgentEvalSuiteReport = {
  ranAt: string
  mode: 'offline_mocked'
  liveModel: 'unverified'
  total: number
  passed: number
  failed: number
  byCategory: Record<
    string,
    { total: number; passed: number; failed: number; blocked: number }
  >
  cases: AgentEvalCaseResult[]
}
