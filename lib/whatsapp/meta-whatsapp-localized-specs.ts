import { LOCALE_LABELS, type AppLocale } from '@/lib/i18n/locales'
import { outboundCopy } from '@/lib/i18n/outbound'
import { META_WHATSAPP_TEMPLATE_SPECS, type MetaTemplateSpec } from '@/lib/whatsapp/meta-whatsapp-template-specs'

export const META_DRAFT_LANGS = ['en', 'fr', 'es', 'ru'] as const

const META_LOCALIZED_BODIES: Record<string, Record<string, { body: string; footer?: string | null; button?: string }>> = {
  ticket_closed: {
    en: { body: 'Hello, ticket #{{1}} you reported in building {{2}} has been handled and closed.\n\nIf there is another issue, you can contact us at any time.' },
    fr: { body: 'Bonjour, le ticket n°{{1}} que vous avez signalé dans l\'immeuble {{2}} a été traité et fermé.\n\nS\'il y a un autre problème, vous pouvez nous contacter à tout moment.' },
    es: { body: 'Hola, el ticket n.º {{1}} que reportó en el edificio {{2}} fue atendido y cerrado.\n\nSi hay otro problema, puede contactarnos en cualquier momento.' },
    ru: { body: 'Здравствуйте! Заявка №{{1}}, которую вы оставили по зданию {{2}}, выполнена и закрыта.\n\nЕсли возникнет другая проблема, вы можете связаться с нами в любое время.' },
  },
  sla_escalation: {
    en: { body: 'Hello, your request #{{1}} about "{{2}}" is still in progress.\n\nWe are handling it. Thank you for your patience.' },
    fr: { body: 'Bonjour, votre demande n°{{1}} concernant « {{2}} » est toujours en cours.\n\nNous nous en occupons. Merci de votre patience.' },
    es: { body: 'Hola, su solicitud n.º {{1}} sobre "{{2}}" sigue en curso.\n\nLa estamos atendiendo. Gracias por su paciencia.' },
    ru: { body: 'Здравствуйте, ваша заявка №{{1}} по теме «{{2}}» всё ещё в работе.\n\nМы ею занимаемся. Спасибо за терпение.' },
  },
  manager_reply: {
    en: { body: 'Hello {{1}},\n\n{{2}}\n\nTo confirm, tap "Received", or reply with a message.', footer: 'Management team', button: 'Received' },
    fr: { body: 'Bonjour {{1}},\n\n{{2}}\n\nPour confirmer, appuyez sur « Reçu », ou répondez par un message.', footer: 'Équipe de gestion', button: 'Reçu' },
    es: { body: 'Hola {{1}},\n\n{{2}}\n\nPara confirmar, pulse «Recibido», o responda con un mensaje.', footer: 'Equipo de administración', button: 'Recibido' },
    ru: { body: 'Здравствуйте, {{1}}!\n\n{{2}}\n\nЧтобы подтвердить, нажмите «Получено» или ответьте сообщением.', footer: 'Команда управления', button: 'Получено' },
  },
  worker_assignment: {
    en: { body: 'New ticket in {{1}}\nNumber: #{{2}}\n{{3}}' },
    fr: { body: 'Nouveau ticket dans {{1}}\nNuméro : #{{2}}\n{{3}}' },
    es: { body: 'Nuevo ticket en {{1}}\nNúmero: #{{2}}\n{{3}}' },
    ru: { body: 'Новая заявка в {{1}}\nНомер: #{{2}}\n{{3}}' },
  },
  worker_completion_photo: {
    en: { body: 'Hello, the repair in building {{1}} is complete.\n\nThank you for the report.' },
    fr: { body: 'Bonjour, la réparation dans l\'immeuble {{1}} est terminée.\n\nMerci pour le signalement.' },
    es: { body: 'Hola, la reparación en el edificio {{1}} está completa.\n\nGracias por el aviso.' },
    ru: { body: 'Здравствуйте, ремонт в здании {{1}} завершён.\n\nСпасибо за сообщение.' },
  },
}

/** Draft specs for en/fr/es/ru. Kept apart from the live list so nothing is submitted to Meta. */
export function localizedMetaTemplateSpecs(lang: Exclude<AppLocale, 'he'>): MetaTemplateSpec[] {
  const t = (s: string) => outboundCopy(lang, s)
  return META_WHATSAPP_TEMPLATE_SPECS.map((spec) => {
    const copy = META_LOCALIZED_BODIES[spec.id]?.[lang]
    const buttons = spec.buttonComponents?.map((b) => ({ ...b, text: (copy?.button ?? t(b.text)).slice(0, 25) })) ?? null
    return {
      ...spec,
      id: `${spec.id}_${lang}`,
      metaName: `${spec.metaName}_${lang}`,
      status: 'todo',
      language: lang,
      languageLabel: LOCALE_LABELS[lang],
      body: copy?.body ?? t(spec.body),
      variables: spec.variables.map((v) => ({ ...v, sample: t(v.sample) })),
      footer: copy?.footer ?? (spec.footer ? t(spec.footer) : null),
      buttonComponents: buttons,
      buttons: buttons ? buttons.map((b) => `${b.type} · ${b.text}`).join(' / ') : null,
      notes: [`טיוטה בלבד. ההגשה ל־Meta דורשת אישור בכתב של הבעלים, ואחרי האישור יש להוסיף ${lang} ל־WHATSAPP_META_APPROVED_LANGS.`],
    }
  })
}
