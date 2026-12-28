import { NextResponse } from 'next/server'
import { createSupabaseRouteHandlerClient } from '@/lib/supabase-route-handler'
import { getRequestUser } from '@/lib/auth-api/request-user'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { residentPaymentsEnabledFor } from '@/lib/resident-portal/payments-access'
import { listActiveMembershipsForUser } from '@/lib/resident-portal/memberships'

export async function GET() {
  const supabase = await createSupabaseRouteHandlerClient()
  const { user } = await getRequestUser(supabase)
  if (!user) {
    return NextResponse.json({ error: 'נדרשת התחברות' }, { status: 401 })
  }

  let admin
  try {
    admin = getSupabaseAdmin()
  } catch {
    return NextResponse.json({ error: 'שגיאת תצורת שרת' }, { status: 500 })
  }

  try {
    const memberships = await listActiveMembershipsForUser(admin, user.id)
    const clients = [...new Set(memberships.map((m) => m.client_id))].slice(0, 10)
    const enabled = new Map(await Promise.all(clients.map(async (c) => [c, await residentPaymentsEnabledFor(admin, c)] as const)))
    return NextResponse.json({
      memberships: memberships.map((m) => ({
        payments_enabled: enabled.get(m.client_id) ?? false,
        id: m.id,
        role: m.role,
        resident_id: m.resident_id,
        unit_id: m.unit_id,
        client_id: m.client_id,
        project_id: m.project_id,
        resident_name: m.resident_name,
        apartment_number: m.apartment_number,
        project_name: m.project_name,
        project_city: m.project_city,
        client_name: m.client_name,
        client_logo_url: m.client_logo_url,
      })),
    })
  } catch (e) {
    console.error('[resident/memberships]', e)
    return NextResponse.json({ error: 'טעינת דירות נכשלה' }, { status: 500 })
  }
}
