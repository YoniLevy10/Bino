import { describe, expect, it } from 'vitest'
import { classifyPostOpenFollowUp } from '@/lib/whatsapp-webhook/post-open-followup'

const ticket = {
  id: 't1',
  ticket_number: 379,
  description: 'outside lights timer',
  created_at: new Date(Date.now() - 90_000).toISOString(),
}

describe('classifyPostOpenFollowUp', () => {
  it('acks thanks without opening a duplicate', () => {
    const decision = classifyPostOpenFollowUp({
      text: 'TY',
      ticket,
      language: 'en',
    })
    expect(decision.kind).toBe('ack')
  })

  it('appends lighting hours to the open ticket', () => {
    const decision = classifyPostOpenFollowUp({
      text: 'Lights should go on by 5pm and be on all night',
      ticket,
      language: 'en',
    })
    expect(decision.kind).toBe('append')
  })
})
