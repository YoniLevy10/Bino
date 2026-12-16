#!/usr/bin/env npx tsx
/**
 * Ops: resend ticket_opened resident WA via the same path that persists to inbox.
 *
 * Usage:
 *   npx tsx scripts/ops/resend-ticket-opened-wa.ts --ticket-id <uuid> [--dry-run]
 *   npx tsx scripts/ops/resend-ticket-opened-wa.ts --ticket-number 359 --client-id <uuid> [--dry-run]
 *   npx tsx scripts/ops/resend-ticket-opened-wa.ts --ticket-id <uuid> --backfill-only \
 *     --resident-wamid <wamid> --manager-phone 9725… --manager-wamid <wamid> --manager-body "…"
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * Never use raw Meta Graph for ops recovery — that skips whatsapp_messages.
 */
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { sendResidentTextOrTemplate } from '@/lib/whatsapp/whatsapp-resident-outbound'
import { persistWhatsAppMessage } from '@/lib/whatsapp/whatsapp-message-store'
import { buildTicketOpenedResidentMessage } from '@/lib/whatsapp/whatsapp-ticket-opened-message'
import { WHATSAPP_TEMPLATE_EDITOR_DEFAULTS } from '@/lib/whatsapp/whatsapp-template-keys'
import { resolveWhatsAppTemplateMessage } from '@/lib/whatsapp/whatsapp-templates'
import { resolveMessageForLanguage } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizePhone } from '@/lib/residents/residents-whatsapp'

const BAMAKOR_CLIENT_ID = '7573f5ad-70e5-4357-8fef-1d96ec38d169'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i < 0) return undefined
  return process.argv[i + 1]
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name)
}

