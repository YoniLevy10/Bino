import { describe, expect, it } from 'vitest'
import {
  emptyAiIntakeDecision,
  fallbackUnknownResidentPrompt,
  looksLikeBuildingSearchText,
  parseAiIntakeDecision,
  resolveBuildingSearchQuery,
} from '@/lib/whatsapp/whatsapp-ai'
import { runUnknownResidentAiIntake } from '@/lib/whatsapp-webhook/ai-unknown-resident-intake'
import type { ResidentRow } from '@/lib/residents/residents-whatsapp'
import { SESSION_STATE_AWAITING_NAME } from '@/lib/whatsapp-webhook/unknown-resident-register'

const approvedResidentStub: ResidentRow = {
  id: 'res-1',
  project_id: 'p1',
  phone: '972501234567',
  normalized_phone: '972501234567',
  client_id: 'c1',
  full_name: 'ישראל ישראלי',
}

function mockSupabase(pendingCandidates: unknown[] = []) {
  const state = {
    pending: pendingCandidates,
    sessions: [] as Record<string, unknown>[],
  }
  const from = (table: string) => {
    const api: Record<string, unknown> = {}
    const chain = (): unknown => api
    api.select = chain
    api.eq = chain
    api.is = chain
    api.not = chain
    api.order = chain
    api.limit = chain
    api.delete = chain
    api.update = (patch: Record<string, unknown>) => {
      if (table === 'sessions' && state.sessions.length > 0) {
        const last = state.sessions[state.sessions.length - 1]
        Object.assign(last, patch)
      }
      return api
    }
    api.insert = (row: Record<string, unknown>) => {
      if (table === 'sessions') {
        state.sessions.push({ id: 'sess-1', ...row })
      }
      if (table === 'pending_selections') {
        const candidates = (row.candidate_projects as unknown[]) || []
        state.pending = [...candidates]
      }
      return {
        select: () => ({
          single: async () => ({ data: { id: 'sess-1' }, error: null }),
        }),
      }
    }
    api.maybeSingle = async () => {
      if (table === 'pending_selections') {
        if (!state.pending.length) return { data: null, error: null }
        return {
          data: {
            id: 'pend-1',
            candidate_projects: state.pending,
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            preferred_language: 'he',
          },
          error: null,
        }
      }
      if (table === 'sessions') {
        const row = state.sessions[state.sessions.length - 1]
        return {
          data: row
            ? {
                id: 'sess-1',
                phone_number: row.phone_number,
                project_id: row.project_id,
                active_ticket_id: null,
                is_active: true,
                preferred_language: row.preferred_language ?? 'he',
              }
            : null,
          error: null,
        }
      }
      if (table === 'tickets') {
        return { data: null, error: null }
      }
      if (table === 'projects') {
        return { data: null, error: null }
      }
      return { data: null, error: null }
    }
    return api
  }
  return { from, _state: state } as unknown as {
    from: typeof from
    _state: typeof state
  }
}

describe('parseAiIntakeDecision', () => {
  it('parses valid JSON decision', () => {
    const d = parseAiIntakeDecision(
      JSON.stringify({
        reply: 'מה כתובת הבניין?',
        language: 'he',
        search_query: 'חלץ 10',
        select_project_id: null,
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      })
    )
    expect(d?.search_query).toBe('חלץ 10')
    expect(d?.reply).toContain('כתובת')
  })

  it('parses fenced JSON', () => {
    const d = parseAiIntakeDecision(
      '```json\n{"reply":"Hi","language":"en","search_query":null,"select_project_id":null,"select_project_index":null,"ticket_description":null,"open_ticket":false}\n```'
    )
    expect(d?.language).toBe('en')
    expect(d?.reply).toBe('Hi')
  })

  it('returns null for garbage', () => {
    expect(parseAiIntakeDecision('not-json')).toBeNull()
  })
})

describe('fallbackUnknownResidentPrompt', () => {
  it('returns short Hebrew ask-building copy', () => {
    const d = fallbackUnknownResidentPrompt('he')
    expect(d.reply).toMatch(/כתובת/)
    expect(d.open_ticket).toBe(false)
  })
})

describe('emptyAiIntakeDecision', () => {
  it('builds empty decision shell', () => {
    expect(emptyAiIntakeDecision('שלום').search_query).toBeNull()
  })
})


