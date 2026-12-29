import { afterEach, describe, expect, it } from 'vitest'
import { buildClientResendFrom, platformResendFrom } from '@/lib/client/client-email-from'

describe('buildClientResendFrom', () => {
  const prev = process.env.RESEND_FROM_EMAIL

  afterEach(() => {
    if (prev === undefined) delete process.env.RESEND_FROM_EMAIL
    else process.env.RESEND_FROM_EMAIL = prev
  })

  it('always uses platform noreply@bino.casa (ignores client slug)', () => {
    delete process.env.RESEND_FROM_EMAIL
    expect(buildClientResendFrom({ clientName: 'Bamakor', emailSlug: 'bamakor' })).toBe(
      'Bino By OpsBrain <noreply@bino.casa>'
    )
  })

  it('keeps a Bino mailbox and brands the display name', () => {
    process.env.RESEND_FROM_EMAIL = 'Bino <ops@bino.casa>'
    expect(buildClientResendFrom({ clientName: 'סביון' })).toBe('Bino By OpsBrain <ops@bino.casa>')
  })

  it('rewrites a leftover Bamakor sender to Bino By OpsBrain', () => {
    process.env.RESEND_FROM_EMAIL = 'Bamakor <office@bamakor.com>'
    expect(buildClientResendFrom()).toBe('Bino By OpsBrain <noreply@bino.casa>')
    expect(platformResendFrom('Bamakor <office@bamakor.com>')).toBe(
      'Bino By OpsBrain <noreply@bino.casa>'
    )
  })
})
