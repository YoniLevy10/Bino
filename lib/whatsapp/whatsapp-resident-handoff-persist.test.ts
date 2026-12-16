import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockPersist = vi.fn()
const mockSendText = vi.fn()
const mockEnterTakeover = vi.fn()
const mockPush = vi.fn()
const mockSms = vi.fn()

vi.mock('@/lib/whatsapp/whatsapp-message-store', () => ({
  extractMetaWaMessageId: (r: { messages?: Array<{ id?: string }> } | null) =>
    r?.messages?.[0]?.id ?? null,
  whatsAppConversationPhoneKey: (phone: string) => phone.trim(),
  persistWhatsAppMessage: (...args: unknown[]) => mockPersist(...args),
}))

vi.mock('@/lib/whatsapp/whatsapp-send', () => ({
  sendWhatsAppTextMessage: (...args: unknown[]) => mockSendText(...args),
}))

vi.mock('@/lib/whatsapp/whatsapp-manager-takeover', () => ({
  enterManagerTakeover: (...args: unknown[]) => mockEnterTakeover(...args),
}))

vi.mock('@/lib/push/push-notifications', () => ({
  notifyManagerWhatsAppHandoffPush: (...args: unknown[]) => mockPush(...args),
}))

vi.mock('@/lib/sms/sms-send', () => ({
  sendManagerSMS: (...args: unknown[]) => mockSms(...args),
  getManagerPhoneFromEnv: () => null,
}))

vi.mock('@/lib/shared/logging', () => ({
  getLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

import { handoffResidentToManager } from '@/lib/whatsapp/whatsapp-resident-handoff'

describe('handoffResidentToManager persist-before-notify', () => {
  beforeEach(() => {
    mockPersist.mockReset()
    mockSendText.mockReset()
    mockEnterTakeover.mockReset()
    mockPush.mockReset()
    mockSms.mockReset()
    mockEnterTakeover.mockResolvedValue('conv-1')
    mockSendText.mockResolvedValue({ messages: [{ id: 'wamid.handoff' }] })
    mockPersist.mockResolvedValue({ conversationId: 'conv-1', messageId: 'm-handoff' })
    mockPush.mockResolvedValue(undefined)
  })

  it('awaits Meta send + inbox persist before manager push', async () => {
    const order: string[] = []
    mockSendText.mockImplementation(async () => {
      order.push('send')
      return { messages: [{ id: 'wamid.handoff' }] }
    })
    mockPersist.mockImplementation(async () => {
      order.push('persist')
      return { conversationId: 'conv-1', messageId: 'm-handoff' }
    })
    mockPush.mockImplementation(async () => {
      order.push('push')
    })

    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
          upsert: async () => ({ data: null, error: null }),
        }
      },
    } as never

    const result = await handoffResidentToManager(admin, {
      clientId: 'client-1',
      phone: '972501234567',
      lang: 'he',
      waRecipient: '972501234567',
      waCreds: { phoneNumberId: 'pid', accessToken: 'tok' },
      outboundSource: 'automation',
      residentLabel: 'דנה',
    })

    expect(result.reply).toContain('מנהלת')
    expect(result.persisted).toBe(true)
    expect(order).toEqual(['send', 'persist', 'push'])
    expect(mockPersist).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        direction: 'out',
        body: result.reply,
        waMessageId: 'wamid.handoff',
        outboundSource: 'automation',
      })
    )
  })

  it('still notifies when persist returns null (Meta already sent)', async () => {
    mockPersist.mockResolvedValue(null)
    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
          upsert: async () => ({ data: null, error: null }),
        }
      },
    } as never

    const result = await handoffResidentToManager(admin, {
      clientId: 'client-1',
      phone: '972501234567',
      lang: 'he',
      outboundSource: 'ai_chat',
    })

    expect(result.persisted).toBe(false)
    expect(mockPush).toHaveBeenCalled()
    expect(mockPersist).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ outboundSource: 'ai_chat' })
    )
  })
})
