/**
 * Stabilization regressions — audit claims #1–#10 (server policy).
 */
import { describe, expect, it } from 'vitest'
import {
  detectResidentLangFromText,
  mergeResidentTicketDescription,
  modelDescriptionIsFaithfulToResident,
  resolveAiChatTurn,
} from '@/lib/whatsapp-ai-chat/decision'
import {
  filterAiChatHistoryMessages,
  runClientWhatsAppAiChat,
  sliceHistoryAfterPriorTicketOpened,
} from '@/lib/whatsapp-ai-chat/run'
import { resolveTicketPriorityFromResidentMessage } from '@/lib/whatsapp/whatsapp-intent'
import {
  isClientWhatsAppAiChatEnabled,
} from '@/lib/whatsapp-ai-chat/gate'

const PROJECT = { id: 'proj-1', name: 'חלץ 12' }

describe('stabilization: inventing facts (#8)', () => {
  it('rejects model polish that invents systems the resident never said', () => {
    expect(
      modelDescriptionIsFaithfulToResident('lobby water leak and elevator stuck', [
        'The elevator is stuck',
      ])
    ).toBe(false)
  })

  it('merge drops invented model facts; keeps resident-authored merge', () => {
    const merged = mergeResidentTicketDescription(
      'floor 3',
      [{ role: 'user', text: 'The elevator is stuck' }],
      'urgent lobby flood and elevator fire on floor 3'
    )
    expect(merged.toLowerCase()).toContain('elevator')
    expect(merged.toLowerCase()).not.toMatch(/flood|fire/)
  })
})

describe('stabilization: history topic split (#3)', () => {
  it('drops turns before a prior ticket-opened confirmation', () => {
    const sliced = sliceHistoryAfterPriorTicketOpened([
      { role: 'user', text: 'נזילה בלובי' },
      { role: 'assistant', text: '✅ *התקלה נפתחה*\nמספר: *#128*' },
      { role: 'user', text: 'יש אור שמהבהב בקומה' },
    ])
    expect(sliced).toEqual([{ role: 'user', text: 'יש אור שמהבהב בקומה' }])
  })

  it('filterAiChatHistoryMessages applies topic split', () => {
    const now = Date.now()
    const history = filterAiChatHistoryMessages(
      [
        {
          direction: 'in',
          body: 'נזילה בלובי',
          created_at: new Date(now - 60_000).toISOString(),
        },
        {
          direction: 'out',
          body: '✅ התקלה נפתחה #99',
          created_at: new Date(now - 50_000).toISOString(),
        },
        {
          direction: 'in',
          body: 'דלת כניסה שבורה',
          created_at: new Date(now - 10_000).toISOString(),
        },
      ],
      now
    )
    expect(history.map((h) => h.text).join('|')).not.toContain('נזילה')
    expect(history.some((h) => h.text.includes('דלת'))).toBe(true)
  })
})

describe('stabilization: FR detection (#5)', () => {
  it('detects unaccented French maintenance phrasing', () => {
    expect(detectResidentLangFromText("L'ascenseur est en panne a l'etage 2")).toBe('fr')
    expect(detectResidentLangFromText('Il y a une fuite dans la plomberie')).toBe('fr')
  })

  it('keeps clear English as en', () => {
    expect(detectResidentLangFromText('There is an urgent leak on floor 2')).toBe('en')
  })
})

describe('stabilization: priority from earlier turn (#10)', () => {
  it('merged description+latest preserves URGENT from earlier words', () => {
    const merged = 'יש נזילה דחופה בלובי — קומה 3'
    expect(resolveTicketPriorityFromResidentMessage(merged)).toBe('URGENT')
    // Latest alone would miss it:
    expect(resolveTicketPriorityFromResidentMessage('קומה 3')).toBe('MEDIUM')
  })
})

