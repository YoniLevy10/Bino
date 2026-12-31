import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { settingsUpdateBodySchema } from '@/lib/api-body-schemas'
import { logAudit } from '@/lib/audit'
import { formatZodError } from '@/lib/errors/format-zod-error'
import {
  assertTenantCanEnableGrow,
  findOtherClientUsingGrowUserId,
  normalizeGrowUserId,
} from '@/lib/payments/grow-credentials'
import {
  assertTenantCanEnableIcount,
  normalizeIcountApiToken,
  normalizeIcountCid,
  normalizeIcountPaypageId,
} from '@/lib/payments/icount-credentials'
import { normalizePhone019 } from '@/lib/sms/sms-019-core'
import { residentPhoneForTenant } from '@/lib/phone/normalize-phone'
import { SMS_REGION_UNAVAILABLE, normalizeTenantLocale } from '@/lib/i18n/tenant-locale'
import { clearTenantLocaleCache, tenantCountry } from '@/lib/i18n/recipient-locale'

export async function POST(req: Request) {
  const auth = await requireSessionWriteAccess()
  if (!auth.ok) return auth.response
  const { clientId, userId } = auth.ctx

  const admin = getSupabaseAdmin()
  const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'settings-update')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
  }

  const rawBody = await req.json().catch(() => null)
  const validated = settingsUpdateBodySchema.safeParse(rawBody)
  if (!validated.success) {
    return NextResponse.json({ error: formatZodError(validated.error) }, { status: 400 })
  }

  const payload = validated.data as Record<string, unknown>
  if ('grow_user_id' in payload) {
    payload.grow_user_id = normalizeGrowUserId(
      payload.grow_user_id as string | null | undefined
    )
  }
  if ('icount_cid' in payload) {
    payload.icount_cid = normalizeIcountCid(
      payload.icount_cid as string | null | undefined
    )
  }
  if ('icount_paypage_id' in payload) {
    payload.icount_paypage_id = normalizeIcountPaypageId(
      payload.icount_paypage_id as string | null | undefined
    )
  }
  if ('icount_api_token' in payload) {
    payload.icount_api_token = normalizeIcountApiToken(
      payload.icount_api_token as string | null | undefined
    )
  }
  const touchesRegion = 'country' in payload || 'currency' in payload || 'timezone' in payload
  if (touchesRegion) {
    const { data: current, error: regionErr } = await admin
      .from('clients')
      .select('country, currency, timezone')
      .eq('id', clientId)
      .maybeSingle()
    if (regionErr || !current) {
      return NextResponse.json({ error: 'הגדרות האזור עדיין לא זמינות בשרת' }, { status: 409 })
    }
    const prev = normalizeTenantLocale(current as Record<string, string | null>)
    const switched = typeof payload.country === 'string' && payload.country !== prev.country
    const next = normalizeTenantLocale({
      ...(switched ? {} : prev),
      ...(payload as { country?: string; currency?: string; timezone?: string }),
    })
    if (typeof payload.timezone === 'string' && payload.timezone.trim() !== next.timezone) {
      return NextResponse.json({ error: 'אזור זמן לא תקין' }, { status: 400 })
    }
    Object.assign(payload, next)
  }

  const phoneKeys = ['manager_phone', 'default_worker_phone', 'whatsapp_business_phone'].filter(
    (k) => typeof payload[k] === 'string' && (payload[k] as string).trim()
  )
  const country =
    typeof payload.country === 'string'
      ? payload.country
      : phoneKeys.length || payload.sms_sender_name
        ? await tenantCountry(admin, clientId)
        : 'IL'
  if (country === 'US') {
    for (const k of phoneKeys) {
      const raw = payload[k] as string
      const digits = raw.replace(/\D/g, '')
      const normalized = digits ? residentPhoneForTenant(raw, digits, 'US') : null
      if (!normalized) {
        return NextResponse.json({ error: 'מספר טלפון לא תקין — השתמשו בפורמט (555) 123-4567 או +1 555 123 4567' }, { status: 400 })
      }
      payload[k] = `+${normalized}`
    }
  }

  // 019SMS rejects alphanumeric senders (status 515). Persist only normalized phones.
  if ('sms_sender_name' in payload) {
    const raw = payload.sms_sender_name
    if (raw == null || String(raw).trim() === '') {
      payload.sms_sender_name = null
    } else {
      if (country !== 'IL') return NextResponse.json({ error: SMS_REGION_UNAVAILABLE }, { status: 400 })
      const normalized = normalizePhone019(String(raw))
      if (!normalized) {
        return NextResponse.json(
          {
            error:
              'מספר שולח SMS חייב להיות טלפון ישראלי (05… / 9725…) — שמות כמו מוקד במקור נדחים ע״י 019SMS',
          },
          { status: 400 }
        )
      }
      payload.sms_sender_name = normalized
    }
  }

  const touchesGrow = 'grow_enabled' in payload || 'grow_user_id' in payload
  if (touchesGrow) {
    const { data: current, error: currentErr } = await admin
      .from('clients')
      .select('grow_enabled, grow_user_id')
      .eq('id', clientId)
      .maybeSingle()

    if (currentErr || !current) {
      return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
    }

    const nextUserId =
      payload.grow_user_id !== undefined
        ? (payload.grow_user_id as string | null)
        : current.grow_user_id
    const nextEnabled =
      payload.grow_enabled !== undefined
        ? Boolean(payload.grow_enabled)
        : current.grow_enabled === true

    const enableCheck = assertTenantCanEnableGrow({
      enabled: nextEnabled,
      userId: nextUserId,
    })
    if (!enableCheck.ok) {
      return NextResponse.json({ error: enableCheck.error }, { status: 400 })
    }

    if (nextUserId) {
      const conflict = await findOtherClientUsingGrowUserId(
        admin,
        nextUserId,
        clientId
      )
      if (conflict) {
        return NextResponse.json(
          {
            error:
              'מזהה Grow זה כבר משויך ללקוח או לבניין אחר. כל בניין צריך חשבון Grow נפרד.',
          },
          { status: 409 }
        )
      }
    }
  }

  const touchesIcount =
    'icount_enabled' in payload ||
    'icount_cid' in payload ||
    'icount_api_token' in payload ||
    'icount_paypage_id' in payload ||
    'collections_payment_provider' in payload
  if (touchesIcount) {
    const { data: currentIcount, error: icountErr } = await admin
      .from('clients')
      .select('icount_enabled, icount_cid, icount_api_token, icount_paypage_id')
      .eq('id', clientId)
      .maybeSingle()

    if (icountErr || !currentIcount) {
      return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
    }

    const nextCid =
      payload.icount_cid !== undefined
        ? (payload.icount_cid as string | null)
        : currentIcount.icount_cid
    const nextPaypage =
      payload.icount_paypage_id !== undefined
        ? (payload.icount_paypage_id as string | null)
        : currentIcount.icount_paypage_id
    const nextToken =
      payload.icount_api_token !== undefined
        ? (payload.icount_api_token as string | null)
        : currentIcount.icount_api_token
    const nextEnabled =
      payload.icount_enabled !== undefined
        ? Boolean(payload.icount_enabled)
        : currentIcount.icount_enabled === true

    const icountEnable = assertTenantCanEnableIcount({
      enabled: nextEnabled,
      cid: nextCid,
      hasToken: Boolean((nextToken || '').trim()),
      paypageId: nextPaypage,
    })
    if (!icountEnable.ok) {
      return NextResponse.json({ error: icountEnable.error }, { status: 400 })
    }

    if (
      payload.collections_payment_provider === 'icount' &&
      !assertTenantCanEnableIcount({
        enabled: true,
        cid: nextCid,
        hasToken: Boolean((nextToken || '').trim()),
        paypageId: nextPaypage,
      }).ok
    ) {
      return NextResponse.json(
        {
          error:
            'לא ניתן להעביר ספק גבייה ל־iCount לפני cid, טוקן API ו־paypage_id.',
        },
        { status: 400 }
      )
    }
  }

  const { error } = await admin.from('clients').update(payload).eq('id', clientId)

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        {
          error:
            'מזהה Grow זה כבר בשימוש אצל לקוח אחר. הזינו את ה-userId מחשבון Grow שלכם בלבד.',
        },
        { status: 409 }
      )
    }
    console.error('[settings/update] supabase error:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  clearTenantLocaleCache(clientId)

  await logAudit({
    clientId,
    userId,
    action: 'UPDATE_CLIENT_SETTINGS',
    entityType: 'client',
    entityId: clientId,
    newValues: { fields: Object.keys(payload) },
  })

  return NextResponse.json({ ok: true })
}
