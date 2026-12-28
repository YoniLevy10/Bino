import { createHmac } from 'crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideMatch } from '@/lib/bank-match/match-engine'
import { findKnownPayerResidents, payerKey, suggestPayerName } from '@/lib/bank-match/known-payers'
import { extractPaymentReference } from '@/lib/bank-match/payment-reference'
import type { MatchCandidateCharge } from '@/lib/bank-match/types'
import { matchExpenseDebit } from '@/lib/automation/bank'
import { cycleReference, nextReminderStep, pickBillableResidents } from '@/lib/automation/collections'
import {
  extractAmount,
  extractDate,
  extractExpenseHeuristic,
  extractInvoiceNumber,
  isExpenseConfident,
} from '@/lib/automation/expense-extract'
import {
  isSenderAllowed,
  localPartFromRecipient,
  newInboxLocalPart,
  sniffMime,
  verifyInboxSignature,
} from '@/lib/automation/expense-inbox'
import { isAutomationEnabled, isExpenseAiEnabled, isFinanceSyncEnabled } from '@/lib/automation/flags'
import { buildingFieldsForTx } from '@/lib/automation/open-banking'
import { AUTOMATION_ACTIONS, decideAutomation, resolvePolicies, type AutomationPolicy } from '@/lib/automation/policy'

afterEach(() => vi.unstubAllEnvs())

const policy = (mode: AutomationPolicy['mode'], config: AutomationPolicy['config'] = {}): AutomationPolicy => ({
  action: 'expense_intake',
  mode,
  config,
})

describe('automation policy', () => {
  it('is off by default at platform and tenant level', () => {
    vi.stubEnv('AUTOMATION_ENABLED', '')
    vi.stubEnv('EXPENSE_INBOX_AI_ENABLED', '')
    vi.stubEnv('FINANCE_SYNC_ENABLED', '')
    expect(isAutomationEnabled()).toBe(false)
    expect(isExpenseAiEnabled()).toBe(false)
    expect(isFinanceSyncEnabled()).toBe(false)
    const all = resolvePolicies([{ action: 'bogus', mode: 'auto' }])
    for (const a of AUTOMATION_ACTIONS) expect(all[a].mode).toBe('off')
  })

  it('sends uncertain or large actions to the manager', () => {
    expect(decideAutomation(policy('off'), { confident: true })).toBe('skip')
    expect(decideAutomation(policy('approve'), { confident: true })).toBe('ask')
    expect(decideAutomation(policy('auto'), { confident: false })).toBe('ask')
    expect(decideAutomation(policy('auto'), { confident: true, amount: 100 })).toBe('execute')
    expect(decideAutomation(policy('auto', { max_amount: 50 }), { confident: true, amount: 100 })).toBe('ask')
  })
})

describe('known payers', () => {
  const charge = (id: string, resident_id: string, amount = 400): MatchCandidateCharge => ({
    id,
    amount,
    status: 'sent',
    payment_reference: null,
    period_label: '2026-12',
    resident_id,
    apartment_number: null,
    resident_name: null,
    bank_transaction_id: null,
    paid_at: null,
  })
  const tx = { amount: 400, direction: 'credit' as const, description: 'העברה מאת כהן דנה', reference: null, counterparty: null }
  const payers = [{ resident_id: 'r2', payer_key: payerKey('דנה כהן')! }]

  it('normalizes word order and bank boilerplate', () => {
    expect(payerKey('העברה מאת כהן דנה 123')).toBe(payerKey('דנה כהן'))
    expect(payerKey('העברה')).toBeNull()
    expect(suggestPayerName({ counterparty: 'דנה כהן', description: 'x' })).toBe('דנה כהן')
  })

  it('auto-matches a remembered payer to the right resident', () => {
    const d = decideMatch({ tx, charges: [charge('c1', 'r1'), charge('c2', 'r2')], knownPayers: payers })
    expect(d).toMatchObject({ kind: 'auto', chargeId: 'c2', reason: 'known_payer' })
  })

  it('does not guess when the amount differs or the payer is ambiguous', () => {
    expect(decideMatch({ tx, charges: [charge('c1', 'r1'), charge('c2', 'r2', 500)], knownPayers: payers })).toEqual({
      kind: 'none',
      reason: 'known_payer_amount_mismatch',
    })
    const both = [...payers, { resident_id: 'r1', payer_key: payers[0].payer_key }]
    expect(decideMatch({ tx, charges: [charge('c1', 'r1')], knownPayers: both }).kind).toBe('none')
  })

  it('ignores a single-word payer inside free text', () => {
    expect(findKnownPayerResidents(tx, [{ resident_id: 'r1', payer_key: 'כהן' }])).toEqual([])
  })
})

