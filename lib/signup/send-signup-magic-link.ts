import { outboundIn } from '@/lib/i18n/outbound'
import type { AppLocale } from '@/lib/i18n/locales'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildLoginLink } from '@/lib/account/login-link'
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
  email: string,
  locale?: AppLocale | null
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

  const props = (data as { properties?: { action_link?: string; hashed_token?: string; email_otp?: string } } | null)
    ?.properties
  const tokenHash = props?.hashed_token?.trim() || ''
  const code = props?.email_otp?.trim() || ''
  // A bino.casa link is a Universal Link, so on iPhone it opens inside the app.
  // The Supabase action link would sign the user in to Safari instead.
  const link = tokenHash
    ? buildLoginLink(getPublicAppUrl() || BINO_PUBLIC_ORIGIN, tokenHash, '/setup')
    : props?.action_link?.trim() || ''
  if (!link) {
    return { ok: false, error: 'לא נוצר קישור התחברות' }
  }

  const mail = await sendResendEmail({
    to: normalized,
    out: locale ? outboundIn(locale) : undefined,
    from: buildClientResendFrom(),
    subject: 'כניסה ל-BINO',
    body: [
      'שלום,',
      '',
      ...(code
        ? [
            `קוד הכניסה שלכם: ${code}`,
            'הקלידו אותו במסך ההרשמה, או לחצו על הקישור כדי להיכנס ולהוסיף את הבניין הראשון:',
          ]
        : ['לחצו על הקישור כדי להיכנס ל-BINO ולהוסיף את הבניין הראשון:']),
      link,
      '',
      code
        ? 'הקוד והקישור חד-פעמיים ותקפים לזמן מוגבל. אל תמסרו אותם לאף אחד.'
        : 'הקישור חד-פעמי ותקף לזמן מוגבל.',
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
