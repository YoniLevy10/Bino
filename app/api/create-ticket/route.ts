import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getLogger, getAuditLogger } from '@/lib/shared/logging'
import { requireSessionClientId } from '@/lib/auth-api/api-auth'
import { canOrgRoleWrite } from '@/lib/auth-api/org-role'
import { sanitizeId } from '@/lib/api-validation'
import { createTicketJsonBodySchema } from '@/lib/api-body-schemas'
import {
  checkAuthenticatedPostRouteLimit,
  checkIpPostRouteLimit,
  checkPublicReportClientHourlyCeiling,
  checkPublicReportSourceBurstLimit,
  checkPublicReportSourceHourlyLimit,
} from '@/lib/shared/rate-limit'
import { notifyNewTicketPush } from '@/lib/push/push-notifications'
import { whatsappDbPhoneKey } from '@/lib/whatsapp/whatsapp-test-phone'
import { queuePendingResidentApproval } from '@/lib/residents/pending-resident-from-ticket'
import { autoAssignTicketFromProject } from '@/lib/assign-ticket-worker'
import { runAfterResponse } from '@/lib/run-after-response'
import { checkTicketsMonthlyQuota } from '@/lib/plans/plan-quota-check'
import { createTicketShared } from '@/lib/tickets/create-ticket-service'
import {
  cleanReporterName,
  normalizeReporterPhone,
  REPORTER_NAME_ERROR,
  REPORTER_PHONE_ERROR,
} from '@/lib/residents/report-reporter-contact'

/** Allow SMS/WhatsApp side-effects without Vercel hard-kill. */
export const maxDuration = 60

function parseStartCode(message: string) {
  const match = message.trim().toUpperCase().match(/^START_(BMK\d+)(?:_(.+))?$/i)

  if (!match) return null

  return {
    projectCode: match[1],
    buildingNumber: match[2] ? match[2].trim() : null,
  }
}

type TicketRequestBody = {
  message?: unknown
  phone?: unknown
  description?: unknown
  reporter_name?: unknown
  reporter_phone?: unknown
  source?: unknown
  project_code?: unknown
  building_number?: unknown
  /** דיווח ציבורי: מזהה לקוח מהקישור (?client=) */
  client_id?: unknown
  /** ציוד ממדבקת QR */
  asset_id?: unknown
}

