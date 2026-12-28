/**
 * Fully delete a manager login account (App Store 5.1.1(v)).
 * Removes auth user (cascades organization_users), push rows, calendar link,
 * and best-effort Sign in with Apple token revoke.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { revokeAppleForAccountDeletion } from '@/lib/apple-signin/revoke'
import type { AppleRevokeResult } from '@/lib/apple-signin/revoke'

export const DELETE_ACCOUNT_CONFIRM_PHRASE = 'מחק חשבון'

export type DeleteAccountInput = {
  userId: string
  clientId: string
  confirmPhrase: string
  appleRefreshToken?: string | null
  appleAuthorizationCode?: string | null
}

export type DeleteAccountResult =
  | {
      ok: true
      appleRevoke: AppleRevokeResult
    }
  | {
      ok: false
      error: string
      code: 'CONFIRM_MISMATCH' | 'USER_LOOKUP_FAILED' | 'DELETE_FAILED'
    }

function userHasAppleIdentity(user: {
  identities?: Array<{ provider?: string | null }> | null
}): boolean {
  const identities = user.identities
  if (!Array.isArray(identities)) return false
  return identities.some((i) => (i.provider || '').toLowerCase() === 'apple')
}

export async function deleteManagerAccount(
  admin: SupabaseClient,
  input: DeleteAccountInput
): Promise<DeleteAccountResult> {
  if (input.confirmPhrase.trim() !== DELETE_ACCOUNT_CONFIRM_PHRASE) {
    return {
      ok: false,
      error: `יש להקליד בדיוק: ${DELETE_ACCOUNT_CONFIRM_PHRASE}`,
      code: 'CONFIRM_MISMATCH',
    }
  }

  const { data: userData, error: userErr } = await admin.auth.admin.getUserById(input.userId)
  if (userErr || !userData?.user) {
    return {
      ok: false,
      error: userErr?.message || 'משתמש לא נמצא',
      code: 'USER_LOOKUP_FAILED',
    }
  }

  const hasAppleIdentity = userHasAppleIdentity(userData.user)
  const appleRevoke = await revokeAppleForAccountDeletion({
    hasAppleIdentity,
    appleRefreshToken: input.appleRefreshToken,
    appleAuthorizationCode: input.appleAuthorizationCode,
  })

  // Best-effort cleanup before auth delete (FK cascades cover organization_users).
  await admin.from('push_subscriptions').delete().eq('user_id', input.userId)
  await admin.from('native_push_tokens').delete().eq('user_id', input.userId)
  await admin.from('google_calendar_connections').delete().eq('user_id', input.userId)

  const { error: deleteErr } = await admin.auth.admin.deleteUser(input.userId)
  if (deleteErr) {
    return {
      ok: false,
      error: deleteErr.message || 'מחיקת החשבון נכשלה',
      code: 'DELETE_FAILED',
    }
  }

  try {
    const { cleanupAutomationForUser } = await import('@/lib/automation/cleanup')
    await cleanupAutomationForUser(admin, input.clientId, input.userId)
  } catch (e) {
    console.warn('[delete-account] automation cleanup failed', e instanceof Error ? e.message : 'unknown')
  }

  return { ok: true, appleRevoke }
}