describe('stabilization: tenant default-on (#2)', () => {
  it('master on + missing row → chat on; enabled=false → off', async () => {
    const prev = process.env.WHATSAPP_AI_CHAT_ENABLED
    process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
    try {
      const missing = {
        from() {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }
        },
      }
      expect(await isClientWhatsAppAiChatEnabled(missing as never, 'c1')).toBe(true)

      const disabled = {
        from() {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { enabled: false }, error: null }),
              }),
            }),
          }
        },
      }
      expect(await isClientWhatsAppAiChatEnabled(disabled as never, 'c1')).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.WHATSAPP_AI_CHAT_ENABLED
      else process.env.WHATSAPP_AI_CHAT_ENABLED = prev
    }
  })
})

describe('stabilization: unknown-resident registration before open (#1)', () => {
  it('asks for name instead of open_ticket when phone is not an approved resident', async () => {
    const sent: string[] = []
    const sessionUpdates: Record<string, unknown>[] = []
    const chain = (final: unknown) => {
      const api: Record<string, unknown> = {}
      const next = () => api
      api.select = next
      api.eq = next
      api.order = next
      api.limit = next
      api.update = (patch: Record<string, unknown>) => {
        sessionUpdates.push(patch)
        return api
      }
      api.insert = () => ({ error: null })
      api.maybeSingle = async () => final
      return api
    }

    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table === 'sessions') {
            return chain({
              data: {
                id: 'sess-new',
                phone_number: '972509999999',
                project_id: 'proj-1',
                active_ticket_id: null,
                is_active: true,
                preferred_language: 'en',
              },
              error: null,
            })
          }
          if (table === 'projects') {
            return chain({
              data: { id: 'proj-1', name: 'Heleni' },
              error: null,
            })
          }
          throw new Error(table)
        },
      } as never,
      clientId: 'c1',
      from: '972509999999',
      textBody: 'The lobby elevator is stuck on floor 3',
      decideTurn: async () => ({
        reply: 'Opening',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'The lobby elevator is stuck on floor 3',
        search_query: null,
      }),
      findResident: async () => null,
      searchBuildings: async () => [{ id: 'proj-1', name: 'Heleni', address: null }] as never,
      sendText: async (text) => {
        sent.push(text)
      },
    })

    expect(result).toEqual({ kind: 'handled' })
    expect(sent.some((t) => /name|שם|nom/i.test(t))).toBe(true)
    expect(sessionUpdates.some((u) => u.state === 'awaiting_name')).toBe(true)
  })

  it('still opens when resident is approved for the building', async () => {
    const chain = (final: unknown) => {
      const api: Record<string, unknown> = {}
      const next = () => api
      api.select = next
      api.eq = next
      api.order = next
      api.limit = next
      api.update = next
      api.insert = () => ({ error: null })
      api.maybeSingle = async () => final
      return api
    }
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table === 'sessions') {
            return chain({
              data: {
                id: 'sess-1',
                phone_number: '972501111111',
                project_id: 'proj-1',
                active_ticket_id: null,
                is_active: true,
                preferred_language: 'en',
              },
              error: null,
            })
          }
          if (table === 'projects') {
            return chain({
              data: PROJECT,
              error: null,
            })
          }
          throw new Error(table)
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'The lobby elevator is stuck on floor 3',
      decideTurn: async () => ({
        reply: '',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'The lobby elevator is stuck on floor 3',
        search_query: null,
      }),
      findResident: async () =>
        ({
          id: 'r1',
          project_id: 'proj-1',
          phone: '972501111111',
          client_id: 'c1',
          full_name: 'Dana',
        }) as never,
      searchBuildings: async () => {
        throw new Error('should not search')
      },
      sendText: async () => {
        throw new Error('should not send')
      },
    })
    expect(result.kind).toBe('open_ticket')
  })
})

describe('stabilization: vague → clarify → open with merge', () => {
  it('opens with merged prior issue after location clarify', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'en',
        action: 'open_ticket',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: 'On floor 3 near the stairs',
      project: PROJECT,
      portalUrl: null,
      history: [
        { role: 'user', text: 'There is a broken window' },
        { role: 'assistant', text: 'Where exactly?' },
      ],
    })
    expect(turn.kind).toBe('open_ticket')
    if (turn.kind === 'open_ticket') {
      expect(turn.description.toLowerCase()).toMatch(/broken window/)
      expect(turn.description.toLowerCase()).toMatch(/floor 3/)
    }
  })
})
