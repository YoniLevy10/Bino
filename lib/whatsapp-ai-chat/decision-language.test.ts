import { describe, expect, it } from 'vitest'
import {
  applyDetectedLanguage,
  detectResidentLangFromText,
  replyMatchesLanguage,
  type AiChatDecision,
} from '@/lib/whatsapp-ai-chat/decision'

describe('detectResidentLangFromText', () => {
  it('detects English from Latin issue text', () => {
    expect(detectResidentLangFromText('There is a broken Windows')).toBe('en')
    expect(detectResidentLangFromText('Hi')).toBe('en')
  })

  it('detects Hebrew from Hebrew script', () => {
    expect(detectResidentLangFromText('דלת כניסה חצי שבורה')).toBe('he')
  })

  it('detects French from accents / common words', () => {
    expect(detectResidentLangFromText("Bonjour, l'ascenseur est en panne")).toBe('fr')
  })
})

describe('applyDetectedLanguage', () => {
  it('overrides stale Hebrew when the resident writes English', () => {
    const decision: AiChatDecision = {
      reply: 'יוני, הבנתי שיש חלון שבור. באיזה חדר?',
      language: 'he',
      action: 'reply',
      ticket_description: null,
      search_query: null,
    }
    const next = applyDetectedLanguage(decision, 'There is a broken Windows')
    expect(next.language).toBe('en')
    expect(next.reply).toBe('')
    expect(replyMatchesLanguage('In which room is the broken window?', 'en')).toBe(true)
  })
})
