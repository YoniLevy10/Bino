import { usableTemplates } from '@/lib/automation/template-approval'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planAllocation, spreadPayment, type AllocCharge } from '@/lib/bank-match/allocation'
import { findCrossSourceDuplicates } from '@/lib/bank-match/dedupe'
import { ignoreRuleKey, matchExpenseGroup } from '@/lib/automation/bank'
import { accountDetailsFromFinancy, isBankDataStale } from '@/lib/automation/bank-sync'
import { groupDebts, remainingOf } from '@/lib/automation/collections'
import { acceptMinutes, defaultProfile, followupHours, isUnusualQuote, rankVendors, rankWorkers } from '@/lib/automation/dispatch-ranking'
import { buildingFromText, pickTicketForExpense } from '@/lib/automation/expense-routing'
import { downloadInvoiceLink, findInvoiceLinks, isAllowedInvoiceHost } from '@/lib/automation/invoice-links'
import { retryDelayMs } from '@/lib/automation/jobs'
import { htmlToText } from '@/lib/automation/mailbox'
import { approvedTemplateName, AUTOMATION_TEMPLATES, renderTemplate, type AutomationTemplateKey } from '@/lib/automation/message-templates'
import { parseReplyButtonId, parseReplyLinkToken, replyButtonId, replyLinkToken, toSmsText } from '@/lib/automation/messaging'
import { matchTypedReply } from '@/lib/automation/replies'
import { isIsraeliHoliday, isMessagingWindow, israelParts, israelTime, nextMessagingWindow } from '@/lib/automation/schedule'
import { recurringGroups } from '@/lib/automation/tickets'
import { coversPeriod, normalizePeriod, parseUnitRatesCsv, unitKey } from '@/lib/automation/unit-rates'
import { resolveSidebarNavItems, splitPrimaryAroundFinanceGroup, splitSidebarNavSections, withAutomationNav } from '@/lib/sidebar-nav'

beforeEach(() => vi.stubEnv('AUTOMATION_REPLY_SECRET', 'test-secret'))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('messaging schedule', () => {
  it('respects quiet hours, Friday and Saturday', () => {
    expect(isMessagingWindow(israelTime('2026-12-28', 10))).toBe(true)
    expect(isMessagingWindow(israelTime('2026-12-28', 21))).toBe(false)
    expect(isMessagingWindow(israelTime('2027-01-01', 12))).toBe(true)
    expect(isMessagingWindow(israelTime('2027-01-01', 14))).toBe(false)
    expect(isMessagingWindow(israelTime('2027-01-02', 10))).toBe(false)
    const next = israelParts(nextMessagingWindow(israelTime('2027-01-01', 15)))
    expect([next.date, next.hour]).toEqual(['2027-01-03', 8])
  })

  it('knows Israeli holidays', () => {
    expect(isIsraeliHoliday(israelTime('2027-04-22', 12))).toBe(true) // Pesach
    expect(isIsraeliHoliday(israelTime('2026-09-21', 12))).toBe(true) // Yom Kippur
    expect(isIsraeliHoliday(israelTime('2026-12-28', 12))).toBe(false)
  })
})

describe('messages and replies', () => {
  const id = '11111111-2222-3333-4444-555555555555'

  it('signs reply buttons and links', () => {
    const button = replyButtonId(id, 'paid')
    expect(parseReplyButtonId(button)).toEqual({ messageId: id, choice: 'paid' })
    expect(parseReplyButtonId(button.replace(':paid:', ':defer:'))).toBeNull()
    expect(parseReplyLinkToken(replyLinkToken(id))).toBe(id)
    expect(parseReplyLinkToken(`${id}.AAAAAAAAAAAAAAAA`)).toBeNull()
  })

  it('keeps SMS text plain', () => {
    expect(toSmsText('שלום 👋 100 ₪ – תודה')).toBe('שלום  100 ש"ח - תודה')
  })

  it('matches typed answers', () => {
    const options = [{ key: 'paid', label: 'שילמתי' }, { key: 'defer', label: 'בקשת דחייה' }]
    expect(matchTypedReply('שילמתי!', options)).toBe('paid')
    expect(matchTypedReply('יש נזילה בלובי', options)).toBeNull()
  })

  it('uses only templates approved by Meta', () => {
    expect(approvedTemplateName('charge_new')).toBeNull()
    vi.stubEnv('WHATSAPP_AUTOMATION_TEMPLATES', 'bino_charge_new')
    expect(approvedTemplateName('charge_new')).toBe('bino_charge_new')
    for (const key of Object.keys(AUTOMATION_TEMPLATES) as AutomationTemplateKey[]) {
      expect(renderTemplate(key, ['a', 'b', 'c', 'd'])).not.toMatch(/\{\{\d\}\}/)
    }
  })

  it('picks up only approved Utility templates from Meta', () => {
    const names = usableTemplates([
      { name: 'a', status: 'APPROVED', category: 'UTILITY', language: 'he' },
      { name: 'b', status: 'APPROVED', category: 'MARKETING', language: 'he' },
      { name: 'c', status: 'PENDING', category: 'UTILITY', language: 'he' },
    ])
    expect([...names]).toEqual(['a'])
  })

  it('backs off failed jobs', () => {
    expect(retryDelayMs(1)).toBe(60_000)
    expect(retryDelayMs(20)).toBe(3_600_000)
  })
})