async function main() {
  const dryRun = hasFlag('--dry-run')
  const backfillOnly = hasFlag('--backfill-only')
  const ticketIdArg = arg('--ticket-id')
  const ticketNumberArg = arg('--ticket-number')
  const clientId = arg('--client-id') ?? BAMAKOR_CLIENT_ID
  const residentPhoneOverride = arg('--phone')
  const residentWamid = arg('--resident-wamid')
  const managerPhone = arg('--manager-phone')
  const managerWamid = arg('--manager-wamid')
  const managerBody = arg('--manager-body')

  if (!ticketIdArg && !ticketNumberArg) {
    throw new Error('Pass --ticket-id or --ticket-number')
  }

  const admin = getSupabaseAdmin()

  let ticketQuery = admin
    .from('tickets')
    .select('id, ticket_number, description, project_id, client_id, reporter_phone, created_at, status')
    .eq('client_id', clientId)
    .limit(1)

  ticketQuery = ticketIdArg
    ? ticketQuery.eq('id', ticketIdArg)
    : ticketQuery.eq('ticket_number', Number(ticketNumberArg))

  const { data: ticket, error: ticketErr } = await ticketQuery.maybeSingle()
  if (ticketErr || !ticket) {
    throw new Error(`Ticket not found: ${ticketErr?.message ?? 'null'}`)
  }

  const { data: project } = await admin
    .from('projects')
    .select('id, name')
    .eq('id', ticket.project_id)
    .eq('client_id', clientId)
    .maybeSingle()

  const { data: clientRow } = await admin
    .from('clients')
    .select('whatsapp_phone_number_id, whatsapp_access_token, manager_phone')
    .eq('id', clientId)
    .maybeSingle()

  const phoneNumberId = clientRow?.whatsapp_phone_number_id as string | undefined
  const accessToken = clientRow?.whatsapp_access_token as string | undefined
  if (!phoneNumberId || !accessToken) {
    throw new Error('WhatsApp credentials missing on client')
  }

  const residentPhone = normalizePhone(
    (residentPhoneOverride || ticket.reporter_phone || '').trim()
  )
  if (!residentPhone) {
    throw new Error('No resident phone (ticket.reporter_phone empty; pass --phone)')
  }

  const { data: conv } = await admin
    .from('whatsapp_conversations')
    .select('id')
    .eq('client_id', clientId)
    .eq('phone', residentPhone)
    .maybeSingle()

  let existingOut: Array<{ id: string; body: string | null; wa_message_id: string | null; created_at: string }> =
    []
  if (conv?.id) {
    const { data: msgs } = await admin
      .from('whatsapp_messages')
      .select('id, body, wa_message_id, created_at, direction, ticket_id')
      .eq('conversation_id', conv.id)
      .eq('direction', 'out')
      .or(`ticket_id.eq.${ticket.id},body.ilike.%#${ticket.ticket_number}%`)
      .order('created_at', { ascending: false })
      .limit(10)
    existingOut = (msgs ?? []) as typeof existingOut
  }

  console.log(
    JSON.stringify(
      {
        ticket: {
          id: ticket.id,
          number: ticket.ticket_number,
          status: ticket.status,
          created_at: ticket.created_at,
        },
        project: project?.name ?? null,
        residentPhoneTail: residentPhone.slice(-4),
        conversationId: conv?.id ?? null,
        existingOutboundMatches: existingOut.length,
        existingOutboundSample: existingOut.slice(0, 3).map((m) => ({
          id: m.id,
          wa_message_id: m.wa_message_id,
          created_at: m.created_at,
          bodyPreview: (m.body ?? '').slice(0, 80),
        })),
        dryRun,
        backfillOnly,
      },
      null,
      2
    )
  )

  if (existingOut.length > 0 && !hasFlag('--force')) {
    console.log('Outbound open confirmation already in inbox — skipping send (use --force to resend).')
    return
  }

  const projectName = project?.name || 'הבניין'
  const description = (ticket.description as string) || ''

  let ticketOpenedBody = buildTicketOpenedResidentMessage(
    await resolveWhatsAppTemplateMessage(
      admin,
      clientId,
      'ticket_opened',
      WHATSAPP_TEMPLATE_EDITOR_DEFAULTS['ticket_opened'],
      {
        building_line: '',
        ticket_number: String(ticket.ticket_number),
        description,
        reporter_name: '',
        project_name: projectName,
      }
    ),
    'he'
  )

  const pendingNote = resolveMessageForLanguage(
    await resolveWhatsAppTemplateMessage(
      admin,
      clientId,
      'pending_approval_note',
      WHATSAPP_TEMPLATE_EDITOR_DEFAULTS['pending_approval_note'],
      {}
    ),
    'he'
  )
  ticketOpenedBody += pendingNote

  if (backfillOnly) {
    if (!residentWamid) {
      throw new Error('--backfill-only requires --resident-wamid')
    }
    if (dryRun) {
      console.log('DRY RUN backfill resident + optional manager')
      return
    }
    const residentPersist = await persistWhatsAppMessage(admin, {
      clientId,
      phone: residentPhone,
      direction: 'out',
      body: ticketOpenedBody,
      messageType: 'text',
      waMessageId: residentWamid,
      ticketId: ticket.id as string,
    })
    console.log('resident_backfill', residentPersist)

    if (managerPhone && managerWamid) {
      if (clientId === BAMAKOR_CLIENT_ID && !hasFlag('--force-manager-wa')) {
        console.error(
          'Refusing manager WA backfill for Bamakor (SMS-only). Pass --force-manager-wa to override.'
        )
        process.exit(2)
      }
      const managerPersist = await persistWhatsAppMessage(admin, {
        clientId,
        phone: normalizePhone(managerPhone),
        direction: 'out',
        body: managerBody || `תקלה חדשה #${ticket.ticket_number} — ${projectName}\n${description}`,
        messageType: 'text',
        waMessageId: managerWamid,
        ticketId: ticket.id as string,
      })
      console.log('manager_backfill', managerPersist)
    }
    return
  }

  if (dryRun) {
    console.log('DRY RUN would sendResidentTextOrTemplate with persistOutbound:true')
    console.log('bodyPreview', ticketOpenedBody.slice(0, 200))
    return
  }

  const send = await sendResidentTextOrTemplate(admin, {
    clientId,
    phone: residentPhone,
    textBody: ticketOpenedBody,
    templateName: 'ticket_opened',
    templateParams: [String(ticket.ticket_number), projectName],
    templateLanguage: 'he',
    creds: { phoneNumberId, accessToken },
    failureLog: { clientId },
    persistOutbound: true,
    ticketId: ticket.id as string,
  })

  console.log('resident_send', send)

  if (managerPhone && hasFlag('--also-manager')) {
    // Bamakor (Sarah): product policy is SMS-only for manager new-ticket alerts.
    // Do not WA-notify the manager unless explicitly forced.
    if (clientId === BAMAKOR_CLIENT_ID && !hasFlag('--force-manager-wa')) {
      console.error(
        'Refusing --also-manager for Bamakor (SMS-only manager alerts). Pass --force-manager-wa to override.'
      )
      process.exit(2)
    }
    const managerText =
      managerBody ||
      `תקלה חדשה #${ticket.ticket_number}\nבניין: ${projectName}\n${description}`
    const mgr = await sendResidentTextOrTemplate(admin, {
      clientId,
      phone: normalizePhone(managerPhone),
      textBody: managerText,
      templateName: 'ticket_opened',
      templateParams: [String(ticket.ticket_number), projectName],
      templateLanguage: 'he',
      creds: { phoneNumberId, accessToken },
      failureLog: { clientId },
      persistOutbound: true,
      ticketId: ticket.id as string,
    })
    console.log('manager_send', mgr)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
