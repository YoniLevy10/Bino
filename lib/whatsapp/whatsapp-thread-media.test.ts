import { describe, expect, it } from 'vitest'
import {
  applyThreadMediaUrls,
  collectThreadMediaIds,
  isWhatsAppMediaPlaceholder,
} from './whatsapp-thread-media'

describe('ticket WhatsApp thread media', () => {
  it('collects media ids from the conversation', () => {
    expect(
      collectThreadMediaIds([
        { interactive_payload: { whatsapp_media_id: 'vid-1', whatsapp_media_kind: 'video' } },
        { interactive_payload: null },
        { interactive_payload: { whatsapp_media_id: 'img-1', whatsapp_media_kind: 'image' } },
      ])
    ).toEqual(['vid-1', 'img-1'])
  })

  it('shows a saved file on the matching chat message', () => {
    const messages = applyThreadMediaUrls(
      [
        {
          id: 'm1',
          interactive_payload: { whatsapp_media_id: 'vid-1', whatsapp_media_kind: 'video' },
        },
      ],
      new Map([['vid-1', { url: 'https://files.example/video.mp4', mime: 'video/mp4' }]])
    )
    expect(messages[0]?.media_url).toBe('https://files.example/video.mp4')
    expect(messages[0]?.media_mime).toBe('video/mp4')
  })

  it('treats the stored video label as a placeholder', () => {
    expect(isWhatsAppMediaPlaceholder('🎬 וידאו', 'video')).toBe(true)
    expect(isWhatsAppMediaPlaceholder('וידאו', 'video')).toBe(true)
    expect(isWhatsAppMediaPlaceholder('יש נזילה ליד הפח', 'video')).toBe(false)
  })
})
