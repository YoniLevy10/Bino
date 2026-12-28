import { sanitizeWhatsAppProfileName } from '@/lib/whatsapp/whatsapp-profile-name'

export type ParsedWhatsAppMessage = {
  from: string
  messageType: string
  textBody: string
  messageId?: string
  mediaId?: string
  mediaType?: 'image' | 'audio' | 'video' | 'document'
  /** Document caption and file name, kept apart from textBody. */
  documentCaption?: string
  documentName?: string
  location?: { lat: number; lng: number; name?: string; address?: string }
  /** Meta interactive list/button reply id */
  interactiveReplyId?: string
  interactiveReplyTitle?: string
  /** Present when Meta sends type=unsupported (e.g. 131060 placeholder before real media). */
  unsupportedErrorCode?: number
  /** Display name from the webhook contacts array. Suggestion only, not a saved resident name. */
  profileName?: string
}

/**
 * Heuristic: does this message look like a building / address lookup (not a greeting)?
 * Supports both Hebrew and English addresses.
 */
export function isAddressLikeText(text: string): boolean {
  const t = text.trim()
  if (t.length < 2) return false

  // Any digit → likely a street number or building number
  if (/\d/.test(t)) return true

  // Hebrew address cues
  const hebrewAddressCues = [
    'רחוב', 'רח׳', 'כתובת',
    'בניין', 'בנין', 'בניי',
    'דירה', 'קומה', 'כניסה',
    'שדרה', 'שד׳', 'מגרש',
    'יישוב', 'שכונה',
    'פינת', 'מספר',
  ]
  if (hebrewAddressCues.some((cue) => t.includes(cue))) return true

  // English address cues (case-insensitive)
  const tLower = t.toLowerCase()
  const englishAddressCues = [
    'street', ' st ', 'avenue', ' ave', 'blvd', 'boulevard',
    'road', ' rd ', 'lane', 'drive', ' dr ', 'court', 'place',
    'building', 'floor', 'apt ', 'apartment', 'unit ', 'entrance',
  ]
  if (englishAddressCues.some((cue) => tLower.includes(cue))) return true

  // Short Hebrew-only token (e.g. building nickname)
  if (/^[֐-׿]{3,40}$/.test(t)) return true

  // Short Latin-only token — could be an English building/street name
  if (/^[A-Za-z]{3,30}$/.test(t)) return true

  const words = t.split(/\s+/).filter(Boolean)

  // Two Hebrew words — street name without number (e.g. "הרצל כהן")
  const hebrewWord = /[֐-׿]{2,}/
  if (
    words.length === 2 &&
    t.length >= 12 &&
    words.every((w) => hebrewWord.test(w) || /^[\s,.-]+$/.test(w))
  ) {
    return true
  }

  // Two Latin words — English street name (e.g. "Ben Gurion")
  const latinWord = /^[A-Za-z]{2,}$/
  if (words.length === 2 && words.every((w) => latinWord.test(w))) return true

  return false
}

/** Meta Cloud API: receiving phone number ID (identifies which Bino tenant / WhatsApp line). */
export function extractWhatsAppPhoneNumberId(body: unknown): string | null {
  const bodyRecord = body as Record<string, unknown>
  const entry = (bodyRecord.entry as unknown[])?.[0] as Record<string, unknown>
  const change = (entry?.changes as unknown[])?.[0] as Record<string, unknown>
  const value = change?.value as Record<string, unknown>
  const metadata = value?.metadata as Record<string, unknown>
  const id = metadata?.phone_number_id
  return typeof id === 'string' && id.length > 0 ? id : null
}

