import { describe, expect, it } from 'vitest'
import {
  parseAiChatDecision,
  resolveAiChatTurn,
  serverFallbackAiChatDecision,
  stripModelUrls,
} from '@/lib/whatsapp-ai-chat/decision'
import {
  AI_CHAT_HISTORY_MAX_AGE_MS,
  filterAiChatHistoryMessages,
  runClientWhatsAppAiChat,
} from '@/lib/whatsapp-ai-chat/run'

describe('whatsapp ai chat decision', () => {
  it('drops model URLs and parses a portal action', () => {
    expect(stripModelUrls('הנה הקישור https://evil.example/phish תודה')).toBe('הנה הקישור תודה')
    const decision = parseAiChatDecision(
      JSON.stringify({
        reply: 'link https://evil.example',
        language: 'en',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      })
    )
    expect(decision?.reply).toBe('link')
    expect(decision?.action).toBe('portal_link')
  })

  it('attaches only the server resident-portal URL', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: 'Sure https://evil.example',
        language: 'en',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: 'send me the resident link',
      project: { id: 'proj-1', name: 'Heleni' },
      portalUrl: 'https://bino.casa/resident/join/proj-1',
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind !== 'reply') return
    expect(turn.text).toContain('https://bino.casa/resident/join/proj-1')
    expect(turn.text).not.toContain('evil.example')
  })

  it('does not invent a portal link when the building is unknown', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: 'https://evil.example/residents',
        language: 'he',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: 'תן לינק',
      project: null,
      portalUrl: null,
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind !== 'reply') return
    expect(turn.text).not.toMatch(/https?:\/\//)
    expect(turn.text).toContain('כתובת')
  })

  it('opens a ticket only with a real description and a known building', () => {
    const opened = resolveAiChatTurn({
      decision: {
        reply: 'Opening it',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'The lobby elevator is stuck',
        search_query: null,
      },
      latestUserText: 'The lobby elevator is stuck',
      project: { id: 'proj-1', name: 'Heleni' },
      portalUrl: 'https://bino.casa/resident/join/proj-1',
    })
    expect(opened).toMatchObject({
      kind: 'open_ticket',
      projectId: 'proj-1',
      description: 'The lobby elevator is stuck',
    })

    const greeting = resolveAiChatTurn({
      decision: {
        reply: 'Hi',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'hi',
        search_query: null,
      },
      latestUserText: 'hi',
      project: { id: 'proj-1', name: 'Heleni' },
      portalUrl: null,
    })
    expect(greeting.kind).toBe('reply')
  })
})

describe('filterAiChatHistoryMessages', () => {
  it('drops months-old closed-ticket messages (ticket #357)', () => {
    const now = Date.parse('2026-12-14T17:50:20.000Z')
    const items = filterAiChatHistoryMessages(
      [
        {
          direction: 'in',
          body: 'יש בעייה בשריקה של הדלתות של המעליות בחלץ 12',
          created_at: '2026-07-13T12:10:23.948Z',
        },
        {
          direction: 'in',
          body: 'יש נזילה בלובי',
          created_at: '2026-09-24T09:27:15.678Z',
        },
        {
          direction: 'in',
          body: 'היי',
          created_at: '2026-12-14T17:50:20.506Z',
        },
      ],
      now,
      AI_CHAT_HISTORY_MAX_AGE_MS
    )
    expect(items).toEqual([{ role: 'user', text: 'היי' }])
  })
})

describe('serverFallbackAiChatDecision', () => {
  it('opens via server policy when building known and model is down', () => {
    const d = serverFallbackAiChatDecision(
      'There is a broken window in the lobby',
      true
    )
    expect(d).toMatchObject({
      action: 'open_ticket',
      language: 'en',
      ticket_description: 'There is a broken window in the lobby',
    })
  })

  it('returns null for greetings so templates can continue', () => {
    expect(serverFallbackAiChatDecision('שלום', true)).toBeNull()
    expect(serverFallbackAiChatDecision('hi', false)).toBeNull()
  })

  it('coerces handoff and status without the model', () => {
    expect(serverFallbackAiChatDecision('אני רוצה לדבר עם מנהל', true)?.action).toBe(
      'human_handoff'
    )
    expect(serverFallbackAiChatDecision('מה הסטטוס של התקלה?', true)?.action).toBe(
      'ticket_status'
    )
  })
})

