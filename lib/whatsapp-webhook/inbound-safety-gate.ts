/**
 * Common safety and scope gate for inbound WhatsApp free text.
 *
 * Every free-text message is cleared here before any branch may create or
 * update a ticket, select a building, register a resident, or hand off.
 * One model decision per message is taken here and reused downstream.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadWhatsAppThreadForPhone } from '@/lib/whatsapp/whatsapp-message-store'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import {
  classifyEmergency,
  emergencyResidentCopy,
  isEmergencyResidentCopy,
  normalizeScopeText,
  type EmergencyKind,
} from '@/lib/whatsapp/whatsapp-emergency'
import { isGreetingSmallTalk } from '@/lib/whatsapp/whatsapp-intent'
import {
  isOutOfScopeRequest,
  isPrivateMaintenanceReport,
} from '@/lib/whatsapp/whatsapp-maintenance-scope'
import { isForeignAddressReply } from '@/lib/whatsapp-ai-chat/address-guard'
import {
  decideClientAiChatTurn,
  emergencyForTurn,
  type AiChatDecision,
  type AiChatPromptInput,
} from '@/lib/whatsapp-ai-chat/decision'

export type SafetyVerdict =
  | { kind: 'emergency'; emergency: EmergencyKind; source: 'host' | 'model' }
  | { kind: 'unscreened'; reason: 'ai_disabled' | 'model_unavailable' }
  | {
      kind: 'cleared'
      /** Null only for closed-form control input. */
      decision: AiChatDecision | null
      /** Scope of this message alone. Context-aware branches recompute with history. */
      outOfScope: boolean
    }

export type DecideFn = (input: AiChatPromptInput) => Promise<AiChatDecision | null>

const HANDOFF_COMMANDS = new Set([
  'מנהל', 'מנהלת', 'נציג', 'נציגה', 'מענה אנושי', 'אני רוצה לדבר עם נציג', 'אני רוצה לדבר עם מנהל',
  'human', 'agent', 'talk to a manager', 'speak to a manager', 'i want to speak to a manager',
  'humain', 'conseiller',
  'agente', 'operador', 'оператор',
])
const CONTROL = new Set([
  'כן', 'לא', 'לא נכון', 'מאשר', 'מאשרת', 'אשר', 'מעולה', 'יופי',
  'yes', 'no', 'ok', 'okay', 'confirm', 'confirmed', 'ty',
  'oui', 'non', "d'accord", 'daccord',
  'si', 'confirmo', 'да', 'нет', 'подтверждаю', 'estado', 'статус',
  'סטטוס', 'מה הסטטוס', 'מה קורה', 'עדכון', 'status', 'statut',
  ...HANDOFF_COMMANDS,
])

const controlKey = (t: string) => normalizeScopeText(t).replace(/^[¡¿]+|[!?.…,]+$/g, '').trim()

/** Exact handoff command. Carries no content that could hide an emergency. */
export function isHandoffCommand(text: string): boolean {
  return HANDOFF_COMMANDS.has(controlKey(text))
}

/** Closed-form input: greetings, yes/no, list numbers, QR codes, fixed commands. */
export function isControlInput(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (/^\d{1,2}[.)]?$/.test(t)) return true
  if (/^START_[A-Z0-9_]{1,30}$/i.test(t)) return true
  if (/^(?:👍|✅|🙏|👌)+$/u.test(t)) return true
  const key = controlKey(t)
  if (CONTROL.has(key)) return true
  // isGreetingSmallTalk has a prefix rule; require that every word is a greeting word.
  return isGreetingSmallTalk(t) && key.split(' ').every((w) => isGreetingSmallTalk(w) || w === 'טוב' || w === 'רבה')
}

export function scopeVerdict(text: string, decision: AiChatDecision | null | undefined): boolean {
  return isPrivateMaintenanceReport(text) || (decision?.action === 'out_of_scope' && isOutOfScopeRequest(text, true))
}

export async function screenInboundText(args: {
  text: string
  /** Tenant and sender AI setting. The model is never called when false. */
  aiEnabled: boolean
  prompt?: () => Promise<AiChatPromptInput>
  decide?: DecideFn
}): Promise<SafetyVerdict> {
  const text = args.text.trim()
  const host = classifyEmergency(text)
  if (host) return { kind: 'emergency', emergency: host.kind, source: 'host' }
  if (isControlInput(text)) return { kind: 'cleared', decision: null, outOfScope: false }
  if (!args.aiEnabled) return { kind: 'unscreened', reason: 'ai_disabled' }

  const decide = args.decide ?? decideClientAiChatTurn
  let decision: AiChatDecision | null = null
  try {
    const input: AiChatPromptInput = args.prompt
      ? await args.prompt()
      : { latestUserText: text, history: [], residentName: null, projectName: null, projectKnown: true }
    const started = Date.now()
    decision = await decide(input)
    // One retry for a fast failure (bad JSON, blip). Slow failures would exceed the webhook budget.
    if (!decision && Date.now() - started < 5000) decision = await decide(input)
  } catch {
    decision = null
  }
  if (!decision) return { kind: 'unscreened', reason: 'model_unavailable' }

  const emergency = emergencyForTurn(text, decision)
  if (emergency) return { kind: 'emergency', emergency, source: 'model' }
  return { kind: 'cleared', decision, outOfScope: scopeVerdict(text, decision) }
}