function parseWhatsAppMessageRecord(message: Record<string, unknown>): ParsedWhatsAppMessage {
  const mid = message?.id
  const result: ParsedWhatsAppMessage = {
    from: String(message?.from || ''),
    messageType: String(message?.type || ''),
    textBody: String((message?.text as Record<string, unknown>)?.body || '').trim(),
    messageId: typeof mid === 'string' && mid.length > 0 ? mid : undefined,
  }

  if (message?.type === 'unsupported') {
    const errors = message?.errors as unknown[] | undefined
    const first = errors?.[0] as { code?: number } | undefined
    if (typeof first?.code === 'number') {
      result.unsupportedErrorCode = first.code
    }
  }

  if (message?.type === 'image' && (message?.image as Record<string, unknown>)?.id) {
    const image = message.image as Record<string, unknown>
    result.mediaId = String(image.id)
    result.mediaType = 'image'
    const caption = typeof image.caption === 'string' ? image.caption.trim() : ''
    if (caption) result.textBody = caption
  } else if (message?.type === 'audio' && (message?.audio as Record<string, unknown>)?.id) {
    result.mediaId = String((message.audio as Record<string, unknown>).id)
    result.mediaType = 'audio'
  } else if (message?.type === 'video' && (message?.video as Record<string, unknown>)?.id) {
    const video = message.video as Record<string, unknown>
    result.mediaId = String(video.id)
    result.mediaType = 'video'
    const caption = typeof video.caption === 'string' ? video.caption.trim() : ''
    if (caption) result.textBody = caption
  } else if (message?.type === 'document' && (message?.document as Record<string, unknown>)?.id) {
    const doc = message.document as Record<string, unknown>
    result.mediaId = String(doc.id)
    result.mediaType = 'document'
    if (typeof doc.caption === 'string' && doc.caption.trim()) result.documentCaption = doc.caption.trim()
    if (typeof doc.filename === 'string' && doc.filename.trim()) result.documentName = doc.filename.trim()
  }

  if (message?.type === 'location') {
    const loc = message?.location as Record<string, unknown> | undefined
    const lat = loc?.latitude != null ? Number(loc.latitude) : Number.NaN
    const lng = loc?.longitude != null ? Number(loc.longitude) : Number.NaN
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      result.location = {
        lat,
        lng,
        name: typeof loc?.name === 'string' ? loc.name : undefined,
        address: typeof loc?.address === 'string' ? loc.address : undefined,
      }
    }
  }

  if (message?.type === 'interactive') {
    const interactive = message?.interactive as Record<string, unknown> | undefined
    const interactiveType = String(interactive?.type || '')
    if (interactiveType === 'button_reply') {
      const br = interactive?.button_reply as Record<string, unknown> | undefined
      result.interactiveReplyId = typeof br?.id === 'string' ? br.id : undefined
      result.interactiveReplyTitle = typeof br?.title === 'string' ? br.title : undefined
      result.textBody = result.interactiveReplyTitle || result.interactiveReplyId || ''
    } else if (interactiveType === 'list_reply') {
      const lr = interactive?.list_reply as Record<string, unknown> | undefined
      result.interactiveReplyId = typeof lr?.id === 'string' ? lr.id : undefined
      result.interactiveReplyTitle = typeof lr?.title === 'string' ? lr.title : undefined
      result.textBody = result.interactiveReplyTitle || result.interactiveReplyId || ''
    }
  }

  // Legacy template quick-reply: Meta sometimes sends type=button with payload/text.
  if (message?.type === 'button') {
    const btn = message?.button as Record<string, unknown> | undefined
    const payload = typeof btn?.payload === 'string' ? btn.payload : undefined
    const text = typeof btn?.text === 'string' ? btn.text : undefined
    result.interactiveReplyId = payload || text
    result.interactiveReplyTitle = text || payload
    result.textBody = result.interactiveReplyTitle || result.interactiveReplyId || ''
  }

  return result
}

/** First message only — kept for callers/tests; prefer parseAllIncomingWhatsAppMessages. */
export function parseIncomingWhatsAppMessage(body: unknown): ParsedWhatsAppMessage | null {
  const all = parseAllIncomingWhatsAppMessages(body)
  return all[0] ?? null
}

/**
 * Audit #14: Meta may batch multiple entries/changes/messages in one POST.
 * Returns every inbound message in webhook order.
 */
export function parseAllIncomingWhatsAppMessages(body: unknown): ParsedWhatsAppMessage[] {
  const bodyRecord = body as Record<string, unknown>
  const entries = Array.isArray(bodyRecord.entry) ? (bodyRecord.entry as unknown[]) : []
  const out: ParsedWhatsAppMessage[] = []

  for (const entryUnknown of entries) {
    const entry = entryUnknown as Record<string, unknown>
    const changes = Array.isArray(entry?.changes) ? (entry.changes as unknown[]) : []
    for (const changeUnknown of changes) {
      const change = changeUnknown as Record<string, unknown>
      const value = change?.value as Record<string, unknown>
      const messages = Array.isArray(value?.messages) ? (value.messages as unknown[]) : []
      for (const msgUnknown of messages) {
        if (!msgUnknown || typeof msgUnknown !== 'object') continue
        const parsed = parseWhatsAppMessageRecord(msgUnknown as Record<string, unknown>)
        const profileName = whatsAppProfileNameForSender(value, parsed.from)
        if (profileName) parsed.profileName = profileName
        out.push(parsed)
      }
    }
  }

  return out
}

function whatsAppProfileNameForSender(
  value: Record<string, unknown> | undefined,
  from: string
): string | null {
  if (!value) return null
  const fromDigits = from.replace(/\D/g, '')
  if (!fromDigits) return null
  const contacts = Array.isArray(value.contacts) ? value.contacts : []
  for (const contactUnknown of contacts) {
    if (!contactUnknown || typeof contactUnknown !== 'object') continue
    const contact = contactUnknown as Record<string, unknown>
    const waId = String(contact.wa_id || '').replace(/\D/g, '')
    if (!waId || waId !== fromDigits) continue
    const profile = contact.profile
    const rawName =
      profile && typeof profile === 'object' ? (profile as Record<string, unknown>).name : undefined
    const name = sanitizeWhatsAppProfileName(rawName)
    if (name) return name
  }
  return null
}
