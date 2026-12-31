import { tenantCountry } from '@/lib/i18n/recipient-locale'
import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getClientPlanRow, effectiveMaxWorkers } from '@/lib/plans/plan-limits'
import { getPlanPricingRow } from '@/lib/plans/plan-pricing'
import { sanitizeId, sanitizeString } from '@/lib/api-validation'
import { createWorkerBodySchema } from '@/lib/api-body-schemas'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { getLogger, getAuditLogger } from '@/lib/shared/logging'
import { requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { parseWorkerPhone, sanitizeExtraPhones } from '@/lib/worker/worker-phones'

export async function POST(req: Request) {
  const logger = getLogger()
  const audit = getAuditLogger()
  const requestId = `create-worker-${Date.now()}`
  try {
    const hasServiceRoleKey = !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()

    if (!hasServiceRoleKey) {
      return NextResponse.json(
        {
          error:
            'חסר SUPABASE_SERVICE_ROLE_KEY בשרת. מלאו אותו ב-`.env.local` והפעילו מחדש את השרת.',
          requestId,
        },
        { status: 500 }
      )
    }

    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response

    let supabase
    try {
      supabase = getSupabaseAdmin()
    } catch (e) {
      console.error('[create-worker]', e)
      throw e
    }
    const rl = await checkAuthenticatedPostRouteLimit(supabase, auth.ctx.userId, 'create-worker')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.', requestId }, { status: 429 })
    }
    const clientId = auth.ctx.clientId
    const country = await tenantCountry(supabase, clientId)

    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return NextResponse.json({ error: 'גוף JSON לא תקין', requestId }, { status: 400 })
    }

    const parsedWorker = createWorkerBodySchema.safeParse(rawBody)
    if (!parsedWorker.success) {
      return NextResponse.json({ error: parsedWorker.error.flatten() }, { status: 400 })
    }
    const body = parsedWorker.data

    const orgId = body.organization_id ? sanitizeId(body.organization_id) : null
    if (orgId) {
      const { data: orgCheck, error: orgVerErr } = await supabase
        .from('organizations')
        .select('client_id')
        .eq('id', orgId)
        .maybeSingle()
      if (orgVerErr || !orgCheck || (orgCheck as { client_id?: string }).client_id !== clientId) {
        return NextResponse.json({ error: 'ארגון לא תקף', requestId }, { status: 403 })
      }
    }

    const { data: client, error: cErr } = await getClientPlanRow(supabase, clientId)
    if (cErr || !client) {
      audit.logFailedOperation('READ', 'CLIENT', clientId, clientId, 'client_not_found')
      return NextResponse.json({ error: 'לקוח לא נמצא', requestId }, { status: 404 })
    }

    const catalog = await getPlanPricingRow(supabase, client.plan_tier ?? 'starter')
    const maxW = effectiveMaxWorkers(client, catalog)
    const { count, error: countErr } = await supabase
      .from('workers')
      .select('*', { count: 'exact', head: true })
      .eq('client_id', clientId)
      .eq('is_active', true)
      .is('deleted_at', null)

    if (countErr) {
      logger.error('WORKER_API', 'Count workers failed', new Error(countErr.message), { requestId, clientId })
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    const current = count ?? 0
    if (maxW !== null && current >= maxW) {
      return NextResponse.json(
        {
          error: `הגעת למגבלת העובדים בחבילה שלך (${maxW}). שדרג את החבילה.`,
          requestId,
        },
        { status: 403 }
      )
    }

    const fullName = sanitizeString(body.full_name)
    if (!fullName) {
      return NextResponse.json({ error: 'שם מלא נדרש', requestId }, { status: 400 })
    }

    const phoneParsed = parseWorkerPhone(body.phone, 'מספר טלפון ראשי', country)
    if (!phoneParsed.ok) {
      return NextResponse.json({ error: phoneParsed.error, requestId }, { status: 400 })
    }

    const payload: Record<string, unknown> = {
      client_id: clientId,
      full_name: fullName,
      phone: phoneParsed.normalized,
      email: body.email ? sanitizeString(String(body.email)) : null,
      role: body.role ? sanitizeString(String(body.role)) : null,
      is_active: body.is_active !== false,
    }
    if (orgId) {
      payload.organization_id = orgId
    }
    const emailStr = payload.email != null ? String(payload.email).trim() : ''
    if (emailStr && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) {
      return NextResponse.json({ error: 'אימייל לא תקין', requestId }, { status: 400 })
    }

    const extraRaw = body.extra_phones ?? []
    const extraSanitized = sanitizeExtraPhones(phoneParsed.normalized, extraRaw, country)
    if (!extraSanitized.ok) {
      return NextResponse.json({ error: extraSanitized.error, requestId }, { status: 400 })
    }

    const insertPayload = {
      ...payload,
      email: emailStr || null,
      extra_phones: extraSanitized.phones,
    }

    const { data: created, error: insErr } = await supabase
      .from('workers')
      .insert(insertPayload)
      .select()
      .single()

    if (insErr) {
      console.error('[create-worker]', insErr.message, { requestId })
      logger.error('WORKER_API', 'Create worker failed', new Error(insErr.message), { requestId, clientId })
      audit.logFailedOperation('CREATE', 'WORKER', 'unknown', clientId, insErr.message)
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    audit.logAction('CREATE', 'WORKER', (created as { id?: string } | null)?.id || 'unknown', clientId, 'dashboard')
    logger.info('WORKER_API', 'Worker created', { requestId, clientId })
    return NextResponse.json({ worker: created, requestId })
  } catch (e) {
    console.error('[create-worker]', e)
    logger.error('WORKER_API', 'Unhandled create-worker error', e instanceof Error ? e : new Error(String(e)), { requestId })
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
