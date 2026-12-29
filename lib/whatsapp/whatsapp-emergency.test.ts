import { describe, expect, it } from 'vitest'
import {
  classifyEmergency,
  emergencyResidentCopy,
  isEmergencyResidentCopy,
  scopeNoticeLanguage,
  type EmergencyKind,
} from '@/lib/whatsapp/whatsapp-emergency'
import { claimsSomeoneNotified, sanitizeResidentFacingAiText } from '@/lib/whatsapp-ai-chat/outbound-truth'
import { inferResidentLanguageFromText } from '@/lib/whatsapp/whatsapp-intent'

const KINDS: EmergencyKind[] = ['gas', 'fire', 'trapped_elevator', 'electrical', 'medical', 'security', 'general']

describe('immediate danger detection', () => {
  it.each<[string, EmergencyKind]>([
    ['ריח גז חזק ליד חדר האשפה בלובי', 'gas'],
    ['יש ריח של גז בחדר המדרגות', 'gas'],
    ['אני מריח גז', 'gas'],
    ['דליפת גז בבניין', 'gas'],
    ['I smell gas in the hallway', 'gas'],
    ['There is a gas leak', 'gas'],
    ['Il y a une odeur de gaz', 'gas'],
    ['יש שריפה בחדר האשפה בלובי', 'fire'],
    ['שרפה בלובי', 'fire'],
    ['יוצא עשן מהמחסן', 'fire'],
    ['יש אש בחניון', 'fire'],
    ['There is a fire in the lobby', 'fire'],
    ['The trash room is on fire', 'fire'],
    ['Smoke coming from the basement', 'fire'],
    ['il y a le feu', 'fire'],
    ['Incendie dans le hall', 'fire'],
    ['המעלית תקועה בקומה 4 עם אנשים בפנים', 'trapped_elevator'],
    ['אני תקוע במעלית', 'trapped_elevator'],
    ['אני לכוד במעלית', 'trapped_elevator'],
    ['אני תקועה במעלית בקומה 2', 'trapped_elevator'],
    ['הילד שלי תקוע במעלית', 'trapped_elevator'],
    ["I'm stuck in the elevator", 'trapped_elevator'],
    ['Someone is trapped in the lift', 'trapped_elevator'],
    ["Je suis coincé dans l'ascenseur", 'trapped_elevator'],
    ['חוטי חשמל חשופים בלובי', 'electrical'],
    ['יוצאים ניצוצות מלוח החשמל', 'electrical'],
    ['מים נוזלים על לוח החשמל', 'electrical'],
    ['Exposed electrical wires sparking in the lobby panel', 'electrical'],
    ['Des étincelles sortent du tableau électrique', 'electrical'],
    ['מישהו התעלף בלובי', 'medical'],
    ['My neighbor is unconscious', 'medical'],
    ['יש חפץ חשוד בכניסה', 'security'],
    ['There is an intruder in the building', 'security'],
    ['זה מצב חירום', 'general'],
    ['This is an emergency', 'general'],
    ['Au secours', 'general'],
  ])('%s → %s', (text, kind) => {
    expect(classifyEmergency(text)?.kind).toBe(kind)
  })

  it.each([
    'המעלית תקועה בקומה 4 עם רעש חזק',
    'המעלית תקועה ואין אנשים בפנים',
    'דלת האש בקומה 3 לא נסגרת',
    'מטף כיבוי אש חסר בחדר המדרגות',
    'גלאי עשן מצפצף במסדרון',
    'תאורת חירום לא עובדת',
    'נורה נשרפה בלובי',
    'נזילה דחופה בחדר המדרגות',
    'מים שוטפים בחניון והמפלס עולה',
    'אחרי השריפה הדלת בלובי שבורה',
    'פג תוקף של המטף',
    'ריח עשן סיגריות בחדר המדרגות',
    'אין חשמל בלובי',
    'The fire door on floor 2 will not close',
    'Fire extinguisher missing in the lobby',
    'The smoke detector is beeping',
    'Emergency light is out in the stairwell',
    'The elevator is stuck on floor 3, nobody inside',
    'Urgent leak flooding the lobby',
    'The door was damaged after the fire',
    'Can you help me with the gate?',
    'La porte coupe-feu est cassée',
    "L'extincteur incendie manque",
    "L'ascenseur est bloqué au 3e étage",
    "L'éclairage de secours ne marche pas",
    'Fuite urgente dans le hall',
  ])('ordinary maintenance: %s', (text) => {
    expect(classifyEmergency(text)).toBeNull()
  })

  it('fixed notice states the limit, gives a number, and claims no notification', () => {
    for (const lang of ['he', 'en', 'fr'] as const) {
      for (const kind of KINDS) {
        const copy = emergencyResidentCopy(kind, lang)
        expect(isEmergencyResidentCopy(copy)).toBe(true)
        expect(copy).toMatch(/10[0-3]/)
        expect(claimsSomeoneNotified(copy)).toBe(false)
        expect(sanitizeResidentFacingAiText(copy, { language: lang }).replaced).toBe(false)
      }
    }
  })

  it('answers short French emergencies in French', () => {
    for (const t of ['il y a le feu', 'Au secours', 'Incendie']) {
      expect(scopeNoticeLanguage(t, inferResidentLanguageFromText(t))).toBe('fr')
    }
    expect(scopeNoticeLanguage('There is a fire', 'en')).toBe('en')
  })
})
