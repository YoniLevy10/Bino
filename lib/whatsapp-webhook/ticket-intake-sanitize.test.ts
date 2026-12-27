import { describe, expect, it } from 'vitest'
import {
  isLikelyNewIssue,
  isShortAckFollowUp,
  sanitizeTicketDescriptionForTechnician,
} from '@/lib/whatsapp-webhook/ticket-intake-sanitize'

describe('sanitizeTicketDescriptionForTechnician', () => {
  it('strips photo placeholders and greeting from ticket 380 / 379 style text', () => {
    expect(
      sanitizeTicketDescriptionForTechnician(
        '📷 תמונה — 📷 תמונה — 📷 תמונה — ישנן מספר נזילות מים על הגג'
      )
    ).toBe('ישנן מספר נזילות מים על הגג')
    expect(
      sanitizeTicketDescriptionForTechnician(
        'Shavuah Tov. Please ask Shmulik to come over and fix the timer'
      )
    ).toMatch(/^Please ask Shmulik/)
  })
})

describe('follow-up classification', () => {
  it('treats thanks as ack', () => {
    expect(isShortAckFollowUp('TY')).toBe(true)
    expect(isShortAckFollowUp('תודה רבה')).toBe(true)
  })

  it('detects a different issue family', () => {
    expect(
      isLikelyNewIssue(
        'בעניין אחר. תודה רבה על התיקון המהיר במדרגות השבורות של המקלט.',
        'ריח ביוב בחדר מדרגות'
      )
    ).toBe(true)
  })
})
