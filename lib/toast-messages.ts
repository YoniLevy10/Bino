import { DEFAULT_LOCALE, normalizeAppLocale, type AppLocale } from '@/lib/i18n/locales'
import { translate } from '@/lib/i18n/messages'

function currentLocale(): AppLocale {
  if (typeof document !== 'undefined') {
    return normalizeAppLocale(document.documentElement.lang)
  }
  return DEFAULT_LOCALE
}

function toastText(key: string, vars?: Record<string, string | number>): string {
  return translate(currentLocale(), `toast.${key}`, vars)
}

/** Locale-aware toast copy for CRUD flows. Status icons live in ToastContainer — no ✓/✕ in text. */
export const TM = {
  get ticketCreated() {
    return toastText('ticketCreated')
  },
  get ticketUpdated() {
    return toastText('ticketUpdated')
  },
  get ticketClosed() {
    return toastText('ticketClosed')
  },
  get workerAssigned() {
    return toastText('workerAssigned')
  },
  get projectCreated() {
    return toastText('projectCreated')
  },
  get projectUpdated() {
    return toastText('projectUpdated')
  },
  get projectDeleted() {
    return toastText('projectDeleted')
  },
  get projectMaintainerUpdated() {
    return toastText('projectMaintainerUpdated')
  },
  get projectActivated() {
    return toastText('projectActivated')
  },
  get projectDeactivated() {
    return toastText('projectDeactivated')
  },
  get workerCreated() {
    return toastText('workerCreated')
  },
  get workerUpdated() {
    return toastText('workerUpdated')
  },
  get workerDeleted() {
    return toastText('workerDeleted')
  },
  get workerActivated() {
    return toastText('workerActivated')
  },
  get workerDeactivated() {
    return toastText('workerDeactivated')
  },
  get professionalCreated() {
    return toastText('professionalCreated')
  },
  get professionalUpdated() {
    return toastText('professionalUpdated')
  },
  get professionalDeleted() {
    return toastText('professionalDeleted')
  },
  get ticketForwardedToProfessional() {
    return toastText('ticketForwardedToProfessional')
  },
  get residentAdded() {
    return toastText('residentAdded')
  },
  get residentUpdated() {
    return toastText('residentUpdated')
  },
  get residentApproved() {
    return toastText('residentApproved')
  },
  get residentRejected() {
    return toastText('residentRejected')
  },
  get whatsappTemplatesSaved() {
    return toastText('whatsappTemplatesSaved')
  },
  get settingsSaved() {
    return toastText('settingsSaved')
  },
  get excelExported() {
    return toastText('excelExported')
  },
  csvImported: (n: number) => toastText('csvImported', { n }),
  csvImportPartial: (ok: number, fail: number) => toastText('csvImportPartial', { ok, fail }),
  get genericSaveError() {
    return toastText('genericSaveError')
  },
  get genericLoadError() {
    return toastText('genericLoadError')
  },
}
