import { NextResponse } from 'next/server'
import { requireSessionClientIdLite } from '@/lib/auth-api/api-auth'
import { ticketDetailPath } from '@/lib/tickets/ticket-deep-link'

/**
 * Lightweight open-ticket strip for the iOS native chrome (Guideline 4.2).
 * Read-only; scoped to the signed-in tenant.
 */
export async function GET() {
  try {
    const auth = await requireSessionClientIdLite()
    if (!auth.ok) return auth.response

    const { admin, clientId } = auth.ctx

    const { data, error } = await admin
      .from('tickets')
      .select('id, ticket_number, status, description, created_at')
      .eq('client_id', clientId)
      .is('deleted_at', null)
      .neq('status', 'CLOSED')
      .order('created_at', { ascending: false })
      .limit(8)

    if (error) {
      return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
    }

    const tickets = (data || []).map((row) => {
      const id = String(row.id)
      const number =
        typeof row.ticket_number === 'number' ? row.ticket_number : Number(row.ticket_number) || 0
      const description =
        typeof row.description === 'string' ? row.description.trim().slice(0, 80) : ''
      return {
        id,
        ticket_number: number,
        status: typeof row.status === 'string' ? row.status : 'NEW',
        description,
        href: ticketDetailPath(id),
      }
    })

    return NextResponse.json({
      ok: true,
      tickets,
      links: {
        dashboard: '/dashboard',
        tickets: '/tickets',
      },
    })
  } catch (e) {
    console.error('[native/ops-strip]', e)
    return NextResponse.json({ error: 'internal' }, { status: 500 })
  }
}
