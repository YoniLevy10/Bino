import { describe, expect, it } from 'vitest'
import {
  buildPilotAnnouncementSms,
  formatIsraeliMobileDisplay,
  resolvePilotSmsMessage,
  stripEmojiForSms,
} from '@/lib/pilot-announcement-message'

describe('pilot announcement SMS', () => {
  it('removes emoji', () => {
    expect(stripEmojiForSms('hello 😃 world')).toBe('hello  world')
  })

  it('builds a single-language message without emoji', () => {
    const msg = buildPilotAnnouncementSms()
    expect(msg).toContain('Bino')
    expect(msg).not.toContain('Bonjour')
    expect(buildPilotAnnouncementSms({ locale: 'en' })).toContain('Service & Maintenance Hotline')
    expect(buildPilotAnnouncementSms({ locale: 'fr' })).toContain('Bonjour')
    expect(buildPilotAnnouncementSms({ locale: 'es' })).toContain('Hola')
    expect(buildPilotAnnouncementSms({ locale: 'ru' })).toContain('Здравствуйте')
    expect(msg).not.toMatch(/\p{Extended_Pictographic}/u)
  })

  it('includes WhatsApp bot number when provided', () => {
    const msg = buildPilotAnnouncementSms({ whatsappBotPhone: '0501234567' })
    expect(msg).toContain('0501234567')
    expect(msg).toContain('https://wa.me/972501234567')
    expect(msg).toContain('אל תשלחו למספר אחר')
  })

  it('formats 972 numbers as local mobile', () => {
    expect(formatIsraeliMobileDisplay('972559899132')).toBe('0559899132')
  })

  it('uses custom message when provided', () => {
    expect(resolvePilotSmsMessage('Hello tenants')).toBe('Hello tenants')
  })

  it('falls back to default when custom is blank', () => {
    expect(resolvePilotSmsMessage('   ', { whatsappBotPhone: '0501111111' })).toBe(
      buildPilotAnnouncementSms({ whatsappBotPhone: '0501111111' })
    )
  })
})
