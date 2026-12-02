import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { requireSuperAdmin } from '@/lib/superadmin/superadmin-auth'
import { activationPatchBodySchema } from '@/lib/signup/signup-schemas'
import { getTicketsHubNavFeatures } from '@/lib/client/client-nav-features'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin()
  if (!auth.ok) return auth.response

  const { id: clientId } = await params

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = activationPatchBodySchema.safeParse(body)
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message || 'Invalid body'
    return NextResponse.json({ error: first, details: parsed.error.flatten() }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  const { data: existing, error: loadErr } = await admin
    .from('clients')
    .select('id, activation_status, enabled_nav_features')
    .eq('id', clientId)
    .maybeSingle()

  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 })
  if (!existing) return NextResponse.json({ error: 'Client not found' }, { status: 404 })

  const patch: Record<string, unknown> = {
    activation_status: parsed.data.status,
    activation_notes: parsed.data.notes?.trim() || null,
  }

  if (parsed.data.status === 'active') {
    patch.activated_at = new Date().toISOString()
    const row = existing as { enabled_nav_features?: unknown }
    const shouldSeed =
      parsed.data.seedTicketsHubNav === true &&
      (row.enabled_nav_features == null ||
        (Array.isArray(row.enabled_nav_features) && row.enabled_nav_features.length === 0))
    if (shouldSeed) {
      patch.enabled_nav_features = getTicketsHubNavFeatures()
    }
  }

  const { data: updated, error: updErr } = await admin
    .from('clients')
    .update(patch)
    .eq('id', clientId)
    .select(
      'id, name, activation_status, activation_notes, activated_at, signup_intent, enabled_nav_features'
    )
    .single()

  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })

  return NextResponse.json({ client: updated })
}