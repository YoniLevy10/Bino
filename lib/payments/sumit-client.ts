/**
 * SUMIT API client for collections and accounting.
 * Docs: https://app.sumit.co.il/developers/api
 *
 * SUMIT has no idempotency keys: repeating a write can create a second
 * document or recurring charge. Callers must reconcile before retrying.
 */

import { fetchWithTimeout } from '@/lib/shared/fetch-timeout'

export const SUMIT_API_BASE = 'https://api.sumit.co.il'
/** Corporate number SUMIT assigns to every test-plan organization. */
export const SUMIT_TEST_CORPORATE_NUMBER = '999999998'

const SUMIT_TIMEOUT_MS = 20_000
const SEARCH_BY_EXTERNAL_ID = 2
const CURRENCY_ILS = 0
const DOCUMENT_RECEIPT = 2

export type SumitCredentials = { companyId: number; apiKey: string }

export type SumitResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; uncertain: boolean }

export type SumitCompany = {
  Name?: string | null
  CorporateNumber?: string | null
}

export type SumitPayment = {
  ID: number
  CustomerID?: number | null
  Date?: string | null
  ValidPayment?: boolean
  Status?: string | null
  StatusDescription?: string | null
  Amount?: number | null
  Currency?: number | null
  ExternalIdentifier?: string | null
  DocumentID?: number | null
}

export type SumitRecurringItem = {
  ID: number
  UnitPrice?: number | null
  Date_NextBilling?: string | null
  Status?: unknown
  Description?: string | null
}

type Envelope<T> = {
  Status?: number | string
  UserErrorMessage?: string | null
  TechnicalErrorDetails?: string | null
  Data?: T | null
}

function isSuccess(status: Envelope<unknown>['Status']): boolean {
  return status === 0 || status === 'Success' || status === 'Success (0)'
}

export async function postSumit<T>(
  creds: SumitCredentials,
  path: string,
  body: Record<string, unknown> = {}
): Promise<SumitResult<T>> {
  let res: Response | null
  try {
    res = await fetchWithTimeout(
      `${SUMIT_API_BASE}${path}`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...body,
          Credentials: { CompanyID: creds.companyId, APIKey: creds.apiKey },
        }),
      },
      SUMIT_TIMEOUT_MS
    )
  } catch {
    return { ok: false, error: 'SUMIT network error', uncertain: true }
  }
  if (!res) return { ok: false, error: 'SUMIT request timed out', uncertain: true }

  let json: Envelope<T> | null = null
  try {
    json = (await res.json()) as Envelope<T>
  } catch {
    return { ok: false, error: `SUMIT returned HTTP ${res.status}`, uncertain: true }
  }
  if (!res.ok || !json || !isSuccess(json.Status)) {
    const error = json?.UserErrorMessage || json?.TechnicalErrorDetails || `SUMIT returned HTTP ${res.status}`
    return { ok: false, error, uncertain: res.status >= 500 }
  }
  return { ok: true, data: (json.Data ?? {}) as T }
}

export function isSumitTestCompany(company: SumitCompany | null | undefined): boolean {
  if (!company) return false
  const corporate = String(company.CorporateNumber ?? '').replace(/\D/g, '')
  if (corporate) return corporate === SUMIT_TEST_CORPORATE_NUMBER
  return (company.Name ?? '').includes('בדיקות')
}

export function getSumitCompany(creds: SumitCredentials) {
  return postSumit<{ Company?: SumitCompany | null }>(creds, '/website/companies/getdetails/')
}

export function upsertSumitCustomer(
  creds: SumitCredentials,
  customer: { externalId: string; name: string; phone?: string; email?: string; address?: string }
) {
  return postSumit<{ CustomerID: number }>(creds, '/accounting/customers/create/', {
    Details: {
      ExternalIdentifier: customer.externalId,
      SearchMode: SEARCH_BY_EXTERNAL_ID,
      Name: customer.name,
      Phone: customer.phone,
      EmailAddress: customer.email,
      Address: customer.address,
    },
  })
}

export function createSumitPaymentLink(
  creds: SumitCredentials,
  input: {
    customerId: number
    externalId: string
    amount: number
    itemName: string
    description?: string
    redirectUrl?: string
    cancelUrl?: string
    savePaymentMethod?: boolean
  }
) {
  return postSumit<{ RedirectURL?: string | null }>(creds, '/billing/payments/beginredirect/', {
    Customer: { ID: input.customerId },
    Items: [
      {
        Item: { Name: input.itemName, SearchMode: 3 },
        Quantity: 1,
        UnitPrice: input.amount,
        Currency: CURRENCY_ILS,
      },
    ],
    VATIncluded: true,
    DocumentType: DOCUMENT_RECEIPT,
    ExternalIdentifier: input.externalId,
    DocumentDescription: input.description,
    RedirectURL: input.redirectUrl,
    CancelRedirectURL: input.cancelUrl,
    ExpirationHours: 24,
    Language: 0,
    UpdateCustomerOnSuccess: false,
    UpdateOrganizationOnSuccess: false,
    UpdateOrganizationOnFailure: false,
    PreventSavingPaymentMethod: !input.savePaymentMethod,
  })
}

