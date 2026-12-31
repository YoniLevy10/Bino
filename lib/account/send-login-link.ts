import { outboundIn } from '@/lib/i18n/outbound'
import { storedManagerUiLocale, tenantPreferredLocale } from '@/lib/i18n/recipient-locale'
import type { AppLocale } from '@/lib/i18n/locales'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildLoginLink } from '@/lib/account/login-link'
import { buildClientResendFrom } from '@/lib/client/client-email-from'
import { sendResendEmail } from '@/lib/email-resend'
import { findAuthUserIdByEmail } from '@/lib/ensure-organization-user-password'
import { getPublicAppUrl } from '@/lib/shared/public-app-url'
import { BINO_PUBLIC_ORIGIN } from '@/lib/shared/public-origin'
import { listClientIdsForUserId } from '@/lib/tenant/tenant-resolution'

/**
 * Emails a sign-in link and code to an existing manager. Unknown addresses are
 * ignored: generateLink would otherwise create a new auth user.
 */
export async function sendLoginLink(admin: SupabaseClient, email: string, next: string, requested?: AppLocale | null): Promise<void> {
  const userId = await findAuthUserIdByEmail(admin, email)
  if (!userId) return
  const clientIds = await listClientIdsForUserId(admin, userId)
  if (clientIds.length === 0) return

  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (error) throw new Error(error.message || 'generateLink failed')
  const tokenHash = data?.properties?.hashed_token
  const code = data?.properties?.email_otp
  if (!tokenHash || !code) throw new Error('generateLink returned no token')

  const link = buildLoginLink(getPublicAppUrl() || BINO_PUBLIC_ORIGIN, tokenHash, next)
  const mail = await sendResendEmail({
    to: email,
    out: outboundIn((await storedManagerUiLocale(admin, userId)) ?? requested ?? (await tenantPreferredLocale(admin, clientIds[0]))),
    from: buildClientResendFrom(),
    subject: 'כניסה ל-BINO',
    body: [
      'שלום,',
      '',
      `קוד הכניסה שלכם: ${code}`,
      'הקלידו אותו במסך הכניסה, או לחצו על הקישור.',
      '',
      'קישור כניסה:',
      link,
      '',
      'הקוד והקישור חד-פעמיים ותקפים לזמן מוגבל. אל תמסרו אותם לאף אחד.',
      'אחרי הכניסה אפשר לקבוע סיסמה בהגדרות, בלשונית "החשבון שלי".',
      'אם לא ביקשתם להיכנס, אפשר להתעלם מהמייל.',
    ].join('\n'),
  })
  if (!mail.ok) throw new Error(mail.error || 'login email failed')
}
