import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApnsEnvironment } from '@/lib/push/apns'

export type NativePushPlatform = 'ios'

/**
 * Upsert APNs token for this user+tenant and revoke the same device token
 * from every other tenant/user so Client A alerts never reach a phone now on Client B.
 */
export async function upsertExclusiveNativePushToken(
  admin: SupabaseClient,
  opts: {
    clientId: string
    userId: string
    deviceToken: string
    platform?: NativePushPlatform
    bundleId?: string
    environment?: ApnsEnvironment
  }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const deviceToken = opts.deviceToken.replace(/\s+/g, '').toLowerCase()
  // Apple tokens are hex and historically 32 bytes; length can vary. Schema allows 64–128.
  if (!/^[0-9a-f]{64,128}$/.test(deviceToken) || deviceToken.length % 2 !== 0) {
    return { ok: false, error: 'device_token לא תקין' }
  }
  const platform: NativePushPlatform = opts.platform || 'ios'
  const bundleId = (opts.bundleId || 'casa.bino.app').trim() || 'casa.bino.app'
  const environment: ApnsEnvironment = opts.environment || 'production'

  const { error } = await admin.from('native_push_tokens').upsert(
    {
      client_id: opts.clientId,
      user_id: opts.userId,
      platform,
      device_token: deviceToken,
      bundle_id: bundleId,
      environment,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,client_id,platform' }
  )
  if (error) return { ok: false, error: error.message }

  // Drop this hardware token from every other row (other users / tenants).
  const { data: others } = await admin
    .from('native_push_tokens')
    .select('id, user_id, client_id')
    .eq('device_token', deviceToken)

  const idsToDelete = (others || [])
    .filter((row) => !(row.user_id === opts.userId && row.client_id === opts.clientId))
    .map((row) => row.id as string)
    .filter(Boolean)

  if (idsToDelete.length) {
    await admin.from('native_push_tokens').delete().in('id', idsToDelete)
  }

  return { ok: true }
}

export async function deleteNativePushTokensForUser(
  admin: SupabaseClient,
  opts: { userId: string; deviceToken?: string | null }
): Promise<void> {
  if (opts.deviceToken) {
    const token = opts.deviceToken.replace(/\s+/g, '').toLowerCase()
    await admin.from('native_push_tokens').delete().eq('device_token', token)
    return
  }
  await admin.from('native_push_tokens').delete().eq('user_id', opts.userId)
}

export type NativePushTokenRow = {
  id: string
  device_token: string
  environment: ApnsEnvironment
}

export async function listNativePushTokensForClient(
  admin: SupabaseClient,
  clientId: string
): Promise<NativePushTokenRow[]> {
  try {
    const { data, error } = await admin
      .from('native_push_tokens')
      .select('id, device_token, environment')
      .eq('client_id', clientId)
      .eq('platform', 'ios')

    if (error || !data) return []
    return data.map((row) => ({
      id: row.id as string,
      device_token: String(row.device_token),
      environment: (row.environment === 'sandbox' ? 'sandbox' : 'production') as ApnsEnvironment,
    }))
  } catch {
    // Table may be missing until migration 165 is applied — never fail ticket push.
    return []
  }
}
