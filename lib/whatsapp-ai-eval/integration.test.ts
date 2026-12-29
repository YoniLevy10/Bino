import { describe, expect, it } from 'vitest'
import { runClientWhatsAppAiChat } from '@/lib/whatsapp-ai-chat/run'

function chain(final: unknown) {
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

describe('agent integration (mocked host, no live WhatsApp/DB)', () => {
  it('known resident + detailed issue returns open_ticket without claiming a number', async () => {
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table === 'projects') {
            return chain({ data: { id: 'proj-9', name: 'Heleni' }, error: null })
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
      historyOverride: [],
      decideTurn: async () => ({
        reply: 'I opened ticket 999',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'The lobby elevator is stuck on floor 3',
        search_query: null,
      }),
      findResident: async () =>
        ({
          id: 'r1',
          project_id: 'proj-9',
          phone: '972501111111',
          client_id: 'c1',
          full_name: 'Dana',
        }) as never,
      searchBuildings: async () => {
        throw new Error('known resident must not search')
      },
      sendText: async () => {
        throw new Error('open_ticket should not send a false opened claim')
      },
    })
    expect(result.kind).toBe('open_ticket')
    if (result.kind !== 'open_ticket') return
    expect(result.description.toLowerCase()).toContain('elevator')
    expect(result.description).not.toContain('999')
  })

  it('ambiguous approved residents ask for a building instead of treating the phone as unknown', async () => {
    const sent: string[] = []
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {
        from(table: string) {
          if (table === 'sessions') {
            return chain({ data: null, error: null })
          }
          if (table === 'residents') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      limit: async () => ({
                        data: [
                          {
                            id: 'r1',
                            project_id: 'p1',
                            phone: '972501111111',
                            normalized_phone: '972501111111',
                            client_id: 'c1',
                            full_name: 'Dana',
                            apartment_number: '1',
                          },
                          {
                            id: 'r2',
                            project_id: 'p2',
                            phone: '972501111111',
                            normalized_phone: '972501111111',
                            client_id: 'c1',
                            full_name: 'Dana',
                            apartment_number: '8',
                          },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }
          }
          throw new Error(table)
        },
      } as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'יש נזילה בלובי',
      historyOverride: [],
      findResident: async () => null,
      decideTurn: async () => {
        throw new Error('must ask building before the model')
      },
      searchBuildings: async () => {
        throw new Error('must not search before asking')
      },
      sendText: async (text) => {
        sent.push(text)
      },
    })
    expect(result).toEqual({ kind: 'handled' })
    expect(sent.join(' ')).toMatch(/כתובת|בניין|immeuble|building/i)
  })

  it('gateway-down greeting still passthroughs so templates can continue', async () => {
    const result = await runClientWhatsAppAiChat({
      supabaseAdmin: {} as never,
      clientId: 'c1',
      from: '972501111111',
      textBody: 'hello',
      historyOverride: [],
      decideTurn: async () => null,
      findResident: async () => null,
      searchBuildings: async () => [],
      sendText: async () => {
        throw new Error('should not send')
      },
    })
    expect(result).toEqual({ kind: 'passthrough' })
  })
})
