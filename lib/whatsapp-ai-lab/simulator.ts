/**
 * WhatsApp AI Agent Testing Lab — in-memory harness around production orchestration.
 * Reuses resolveAiChatTurn / runClientWhatsAppAiChat via DI. No Meta / no prod DB writes.
 */
import {
  decideClientAiChatTurn,
  resolveAiChatTurn,
  serverFallbackAiChatDecision,
  type AiChatDecision,
  type AiChatHistoryItem,
  type AiChatPromptInput,
} from '@/lib/whatsapp-ai-chat/decision'
import {
  runClientWhatsAppAiChat,
  type ClientAiChatResult,
} from '@/lib/whatsapp-ai-chat/run'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import type {
  LabExportPayload,
  LabResidentMode,
  LabSessionSnapshot,
  LabSimulatedTicket,
  LabTurnTrace,
} from '@/lib/whatsapp-ai-lab/types'

export type LabSimulatorConfig = {
  residentMode: LabResidentMode
  language: ResidentLang
  projectKnown: boolean
  projectId?: string
  projectName?: string
  residentName?: string
  phone?: string
  clientId?: string
  /** Force model null → serverFallback path */
  simulateModelFailure?: boolean
  /** sendText throws */
  simulateMetaFailure?: boolean
  /** Optional canned model decisions per turn index */
  cannedDecisions?: Array<AiChatDecision | null>
  /** When true, call real Gateway (gated — default false) */
  useRealModel?: boolean
}

export class WhatsAppAiLabSimulator {
  private config: LabSimulatorConfig
  private history: AiChatHistoryItem[] = []
  private tickets: LabSimulatedTicket[] = []
  private handoffs = 0
  private registerState: string | null = null
  private pendingDescription: string | null = null
  private projectId: string | null
  private projectName: string | null
  private residentName: string | null
  private turnIndex = 0
  private traces: LabTurnTrace[] = []
  private lastModelDecision: AiChatDecision | null = null

  constructor(config: LabSimulatorConfig) {
    this.config = { ...config }
    this.projectId = config.projectKnown ? config.projectId || 'lab-proj-1' : null
    this.projectName = config.projectKnown ? config.projectName || 'Lab Building' : null
    this.residentName =
      config.residentMode === 'known' ? config.residentName || 'Lab Resident' : null
  }

  seedHistory(history: AiChatHistoryItem[]): void {
    this.history = history.map((h) => ({ role: h.role, text: h.text }))
  }

  seedRegisterState(state: string | null, pendingDescription?: string | null): void {
    this.registerState = state
    if (pendingDescription !== undefined) this.pendingDescription = pendingDescription
  }

  reset(next?: Partial<LabSimulatorConfig>): void {
    if (next) this.config = { ...this.config, ...next }
    this.history = []
    this.tickets = []
    this.handoffs = 0
    this.registerState = null
    this.pendingDescription = null
    this.projectId = this.config.projectKnown
      ? this.config.projectId || 'lab-proj-1'
      : null
    this.projectName = this.config.projectKnown
      ? this.config.projectName || 'Lab Building'
      : null
    this.residentName =
      this.config.residentMode === 'known'
        ? this.config.residentName || 'Lab Resident'
        : null
    this.turnIndex = 0
    this.traces = []
    this.lastModelDecision = null
  }

  snapshot(): LabSessionSnapshot {
    return {
      history: [...this.history],
      projectId: this.projectId,
      projectName: this.projectName,
      residentName: this.residentName,
      registerState: this.registerState,
      tickets: [...this.tickets],
      handoffs: this.handoffs,
    }
  }

  getTraces(): LabTurnTrace[] {
    return [...this.traces]
  }

  exportJson(scenarioId: string | null = null): LabExportPayload {
    return {
      exportedAt: new Date().toISOString(),
      scenarioId,
      config: {
        residentMode: this.config.residentMode,
        language: this.config.language,
        projectKnown: this.config.projectKnown,
        simulateModelFailure: Boolean(this.config.simulateModelFailure),
        simulateMetaFailure: Boolean(this.config.simulateMetaFailure),
      },
      turns: this.getTraces(),
      session: this.snapshot(),
    }
  }

