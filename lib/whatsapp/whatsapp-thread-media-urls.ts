import type { SupabaseClient } from '@supabase/supabase-js'
import { createServerSignedAttachmentUrl } from '@/lib/tickets/ticket-attachment-url'
import {
  applyThreadMediaUrls,
  collectThreadMediaIds,
  type StoredThreadMedia,
  type ThreadMediaMessage,
} from '@/lib/whatsapp/whatsapp-thread-media'

type AttachmentRow = {
  whatsapp_media_id: string | null
  file_url: string | null
  mime_type: string | null
  ticket_id: string
}

/**
 * Resolve chat media from files already saved on this company's tickets.
 * Older photos stay visible after Meta expires the original media id.
 */
export async function attachStoredThreadMedia<T extends ThreadMediaMessage>(
  admin: SupabaseClient,
  clientId: string,
  messages: T[]
): Promise<Array<T & { media_url: string | null; media_mime: string | null }>> {
  const mediaIds = collectThreadMediaIds(messages)
  if (mediaIds.length === 0) return applyThreadMediaUrls(messages, new Map())

  const { data: rows, error } = await admin
    .from('ticket_attachments')
    .select('whatsapp_media_id, file_url, mime_type, ticket_id')
    .in('whatsapp_media_id', mediaIds)
    .limit(120)

  if (error || !rows?.length) return applyThreadMediaUrls(messages, new Map())

  const ticketIds = [...new Set((rows as AttachmentRow[]).map((row) => row.ticket_id).filter(Boolean))]
  const { data: tickets } = await admin
    .from('tickets')
    .select('id')
    .eq('client_id', clientId)
    .in('id', ticketIds)
    .limit(120)

  const allowed = new Set((tickets ?? []).map((ticket) => ticket.id as string))
  const chosen = new Map<string, AttachmentRow>()
  for (const row of rows as AttachmentRow[]) {
    const mediaId = row.whatsapp_media_id?.trim()
    if (!mediaId || !row.file_url || !allowed.has(row.ticket_id) || chosen.has(mediaId)) continue
    chosen.set(mediaId, row)
  }

  const signed = new Map<string, StoredThreadMedia>()
  await Promise.all(
    [...chosen.entries()].map(async ([mediaId, row]) => {
      const url = await createServerSignedAttachmentUrl(admin, row.file_url!)
      if (url) signed.set(mediaId, { url, mime: row.mime_type })
    })
  )

  return applyThreadMediaUrls(messages, signed)
}
