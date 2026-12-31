import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResidentPortalMembershipView, TicketScope } from '@/lib/resident-portal/types'
import { createTicketShared } from '@/lib/tickets/create-ticket-service'
import { listPublishedAnnouncementsForMembership } from '@/lib/resident-portal/announcements'
import { listAmenitiesForMembership } from '@/lib/resident-portal/amenities'
import { listChargesForMembership } from '@/lib/resident-portal/charges'
import { residentPaymentsEnabledFor } from '@/lib/resident-portal/payments-access'
import { parseSectorId, residentMidragSearchHref } from '@/lib/resident-portal/midrag'
import { residentTicketVisibilityOr } from '@/lib/resident-portal/ticket-visibility'
import { ticketStatusLabel } from '@/lib/tickets/ticket-status'
import { outboundCopy } from '@/lib/i18n/outbound'
import { DEFAULT_LOCALE, type AppLocale } from '@/lib/i18n/locales'
import { loadTenantLocale } from '@/lib/i18n/recipient-locale'
import { formatMoney } from '@/lib/i18n/format'

export type BotReply = {
  reply: string
  actions?: Array<{
    type: 'create_ticket' | 'midrag' | 'open_payments' | 'none'
    label: string
    href?: string
    payload?: Record<string, unknown>
  }>
  suggestedScope?: TicketScope
  ticket?: { id: string; ticketNumber: number } | null
}

function classifyScope(text: string): TicketScope {
  const t = text.trim()
  if (/דירה|בבית שלי|אצלי|בדירה|פרטי|apartment|my (unit|flat|home|kitchen|bathroom)|private|chez moi|appartement|logement|priv[ée]|apartamento|mi (casa|piso|cocina|baño)|privad|квартир|у меня дома|частн/i.test(t)) return 'private'
  if (/לובי|מעלית|חניה|גינה|גג|משותף|בניין|מחסן משותף|חדר מדרגות|lobby|elevator|lift\b|parking|garage|garden|\broof|stair|hallway|common|building|ascenseur|jardin|toit|escalier|hall\b|immeuble|commun|ascensor|elevador|estacionamiento|garaje|jard[ií]n|tejado|azotea|escalera|vest[ií]bulo|edificio|com[uú]n|лифт|лестниц|подъезд|лобби|парковк|стоянк|крыш|сад\b|общ|здани/i.test(t)) {
    return 'common'
  }
  return 'unclear'
}

function wantsTicketStatus(text: string): boolean {
  return /סטטוס|מה עם הקריאה|מצב התקלה|מספר קריאה|#\d+|\bstatus\b|my (tickets|requests|reports)|ticket (number|#)|what.s happening with|statut|mes (demandes|tickets|signalements)|num[ée]ro de (demande|ticket)|o[uù] en est|\bestado\b|mis (solicitudes|incidencias|reportes|tickets)|n[uú]mero de (solicitud|incidencia)|статус|мои заявки|номер заявки|что с (моей )?заявкой/i.test(text)
}

function wantsPayments(text: string): boolean {
  return /תשלום|חיוב|ועד|יתרה|חשבונית|קבלה|payment|\bpay\b|invoice|receipt|balance|\bdues\b|\bbill|paiement|payer|facture|re[çc]u\b|solde|\bcharges\b|cotisation|\bpagos?\b|pagar|factura|recibo|saldo|cuota|cobro|оплат|плат[её]ж|заплат|сч[её]т|квитанц|задолженн|баланс|взнос/i.test(text)
}

function wantsAmenities(text: string): boolean {
  return /בריכה|כושר|מתקן|שעות|מתי פתוח|\bpool\b|\bgym\b|opening hours|\bhours\b|amenit|when is .* open|piscine|salle de sport|horaires?|heures d|piscina|gimnasio|horario|horas de|бассейн|спортзал|тренаж|часы|расписани|график работы/i.test(text)
}

function wantsAnnouncements(text: string): boolean {
  return /הודעה|הודעות|מודעה|עדכון מההנהלה|announcement|\bnotices?\b|\bnews\b|annonce|actualit[ée]s|communiqu|anuncio|avisos?\b|comunicado|noticias|объявлен|новост|уведомлен/i.test(text)
}

/**
 * Deterministic portal bot — uses only authorized membership context.
 * Does not invent missing data; does not mark payments or book Midrag.
 */
