import type { SupabaseClient } from '@supabase/supabase-js'
import { findAuthUserIdByEmail } from '@/lib/ensure-organization-user-password'
import { getPublicAppUrl } from '@/lib/shared/public-app-url'
import { BINO_PUBLIC_ORIGIN } from '@/lib/shared/public-origin'
import { listClientIdsForUserId } from '@/lib/tenant/tenant-resolution'

/**
 * Invite or reuse Auth user for self-serve signup (no password on public form).
 */
export async function createSignupAuthUser(
  admin: SupabaseClient,
  email: string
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
        error: 'כבר קיים חשבון עם האימייל הזה. התחברו או פנו לתמיכה.',
        status: 409,
      }
    }
    return { ok: true, userId }
  }

  const appUrl = getPublicAppUrl() || BINO_PUBLIC_ORIGIN
  const redirectTo = `${appUrl.replace(/\/$/, '')}/auth/callback?next=/onboarding`

  const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(normalized, {
    redirectTo,
    data: { signup_flow: 'self_serve' },
  })

  if (inviteErr) {
    if (/already (been )?registered/i.test(inviteErr.message ?? '')) {
      try {
        userId = await findAuthUserIdByEmail(admin, normalized)
      } catch {
        return { ok: false, error: inviteErr.message, status: 500 }
      }
      if (!userId) {
        return { ok: false, error: inviteErr.message, status: 500 }
      }
      const clientIds = await listClientIdsForUserId(admin, userId)
      if (clientIds.length > 0) {
        return {
          ok: false,
          error: 'כבר קיים חשבון עם האימייל הזה. התחברו או פנו לתמיכה.',
          status: 409,
        }
      }
      return { ok: true, userId }
    }
    return { ok: false, error: inviteErr.message, status: 500 }
  }

  userId = invited?.user?.id ?? null
  if (!userId) {
    return { ok: false, error: 'יצירת משתמש נכשלה', status: 500 }
  }

  return { ok: true, userId }
}