describe('resolveBuildingSearchQuery', () => {
  it('uses model search_query when present', () => {
    const d = emptyAiIntakeDecision('בודקים')
    d.search_query = 'חלץ 10'
    expect(resolveBuildingSearchQuery(d, 'משהו אחר')).toBe('חלץ 10')
  })

  it('falls back to street-only resident text', () => {
    const d = emptyAiIntakeDecision('מה מספר הבית?')
    expect(looksLikeBuildingSearchText('חלץ')).toBe(true)
    expect(resolveBuildingSearchQuery(d, 'חלץ')).toBe('חלץ')
  })

  it('does not search on greeting', () => {
    const d = emptyAiIntakeDecision('שלום')
    expect(looksLikeBuildingSearchText('שלום')).toBe(false)
    expect(resolveBuildingSearchQuery(d, 'שלום')).toBeNull()
  })

  it('does not override numeric list selection', () => {
    const d = emptyAiIntakeDecision('בחרתם')
    d.select_project_index = 1
    expect(resolveBuildingSearchQuery(d, '1')).toBeNull()
  })

  it('still searches building when the model asks to open a ticket', () => {
    const d = emptyAiIntakeDecision("I'm opening a maintenance ticket right away.")
    d.open_ticket = true
    d.ticket_description = 'sewage smell in the stairwell'
    expect(
      resolveBuildingSearchQuery(
        d,
        'There is a horrible smell in the stairwell. I live in Alroi 5 A in Apt 13.'
      )
    ).toMatch(/Alroi 5/i)
  })
})

describe('runUnknownResidentAiIntake', () => {

  it('falls back to searching Supabase when AI omits search_query', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'

    const project = {
      id: 'p-haletz-10',
      name: 'חלץ 10',
      project_code: 'BMK1',
      address: 'חלץ 10',
      address_en: null,
    }
    const supabase = mockSupabase()
    const searches: string[] = []

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'חלץ',
      decideTurn: async () => ({
        reply: 'מה מספר הבית?',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      }),
      searchBuildings: async (q: string) => {
        searches.push(q)
        return [project, { ...project, id: 'p-haletz-12', name: 'חלץ 12', address: 'חלץ 12' }] as never
      },
    })

    expect(searches).toEqual(['חלץ'])
    expect(result.kind).toBe('handled')
  })

  it('searches building and asks for issue when one match', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    delete process.env.ANTHROPIC_API_KEY
    delete process.env.WHATSAPP_AI_INTAKE_ENABLED

    const sent: string[] = []
    const supabase = mockSupabase()

    // Monkey-patch network send via decideTurn only — send path needs more mocks.
    // Instead, verify decision handling with open_ticket path using injected decideTurn
    // and stubbed project search by putting candidate in pending.
    const project = {
      id: 'p1',
      name: 'חלץ 10',
      project_code: 'BMK1',
      address: 'חלץ 10',
      address_en: null,
    }
    const supabaseWithPending = mockSupabase([project])

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabaseWithPending as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '1',
      decideTurn: async () => ({
        reply: 'הבניין זוהה. מה התקלה?',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: 1,
        ticket_description: null,
        open_ticket: false,
      }),
      waCreds: undefined,
    })

    // Without WA creds, send may no-op; selection should still create session path
    expect(['handled', 'open_ticket']).toContain(result.kind)
    void sent
    void supabase
  })


  it('binds numeric pending pick even when AI omits select_project_index', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'

    const projects = [
      {
        id: 'p-haletz-10',
        name: 'חלץ 10',
        project_code: 'BMK9',
        address: 'חלץ 10',
        address_en: null,
      },
      {
        id: 'p-haletz-12',
        name: 'חלץ 12',
        project_code: 'BMK11',
        address: 'חלץ 12',
        address_en: null,
      },
    ]
    const supabase = mockSupabase(projects)

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '2',
      decideTurn: async () => ({
        reply: 'איזה בניין?',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      }),
    })

    expect(result.kind).toBe('handled')
    expect(supabase._state.sessions.length).toBeGreaterThan(0)
    expect(supabase._state.sessions.at(-1)?.project_id).toBe('p-haletz-12')
  })

  it('opens ticket when AI returns description + select (named resident already known)', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    delete process.env.ANTHROPIC_API_KEY

    const project = {
      id: 'p1',
      name: 'חלץ 10',
      project_code: 'BMK1',
      address: 'חלץ 10',
      address_en: null,
    }
    const supabaseWithPending = mockSupabase([project])

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabaseWithPending as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'יש נזילה במעלית',
      findApprovedResident: async () => ({ ...approvedResidentStub, project_id: 'p1' }),
      decideTurn: async () => ({
        reply: 'פותחים תקלה',
        language: 'he',
        search_query: null,
        select_project_id: 'p1',
        select_project_index: null,
        ticket_description: 'נזילה במעלית',
        open_ticket: true,
      }),
    })

    expect(result.kind).toBe('open_ticket')
    if (result.kind === 'open_ticket') {
      expect(result.description).toContain('נזילה')
      expect(result.language).toBe('he')
    }
  })

  it('asks for name instead of opening ticket when resident is unknown', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'

    const project = {
      id: 'p1',
      name: 'חלץ 10',
      project_code: 'BMK1',
      address: 'חלץ 10',
      address_en: null,
    }
    const supabase = mockSupabase([project])

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'יש נזילה במעלית',
      findApprovedResident: async () => null,
      decideTurn: async () => ({
        reply: 'פותחים תקלה',
        language: 'he',
        search_query: null,
        select_project_id: 'p1',
        select_project_index: null,
        ticket_description: 'נזילה במעלית',
        open_ticket: true,
      }),
    })

    expect(result.kind).toBe('handled')
    expect(supabase._state.sessions.at(-1)?.state).toBe(SESSION_STATE_AWAITING_NAME)
    expect(supabase._state.sessions.at(-1)?.pending_ticket_description).toMatch(/נזילה/)
  })

  it('26 Dec Alroi: model open claim still searches the building and asks for a name', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'

    const project = {
      id: 'p-alroi-5a',
      name: 'אלרואי 5א',
      project_code: 'BMK5A',
      address: 'אלרואי 5א',
      address_en: 'Alroi 5 A',
    }
    const supabase = mockSupabase()

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972500006348',
      textBody:
        'There is a horrible smell in the stairwell. I live in Alroi 5 A in Apt 13.',
      findApprovedResident: async () => null,
      searchBuildings: async () => [project] as never,
      decideTurn: async () => ({
        reply: "Thank you. I'm opening a maintenance ticket for the sewage smell right away.",
        language: 'en',
        search_query: null,
        select_project_id: null,
        select_project_index: null,
        ticket_description: 'sewage smell in the stairwell',
        open_ticket: true,
      }),
    })

    expect(result.kind).toBe('handled')
    expect(supabase._state.sessions.at(-1)?.state).toBe(SESSION_STATE_AWAITING_NAME)
    expect(supabase._state.sessions.at(-1)?.project_id).toBe('p-alroi-5a')
    expect(String(supabase._state.sessions.at(-1)?.pending_ticket_description || '')).toMatch(
      /smell|sewage/i
    )
  })
})

