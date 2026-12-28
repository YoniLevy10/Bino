import type { SupabaseClient } from '@supabase/supabase-js'
import { RECEIPT_MAX_BYTES } from '@/lib/building-finance/receipt-storage'
import {
  getConnectedAccountStatus,
  isComposioMailEnabled,
  MailProxyError,
  proxyGet,
  type MailProvider,
} from '@/lib/composio/composio-connections'
import { ingestExpenseDocument, isSenderAllowed, sniffMime } from '@/lib/automation/expense-inbox'
import { senderAddress } from '@/lib/automation/expense-extract'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const GRAPH = 'https://graph.microsoft.com/v1.0/me'
const MAX_MESSAGES = 20

export type Mailbox = {
  id: string
  client_id: string
  provider: MailProvider
  connected_account_id: string
  email_address: string | null
  status: string
  last_synced_at: string | null
}

export const MAILBOX_SELECT = 'id, client_id, provider, connected_account_id, email_address, status, last_synced_at'

export type BuildingMailRule = {
  project_id: string
  local_part: string
  allowed_senders: string[]
  match_keywords: string[]
  project_name: string
}

type Attachment = { id: string; filename: string; size: number; mime: string; inline?: string }
type MailMessage = {
  id: string
  from: string
  to: string[]
  subject: string
  body: string
  attachments: Attachment[]
}

