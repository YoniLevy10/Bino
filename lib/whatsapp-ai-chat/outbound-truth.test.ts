import { describe, expect, it } from 'vitest'
import {
  claimsTicketOpened,
  sanitizeResidentFacingAiText,
} from '@/lib/whatsapp-ai-chat/outbound-truth'

describe('sanitizeResidentFacingAiText', () => {
  it('blocks a model claim that a ticket opened when no ticket number exists', () => {
    const result = sanitizeResidentFacingAiText(
      "Thank you. I'm opening a maintenance ticket for the sewage smell right away.",
      { language: 'en', fallbackText: 'To continue, please send the building address (street and number).' }
    )
    expect(result.replaced).toBe(true)
    expect(result.text.toLowerCase()).not.toContain('opening a maintenance ticket')
    expect(claimsTicketOpened(result.text)).toBe(false)
  })

  it('blocks Hebrew open claims without a ticket number', () => {
    const result = sanitizeResidentFacingAiText(
      'תודה על הפרטים. אני פותח כרגע דיווח על ריח ביוב בכל חדר המדרגות ב־אלרואי 5א.',
      { language: 'he', fallbackText: 'כדי לעדכן אותך במערכת — מה שמך?' }
    )
    expect(result.replaced).toBe(true)
    expect(result.text).toContain('מה שמך')
  })

  it('allows server confirmation that includes a real ticket number', () => {
    const body = '✅ התקלה נפתחה\nמספר: #380'
    const result = sanitizeResidentFacingAiText(body, {
      language: 'he',
      openedTicketNumber: 380,
    })
    expect(result.replaced).toBe(false)
    expect(result.text).toBe(body)
  })

  it('does not rewrite a normal clarifying question', () => {
    const body = 'באיזה קומה או אזור בדיוק אתה חש את הריח?'
    const result = sanitizeResidentFacingAiText(body, { language: 'he' })
    expect(result.replaced).toBe(false)
    expect(result.text).toBe(body)
  })
})
