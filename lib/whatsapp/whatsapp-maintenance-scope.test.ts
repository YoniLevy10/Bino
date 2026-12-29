import { describe, expect, it } from 'vitest'
import {
  classifyMaintenanceScope,
  isPrivateMaintenanceOutOfScope,
  isPrivateMaintenanceReply,
  isPrivateMaintenanceReport,
  policyCoversPrivateMaintenance,
  privateMaintenanceReply,
} from '@/lib/whatsapp/whatsapp-maintenance-scope'
import { sanitizeResidentFacingAiText } from '@/lib/whatsapp-ai-chat/outbound-truth'

describe('maintenance scope', () => {
  it.each([
    'יש נזילה בדירה',
    'הברז במטבח מטפטף',
    'תריס חשמלי תקוע בסלון דירה 7',
    'האסלה סתומה',
    'There is a leak in my apartment',
    'My kitchen sink is clogged',
    'No electricity in apartment 8B',
    'Le chauffage ne marche pas dans le salon',
    'Fuite dans la cuisine',
  ])('private: %s', (t) => {
    expect(classifyMaintenanceScope(t)).toBe('private')
    expect(isPrivateMaintenanceReport(t)).toBe(true)
  })

  it.each([
    'האינטרקום לא עובד בדירה 12',
    'נזילה מהגג לתוך הדירה',
    'אין מים בכל הבניין',
    'נזילה בחדר המדרגות ליד הדירה של השכנים',
    'Intercom at the entrance is dead from apartment 4',
    'Water from the main pipe is leaking into my bathroom',
    "L'ascenseur est en panne",
  ])('common: %s', (t) => {
    expect(classifyMaintenanceScope(t)).toBe('common')
  })

  it.each([
    'הנורה ליד דירה 5 לא עובדת',
    'אני גר בדירה 8 והנורה לא עובדת',
    'The light outside my apartment is broken',
    'I live in apartment 4 and the light is broken',
    'חלון שבור',
  ])('apartment as reference only: %s', (t) => {
    expect(isPrivateMaintenanceOutOfScope(t)).toBe(false)
  })

  it('does not treat an address with an apartment number as a report', () => {
    expect(isPrivateMaintenanceReport('הרצל 5 דירה 3')).toBe(false)
  })

  it('covers private repairs only with an explicit policy', () => {
    for (const p of [null, undefined, '', 'midrag_search', 'contact_only', 'disabled']) {
      expect(policyCoversPrivateMaintenance(p)).toBe(false)
    }
    expect(isPrivateMaintenanceOutOfScope('leak in my kitchen', true)).toBe(false)
  })

  it('reply copy survives the outbound filter', () => {
    for (const lang of ['he', 'en', 'fr'] as const) {
      const copy = privateMaintenanceReply(lang)
      expect(isPrivateMaintenanceReply(copy)).toBe(true)
      expect(sanitizeResidentFacingAiText(copy, { language: lang }).replaced).toBe(false)
    }
  })
})

describe('R26: Hebrew grammatical variants of shared infrastructure', () => {
  it.each([
    'הצינור הראשי של הבניין גורם לנזילה אצלי בדירה.',
    'יש נזילה במטבח מהצינור הראשי',
    'הצנרת הראשית מציפה לי את האמבטיה',
    'הצינורות הראשיים סתומים והמים עולים באסלה',
    'נזילה בסלון מצנרת המים הראשית',
    'הקו הראשי של הביוב סתום ויש הצפה בדירה',
    'הקווים הראשיים התפוצצו ונכנסו מים לדירה',
    'צנרת הבניין דולפת לתוך חדר השינה',
    'הצנרת של הבניין נוזלת אצלי',
    'מערכת החימום המרכזית לא עובדת בדירה',
    'רטיבות בסלון מהקיר החיצוני',
    'הביוב המרכזי סתום והשירותים עולים על גדותיהם',
    'אין מים בדירה וגם אצל השכנים',
    'הצנרת המשותפת דולפת בדירה',
    'The main water pipe is leaking into my kitchen',
  ])('common: %s', (t) => expect(classifyMaintenanceScope(t)).toBe('common'))

  it.each([
    'הצינור מתחת לכיור במטבח נוזל',
    'הדלת הראשית של הדירה לא נסגרת',
    'התאורה המרכזית בסלון לא עובדת',
    'החלון בחדר השינה שבור',
    'אני גר בבניין והמזגן בדירה לא מקרר',
    'הצינור של מכונת הכביסה דולף',
  ])('still private: %s', (t) => expect(classifyMaintenanceScope(t)).toBe('private'))
})
