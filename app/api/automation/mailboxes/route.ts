import { NextResponse } from 'next/server'
import { expenseMailboxBodySchema } from '@/lib/api-body-schemas'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { createMailConnectLink, deleteConnectedAccount, isComposioMailEnabled } from '@/lib/composio/composio-connections'
import { getLogger } from '@/lib/shared/logging'
import { MAILBOX_SELECT, refreshMailbox, syncClientMailboxes, type Mailbox } from '@/lib/automation/mailbox'
import { automationError, automationRead, automationWrite } from '@/lib/automation/route'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const auth = await automationRead()
  if (!auth.ok) return auth.response
  if (!isComposioMailEnabled()) return NextResponse.json({ enabled: false, mailboxes: [] })
  const { data, error } = await auth.ctx.admin
    .from('expense_mailboxes')
    .select('id, provider, email_address, status, last_synced_at, last_error, created_at')
    .eq('client_id', auth.ctx.clientId)
    .order('created_at')
    .limit(10)
  if (error) return automationError('טעינת תיבות המייל נכשלה', 500)
  return NextResponse.json({ enabled: true, mailboxes: data ?? [] })
}

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-mailboxes', expenseMailboxBodySchema)
  if (!auth.ok) return auth.response
  if (!isComposioMailEnabled() || !isBuildingFinancePlatformEnabled()) {
    return automationError('חיבור תיבות מייל כבוי', 503)
  }
  const { admin, clientId, userId, role } = auth.ctx
  const body = auth.body
  try {
    if (body.action === 'sync') {
      return NextResponse.json({ ok: true, ingested: await syncClientMailboxes(admin, clientId) })
    }
    if (role !== 'admin') return automationError('רק מנהל מערכת יכול לנהל תיבות מייל', 403)

    if (body.action === 'refresh_pending') {
      const { data } = await admin.from('expense_mailboxes').select(MAILBOX_SELECT).eq('client_id', clientId).eq('status', 'pending').limit(5)
      let connected = 0
      for (const box of (data ?? []) as Mailbox[]) {
        if ((await refreshMailbox(admin, box)).status === 'active') connected++
      }
      return NextResponse.json({ ok: true, connected })
    }

    if (body.action === 'connect') {
      const { data: existing } = await admin
        .from('expense_mailboxes')
        .select('id, status, connected_account_id')
        .eq('client_id', clientId)
        .limit(10)
      const rows = existing ?? []
      for (const stale of rows.filter((r) => r.status === 'pending')) {
        await deleteConnectedAccount(stale.connected_account_id as string).catch(() => {})
        await admin.from('expense_mailboxes').delete().eq('id', stale.id).eq('client_id', clientId)
      }
      if (rows.filter((r) => r.status !== 'pending').length >= 5) return automationError('אפשר לחבר עד 5 תיבות מייל')

      const mailboxId = crypto.randomUUID()
      const callback = new URL(body.native ? '/api/public/mail-connect-return' : '/automation', new URL(req.url).origin)
      callback.searchParams.set('mailbox', mailboxId)
      const link = await createMailConnectLink(clientId, body.provider, callback.toString())
      const { error } = await admin.from('expense_mailboxes').insert({
        id: mailboxId,
        client_id: clientId,
        provider: body.provider,
        connected_account_id: link.accountId,
        created_by: userId,
      })
      if (error) {
        await deleteConnectedAccount(link.accountId).catch(() => {})
        return automationError('שמירת החיבור נכשלה', 500)
      }
      return NextResponse.json({ ok: true, url: link.url })
    }

    const { data } = await admin
      .from('expense_mailboxes')
      .select(MAILBOX_SELECT)
      .eq('id', body.mailbox_id)
      .eq('client_id', clientId)
      .maybeSingle()
    const box = data as Mailbox | null
    if (!box) return automationError('תיבת המייל לא נמצאה', 404)
    if (body.action === 'refresh') {
      const next = await refreshMailbox(admin, box)
      return NextResponse.json({ ok: true, status: next.status })
    }
    await deleteConnectedAccount(box.connected_account_id).catch((e: unknown) => {
      getLogger().warn('AUTOMATION', 'mailbox disconnect failed', { err: e instanceof Error ? e.message : String(e) })
    })
    await admin.from('expense_mailboxes').delete().eq('id', box.id).eq('client_id', clientId)
    return NextResponse.json({ ok: true })
  } catch (e) {
    getLogger().warn('AUTOMATION', 'mailbox action failed', { err: e instanceof Error ? e.message : String(e) })
    return automationError('החיבור לתיבת המייל נכשל', 502)
  }
}