describe('bank and collections rules', () => {
  const charge = (id: string, remaining: number, due: string, resident = 'r1'): AllocCharge => ({ id, resident_id: resident, remaining, payment_reference: null, due_date: due })

  it('spreads a payment from oldest to newest and credits the rest', () => {
    const list = [charge('b', 300, '2026-12-01'), charge('a', 300, '2026-11-01')]
    expect(spreadPayment(400, list)).toEqual({ allocations: [{ charge_id: 'a', amount: 300 }, { charge_id: 'b', amount: 100 }], credit: 0 })
    expect(spreadPayment(700, list).credit).toBe(100)
  })

  it('does not plan an allocation for an unknown payer', () => {
    expect(planAllocation({ amount: 300, description: 'העברה' }, [charge('a', 300, '2026-12-01')], [])).toBeNull()
  })

  it('drops the file copy of a movement that also came from open banking', () => {
    const base = { booked_at: '2026-12-01', match_status: 'unmatched', external_sk: null }
    expect(findCrossSourceDuplicates([
      { ...base, id: 'c', amount: 50, direction: 'debit', source: 'csv' },
      { ...base, id: 'f', amount: -50, source: 'financy' },
      { ...base, id: 'x', amount: 70, direction: 'credit', source: 'csv' },
    ])).toEqual(['c'])
    expect(findCrossSourceDuplicates([
      { ...base, id: 'c', amount: 50, direction: 'credit', source: 'csv', match_status: 'matched_charge' },
      { ...base, id: 'f', amount: 50, source: 'financy' },
    ])).toEqual(['f'])
  })

  it('detects stale bank data and reads account details', () => {
    const now = Date.parse('2026-12-28T12:00:00Z')
    expect(isBankDataStale({ linked: true, syncedAt: '2026-12-28T06:00:00Z', importedAt: null }, now)).toBe(false)
    expect(isBankDataStale({ linked: true, syncedAt: '2026-12-25T06:00:00Z', importedAt: null }, now)).toBe(true)
    expect(isBankDataStale({ linked: false, syncedAt: null, importedAt: '2026-12-24T06:00:00Z' }, now)).toBe(false)
    expect(accountDetailsFromFinancy(null)).toBeNull()
  })

  it('recognizes the same billing month written differently', () => {
    for (const label of ['2026-12', '12/2026', 'דצמבר 2026', 'Dec 2026']) expect(normalizePeriod(label)).toBe('2026-12')
    expect(coversPeriod({ period_label: null, title: 'ועד בית דצמבר', created_at: '2026-12-03' }, '2026-12')).toBe(true)
    expect(coversPeriod({ period_label: '11/2026', created_at: '2026-12-03' }, '2026-12')).toBe(false)
  })

  it('parses unit rates', () => {
    expect(unitKey('דירה 07')).toBe('7')
    expect(parseUnitRatesCsv('דירה,סכום\n1,250\n2,₪300\n3,פטור')).toEqual([
      { unit_label: '1', amount: 250, exempt: false },
      { unit_label: '2', amount: 300, exempt: false },
      { unit_label: '3', amount: null, exempt: true },
    ])
  })

  it('groups debt per unit', () => {
    expect(remainingOf({ amount: 300, paid_amount: 120 })).toBe(180)
    const c = (id: string, unit: string) => ({ id, project_id: 'p', unit_id: unit, resident_id: null })
    expect(groupDebts([c('1', 'u1'), c('2', 'u1'), c('3', 'u2')]).map((g) => g.length)).toEqual([2, 1])
  })
})

