import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSessionClientId } from '@/lib/auth-api/api-auth'
import { checkAuthenticatedPostRouteLimit, checkAuthenticatedReadRouteLimit } from '@/lib/shared/rate-limit'
import {
  SIGNUP_DOC_TYPES,
  type SignupDocType,
} from '@/lib/signup/signup-schemas'
import {
  ensureSignupDocumentsBucket,
  extensionForSignupMime,
  SIGNUP_DOCUMENTS_BUCKET,
  signupDocStoragePath,
  validateSignupUploadFile,
} from '@/lib/signup/signup-documents-storage'
import { normalizeClientActivationStatus } from '@/lib/signup/activation-gate'

const docTypeSchema = z.enum(SIGNUP_DOC_TYPES)

export async function GET() {
  const auth = await requireSessionClientId()
  if (!auth.ok) return auth.response
  const { clientId, userId, admin } = auth.ctx

  const rl = await checkAuthenticatedReadRouteLimit(admin, userId, 'onboarding-documents-get')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות' }, { status: 429 })
  }

  const [clientRes, docsRes] = await Promise.all([
    admin
      .from('clients')
      .select('activation_status, activation_notes, signup_intent, activated_at')
      .eq('id', clientId)
      .maybeSingle(),
    admin
      .from('client_signup_documents')
      .select('id, doc_type, storage_path, created_at')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
      .limit(50),
  ])

  if (clientRes.error) {
    return NextResponse.json({ error: clientRes.error.message }, { status: 500 })
  }
  if (docsRes.error) {
    return NextResponse.json({ error: docsRes.error.message }, { status: 500 })
  }

  const row = clientRes.data as {
    activation_status?: string | null
    activation_notes?: string | null
    signup_intent?: string | null
    activated_at?: string | null
  } | null

  return NextResponse.json({
    activationStatus: normalizeClientActivationStatus(row?.activation_status),
    activationNotes: row?.activation_notes ?? null,
    signupIntent: row?.signup_intent ?? null,
    activatedAt: row?.activated_at ?? null,
    documents: docsRes.data ?? [],
  })
}

export async function POST(req: Request) {
  const auth = await requireSessionClientId()
  if (!auth.ok) return auth.response
  const { clientId, userId, admin } = auth.ctx

  const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'onboarding-documents-upload')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
  }

  const formData = await req.formData()
  const file = formData.get('file')
  const docTypeRaw = formData.get('doc_type')

  const docParsed = docTypeSchema.safeParse(typeof docTypeRaw === 'string' ? docTypeRaw : '')
  if (!docParsed.success) {
    return NextResponse.json({ error: 'סוג מסמך לא תקין' }, { status: 400 })
  }
  const docType: SignupDocType = docParsed.data

  if (!file || !(file instanceof Blob)) {
    return NextResponse.json({ error: 'חסר קובץ' }, { status: 400 })
  }

  const buf = Buffer.from(await file.arrayBuffer())
  const mime =
    (file instanceof File && file.type) ||
    (docType === 'company_registration' ? 'application/pdf' : 'image/jpeg')
  const validationError = validateSignupUploadFile(buf.length, mime)
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 })
  }

  const { count: priorDocCount } = await admin
    .from('client_signup_documents')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)

  await ensureSignupDocumentsBucket(admin)
  const path = signupDocStoragePath(clientId, docType, extensionForSignupMime(mime))
  const { error: upErr } = await admin.storage.from(SIGNUP_DOCUMENTS_BUCKET).upload(path, buf, {
    contentType: mime,
    upsert: false,
  })
  if (upErr) {
    return NextResponse.json({ error: `העלאה נכשלה: ${upErr.message}` }, { status: 500 })
  }

  const { data: row, error: insErr } = await admin
    .from('client_signup_documents')
    .insert({
      client_id: clientId,
      storage_path: path,
      doc_type: docType,
    })
    .select('id, doc_type, storage_path, created_at')
    .single()

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 500 })
  }

  if ((priorDocCount ?? 0) === 0) {
    void import('@/lib/ops/platform-ops-alert')
      .then(async ({ notifyPlatformOps }) => {
        const { data: clientRow } = await admin
          .from('clients')
          .select('name')
          .eq('id', clientId)
          .maybeSingle()
        const clientName = (clientRow as { name?: string | null } | null)?.name ?? null
        await notifyPlatformOps({
          kind: 'operational_error',
          title: 'First signup document uploaded',
          message: `${clientName ?? clientId} — ${docType}`,
          clientId,
          clientName,
          details: { reason: 'first_signup_document', docType },
        })
      })
      .catch(() => {})
  }

  return NextResponse.json({ document: row })
}