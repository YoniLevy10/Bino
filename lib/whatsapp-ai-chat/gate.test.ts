import { afterEach, describe, expect, it } from 'vitest'
import {
  isClientWhatsAppAiChatEnabled,
  isPhoneAllowedForWhatsAppAiChat,
  isWhatsAppAiChatEnabledForInbound,
  isWhatsAppAiChatMasterEnabled,
} from '@/lib/whatsapp-ai-chat/gate'

const ORIGINAL = process.env.WHATSAPP_AI_CHAT_ENABLED
const ORIGINAL_PILOT = process.env.WHATSAPP_AI_CHAT_PILOT_PHONES

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.WHATSAPP_AI_CHAT_ENABLED
  else process.env.WHATSAPP_AI_CHAT_ENABLED = ORIGINAL
  if (ORIGINAL_PILOT === undefined) delete process.env.WHATSAPP_AI_CHAT_PILOT_PHONES
  else process.env.WHATSAPP_AI_CHAT_PILOT_PHONES = ORIGINAL_PILOT
})

describe('whatsapp ai chat gate', () => {
  it('stays off when the master env is unset, without reading the database', async () => {
    delete process.env.WHATSAPP_AI_CHAT_ENABLED
    expect(isWhatsAppAiChatMasterEnabled()).toBe(false)

    let queried = false
    const admin = {
      from() {
        queried = true
        return this
      },
    }
    const enabled = await isClientWhatsAppAiChatEnabled(admin as never, 'client-1')
    expect(enabled).toBe(false)
    expect(queried).toBe(false)
  })

  it('turns on when the client row is missing, and stays off when the read fails', async () => {
    process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
    const missing = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }
      },
    }
    expect(await isClientWhatsAppAiChatEnabled(missing as never, 'client-1')).toBe(true)

    const failed = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: { message: 'relation does not exist' } }),
            }),
          }),
        }
      },
    }
    expect(await isClientWhatsAppAiChatEnabled(failed as never, 'client-1')).toBe(false)
  })

  it('stays off only when the client row explicitly disables the bot', async () => {
    process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { enabled: false }, error: null }),
            }),
          }),
        }
      },
    }
    expect(await isClientWhatsAppAiChatEnabled(admin as never, 'client-1')).toBe(false)
  })

  it('turns on only for an enabled client row', async () => {
    process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { enabled: true }, error: null }),
            }),
          }),
        }
      },
    }
    expect(await isClientWhatsAppAiChatEnabled(admin as never, 'client-1')).toBe(true)
  })

  it('pilot phone allowlist blocks other senders when set', async () => {
    process.env.WHATSAPP_AI_CHAT_ENABLED = 'true'
    process.env.WHATSAPP_AI_CHAT_PILOT_PHONES = '972548102688'
    expect(isPhoneAllowedForWhatsAppAiChat('972548102688')).toBe(true)
    expect(isPhoneAllowedForWhatsAppAiChat('+972-54-810-2688')).toBe(true)
    expect(isPhoneAllowedForWhatsAppAiChat('972501111111')).toBe(false)

    const admin = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { enabled: true }, error: null }),
            }),
          }),
        }
      },
    }
    expect(await isWhatsAppAiChatEnabledForInbound(admin as never, 'client-1', '972548102688')).toBe(
      true
    )
    expect(await isWhatsAppAiChatEnabledForInbound(admin as never, 'client-1', '972501111111')).toBe(
      false
    )
  })
})
