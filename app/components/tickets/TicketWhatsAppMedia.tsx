'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import { whatsappUiFetch } from '@/lib/whatsapp/whatsapp-ui-fetch'
import { parseWhatsAppMessageMediaPayload } from '@/lib/whatsapp/whatsapp-message-media'

type Message = {
  id: string
  message_type?: string | null
  media_url?: string | null
  media_mime?: string | null
  interactive_payload?: Record<string, unknown> | null
}

type Props = {
  message: Message
  fallbackText: string
  allowMetaFallback?: boolean
}

export function TicketWhatsAppMedia({ message, fallbackText, allowMetaFallback = false }: Props) {
  const storedUrl = message.media_url?.trim() || null
  const storedMime = message.media_mime ?? ''
  const ref = parseWhatsAppMessageMediaPayload(message.interactive_payload ?? null)
  const kind =
    storedMime.startsWith('video/') || message.message_type === 'video' || ref?.kind === 'video'
      ? 'video'
      : 'image'
  const canFetch = allowMetaFallback && !storedUrl && !!ref && (ref.kind === 'image' || ref.kind === 'video')

  const [fetchedUrl, setFetchedUrl] = useState<string | null>(null)
  const [fetchedMime, setFetchedMime] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!canFetch) return
    let active = true
    let objectUrl: string | null = null
    void (async () => {
      try {
        const res = await whatsappUiFetch(`/api/whatsapp/media?message_id=${encodeURIComponent(message.id)}`)
        if (!res.ok) {
          if (active) setFailed(true)
          return
        }
        const blob = await res.blob()
        objectUrl = URL.createObjectURL(blob)
        if (active) {
          setFetchedMime(blob.type)
          setFetchedUrl(objectUrl)
        }
      } catch {
        if (active) setFailed(true)
      }
    })()
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [canFetch, message.id])

  const url = storedUrl || fetchedUrl
  const mime = storedUrl ? storedMime : fetchedMime
  const showVideo = kind === 'video' || mime.startsWith('video/')

  if (!url) {
    if (canFetch && !failed) return <span style={styles.muted}>טוען מדיה…</span>
    return <span style={styles.text}>{fallbackText}</span>
  }

  if (showVideo) {
    return (
      <video
        src={url}
        controls
        playsInline
        preload="metadata"
        style={styles.media}
        aria-label="סרטון מהשיחה"
      />
    )
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={fallbackText || 'תמונה מהשיחה'} style={styles.media} loading="lazy" />
  )
}

const styles: Record<string, CSSProperties> = {
  text: { whiteSpace: 'pre-wrap' },
  muted: { fontSize: 13, color: '#667781' },
  media: {
    display: 'block',
    maxWidth: '100%',
    maxHeight: 'min(280px, 45dvh)',
    width: 'auto',
    height: 'auto',
    borderRadius: 6,
    background: '#000',
  },
}
