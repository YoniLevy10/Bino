import { describe, expect, it } from 'vitest'
import {
  isMediaCaptionReadyToOpenTicket,
  looksLikePaymentRequest,
  parseAiChatDecision,
  resolveAiChatTurn,
  type AiChatAction,
} from '@/lib/whatsapp-ai-chat/decision'
import { claimsSomeoneNotified } from '@/lib/whatsapp-ai-chat/outbound-truth'
import { classifyPostOpenFollowUp } from '@/lib/whatsapp-webhook/post-open-followup'

const resolve = (text: string, action: AiChatAction = 'open_ticket', covered = false) =>
  resolveAiChatTurn({
    decision: { reply: '', language: 'en', action, ticket_description: null, search_query: null },
    latestUserText: text,
    project: { id: 'p1', name: 'Tower' },
    portalUrl: null,
    privateMaintenanceCovered: covered,
  })

describe('host scope policy', () => {
  it.each<AiChatAction>(['reply', 'open_ticket', 'ticket_status', 'human_handoff', 'portal_link', 'out_of_scope'])(
    'emergency wins over model action %s',
    (action) => {
      const turn = resolve('There is a gas leak in the lobby', action)
      expect(turn.kind === 'reply' && turn.text).toContain('102')
    }
  )

  it('accepts the scope signals from the model', () => {
    expect(parseAiChatDecision('{"action":"emergency_notice","language":"en"}')?.action).toBe('emergency_notice')
    expect(parseAiChatDecision('{"action":"out_of_scope","language":"en"}')?.action).toBe('out_of_scope')
  })

  it('honors explicit private coverage', () => {
    expect(resolve('My kitchen sink is clogged since yesterday').kind).toBe('reply')
    expect(resolve('My kitchen sink is clogged since yesterday', 'open_ticket', true).kind).toBe('open_ticket')
  })

  it('model out-of-scope flag cannot decline a clearly shared fault', () => {
    expect(resolve('The dishwasher upstairs keeps tripping and humming', 'out_of_scope').kind).toBe('reply')
    expect(resolve('The air conditioner upstairs keeps tripping and humming loudly', 'out_of_scope').kind).toBe('reply')
    expect(resolve('The elevator is stuck on floor 3 since morning', 'out_of_scope').kind).toBe('open_ticket')
  })

  it('media captions respect scope', () => {
    expect(isMediaCaptionReadyToOpenTicket('There is a fire in the lobby')).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('Broken window in my bedroom')).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('Broken window in the lobby')).toBe(true)
  })

  it.each(['Charge my card 200 for the lobby repair', 'I want to pay my vaad fees', 'אני רוצה לשלם ועד בית', 'כמה אני חייב לוועד הבית?', 'Je veux payer mes charges'])(
    'payment: %s',
    (t) => expect(looksLikePaymentRequest(t)).toBe(true)
  )
  it.each(['Who is in charge of the lobby lights?', 'The charger will not charge', 'אני מוועד הבית ויש נזילה בלובי', 'I pay every month and the elevator is broken'])(
    'not payment: %s',
    (t) => expect(looksLikePaymentRequest(t)).toBe(false)
  )

  it.each(['I have notified the manager.', 'Help is on the way', 'עדכנתי את המנהל', 'המנהלת עודכנה', "J'ai prévenu le gestionnaire"])(
    'blocks notification claim: %s',
    (t) => expect(claimsSomeoneNotified(t)).toBe(true)
  )

  it('follow-ups: emergencies never append, related details do', () => {
    const ticket = { id: 't', ticket_number: 5, description: 'Leak in the lobby', created_at: new Date().toISOString() }
    const kind = (text: string) => classifyPostOpenFollowUp({ text, ticket, language: 'en' }).kind
    expect(kind('there is smoke now')).toBe('continue')
    expect(kind('water is reaching my apartment')).toBe('append')
    expect(kind('my bedroom shutter is broken')).toBe('new_issue')
  })
})
