import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isHumanHandoffRequest, humanHandoffResidentReply } from '@/lib/whatsapp/whatsapp-resident-handoff'

const ROOT = process.cwd()

describe('isHumanHandoffRequest', () => {
  it('detects Hebrew handoff phrases', () => {
    expect(isHumanHandoffRequest('אני רוצה נציג אנושי')).toBe(true)
    expect(isHumanHandoffRequest('תעבירו אותי למנהלת')).toBe(true)
  })

  it('detects English handoff phrases', () => {
    expect(isHumanHandoffRequest('I want to speak to a human')).toBe(true)
    expect(isHumanHandoffRequest('talk to a manager please')).toBe(true)
  })

  it('ignores normal ticket text', () => {
    expect(isHumanHandoffRequest('יש נזילה במטבח בקומה 3')).toBe(false)
    expect(isHumanHandoffRequest('סטטוס')).toBe(false)
  })
})

describe('humanHandoffResidentReply', () => {
  it('returns Hebrew without phone digits', () => {
    const r = humanHandoffResidentReply('he')
    expect(r).toContain('מנהלת')
    expect(r).not.toMatch(/\d{7,}/)
  })
})

describe('handoffResidentToManager notify path', () => {
  it('deep-links manager to the WhatsApp thread (not /tickets)', () => {
    const source = readFileSync(join(ROOT, 'lib/whatsapp/whatsapp-resident-handoff.ts'), 'utf8')
    expect(source).toContain('notifyManagerWhatsAppHandoffPush')
    expect(source).toContain('whatsappInboxConversationPath')
    expect(source).toContain('getPublicWhatsAppInboxConversationUrl')
    expect(source).not.toContain('notifyNewTicketPush')
  })

  it('owns resident send + awaited inbox persist before manager notify', () => {
    const source = readFileSync(join(ROOT, 'lib/whatsapp/whatsapp-resident-handoff.ts'), 'utf8')
    expect(source).toContain('sendWhatsAppTextMessage')
    expect(source).toContain('await persistWhatsAppMessage')
    expect(source).toMatch(/persistWhatsAppMessage[\s\S]*?notifyManagerWhatsAppHandoffPush/)
  })
})
