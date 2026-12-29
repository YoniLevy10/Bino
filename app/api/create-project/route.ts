import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getClientPlanRow, effectiveMaxBuildings } from '@/lib/plans/plan-limits'
import { getPlanPricingRow } from '@/lib/plans/plan-pricing'
import { sanitizeId, sanitizeString } from '@/lib/api-validation'
import { createProjectBodySchema } from '@/lib/api-body-schemas'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { getLogger, getAuditLogger } from '@/lib/shared/logging'
import { requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { nextBmkProjectCode } from '@/lib/projects/project-code'

export async function POST(req: Request) {
  const logger = getLogger()
  const audit = getAuditLogger()
  const requestId = `create-project-${Date.now()}`
  try {
    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response

    const supabase = getSupabaseAdmin()
    const rl = await checkAuthenticatedPostRouteLimit(supabase, auth.ctx.userId, 'create-project')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.', requestId }, { status: 429 })
    }

    const rawBody = await req.json()
    const validatedProject = createProjectBodySchema.safeParse(rawBody)
    if (!validatedProject.success) {
      return NextResponse.json({ error: validatedProject.error.flatten() }, { status: 400 })
    }
    const d = validatedProject.data
    const clientId = auth.ctx.clientId

    let organizationId = sanitizeId(d.organization_id ?? null)
    if (!organizationId) {
      const { data: mem, error: memErr } = await supabase
        .from('organization_users')
        .select('organization_id')
        .eq('user_id', auth.ctx.userId)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
      if (!memErr && mem?.organization_id) {
        organizationId = sanitizeId(mem.organization_id)
      }
    }
    if (!organizationId) {
      return NextResponse.json({ error: 'חסר organization_id', requestId }, { status: 400 })
    }
    const { data: orgCheck, error: orgVerErr } = await supabase
      .from('organizations')
      .select('client_id')
      .eq('id', organizationId)
      .maybeSingle()
    if (orgVerErr || !orgCheck || (orgCheck as { client_id?: string }).client_id !== clientId) {
      return NextResponse.json({ error: 'ארגון לא תקף', requestId }, { status: 403 })
    }

    const { data: client, error: cErr } = await getClientPlanRow(supabase, clientId)
    if (cErr || !client) {
      audit.logFailedOperation('READ', 'CLIENT', clientId, clientId, 'client_not_found')
      return NextResponse.json({ error: 'לקוח לא נמצא', requestId }, { status: 404 })
    }

    const maxB = effectiveMaxBuildings(client, await getPlanPricingRow(supabase, client.plan_tier ?? 'starter'))
    const { count, error: countErr } = await supabase
      .from('projects')
      .select('*', { count: 'exact', head: true })
      .eq('client_id', clientId)
      .eq('is_active', true)

    if (countErr) {
      logger.error('PROJECT_API', 'Count projects failed', new Error(countErr.message), { requestId, clientId })
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    const current = count ?? 0
    if (maxB !== null && current >= maxB) {
      return NextResponse.json(
        {
          error: `הגעת למגבלת הבניינים בחבילה שלך (${maxB}). שדרג את החבילה להוסיף עוד.`,
          requestId,
        },
        { status: 403 }
      )
    }

    const requestedCode = sanitizeString(d.project_code || '').toUpperCase()
    const address = d.address ? sanitizeString(d.address) || null : null
    const payload: Record<string, unknown> = {
      name: sanitizeString(d.name || '') || address || '',
      address,
      address_en: d.address_en ? sanitizeString(d.address_en) || null : null,
      qr_identifier: d.qr_identifier ? sanitizeString(d.qr_identifier) || null : null,
      is_active: d.is_active !== false,
      client_id: clientId,
      assigned_worker_id: d.assigned_worker_id && String(d.assigned_worker_id).trim() !== '' ? String(d.assigned_worker_id) : null,
    }
    if (organizationId) {
      payload.organization_id = organizationId
    }

    const projectName = String(payload.name || '')
    if (!projectName) {
      return NextResponse.json({ error: 'נדרשת כתובת הבניין', requestId }, { status: 400 })
    }
    if (requestedCode && !/^[A-Z0-9_]{2,20}$/.test(requestedCode)) {
      return NextResponse.json({ error: 'קוד פרויקט לא תקין', requestId }, { status: 400 })
    }

    const loadNextCode = async () => {
      const { data: codeRows, error: codeErr } = await supabase
        .from('projects')
        .select('project_code')
        .eq('client_id', clientId)
      if (codeErr) throw new Error(codeErr.message)
      return nextBmkProjectCode((codeRows || []).map((row) => String(row.project_code || '')))
    }

    let created: { id?: string } | null = null
    let insErr: { code?: string; message?: string } | null = null
    let lastAttempt = 0
    for (let attempt = 0; attempt < 4; attempt += 1) {
      lastAttempt = attempt
      const projectCode = requestedCode || (await loadNextCode())
      const insertPayload = { ...payload, name: projectName, project_code: projectCode }
      const inserted = await supabase.from('projects').insert(insertPayload).select().single()
      created = inserted.data as { id?: string } | null
      insErr = inserted.error
      if (!insErr) break
      const unique =
        insErr.code === '23505' || (insErr.message || '').toLowerCase().includes('duplicate key')
      if (!unique || requestedCode) break
    }

    if (insErr) {
      logger.error('PROJECT_API', 'Create project failed', new Error(insErr.message), {
        requestId,
        clientId,
        attempt: lastAttempt,
      })
      audit.logFailedOperation('CREATE', 'PROJECT', 'unknown', clientId, insErr.message || 'insert failed')
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    audit.logAction('CREATE', 'PROJECT', (created as { id?: string } | null)?.id || 'unknown', clientId, 'dashboard')
    logger.info('PROJECT_API', 'Project created', { requestId, clientId })
    return NextResponse.json({ project: created, requestId })
  } catch (e) {
    console.error('[create-project]', e)
    logger.error('PROJECT_API', 'Unhandled create-project error', e instanceof Error ? e : new Error(String(e)), { requestId })
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
