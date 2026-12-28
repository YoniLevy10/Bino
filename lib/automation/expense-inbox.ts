import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  BUILDING_EXPENSE_RECEIPTS_BUCKET,
  RECEIPT_ALLOWED_MIME,
  RECEIPT_MAX_BYTES,
  encodeReceiptStoragePath,
  extForMime,
  safeReceiptFileName,
} from '@/lib/building-finance/receipt-storage'
import { DEFAULT_BUILDING_EXPENSE_CATEGORIES } from '@/lib/building-finance/default-categories'
import { expenseInboxDomain } from '@/lib/automation/flags'
import {
  EXPENSE_CATEGORY_RULES,
  isExpenseConfident,
  senderAddress,
  vendorKey,
  type VendorMemory,
} from '@/lib/automation/expense-extract'
import { readExpenseDocument } from '@/lib/automation/expense-reader'
import { decideAutomation, type AutomationPolicy } from '@/lib/automation/policy'
import { loadPolicies, openException, recordActivity, resolveExceptionsFor } from '@/lib/automation/store'
import { enqueueFinanceSync, findFinanceConnection, type ExpensePayload } from '@/lib/automation/finance-provider'

export function newInboxLocalPart(): string {
  return `b${randomBytes(10).toString('hex')}`
}

export function inboxAddress(localPart: string): string | null {
  const domain = expenseInboxDomain()
  return domain ? `${localPart}@${domain}` : null
}

export function localPartFromRecipient(recipient: string): string | null {
  const addr = senderAddress(recipient)
  if (!addr) return null
  const [local, domain] = addr.split('@')
  const expected = expenseInboxDomain()
  if (!expected || domain !== expected) return null
  return /^[a-z0-9]{12,40}$/.test(local) ? local : null
}

export function isSenderAllowed(allowed: string[], sender: string | null | undefined): boolean {
  if (allowed.length === 0) return true
  const addr = senderAddress(sender)
  if (!addr) return false
  return allowed.some((rule) => {
    const r = rule.trim().toLowerCase()
    return r.startsWith('@') ? addr.endsWith(r) : addr === r
  })
}

