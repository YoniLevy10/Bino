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

  it('detects Spanish from accents / common words', () => {
    expect(detectResidentLangFromText('Hola, hay una fuga en el ascensor')).toBe('es')
  })

  it('detects Russian from Cyrillic', () => {
    expect(detectResidentLangFromText('Здравствуйте, сломан лифт')).toBe('ru')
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

describe('Spanish and Russian turns', () => {
  it.each([
    ['La luz del pasillo no funciona', 'es'],
    ['¿Cuándo vienen a arreglar la puerta?', 'es'],
    ['Не работает свет в подъезде', 'ru'],
    ["La lumière du couloir ne fonctionne pas", 'fr'],
    ['The light in the hallway is not working', 'en'],
  ])('%s → %s', (text, lang) => {
    expect(detectResidentLangFromText(text)).toBe(lang)
  })

  it('drops a reply in the wrong script', () => {
    const d = { reply: 'איפה התקלה?', language: 'he', action: 'clarify', ticket_description: null, search_query: null } as unknown as AiChatDecision
    expect(applyDetectedLanguage(d, 'Не работает свет в подъезде')).toMatchObject({ language: 'ru', reply: '' })
    expect(applyDetectedLanguage(d, 'La luz del pasillo no funciona')).toMatchObject({ language: 'es', reply: '' })
    expect(replyMatchesLanguage('Где именно?', 'ru')).toBe(true)
    expect(replyMatchesLanguage('Where exactly?', 'ru')).toBe(false)
  })
})