const HELD: Record<ResidentLang, { head: string; retry: string; human: string }> = {
  he: {
    head: 'BINO מטפלת רק בתחזוקה בשטחים המשותפים של הבניין ואינה נותנת מענה לחירום. במקרה חירום התקשרו עכשיו: משטרה 100, מד"א 101, כבאות והצלה 102. לא ניתן לטפל בהודעה הזו אוטומטית, ולכן לא נפתחה ולא עודכנה קריאה ואף אחד לא קיבל התראה.',
    retry: 'אפשר לנסות לשלוח שוב בעוד כמה דקות.',
    human: 'לפנייה למנהל הבניין כתבו רק "נציג".',
  },
  en: {
    head: 'BINO handles maintenance in shared building areas only and does not respond to emergencies. In an emergency call now: police 100, ambulance 101, fire and rescue 102. This message could not be processed automatically, so no request was opened or updated and no one was alerted.',
    retry: 'You can try sending it again in a few minutes.',
    human: 'To reach the building manager, reply only "agent".',
  },
  fr: {
    head: "BINO gère uniquement l'entretien des parties communes et ne répond pas aux urgences. En cas d'urgence appelez maintenant : police 100, ambulance 101, pompiers 102. Ce message n'a pas pu être traité automatiquement, aucune demande n'a donc été créée ni modifiée et personne n'a été alerté.",
    retry: 'Vous pouvez réessayer dans quelques minutes.',
    human: 'Pour joindre la gestion, répondez seulement « conseiller ».',
  },
  es: {
    head: 'BINO solo gestiona el mantenimiento de las zonas comunes del edificio y no atiende emergencias. En una emergencia llame ahora: policía 100, ambulancia 101, bomberos 102. Este mensaje no se pudo procesar automáticamente, así que no se abrió ni actualizó ninguna solicitud y nadie fue alertado.',
    retry: 'Puede intentar enviarlo de nuevo en unos minutos.',
    human: 'Para hablar con el administrador, responda solo "agente".',
  },
  ru: {
    head: 'BINO обслуживает только места общего пользования здания и не принимает экстренные вызовы. При чрезвычайной ситуации звоните сейчас: полиция 100, скорая 101, пожарные 102. Это сообщение не удалось обработать автоматически, поэтому заявка не открыта и никто не уведомлён.',
    retry: 'Можно отправить сообщение ещё раз через несколько минут.',
    human: 'Чтобы связаться с управляющим, ответьте только «оператор».',
  },
}

export function unscreenedReply(reason: 'ai_disabled' | 'model_unavailable', lang: ResidentLang): string {
  const c = HELD[lang]
  return [c.head, reason === 'model_unavailable' ? c.retry : '', c.human].filter(Boolean).join(' ')
}

export function isUnscreenedReply(text: string): boolean {
  return Object.values(HELD).some((c) => text.startsWith(c.head.slice(0, 60)) && text.includes(c.human))
}

/** Reply that ends the turn, or null when the message may proceed. */
export function blockingNotice(v: SafetyVerdict, lang: ResidentLang): string | null {
  if (v.kind === 'emergency') return emergencyResidentCopy(v.emergency, lang)
  if (v.kind === 'unscreened') return unscreenedReply(v.reason, lang)
  return null
}

/** Notices after which earlier resident text must not be reused. */
export function closesThread(text: string): boolean {
  return isEmergencyResidentCopy(text) || isUnscreenedReply(text) || isForeignAddressReply(text)
}

/** True when `candidate` is text this turn's screening already covered. */
export function coveredByScreening(candidate: string, screened: string[]): boolean {
  const c = normalizeScopeText(candidate)
  return screened.some((s) => {
    const n = normalizeScopeText(s)
    return Boolean(n) && (n === c || n.includes(c))
  })
}

const CLEARANCE_TTL_MS = 2 * 60 * 60 * 1000

/** Remember on the inbox row that the model cleared this message. */
export async function recordClearance(
  db: SupabaseClient,
  clientId: string,
  waMessageId: string | null | undefined,
  alsoCovers?: string
): Promise<void> {
  if (!waMessageId) return
  await db
    .from('whatsapp_messages')
    .update({ interactive_payload: { safety_cleared: true, ...(alsoCovers ? { safety_covers: alsoCovers } : {}) } })
    .eq('client_id', clientId)
    .eq('wa_message_id', waMessageId)
    .eq('direction', 'in')
}

/** True when every part of `text` was cleared by the model for this sender recently. */
export async function wasClearedEarlier(
  db: SupabaseClient,
  clientId: string,
  phone: string,
  text: string,
  waMessageId?: string
): Promise<boolean> {
  if (classifyEmergency(text)) return false
  try {
    const { messages } = await loadWhatsAppThreadForPhone(db, clientId, phone, 30)
    const cleared: string[] = []
    for (const m of (messages || []) as Array<{
      direction?: string; body?: string | null; created_at?: string; wa_message_id?: string | null
      interactive_payload?: Record<string, unknown> | null
    }>) {
      if (m.direction !== 'in' || m.interactive_payload?.safety_cleared !== true) continue
      if (!(Date.now() - Date.parse(m.created_at || '') <= CLEARANCE_TTL_MS)) continue
      if (waMessageId) {
        if (m.wa_message_id === waMessageId) return true
        continue
      }
      cleared.push(normalizeScopeText(m.body || ''))
      const covers = m.interactive_payload.safety_covers
      if (typeof covers === 'string') cleared.push(normalizeScopeText(covers))
    }
    if (waMessageId || !cleared.length) return false
    return cleared.includes(normalizeScopeText(text)) || text.split(' — ').every((part) => cleared.includes(normalizeScopeText(part)))
  } catch {
    return false
  }
}
