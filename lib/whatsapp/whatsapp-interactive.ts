import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'

export type ProjectRow = {
  id: string
  name: string
  project_code: string
  address?: string | null
  address_en?: string | null
}

const LIST_LABELS: Record<ResidentLang, { button: string; title: string }> = {
  he: { button: 'בחר בניין', title: 'בניינים' },
  fr: { button: 'Choisir', title: 'Immeubles' },
  en: { button: 'Choose', title: 'Buildings' },
  es: { button: 'Elegir', title: 'Edificios' },
  ru: { button: 'Выбрать', title: 'Здания' },
}

const CONFIRM_LABELS: Record<ResidentLang, { confirm: string; cancel: string }> = {
  he: { confirm: 'פתח תקלה', cancel: 'ביטול' },
  fr: { confirm: 'Ouvrir', cancel: 'Annuler' },
  en: { confirm: 'Open ticket', cancel: 'Cancel' },
  es: { confirm: 'Abrir ticket', cancel: 'Cancelar' },
  ru: { confirm: 'Открыть заявку', cancel: 'Отмена' },
}

const LAST_PROJECT_LABELS: Record<ResidentLang, { same: string; other: string }> = {
  he: { same: 'אותו בניין', other: 'בניין אחר' },
  fr: { same: 'Même immeuble', other: 'Autre' },
  en: { same: 'Same building', other: 'Other' },
  es: { same: 'Mismo edificio', other: 'Otro' },
  ru: { same: 'То же здание', other: 'Другое' },
}

export function parseProjectListReplyId(replyId: string): number | null {
  const m = replyId.trim().match(/^proj_(\d+)$/)
  if (!m) return null
  const n = parseInt(m[1], 10)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export function parseLanguageButtonReplyId(replyId: string): ResidentLang | null {
  if (replyId === 'lang_he') return 'he'
  if (replyId === 'lang_fr') return 'fr'
  if (replyId === 'lang_en') return 'en'
  if (replyId === 'lang_es') return 'es'
  if (replyId === 'lang_ru') return 'ru'
  return null
}

export function buildProjectListRows(projects: ProjectRow[]) {
  return projects.map((project, index) => {
    const streetLine = (project.address || project.address_en || '').trim()
    const title = streetLine ? streetLine.slice(0, 24) : project.name.slice(0, 24)
    const description = project.name.slice(0, 72)
    return {
      id: `proj_${index}`,
      title,
      description,
    }
  })
}

export function parseLastProjectButtonReplyId(replyId: string): 'same' | 'other' | null {
  if (replyId === 'last_proj_same') return 'same'
  if (replyId === 'last_proj_other') return 'other'
  return null
}

export function buildLastProjectConfirmButtonsPayload(
  to: string,
  bodyText: string,
  lang: ResidentLang = 'he'
): Record<string, unknown> {
  const labels = LAST_PROJECT_LABELS[lang]
  return {
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText.slice(0, 1024) },
      action: {
        buttons: [
          { type: 'reply', reply: { id: 'last_proj_same', title: labels.same.slice(0, 20) } },
          { type: 'reply', reply: { id: 'last_proj_other', title: labels.other.slice(0, 20) } },
        ],
      },
    },
  }
}

const LANGUAGE_PICKER: Record<ResidentLang, string> = { he: 'שפה', en: 'Language', fr: 'Langue', es: 'Idioma', ru: 'Язык' }

/** Five languages exceed WhatsApp's three reply buttons, so this is a list. */
export function buildLanguageButtonsPayload(
  to: string,
  bodyText: string,
  lang: ResidentLang = 'he'
): Record<string, unknown> {
  return {
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: bodyText.slice(0, 1024) },
      action: {
        button: LANGUAGE_PICKER[lang],
        sections: [
          {
            title: LANGUAGE_PICKER[lang],
            rows: [
              { id: 'lang_he', title: 'עברית' },
              { id: 'lang_en', title: 'English' },
              { id: 'lang_fr', title: 'Français' },
              { id: 'lang_es', title: 'Español' },
              { id: 'lang_ru', title: 'Русский' },
            ],
          },
        ],
      },
    },
  }
}

export function buildProjectSelectionListPayload(
  to: string,
  projects: ProjectRow[],
  bodyText: string,
  lang: ResidentLang = 'he'
): Record<string, unknown> {
  const rows = buildProjectListRows(projects)
  const labels = LIST_LABELS[lang]
  return {
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: bodyText.slice(0, 1024) },
      action: {
        button: labels.button.slice(0, 20),
        sections: [
          {
            title: labels.title.slice(0, 24),
            rows,
          },
        ],
      },
    },
  }
}

export function buildConfirmTicketButtonsPayload(
  to: string,
  bodyText: string,
  lang: ResidentLang = 'he'
): Record<string, unknown> {
  const labels = CONFIRM_LABELS[lang]
  return {
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText.slice(0, 1024) },
      action: {
        buttons: [
          { type: 'reply', reply: { id: 'ticket_confirm', title: labels.confirm.slice(0, 20) } },
          { type: 'reply', reply: { id: 'ticket_cancel', title: labels.cancel.slice(0, 20) } },
        ],
      },
    },
  }
}

export function parseConfirmButtonReplyId(replyId: string): 'confirm' | 'cancel' | null {
  if (replyId === 'ticket_confirm') return 'confirm'
  if (replyId === 'ticket_cancel') return 'cancel'
  return null
}