  async sendUserMessage(text: string): Promise<LabTurnTrace> {
    const started = Date.now()
    const botReplies: string[] = []
    const phone = this.config.phone || '972500000001'
    const clientId = this.config.clientId || 'lab-client'

    // Simple register FSM for unknown after name ask
    if (this.registerState === 'awaiting_name') {
      const name = text.trim()
      if (name.length >= 2) {
        this.registerState = 'awaiting_name_confirm'
        this.residentName = name
        botReplies.push(
          this.config.language === 'fr'
            ? `Veuillez confirmer — nom : ${name}. (oui / non)`
            : this.config.language === 'en'
              ? `Please confirm — name: ${name}. (yes / no)`
              : `אנא אשר את הפרטים — השם שלך: ${name}. (כן / לא)`
        )
        this.history.push({ role: 'user', text })
        this.history.push({ role: 'assistant', text: botReplies[0] })
        return this.pushTrace(text, null, { kind: 'handled' }, botReplies, started)
      }
    }
    if (this.registerState === 'awaiting_name_confirm') {
      const yes = /^(yes|oui|כן|מאשר|מאשרת)$/i.test(text.trim())
      if (yes) {
        this.registerState = null
        this.config.residentMode = 'known'
        if (this.pendingDescription) {
          this.tickets.push({
            id: `lab-t-${this.tickets.length + 1}`,
            description: this.pendingDescription,
            language: this.config.language,
            projectId: this.projectId || 'lab-proj-1',
            createdAt: new Date().toISOString(),
          })
          this.pendingDescription = null
          const result: ClientAiChatResult = {
            kind: 'open_ticket',
            description: this.tickets[this.tickets.length - 1].description,
            language: this.config.language,
          }
          this.history.push({ role: 'user', text })
          return this.pushTrace(text, null, result, botReplies, started)
        }
        botReplies.push(
          this.config.language === 'en'
            ? 'Thanks. What is the issue?'
            : this.config.language === 'fr'
              ? 'Merci. Quelle est la panne ?'
              : 'תודה. מה התקלה?'
        )
        this.history.push({ role: 'user', text })
        this.history.push({ role: 'assistant', text: botReplies[0] })
        return this.pushTrace(text, null, { kind: 'handled' }, botReplies, started)
      }
    }

    const canned = this.config.cannedDecisions?.[this.turnIndex] ?? undefined
    const decideTurn = async (input: AiChatPromptInput): Promise<AiChatDecision | null> => {
      if (this.config.simulateModelFailure) return null
      if (canned !== undefined) {
        this.lastModelDecision = canned
        return canned
      }
      if (this.config.useRealModel) {
        const d = await decideClientAiChatTurn(input)
        this.lastModelDecision = d
        return d
      }
      // Deterministic local stand-in: open/clarify via server policy without Gateway.
      const fallback = serverFallbackAiChatDecision(input.latestUserText, input.projectKnown)
      if (fallback) {
        this.lastModelDecision = fallback
        return fallback
      }
      const lang = this.config.language
      const decision: AiChatDecision = {
        reply:
          lang === 'fr'
            ? 'Comment puis-je aider ?'
            : lang === 'en'
              ? 'How can I help?'
              : 'איך אפשר לעזור?',
        language: lang,
        action: 'reply',
        ticket_description: null,
        search_query: null,
      }
      this.lastModelDecision = decision
      return decision
    }

    const historySnapshot = [...this.history]
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: this.buildFakeAdmin(),
      clientId,
      from: phone,
      textBody: text,
      decideTurn,
      historyOverride: historySnapshot,
      findResident: async () =>
        this.config.residentMode === 'known' && this.projectId
          ? ({
              id: 'lab-r1',
              project_id: this.projectId,
              phone,
              client_id: clientId,
              full_name: this.residentName || 'Lab Resident',
            } as never)
          : null,
      searchBuildings: async (q: string) => {
        if (!q.trim()) return []
        this.projectId = this.projectId || 'lab-proj-1'
        this.projectName = this.projectName || 'Lab Building'
        return [
          {
            id: this.projectId,
            name: this.projectName,
            address: '1 Lab St',
            address_en: '1 Lab St',
          },
        ] as never
      },
      sendText: async (body: string) => {
        if (this.config.simulateMetaFailure) {
          throw new Error('lab simulated Meta failure')
        }
        botReplies.push(body)
      },
    })

    // Mirror history the way inbox would (user + bot).
    const nextHistory: AiChatHistoryItem[] = [
      ...historySnapshot,
      { role: 'user', text },
      ...botReplies.map((t): AiChatHistoryItem => ({ role: 'assistant', text: t })),
    ]
    this.history = nextHistory.slice(-16)

    if (result.kind === 'open_ticket') {
      this.tickets.push({
        id: `lab-t-${this.tickets.length + 1}`,
        description: result.description,
        language: result.language,
        projectId: this.projectId || 'lab-proj-1',
        createdAt: new Date().toISOString(),
      })
    }

    // Detect registration ask from bot copy
    if (botReplies.some((t) => /what is your name|מה שמך|quel est votre nom/i.test(t))) {
      this.registerState = 'awaiting_name'
      if (result.kind === 'handled') {
        // stash from last model/server description via resolve preview
        const preview = resolveAiChatTurn({
          decision:
            this.lastModelDecision ||
            serverFallbackAiChatDecision(text, Boolean(this.projectId)) || {
              reply: '',
              language: this.config.language,
              action: 'reply',
              ticket_description: null,
              search_query: null,
            },
          latestUserText: text,
          project: this.projectId
            ? { id: this.projectId, name: this.projectName || 'Lab Building' }
            : null,
          portalUrl: null,
          history: historySnapshot,
        })
        if (preview.kind === 'open_ticket') {
          this.pendingDescription = preview.description
        } else if (text.trim().length >= 3) {
          this.pendingDescription = text.trim()
        }
      }
    }

    if (
      this.lastModelDecision?.action === 'human_handoff' ||
      /manager|מנהל|humain|human/i.test(text)
    ) {
      if (result.kind === 'handled' && this.lastModelDecision?.action === 'human_handoff') {
        this.handoffs += 1
      }
    }

    this.turnIndex += 1
    return this.pushTrace(text, this.lastModelDecision, result, botReplies, started)
  }

  private pushTrace(
    userText: string,
    modelDecision: AiChatDecision | null,
    serverResult: ClientAiChatResult,
    botReplies: string[],
    started: number
  ): LabTurnTrace {
    const trace: LabTurnTrace = {
      at: new Date().toISOString(),
      userText,
      modelDecision,
      serverResult,
      botReplies,
      latencyMs: Date.now() - started,
      sessionState: this.snapshot(),
    }
    this.traces.push(trace)
    return trace
  }

  private buildFakeAdmin(): never {
    const getProjectId = () => this.projectId
    const getProjectName = () => this.projectName
    const getConfig = () => this.config
    const getRegisterState = () => this.registerState
    const getPendingDescription = () => this.pendingDescription
    const setRegisterState = (state: string) => {
      this.registerState = state
    }
    const setPendingDescription = (desc: string) => {
      this.pendingDescription = desc
    }
    const chain = (final: unknown) => {
      const api: Record<string, unknown> = {}
      const next = () => api
      api.select = next
      api.eq = next
      api.order = next
      api.limit = next
      api.update = (patch: Record<string, unknown>) => {
        if (typeof patch.state === 'string') setRegisterState(patch.state)
        if (typeof patch.pending_ticket_description === 'string') {
          setPendingDescription(patch.pending_ticket_description)
        }
        return api
      }
      api.insert = () => ({ error: null })
      api.maybeSingle = async () => final
      return api
    }
    return {
      from(table: string) {
        if (table === 'sessions') {
          const projectId = getProjectId()
          return chain({
            data: projectId
              ? {
                  id: 'lab-sess',
                  phone_number: getConfig().phone || '972500000001',
                  project_id: projectId,
                  active_ticket_id: null,
                  is_active: true,
                  preferred_language: getConfig().language,
                  state: getRegisterState(),
                  pending_ticket_description: getPendingDescription(),
                }
              : null,
            error: null,
          })
        }
        if (table === 'projects') {
          const projectId = getProjectId()
          return chain({
            data: projectId ? { id: projectId, name: getProjectName() } : null,
            error: null,
          })
        }
        if (table === 'clients') {
          return chain({
            data: { manager_phone: null, sms_sender_name: null },
            error: null,
          })
        }
        if (table === 'tickets') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: () => ({
                    order: () => ({
                      limit: async () => ({ data: [], error: null }),
                    }),
                  }),
                }),
              }),
            }),
          }
        }
        return chain({ data: null, error: null })
      },
    } as never
  }
}
