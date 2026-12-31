import { metaTemplateForLocale, outboundFor } from '@/lib/i18n/outbound'
import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { whatsappSendTemplateBodySchema } from '@/lib/whatsapp/whatsapp-api-schemas'
import {
  persistWhatsAppMessage,
  extractMetaWaMessageId,
} from '@/lib/whatsapp/whatsapp-message-store'
import { enterManagerTakeover } from '@/lib/whatsapp/whatsapp-manager-takeover'
import { sendWhatsAppTemplateMessageWithCredentials } from '@/lib/whatsapp/whatsapp-send'
import { requireSessionClientPaidAddon } from '@/lib/require-paid-addon'
import { PAID_ADDON_KEYS } from '@/lib/addons/paid-addons'
import { whatsappDbPhoneKey } from '@/lib/whatsapp/whatsapp-test-phone'
import {
  buildInboxTemplatePreview,
  getInboxMetaTemplateById,
} from '@/lib/whatsapp/whatsapp-inbox-meta-templates'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'

export async function POST(req: Request) {
  const auth = await requireSessionClientPaidAddon(PAID_ADDON_KEYS.whatsapp_inbox, { write: true })
  if (!auth.ok) return auth.response

  const admin = getSupabaseAdmin()
  const rl = await checkAuthenticatedPostRouteLimit(admin, auth.ctx.userId, 'whatsapp-send-template')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
  }

  const parsed = whatsappSendTemplateBodySchema.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }

  const catalog = getInboxMetaTemplateById(parsed.data.template_id)
  if (!catalog) {
    return NextResponse.json({ error: 'תבנית לא נמצאה' }, { status: 400 })
  }

  if (parsed.data.params.length !== catalog.params.length) {
    return NextResponse.json(
      { error: `נדרשים ${catalog.params.length} שדות לתבנית זו` },
      { status: 400 }
    )
  }

  for (let i = 0; i < catalog.params.length; i++) {
    if (!parsed.data.params[i]?.trim()) {
      return NextResponse.json(
        { error: `שדה חובה: ${catalog.params[i].label}` },
        { status: 400 }
      )
    }
  }

  const phone = normalizePhone(whatsappDbPhoneKey(parsed.data.phone))
  if (!phone || phone.startsWith('wa_test_')) {
    return NextResponse.json({ error: 'מספר לא תקין לשליחה' }, { status: 400 })
  }

  const { data: clientRow } = await admin
    .from('clients')
    .select('whatsapp_phone_number_id, whatsapp_access_token')
    .eq('id', auth.ctx.clientId)
    .maybeSingle()

  const phoneNumberId = (clientRow as { whatsapp_phone_number_id?: string } | null)?.whatsapp_phone_number_id
  const accessToken = (clientRow as { whatsapp_access_token?: string } | null)?.whatsapp_access_token

  if (!phoneNumberId || !accessToken) {
    return NextResponse.json({ error: 'WhatsApp לא מוגדר ללקוח' }, { status: 400 })
  }

  const out = await outboundFor(admin, auth.ctx.clientId, { phone })
  const tpl = metaTemplateForLocale(catalog.resolveMetaName(), out.locale)
  if (!tpl) {
    return NextResponse.json(
      { error: 'אין עדיין תבנית Meta מאושרת בשפת הנמען. אפשר לשלוח הודעה חופשית כשהנמען כותב, או לפנות ב-SMS.', code: 'WA_TEMPLATE_LANGUAGE' },
      { status: 409 }
    )
  }
  const templateName = tpl.name
  const bodyParams = parsed.data.params.map((p) => out.t(p.trim()))

  const result = await sendWhatsAppTemplateMessageWithCredentials(
    phone,
    templateName,
    bodyParams,
    { phoneNumberId, accessToken },
    tpl.language,
    { clientId: auth.ctx.clientId }
  )

  if (!result) {
    return NextResponse.json(
      {
        error: `שליחת תבנית "${templateName}" נכשלה — ודאו שהיא מאושרת ב-Meta.`,
        code: 'WA_TEMPLATE_FAILED',
      },
      { status: 502 }
    )
  }

  const previewBody = buildInboxTemplatePreview(catalog, bodyParams)
  await persistWhatsAppMessage(admin, {
    clientId: auth.ctx.clientId,
    phone,
    direction: 'out',
    body: `[תבנית: ${catalog.label}] ${previewBody}`,
    messageType: 'template',
    waMessageId: extractMetaWaMessageId(result),
    outboundSource: 'manager_inbox',
  })
  await enterManagerTakeover(admin, auth.ctx.clientId, phone)

  return NextResponse.json({
    ok: true,
    wa_message_id: extractMetaWaMessageId(result),
    template_name: templateName,
  })
}
