import { uiIntlLocale } from '@/lib/i18n/runtime'
/** Collection charge statuses — גביית ועד via Grow payment request. */

export const COLLECTION_CHARGE_STATUSES = [
  'draft',
  'sent',
  'paid',
  'failed',
  'cancelled',
] as const

export type CollectionChargeStatus = (typeof COLLECTION_CHARGE_STATUSES)[number]

export const COLLECTION_CHARGE_STATUS_LABELS: Record<CollectionChargeStatus, string> = {
  draft: 'טיוטה',
  sent: 'נשלח לתשלום',
  paid: 'שולם',
  failed: 'נכשל',
  cancelled: 'בוטל',
}

/** Presentation colors only (Figma V2) — not payment/business rules. */
export const COLLECTION_CHARGE_STATUS_COLORS: Record<CollectionChargeStatus, string> = {
  draft: '#718197',
  sent: '#007AFF',
  paid: '#34C759',
  failed: '#c33532',
  cancelled: '#718197',
}

export type CollectionChargeRow = {
  id: string
  client_id: string
  project_id: string | null
  resident_id: string | null
  title: string
  description: string | null
  amount: number
  currency: string
  status: CollectionChargeStatus
  public_token: string
  batch_id: string | null
  period_label: string | null
  grow_payment_url?: string | null
  grow_payment_link_id?: string | null
  grow_transaction_id?: string | null
  grow_transaction_token?: string | null
  grow_process_id?: string | null
  grow_approve_status?: string | null
  grow_approve_last_error?: string | null
  grow_invoice_id?: string | null
  grow_invoice_url?: string | null
  grow_invoice_document_type?: string | null
  grow_invoice_email_sent_at?: string | null
  grow_invoice_received_at?: string | null
  greeninvoice_client_id: string | null
  greeninvoice_document_id: string | null
  greeninvoice_document_number: number | null
  greeninvoice_payment_url: string | null
  greeninvoice_payment_id: string | null
  sent_at: string | null
  paid_at: string | null
  receipt_email?: string | null
  receipt_phone?: string | null
  receipt_email_sent_at?: string | null
  due_date?: string | null
  published_to_portal?: boolean
  unit_id?: string | null
  payment_reference?: string | null
  payment_confirmed_at?: string | null
  payment_confirm_source?: string | null
  funds_received_at?: string | null
  bank_transaction_id?: string | null
  gap_reminder_sent_at?: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export function chargePaymentUrl(row: {
  grow_payment_url?: string | null
  greeninvoice_payment_url?: string | null
}): string | null {
  const url = (row.grow_payment_url || row.greeninvoice_payment_url || '').trim()
  return url || null
}

/** Row columns only (no joins) — use after insert/update `.select()`. */
export const COLLECTION_CHARGE_ROW_SELECT = `
  id, client_id, project_id, resident_id, title, description, amount, currency, status,
  public_token, batch_id, period_label,
  grow_payment_url, grow_payment_link_id, grow_transaction_id, grow_transaction_token,
  grow_process_id, grow_approve_status, grow_approve_last_error,
  grow_invoice_id, grow_invoice_url, grow_invoice_document_type, grow_invoice_email_sent_at,
  grow_invoice_received_at,
  greeninvoice_client_id, greeninvoice_document_id, greeninvoice_document_number,
  greeninvoice_payment_url, greeninvoice_payment_id,
  sent_at, paid_at, receipt_email, receipt_phone, receipt_email_sent_at,
  due_date, published_to_portal, unit_id,
  payment_reference, payment_confirmed_at, payment_confirm_source, funds_received_at,
  bank_transaction_id, gap_reminder_sent_at,
  created_by, created_at, updated_at
`.replace(/\s+/g, ' ').trim()

export const COLLECTION_CHARGE_LIST_SELECT = `
  id, client_id, project_id, resident_id, title, description, amount, currency, status,
  public_token, batch_id, period_label,
  grow_payment_url, grow_payment_link_id, grow_transaction_id,
  grow_process_id, grow_approve_status, grow_approve_last_error,
  grow_invoice_id, grow_invoice_url, grow_invoice_document_type, grow_invoice_email_sent_at,
  grow_invoice_received_at,
  greeninvoice_client_id, greeninvoice_document_id, greeninvoice_document_number,
  greeninvoice_payment_url, greeninvoice_payment_id,
  sent_at, paid_at, receipt_email, receipt_email_sent_at, due_date, published_to_portal, unit_id,
  payment_reference, payment_confirmed_at, payment_confirm_source, funds_received_at,
  bank_transaction_id, gap_reminder_sent_at,
  created_by, created_at, updated_at,
  residents ( id, full_name, phone, apartment_number, normalized_phone ),
  projects ( id, name )
`.replace(/\s+/g, ' ').trim()

export type CollectionChargeListItem = CollectionChargeRow & {
  residents?: {
    id: string
    full_name: string
    phone: string | null
    apartment_number: string | null
    normalized_phone: string | null
  } | null
  projects?: {
    id: string
    name: string
  } | null
}

export function isCollectionChargeStatus(v: unknown): v is CollectionChargeStatus {
  return typeof v === 'string' && (COLLECTION_CHARGE_STATUSES as readonly string[]).includes(v)
}

export function formatChargeAmountIls(amount: number): string {
  return `₪${Number(amount).toLocaleString(uiIntlLocale(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`
}

export function buildPaymentSmsBody(opts: {
  residentName: string
  title: string
  amount: number
  payUrl: string
  paymentReference?: string | null
}): string {
  const name = opts.residentName.trim() || 'דייר/ת'
  const title = opts.title.trim() || 'חיוב'
  const lines = [
    `שלום ${name},`,
    `לתשלום: ${title} בסך ${formatChargeAmountIls(opts.amount)}.`,
    `לתשלום מאובטח: ${opts.payUrl}`,
  ]
  const ref = (opts.paymentReference || '').trim()
  if (ref) {
    lines.push(`בהעברה בנקאית ציינו באסמכתא: ${ref}`)
  }
  return lines.join('\n')
}