export function getSumitPayment(creds: SumitCredentials, paymentId: number) {
  return postSumit<{ Payment?: SumitPayment | null }>(creds, '/billing/payments/get/', {
    PaymentID: paymentId,
  })
}

export async function listSumitPayments(
  creds: SumitCredentials,
  from: Date,
  to: Date,
  maxPages = 5
): Promise<SumitResult<SumitPayment[]>> {
  const all: SumitPayment[] = []
  for (let page = 0; page < maxPages; page++) {
    const res = await postSumit<{ Payments?: SumitPayment[] | null; HasNextPage?: boolean }>(
      creds,
      '/billing/payments/list/',
      { Date_From: from.toISOString(), Date_To: to.toISOString(), Valid: null, StartIndex: page * 1000 }
    )
    if (!res.ok) return res
    all.push(...(res.data.Payments ?? []))
    if (!res.data.HasNextPage) return { ok: true, data: all }
  }
  return { ok: false, error: 'SUMIT payment list exceeded the page limit', uncertain: false }
}

/** A payment settles a BINO charge only when SUMIT confirms it and every field matches. */
export function isSumitPaymentSettled(
  payment: SumitPayment | null | undefined,
  expected: { externalId: string; customerId: number; amount: number }
): boolean {
  if (!payment || payment.ValidPayment !== true) return false
  if (payment.ExternalIdentifier !== expected.externalId) return false
  if (payment.CustomerID !== expected.customerId) return false
  if (payment.Currency != null && payment.Currency !== CURRENCY_ILS) return false
  return Math.round(Number(payment.Amount ?? 0) * 100) === Math.round(expected.amount * 100)
}

export function getSumitDocument(creds: SumitCredentials, documentId: number) {
  return postSumit<{ DocumentID?: number; DocumentNumber?: number; DocumentDownloadURL?: string | null }>(
    creds,
    '/accounting/documents/getdetails/',
    { DocumentID: documentId }
  )
}

export async function downloadSumitDocumentPdf(
  creds: SumitCredentials,
  documentId: number
): Promise<SumitResult<Uint8Array>> {
  let res: Response | null
  try {
    res = await fetchWithTimeout(
      `${SUMIT_API_BASE}/accounting/documents/getpdf/`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          Credentials: { CompanyID: creds.companyId, APIKey: creds.apiKey },
          DocumentID: documentId,
          Original: false,
        }),
      },
      SUMIT_TIMEOUT_MS
    )
  } catch {
    return { ok: false, error: 'SUMIT network error', uncertain: true }
  }
  if (!res) return { ok: false, error: 'SUMIT request timed out', uncertain: true }
  const bytes = new Uint8Array(await res.arrayBuffer())
  const isPdf = bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 4)) === '%PDF'
  if (!res.ok || !isPdf) return { ok: false, error: 'SUMIT did not return a PDF', uncertain: false }
  return { ok: true, data: bytes }
}

export function listSumitRecurring(creds: SumitCredentials, customerId: number) {
  return postSumit<{ RecurringItems?: SumitRecurringItem[] | null }>(
    creds,
    '/billing/recurring/listforcustomer/',
    { Customer: { ID: customerId }, IncludeInactive: false }
  )
}

/** Uses the payment method the resident saved on SUMIT's hosted page. */
export function createSumitMonthlyRecurring(
  creds: SumitCredentials,
  input: { customerId: number; amount: number; itemName: string; description: string; startDate: string; months: number }
) {
  return postSumit<{ RecurringCustomerItemIDs?: number[] | null; Payment?: SumitPayment | null }>(
    creds,
    '/billing/recurring/charge/',
    {
      Customer: { ID: input.customerId },
      Items: [
        {
          Item: { Name: input.itemName, SearchMode: 3 },
          Quantity: 1,
          UnitPrice: input.amount,
          Currency: CURRENCY_ILS,
          Date_Start: input.startDate,
          Description: input.description,
          Duration_Months: 1,
          Duration_Days: 0,
          Recurrence: input.months,
        },
      ],
      VATIncluded: true,
      DocumentType: DOCUMENT_RECEIPT,
      UpdateCustomerByEmail: false,
    }
  )
}

export function cancelSumitRecurring(creds: SumitCredentials, customerId: number, recurringId: number) {
  return postSumit<Record<string, never>>(creds, '/billing/recurring/cancel/', {
    Customer: { ID: customerId },
    RecurringCustomerItemID: recurringId,
  })
}

export function addSumitMaintenanceExpense(
  creds: SumitCredentials,
  input: {
    supplierExternalId: string
    supplierName: string
    expenseNumber: string
    date: string
    amount: number
    category: string
    description: string
    draft?: boolean
    file?: { base64: string; filename: string } | null
    paidOn?: string | null
  }
) {
  return postSumit<{ DocumentID: number }>(creds, '/accounting/documents/addexpense/', {
    ExpenseNumber: input.expenseNumber,
    Supplier: {
      ExternalIdentifier: input.supplierExternalId,
      SearchMode: SEARCH_BY_EXTERNAL_ID,
      Name: input.supplierName,
    },
    Date: input.date,
    Lines: [{ Item: { Name: input.category, SearchMode: 3 }, Amount: input.amount }],
    Description: input.description,
    IsDraft: input.draft ?? true,
    ...(input.file ? { ExpenseFile: input.file.base64, ExpenseFilename: input.file.filename } : {}),
    ...(input.paidOn
      ? { Payments: [{ Amount: input.amount, Type: 3, Details_BankTransfer: { DueDate: input.paidOn } }] }
      : {}),
  })
}

