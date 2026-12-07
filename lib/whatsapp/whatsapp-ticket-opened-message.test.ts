import { describe, expect, it } from 'vitest'
import { joinTrilingualTemplate } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { buildTicketOpenedResidentMessage } from '@/lib/whatsapp/whatsapp-ticket-opened-message'

const TEMPLATE = joinTrilingualTemplate(
  '✅ *התקלה נפתחה*\nמספר: *#128*\nבניין: חלץ 10',
  '✅ *Demande ouverte*\nN° : *#128*\nImmeuble : Heleni',
  '✅ *Request opened*\nNumber: *#128*\nBuilding: Heleni'
)

describe('buildTicketOpenedResidentMessage', () => {
  it('returns only the Hebrew block and keeps the ticket number', () => {
    const body = buildTicketOpenedResidentMessage(TEMPLATE, 'he')
    expect(body).toContain('#128')
    expect(body).toContain('התקלה נפתחה')
    expect(body).not.toContain('Request opened')
    expect(body).not.toContain('Demande ouverte')
  })

  it('returns only the English block', () => {
    const body = buildTicketOpenedResidentMessage(TEMPLATE, 'en')
    expect(body).toContain('#128')
    expect(body).toContain('Request opened')
    expect(body).not.toContain('התקלה נפתחה')
  })

  it('returns only the French block', () => {
    const body = buildTicketOpenedResidentMessage(TEMPLATE, 'fr')
    expect(body).toContain('#128')
    expect(body).toContain('Demande ouverte')
    expect(body).not.toContain('Request opened')
  })
})
