import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSumitPaymentLink,
  isSumitPaymentSettled,
  isSumitTestCompany,
  listSumitPayments,
  postSumit,
} from '@/lib/payments/sumit-client'

const creds = { companyId: 42, apiKey: 'test-key' }

function mockFetch(...bodies: unknown[]) {
  const fn = vi.fn()
  for (const body of bodies) fn.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('sumit client', () => {
  it('sends credentials and unwraps successful data', async () => {
    const fetchMock = mockFetch({ Status: 0, Data: { RedirectURL: 'https://pay.example/1' } })
    const res = await createSumitPaymentLink(creds, {
      customerId: 7,
      externalId: 'charge-1',
      amount: 100,
      itemName: 'דמי ועד',
    })
    expect(res).toEqual({ ok: true, data: { RedirectURL: 'https://pay.example/1' } })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.Credentials).toEqual({ CompanyID: 42, APIKey: 'test-key' })
    expect(body.ExternalIdentifier).toBe('charge-1')
    expect(body.PreventSavingPaymentMethod).toBe(true)
  })

  it('treats a business error on HTTP 200 as a failure', async () => {
    mockFetch({ Status: 1, UserErrorMessage: 'bad request' })
    expect(await postSumit(creds, '/x/')).toEqual({ ok: false, error: 'bad request', uncertain: false })
  })

  it('marks network failures as uncertain', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await postSumit(creds, '/x/')).toMatchObject({ ok: false, uncertain: true })
  })

  it('pages through payments', async () => {
    const fetchMock = mockFetch(
      { Status: 0, Data: { Payments: [{ ID: 1 }], HasNextPage: true } },
      { Status: 0, Data: { Payments: [{ ID: 2 }], HasNextPage: false } }
    )
    const res = await listSumitPayments(creds, new Date(0), new Date(1))
    expect(res).toEqual({ ok: true, data: [{ ID: 1 }, { ID: 2 }] })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).StartIndex).toBe(1000)
  })

  it('settles only a valid payment that matches the charge', () => {
    const expected = { externalId: 'charge-1', customerId: 7, amount: 100 }
    const payment = { ID: 1, ValidPayment: true, ExternalIdentifier: 'charge-1', CustomerID: 7, Amount: 100, Currency: 0 }
    expect(isSumitPaymentSettled(payment, expected)).toBe(true)
    expect(isSumitPaymentSettled({ ...payment, ValidPayment: false }, expected)).toBe(false)
    expect(isSumitPaymentSettled({ ...payment, Amount: 99 }, expected)).toBe(false)
    expect(isSumitPaymentSettled({ ...payment, ExternalIdentifier: 'other' }, expected)).toBe(false)
    expect(isSumitPaymentSettled({ ...payment, CustomerID: 8 }, expected)).toBe(false)
  })

  it('recognizes only test organizations', () => {
    expect(isSumitTestCompany({ Name: 'X', CorporateNumber: '999999998' })).toBe(true)
    expect(isSumitTestCompany({ Name: 'BINO בדיקות' })).toBe(true)
    expect(isSumitTestCompany({ Name: 'בדיקות', CorporateNumber: '512345678' })).toBe(false)
    expect(isSumitTestCompany({ Name: 'Real Ltd' })).toBe(false)
  })
})
