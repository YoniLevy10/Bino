import { describe, expect, it } from 'vitest'
import {
  WHATSAPP_INBOX_DEEP_LINK_PARAM,
  parseWhatsAppInboxConversationId,
  whatsappInboxConversationPath,
} from '@/lib/whatsapp/whatsapp-inbox-deep-link'

describe('whatsapp inbox deep link', () => {
  it('builds path with conversation id', () => {
    expect(whatsappInboxConversationPath('abc-123')).toBe('/whatsapp-inbox?c=abc-123')
  })

  it('parses conversation id from search params', () => {
    const params = new URLSearchParams(`${WHATSAPP_INBOX_DEEP_LINK_PARAM}=abc-123&x=1`)
    expect(parseWhatsAppInboxConversationId(params)).toBe('abc-123')
    params.delete(WHATSAPP_INBOX_DEEP_LINK_PARAM)
    expect(parseWhatsAppInboxConversationId(params)).toBeNull()
  })
})
