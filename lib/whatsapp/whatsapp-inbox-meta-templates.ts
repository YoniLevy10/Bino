import {
  metaTemplateNameManagerReply,
  metaTemplateNameSlaEscalation,
  metaTemplateNameTicketClosed,
} from '@/lib/whatsapp/meta-whatsapp-pending-actions'

export type InboxMetaTemplateParam = {
  key: string
  label: string
  placeholder: string
  maxLength: number
}

export type InboxMetaTemplate = {
  id: string
  label: string
  description: string
  language: string
  params: InboxMetaTemplateParam[]
  resolveMetaName: () => string
  /** Preview for inbox UI */
  preview: string
}

/** Meta Utility templates managers can send from inbox when the 24h session expired. */
export const WHATSAPP_INBOX_META_TEMPLATES: InboxMetaTemplate[] = [
  {
    id: 'manager_reply',
    label: 'הודעה מהמשרד',
    description:
      'תבנית Meta לנמען חיצוני / מחוץ ל-24 שעות — ההודעה שכתבתם נכנסת לתבנית, עם כפתור «קיבלתי».',
    language: 'he',
    resolveMetaName: metaTemplateNameManagerReply,
    preview:
      'שלום {{שם}},\n\n{{הודעה}}\n\nלאישור קריאה לחצו «קיבלתי», או השיבו בהודעה.\n— צוות הניהול',
    params: [
      {
        key: 'resident_name',
        label: 'שם נמען/ת',
        placeholder: 'למשל: יוני',
        maxLength: 40,
      },
      {
        key: 'message',
        label: 'תוכן ההודעה',
        placeholder: 'כתבו כאן את ההודעה…',
        maxLength: 500,
      },
    ],
  },
  {
    id: 'ticket_closed',
    label: 'סגירת תקלה',
    description: 'עדכון לדייר שהתקלה טופלה ונסגרה (מחוץ ל-24 שעות).',
    language: 'he',
    resolveMetaName: metaTemplateNameTicketClosed,
    preview:
      'שלום, התקלה מספר #{{מספר}} שדיווחתם בבניין {{בניין}} טופלה ונסגרה. אם יש בעיה נוספת, ניתן לפנות אלינו בכל עת.',
    params: [
      {
        key: 'ticket_number',
        label: 'מספר תקלה',
        placeholder: 'למשל: 128',
        maxLength: 20,
      },
      {
        key: 'building',
        label: 'שם בניין / פרויקט',
        placeholder: 'למשל: מקור חיים 40ב',
        maxLength: 60,
      },
    ],
  },
  {
    id: 'sla_escalation',
    label: 'תקלה עדיין בטיפול (SLA)',
    description: 'עדכון שהפנייה עדיין בטיפול — לתקלה פתוחה זמן רב.',
    language: 'he',
    resolveMetaName: metaTemplateNameSlaEscalation,
    preview:
      'שלום, הפנייה שלך #{{מספר}} בנושא "{{תיאור}}" עדיין בטיפול. אנחנו מטפלים בה.',
    params: [
      {
        key: 'ticket_number',
        label: 'מספר פנייה',
        placeholder: '123',
        maxLength: 20,
      },
      {
        key: 'description',
        label: 'תיאור קצר',
        placeholder: 'למשל: תקלה במעלית',
        maxLength: 120,
      },
    ],
  },
]

export function getInboxMetaTemplateById(id: string): InboxMetaTemplate | undefined {
  return WHATSAPP_INBOX_META_TEMPLATES.find((t) => t.id === id)
}

/**
 * Free-text compose outside the 24h window uses `manager_reply`.
 * Every other catalog template is a one-tap “הודעה מוכנה” action.
 */
export function isInboxComposeTemplate(templateId: string): boolean {
  return templateId === 'manager_reply'
}

/** True when the template needs an open ticket in context (e.g. SLA update). */
export function inboxTemplateRequiresOpenTicket(templateId: string): boolean {
  return templateId === 'sla_escalation'
}

export type InboxUiTemplate = {
  id: string
  label: string
  description: string
  params: InboxMetaTemplateParam[]
  preview: string
}

/** Catalog fields the inbox UI needs. Meta name resolution stays on the server. */
export function listInboxUiTemplates(): InboxUiTemplate[] {
  return WHATSAPP_INBOX_META_TEMPLATES.map(({ id, label, description, params, preview }) => ({
    id,
    label,
    description,
    params,
    preview,
  }))
}

/** Ready-message chips — catalog-driven, not a hardcoded subset. */
export function listInboxReadyTemplates<T extends { id: string }>(templates: T[]): T[] {
  return templates.filter((t) => !isInboxComposeTemplate(t.id))
}

export function buildInboxTemplatePreview(template: InboxMetaTemplate, paramValues: string[]): string {
  if (template.id === 'manager_reply') {
    const name = paramValues[0]?.trim() || 'דייר/ה'
    const body = paramValues[1]?.trim() || '[הודעה]'
    return (
      `שלום ${name},\n\n${body}\n\n` +
      `לאישור קריאה לחצו «קיבלתי», או השיבו בהודעה.\n` +
      `— צוות הניהול`
    )
  }
  if (template.id === 'ticket_closed') {
    const ticketNumber = paramValues[0]?.trim() || '[מספר]'
    const building = paramValues[1]?.trim() || '[שם בניין]'
    return `שלום, התקלה מספר #${ticketNumber} שדיווחתם בבניין ${building} טופלה ונסגרה.\n\nאם יש בעיה נוספת, ניתן לפנות אלינו בכל עת.`
  }
  if (template.id === 'sla_escalation') {
    const num = paramValues[0]?.trim() || '[מספר]'
    const desc = paramValues[1]?.trim() || '[תיאור]'
    return `שלום, הפנייה שלך #${num} בנושא "${desc}" עדיין בטיפול.\n\nאנחנו מטפלים בה. תודה על הסבלנות.`
  }

  // Generic fallback for any future catalog template: fill {{…}} left-to-right.
  let preview = template.preview
  const placeholders = preview.match(/\{\{[^}]+\}\}/g) ?? []
  for (let i = 0; i < placeholders.length; i++) {
    const ph = placeholders[i]!
    const label = template.params[i]?.label
    const val = paramValues[i]?.trim() || (label ? `[${label}]` : ph)
    preview = preview.replace(ph, val)
  }
  return preview
}
