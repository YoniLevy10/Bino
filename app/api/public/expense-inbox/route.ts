import { NextResponse } from 'next/server'
import { expenseInboxWebhookSchema } from '@/lib/api-body-schemas'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getLogger } from '@/lib/shared/logging'
import {
  ingestExpenseDocument,
  isSenderAllowed,
  localPartFromRecipient,
  sniffMime,
  verifyInboxSignature,
} from '@/lib/automation/expense-inbox'
import { isAutomationEnabled } from '@/lib/automation/flags'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const MAX_BODY = 4_400_000
const DAILY_CAP = 100

/**
 * Inbound expense email forwarded by a mail relay.
 * Headers: x-bino-timestamp (unix seconds), x-bino-signature (hex HMAC-SHA256 of `${timestamp}.${body}`).
 */
export async function POST(req: Request) {
  const secret = process.env.EXPENSE_INBOX_WEBHOOK_SECRET ?? ''
  if (!isAutomationEnabled() || !isBuildingFinancePlatformEnabled() || secret.length < 32) {
    return NextResponse.json({ error: 'unavailable' }, { status: 503 })
  }
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) {
    return NextResponse.json({ error: 'too_large' }, { status: 413 })
  }
  const rawBody = await req.text()
  if (rawBody.length > MAX_BODY) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  const valid = verifyInboxSignature({
    secret,
    timestamp: req.headers.get('x-bino-timestamp'),
    signature: req.headers.get('x-bino-signature'),
    rawBody,
  })
  if (!valid) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
  }
  const parsed = expenseInboxWebhookSchema.safeParse(json)
  if (!parsed.success) return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  const mail = parsed.data

  const local = localPartFromRecipient(mail.to)
  if (!local) return NextResponse.json({ ok: true, ignored: 'unknown_recipient' })
  const admin = getSupabaseAdmin()
  const { data: inbox, error } = await admin
    .from('building_expense_inboxes')
    .select('client_id, project_id, allowed_senders')
    .eq('local_part', local)
    .eq('is_active', true)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'lookup_failed' }, { status: 500 })
  if (!inbox) return NextResponse.json({ ok: true, ignored: 'unknown_recipient' })
  if (!isSenderAllowed((inbox.allowed_senders as string[]) ?? [], mail.from)) {
    return NextResponse.json({ ok: true, ignored: 'sender_not_allowed' })
  }

  const clientId = inbox.client_id as string
  const projectId = inbox.project_id as string
  const { count } = await admin
    .from('expense_inbox_items')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .gte('created_at', new Date(Date.now() - 86_400_000).toISOString())
  if ((count ?? 0) >= DAILY_CAP) return NextResponse.json({ ok: true, ignored: 'daily_cap' })

  const results: string[] = []
  try {
    for (const file of mail.attachments) {
      const bytes = Buffer.from(file.content_base64, 'base64')
      // Skip logos and signature images embedded in emails.
      if (bytes.length < 20_000 && sniffMime(bytes)?.startsWith('image/')) {
        results.push('ignored_image')
        continue
      }
      const res = await ingestExpenseDocument(admin, {
        clientId,
        projectId,
        channel: 'email',
        bytes,
        fileName: file.filename,
        sender: mail.from,
        subject: mail.subject,
        body: mail.text,
      })
      results.push(res.status)
    }
  } catch (e) {
    getLogger().warn('AUTOMATION', 'expense inbox ingest failed', {
      clientId,
      err: e instanceof Error ? e.message : String(e),
    })
    return NextResponse.json({ error: 'ingest_failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, results })
}
