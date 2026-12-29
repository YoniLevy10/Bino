import { NextResponse } from 'next/server'
import { requireSessionClientIdLite } from '@/lib/auth-api/api-auth'
import { checkAuthenticatedReadRouteLimit } from '@/lib/shared/rate-limit'
import { normalizeClientActivationStatus } from '@/lib/signup/activation-gate'

const RECENT_ACTIVATION_MS = 14 * 24 * 60 * 60 * 1000

export async function GET() {
  const auth = await requireSessionClientIdLite()
  if (!auth.ok) return auth.response
  const { clientId, userId, admin } = auth.ctx

  const rl = await checkAuthenticatedReadRouteLimit(admin, userId, 'activation-hint')
  if (rl.isLimited) {
    return NextResponse.json({ error: 'יותר מדי בקשות' }, { status: 429 })
  }

  const { data, error } = await admin
    .from('clients')
    .select('activation_status, activated_at, whatsapp_phone_number_id')
    .eq('id', clientId)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const row = data as {
    activation_status?: string | null
    activated_at?: string | null
    whatsapp_phone_number_id?: string | null
  } | null

  const activationStatus = normalizeClientActivationStatus(row?.activation_status)
  const activatedAt = row?.activated_at ? new Date(row.activated_at).getTime() : null
  const recentlyActivated =
    activationStatus === 'active' &&
    activatedAt != null &&
    Date.now() - activatedAt < RECENT_ACTIVATION_MS
  const whatsappBound = Boolean(row?.whatsapp_phone_number_id?.trim())

  const { count: projectCount } = await admin
    .from('projects')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('is_active', true)

  const hasProjects = (projectCount ?? 0) > 0
  const showBanner = activationStatus === 'active' && (recentlyActivated || !hasProjects)

  return NextResponse.json({
    showBanner,
    recentlyActivated,
    whatsappBound,
    hasProjects,
    activationStatus,
  })
}
