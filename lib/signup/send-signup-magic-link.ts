import type { SupabaseClient } from '@supabase/supabase-js'
import { sendResendEmail } from '@/lib/email-resend'
import { buildClientResendFrom } from '@/lib/client/client-email-from'
import { getPublicAppUrl } from '@/lib/shared/public-app-url'
import { BINO_PUBLIC_ORIGIN } from '@/lib/shared/public-origin'

export function signupAuthRedirectTo(): string {
  const appUrl = getPublicAppUrl() || BINO_PUBLIC_ORIGIN
  // Admin magic links return tokens in the URL hash. /auth/callback expects a PKCE
  // ?code= and would bounce to /login?error=auth. /auth/magic persists the session.
  return `${appUrl.replace(/\/$/, '')}/auth/magic?next=/setup`
}

/**
 * Generate a Supabase magic link and deliver it via Resend (not Auth's built-in mailer).
 * Used for self-serve signup so existing + new users always get a real email.
 */
export async function sendSignupMagicLink(
  admin: SupabaseClient,
  email: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const normalized = email.trim().toLowerCase()
  const redirectTo = signupAuthRedirectTo()

  const { data, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: normalized,
    options: { redirectTo },
  })

  if (error) {
    return { ok: false, error: error.message || 'יצירת קישור התחברות נכשלה' }
  }

  const link =
    (data as { properties?: { action_link?: string } } | null)?.properties?.action_link?.trim() ||
    ''
  if (!link) {
    return { ok: false, error: 'לא נוצר קישור התחברות' }
  }

  const mail = await sendResendEmail({
    to: normalized,
    from: buildClientResendFrom(),
    subject: 'כניסה ל-BINO',
    body: [
      'שלום,',
      '',
      'לחצו על הקישור כדי להיכנס ל-BINO ולהוסיף את הבניין הראשון:',
      link,
      '',
      'הקישור חד-פעמי ותקף לזמן מוגבל.',
      'אם לא ביקשתם הרשמה, אפשר להתעלם מהמייל.',
      '',
      'Bino By OpsBrain',
    ].join('\n'),
  })

  if (!mail.ok) {
    return { ok: false, error: mail.error || 'שליחת המייל נכשלה' }
  }

  return { ok: true }
}
