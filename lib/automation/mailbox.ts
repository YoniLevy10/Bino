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
import { downloadInvoiceLink, findInvoiceLinks, type InvoiceLink } from '@/lib/automation/invoice-links'
import { openException } from '@/lib/automation/store'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const GRAPH = 'https://graph.microsoft.com/v1.0/me'
const MAX_MESSAGES = 20
const MAX_LISTED = 1000

export type Mailbox = {
  id: string
  client_id: string
  provider: MailProvider
  connected_account_id: string
  email_address: string | null
  status: string
  last_synced_at: string | null
  sync_cursor?: SyncCursor | null
}

type SyncCursor = { until: string; ids: string[]; failures?: Record<string, number> }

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
  links?: InvoiceLink[]
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(br|p|div|tr|li|h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8362;/g, '₪')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, 10_000)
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
  let html = ''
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
    } else if (part.mimeType === 'text/html' && part.body?.data && !html) {
      html = Buffer.from(part.body.data, 'base64url').toString('utf8').slice(0, 200_000)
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
    body: body.trim() ? body : htmlToText(html) || raw.snippet || '',
    attachments,
    links: findInvoiceLinks(html, body),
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
  hasAttachments?: boolean
  body?: { contentType?: string; content?: string }
}

export function parseOutlookMessage(raw: GraphMessage): MailMessage {
  const f = raw.from?.emailAddress
  return {
    id: raw.id,
    from: f?.address ? (f.name ? `${f.name.replace(/[<>"]/g, '')} <${f.address}>` : f.address) : '',
    to: [...(raw.toRecipients ?? []), ...(raw.ccRecipients ?? [])].map((r) => r.emailAddress?.address ?? '').filter(Boolean),
    subject: raw.subject ?? '',
    body: (raw.body?.content ? htmlToText(raw.body.content.slice(0, 200_000)) : '') || raw.bodyPreview || '',
    attachments: [],
    links: raw.body?.content ? findInvoiceLinks(raw.body.content.slice(0, 200_000), raw.body.contentType === 'text' ? raw.body.content : '') : [],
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

const GMAIL_FILTER = '(has:attachment OR subject:(invoice OR receipt OR חשבונית OR קבלה OR "דרישת תשלום"))'

/** Every candidate message in the window, oldest first. */
async function listMessages(box: Mailbox, since: Date, until: Date): Promise<string[]> {
  const ids: string[] = []
  if (box.provider === 'gmail') {
    let pageToken: string | undefined
    do {
      const res: { messages?: Array<{ id: string }>; nextPageToken?: string } = await proxyGet(box.client_id, box.connected_account_id, `${GMAIL}/messages`, {
        q: `${GMAIL_FILTER} -in:sent -in:spam -in:trash after:${Math.floor(since.getTime() / 1000)} before:${Math.ceil(until.getTime() / 1000)}`,
        maxResults: '100',
        ...(pageToken ? { pageToken } : {}),
      })
      ids.push(...(res.messages ?? []).map((m) => m.id))
      pageToken = res.nextPageToken
    } while (pageToken && ids.length < MAX_LISTED)
    return ids.reverse()
  }
  for (let skip = 0; skip < MAX_LISTED * 2; skip += 100) {
    const res = await proxyGet<{ value?: GraphMessage[] }>(box.client_id, box.connected_account_id, `${GRAPH}/mailFolders/inbox/messages`, {
      $filter: `receivedDateTime ge ${since.toISOString()} and receivedDateTime le ${until.toISOString()}`,
      $orderby: 'receivedDateTime asc',
      $select: 'id,subject,hasAttachments',
      $top: '100',
      $skip: String(skip),
    })
    const page = res.value ?? []
    ids.push(...page.filter((m) => m.hasAttachments || EXPENSE_WORDS.test(m.subject ?? '')).map((m) => m.id))
    if (page.length < 100) break
  }
  return ids
}

async function loadMessage(box: Mailbox, id: string): Promise<MailMessage> {
  const enc = encodeURIComponent(id)
  if (box.provider === 'gmail') {
    return parseGmailMessage(await proxyGet(box.client_id, box.connected_account_id, `${GMAIL}/messages/${enc}`, { format: 'full' }))
  }
  const raw = await proxyGet<GraphMessage>(box.client_id, box.connected_account_id, `${GRAPH}/messages/${enc}`)
  const msg = parseOutlookMessage(raw)
  if (raw.hasAttachments === false) return msg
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

async function ingestMessage(admin: SupabaseClient, box: Mailbox, msg: MailMessage, rules: BuildingMailRule[]) {
  const docs = msg.attachments.filter(isDocument).slice(0, 5)
  const view = { ...msg, filenames: docs.map((d) => d.filename) }
  if (!looksLikeExpense(view, rules)) return { ingested: 0, outcome: 'skipped' }
  const projectId = routeMailToBuilding(view, rules)
  const common = { clientId: box.client_id, projectId, channel: 'email' as const, sender: msg.from, subject: msg.subject, body: msg.body }
  let ingested = 0
  for (const doc of docs) {
    const bytes = await download(box, msg.id, doc)
    if (!sniffMime(bytes)) continue
    const res = await ingestExpenseDocument(admin, { ...common, bytes, fileName: doc.filename })
    if (res.status === 'recorded' || res.status === 'pending_review') ingested++
  }
  if (docs.length) return { ingested, outcome: 'ingested' }

  const links = msg.links ?? []
  for (const link of links) {
    if (!link.allowed) continue
    const bytes = await downloadInvoiceLink(link.url)
    if (!bytes || !sniffMime(bytes)) continue
    const res = await ingestExpenseDocument(admin, { ...common, bytes, fileName: 'invoice.pdf', sourceUrl: link.url })
    return { ingested: res.status === 'recorded' || res.status === 'pending_review' ? 1 : 0, outcome: 'ingested' }
  }
  if (!links[0]) return { ingested: 0, outcome: 'skipped' }
  await openException(admin, {
    clientId: box.client_id,
    projectId,
    kind: 'expense_link',
    dedupeKey: `expense_link:${box.id}:${msg.id}`,
    title: `חשבונית בקישור: ${msg.subject.slice(0, 80) || msg.from}`,
    detail: `מאת ${msg.from}. פתחו את הקישור והעלו את הקובץ.`,
    payload: { url: links[0].url, sender: msg.from },
  })
  return { ingested: 0, outcome: 'link' }
}

export async function syncMailbox(admin: SupabaseClient, box: Mailbox, rules: BuildingMailRule[]) {
  const now = new Date()
  // Overlap the previous run; processed ids keep this idempotent.
  const since = box.last_synced_at
    ? new Date(Math.max(Date.parse(box.last_synced_at) - 3_600_000, now.getTime() - 30 * 86_400_000))
    : new Date(now.getTime() - 3 * 86_400_000)
  const cursor: SyncCursor = box.sync_cursor?.ids?.length
    ? box.sync_cursor
    : { until: now.toISOString(), ids: await listMessages(box, since, now) }

  const seen = new Set<string>()
  for (let i = 0; i < cursor.ids.length; i += 100) {
    const { data } = await admin.from('expense_mailbox_messages').select('message_id').eq('mailbox_id', box.id).in('message_id', cursor.ids.slice(i, i + 100))
    for (const r of data ?? []) seen.add(r.message_id as string)
  }
  const fresh = cursor.ids.filter((id) => !seen.has(id))
  const failures: Record<string, number> = { ...(cursor.failures ?? {}) }
  const retry: string[] = []
  let ingested = 0
  let processed = 0
  const started = Date.now()
  for (const id of fresh.slice(0, MAX_MESSAGES)) {
    if (processed > 0 && Date.now() - started > 35_000) break
    processed++
    let outcome = 'failed'
    try {
      const res = await ingestMessage(admin, box, await loadMessage(box, id), rules)
      ingested += res.ingested
      outcome = res.outcome
    } catch (e) {
      if (e instanceof MailProxyError && (e.status === 401 || e.status === 403 || e.status === 429)) throw e
      failures[id] = (failures[id] ?? 0) + 1
      if (failures[id] < 5) {
        retry.push(id)
        continue
      }
    }
    delete failures[id]
    await admin
      .from('expense_mailbox_messages')
      .upsert({ mailbox_id: box.id, client_id: box.client_id, message_id: id, outcome }, { onConflict: 'mailbox_id,message_id', ignoreDuplicates: true })
  }

  const rest = [...fresh.slice(processed), ...retry]
  await admin
    .from('expense_mailboxes')
    .update(
      rest.length
        ? { sync_cursor: { until: cursor.until, ids: rest, failures }, last_error: null }
        : { last_synced_at: cursor.until, sync_cursor: null, last_error: null }
    )
    .eq('id', box.id)
    .eq('client_id', box.client_id)
  return ingested
}

export async function syncClientMailboxes(admin: SupabaseClient, clientId: string): Promise<number> {
  if (!isComposioMailEnabled()) return 0
  const { data } = await admin
    .from('expense_mailboxes')
    .select(`${MAILBOX_SELECT}, sync_cursor`)
    .eq('client_id', clientId)
    .eq('status', 'active')
    .limit(5)
  const boxes = (data ?? []) as Mailbox[]
  if (!boxes.length) return 0
  const rules = await loadRules(admin, clientId)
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
