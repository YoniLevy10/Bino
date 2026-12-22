import { describe, expect, it } from 'vitest'
import { isMediaCaptionReadyToOpenTicket } from '@/lib/whatsapp-ai-chat/decision'

const PARKING_CAPTION =
  'החניה היא לא פרטית! הרכב המצולם עומד שם כמה חודשים בלי להזיז אותו אפילו לרגע. גם לאורחים שמגיעים לבניין עם תג נכה יש זכות להחנות שם כיון שזה איזור ציבורי ולא פרטי. שרה אנא פעלי בהתאם'

describe('inbound media caption → open ticket (Leah/Haim P0)', () => {
  it('parking image caption is ready to open without asking again', () => {
    expect(isMediaCaptionReadyToOpenTicket(PARKING_CAPTION)).toBe(true)
  })

  it('does not treat greeting / empty / thin captions as ready', () => {
    expect(isMediaCaptionReadyToOpenTicket(undefined)).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('היי')).toBe(false)
    expect(isMediaCaptionReadyToOpenTicket('חלון שבור')).toBe(false)
  })
})
