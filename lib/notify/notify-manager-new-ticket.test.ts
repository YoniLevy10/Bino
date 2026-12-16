import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockSendManagerSMS = vi.fn()
const mockSendWa = vi.fn()
const mockPersist = vi.fn()

vi.mock('@/lib/sms/sms-send', () => ({
  sendManagerSMS: (...args: unknown[]) => mockSendManagerSMS(...args),
}))

vi.mock('@/lib/whatsapp/whatsapp-send', () => ({
  sendWhatsAppTextMessage: (...args: unknown[]) => mockSendWa(...args),
}))

vi.mock('@/lib/whatsapp/whatsapp-message-store', () => ({
  extractMetaWaMessageId: () => 'wamid.test',
  persistWhatsAppMessage: (...args: unknown[]) => mockPersist(...args),
}))

vi.mock('@/lib/shared/logging', () => ({
  getLogger: () => ({ warn: vi.fn(), info: vi.fn() }),
}))

import { notifyManagerNewTicket } from '@/lib/notify/notify-manager-new-ticket'

describe('notifyManagerNewTicket', () => {
  beforeEach(() => {
    mockSendManagerSMS.mockReset().mockResolvedValue(true)
    mockSendWa.mockReset().mockResolvedValue({ messages: [{ id: 'wamid.test' }] })
    mockPersist.mockReset().mockResolvedValue({ conversationId: 'c1', messageId: 'm1' })
  })

  it('sends SMS only when WA manager opt-in is off (Bamakor default)', async () => {
    const result = await notifyManagerNewTicket({} as never, {
      clientId: '7573f5ad-70e5-4357-8fef-1d96ec38d169',
      managerPhone: '0526026437',
      smsOnTicketOpen: true,
      waNotifyManagerOnTicketOpen: false,
      message: 'נפתחה תקלה חדשה\nפרויקט: test',
      smsSenderName: '972559899132',
      waCreds: { phoneNumberId: 'pid', accessToken: 'tok' },
    })

    expect(result.smsSent).toBe(true)
    expect(result.waSent).toBe(false)
    expect(mockSendManagerSMS).toHaveBeenCalledTimes(1)
    expect(mockSendWa).not.toHaveBeenCalled()
    expect(mockPersist).not.toHaveBeenCalled()
  })

  it('sends WhatsApp when tenant opts in', async () => {
    const result = await notifyManagerNewTicket({} as never, {
      clientId: 'other-client',
      managerPhone: '972501234567',
      smsOnTicketOpen: true,
      waNotifyManagerOnTicketOpen: true,
      message: 'נפתחה תקלה חדשה',
      waCreds: { phoneNumberId: 'pid', accessToken: 'tok' },
    })

    expect(result.smsSent).toBe(true)
    expect(result.waSent).toBe(true)
    expect(mockSendWa).toHaveBeenCalledTimes(1)
    expect(mockPersist).toHaveBeenCalledTimes(1)
  })

  it('skips SMS when sms_on_ticket_open is false', async () => {
    const result = await notifyManagerNewTicket({} as never, {
      clientId: 'c',
      managerPhone: '972501234567',
      smsOnTicketOpen: false,
      waNotifyManagerOnTicketOpen: false,
      message: 'x',
    })

    expect(result.smsSent).toBe(false)
    expect(mockSendManagerSMS).not.toHaveBeenCalled()
  })
})
