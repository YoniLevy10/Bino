import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockPersist = vi.fn()
const mockSendText = vi.fn()
const mockSendTemplate = vi.fn()
const mockInSession = vi.fn()

vi.mock('@/lib/whatsapp/whatsapp-message-store', () => ({
  extractMetaWaMessageId: (r: { messages?: Array<{ id?: string }> } | null) =>
    r?.messages?.[0]?.id ?? null,
  isWithinWhatsAppSessionWindow: (...args: unknown[]) => mockInSession(...args),
  persistWhatsAppMessage: (...args: unknown[]) => mockPersist(...args),
}))

vi.mock('@/lib/whatsapp/whatsapp-send', () => ({
  sendWhatsAppTextMessage: (...args: unknown[]) => mockSendText(...args),
  sendWhatsAppTemplateMessageWithCredentials: (...args: unknown[]) => mockSendTemplate(...args),
}))

vi.mock('@/lib/shared/logging', () => ({
  getLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

import { sendResidentTextOrTemplate } from '@/lib/whatsapp/whatsapp-resident-outbound'

describe('sendResidentTextOrTemplate persistOutbound', () => {
  beforeEach(() => {
    mockPersist.mockReset()
    mockSendText.mockReset()
    mockSendTemplate.mockReset()
    mockInSession.mockReset()
    mockInSession.mockResolvedValue(true)
    mockSendText.mockResolvedValue({ messages: [{ id: 'wamid.test' }] })
    mockPersist.mockResolvedValue({ conversationId: 'c1', messageId: 'm1' })
  })

  it('awaits inbox persist after Meta text send', async () => {
    const order: string[] = []
    mockSendText.mockImplementation(async () => {
      order.push('send')
      return { messages: [{ id: 'wamid.test' }] }
    })
    mockPersist.mockImplementation(async () => {
      order.push('persist')
      return { conversationId: 'c1', messageId: 'm1' }
    })

    const admin = {} as never
    const result = await sendResidentTextOrTemplate(admin, {
      clientId: 'client-1',
      phone: '972545512813',
      textBody: '✅ התקלה נפתחה #359',
      templateName: 'ticket_opened',
      templateParams: ['359', 'אלרואי 5א'],
      creds: { phoneNumberId: 'pid', accessToken: 'tok' },
      persistOutbound: true,
      ticketId: '74900ca9-ae22-40b2-8f17-80efd4e08047',
    })

    expect(result.sent).toBe(true)
    expect(result.mode).toBe('text')
    expect(order).toEqual(['send', 'persist'])
    expect(mockPersist).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        direction: 'out',
        waMessageId: 'wamid.test',
        ticketId: '74900ca9-ae22-40b2-8f17-80efd4e08047',
      })
    )
  })

  it('still reports sent=true when persist returns null', async () => {
    mockPersist.mockResolvedValue(null)
    const result = await sendResidentTextOrTemplate({} as never, {
      clientId: 'client-1',
      phone: '972545512813',
      textBody: 'body',
      templateName: 'ticket_opened',
      templateParams: ['359', 'b'],
      creds: { phoneNumberId: 'pid', accessToken: 'tok' },
      persistOutbound: true,
    })
    expect(result.sent).toBe(true)
    expect(mockPersist).toHaveBeenCalled()
  })
})
