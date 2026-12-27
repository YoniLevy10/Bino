import { describe, expect, it } from 'vitest'
import {
  applyDetectedLanguage,
  isMediaCaptionReadyToOpenTicket,
  isVagueTicketDescription,
  resolveAiChatTurn,
  type AiChatDecision,
} from '@/lib/whatsapp-ai-chat/decision'

const PROJECT = { id: 'proj-1', name: 'Tower A' }

describe('isVagueTicketDescription', () => {
  it('treats short issue without location as vague (EN)', () => {
    expect(isVagueTicketDescription('There is a broken Windows')).toBe(true)
    expect(isVagueTicketDescription('broken window')).toBe(true)
  })

  it('treats Hebrew short issue without location as vague', () => {
    expect(isVagueTicketDescription('חלון שבור')).toBe(true)
  })

  it('accepts detailed issue with location', () => {
    expect(
      isVagueTicketDescription('Broken window in apartment 5 living room, glass on the floor')
    ).toBe(false)
    expect(isVagueTicketDescription('חלון שבור בדירה 12 בסלון, זכוכית על הרצפה')).toBe(false)
  })
})

describe('resolveAiChatTurn — multilingual ticket intake', () => {
  it('does not emit generic English help after a ticket-like message when language wipe cleared Hebrew', () => {
    const staleHebrew: AiChatDecision = {
      reply: 'יוני, הבנתי שיש חלון שבור. באיזה חדר?',
      language: 'he',
      action: 'reply',
      ticket_description: null,
      search_query: null,
    }
    const decision = applyDetectedLanguage(staleHebrew, 'There is a broken Windows')
    expect(decision.reply).toBe('')
    expect(decision.language).toBe('en')

    const turn = resolveAiChatTurn({
      decision,
      latestUserText: 'There is a broken Windows',
      project: PROJECT,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind !== 'reply') return
    expect(turn.language).toBe('en')
    expect(turn.text).toMatch(/where exactly/i)
    expect(turn.text).not.toMatch(/how can i help/i)
  })

  it('opens with merged history after location answer (keeps original issue)', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'en',
        action: 'reply',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: 'Living room, 3rd floor',
      project: PROJECT,
      portalUrl: null,
      history: [
        { role: 'user', text: 'There is a broken Windows' },
        { role: 'assistant', text: 'Got it: “There is a broken Windows”. Where exactly?' },
      ],
    })
    expect(turn.kind).toBe('open_ticket')
    if (turn.kind === 'open_ticket') {
      expect(turn.description).toMatch(/broken Windows/i)
      expect(turn.description).toMatch(/Living room/i)
    }
  })

  it('opens when description is already technician-ready', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'en',
        action: 'open_ticket',
        ticket_description:
          'Broken window in apt 5 living room, glass on floor, kids at home',
        search_query: null,
      },
      latestUserText: 'Broken window in apt 5 living room, glass on floor, kids at home',
      project: PROJECT,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('open_ticket')
  })

  it('clarifies Hebrew short reports instead of opening immediately', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'he',
        action: 'open_ticket',
        ticket_description: 'חלון שבור',
        search_query: null,
      },
      latestUserText: 'חלון שבור',
      project: PROJECT,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind === 'reply') {
      expect(turn.text).toMatch(/איפה בדיוק/)
    }
  })

  it('ticket #357: greeting must not open from stale history + model ticket_description', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: 'פותחים תקלה',
        language: 'he',
        action: 'open_ticket',
        ticket_description: 'נזילה בלובי + שריקה בדלתות המעליות בקומה 12',
        search_query: null,
      },
      latestUserText: 'היי',
      project: PROJECT,
      portalUrl: null,
      history: [
        { role: 'user', text: 'יש בעייה בשריקה של הדלתות של המעליות בחלץ 12' },
        { role: 'assistant', text: 'שלום שרה, מה הבעיה?' },
        { role: 'user', text: 'יש נזילה בלובי' },
      ],
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind === 'reply') {
      expect(turn.text).not.toMatch(/נזילה|שריקה/)
    }
  })

  it('ticket #357: model-only ticket_description cannot open without resident issue text', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'he',
        action: 'open_ticket',
        ticket_description: 'נזילה בלובי + שריקה בדלתות המעליות בקומה 12',
        search_query: null,
      },
      // Too short for acceptTicketDescriptionInSession; not a greeting.
      latestUserText: 'ok',
      project: PROJECT,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('reply')
  })

  it('opens flickering-light report without stale leak/elevator text', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'he',
        action: 'open_ticket',
        ticket_description: 'אור שמהבהב בקומה',
        search_query: null,
      },
      latestUserText: 'יש אור שמהבהב בקומה שלי',
      project: PROJECT,
      portalUrl: null,
      history: [{ role: 'user', text: 'היי' }],
    })
    expect(turn.kind).toBe('open_ticket')
    if (turn.kind === 'open_ticket') {
      expect(turn.description).toMatch(/אור שמהבהב/)
      expect(turn.description).not.toMatch(/נזילה|שריקה|חלץ/)
    }
  })

  it('Leah/Haim P0: model human_handoff on parking report naming שרה still opens ticket', () => {
    const parking =
      'החניה היא לא פרטית! הרכב המצולם עומד שם כמה חודשים בלי להזיז אותו אפילו לרגע. גם לאורחים שמגיעים לבניין עם תג נכה יש זכות להחנות שם כיון שזה איזור ציבורי ולא פרטי. שרה אנא פעלי בהתאם'
    const turn = resolveAiChatTurn({
      decision: {
        reply: 'העברתי למנהלת',
        language: 'he',
        action: 'human_handoff',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: parking,
      project: PROJECT,
      portalUrl: null,
      history: [{ role: 'user', text: 'היי' }],
    })
    expect(turn.kind).toBe('open_ticket')
    if (turn.kind === 'open_ticket') {
      expect(turn.description).toMatch(/חניה/)
      expect(turn.description).toMatch(/שרה/)
    }
  })

  it('refuses a model open claim when the building is still unknown', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: 'The ticket was opened. A technician will come.',
        language: 'en',
        action: 'open_ticket',
        ticket_description: 'sewage smell in the stairwell',
        search_query: null,
      },
      latestUserText:
        'There is a horrible smell in the stairwell. I live in Alroi 5 A in Apt 13.',
      project: null,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('reply')
    if (turn.kind === 'reply') {
      expect(turn.text.toLowerCase()).not.toMatch(/ticket was opened|technician will come/)
    }
  })

  it('explicit handoff request still hands off', () => {
    const turn = resolveAiChatTurn({
      decision: {
        reply: '',
        language: 'he',
        action: 'reply',
        ticket_description: null,
        search_query: null,
      },
      latestUserText: 'אני רוצה לדבר עם מנהלת',
      project: PROJECT,
      portalUrl: null,
      history: [],
    })
    expect(turn.kind).toBe('human_handoff')
  })
})

describe('isMediaCaptionReadyToOpenTicket', () => {
  it('accepts Leah/Haim parking caption', () => {
    const parking =
      'החניה היא לא פרטית! הרכב המצולם עומד שם כמה חודשים בלי להזיז אותו אפילו לרגע. גם לאורחים שמגיעים לבניין עם תג נכה יש זכות להחנות שם כיון שזה איזור ציבורי ולא פרטי. שרה אנא פעלי בהתאם'
    expect(isMediaCaptionReadyToOpenTicket(parking)).toBe(true)
  })

  it('rejects empty / greeting / short vague captions', () => {
    expect(isMediaCaptionReadyToOpenTicket('')).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('היי')).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('חלון שבור')).toBe(false)
  })
})
