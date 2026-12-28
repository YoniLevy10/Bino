import { NextResponse } from 'next/server'
import { requireResidentContext } from '@/lib/resident-portal/context'
import { listPublishedAnnouncementsForMembership } from '@/lib/resident-portal/announcements'
import { listAmenitiesForMembership } from '@/lib/resident-portal/amenities'
import { listChargesForMembership } from '@/lib/resident-portal/charges'
import { residentPaymentsEnabledFor } from '@/lib/resident-portal/payments-access'
import { loadPendingResidentApprovalsCount } from '@/lib/building-governance/pending-approvals'
import { residentTicketVisibilityOr } from '@/lib/resident-portal/ticket-visibility'

export async function GET(req: Request) {
  const auth = await requireResidentContext({ request: req, allowPicker: true })
  if (!auth.ok) return auth.response

  try {
    const membership = auth.ctx.membership
    const paymentsOn = await residentPaymentsEnabledFor(auth.ctx.admin, membership.client_id)

    const openTicketsOr = await residentTicketVisibilityOr(auth.ctx.admin, membership)

    const [announcements, amenities, charges, pendingApprovals, openTicketsResult, openTicketsCountResult, projectResult] =
      await Promise.all([
        listPublishedAnnouncementsForMembership(auth.ctx.admin, membership),
        listAmenitiesForMembership(auth.ctx.admin, membership),
        paymentsOn
          ? listChargesForMembership(auth.ctx.admin, membership)
          : Promise.resolve({ openBalance: 0, charges: [] as Awaited<
              ReturnType<typeof listChargesForMembership>
            >['charges'] }),
        loadPendingResidentApprovalsCount(auth.ctx.admin, {
          clientId: membership.client_id,
          projectId: membership.project_id,
          residentId: membership.resident_id,
        }),
        auth.ctx.admin
          .from('tickets')
          .select('id, ticket_number, status, description, opened_at')
          .eq('client_id', membership.client_id)
          .eq('project_id', membership.project_id)
          .or(openTicketsOr)
          .is('deleted_at', null)
          .neq('status', 'CLOSED')
          .order('opened_at', { ascending: false })
          .limit(5),
        auth.ctx.admin
          .from('tickets')
          .select('id', { count: 'exact', head: true })
          .eq('client_id', membership.client_id)
          .eq('project_id', membership.project_id)
          .or(openTicketsOr)
          .is('deleted_at', null)
          .neq('status', 'CLOSED'),
        auth.ctx.admin
          .from('projects')
          .select(
            'id, name, city, address, resident_portal_contact_phone, resident_portal_contact_email, resident_portal_private_ticket_policy'
          )
          .eq('id', membership.project_id)
          .maybeSingle(),
      ])

    const pinned = announcements.find((a) => a.is_pinned) || announcements[0] || null
    const nextCharge =
      paymentsOn
        ? charges.charges.find((c) => c.status === 'sent' || c.status === 'failed') || null
        : null

    const openTickets = openTicketsResult.error ? [] : openTicketsResult.data ?? []
    const openTicketsCount =
      typeof openTicketsCountResult.count === 'number'
        ? openTicketsCountResult.count
        : openTickets.length

    return NextResponse.json({
      membership: {
        id: membership.id,
        client_name: membership.client_name,
        client_logo_url: membership.client_logo_url,
        project_name: membership.project_name,
        apartment_number: membership.apartment_number,
        role: membership.role,
      },
      project: projectResult.data ?? null,
      paymentsEnabled: paymentsOn,
      openBalance: paymentsOn ? charges.openBalance : 0,
      nextCharge,
      openTicketsCount,
      recentOpenTickets: openTickets.map((t) => ({
        id: t.id,
        ticket_number: t.ticket_number,
        status: t.status,
        description: t.description,
        opened_at: t.opened_at,
      })),
      pendingApprovals,
      pinnedAnnouncement: pinned
        ? { id: pinned.id, title: pinned.title, body: pinned.body }
        : null,
      amenitiesToday: amenities.map((a) => ({
        id: a.id,
        name: a.name,
        today: a.today,
      })),
    })
  } catch (e) {
    console.error('[resident/home]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'טעינת בית נכשלה' },
      { status: 500 }
    )
  }
}
