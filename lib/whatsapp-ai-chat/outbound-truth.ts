/**
 * Server is source of truth for resident-facing WhatsApp copy.
 * The model may propose a reply; it may never claim a ticket exists,
 * a photo was attached, or a status, unless this turn verified it.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { needBuildingReply } from '@/lib/whatsapp-ai-chat/decision'

const OPEN_CLAIM =
  /התקלה נפתחה|הדיווח נפתח|ticket (?:was |has been |is )?opened|request opened|i(?:'m| am) opening|opening a (?:maintenance )?ticket|אני פותח|אפתח דיווח|פותח(?:ים)? תקלה|demande (?:a été |est )?ouverte|j['’]ouvre/i

const PHOTO_ATTACHED_CLAIM =
  /צורפה לתקלה|attached to (?:the |your )?ticket|photo (?:was |has been )?attached/i

const INVENTED_TICKET_NUMBER = /(?:#|מספר[:\s*]*)\s*\d{2,}/i

export type OutboundTruthContext = {
  language: ResidentLang
  /** Set only after this turn created or confirmed a real ticket. */
  openedTicketNumber?: number | null
  /** Set only after media was attached to a real ticket. */
  attachedTicketNumber?: number | null
  fallbackText?: string | null
}

export function claimsTicketOpened(text: string): boolean {
  return OPEN_CLAIM.test(text)
}

export function claimsPhotoAttached(text: string): boolean {
  return PHOTO_ATTACHED_CLAIM.test(text)
}

export function sanitizeResidentFacingAiText(
  text: string,
  ctx: OutboundTruthContext
): { text: string; replaced: boolean } {
  const raw = text.trim()
  if (!raw) {
    return {
      text: (ctx.fallbackText || needBuildingReply(ctx.language)).trim(),
      replaced: true,
    }
  }

  const openedOk =
    typeof ctx.openedTicketNumber === 'number' && ctx.openedTicketNumber > 0
  const attachedOk =
    typeof ctx.attachedTicketNumber === 'number' && ctx.attachedTicketNumber > 0

  if (claimsTicketOpened(raw) && !openedOk) {
    return {
      text: (ctx.fallbackText || needBuildingReply(ctx.language)).trim(),
      replaced: true,
    }
  }

  if (claimsPhotoAttached(raw) && !attachedOk) {
    return {
      text: (ctx.fallbackText || needBuildingReply(ctx.language)).trim(),
      replaced: true,
    }
  }

  if (INVENTED_TICKET_NUMBER.test(raw) && !openedOk && !attachedOk) {
    const mentionsTicket = /תקלה|ticket|demande/i.test(raw)
    if (mentionsTicket) {
      return {
        text: (ctx.fallbackText || needBuildingReply(ctx.language)).trim(),
        replaced: true,
      }
    }
  }

  return { text: raw, replaced: false }
}

export function fallbackAskIssue(lang: ResidentLang): string {
  if (lang === 'fr') return 'Quelle est la panne, et où exactement dans l’immeuble ?'
  if (lang === 'en') return 'What is the issue, and where exactly in the building?'
  return 'מה התקלה, ואיפה בדיוק בבניין?'
}

export function fallbackAskName(lang: ResidentLang): string {
  if (lang === 'fr') return 'Pour vous mettre à jour dans le système — quel est votre nom ?'
  if (lang === 'en') return 'To update you in the system — what is your name?'
  return 'כדי לעדכן אותך במערכת — מה שמך?'
}