export type SumitDocument = {
  DocumentID: number
  DocumentNumber?: number | null
  CustomerID?: number | null
  CustomerName?: string | null
  Date?: string | null
  Type?: number
  IsDraft?: boolean | null
  Description?: string | null
  ExternalReference?: string | null
  DocumentDownloadURL?: string | null
  CompanyValue?: number | null
}

export const SUMIT_EXPENSE_TYPES = [15, 16, 17, 18]

export function createSumitReceipt(
  creds: SumitCredentials,
  input: {
    customer: { externalId: string; name: string; phone?: string; email?: string }
    reference: string
    amount: number
    date: string
    description: string
    method: 'transfer' | 'card' | 'manual'
    bankReference?: string | null
    draft: boolean
  }
) {
  const payment =
    input.method === 'transfer'
      ? { Amount: input.amount, Type: 3, Details_BankTransfer: { Reference: input.bankReference ?? undefined, DueDate: input.date } }
      : { Amount: input.amount, Type: 8, Details_Other: { Type: input.method === 'card' ? 'כרטיס אשראי' : 'אחר', DueDate: input.date } }
  return postSumit<{ DocumentID: number; DocumentNumber?: number | null; DocumentDownloadURL?: string | null }>(
    creds,
    '/accounting/documents/create/',
    {
      Details: {
        IsDraft: input.draft,
        Date: input.date,
        Type: DOCUMENT_RECEIPT,
        Customer: {
          ExternalIdentifier: input.customer.externalId,
          SearchMode: SEARCH_BY_EXTERNAL_ID,
          Name: input.customer.name,
          Phone: input.customer.phone,
          EmailAddress: input.customer.email,
        },
        Description: input.description,
        ExternalReference: input.reference,
        Currency: CURRENCY_ILS,
      },
      Payments: [payment],
    }
  )
}

export async function listSumitDocuments(
  creds: SumitCredentials,
  input: { types: number[]; from: string; to: string },
  maxPages = 5
): Promise<SumitResult<SumitDocument[]>> {
  const all: SumitDocument[] = []
  for (let page = 0; page < maxPages; page++) {
    const res = await postSumit<{ Documents?: SumitDocument[] | null; HasNextPage?: boolean }>(creds, '/accounting/documents/list/', {
      DocumentTypes: input.types,
      DateFrom: input.from,
      DateTo: input.to,
      IncludeDrafts: true,
      Paging: { StartIndex: page * 500, PageSize: 500 },
    })
    if (!res.ok) return res
    all.push(...(res.data.Documents ?? []))
    if (!res.data.HasNextPage) return { ok: true, data: all }
  }
  return { ok: false, error: 'SUMIT document list exceeded the page limit', uncertain: false }
}

export function cancelSumitDocument(creds: SumitCredentials, documentId: number, reason: string) {
  return postSumit<{ DocumentID: number }>(creds, '/accounting/documents/cancel/', { DocumentID: documentId, Description: reason })
}

export function getSumitDocumentDetails(creds: SumitCredentials, documentId: number) {
  return postSumit<{ Document?: SumitDocument | null; DocumentDownloadURL?: string | null }>(creds, '/accounting/documents/getdetails/', {
    DocumentID: documentId,
  })
}

export function getSumitPaymentMethod(creds: SumitCredentials, customerId: number) {
  return postSumit<{ PaymentMethod?: { ID?: number | null; CreditCard_LastDigits?: string | null } | null }>(
    creds,
    '/billing/paymentmethods/getforcustomer/',
    { Customer: { ID: customerId }, IncludeInactive: false }
  )
}

export function removeSumitPaymentMethod(creds: SumitCredentials, customerId: number) {
  return postSumit<Record<string, never>>(creds, '/billing/paymentmethods/remove/', { Customer: { ID: customerId } })
}

/** Charge the card the resident saved on SUMIT's hosted page. */
export function chargeSumitSavedCard(
  creds: SumitCredentials,
  input: { customerId: number; amount: number; itemName: string; description: string; draft: boolean }
) {
  return postSumit<{ Payment?: SumitPayment | null; DocumentID?: number | null; DocumentDownloadURL?: string | null }>(
    creds,
    '/billing/payments/charge/',
    {
      Customer: { ID: input.customerId },
      Items: [{ Item: { Name: input.itemName, SearchMode: 3 }, Quantity: 1, UnitPrice: input.amount, Currency: CURRENCY_ILS }],
      VATIncluded: true,
      DocumentType: DOCUMENT_RECEIPT,
      DocumentDescription: input.description,
      DraftDocument: input.draft,
      UpdateCustomerByEmail: false,
      SendDocumentByEmail: false,
    }
  )
}
