import { APP_LOCALES, type AppLocale } from '@/lib/i18n/locales'

/** Pilot welcome SMS in the recipient's language. No emoji (019SMS rejects them). */

import { digitsForWaMeLink } from '@/lib/whatsapp/wa-me-phone'

export function stripEmojiForSms(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\uFE0F/g, '')
    .replace(/\s+\n/g, '\n')
    .trim()
}

/** Display Israeli mobile as 05… when given 972… digits. */
export function formatIsraeliMobileDisplay(raw: string | null | undefined): string | null {
  const digits = digitsForWaMeLink(raw)
  if (!digits) return null
  if (digits.startsWith('972') && digits.length >= 11) {
    return `0${digits.slice(3)}`
  }
  return digits
}

export type PilotAnnouncementOptions = {
  /** WhatsApp bot / business phone — shown so residents save the correct number. */
  whatsappBotPhone?: string | null
  locale?: AppLocale
}

const COPY: Record<AppLocale, { intro: string; bot: string; outro: string }> = {
  he: {
    intro: 'שלום וברכה,\nכאן מוקד התקלות של Bino.\nמומלץ לשמור את מספר הטלפון הזה באנשי הקשר, כדי שבמידת הצורך תוכלו ליצור איתנו קשר במהירות לכל תקלה, שאלה או בקשה.',
    bot: 'חשוב: שמרו את מספר הוואטסאפ הזה באנשי הקשר ושלחו אליו בלבד (אל תשלחו למספר אחר):',
    outro: 'יום נעים!',
  },
  en: {
    intro: 'Hello,\nThis is the Bino Service & Maintenance Hotline.\nWe recommend saving this phone number to your contacts so you can quickly reach us if you need assistance, wish to report an issue, or have any questions.',
    bot: 'Important: Save this WhatsApp number and message only this number:',
    outro: 'Have a great day!',
  },
  fr: {
    intro: "Bonjour,\nIci le service d'assistance et de maintenance de Bino.\nNous vous recommandons d'enregistrer ce numéro dans vos contacts afin de pouvoir nous joindre rapidement en cas de besoin, pour signaler un problème ou pour toute question.",
    bot: 'Important : enregistrez ce numéro WhatsApp et écrivez uniquement à ce numéro :',
    outro: 'Bonne journée !',
  },
  es: {
    intro: 'Hola:\nLe escribe el servicio de mantenimiento de Bino.\nLe recomendamos guardar este número en sus contactos para comunicarse rápidamente con nosotros ante cualquier avería, consulta o solicitud.',
    bot: 'Importante: guarde este número de WhatsApp y escriba solo a este número:',
    outro: '¡Que tenga un buen día!',
  },
  ru: {
    intro: 'Здравствуйте!\nЭто служба технического обслуживания Bino.\nРекомендуем сохранить этот номер в контактах, чтобы быстро связаться с нами по любой неисправности, вопросу или просьбе.',
    bot: 'Важно: сохраните этот номер WhatsApp и пишите только на него:',
    outro: 'Хорошего дня!',
  },
}

/** One message in one language. */
export function buildPilotAnnouncementSms(opts?: PilotAnnouncementOptions): string {
  const c = COPY[opts?.locale ?? 'he']
  const digits = digitsForWaMeLink(opts?.whatsappBotPhone)
  const bot = digits
    ? `\n\n${c.bot}\n${formatIsraeliMobileDisplay(digits) || digits}\nhttps://wa.me/${digits}\n`
    : ''
  return stripEmojiForSms(`${c.intro}${bot}\n${c.outro}`)
}

/** True when the draft is an untouched default in any language. */
export function isDefaultPilotSms(text: string | null | undefined, whatsappBotPhone?: string | null): boolean {
  const t = stripEmojiForSms((text ?? '').trim())
  return !t || APP_LOCALES.some((locale) => buildPilotAnnouncementSms({ whatsappBotPhone, locale }) === t)
}

/** Custom draft from UI, or default template — always emoji-safe for 019SMS. */
export function resolvePilotSmsMessage(
  custom?: string | null,
  opts?: PilotAnnouncementOptions
): string {
  const trimmed = (custom ?? '').trim()
  if (!trimmed) return buildPilotAnnouncementSms(opts)
  const cleaned = stripEmojiForSms(trimmed)
  if (!cleaned) throw new Error('ההודעה ריקה לאחר הסרת תווים לא נתמכים')
  return cleaned
}
