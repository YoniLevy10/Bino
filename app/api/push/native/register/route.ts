import { NextResponse } from 'next/server'
import {
  nativePushRegisterBodySchema,
  nativePushUnregisterBodySchema,
} from '@/lib/api-body-schemas'
import { requireSessionWriteAccess } from '@/lib/auth-api/api-auth'
import { defaultApnsEnvironment } from '@/lib/push/apns'
import {
  deleteNativePushTokensForUser,
  upsertExclusiveNativePushToken,
} from '@/lib/push/native-push-tokens'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'

/** Register / refresh APNs device token for the iOS shell. */
export async function POST(req: Request) {
  try {
    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response

    const { admin, clientId, userId } = auth.ctx
    const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'native-push-register')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
    }

    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return NextResponse.json({ error: 'גוף לא תקין' }, { status: 400 })
    }

    const parsed = nativePushRegisterBodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const result = await upsertExclusiveNativePushToken(admin, {
      clientId,
      userId,
      deviceToken: parsed.data.device_token,
      platform: parsed.data.platform,
      bundleId: parsed.data.bundle_id,
      environment: parsed.data.environment || defaultApnsEnvironment(),
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[push/native/register]', e)
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}

/** Remove this user's native push token(s). */
export async function DELETE(req: Request) {
  try {
    const auth = await requireSessionWriteAccess()
    if (!auth.ok) return auth.response

    const { admin, userId } = auth.ctx
    const rl = await checkAuthenticatedPostRouteLimit(admin, userId, 'native-push-unregister')
    if (rl.isLimited) {
      return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' }, { status: 429 })
    }

    let deviceToken: string | null = null
    try {
      const raw = await req.json()
      const parsed = nativePushUnregisterBodySchema.safeParse(raw)
      if (parsed.success && parsed.data.device_token) {
        deviceToken = parsed.data.device_token
      }
    } catch {
      /* body optional */
    }

    await deleteNativePushTokensForUser(admin, { userId, deviceToken })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[push/native/register DELETE]', e)
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
