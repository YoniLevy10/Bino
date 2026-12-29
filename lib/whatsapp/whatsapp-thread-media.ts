import { parseWhatsAppMessageMediaPayload } from '@/lib/whatsapp/whatsapp-message-media'

export type ThreadMediaMessage = object

function mediaPayload(message: ThreadMediaMessage): Record<string, unknown> | null {
  if (!('interactive_payload' in message)) return null
  const payload = message.interactive_payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  return payload as Record<string, unknown>
}

export type StoredThreadMedia = {
  url: string
  mime: string | null
}

const MEDIA_ID_LIMIT = 40

/** WhatsApp media ids referenced by messages in a ticket thread. */
export function collectThreadMediaIds(messages: ThreadMediaMessage[]): string[] {
  const ids = new Set<string>()
  for (const message of messages) {
    const ref = parseWhatsAppMessageMediaPayload(mediaPayload(message))
    if (ref) ids.add(ref.mediaId)
    if (ids.size >= MEDIA_ID_LIMIT) break
  }
  return [...ids]
}

/** Attach a stored ticket file to the chat message that carried the same WhatsApp media id. */
export function applyThreadMediaUrls<T extends ThreadMediaMessage>(
  messages: T[],
  media: Map<string, StoredThreadMedia>
): Array<T & { media_url: string | null; media_mime: string | null }> {
  return messages.map((message) => {
    const ref = parseWhatsAppMessageMediaPayload(mediaPayload(message))
    const hit = ref ? media.get(ref.mediaId) : undefined
    return {
      ...message,
      media_url: hit?.url ?? null,
      media_mime: hit?.mime ?? null,
    }
  })
}

export function isWhatsAppMediaPlaceholder(body: string | null | undefined, messageType?: string | null): boolean {
  const text = body?.trim() ?? ''
  if (!text) return true
  if (messageType !== 'image' && messageType !== 'video') return false
  return /^(?:📷\s*)?(?:🎬\s*)?(?:תמונה|וידאו|סרטון)$/.test(text)
}
