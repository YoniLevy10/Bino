import type { SupabaseClient } from '@supabase/supabase-js'
import type { SignupDocType } from '@/lib/signup/signup-schemas'

export const SIGNUP_DOCUMENTS_BUCKET = 'signup-documents'
export const SIGNUP_DOC_MAX_BYTES = 10 * 1024 * 1024
export const SIGNUP_DOC_ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

export async function ensureSignupDocumentsBucket(admin: SupabaseClient): Promise<void> {
  const { data: buckets, error: listErr } = await admin.storage.listBuckets()
  if (listErr) return
  const exists = (buckets || []).some(
    (b) => b.id === SIGNUP_DOCUMENTS_BUCKET || b.name === SIGNUP_DOCUMENTS_BUCKET
  )
  if (exists) return
  await admin.storage.createBucket(SIGNUP_DOCUMENTS_BUCKET, {
    public: false,
    fileSizeLimit: SIGNUP_DOC_MAX_BYTES,
    allowedMimeTypes: [...SIGNUP_DOC_ALLOWED_MIMES],
  })
}

export function signupDocStoragePath(clientId: string, docType: SignupDocType, ext: string): string {
  const safeType = docType.replace(/[^a-z_]/g, '')
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'
  return `${clientId}/${safeType}-${Date.now()}.${safeExt}`
}

export function extensionForSignupMime(mime: string): string {
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return 'jpg'
}

export function validateSignupUploadFile(size: number, mime: string | null): string | null {
  if (size <= 0) return 'חסר קובץ'
  if (size > SIGNUP_DOC_MAX_BYTES) return 'הקובץ גדול מדי (מקסימום 10MB)'
  if (!mime || !SIGNUP_DOC_ALLOWED_MIMES.has(mime)) {
    return 'סוג קובץ לא נתמך (PDF או תמונה)'
  }
  return null
}