export async function handleResidentBotTurn(
  admin: SupabaseClient,
  membership: ResidentPortalMembershipView,
  opts: {
    userId: string
    message: string
    confirmCreate?: boolean
    scopeOverride?: TicketScope | null
    idempotencyKey?: string | null
    tradeCategory?: string | null
    sectorId?: number | null
    locale?: AppLocale | null
  }
): Promise<BotReply> {
  const locale = opts.locale ?? DEFAULT_LOCALE
  const t = (he: string) => outboundCopy(locale, he)
  const { config: tenant } = await loadTenantLocale(admin, membership.client_id)
  const message = opts.message.trim()
  if (!message) {
    return { reply: t('כתבו בקצרה במה אפשר לעזור — תקלה, תשלום, הודעות או שעות מתקנים.') }
  }

  // Persist conversation (best-effort)
  let conversationId: string | null = null
  try {
    const { data: open } = await admin
      .from('resident_bot_conversations')
      .select('id')
      .eq('user_id', opts.userId)
      .eq('membership_id', membership.id)
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    conversationId = open?.id ?? null
    if (!conversationId) {
      const { data: created } = await admin
        .from('resident_bot_conversations')
        .insert({
          user_id: opts.userId,
          membership_id: membership.id,
          client_id: membership.client_id,
          project_id: membership.project_id,
        })
        .select('id')
        .single()
      conversationId = created?.id ?? null
    }
    if (conversationId) {
      await admin.from('resident_bot_messages').insert({
        conversation_id: conversationId,
        role: 'user',
        content: message,
      })
      await admin
        .from('resident_bot_conversations')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', conversationId)
    }
  } catch (e) {
    console.error('[resident-bot] conversation persist', e)
  }

  if (wantsPayments(message)) {
    if (!(await residentPaymentsEnabledFor(admin, membership.client_id))) {
      const out: BotReply = {
        reply: t('תשלומים דרך הפורטל עדיין לא פעילים. אפשר לפתוח תקלה או לעקוב אחרי תקלות קיימות ממסך התקלות.'),
        actions: [{ type: 'none', label: t('למעקב תקלות'), href: '/resident/tickets' }],
      }
      await persistAssistant(admin, conversationId, out.reply)
      return out
    }
    const { openBalance, charges } = await listChargesForMembership(admin, membership)
    const open = charges.filter((c) => c.status === 'sent' || c.status === 'failed').length
    const reply =
      open === 0
        ? t('אין חיובים פתוחים שפורסמו עבורכם כרגע. היסטוריה מלאה במסך התשלומים.')
        : t(`יתרה פתוחה משוערת: ${locale === 'he' && tenant.currency === 'ILS' ? `₪${openBalance.toLocaleString('he-IL')}` : formatMoney(openBalance, locale, tenant.currency)} (${open} חיובים). לתשלום עברו למסך התשלומים — הסטטוס מתעדכן רק אחרי אישור שרת.`)
    const out: BotReply = {
      reply,
      actions: [{ type: 'open_payments', label: t('מעבר לתשלומים'), href: '/resident/payments' }],
    }
    await persistAssistant(admin, conversationId, out.reply)
    return out
  }

  if (wantsAnnouncements(message)) {
    const list = await listPublishedAnnouncementsForMembership(admin, membership)
    const reply =
      list.length === 0
        ? t('אין כרגע הודעות שפורסמו לדיירים בפרויקט זה.')
        : `${t('הודעות אחרונות')}:\n${list
            .slice(0, 3)
            .map((a) => `• ${a.title}`)
            .join('\n')}`
    await persistAssistant(admin, conversationId, reply)
    return { reply }
  }

  if (wantsAmenities(message)) {
    const amenities = await listAmenitiesForMembership(admin, membership)
    if (amenities.length === 0) {
      const reply = t('לא פורסמו שעות מתקנים לפרויקט זה.')
      await persistAssistant(admin, conversationId, reply)
      return { reply }
    }
    const lines = amenities.map((a) => {
      if (a.today.source === 'none') return `• ${a.name}: ${t('לא פורסמו שעות להיום')}`
      if (a.today.is_closed) return `• ${a.name}: ${t('סגור היום')}`
      return `• ${a.name}: ${a.today.opens_at}–${a.today.closes_at}`
    })
    const reply = `${t(tenant.timezone === 'Asia/Jerusalem' ? 'שעות להיום (שעון ישראל)' : 'שעות להיום')}:\n${lines.join('\n')}`
    await persistAssistant(admin, conversationId, reply)
    return { reply }
  }

  if (wantsTicketStatus(message)) {
    const visibilityOr = await residentTicketVisibilityOr(admin, membership)
    const { data: tickets } = await admin
      .from('tickets')
      .select('id, ticket_number, status, opened_at, closed_at')
      .eq('client_id', membership.client_id)
      .eq('project_id', membership.project_id)
      .or(visibilityOr)
      .is('deleted_at', null)
      .order('opened_at', { ascending: false })
      .limit(5)
    if (!tickets?.length) {
      const reply = t('לא נמצאו קריאות פתוחות או קריאות שפתחתם בבניין זה.')
      await persistAssistant(admin, conversationId, reply)
      return { reply }
    }
    const reply = tickets
      .map((row) => `#${row.ticket_number}: ${ticketStatusLabel(String(row.status), locale)}`)
      .join('\n')
    await persistAssistant(admin, conversationId, reply)
    return { reply: `${t('הקריאות שלכם')}:\n${reply}` }
  }

  const scope = opts.scopeOverride || classifyScope(message)

  if (opts.confirmCreate) {
    try {
      const created = await createTicketShared(admin, {
        clientId: membership.client_id,
        projectId: membership.project_id,
        description: message,
        language: locale,
        source: 'portal',
        reporterName: membership.resident_name,
        residentId: membership.resident_id,
        unitId: membership.unit_id,
        reporterMembershipId: membership.id,
        scope,
        portalIdempotencyKey: opts.idempotencyKey || null,
        autoAssign: scope !== 'private',
        skipPendingResident: true,
      })
      let reply = created.reused
        ? t(`הקריאה כבר נפתחה: מספר ${created.ticketNumber}.`)
        : t(`נפתחה קריאה מספר ${created.ticketNumber}.`)

      const actions: BotReply['actions'] = [
        { type: 'none', label: t('למעקב'), href: `/resident/tickets` },
      ]

      if (scope === 'private' && tenant.country !== 'IL') {
        reply += ` ${t('זו תקלה פרטית — חברת הניהול לא משבצת אותה אוטומטית.')}`
      } else if (scope === 'private') {
        const city = membership.project_city
        const sectorId = parseSectorId(opts.sectorId ?? opts.tradeCategory, 4)
        const midrag = residentMidragSearchHref({ sectorId, city })
        if (midrag.href) {
          actions.unshift({
            type: 'midrag',
            label: midrag.needsCityPicker
              ? t('בחירת עיר במידרג')
              : t('חיפוש בעל מקצוע במידרג'),
            href: midrag.href,
          })
          reply += midrag.cityMapped
            ? ` ${t('זו תקלה פרטית — חברת הניהול לא משבצת אותה אוטומטית. אפשר לחפש בעל מקצוע במידרג.')}`
            : ` ${t('זו תקלה פרטית. העיר לא ממופה למידרג — בחרו עיר בקישור או הגדירו עיר בפרויקט.')}`
        }
      }

      const out: BotReply = {
        reply,
        suggestedScope: scope,
        ticket: { id: created.ticketId, ticketNumber: created.ticketNumber },
        actions,
      }
      await persistAssistant(admin, conversationId, out.reply)
      return out
    } catch (e) {
      const msg = t(e instanceof Error ? e.message : 'פתיחת קריאה נכשלה')
      console.error('[resident-bot] create ticket', e)
      const out: BotReply = {
        reply: `${msg}. ${t('אפשר לפתוח תקלה ידנית בטופס.')}`,
        actions: [{ type: 'create_ticket', label: t('טופס תקלה'), href: '/resident/tickets' }],
      }
      await persistAssistant(admin, conversationId, out.reply)
      return out
    }
  }

  const scopeLabel =
    scope === 'common'
      ? 'בשטח המשותף של הבניין'
      : scope === 'private'
        ? 'בתוך הדירה'
        : 'מיקום לא ברור'
  const reply = t(`נשמע כמו תקלה (${scopeLabel}). אפשר לתקן את הסיווג ולאשר פתיחת קריאה. אם השירות נכשל — השתמשו בטופס התקלות.`)
  const out: BotReply = {
    reply,
    suggestedScope: scope,
    actions: [
      {
        type: 'create_ticket',
        label: t('אישור ופתיחת קריאה'),
        payload: { confirmCreate: true, scope, message },
      },
    ],
  }
  await persistAssistant(admin, conversationId, out.reply)
  return out
}

async function persistAssistant(
  admin: SupabaseClient,
  conversationId: string | null,
  content: string
) {
  if (!conversationId) return
  try {
    await admin.from('resident_bot_messages').insert({
      conversation_id: conversationId,
      role: 'assistant',
      content,
    })
  } catch (e) {
    console.error('[resident-bot] assistant persist', e)
  }
}
