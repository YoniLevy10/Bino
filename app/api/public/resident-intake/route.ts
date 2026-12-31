import { residentPhoneForTenant } from '@/lib/phone/normalize-phone'
import { tenantCountry } from '@/lib/i18n/recipient-locale'
import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkRateLimitIpEndpoint, sanitizeString } from '@/lib/api-validation'
import { publicResidentIntakeBodySchema } from '@/lib/api-body-schemas'
import { formatZodError } from '@/lib/errors/format-zod-error'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'
import { getLogger } from '@/lib/shared/logging'
import {
  decideResidentIntakeUpsert,
  intakeConflictMessage,
  intakePhoneLookupValues,
  isPostgresUniqueViolation,
  type IntakeResidentRow,
} from '@/lib/residents/resident-intake-upsert'
import type { SupabaseClient } from '@supabase/supabase-js'

const INTAKE_CANDIDATE_SELECT = 'id, project_id, deleted_at'

async function loadIntakeCandidates(
  admin: SupabaseClient,
  clientId: string,
  normalizedDigits: string
): Promise<{ error: { message: string } | null; rows: IntakeResidentRow[] }> {
  const phones = intakePhoneLookupValues(normalizedDigits)
  const [byNorm, byPhone] = await Promise.all([
    admin
      .from('residents')
      .select(INTAKE_CANDIDATE_SELECT)
      .eq('client_id', clientId)
      .eq('normalized_phone', normalizedDigits),
    admin.from('residents').select(INTAKE_CANDIDATE_SELECT).eq('client_id', clientId).in('phone', phones),
  ])
  if (byNorm.error) return { error: byNorm.error, rows: [] }
  if (byPhone.error) return { error: byPhone.error, rows: [] }
  const map = new Map<string, IntakeResidentRow>()
  for (const row of [...(byNorm.data || []), ...(byPhone.data || [])] as IntakeResidentRow[]) {
    map.set(row.id, row)
  }
  return { error: null, rows: [...map.values()] }
}

async function intakeConflictResponse(
  admin: SupabaseClient,
  otherProjectId: string,
  requestId: string
) {
  const { data } = await admin.from('projects').select('name').eq('id', otherProjectId).maybeSingle()
  const name = (data as { name?: string | null } | null)?.name
  return NextResponse.json({ error: intakeConflictMessage(name), requestId }, { status: 409 })
}

/**
 * Public resident intake — unauthenticated, scoped by client_id + project_code.
 * Upserts into `residents` by (client_id, normalized_phone), revives soft-deletes,
 * and recovers from unique-constraint races instead of opaque 500s.
 */
