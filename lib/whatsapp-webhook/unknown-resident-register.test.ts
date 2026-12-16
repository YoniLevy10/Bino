import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionRow } from '@/lib/whatsapp-webhook/session-expire'
import {
  askResidentNamePrompt,
  confirmResidentDetailsPrompt,
  formatResidentPhoneForDisplay,
  isNameConfirmAffirmative,
  isNameConfirmNegative,
  parseResidentNameReply,
  runUnknownResidentRegisterTurn,
  SESSION_STATE_AWAITING_NAME,
  SESSION_STATE_AWAITING_NAME_CONFIRM,
} from '@/lib/whatsapp-webhook/unknown-resident-register'

vi.mock('@/lib/whatsapp/whatsapp-send', () => ({
  sendWhatsAppTextMessage: vi.fn(async () => ({ messages: [{ id: 'wamid.test' }] })),
}))

vi.mock('@/lib/whatsapp/whatsapp-message-store', () => ({
  extractMetaWaMessageId: () => 'wamid.test',
  persistWhatsAppMessage: vi.fn(async () => undefined),
}))

function mockSessionSupabase(session: SessionRow) {
  const state = { session: { ...session } as Record<string, unknown> }
  const from = (table: string) => {
    const api: Record<string, unknown> = {}
    const chain = (): unknown => api
    api.select = chain
    api.eq = chain
    api.update = (patch: Record<string, unknown>) => {
      if (table === 'sessions') Object.assign(state.session, patch)
      return api
    }
    return api
  }
  return { from, _state: state } as unknown as {
    from: typeof from
    _state: typeof state
  }
}

describe('unknown-resident-register helpers', () => {
  it('formats IL WhatsApp phones for display', () => {
    expect(formatResidentPhoneForDisplay('972501234567')).toBe('050-123-4567')
  })

  it('parses name replies with prefixes', () => {
    expect(parseResidentNameReply('שמי יוני לוי')).toBe('יוני לוי')
    expect(parseResidentNameReply('My name is John Smith')).toBe('John Smith')
    expect(parseResidentNameReply('ok')).toBeNull()
  })

  it('detects confirm / deny', () => {
    expect(isNameConfirmAffirmative('כן')).toBe(true)
    expect(isNameConfirmAffirmative('מאשר')).toBe(true)
    expect(isNameConfirmAffirmative('yes')).toBe(true)
    expect(isNameConfirmNegative('לא')).toBe(true)
    expect(isNameConfirmNegative('no')).toBe(true)
  })

  it('builds short HE name + confirm prompts', () => {
    expect(askResidentNamePrompt('he')).toBe('כדי לעדכן אותך במערכת — מה שמך?')
    expect(confirmResidentDetailsPrompt('he', 'יוני', '050-123-4567')).toBe(
      'אנא אשר את הפרטים — השם שלך: יוני, טלפון: 050-123-4567. (כן / לא)'
    )
    expect(confirmResidentDetailsPrompt('en', 'Yonni', '050-123-4567')).toMatch(/confirm/i)
    expect(confirmResidentDetailsPrompt('fr', 'Yonni', '050-123-4567')).toMatch(/confirmer/i)
  })
})

describe('runUnknownResidentRegisterTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('name → confirm → save → registered with stashed description', async () => {
    const base: SessionRow = {
      id: 'sess-1',
      phone_number: '972501234567',
      project_id: 'p1',
      active_ticket_id: null,
      is_active: true,
      preferred_language: 'he',
      state: SESSION_STATE_AWAITING_NAME,
      pending_ticket_description: 'נזילה במעלית',
      pending_apartment_detail: null,
    }
    const supabase = mockSessionSupabase(base)
    const upserts: Array<{ fullName: string; projectId: string }> = []

    const nameTurn = await runUnknownResidentRegisterTurn({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'יוני לוי',
      session: base,
      language: 'he',
      upsertResident: async (_sb, params) => {
        upserts.push({ fullName: params.fullName, projectId: params.projectId })
        return {
          id: 'res-1',
          project_id: params.projectId,
          phone: params.dbPhone,
          normalized_phone: params.dbPhone,
          client_id: params.clientId,
          full_name: params.fullName,
        }
      },
    })
    expect(nameTurn.kind).toBe('handled')
    expect(supabase._state.session.state).toBe(SESSION_STATE_AWAITING_NAME_CONFIRM)
    expect(supabase._state.session.pending_apartment_detail).toBe('יוני לוי')

    const confirmSession: SessionRow = {
      ...base,
      state: SESSION_STATE_AWAITING_NAME_CONFIRM,
      pending_apartment_detail: 'יוני לוי',
    }
    const confirmTurn = await runUnknownResidentRegisterTurn({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'כן',
      session: confirmSession,
      language: 'he',
      upsertResident: async (_sb, params) => {
        upserts.push({ fullName: params.fullName, projectId: params.projectId })
        return {
          id: 'res-1',
          project_id: params.projectId,
          phone: params.dbPhone,
          normalized_phone: params.dbPhone,
          client_id: params.clientId,
          full_name: params.fullName,
        }
      },
    })

    expect(confirmTurn.kind).toBe('registered')
    if (confirmTurn.kind === 'registered') {
      expect(confirmTurn.description).toContain('נזילה')
    }
    expect(upserts).toEqual([{ fullName: 'יוני לוי', projectId: 'p1' }])
    expect(supabase._state.session.state).toBeNull()
  })

  it('deny confirm returns to ask-name', async () => {
    const session: SessionRow = {
      id: 'sess-1',
      phone_number: '972501234567',
      project_id: 'p1',
      active_ticket_id: null,
      is_active: true,
      state: SESSION_STATE_AWAITING_NAME_CONFIRM,
      pending_apartment_detail: 'יוני',
    }
    const supabase = mockSessionSupabase(session)
    const result = await runUnknownResidentRegisterTurn({
      supabaseAdmin: supabase as never,
      clientId: 'c1',
      from: '972501234567',
      textBody: 'לא',
      session,
      language: 'he',
      upsertResident: async () => null,
    })
    expect(result.kind).toBe('handled')
    expect(supabase._state.session.state).toBe(SESSION_STATE_AWAITING_NAME)
    expect(supabase._state.session.pending_apartment_detail).toBeNull()
  })
})
