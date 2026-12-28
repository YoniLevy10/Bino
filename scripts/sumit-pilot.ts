/**
 * Local SUMIT pilot. Runs only against a SUMIT test-plan organization and
 * never touches the BINO database.
 *
 * Credentials file (mode 600), outside the repo:
 *   ~/Library/Application Support/Bino/sumit/credentials.txt
 *     company_id=123456
 *     api_key=...
 *
 * Usage:
 *   npx tsx scripts/sumit-pilot.ts check
 *   npx tsx scripts/sumit-pilot.ts pay
 *   npx tsx scripts/sumit-pilot.ts verify
 *   npx tsx scripts/sumit-pilot.ts recurring
 *   npx tsx scripts/sumit-pilot.ts expense
 *   npx tsx scripts/sumit-pilot.ts reset
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  addSumitMaintenanceExpense,
  cancelSumitRecurring,
  createSumitMonthlyRecurring,
  createSumitPaymentLink,
  downloadSumitDocumentPdf,
  getSumitCompany,
  getSumitDocument,
  getSumitPayment,
  isSumitPaymentSettled,
  isSumitTestCompany,
  listSumitPayments,
  listSumitRecurring,
  upsertSumitCustomer,
  type SumitCredentials,
  type SumitResult,
} from '../lib/payments/sumit-client'

const DIR = process.env.SUMIT_PILOT_DIR || path.join(os.homedir(), 'Library/Application Support/Bino/sumit')
const CREDS_FILE = path.join(DIR, 'credentials.txt')
const STATE_FILE = path.join(DIR, 'pilot-state.json')
const AMOUNT = 10

type State = {
  companyId: number
  customerId?: number
  charge?: { externalId: string; createdAt: string; url: string; paymentId?: number; documentId?: number }
  expense?: { number: string; documentId?: number }
}

function unwrap<T>(label: string, res: SumitResult<T>): T {
  if (res.ok) return res.data
  const hint = res.uncertain ? ' (outcome unknown — check SUMIT before retrying)' : ''
  throw new Error(`${label}: ${res.error}${hint}`)
}

function readCredentials(): SumitCredentials {
  if (!fs.existsSync(CREDS_FILE)) {
    throw new Error(`Missing ${CREDS_FILE}. Create it with company_id= and api_key= lines.`)
  }
  if ((fs.statSync(CREDS_FILE).mode & 0o077) !== 0) fs.chmodSync(CREDS_FILE, 0o600)
  const values = Object.fromEntries(
    fs
      .readFileSync(CREDS_FILE, 'utf8')
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()])
  )
  const companyId = Number(values.company_id)
  const apiKey = String(values.api_key || '')
  if (!Number.isInteger(companyId) || companyId <= 0 || !apiKey) {
    throw new Error('credentials.txt needs a numeric company_id and an api_key')
  }
  return { companyId, apiKey }
}

function readState(companyId: number): State {
  if (!fs.existsSync(STATE_FILE)) return { companyId }
  const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as State
  return state.companyId === companyId ? state : { companyId }
}

function writeState(state: State) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 })
}

function isoDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

async function ensureCustomer(creds: SumitCredentials, state: State): Promise<number> {
  if (state.customerId) return state.customerId
  const { CustomerID } = unwrap(
    'create customer',
    await upsertSumitCustomer(creds, {
      externalId: 'bino-pilot-resident-1',
      name: 'דייר בדיקה BINO',
      phone: '0500000001',
      address: 'מגדל דמו, דירה 1',
    })
  )
  state.customerId = CustomerID
  writeState(state)
  return CustomerID
}

async function pay(creds: SumitCredentials, state: State) {
  if (state.charge) {
    console.log(`Existing pilot charge ${state.charge.externalId}. Run "reset" to start over.`)
    console.log(state.charge.url)
    return
  }
  const customerId = await ensureCustomer(creds, state)
  const externalId = `bino-pilot-${Date.now()}`
  const createdAt = new Date().toISOString()
  const { RedirectURL } = unwrap(
    'create payment link',
    await createSumitPaymentLink(creds, {
      customerId,
      externalId,
      amount: AMOUNT,
      itemName: 'דמי ועד בית',
      description: 'פיילוט BINO',
      savePaymentMethod: true,
    })
  )
  if (!RedirectURL) throw new Error('SUMIT returned no payment link')
  state.charge = { externalId, createdAt, url: RedirectURL }
  writeState(state)
  console.log(`Pay ${AMOUNT} ILS with a SUMIT test card, then run "verify":`)
  console.log(RedirectURL)
}

async function verify(creds: SumitCredentials, state: State) {
  const charge = state.charge
  if (!charge || !state.customerId) throw new Error('Run "pay" first')
  const expected = { externalId: charge.externalId, customerId: state.customerId, amount: AMOUNT }
  const from = new Date(Date.parse(charge.createdAt) - 86_400_000)
  const to = new Date(Date.now() + 86_400_000)
  const payments = unwrap('list payments', await listSumitPayments(creds, from, to))
  const match = payments.find((p) => isSumitPaymentSettled(p, expected))
  if (!match) {
    const related = payments.filter((p) => p.CustomerID === state.customerId)
    console.log('No settled payment matches this charge yet.')
    for (const p of related.slice(0, 5)) {
      console.log(`  payment ${p.ID}: valid=${p.ValidPayment} status=${p.Status} amount=${p.Amount} ref=${p.ExternalIdentifier ?? '-'}`)
    }
    process.exitCode = 2
    return
  }
  const { Payment } = unwrap('get payment', await getSumitPayment(creds, match.ID))
  if (!isSumitPaymentSettled(Payment, expected)) throw new Error('Payment lookup did not confirm the charge')
  charge.paymentId = match.ID
  charge.documentId = Payment?.DocumentID ?? undefined
  writeState(state)
  console.log(`PAID: payment ${match.ID}, ${Payment?.Amount} ILS`)
  if (!charge.documentId) {
    console.log('SUMIT has not attached a receipt yet. Run "verify" again shortly.')
    return
  }
  const doc = unwrap('get receipt', await getSumitDocument(creds, charge.documentId))
  const pdf = unwrap('download receipt', await downloadSumitDocumentPdf(creds, charge.documentId))
  const file = path.join(DIR, `receipt-${charge.documentId}.pdf`)
  fs.writeFileSync(file, pdf, { mode: 0o600 })
  console.log(`Receipt #${doc.DocumentNumber ?? charge.documentId} saved to ${file}`)
}

async function recurring(creds: SumitCredentials, state: State) {
  if (!state.customerId || !state.charge?.paymentId) throw new Error('Run "pay" and "verify" first')
  const customerId = state.customerId
  const existing = unwrap('list recurring', await listSumitRecurring(creds, customerId)).RecurringItems ?? []
  if (existing.length) throw new Error(`Customer already has ${existing.length} active recurring item(s)`)

  const created = unwrap(
    'create recurring',
    await createSumitMonthlyRecurring(creds, {
      customerId,
      amount: AMOUNT,
      itemName: 'דמי ועד בית חודשיים',
      description: 'פיילוט הוראת קבע BINO',
      startDate: isoDate(30),
      months: 12,
    })
  )
  const ids = created.RecurringCustomerItemIDs ?? []
  if (!ids.length) throw new Error('SUMIT returned no recurring item id')
  console.log(`Created monthly recurring: ${ids.join(', ')}`)
  for (const id of ids) unwrap('cancel recurring', await cancelSumitRecurring(creds, customerId, id))
  const left = unwrap('list recurring', await listSumitRecurring(creds, customerId)).RecurringItems ?? []
  console.log(`Cancelled. Active recurring items left: ${left.length}`)
}

async function expense(creds: SumitCredentials, state: State) {
  if (state.expense) {
    console.log(`Expense ${state.expense.number} already attempted (document ${state.expense.documentId ?? 'unknown'}).`)
    return
  }
  state.expense = { number: `BINO-${Date.now()}` }
  writeState(state)
  const { DocumentID } = unwrap(
    'add expense',
    await addSumitMaintenanceExpense(creds, {
      supplierExternalId: 'bino-pilot-supplier-1',
      supplierName: 'ספק בדיקה BINO',
      expenseNumber: state.expense.number,
      date: isoDate(),
      amount: 250,
      category: 'תחזוקת בניין',
      description: 'מגדל דמו · תקלה #1 · תיקון משאבה',
      draft: true,
    })
  )
  state.expense.documentId = DocumentID
  writeState(state)
  console.log(`Draft maintenance expense created: document ${DocumentID}`)
}

async function main() {
  const command = process.argv[2] || 'check'
  const commands: Record<string, (c: SumitCredentials, s: State) => Promise<void>> = {
    check: async () => {},
    pay,
    verify,
    recurring,
    expense,
    reset: async (c) => {
      writeState({ companyId: c.companyId })
      console.log('Local pilot state cleared.')
    },
  }
  const run = commands[command]
  if (!run) throw new Error(`Unknown command "${command}". Use: ${Object.keys(commands).join(', ')}`)

  const creds = readCredentials()
  const { Company } = unwrap('read company', await getSumitCompany(creds))
  if (!isSumitTestCompany(Company)) {
    throw new Error(`Refusing to run: "${Company?.Name ?? 'unknown'}" is not a SUMIT test organization`)
  }
  console.log(`SUMIT test organization: ${Company?.Name}`)
  await run(creds, readState(creds.companyId))
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
