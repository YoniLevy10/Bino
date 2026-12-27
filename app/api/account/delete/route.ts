import { NextResponse } from 'next/server'
import { requireSessionClientId } from '@/lib/auth-api/api-auth'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { deleteAccountBodySchema } from '@/lib/api-body-schemas'
import { formatZodError } from '@/lib/errors/format-zod-error'
import { deleteManagerAccount } from '@/lib/account/delete-account'
import { logAudit } from '@/lib/audit'

/**
 * POST /api/account/delete — permanently delete the signed-in manager account.
 * Order: session → rate limit → zod → revoke SIWA (best effort) → delete auth user.
 * Does not touch middleware tenant resolution.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireSessionClientId()
    if (!auth.ok) return auth.response

    const { userId, clientId, admin } = auth.ctx
    const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'account-delete')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
    }

    const rawBody = await req.json().catch(() => null)
    const validated = deleteAccountBodySchema.safeParse(rawBody)
    if (!validated.success) {
      return NextResponse.json({ error: formatZodError(validated.error) }, { status: 400 })
    }

    const body = validated.data

    await logAudit({
      clientId,
      userId,
      action: 'account_delete_requested',
      entityType: 'auth_user',
      entityId: userId,
      newValues: {
        has_apple_refresh: Boolean(body.apple_refresh_token),
        has_apple_code: Boolean(body.apple_authorization_code),
      },
    })

    const result = await deleteManagerAccount(admin, {
      userId,
      clientId,
      confirmPhrase: body.confirm_phrase,
      appleRefreshToken: body.apple_refresh_token,
      appleAuthorizationCode: body.apple_authorization_code,
    })

    if (!result.ok) {
      const status = result.code === 'CONFIRM_MISMATCH' ? 400 : result.code === 'USER_LOOKUP_FAILED' ? 404 : 500
      return NextResponse.json({ error: result.error, code: result.code }, { status })
    }

    // User row is gone — audit with null userId still records the event for ops.
    await logAudit({
      clientId,
      userId: null,
      action: 'account_deleted',
      entityType: 'auth_user',
      entityId: userId,
      newValues: { apple_revoke: result.appleRevoke },
    })

    return NextResponse.json({
      ok: true,
      apple_revoke: result.appleRevoke,
    })
  } catch (e) {
    console.error('[account/delete]', e)
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