describe('open banking', () => {
  it('maps credits and debits to a building', () => {
    expect(buildingFieldsForTx({ debtorName: 'דנה כהן', creditorName: 'ועד' }, 300, 'p1')).toMatchObject({
      project_id: 'p1',
      direction: 'credit',
      counterparty: 'דנה כהן',
    })
    expect(buildingFieldsForTx({ creditorName: 'חברת החשמל' }, -300, 'p1')).toMatchObject({
      direction: 'debit',
      counterparty: 'חברת החשמל',
    })
  })

  it('reconciles a debit with an expense only confidently by vendor', () => {
    const debit = { id: 't', amount: -250, booked_at: '2026-12-10', description: null, counterparty: 'חברת החשמל' }
    const exp = { id: 'e', amount: 250, expense_date: '2026-12-01', vendor_name: 'חברת החשמל' }
    expect(matchExpenseDebit(debit, [exp])).toEqual({ expenseId: 'e', confident: true })
    expect(matchExpenseDebit(debit, [{ ...exp, vendor_name: 'אחר' }])).toEqual({ expenseId: 'e', confident: false })
    expect(matchExpenseDebit(debit, [{ ...exp, expense_date: '2026-01-01' }])).toBeNull()
  })
})

describe('collections', () => {
  it('bills one resident per apartment, preferring the renter', () => {
    const r = (id: string, apt: string, is_renter = false) => ({
      id,
      unit_id: null,
      apartment_number: apt,
      is_renter,
      created_at: id,
    })
    const picked = pickBillableResidents([r('a', '1'), r('b', '1', true), r('c', '2')])
    expect(picked.map((p) => p.id)).toEqual(['b', 'c'])
  })

  it('creates stable references the matcher understands', () => {
    const ref = cycleReference('seed')
    expect(ref).toBe(cycleReference('seed'))
    expect(extractPaymentReference(`העברה ${ref}`)).toBe(ref)
  })

  it('spaces reminders and escalates after the limit', () => {
    const now = new Date('2026-12-20T10:00:00Z')
    const cfg = { max_reminders: 3, reminder_gap_days: 7 }
    expect(nextReminderStep({ due_date: '2026-12-25', reminder_count: 0, gap_reminder_sent_at: null }, cfg, now)).toBe('wait')
    expect(nextReminderStep({ due_date: '2026-12-10', reminder_count: 0, gap_reminder_sent_at: null }, cfg, now)).toBe('remind')
    expect(
      nextReminderStep({ due_date: '2026-12-10', reminder_count: 1, gap_reminder_sent_at: '2026-12-18T10:00:00Z' }, cfg, now)
    ).toBe('wait')
    expect(
      nextReminderStep({ due_date: '2026-12-01', reminder_count: 3, gap_reminder_sent_at: '2026-12-10T10:00:00Z' }, cfg, now)
    ).toBe('escalate')
  })
})

describe('expense inbox', () => {
  const text = 'חשבונית מס 123456\nתאריך 05/12/2026\nסה"כ לפני מע"מ 1,000.00\nמועד אחרון לתשלום 20/12/2026\nסה"כ לתשלום 1,180.00'

  it('extracts invoice fields', () => {
    expect(extractAmount(text)).toBe(1180)
    expect(extractDate(text)).toBe('2026-12-05')
    expect(extractInvoiceNumber(text)).toBe('123456')
    const e = extractExpenseHeuristic({ text, subject: 'חשבון חשמל', sender: 'חברת החשמל <bill@iec.co.il>' })
    expect(e).toMatchObject({ vendor_name: 'חברת החשמל', amount: 1180, category_key: 'electricity' })
    expect(isExpenseConfident(e, null)).toBe(false)
    const memory = { vendor_name: 'חברת החשמל', category_key: 'electricity', last_amount: 1100, times_seen: 1 }
    expect(isExpenseConfident(e, memory)).toBe(true)
    expect(isExpenseConfident(e, { ...memory, last_amount: 300 })).toBe(false)
  })

  it('validates recipients, senders and file types', () => {
    vi.stubEnv('EXPENSE_INBOX_DOMAIN', 'in.example.com')
    const local = newInboxLocalPart()
    expect(localPartFromRecipient(`${local}@in.example.com`)).toBe(local)
    expect(localPartFromRecipient(`${local}@other.com`)).toBeNull()
    expect(isSenderAllowed([], null)).toBe(true)
    expect(isSenderAllowed(['@iec.co.il'], 'IEC <a@iec.co.il>')).toBe(true)
    expect(isSenderAllowed(['@iec.co.il'], 'a@eviliec.co.il')).toBe(false)
    expect(sniffMime(Buffer.from('%PDF-1.7'))).toBe('application/pdf')
    expect(sniffMime(Buffer.from('<html>'))).toBeNull()
  })

  it('accepts only fresh, correctly signed webhooks', () => {
    const now = 1_800_000_000_000
    const timestamp = String(now / 1000)
    const rawBody = '{"to":"x"}'
    const signature = createHmac('sha256', 'secret').update(`${timestamp}.${rawBody}`).digest('hex')
    expect(verifyInboxSignature({ secret: 'secret', timestamp, signature, rawBody, now })).toBe(true)
    expect(verifyInboxSignature({ secret: 'secret', timestamp, signature, rawBody: '{}', now })).toBe(false)
    expect(verifyInboxSignature({ secret: 'secret', timestamp, signature, rawBody, now: now + 600_000 })).toBe(false)
  })
})
