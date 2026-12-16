import { describe, expect, it } from 'vitest'
import { isHumanHandoffRequest, humanHandoffResidentReply } from '@/lib/whatsapp/whatsapp-resident-handoff'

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
