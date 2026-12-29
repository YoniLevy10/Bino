/**
 * Self-serve signup skeleton: active client + org + organization_users (no projects/workers).
 * Uses service role. Email ownership is proven by the magic link; documents stay optional.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeTier, type PlanTier } from '@/lib/plans/plan-limits'

export type ProvisionPendingClientInput = {
  companyName: string
  userId: string
  planTier?: PlanTier | string | null
  signupIntent?: string | null
}

export type ProvisionPendingClientResult = {
  clientId: string
  orgId: string
}

function slugFromCompanyName(companyName: string, clientId: string): string {
  const slug = companyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
  return `${slug || 'client'}-${clientId.slice(0, 8)}`
}

export async function provisionPendingClient(
  admin: SupabaseClient,
  input: ProvisionPendingClientInput
): Promise<ProvisionPendingClientResult> {
  const companyName = input.companyName.trim()
  if (!companyName) {
    throw new Error('PROVISION_PENDING_CLIENT: company_name required')
  }
  const userId = input.userId.trim()
  if (!userId) {
    throw new Error('PROVISION_PENDING_CLIENT: user_id required')
  }

  const { data: clientRow, error: clientErr } = await admin
    .from('clients')
    .insert({
      name: companyName,
      plan_tier: normalizeTier(input.planTier ?? 'starter'),
      activation_status: 'active',
      activated_at: new Date().toISOString(),
      is_active: true,
      signup_intent: input.signupIntent?.trim() || null,
      enabled_nav_features: null,
    })
    .select('id')
    .single()

  if (clientErr || !clientRow) {
    throw new Error(`PROVISION_PENDING_CLIENT: client insert failed: ${clientErr?.message ?? 'unknown'}`)
  }
  const clientId = (clientRow as { id: string }).id

  const { data: orgRow, error: orgErr } = await admin
    .from('organizations')
    .insert({
      name: companyName,
      slug: slugFromCompanyName(companyName, clientId),
      client_id: clientId,
      is_active: true,
    })
    .select('id')
    .single()

  if (orgErr || !orgRow) {
    throw new Error(`PROVISION_PENDING_CLIENT: organization insert failed: ${orgErr?.message ?? 'unknown'}`)
  }
  const orgId = (orgRow as { id: string }).id

  const { error: ouErr } = await admin.from('organization_users').insert({
    organization_id: orgId,
    user_id: userId,
    role: 'admin',
  })
  if (ouErr) {
    throw new Error(`PROVISION_PENDING_CLIENT: organization_users insert failed: ${ouErr.message}`)
  }

  return { clientId, orgId }
}