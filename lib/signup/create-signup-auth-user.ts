import type { AppLocale } from '@/lib/i18n/locales'
import type { SupabaseClient } from '@supabase/supabase-js'
import { findAuthUserIdByEmail } from '@/lib/ensure-organization-user-password'
import { listClientIdsForUserId } from '@/lib/tenant/tenant-resolution'
import { sendSignupMagicLink } from '@/lib/signup/send-signup-magic-link'

/**
 * Create or reuse Auth user for self-serve signup (no password on public form),
 * then always send a magic-link email via Resend so the user can continue.
 */
export async function createSignupAuthUser(
  admin: SupabaseClient,
  email: string,
  locale?: AppLocale | null
): Promise<{ ok: true; userId: string } | { ok: false; error: string; status: number }> {
  const normalized = email.trim().toLowerCase()
  if (!normalized) {
    return { ok: false, error: 'חסר אימייל', status: 400 }
  }

  let userId: string | null = null
  try {
    userId = await findAuthUserIdByEmail(admin, normalized)
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'שגיאה בחיפוש משתמש',
      status: 500,
    }
  }

  if (userId) {
    const clientIds = await listClientIdsForUserId(admin, userId)
    if (clientIds.length > 0) {
      return {
        ok: false,
        error: 'כבר קיים חשבון עם האימייל הזה. במסך הכניסה אפשר לבקש קישור כניסה למייל.',
        status: 409,
      }
    }
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: normalized,
      email_confirm: true,
      user_metadata: { signup_flow: 'self_serve' },
    })

    if (createErr) {
      if (/already (been )?registered|already exists/i.test(createErr.message ?? '')) {
        try {
          userId = await findAuthUserIdByEmail(admin, normalized)
        } catch {
          return { ok: false, error: createErr.message, status: 500 }
        }
        if (!userId) {
          return { ok: false, error: createErr.message, status: 500 }
        }
        const clientIds = await listClientIdsForUserId(admin, userId)
        if (clientIds.length > 0) {
          return {
            ok: false,
            error: 'כבר קיים חשבון עם האימייל הזה. במסך הכניסה אפשר לבקש קישור כניסה למייל.',
            status: 409,
          }
        }
      } else {
        return { ok: false, error: createErr.message, status: 500 }
      }
    } else {
      userId = created?.user?.id ?? null
    }
  }

  if (!userId) {
    return { ok: false, error: 'יצירת משתמש נכשלה', status: 500 }
  }

  const mailed = await (locale ? sendSignupMagicLink(admin, normalized, locale) : sendSignupMagicLink(admin, normalized))
  if (!mailed.ok) {
    return {
      ok: false,
      error: `לא הצלחנו לשלוח מייל להמשך הרשמה: ${mailed.error}`,
      status: 502,
    }
  }

  return { ok: true, userId }
}
