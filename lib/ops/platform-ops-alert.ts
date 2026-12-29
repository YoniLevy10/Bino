import { sendResendEmail } from '@/lib/email-resend'
import type { BinoEmailRow } from '@/lib/email/bino-email-layout'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getPublicAppUrl } from '@/lib/shared/public-app-url'

const DEDUP_WINDOW_MS = 30 * 60 * 1000

/** Default inbox when PLATFORM_OPS_EMAIL and VAPID_SUBJECT mailto are unset. */
const DEFAULT_PLATFORM_OPS_EMAIL = 'levyyoni5@gmail.com'

export type PlatformOpsAlertKind =
  | 'sms_failure'
  | 'whatsapp_failure'
  | 'ticket_create_failure'
  | 'media_attach_failure'
  | 'operational_error'

export type PlatformOpsAlertInput = {
  kind: PlatformOpsAlertKind
  title: string
  message: string
  clientId?: string | null
  clientName?: string | null
  details?: Record<string, unknown>
}

function resolveOpsEmail(): string {
  const explicit = (process.env.PLATFORM_OPS_EMAIL || '').trim()
  if (explicit) return explicit
  const vapid = (process.env.VAPID_SUBJECT || '').trim()
  const mailto = vapid.match(/^mailto:(.+)$/i)
  if (mailto?.[1]) return mailto[1].trim()
  return DEFAULT_PLATFORM_OPS_EMAIL
}

function buildDedupKey(input: PlatformOpsAlertInput): string {
  const clientPart = input.clientId || 'global'
  const detailHint =
    typeof input.details?.reason === 'string'
      ? input.details.reason
      : typeof input.details?.context === 'string'
        ? input.details.context
        : typeof input.details?.channel === 'string'
          ? input.details.channel
          : typeof input.details?.to === 'string'
            ? input.details.to
            : typeof input.details?.ticketId === 'string'
              ? input.details.ticketId
              : ''
  return `${input.kind}:${clientPart}:${input.title}:${detailHint}`.slice(0, 200)
}

async function shouldSendAlert(dedupKey: string): Promise<boolean> {
  try {
    const admin = getSupabaseAdmin()
    const cutoff = new Date(Date.now() - DEDUP_WINDOW_MS).toISOString()
    const { data } = await admin
      .from('platform_ops_alert_sent')
      .select('sent_at')
      .eq('dedup_key', dedupKey)
      .gte('sent_at', cutoff)
      .maybeSingle()
    return !data
  } catch {
    return true
  }
}

async function markAlertSent(dedupKey: string): Promise<void> {
  try {
    const admin = getSupabaseAdmin()
    await admin.from('platform_ops_alert_sent').upsert(
      { dedup_key: dedupKey, sent_at: new Date().toISOString() },
      { onConflict: 'dedup_key' }
    )
  } catch (e) {
    console.error('[platform-ops-alert] dedup upsert failed:', e instanceof Error ? e.message : String(e))
  }
}

const DETAIL_LABELS: Record<string, string> = {
  reason: 'סיבה',
  adminEmail: 'אימייל',
  signupIntent: 'סוג חשבון',
  context: 'הקשר',
  channel: 'ערוץ',
  to: 'נמען',
  ticketId: 'תקלה',
}

const DETAIL_VALUES: Record<string, string> = {
  new_self_serve_signup: 'הרשמה עצמית חדשה',
  building_vaad: 'ועד בית / בניין',
  management_company: 'חברת ניהול ואחזקה',
}

function formatDetailValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return DETAIL_VALUES[value] || value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function opsAlertRows(input: PlatformOpsAlertInput, appUrl: string): BinoEmailRow[] {
  const rows: BinoEmailRow[] = []
  if (input.clientName) rows.push({ label: 'לקוח', value: input.clientName })
  else if (input.clientId) rows.push({ label: 'מזהה לקוח', value: input.clientId })
  if (appUrl) rows.push({ label: 'מערכת', value: appUrl })
  for (const [key, value] of Object.entries(input.details ?? {})) {
    const formatted = formatDetailValue(value).trim()
    if (!formatted) continue
    rows.push({ label: DETAIL_LABELS[key] || key, value: formatted.slice(0, 500) })
  }
  return rows
}

async function sendOpsEmail(subject: string, body: string, rows: BinoEmailRow[]): Promise<boolean> {
  const to = resolveOpsEmail()
  const result = await sendResendEmail({
    to,
    subject: subject.slice(0, 200),
    body: body.slice(0, 12000),
    rows,
  })
  if (!result.ok) {
    console.error('[platform-ops-alert] Resend failed:', result.error)
    return false
  }
  return true
}

/**
 * Email platform operator on operational failures (not shown in tenant UI).
 * Deduped ~30 min per incident key. Uses PLATFORM_OPS_EMAIL (or default / VAPID_SUBJECT mailto). Requires RESEND_API_KEY.
 */
export async function notifyPlatformOps(input: PlatformOpsAlertInput): Promise<void> {
  const dedupKey = buildDedupKey(input)
  if (!(await shouldSendAlert(dedupKey))) return

  const appUrl = getPublicAppUrl()
  const subject = `${input.title}`.slice(0, 200)
  const sent = await sendOpsEmail(subject, input.message, opsAlertRows(input, appUrl))
  if (sent) await markAlertSent(dedupKey)
}