describe('runClientWhatsAppAiChat', () => {
  it('returns passthrough when the model is unavailable so the existing flow continues', async () => {
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {} as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'שלום',
      decideTurn: async () => null,
      findResident: async () => null,
      searchBuildings: async () => [],
      sendText: async () => {
        throw new Error('should not send')
      },
    })
    expect(result).toEqual({ kind: 'passthrough' })
  })

  it('still opens a ticket when the model is down but the building and issue are known', async () => {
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
          if (table === 'projects') {
            return chain({
              data: { id: 'proj-9', name: 'הלני' },
              error: null,
            })
          }
          if (table === 'sessions') {
            return chain({
              data: {
                id: 'sess-1',
                phone_number: '972501111111',
                project_id: 'proj-9',
                active_ticket_id: null,
                is_active: true,
                preferred_language: 'en',
              },
              error: null,
            })
          }
          throw new Error(table)
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'The lobby elevator is stuck on floor 3',
      decideTurn: async () => null,
      findResident: async () =>
        ({
          id: 'r1',
          project_id: 'proj-9',
          phone: '972501111111',
          client_id: 'c1',
          full_name: 'Dana',
        }) as never,
      searchBuildings: async () => {
        throw new Error('should not search')
      },
      sendText: async () => {
        throw new Error('open_ticket should not send a clarify reply')
      },
    })
    expect(result).toMatchObject({
      kind: 'open_ticket',
      language: 'en',
    })
    if (result.kind === 'open_ticket') {
      expect(result.description.toLowerCase()).toContain('elevator')
    }
  })

  it('returns handled even when Meta send throws so templates do not double-reply', async () => {
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table !== 'projects') throw new Error(table)
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'proj-9', name: 'הלני' },
                    error: null,
                  }),
                }),
              }),
            }),
          }
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'אפשר קישור לאזור דיירים?',
      decideTurn: async () => ({
        reply: 'בשמחה',
        language: 'he',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      }),
      findResident: async () =>
        ({
          id: 'r1',
          project_id: 'proj-9',
          phone: '972501111111',
          client_id: 'c1',
          full_name: 'דנה',
        }) as never,
      searchBuildings: async () => [],
      sendText: async () => {
        throw new Error('meta down')
      },
    })
    expect(result).toEqual({ kind: 'handled' })
  })

  it('uses active session project when resident is unknown (intake → chat handoff)', async () => {
    const sent: string[] = []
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
                project_id: 'proj-session',
                active_ticket_id: null,
                is_active: true,
                preferred_language: 'he',
              },
              error: null,
            })
          }
          if (table === 'projects') {
            return chain({
              data: { id: 'proj-session', name: 'חלץ 12' },
              error: null,
            })
          }
          throw new Error(table)
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'אפשר קישור לאזור דיירים?',
      decideTurn: async (input) => {
        expect(input.projectKnown).toBe(true)
        expect(input.projectName).toBe('חלץ 12')
        return {
          reply: 'בשמחה',
          language: 'he',
          action: 'portal_link',
          ticket_description: null,
          search_query: null,
        }
      },
      findResident: async () => null,
      searchBuildings: async () => {
        throw new Error('session project must skip building search')
      },
      sendText: async (text) => {
        sent.push(text)
      },
    })
    expect(result).toEqual({ kind: 'handled' })
    expect(sent[0]).toContain('/resident/join/proj-session')
  })

  it('sends the resident portal link for a known resident and does not open a ticket', async () => {
    const sent: string[] = []
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table !== 'projects') throw new Error(table)
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'proj-9', name: 'הלני' },
                    error: null,
                  }),
                }),
              }),
            }),
          }
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'אפשר קישור לאזור דיירים?',
      decideTurn: async () => ({
        reply: 'בשמחה',
        language: 'he',
        action: 'portal_link',
        ticket_description: null,
        search_query: null,
      }),
      findResident: async () =>
        ({
          id: 'r1',
          project_id: 'proj-9',
          phone: '972501111111',
          client_id: 'c1',
          full_name: 'דנה לוי',
        }) as never,
      searchBuildings: async () => {
        throw new Error('known resident should not search')
      },
      sendText: async (text) => {
        sent.push(text)
      },
    })
    expect(result).toEqual({ kind: 'handled' })
    expect(sent[0]).toContain('/resident/join/proj-9')
    expect(sent[0]).not.toMatch(/evil\.example/)
  })
})
