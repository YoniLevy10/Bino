/** Canonical query param for opening a WhatsApp inbox thread. */
export const WHATSAPP_INBOX_DEEP_LINK_PARAM = 'c' as const

export function whatsappInboxConversationPath(conversationId: string): string {
  return `/whatsapp-inbox?${WHATSAPP_INBOX_DEEP_LINK_PARAM}=${encodeURIComponent(conversationId)}`
}

export function parseWhatsAppInboxConversationId(
  params: URLSearchParams | { get(name: string): string | null }
): string | null {
  const id = params.get(WHATSAPP_INBOX_DEEP_LINK_PARAM)?.trim()
  return id || null
}

export function setWhatsAppInboxDeepLinkInUrl(conversationId: string | null): void {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  if (conversationId) {
    params.set(WHATSAPP_INBOX_DEEP_LINK_PARAM, conversationId)
  } else {
    params.delete(WHATSAPP_INBOX_DEEP_LINK_PARAM)
  }
  const qs = params.toString()
  const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname
  window.history.replaceState(null, '', next)
}
