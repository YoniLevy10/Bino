import { NextResponse } from 'next/server'
import { requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { sanitizeId } from '@/lib/api-validation'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { uploadTicketAttachments } from '@/lib/tickets/ticket-attachment-upload'
import { createServerSignedAttachmentUrl } from '@/lib/tickets/ticket-attachment-url'

/**
 * Manager / iOS shell: attach a photo (or file) to an existing ticket.
 * Used by the native camera bridge so NSCameraUsageDescription is exercised.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response

    const { admin, clientId, userId } = auth.ctx
    const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'ticket-attachments')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
    }

    const formData = await req.formData()
    const ticketId = sanitizeId(formData.get('ticket_id')?.toString() ?? null)
    const file = formData.get('file')

    if (!ticketId || !(file instanceof File)) {
      return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
    }

    const { data: ticket, error: ticketError } = await admin
      .from('tickets')
      .select('id, client_id')
      .eq('id', ticketId)
      .eq('client_id', clientId)
      .is('deleted_at', null)
      .maybeSingle()

    if (ticketError || !ticket) {
      return NextResponse.json({ error: 'תקלה לא נמצאה' }, { status: 404 })
    }

    const uploadResult = await uploadTicketAttachments(admin, ticketId, [file], 'web')
    if (uploadResult.success < 1) {
      return NextResponse.json(
        { error: uploadResult.warning || 'העלאה נכשלה' },
        { status: 400 }
      )
    }

    const { data: latest } = await admin
      .from('ticket_attachments')
      .select('id, file_name, file_url, mime_type, attachment_type, created_at')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const publicUrl =
      latest?.file_url != null
        ? await createServerSignedAttachmentUrl(admin, latest.file_url as string)
        : null

    return NextResponse.json({
      ok: true,
      attachment: latest
        ? {
            ...latest,
            public_url: publicUrl,
          }
        : null,
    })
  } catch (e) {
    console.error('[tickets/attachments]', e)
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