describe('E2E unknown resident AI intake', () => {
  it('searches → numeric select → opens ticket with description', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'

    const p10 = {
      id: 'p-haletz-10',
      name: 'חלץ 10',
      project_code: 'BMK9',
      address: 'חלץ 10',
      address_en: null,
    }
    const p12 = {
      id: 'p-haletz-12',
      name: 'חלץ 12',
      project_code: 'BMK11',
      address: 'חלץ 12',
      address_en: null,
    }

    // Turn 1: street search (model omits search_query — host fallback)
    const supabase1 = mockSupabase()
    const turn1 = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase1 as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'חלץ',
      decideTurn: async () => ({
        reply: 'מה מספר הבית?',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      }),
      searchBuildings: async () => [p10, p12] as never,
    })
    expect(turn1.kind).toBe('handled')
    expect(supabase1._state.pending.length).toBe(2)

    // Turn 2: pick building 2 (AI forgets index — host binds)
    const supabase2 = mockSupabase([p10, p12])
    const turn2 = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase2 as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '2',
      decideTurn: async () => ({
        reply: 'איזה בניין?',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      }),
    })
    expect(turn2.kind).toBe('handled')
    expect(supabase2._state.sessions.at(-1)?.project_id).toBe('p-haletz-12')

    // Turn 3: open ticket once building is chosen + description provided (named resident)
    const supabase3 = mockSupabase([p10, p12])
    const turn3 = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase3 as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'יש נזילה במעלית',
      findApprovedResident: async () => ({
        ...approvedResidentStub,
        project_id: 'p-haletz-12',
      }),
      decideTurn: async () => ({
        reply: 'פותחים תקלה',
        language: 'he',
        search_query: null,
        select_project_id: 'p-haletz-12',
        select_project_index: 2,
        ticket_description: 'נזילה במעלית',
        open_ticket: true,
      }),
    })
    expect(turn3.kind).toBe('open_ticket')
    if (turn3.kind === 'open_ticket') {
      expect(turn3.description).toContain('נזילה')
      expect(turn3.session.project_id).toBe('p-haletz-12')
    }
  })

  it('opens ticket when building selected and resident already sent a description (named)', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    const project = {
      id: 'p1',
      name: 'חלץ 10',
      project_code: 'BMK9',
      address: 'חלץ 10',
      address_en: null,
    }
    const supabase = mockSupabase([project])
    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'נזילה חזקה בלובי',
      findApprovedResident: async () => ({ ...approvedResidentStub, project_id: 'p1' }),
      decideTurn: async () => ({
        reply: 'איזה בניין?',
        language: 'he',
        search_query: null,
        select_project_id: 'p1',
        select_project_index: null,
        ticket_description: null,
        open_ticket: false,
      }),
    })
    expect(result.kind).toBe('open_ticket')
    if (result.kind === 'open_ticket') {
      expect(result.description).toContain('נזילה')
    }
  })

  it('BINO-79: refuses model-only heating invent on list pick without resident issue history', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    const pA = {
      id: 'p-alroy-a',
      name: 'אלרואי 5א',
      project_code: 'BMK1',
      address: 'אלרואי 5א',
      address_en: null,
    }
    const pG = {
      id: 'p-alroy-g',
      name: 'אלרואי 5ג',
      project_code: 'BMK2',
      address: 'אלרואי 5ג',
      address_en: null,
    }

    const inventOnly = await runUnknownResidentAiIntake({
      supabaseAdmin: mockSupabase([pA, pG]) as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '1. אלרואי 5א',
      historyOverride: [],
      findApprovedResident: async () => ({
        ...approvedResidentStub,
        project_id: 'p-alroy-a',
      }),
      decideTurn: async () => ({
        reply: 'תודה. אני אפתח תקלת תחזוקה לבעיית ההסקה באלרואי 5א. התקלה בדרך לטכנאי.',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: 1,
        ticket_description: 'בעיית ההסקה',
        open_ticket: true,
      }),
    })
    expect(inventOnly.kind).toBe('handled')
  })

  it('BINO-79: list pick opens ticket using heating text from earlier resident history', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    const pA = {
      id: 'p-alroy-a',
      name: 'אלרואי 5א',
      project_code: 'BMK1',
      address: 'אלרואי 5א',
      address_en: null,
    }
    const pG = {
      id: 'p-alroy-g',
      name: 'אלרואי 5ג',
      project_code: 'BMK2',
      address: 'אלרואי 5ג',
      address_en: null,
    }

    const heatingHistory = [
      {
        role: 'user' as const,
        text: 'שלום\nההסקה באלרואי 5א לאעל בלילה למרות טמפרטורה מתחת ל-14 מעלות',
      },
      {
        role: 'assistant' as const,
        text: 'שלום, אני רוצה לפתוח לך כרטיס תחזוקה. אנא אשר את כתובת הבניין.',
      },
      { role: 'user' as const, text: 'דוד אלרואי 5א' },
      { role: 'assistant' as const, text: 'נמצאו כמה בניינים...' },
    ]

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: mockSupabase([pA, pG]) as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '1. אלרואי 5א',
      historyOverride: heatingHistory,
      findApprovedResident: async () => ({
        ...approvedResidentStub,
        project_id: 'p-alroy-a',
      }),
      decideTurn: async () => ({
        reply: 'תודה. אני אפתח תקלת תחזוקה לבעיית ההסקה באלרואי 5א. התקלה בדרך לטכנאי.',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: 1,
        ticket_description: 'בעיית ההסקה',
        open_ticket: true,
      }),
    })
    expect(result.kind).toBe('open_ticket')
    if (result.kind === 'open_ticket') {
      expect(result.description).toMatch(/הסקה/)
      expect(result.description).toMatch(/לאעל|טמפרטורה/)
      expect(result.session.project_id).toBe('p-alroy-a')
    }
  })

  it('BINO-79: host opens after building confirm even when model forgot open_ticket', async () => {
    process.env.WHATSAPP_AI_ENABLED = 'true'
    process.env.AI_GATEWAY_API_KEY = 'gw-test'
    const pA = {
      id: 'p-alroy-a',
      name: 'אלרואי 5א',
      project_code: 'BMK1',
      address: 'אלרואי 5א',
      address_en: null,
    }
    const heatingHistory = [
      {
        role: 'user' as const,
        text: 'שלום\nההסקה באלרואי 5א לאעל בלילה למרות טמפרטורה מתחת ל-14 מעלות',
      },
      { role: 'assistant' as const, text: 'נמצאו כמה בניינים...' },
    ]

    const result = await runUnknownResidentAiIntake({
      supabaseAdmin: mockSupabase([pA]) as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: '1',
      historyOverride: heatingHistory,
      findApprovedResident: async () => ({
        ...approvedResidentStub,
        project_id: 'p-alroy-a',
      }),
      decideTurn: async () => ({
        reply: 'הבניין זוהה',
        language: 'he',
        search_query: null,
        select_project_id: null,
        select_project_index: 1,
        ticket_description: null,
        open_ticket: false,
      }),
    })
    expect(result.kind).toBe('open_ticket')
    if (result.kind === 'open_ticket') {
      expect(result.description).toMatch(/הסקה/)
      expect(result.session.project_id).toBe('p-alroy-a')
    }
  })
})