export async function POST(req: Request) {
  const logger = getLogger()
  const audit = getAuditLogger()
  const requestId = `ticket-${Date.now()}`
  
  try {
    logger.debug('TICKET_API', 'Incoming request', { requestId })
    
    let supabaseAdmin
    try {
      supabaseAdmin = getSupabaseAdmin()
    } catch (envError) {
      console.error('❌ Environment configuration error:', envError)
      logger.error('TICKET_API', 'Environment config error', envError as Error, { requestId })
      return NextResponse.json(
        {
          error: 'Server configuration error. Required environment variables are not set.',
          details: process.env.NODE_ENV === 'development' ? String(envError) : undefined,
        },
        { status: 500 }
      )
    }

    // Check if request has FormData (multipart) or JSON
    const contentType = req.headers.get('content-type') || ''
    let body: TicketRequestBody
    let files: File[] = []

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData()

      // Extract text fields
      body = {
        message: formData.get('message') || '',
        phone: formData.get('phone') || '',
        description: formData.get('description') || '',
        reporter_name: formData.get('reporter_name') || '',
        reporter_phone: formData.get('reporter_phone') || '',
        source: formData.get('source') || '',
        project_code: formData.get('project_code') || '',
        building_number: formData.get('building_number') || '',
        client_id: formData.get('client_id') || '',
        asset_id: formData.get('asset_id') || '',
      }

      // Extract file attachments
      const attachmentFiles = formData.getAll('attachments')
      files = attachmentFiles.filter((f) => f instanceof File) as File[]
    } else {
      const rawJson = await req.json()
      const jp = createTicketJsonBodySchema.safeParse(rawJson)
      if (!jp.success) {
        return NextResponse.json({ error: jp.error.flatten() }, { status: 400 })
      }
      body = jp.data as unknown as TicketRequestBody
    }

    const message = body?.message ? String(body.message).trim() : ''
    const phone = body?.phone ? String(body.phone).trim() : ''
    const description = body?.description ? String(body.description).trim() : ''
    const reporterName = body?.reporter_name ? String(body.reporter_name).trim() : null
    const reporterPhone = body?.reporter_phone ? String(body.reporter_phone).trim() : null
    const source = body?.source ? String(body.source).trim() : 'web_form'
    const projectCodeFromBody = body?.project_code
      ? String(body.project_code).trim().toUpperCase()
      : ''
    const buildingNumberFromBody = body?.building_number
      ? String(body.building_number).trim()
      : null
    const assetIdFromBody = sanitizeId(body?.asset_id)

    const auth = await requireSessionClientId()
    let bamakorClientId: string | null = null
    if (auth.ok) {
      // Session path: viewers must not create tickets via the dashboard session.
      // Public report links (client_id in body, no session) stay open below.
      if (!canOrgRoleWrite(auth.ctx.role)) {
        return NextResponse.json(
          { error: 'אין הרשאת כתיבה לתפקיד צופה', code: 'VIEWER_READ_ONLY' },
          { status: 403 }
        )
      }
      bamakorClientId = auth.ctx.clientId
    } else {
      const fromBody = sanitizeId(body?.client_id)
      if (fromBody) bamakorClientId = fromBody
      else if (process.env.NODE_ENV === 'development') {
        const env = (process.env.BAMAKOR_CLIENT_ID || '').trim()
        if (env) bamakorClientId = env
      }
    }
    if (!bamakorClientId) {
      return NextResponse.json(
        { error: 'נדרשת התחברות או קישור דיווח תקין (מזהה לקוח חסר)' },
        { status: 401 }
      )
    }

    const quota = await checkTicketsMonthlyQuota(supabaseAdmin, bamakorClientId)
    if (!quota.ok) {
      return NextResponse.json(
        { error: quota.error, code: 'PLAN_LIMIT', current: quota.current, max: quota.max },
        { status: 403 }
      )
    }

    const ipFwd =
      (req.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() ||
      (req as Request & { ip?: string }).ip ||
      'unknown'

    if (auth.ok) {
      const ux = await checkAuthenticatedPostRouteLimit(supabaseAdmin, auth.ctx.userId, 'create-ticket')
      if (ux.isLimited) {
        return NextResponse.json({ error: 'יותר מדי בקשות, נסה שוב בעוד דקה' }, { status: 429 })
      }
    } else {
      // Public /report: IP route + per-(client, source IP) burst/hourly via DB RPC
      // (one source cannot exhaust a tenant-wide quota). High client ceiling is secondary.
      const ax = await checkIpPostRouteLimit(supabaseAdmin, ipFwd, 'create-ticket')
      if (ax.isLimited) {
        return NextResponse.json({ error: 'יותר מדי בקשות, נסה שוב בעוד דקה' }, { status: 429 })
      }
      const sourceBurst = await checkPublicReportSourceBurstLimit(
        supabaseAdmin,
        bamakorClientId,
        ipFwd
      )
      if (sourceBurst.isLimited) {
        return NextResponse.json(
          { error: 'יותר מדי דיווחים ממקור זה כרגע. נסו שוב בעוד דקה.', code: 'PUBLIC_REPORT_BURST' },
          { status: 429 }
        )
      }
      const sourceHour = await checkPublicReportSourceHourlyLimit(
        supabaseAdmin,
        bamakorClientId,
        ipFwd
      )
      if (sourceHour.isLimited) {
        return NextResponse.json(
          {
            error: 'הגעתם למכסת דיווחים ציבוריים לשעה ממקור זה. נסו שוב מאוחר יותר.',
            code: 'PUBLIC_REPORT_HOURLY',
          },
          { status: 429 }
        )
      }
      const clientCeiling = await checkPublicReportClientHourlyCeiling(
        supabaseAdmin,
        bamakorClientId
      )
      if (clientCeiling.isLimited) {
        return NextResponse.json(
          {
            error: 'הגעתם למכסת דיווחים ציבוריים לשעה ללקוח זה. נסו שוב מאוחר יותר.',
            code: 'PUBLIC_REPORT_CLIENT_CEILING',
          },
          { status: 429 }
        )
      }
    }

    // MODE 1: WEB FORM — shared create service (also used by resident portal)
    if (projectCodeFromBody) {
      if (description.length < 3) {
        return NextResponse.json(
          { error: 'description must be at least 3 characters' },
          { status: 400 }
        )
      }

      const { data: project, error: projectError } = await supabaseAdmin
        .from('projects')
        .select('id, name, project_code, client_id')
        .eq('project_code', projectCodeFromBody)
        .eq('client_id', bamakorClientId)
        .maybeSingle()

      if (projectError) {
        console.error('❌ Failed to fetch project:', projectError)
        return NextResponse.json(
          { error: 'Failed to fetch project' },
          { status: 500 }
        )
      }

      if (!project) {
        return NextResponse.json({ error: 'לא נמצא פרויקט' }, { status: 404 })
      }

      let resolvedAssetId: string | null = null
      if (assetIdFromBody) {
        const { data: assetRow } = await supabaseAdmin
          .from('building_assets')
          .select('id')
          .eq('id', assetIdFromBody)
          .eq('client_id', bamakorClientId)
          .eq('project_id', project.id)
          .is('deleted_at', null)
          .maybeSingle()
        if (!assetRow) {
          return NextResponse.json({ error: 'ציוד לא נמצא בבניין' }, { status: 400 })
        }
        resolvedAssetId = assetRow.id as string
      }

      // /report sends name + phone so the reporter joins the residents list.
      // Dashboard ('manual') and asset QR tickets keep their existing behavior.
      const registerReporter = source === 'web_form' && Boolean(reporterPhone)
      const contactName = registerReporter ? cleanReporterName(reporterName) : reporterName
      const contactPhone = registerReporter ? normalizeReporterPhone(reporterPhone) : reporterPhone
      if (registerReporter && (!contactName || !contactPhone)) {
        return NextResponse.json(
          { error: contactName ? REPORTER_PHONE_ERROR : REPORTER_NAME_ERROR, code: 'INVALID_REPORTER' },
          { status: 400 }
        )
      }

      try {
        const created = await createTicketShared(supabaseAdmin, {
          clientId: project.client_id as string,
          projectId: project.id as string,
          description,
          source: source || 'web_form',
          reporterName: contactName,
          reporterPhone: contactPhone,
          registerReporterAsResident: registerReporter,
          buildingNumber: buildingNumberFromBody,
          files,
          assetId: resolvedAssetId,
        })
        audit.logTicketCreated(project.client_id, created.ticketId, 'web_form')
        logger.info('TICKET_API', 'Ticket created from web form', {
          requestId,
          ticketId: created.ticketId,
          ticketNumber: created.ticketNumber,
          clientId: project.client_id,
        })
        return NextResponse.json({
          success: true,
          mode: 'created_from_web_form',
          ticketId: created.ticketId,
          ticketNumber: created.ticketNumber,
          projectCode: project.project_code,
          buildingNumber: buildingNumberFromBody,
          imageUploadWarning: created.imageUploadWarning,
        })
      } catch (ticketError) {
        const msg = ticketError instanceof Error ? ticketError.message : 'Failed to create ticket'
        console.error('❌ Failed to create ticket from web form:', ticketError)
        logger.error('TICKET_API', 'Failed to create ticket from web form', ticketError as Error, {
          requestId,
          projectCode: projectCodeFromBody,
          clientId: project.client_id,
        })
        audit.logFailedOperation('CREATE', 'TICKET', 'unknown', project.client_id, msg)
        return NextResponse.json({ error: msg }, { status: 500 })
      }
    }

    // MODE 2: WHATSAPP / LEGACY FLOW
    if (!phone) {
      return NextResponse.json(
        { error: 'phone is required' },
        { status: 400 }
      )
    }

    const phoneDbKey = whatsappDbPhoneKey(phone)

    const { data: existingSession, error: sessionLookupError } = await supabaseAdmin
      .from('sessions')
      .select('id, phone_number, project_id, active_ticket_id, is_active')
      .eq('phone_number', phoneDbKey)
      .eq('client_id', bamakorClientId)
      .eq('is_active', true)
      .maybeSingle()

    if (sessionLookupError) {
      return NextResponse.json(
        { error: `Session lookup error: ${sessionLookupError.message}` },
        { status: 500 }
      )
    }

    if (existingSession?.active_ticket_id) {
      const followUpText = description || message || 'ללא תוכן'

      const { data: updatedTicket, error: updateError } = await supabaseAdmin
        .from('tickets')
        .update({
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingSession.active_ticket_id)
        .is('deleted_at', null)
        .select('id, ticket_number, updated_at, status')
        .single()

      if (updateError) {
        return NextResponse.json(
          { error: `Ticket update error: ${updateError.message}` },
          { status: 500 }
        )
      }

      const { error: logError } = await supabaseAdmin
        .from('ticket_logs')
        .insert({
          ticket_id: existingSession.active_ticket_id,
          action_type: 'USER_MESSAGE',
          new_value: followUpText,
          performed_by: phoneDbKey,
          notes: 'Incoming follow-up message from user',
          created_by: 'system',
          meta: {
            source: 'whatsapp_followup',
            phone: phoneDbKey,
          },
        })

      if (logError) {
        return NextResponse.json(
          { error: `Ticket log error: ${logError.message}` },
          { status: 500 }
        )
      }

      const { error: sessionUpdateError } = await supabaseAdmin
        .from('sessions')
        .update({
          last_activity_at: new Date().toISOString(),
        })
        .eq('id', existingSession.id)

      if (sessionUpdateError) {
        return NextResponse.json(
          { error: `Session update error: ${sessionUpdateError.message}` },
          { status: 500 }
        )
      }

      return NextResponse.json({
        success: true,
        mode: 'updated_existing_ticket',
        ticket: updatedTicket,
        session: existingSession,
      })
    }

    if (!message) {
      return NextResponse.json(
        { error: 'message is required when no active session exists' },
        { status: 400 }
      )
    }

    const parsedStart = parseStartCode(message)

    if (!parsedStart) {
      return NextResponse.json(
        { error: 'Invalid project code and no active session found' },
        { status: 400 }
      )
    }

    const { projectCode, buildingNumber } = parsedStart

    const { data: project, error: projectError } = await supabaseAdmin
      .from('projects')
      .select('id, name, project_code, client_id')
      .eq('project_code', projectCode)
      .eq('client_id', bamakorClientId)
      .maybeSingle()

    if (projectError || !project) {
      return NextResponse.json({ error: 'לא נמצא פרויקט' }, { status: 404 })
    }

    const initialDescription = description || 'ללא תיאור'

    const { data: createdTicket, error: ticketError } = await supabaseAdmin
      .from('tickets')
      .insert({
        project_id: project.id,
        client_id: project.client_id,
        reporter_phone: phoneDbKey,
        reporter_name: reporterName,
        description: initialDescription,
        status: 'NEW',
        priority: 'MEDIUM',
        source: 'whatsapp',
        language: 'he',
        building_number: buildingNumber,
      })
      .select('id, ticket_number, project_id, status, building_number')
      .single()

    if (ticketError) {
      logger.error('TICKET_API', 'Failed to create WhatsApp ticket', ticketError as Error, { 
        requestId, 
        phone, 
        projectCode,
        clientId: project.client_id 
      })
      audit.logFailedOperation('CREATE', 'TICKET', 'unknown', project.client_id, ticketError.message)
      return NextResponse.json(
        { error: ticketError.message || 'Failed to create ticket' },
        { status: 500 }
      )
    }

    // Log audit trail
    audit.logTicketCreated(project.client_id, createdTicket.id, 'whatsapp')
    logger.info('TICKET_API', 'Ticket created from WhatsApp', {
      requestId,
      ticketId: createdTicket.id,
      ticketNumber: createdTicket.ticket_number,
      phone: phoneDbKey,
      clientId: project.client_id,
    })

    await queuePendingResidentApproval({
      supabase: supabaseAdmin,
      clientId: project.client_id as string,
      projectId: project.id as string,
      ticketId: createdTicket.id,
      waFrom: phone,
    })

    const { data: createdSession, error: createSessionError } = await supabaseAdmin
      .from('sessions')
      .insert({
        phone_number: phoneDbKey,
        project_id: project.id,
        client_id: project.client_id as string,
        active_ticket_id: createdTicket.id,
        is_active: true,
        last_activity_at: new Date().toISOString(),
      })
      .select('id, phone_number, project_id, active_ticket_id, is_active')
      .single()

    if (createSessionError) {
      return NextResponse.json(
        {
          error: `Session creation error: ${createSessionError.message}`,
          ticket: createdTicket,
        },
        { status: 500 }
      )
    }

    const { error: firstLogError } = await supabaseAdmin
      .from('ticket_logs')
      .insert({
        ticket_id: createdTicket.id,
        action_type: 'TICKET_CREATED',
        new_value: initialDescription,
        performed_by: phoneDbKey,
        notes: 'Initial ticket creation from user',
        created_by: 'system',
        meta: {
          source: 'whatsapp',
          phone: phoneDbKey,
          project_code: project.project_code,
          building_number: buildingNumber,
        },
      })

    if (firstLogError) {
      return NextResponse.json(
        {
          error: `Initial log error: ${firstLogError.message}`,
          ticket: createdTicket,
          session: createdSession,
        },
        { status: 500 }
      )
    }

    const { data: clientRowWa } = await supabaseAdmin
      .from('clients')
      .select('sms_sender_name')
      .eq('id', project.client_id)
      .maybeSingle()
    const smsSenderWa =
      (clientRowWa as { sms_sender_name?: string | null } | null)?.sms_sender_name?.trim() || null

    runAfterResponse('create-ticket-wa-auto-assign', async () => {
      await autoAssignTicketFromProject(supabaseAdmin, {
        ticketId: createdTicket.id,
        clientId: project.client_id as string,
        projectId: project.id as string,
        ticketNumber: createdTicket.ticket_number as number,
        description: initialDescription,
        smsSenderName: smsSenderWa,
        projectName: (project as { name?: string }).name ?? null,
      })
    })

    void notifyNewTicketPush(supabaseAdmin, project.client_id as string, initialDescription, {
      ticketNumber: createdTicket.ticket_number as number,
      ticketId: createdTicket.id as string,
    }).catch(() => {})

    return NextResponse.json({
      success: true,
      mode: 'created_new_ticket_and_session',
      ticket: createdTicket,
      session: createdSession,
      buildingNumber,
    })
  } catch (err) {
    console.error('❌ create-ticket route error:', err)
    const error = err instanceof Error ? err : new Error(String(err))
    logger.error('TICKET_API', 'Unhandled error in create-ticket', error, { requestId })
    return NextResponse.json(
      {
        error: 'Server error',
        details: process.env.NODE_ENV === 'development' ? String(err) : undefined,
      },
      { status: 500 }
    )
  }
}

