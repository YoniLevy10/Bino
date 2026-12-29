import { describe, expect, it } from 'vitest'
import {
  findTicketByWaInboundMessageId,
  isRetryableConfirmationFailure,
  isUniqueWaInboundConflict,
  WhatsAppTicketConfirmationError,
} from '@/lib/whatsapp-webhook/wa-ticket-idempotency'

describe('WhatsApp ticket inbound idempotency', () => {
  it('looks up by tenant and inbound message id', async () => {
    const eqs: Array<[string, unknown]> = []
    const supabase = {
      from: () => ({
        select: () => ({
          eq: (c: string, v: unknown) => {
            eqs.push([c, v])
            return {
              eq: (c2: string, v2: unknown) => {
                eqs.push([c2, v2])
                return {
                  is: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: 't1',
                        ticket_number: 12,
                        wa_confirmation_sent_at: null,
                        description: 'leak',
                        project_id: 'p1',
                      },
                      error: null,
                    }),
                  }),
                }
              },
            }
          },
        }),
      }),
    }
    const row = await findTicketByWaInboundMessageId(supabase as never, 'client-a', 'wamid.ABC')
    expect(row?.ticket_number).toBe(12)
    expect(eqs).toContainEqual(['client_id', 'client-a'])
    expect(eqs).toContainEqual(['wa_inbound_message_id', 'wamid.ABC'])
  })

  it('detects unique inbound conflicts', () => {
    expect(
      isUniqueWaInboundConflict('duplicate key value violates unique constraint "idx_tickets_client_wa_inbound_message"')
    ).toBe(true)
  })

  it('retries only transient confirmation failures within the window', () => {
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 0 })).toBe(true)
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 500 })).toBe(true)
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 400, metaErrorCode: 130429 })).toBe(true)
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 401, metaErrorCode: 190 })).toBe(false)
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 400, metaErrorCode: 131026 })).toBe(false)
    expect(isRetryableConfirmationFailure({})).toBe(false)
    const old = new Date(Date.now() - 2 * 3600_000).toISOString()
    expect(isRetryableConfirmationFailure({ metaHttpStatus: 500 }, old)).toBe(false)
  })

  it('confirmation failure keeps the ticket identity for retry', () => {
    const err = new WhatsAppTicketConfirmationError('t1', 44, 'meta down')
    expect(err.ticketId).toBe('t1')
    expect(err.message).toContain('44')
  })
})