/** HMAC-SHA256 over `${timestamp}.${rawBody}`, valid for five minutes. */
export function verifyInboxSignature(input: {
  secret: string
  timestamp: string | null
  signature: string | null
  rawBody: string
  now?: number
}): boolean {
  const { secret, timestamp, signature, rawBody, now = Date.now() } = input
  if (!secret || !timestamp || !signature) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(now - ts * 1000) > 5 * 60_000) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest()
  const given = Buffer.from(signature.replace(/^sha256=/, ''), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function sniffMime(bytes: Buffer): string | null {
  if (bytes.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function categoryName(key: string): string {
  return (
    EXPENSE_CATEGORY_RULES.find((r) => r.key === key)?.name_he ??
    DEFAULT_BUILDING_EXPENSE_CATEGORIES.find((c) => c.key === key)?.name_he ??
    'אחר'
  )
}

async function resolveCategoryId(admin: SupabaseClient, clientId: string, key: string | null): Promise<string | null> {
  if (!key) return null
  const { data } = await admin
    .from('building_expense_categories')
    .select('id')
    .eq('client_id', clientId)
    .eq('key', key)
    .is('project_id', null)
    .maybeSingle()
  if (data?.id) return data.id as string
  // Only add a category once the tenant already has its default set.
  const { data: any } = await admin
    .from('building_expense_categories')
    .select('id')
    .eq('client_id', clientId)
    .limit(1)
  if (!any?.length) return null
  const { data: created } = await admin
    .from('building_expense_categories')
    .insert({ client_id: clientId, key, name_he: categoryName(key), is_system: true, sort_order: 90 })
    .select('id')
    .maybeSingle()
  return (created?.id as string | undefined) ?? null
}

function memoryKey(sender: string | null | undefined, vendor: string | null): string | null {
  return senderAddress(sender) ?? vendorKey(vendor)
}

async function loadVendorMemory(admin: SupabaseClient, clientId: string, projectId: string, key: string | null) {
  if (!key) return null
  const { data } = await admin
    .from('building_vendor_memory')
    .select('vendor_name, category_key, last_amount, times_seen')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('vendor_key', key)
    .maybeSingle()
  if (!data) return null
  return { ...data, last_amount: data.last_amount == null ? null : Number(data.last_amount) } as VendorMemory
}

type InboxItem = {
  id: string
  client_id: string
  project_id: string
  sender: string | null
  subject: string | null
  receipt_url: string | null
  vendor_name: string | null
  invoice_number: string | null
  amount: number | null
  expense_date: string | null
  category_key: string | null
  status: string
}

export const INBOX_ITEM_SELECT =
  'id, client_id, project_id, channel, sender, subject, file_name, receipt_url, vendor_name, invoice_number, amount, expense_date, category_key, confidence, status, expense_id, created_at'

export async function recordInboxExpense(
  admin: SupabaseClient,
  item: InboxItem,
  opts: { actorUserId?: string | null; accounting?: AutomationPolicy } = {}
): Promise<{ ok: true; expenseId: string } | { ok: false; error: string }> {
  const amount = Number(item.amount)
  if (!(amount > 0)) return { ok: false, error: 'חסר סכום להוצאה' }
  const date = item.expense_date ?? new Date().toISOString().slice(0, 10)
  const categoryId = await resolveCategoryId(admin, item.client_id, item.category_key)
  const idem = `expense_inbox:${item.id}`

  const { error } = await admin.from('building_expenses').upsert(
    {
      client_id: item.client_id,
      project_id: item.project_id,
      category_id: categoryId,
      vendor_name: item.vendor_name,
      amount,
      currency: 'ILS',
      expense_date: date,
      description: [item.subject, item.invoice_number ? `חשבונית ${item.invoice_number}` : null]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 2000) || null,
      receipt_url: item.receipt_url,
      payment_status: 'unpaid',
      budget_period_key: date.slice(0, 7),
      idempotency_key: idem,
      created_by: opts.actorUserId ?? null,
    },
    { onConflict: 'client_id,idempotency_key', ignoreDuplicates: true }
  )
  if (error) return { ok: false, error: error.message }
  const { data: expense } = await admin
    .from('building_expenses')
    .select('id')
    .eq('client_id', item.client_id)
    .eq('idempotency_key', idem)
    .single()
  if (!expense) return { ok: false, error: 'שמירת ההוצאה נכשלה' }
  const expenseId = expense.id as string

  await admin
    .from('expense_inbox_items')
    .update({
      status: 'recorded',
      expense_id: expenseId,
      vendor_name: item.vendor_name,
      amount,
      expense_date: date,
      category_key: item.category_key,
      reviewed_by: opts.actorUserId ?? null,
    })
    .eq('id', item.id)
    .eq('client_id', item.client_id)

  if (item.vendor_name) {
    const keys = new Set([memoryKey(item.sender, item.vendor_name), vendorKey(item.vendor_name)])
    for (const key of keys) {
      if (!key) continue
      const prev = await loadVendorMemory(admin, item.client_id, item.project_id, key)
      await admin.from('building_vendor_memory').upsert(
        {
          client_id: item.client_id,
          project_id: item.project_id,
          vendor_key: key,
          vendor_name: item.vendor_name,
          category_key: item.category_key ?? prev?.category_key ?? null,
          last_amount: amount,
          times_seen: (prev?.times_seen ?? 0) + 1,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'client_id,project_id,vendor_key' }
      )
    }
  }

  await recordActivity(admin, {
    clientId: item.client_id,
    projectId: item.project_id,
    action: 'expense_intake',
    dedupeKey: idem,
    summary: `נרשמה הוצאה של ${amount} ₪${item.vendor_name ? ` מ־${item.vendor_name}` : ''}`,
    entityType: 'building_expense',
    entityId: expenseId,
    actor: opts.actorUserId ? 'manager' : 'system',
  })
  await resolveExceptionsFor(admin, item.client_id, 'expense_inbox_item', item.id)

  const accounting = opts.accounting ?? (await loadPolicies(admin, item.client_id)).accounting_sync
  if (accounting.mode !== 'off' && item.vendor_name) {
    const payload: ExpensePayload = {
      vendor_name: item.vendor_name,
      expense_number: item.invoice_number ?? expenseId.slice(0, 8),
      date,
      amount,
      category: categoryName(item.category_key ?? 'other'),
      description: item.subject ?? 'הוצאת בניין',
    }
    if (decideAutomation(accounting, { confident: true, amount }) === 'execute') {
      await enqueueFinanceSync(admin, {
        clientId: item.client_id,
        projectId: item.project_id,
        operation: 'expense',
        entityId: expenseId,
        payload,
      })
    } else if (await findFinanceConnection(admin, item.client_id, item.project_id)) {
      await openException(admin, {
        clientId: item.client_id,
        projectId: item.project_id,
        kind: 'accounting_sync',
        dedupeKey: `accounting_sync_request:${expenseId}`,
        title: `להעביר הוצאה של ${amount} ₪ להנהלת החשבונות`,
        detail: item.vendor_name,
        entityType: 'building_expense',
        entityId: expenseId,
        payload: { expense: payload },
      })
    }
  }
  return { ok: true, expenseId }
}

export type IngestExpenseResult =
  | { status: 'recorded' | 'pending_review'; itemId: string }
  | { status: 'duplicate' }
  | { status: 'rejected'; error: string }

/** Single entry point for expense documents from email, WhatsApp or upload. */
export async function ingestExpenseDocument(
  admin: SupabaseClient,
  input: {
    clientId: string
    projectId: string
    channel: 'email' | 'whatsapp' | 'upload'
    bytes: Buffer
    fileName?: string | null
    sender?: string | null
    subject?: string | null
    body?: string | null
  }
): Promise<IngestExpenseResult> {
  const { clientId, projectId, bytes } = input
  if (bytes.length === 0 || bytes.length > RECEIPT_MAX_BYTES) return { status: 'rejected', error: 'invalid_size' }
  const mime = sniffMime(bytes)
  if (!mime || !RECEIPT_ALLOWED_MIME.has(mime)) return { status: 'rejected', error: 'unsupported_type' }

  const hash = createHash('sha256').update(bytes).digest('hex')
  const { data: existing } = await admin
    .from('expense_inbox_items')
    .select('id')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('content_hash', hash)
    .maybeSingle()
  if (existing) return { status: 'duplicate' }

  const fileName = safeReceiptFileName(input.fileName || `expense.${extForMime(mime)}`)
  const path = `${clientId}/${projectId}/inbox-${hash.slice(0, 32)}.${extForMime(mime)}`
  const { error: upErr } = await admin.storage
    .from(BUILDING_EXPENSE_RECEIPTS_BUCKET)
    .upload(path, bytes, { contentType: mime, upsert: true })
  if (upErr) throw new Error(upErr.message)

  const extracted = await readExpenseDocument({
    bytes,
    mime,
    subject: input.subject,
    sender: input.sender,
    body: input.body,
  })
  let memory = await loadVendorMemory(admin, clientId, projectId, memoryKey(input.sender, extracted.vendor_name))
  // One forwarding mailbox can carry many vendors; only trust memory for the same vendor.
  if (memory && vendorKey(extracted.vendor_name) !== vendorKey(memory.vendor_name)) {
    memory = await loadVendorMemory(admin, clientId, projectId, vendorKey(extracted.vendor_name))
  }
  if (memory && /^\s*(fwd?|fw|הועבר|העברה)\s*:/i.test(input.subject ?? '')) memory = null
  if (memory) {
    extracted.vendor_name = memory.vendor_name
    extracted.category_key = memory.category_key ?? extracted.category_key
  }

  // Same vendor and invoice number arriving as a different file is still a duplicate.
  if (extracted.invoice_number && extracted.vendor_name) {
    const { data: twin } = await admin
      .from('expense_inbox_items')
      .select('id')
      .eq('client_id', clientId)
      .eq('project_id', projectId)
      .eq('invoice_number', extracted.invoice_number)
      .eq('vendor_name', extracted.vendor_name)
      .neq('status', 'rejected')
      .limit(1)
    if (twin?.length) {
      await admin.storage.from(BUILDING_EXPENSE_RECEIPTS_BUCKET).remove([path])
      return { status: 'duplicate' }
    }
  }

  const { data: inserted, error } = await admin
    .from('expense_inbox_items')
    .insert({
      client_id: clientId,
      project_id: projectId,
      channel: input.channel,
      content_hash: hash,
      sender: input.sender?.slice(0, 320) ?? null,
      subject: input.subject?.slice(0, 300) ?? null,
      file_name: fileName,
      receipt_url: encodeReceiptStoragePath(path),
      ...extracted,
    })
    .select(INBOX_ITEM_SELECT)
    .single()
  if (error?.code === '23505') return { status: 'duplicate' }
  if (error || !inserted) throw new Error(error?.message ?? 'insert failed')
  const item = inserted as unknown as InboxItem

  const policies = await loadPolicies(admin, clientId)
  const decision = decideAutomation(policies.expense_intake, {
    confident: isExpenseConfident(extracted, memory),
    amount: extracted.amount,
  })
  if (decision === 'execute') {
    const res = await recordInboxExpense(admin, item, { accounting: policies.accounting_sync })
    if (res.ok) return { status: 'recorded', itemId: item.id }
  }

  await openException(admin, {
    clientId,
    projectId,
    kind: 'expense_review',
    dedupeKey: `expense_review:${item.id}`,
    title: `הוצאה לבדיקה${extracted.vendor_name ? `: ${extracted.vendor_name}` : ''}`,
    detail: extracted.amount != null ? `${extracted.amount} ₪` : 'לא זוהה סכום במסמך',
    entityType: 'expense_inbox_item',
    entityId: item.id,
    payload: { ...extracted },
  })
  return { status: 'pending_review', itemId: item.id }
}
