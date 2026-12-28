export type AutomationTemplate = {
  name: string
  purpose: string
  body: string
  samples: string[]
  buttons?: string[]
  /** Template variable that carries the reply link when choices cannot fit fixed buttons. */
  linkParam?: number
}

/** Utility templates used by automation. Bodies follow Meta's {{n}} format. */
export const AUTOMATION_TEMPLATES = {
  charge_new: {
    name: 'bino_charge_new',
    purpose: 'הודעה לדייר על חיוב חדש',
    body: 'שלום {{1}}, נפתח חיוב {{2}} בסך {{3}} ש"ח. פרטי התשלום זמינים כאן: {{4}} תודה.',
    samples: ['דנה', 'דמי ועד 2026-12', '350', 'https://bino.casa/pay/abc'],
  },
  charge_reminder: {
    name: 'bino_charge_reminder',
    purpose: 'תזכורת לדייר על חוב פתוח',
    body: 'שלום {{1}}, עדיין פתוח חוב בסך {{2}} ש"ח עבור {{3}}. לתשלום: {{4}} תודה.',
    samples: ['דנה', '700', 'הרצל 10', 'https://bino.casa/pay/abc'],
    buttons: ['שילמתי', 'בקשת דחייה'],
  },
  payment_receipt: {
    name: 'bino_payment_receipt',
    purpose: 'אישור תשלום וקבלה לדייר',
    body: 'שלום {{1}}, התקבל תשלום בסך {{2}} ש"ח עבור {{3}}. אישור התשלום: {{4}} תודה.',
    samples: ['דנה', '350', 'דמי ועד 2026-12', 'https://bino.casa/pay/abc'],
  },
  visit_offer: {
    name: 'bino_visit_offer',
    purpose: 'תיאום מועד ביקור עם הדייר',
    body: 'לתיאום ביקור עבור תקלה {{1}} בבניין {{2}} אפשר לבחור מועד כאן: {{3}} תודה.',
    samples: ['#128', 'הרצל 10', 'https://bino.casa/pay/reply/abc'],
    linkParam: 2,
  },
  visit_notice: {
    name: 'bino_visit_notice',
    purpose: 'אישור או תזכורת למועד ביקור',
    body: 'עדכון לגבי תקלה {{1}} בבניין {{2}}: הביקור נקבע ל־{{3}}. נשמח לראותכם.',
    samples: ['#128', 'הרצל 10', 'יום ב׳ 10:00'],
  },
  fix_verify: {
    name: 'bino_fix_verify',
    purpose: 'אימות מול הדייר שהתקלה תוקנה',
    body: 'תקלה {{1}} בבניין {{2}} סומנה כטופלה. האם התקלה תוקנה?',
    samples: ['#128', 'הרצל 10'],
    buttons: ['כן, תוקן', 'לא תוקן'],
  },
  worker_offer: {
    name: 'bino_worker_offer_v2',
    purpose: 'הצעת תקלה לעובד לאישור',
    body: 'עדכון שיבוץ עבודה: תקלה {{1}} בבניין {{2}} הועברה לטיפולך. תיאור התקלה: {{3}}. נא לאשר את קבלת המשימה.',
    samples: ['#128', 'הרצל 10', 'נזילה בלובי'],
    buttons: ['לוקח', 'לא יכול'],
  },
  worker_reminder: {
    name: 'bino_worker_reminder',
    purpose: 'תזכורת לעובד על תקלה פתוחה',
    body: 'תזכורת: תקלה {{1}} בבניין {{2}} עדיין פתוחה. נא לעדכן סטטוס.',
    samples: ['#128', 'הרצל 10'],
  },
  vendor_offer: {
    name: 'bino_vendor_offer_v2',
    purpose: 'העברת תקלה לספק חיצוני',
    body: 'עדכון הזמנת עבודה: תקלה {{1}} בבניין {{2}} הועברה לטיפולך. פרטי המשימה ואישור קבלתה: {{3}} נא לעדכן סטטוס.',
    samples: ['#128', 'הרצל 10', 'https://bino.casa/pay/vendor/abc'],
  },
  quote_decision: {
    name: 'bino_quote_decision_v2',
    purpose: 'עדכון לעובד או לספק על הצעת מחיר',
    body: 'עדכון סטטוס הזמנת עבודה: בקשת אישור העלות ששלחת עבור תקלה {{1}} בסך {{2}} ש"ח {{3}} על ידי מנהל הבניין.',
    samples: ['#128', '800', 'אושרה'],
  },
} satisfies Record<string, AutomationTemplate>

export type AutomationTemplateKey = keyof typeof AUTOMATION_TEMPLATES

export function renderTemplate(key: AutomationTemplateKey, params: string[]): string {
  return AUTOMATION_TEMPLATES[key].body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '')
}

/** Only templates the owner confirmed as approved by Meta are sent. */
export function approvedTemplateName(key: AutomationTemplateKey): string | null {
  const name = AUTOMATION_TEMPLATES[key].name
  const approved = (process.env.WHATSAPP_AUTOMATION_TEMPLATES ?? '').split(',').map((s) => s.trim())
  return approved.includes(name) || approved.includes('all') ? name : null
}
