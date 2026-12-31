import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { requireSessionClientId, requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { checkAuthenticatedPostRouteLimit, checkAuthenticatedReadRouteLimit } from '@/lib/shared/rate-limit'
import { translateSource } from '@/lib/i18n/gettext'
import { APP_LOCALES } from '@/lib/i18n/locales'
import { SMS_TEMPLATE_EDITOR_DEFAULTS, WHATSAPP_TEMPLATE_EDITOR_DEFAULTS, WHATSAPP_TEMPLATE_KEYS } from '@/lib/whatsapp/whatsapp-template-keys'
import { whatsAppTemplatePreviewVars } from '@/lib/whatsapp/whatsapp-template-preview'
import { withAllLanguages } from '@/lib/whatsapp/whatsapp-templates'
import { saveWhatsappTemplatesBodySchema } from '@/lib/api-body-schemas'
import { getLogger } from '@/lib/shared/logging'

export async function POST(req: Request) {
  const logger = getLogger()
  const requestId = `save-templates-${Date.now()}`

  try {
    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response
    const clientId = auth.ctx.clientId

    const admin = getSupabaseAdmin()
    const rl = await checkAuthenticatedPostRouteLimit(admin, auth.ctx.userId, 'save-whatsapp-templates')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.', requestId }, { status: 429 })
    }

    const rawBody = await req.json().catch(() => null)
    const validated = saveWhatsappTemplatesBodySchema.safeParse(rawBody)
    if (!validated.success) {
      return NextResponse.json({ error: validated.error.flatten() }, { status: 400 })
    }

    const now = new Date().toISOString()
    const rows = validated.data.templates.map((t) => ({
      client_id: clientId,
      template_key: t.template_key,
      template_text: t.template_text,
      updated_at: now,
    }))

    const { error } = await admin.from('whatsapp_templates').upsert(rows, {
      onConflict: 'client_id,template_key',
    })

    if (error) {
      logger.error('TEMPLATES_API', 'Save templates failed', new Error(error.message), { requestId, clientId })
      return NextResponse.json({ error: 'שמירה נכשלה', requestId }, { status: 500 })
    }

    return NextResponse.json({ success: true, requestId })
  } catch (e) {
    logger.error('TEMPLATES_API', 'save templates error', e instanceof Error ? e : new Error(String(e)), { requestId })
    return NextResponse.json({ error: 'שגיאת שרת', requestId }, { status: 500 })
  }
}

const expand = (src: Record<string, string>) => Object.fromEntries(Object.entries(src).map(([k, v]) => [k, withAllLanguages(v)]))

/** Default templates and preview samples in all five languages. */
export async function GET() {
  const auth = await requireSessionClientId()
  if (!auth.ok) return auth.response
  const rl = await checkAuthenticatedReadRouteLimit(getSupabaseAdmin(), auth.ctx.userId, 'template-defaults')
  if (rl.isLimited) return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
  const values = new Set<string>(['מגדלי הים התיכון', 'נזילה מהצנרת בחדר האמבטיה', 'ישראל ישראלי', 'בניין: ב׳\n', 'ועד הבית'])
  for (const k of WHATSAPP_TEMPLATE_KEYS) for (const v of Object.values(whatsAppTemplatePreviewVars(k))) if (v) values.add(v)
  const samples = Object.fromEntries(
    APP_LOCALES.filter((l) => l !== 'he').map((l) => [l, Object.fromEntries([...values].map((v) => [v, translateSource(l, v)]))])
  )
  return NextResponse.json({ wa: expand(WHATSAPP_TEMPLATE_EDITOR_DEFAULTS), sms: expand(SMS_TEMPLATE_EDITOR_DEFAULTS), samples })
}
