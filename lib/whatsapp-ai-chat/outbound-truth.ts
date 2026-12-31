import { hostCopy } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Server is source of truth for resident-facing WhatsApp copy.
 * The model may propose a reply; it may never claim a ticket exists,
 * a photo was attached, or a status, unless this turn verified it.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { needBuildingReply } from '@/lib/whatsapp-ai-chat/decision'

const OPEN_CLAIM =
  /התקלה נפתחה|הדיווח נפתח|ticket (?:was |has been |is )?opened|request opened|i(?:'m| am) opening|opening a (?:maintenance )?ticket|אני פותח|אפתח דיווח|פותח(?:ים)? תקלה|demande (?:a été |est )?ouverte|j['’]ouvre|(?:solicitud|incidencia|ticket|reporte) (?:fue |ha sido |est[aá] |qued[oó] )?(?:abiert[oa]|cread[oa]|registrad[oa])|(?:he |hemos )(?:abierto|creado|registrado) (?:una |la |su |un )?(?:solicitud|incidencia|ticket)|abr[ií] (?:una|la|su) (?:solicitud|incidencia)|заявк\p{L}* (?:была |успешно )?(?:открыта|создана|зарегистрирована|оформлена)|(?:открыл|создал|оформил|зарегистрировал)[аи]? (?:вашу |новую )?заявку/iu

const PHOTO_ATTACHED_CLAIM =
  /צורפה לתקלה|attached to (?:the |your )?ticket|photo (?:was |has been )?attached|foto (?:fue |ha sido )?adjuntada|фото (?:было )?(?:прикреплено|добавлено)/i

/** Model text must not say that anyone was alerted or sent. */
const NOTIFIED_CLAIM =
  /(?:עדכנתי|עדכנו|הודעתי|הודענו|הזעקתי|הזעקנו|הזמנתי|שלחתי|דיווחתי|התרעתי|העברתי|אעדכן|אודיע|אזעיק|אעביר|מעדכן|מעדכנת|מודיע|מודיעה|מעביר|מעבירה)\s+(?:את\s+|ל|על\s+זה\s+ל|זאת\s+ל|את\s+זה\s+ל)?(?:ה)?(?:מנהל|הנהלה|נציג|צוות|טכנאי|ועד|וועד|חברת|משטרה|כבא|מכבי|מד"א|שירותי|כוחות|עזרה|אמבולנס)|(?:ה)?(?:מנהל|מנהלת|הנהלה|צוות|טכנאי)\s+(?:עודכן|עודכנה|קיבל|קיבלה|בדרך)|(?:עזרה|סיוע)\s+בדרך|\b(?:i(?:'ve| have| will|'ll)?|we(?:'ve| have| will|'ll)?|i'm|i am)\s+(?:just\s+|already\s+)?(?:notified|notify|notifying|alerted|alert|alerting|informed|inform|informing|contacted|called|dispatched|escalated|told|let)\s+(?:the\s+|your\s+|a\s+)?(?:building\s+)?(?:manager|management|team|technician|police|fire|emergency|ambulance|someone|help)|\b(?:manager|management|team|technician|police|firefighters|emergency services?)\s+(?:has been|have been|was|were|is being|are being|will be)\s+(?:notified|alerted|informed|contacted|called|dispatched)|\b(?:help|assistance|a technician|the technician|emergency services?)\s+(?:is|are)\s+on\s+(?:the|its|their)\s+way|\bj['’]ai\s+(?:pr[eé]venu|alert[eé]|inform[eé]|contact[eé]|appel[eé]|transmis|averti)|\bje\s+(?:pr[eé]viens|vais\s+pr[eé]venir|transmets|contacte)\b|(?<!n['’])\b(?:a|ont)\s+[eé]t[eé]\s+(?:pr[eé]venue?s?|alert[eé]e?s?|inform[eé]e?s?|contact[eé]e?s?)\b|\b(?:secours|aide|technicien)\s+(?:est|sont)\s+en\s+route|(?:he |hemos |ya )?(?:avisado|notificado|informado|contactado|alertado|avis[eé]|notifiqu[eé]|inform[eé]|contact[eé]) (?:a |al )?(?:el |la |su )?(?:administrador|administraci[oó]n|gerente|t[eé]cnico|equipo|polic[ií]a|bomberos|emergencias)|(?:ayuda|t[eé]cnico|bomberos) (?:est[aá]n? |va |van )(?:en camino|de camino)|(?:уведомил|сообщил|передал|предупредил|вызвал)[аи]? (?:об этом )?(?:управляющ|администратор|техник|мастер|полици|пожарн|скорую)|(?:управляющий|техник|мастер|администратор) (?:уже )?(?:уведомл[её]н|в пути)|помощь (?:уже )?в пути/i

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

export function claimsSomeoneNotified(text: string): boolean {
  return NOTIFIED_CLAIM.test(text)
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

  if (claimsSomeoneNotified(raw)) {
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
    const mentionsTicket = /תקלה|ticket|demande|solicitud|incidencia|заявк/i.test(raw)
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
  return hostCopy(lang, 'מה התקלה, ואיפה בדיוק בבניין?')
}

export function fallbackAskName(lang: ResidentLang): string {
  if (lang === 'fr') return 'Pour vous mettre à jour dans le système — quel est votre nom ?'
  if (lang === 'en') return 'To update you in the system — what is your name?'
  return hostCopy(lang, 'כדי לעדכן אותך במערכת — מה שמך?')
}