/** Per-building address on a connected mailbox, e.g. office+b123@gmail.com. */
export function plusAddress(mailbox: string | null, localPart: string): string | null {
  const [user, domain] = (mailbox ?? '').split('@')
  if (!user || !domain) return null
  return `${user.split('+')[0]}+${localPart}@${domain}`
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/["'׳״]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function containsPhrase(haystack: string, phrase: string): boolean {
  const p = normalize(phrase)
  return p.length >= 3 && ` ${haystack} `.includes(` ${p} `)
}

/**
 * Pick the single building a message belongs to.
 * Order: per-building address, keywords, building name, then a sender allowed by one building.
 */
export function routeMailToBuilding(
  msg: { from: string; to: string[]; subject: string; body: string; filenames: string[] },
  rules: BuildingMailRule[]
): string | null {
  const tagged = new Set(msg.to.map((t) => senderAddress(t)?.split('@')[0].split('+')[1]).filter(Boolean))
  const byTag = rules.filter((r) => tagged.has(r.local_part))
  if (byTag.length === 1) return byTag[0].project_id

  const text = normalize([msg.subject, msg.body.slice(0, 5000), ...msg.filenames].join(' '))
  const byKeyword = rules.filter((r) => r.match_keywords.some((k) => containsPhrase(text, k)))
  if (byKeyword.length === 1) return byKeyword[0].project_id
  if (byKeyword.length > 1) return null

  const byName = rules.filter((r) => containsPhrase(text, r.project_name))
  if (byName.length === 1) return byName[0].project_id

  const bySender = rules.filter((r) => r.allowed_senders.length > 0 && isSenderAllowed(r.allowed_senders, msg.from))
  return bySender.length === 1 ? bySender[0].project_id : null
}

const EXPENSE_WORDS = /(חשבונית|קבלה|חשבון|דרישת תשלום|invoice|receipt|bill)/i

export function looksLikeExpense(msg: { from: string; to: string[]; subject: string; filenames: string[] }, rules: BuildingMailRule[]) {
  const tagged = msg.to.some((t) => {
    const tag = senderAddress(t)?.split('@')[0].split('+')[1]
    return tag && rules.some((r) => r.local_part === tag)
  })
  if (tagged) return true
  if (rules.some((r) => r.allowed_senders.length > 0 && isSenderAllowed(r.allowed_senders, msg.from))) return true
  return EXPENSE_WORDS.test([msg.subject, ...msg.filenames].join(' '))
}

function isDocument(a: Attachment): boolean {
  if (a.size > RECEIPT_MAX_BYTES) return false
  const name = a.filename.toLowerCase()
  if (a.mime === 'application/pdf' || name.endsWith('.pdf')) return true
  const image = /^image\/(jpeg|png|webp)$/.test(a.mime) || /\.(jpe?g|png|webp)$/.test(name)
  return image && a.size >= 20_000
}

type GmailPart = {
  mimeType?: string
  filename?: string
  headers?: Array<{ name: string; value: string }>
  body?: { attachmentId?: string; size?: number; data?: string }
  parts?: GmailPart[]
}

export function parseGmailMessage(raw: { id: string; snippet?: string; payload?: GmailPart }): MailMessage {
  const headers = raw.payload?.headers ?? []
  const header = (n: string) => headers.filter((h) => h.name.toLowerCase() === n).map((h) => h.value)
  const attachments: Attachment[] = []
  let body = ''
  const walk = (part: GmailPart | undefined) => {
    if (!part) return
    if (part.filename && (part.body?.attachmentId || part.body?.data)) {
      attachments.push({
        id: part.body.attachmentId ?? '',
        filename: part.filename,
        size: part.body.size ?? 0,
        mime: part.mimeType ?? '',
        inline: part.body.data,
      })
    } else if (part.mimeType === 'text/plain' && part.body?.data && !body) {
      body = Buffer.from(part.body.data, 'base64url').toString('utf8').slice(0, 10_000)
    }
    part.parts?.forEach(walk)
  }
  walk(raw.payload)
  return {
    id: raw.id,
    from: header('from')[0] ?? '',
    to: [...header('delivered-to'), ...header('to'), ...header('cc'), ...header('x-original-to')].flatMap((v) =>
      v.split(',')
    ),
    subject: header('subject')[0] ?? '',
    body: body || raw.snippet || '',
    attachments,
  }
}

type GraphAddress = { emailAddress?: { name?: string; address?: string } }
type GraphMessage = {
  id: string
  subject?: string
  from?: GraphAddress
  toRecipients?: GraphAddress[]
  ccRecipients?: GraphAddress[]
  bodyPreview?: string
}

export function parseOutlookMessage(raw: GraphMessage): MailMessage {
  const f = raw.from?.emailAddress
  return {
    id: raw.id,
    from: f?.address ? (f.name ? `${f.name.replace(/[<>"]/g, '')} <${f.address}>` : f.address) : '',
    to: [...(raw.toRecipients ?? []), ...(raw.ccRecipients ?? [])].map((r) => r.emailAddress?.address ?? '').filter(Boolean),
    subject: raw.subject ?? '',
    body: raw.bodyPreview ?? '',
    attachments: [],
  }
}

export async function mailboxAddress(clientId: string, provider: MailProvider, accountId: string): Promise<string | null> {
  if (provider === 'gmail') {
    const p = await proxyGet<{ emailAddress?: string }>(clientId, accountId, `${GMAIL}/profile`)
    return p.emailAddress?.toLowerCase() ?? null
  }
  const p = await proxyGet<{ mail?: string; userPrincipalName?: string }>(clientId, accountId, GRAPH, {
    $select: 'mail,userPrincipalName',
  })
  return (p.mail || p.userPrincipalName)?.toLowerCase() ?? null
}

/** Promote a pending connection once the owner finished signing in. */
export async function refreshMailbox(admin: SupabaseClient, box: Mailbox): Promise<Mailbox> {
  const status = await getConnectedAccountStatus(box.connected_account_id)
  if (status !== 'ACTIVE') {
    if (['FAILED', 'EXPIRED', 'REVOKED'].includes(status)) {
      await admin
        .from('expense_mailboxes')
        .update({ status: 'error', last_error: status })
        .eq('id', box.id)
        .eq('client_id', box.client_id)
      return { ...box, status: 'error' }
    }
    return box
  }
  const email = await mailboxAddress(box.client_id, box.provider, box.connected_account_id)
  await admin
    .from('expense_mailboxes')
    .update({ status: 'active', email_address: email, last_error: null })
    .eq('id', box.id)
    .eq('client_id', box.client_id)
  return { ...box, status: 'active', email_address: email }
}

async function loadRules(admin: SupabaseClient, clientId: string): Promise<BuildingMailRule[]> {
  const { data } = await admin
    .from('building_expense_inboxes')
    .select('project_id, local_part, allowed_senders, match_keywords, projects ( name )')
    .eq('client_id', clientId)
    .eq('is_active', true)
    .limit(300)
  return (data ?? []).map((r) => {
    const p = r.projects as unknown as { name?: string } | Array<{ name?: string }> | null
    const project = Array.isArray(p) ? p[0] : p
    return {
      project_id: r.project_id as string,
      local_part: r.local_part as string,
      allowed_senders: (r.allowed_senders as string[]) ?? [],
      match_keywords: (r.match_keywords as string[]) ?? [],
      project_name: project?.name ?? '',
    }
  })
}

async function listMessages(box: Mailbox, since: Date): Promise<Array<{ id: string; msg?: MailMessage }>> {
  if (box.provider === 'gmail') {
    const res = await proxyGet<{ messages?: Array<{ id: string }> }>(box.client_id, box.connected_account_id, `${GMAIL}/messages`, {
      q: `has:attachment -in:sent -in:spam -in:trash after:${Math.floor(since.getTime() / 1000)}`,
      maxResults: '50',
    })
    return (res.messages ?? []).map((m) => ({ id: m.id }))
  }
  const res = await proxyGet<{ value?: GraphMessage[] }>(box.client_id, box.connected_account_id, `${GRAPH}/mailFolders/inbox/messages`, {
    $filter: `receivedDateTime ge ${since.toISOString()} and hasAttachments eq true`,
    $orderby: 'receivedDateTime desc',
    $select: 'id,subject,from,toRecipients,ccRecipients,bodyPreview',
    $top: '50',
  })
  return (res.value ?? []).map((m) => ({ id: m.id, msg: parseOutlookMessage(m) }))
}

async function loadMessage(box: Mailbox, id: string, known?: MailMessage): Promise<MailMessage> {
  const enc = encodeURIComponent(id)
  if (box.provider === 'gmail') {
    return parseGmailMessage(await proxyGet(box.client_id, box.connected_account_id, `${GMAIL}/messages/${enc}`, { format: 'full' }))
  }
  const msg = known ?? parseOutlookMessage(await proxyGet(box.client_id, box.connected_account_id, `${GRAPH}/messages/${enc}`))
  const res = await proxyGet<{ value?: Array<{ id: string; name?: string; size?: number; contentType?: string; isInline?: boolean }> }>(
    box.client_id,
    box.connected_account_id,
    `${GRAPH}/messages/${enc}/attachments`,
    { $select: 'id,name,size,contentType,isInline' }
  )
  msg.attachments = (res.value ?? [])
    .filter((a) => !a.isInline)
    .map((a) => ({ id: a.id, filename: a.name ?? '', size: a.size ?? 0, mime: a.contentType ?? '' }))
  return msg
}

async function download(box: Mailbox, messageId: string, a: Attachment): Promise<Buffer> {
  if (a.inline) return Buffer.from(a.inline, 'base64url')
  const m = encodeURIComponent(messageId)
  const id = encodeURIComponent(a.id)
  if (box.provider === 'gmail') {
    const res = await proxyGet<{ data?: string }>(box.client_id, box.connected_account_id, `${GMAIL}/messages/${m}/attachments/${id}`)
    return Buffer.from(res.data ?? '', 'base64url')
  }
  const res = await proxyGet<{ contentBytes?: string }>(box.client_id, box.connected_account_id, `${GRAPH}/messages/${m}/attachments/${id}`)
  return Buffer.from(res.contentBytes ?? '', 'base64')
}

export async function syncMailbox(admin: SupabaseClient, box: Mailbox, rules: BuildingMailRule[]) {
  const now = new Date()
  // Overlap the previous run; processed ids keep this idempotent.
  const since = box.last_synced_at
    ? new Date(Math.max(Date.parse(box.last_synced_at) - 3_600_000, now.getTime() - 7 * 86_400_000))
    : new Date(now.getTime() - 3 * 86_400_000)
  const listed = await listMessages(box, since)
  const ids = listed.map((m) => m.id)
  const { data: seenRows } = ids.length
    ? await admin.from('expense_mailbox_messages').select('message_id').eq('mailbox_id', box.id).in('message_id', ids)
    : { data: [] }
  const seen = new Set((seenRows ?? []).map((r) => r.message_id as string))
  const fresh = listed.filter((m) => !seen.has(m.id))

  let ingested = 0
  let failed = false
  for (const item of fresh.slice(0, MAX_MESSAGES)) {
    let outcome = 'skipped'
    try {
      const msg = await loadMessage(box, item.id, item.msg)
      const docs = msg.attachments.filter(isDocument).slice(0, 5)
      const view = { ...msg, filenames: docs.map((d) => d.filename) }
      const projectId = docs.length && looksLikeExpense(view, rules) ? routeMailToBuilding(view, rules) : null
      if (projectId) {
        for (const doc of docs) {
          const bytes = await download(box, msg.id, doc)
          if (!sniffMime(bytes)) continue
          const res = await ingestExpenseDocument(admin, {
            clientId: box.client_id,
            projectId,
            channel: 'email',
            bytes,
            fileName: doc.filename,
            sender: msg.from,
            subject: msg.subject,
            body: msg.body,
          })
          if (res.status === 'recorded' || res.status === 'pending_review') ingested++
        }
        outcome = 'ingested'
      }
    } catch (e) {
      if (e instanceof MailProxyError && (e.status === 401 || e.status === 403 || e.status === 429)) throw e
      failed = true
      continue
    }
    await admin
      .from('expense_mailbox_messages')
      .upsert({ mailbox_id: box.id, client_id: box.client_id, message_id: item.id, outcome }, { onConflict: 'mailbox_id,message_id', ignoreDuplicates: true })
  }

  // Keep the window open while there is a backlog or a failed message.
  const caughtUp = !failed && fresh.length <= MAX_MESSAGES
  await admin
    .from('expense_mailboxes')
    .update({ last_synced_at: caughtUp ? now.toISOString() : (box.last_synced_at ?? since.toISOString()), last_error: null })
    .eq('id', box.id)
    .eq('client_id', box.client_id)
  return ingested
}

export async function syncClientMailboxes(admin: SupabaseClient, clientId: string): Promise<number> {
  if (!isComposioMailEnabled()) return 0
  const { data } = await admin
    .from('expense_mailboxes')
    .select(MAILBOX_SELECT)
    .eq('client_id', clientId)
    .eq('status', 'active')
    .limit(5)
  const boxes = (data ?? []) as Mailbox[]
  if (!boxes.length) return 0
  const rules = await loadRules(admin, clientId)
  if (!rules.length) return 0
  let total = 0
  for (const box of boxes) {
    try {
      total += await syncMailbox(admin, box, rules)
    } catch (e) {
      const revoked = e instanceof MailProxyError && (e.status === 401 || e.status === 403)
      await admin
        .from('expense_mailboxes')
        .update({
          last_error: e instanceof Error ? e.message.slice(0, 300) : 'sync failed',
          ...(revoked ? { status: 'error' } : {}),
        })
        .eq('id', box.id)
        .eq('client_id', clientId)
    }
  }
  return total
}