describe('expense rules', () => {
  const buildings = [{ id: 'a', name: 'הרצל 10' }, { id: 'b', name: 'מגדלי הים', address: 'ויצמן 5, תל אביב' }]

  it('finds the building inside a document', () => {
    expect(buildingFromText('כתובת אספקה: ויצמן 5', buildings)).toBe('b')
    expect(buildingFromText('הרצל 100', buildings)).toBeNull()
    expect(buildingFromText('הרצל 10 ומגדלי הים', buildings)).toBeNull()
  })

  it('links an expense to the matching ticket', () => {
    const t = (id: string, worker: string, vendor?: string) => ({ id, assigned_worker_id: worker, created_at: '2026-12-01', closed_at: '2026-12-05', vendor_name: vendor })
    expect(pickTicketForExpense({ date: '2026-12-06', vendor: 'כהן אינסטלציה' }, [t('1', 'w1', 'כהן אינסטלציה'), t('2', 'w2')])).toBe('1')
    expect(pickTicketForExpense({ date: '2026-12-06', vendor: null, workerId: 'w2' }, [t('1', 'w1'), t('2', 'w2')])).toBe('2')
    expect(pickTicketForExpense({ date: '2027-03-01', vendor: null, workerId: 'w2' }, [t('2', 'w2')])).toBeNull()
  })

  it('only fetches invoices from approved providers', async () => {
    expect(isAllowedInvoiceHost('https://files.greeninvoice.co.il/x.pdf')).toBe(true)
    expect(isAllowedInvoiceHost('https://greeninvoice.co.il.evil.com/x.pdf')).toBe(false)
    expect(isAllowedInvoiceHost('http://greeninvoice.co.il/x.pdf')).toBe(false)
    const links = findInvoiceLinks('<a href="https://evil.example/inv.pdf">חשבונית</a><a href="https://www.greeninvoice.co.il/api/documents/123456">לצפייה</a>', '')
    expect(links.map((l) => l.allowed)).toEqual([true, false])
    const http = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest' } }))
    vi.stubGlobal('fetch', http)
    expect(await downloadInvoiceLink('https://www.greeninvoice.co.il/api/documents/123456')).toBeNull()
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('reads HTML mail bodies', () => {
    expect(htmlToText('<style>p{}</style><p>סה״כ</p><div>&#8362;120</div>')).toBe('סה״כ\n₪120')
  })

  it('matches one debit to several expenses of a vendor', () => {
    const e = (id: string, amount: number, vendor = 'חשמל כהן') => ({ id, amount, expense_date: '2026-12-01', vendor_name: vendor })
    const tx = { id: 't', amount: -500, booked_at: '2026-12-10', description: 'העברה', counterparty: 'חשמל כהן' }
    expect(matchExpenseGroup(tx, [e('1', 200), e('2', 300), e('3', 300, 'אחרים')])).toEqual(['1', '2'])
    expect(ignoreRuleKey({ counterparty: null, description: 'עמלת ניהול חשבון 123' })).toBeTruthy()
  })
})

describe('ticket rules', () => {
  const now = israelTime('2026-12-28', 10)
  const workers = [{ id: 'w1', full_name: 'אבי' }, { id: 'w2', full_name: 'בני' }]
  const ticket = { project_id: 'p', description: 'יש נזילה בצינור מים', priority: 'MEDIUM' }

  it('prefers a specialist over the default worker', () => {
    const profiles = new Map([['w2', { ...defaultProfile('w2'), trades: ['plumbing'] }]])
    const ranked = rankWorkers({ ticket, workers, profiles, history: [], openLoad: new Map(), defaultWorkerId: 'w1', now })
    expect(ranked[0].workerId).toBe('w2')
  })

  it('skips unavailable, full and mismatched workers', () => {
    const profiles = new Map([
      ['w1', { ...defaultProfile('w1'), available: false }],
      ['w2', { ...defaultProfile('w2'), trades: ['elevator'] }],
    ])
    expect(rankWorkers({ ticket, workers, profiles, history: [], openLoad: new Map(), now })).toEqual([])
    expect(rankWorkers({ ticket, workers, profiles: new Map(), history: [], openLoad: new Map([['w1', 10]]), now }).map((w) => w.workerId)).toEqual(['w2'])
  })

  it('ranks vendors by trade and rating', () => {
    const v = (id: string, trade: string, rating: number) => ({ id, full_name: id, trade, personal_rating: rating, use_count: 0 })
    const ranked = rankVendors({ description: ticket.description, vendors: [v('a', 'אינסטלטור', 3), v('b', 'שרברב', 5), v('c', 'חשמלאי', 5)], history: new Map() })
    expect(ranked.map((x) => x.id)).toEqual(['b', 'a'])
  })

  it('scales follow-up by urgency and SLA', () => {
    expect(followupHours(24, 'URGENT', null, 'ASSIGNED')).toBeLessThan(followupHours(24, 'MEDIUM', null, 'ASSIGNED'))
    expect(followupHours(48, 'MEDIUM', 8, 'ASSIGNED')).toBe(6)
    expect(followupHours(24, 'MEDIUM', null, 'WAITING_PARTS')).toBe(72)
    expect(acceptMinutes(120, 'URGENT')).toBe(15)
  })

  it('flags unusual quotes and recurring failures', () => {
    expect(isUnusualQuote(2000, [500, 600, 550])).toBe(true)
    expect(isUnusualQuote(700, [500, 600, 550])).toBe(false)
    expect(isUnusualQuote(5000, [500])).toBe(false)
    const t = { project_id: 'p', description: 'המעלית תקועה' }
    expect(recurringGroups([t, t, t])[0]).toMatchObject({ topic: 'elevator', count: 3 })
    expect(recurringGroups([t])).toEqual([])
  })
})

describe('automation navigation', () => {
  it('adds a fixed entry with the exception count', () => {
    const items = withAutomationNav(resolveSidebarNavItems(null, null), 4)
    expect(items[1]).toMatchObject({ id: 'automation', href: '/automation', badge: 4 })
    const { primary } = splitSidebarNavSections(items)
    expect(splitPrimaryAroundFinanceGroup(primary).before.map((i) => i.id)).toContain('automation')
    expect(withAutomationNav(resolveSidebarNavItems(null, null), null).some((i) => i.id === 'automation')).toBe(false)
  })
})