export async function POST(req: NextRequest) {
  const logger = getLogger()
  const requestId = `resident-intake-${Date.now()}`
  try {
    const admin = getSupabaseAdmin()
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimitIpEndpoint({
      supabaseAdmin: admin,
      ip,
      endpoint: 'POST /api/public/resident-intake',
      maxRequests: 12,
    })
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות, נסו שוב בעוד דקה', requestId }, { status: 429 })
    }

    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return NextResponse.json({ error: 'גוף JSON לא תקין', requestId }, { status: 400 })
    }

    const validated = publicResidentIntakeBodySchema.safeParse(rawBody)
    if (!validated.success) {
      return NextResponse.json({ error: formatZodError(validated.error), requestId }, { status: 400 })
    }

    const body = validated.data
    const clientId = body.client_id
    const projectCode = sanitizeString(body.project_code).toUpperCase()
    const fullName = sanitizeString(body.full_name)
    const apartmentNumber = sanitizeString(body.apartment_number)
    const email = sanitizeString(body.email || '') || null
    const isRenter = body.is_renter ?? false

    if (!fullName || !apartmentNumber) {
      return NextResponse.json({ error: 'שם ומספר דירה נדרשים', requestId }, { status: 400 })
    }

    const normalizedDigits = residentPhoneForTenant(body.phone, normalizePhone(body.phone), await tenantCountry(admin, clientId))
    if (!normalizedDigits || normalizedDigits.length < 10) {
      return NextResponse.json({ error: 'מספר טלפון לא תקין', requestId }, { status: 400 })
    }

    const { data: project, error: projErr } = await admin
      .from('projects')
      .select('id, name, client_id')
      .eq('client_id', clientId)
      .eq('project_code', projectCode)
      .eq('is_active', true)
      .maybeSingle()

    if (projErr) {
      logger.error('RESIDENT_INTAKE', 'Project lookup failed', new Error(projErr.message), {
        requestId,
        clientId,
      })
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }
    if (!project) {
      return NextResponse.json({ error: 'בניין לא נמצא או לא פעיל', requestId }, { status: 404 })
    }

    const phoneE164 = `+${normalizedDigits}`
    const nowIso = new Date().toISOString()
    const baseFields = {
      project_id: project.id,
      client_id: clientId,
      full_name: fullName,
      phone: phoneE164,
      normalized_phone: normalizedDigits,
      email,
      is_renter: isRenter,
      apartment_number: apartmentNumber,
      updated_at: nowIso,
      deleted_at: null as string | null,
    }

    const applyUpdate = async (residentId: string) => {
      const { error: updErr } = await admin
        .from('residents')
        .update(baseFields)
        .eq('id', residentId)
        .eq('client_id', clientId)
      return updErr
    }

    const { rows: candidates, error: existingErr } = await loadIntakeCandidates(
      admin,
      clientId,
      normalizedDigits
    )

    if (existingErr) {
      logger.error('RESIDENT_INTAKE', 'Duplicate lookup failed', new Error(existingErr.message), {
        requestId,
        clientId,
      })
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    const decision = decideResidentIntakeUpsert({
      targetProjectId: project.id,
      candidates,
    })

    if (decision.action === 'conflict_other_project') {
      return intakeConflictResponse(admin, decision.otherProjectId, requestId)
    }

    if (decision.action === 'update') {
      const updErr = await applyUpdate(decision.residentId)
      if (updErr) {
        logger.error('RESIDENT_INTAKE', 'Update resident failed', new Error(updErr.message), {
          requestId,
          clientId,
        })
        return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
      }
      return NextResponse.json({
        ok: true,
        updated: true,
        revived: decision.revive,
        resident_id: decision.residentId,
        requestId,
      })
    }

    const { data: created, error: insErr } = await admin
      .from('residents')
      .insert({
        project_id: baseFields.project_id,
        client_id: baseFields.client_id,
        full_name: baseFields.full_name,
        phone: baseFields.phone,
        normalized_phone: baseFields.normalized_phone,
        email: baseFields.email,
        is_renter: baseFields.is_renter,
        apartment_number: baseFields.apartment_number,
      })
      .select('id')
      .single()

    if (insErr) {
      if (isPostgresUniqueViolation(insErr)) {
        const { rows: raced, error: racedErr } = await loadIntakeCandidates(
          admin,
          clientId,
          normalizedDigits
        )

        if (racedErr) {
          logger.error('RESIDENT_INTAKE', 'Race re-lookup failed', new Error(racedErr.message), {
            requestId,
            clientId,
          })
          return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
        }

        const racedDecision = decideResidentIntakeUpsert({
          targetProjectId: project.id,
          candidates: raced,
        })

        if (racedDecision.action === 'conflict_other_project') {
          return intakeConflictResponse(admin, racedDecision.otherProjectId, requestId)
        }

        if (racedDecision.action === 'update') {
          const raceUpdErr = await applyUpdate(racedDecision.residentId)
          if (raceUpdErr) {
            logger.error('RESIDENT_INTAKE', 'Race update failed', new Error(raceUpdErr.message), {
              requestId,
              clientId,
            })
            return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
          }
          return NextResponse.json({
            ok: true,
            updated: true,
            revived: racedDecision.revive,
            resident_id: racedDecision.residentId,
            requestId,
          })
        }
      }

      logger.error('RESIDENT_INTAKE', 'Insert resident failed', new Error(insErr.message), {
        requestId,
        clientId,
      })
      return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      updated: false,
      resident_id: (created as { id: string }).id,
      requestId,
    })
  } catch (e) {
    console.error('[resident-intake]', e)
    return NextResponse.json({ error: 'Server error', requestId }, { status: 500 })
  }
}
