import {
  resolveMessageForLanguage,
  type ResidentLang,
} from '@/lib/whatsapp/whatsapp-bilingual-template'

/**
 * One language block from an already-interpolated ticket_opened template.
 * Callers pass the trilingual string after {{ticket_number}} and friends are filled.
 */
export function buildTicketOpenedResidentMessage(
  interpolatedTemplate: string,
  lang: ResidentLang
): string {
  return resolveMessageForLanguage(interpolatedTemplate, lang)
}
