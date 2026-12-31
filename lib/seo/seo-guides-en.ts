/**
 * US-first organic SEO guides (English).
 * Target: property management companies / HOA managers / multifamily — not generic ticket CRUD.
 */

import type { SeoGuide } from '@/lib/seo/seo-guides-he'

export const SEO_GUIDES_EN: readonly SeoGuide[] = [
  {
    slug: 'building-maintenance-software-operational-memory',
    title: 'Building Maintenance Software with Operational Memory per Building',
    description:
      'How US property management companies and HOA managers should choose building maintenance software: work orders plus per-building history, SLA tracking, and cost tracking — not another ticket list.',
    primaryKeyword: 'building maintenance software',
    secondaryKeywords: [
      'property maintenance software',
      'multifamily maintenance software',
      'HOA work order software',
      'operational memory per building',
    ],
    intro:
      'US property management companies and HOA managers need building maintenance software that remembers each property — not a shared inbox of work orders. BINO keeps per-building history so the next assignment, recurring issue, SLA clock, and cost line sit in the context of that building.',
    sections: [
      {
        heading: 'What a management company actually needs from maintenance software',
        paragraphs: [
          'Opening and closing a work order is table stakes. When a manager covers a portfolio of multifamily buildings or HOA communities, the bottlenecks are time to assignment, issues that come back, and weak visibility for owners or the board.',
          'Useful software turns history into judgment: which technician has already worked this building, which vendor has been on the same system, and where an SLA is starting to slip.',
        ],
        bullets: [
          'Time to assignment and time to resolution, visible per building',
          'Recurring issue detection tied to the building and the system',
          'Ticket assignment to technicians and vendors with building context',
          'Cost tracking that a management company can show the client',
        ],
      },
      {
        heading: 'Why a generic work-order log is not enough for US portfolios',
        paragraphs: [
          'Residents report through WhatsApp or a QR code at the property. Technicians are on site. Managers move between buildings. If the system only records the ticket, the load stays on the manager.',
          'BINO connects WhatsApp and QR resident intake to per-building history, so the request arrives with the building attached — not as a message that disappears in a personal chat.',
        ],
      },
      {
        heading: 'How to evaluate building maintenance software before you buy',
        paragraphs: [
          'Ask whether the product tracks time to assignment, time to resolution, recurring issues, and maintenance cost per building. Those are the numbers a management company can use with owners and boards.',
          'If those views are missing, you are buying a work-order log, not operational memory for each property.',
        ],
      },
      {
        heading: 'What “operational memory per building” means in practice',
        paragraphs: [
          'Operational memory is the ability to keep what happened at a specific building — tickets, who was assigned, SLA outcomes, and costs — and use that record on the next work order.',
          'Without it, every leak, elevator call, or HVAC complaint starts from zero, even when the same system has already failed at that address.',
        ],
      },
    ],
    faq: [
      {
        q: 'Is BINO a fit for a smaller US property management company or HOA portfolio?',
        a: 'Yes. Value grows with the number of buildings, and a smaller portfolio still benefits from faster ticket assignment and a clear per-building history.',
      },
      {
        q: 'Do residents need a new app to report issues?',
        a: 'No. Residents can report through WhatsApp or a QR code at the building. The work order and building history live in BINO behind that intake.',
      },
      {
        q: 'Do we have to replace every process on day one?',
        a: 'No. Start with resident intake, ticket assignment, and per-building history, then use SLA tracking and cost tracking as the record fills in.',
      },
    ],
    ctaLabel: 'Book a demo',
  },
  {
    slug: 'reduce-recurring-maintenance-issues',
    title: 'How to Reduce Recurring Maintenance Issues in Multifamily and HOA Buildings',
    description:
      'A guide for US property managers: detect recurring maintenance issues per building, stop repeat work orders, and track maintenance cost in USD with per-building history.',
    primaryKeyword: 'recurring maintenance issues',
    secondaryKeywords: [
      'repeat work orders',
      'preventive building maintenance',
      'multifamily recurring repairs',
      'HOA maintenance issues',
    ],
    intro:
      'A recurring maintenance issue is the expensive signal in a portfolio: the work order was closed, and the same problem came back. For US property managers and HOA boards, each repeat visit is another truck roll, more manager time, and another resident complaint.',
    sections: [
      {
        heading: 'How to tell that an issue is recurring',
        paragraphs: [
          'Matching free-text descriptions is not enough. A repeat call needs a link to the building, the system (elevator, pump, electrical, HVAC), and a time window.',
          'BINO’s recurring issue detection uses per-building history so a manager sees a pattern at that property, not a gut feeling across the whole portfolio.',
        ],
      },
      {
        heading: 'What to do after a pattern shows up',
        paragraphs: [
          'Replace a one-off patch with a root-cause step: equipment, vendor, or a ticket assignment that sent the wrong person. Per-building history shows who already worked a similar issue at that address.',
        ],
        bullets: [
          'Flag when the same system fails again at the same building',
          'Assign the technician or vendor who already handled similar work there',
          'Watch whether repeat work orders decline over the following months',
        ],
      },
      {
        heading: 'Why recurring issues inflate maintenance cost',
        paragraphs: [
          'Each return visit adds labor, vendor fees, and manager follow-up. Cost tracking per building makes that spend visible in USD, so a management company can show owners and HOA boards where repeat work is driving the budget.',
          'Resident intake through WhatsApp or QR keeps the next report attached to the same building history, instead of starting a new thread with no prior context.',
        ],
      },
    ],
    faq: [
      {
        q: 'What counts as a good recurring-issue rate?',
        a: 'It depends on the portfolio and building type. The useful measure is a visible trend per building, not a universal target. BINO’s recurring issue detection is meant to make that trend visible.',
      },
      {
        q: 'Can HOA managers use this without a full facilities team?',
        a: 'Yes. Even when work goes to outside vendors, per-building history and recurring issue detection help the manager see which vendor and which system keep coming back.',
      },
      {
        q: 'Do residents have to describe the issue the same way every time?',
        a: 'No. Recurring issue detection should not depend on identical wording. The report still needs to land on the same building and the same maintenance history.',
      },
    ],
    ctaLabel: 'Book a demo',
  },
  {
    slug: 'maintenance-sla-tracking-time-to-resolution',
    title: 'Maintenance SLA Tracking and Time to Resolution for Property Managers',
    description:
      'How US property management companies and HOA managers track maintenance SLAs: time to assignment, time to resolution, and early visibility before a resident or board escalates.',
    primaryKeyword: 'maintenance SLA tracking',
    secondaryKeywords: [
      'time to resolution maintenance',
      'work order SLA',
      'property management SLA',
      'time to assignment',
    ],
    intro:
      'An SLA that only appears in a month-end report is a record of a miss. US property managers and HOA managers need to see when time to assignment or time to resolution is drifting — on the specific building, while the work order is still open.',
    sections: [
      {
        heading: 'The clocks that make up an operational maintenance SLA',
        paragraphs: [
          'Time to assignment and time to resolution are the base. Above them: whether the issue comes back, and whether a manager had to step in to get the work moving.',
          'BINO’s SLA tracking keeps those clocks on the work order and the building, so the manager does not have to rebuild the timeline from email and chat.',
        ],
      },
      {
        heading: 'Early visibility versus a month-end report',
        paragraphs: [
          'A monthly report explains what already broke. Visibility while the clock is running lets the manager assign a technician or vendor before the SLA is missed — and keep trust with residents, owners, and the HOA board.',
        ],
      },
      {
        heading: 'Why SLA tracking belongs next to building history',
        paragraphs: [
          'The same SLA target can feel different across a portfolio. A high-rise with frequent elevator calls is not the same as a small HOA common area. Per-building history shows where a property is drifting from its own recent pattern.',
          'Cost tracking sits alongside the clocks: a slow resolution that also generates repeat visits shows up as both an SLA miss and higher maintenance spend in USD.',
        ],
      },
      {
        heading: 'How resident intake affects the SLA clock',
        paragraphs: [
          'The clock starts when the resident reports the issue. WhatsApp and QR resident intake put that report into a work order with the building attached, so assignment can start without a manager retyping the complaint.',
        ],
      },
    ],
    faq: [
      {
        q: 'Can SLA targets differ by building?',
        a: 'Yes. Each building has a different profile. SLA tracking plus per-building history helps a manager see where a property is running slower than its own recent work orders.',
      },
      {
        q: 'Is time to assignment as important as time to resolution?',
        a: 'Yes. A work order that sits unassigned delays the technician or vendor before any on-site work starts. Both clocks belong in maintenance SLA tracking.',
      },
      {
        q: 'Do HOA boards need a separate SLA report?',
        a: 'Boards usually want to know whether issues were assigned and closed on time. SLA tracking on the work order gives the manager that view without reconstructing the timeline by hand.',
      },
    ],
    ctaLabel: 'Book a demo',
  },
  {
    slug: 'automated-work-order-assignment-technicians-vendors',
    title: 'Automated Work Order Assignment to Technicians and Vendors',
    description:
      'How US property management companies assign work orders to in-house technicians and outside vendors using per-building history, instead of routing every ticket through the manager.',
    primaryKeyword: 'work order assignment',
    secondaryKeywords: [
      'assign work orders to vendors',
      'technician dispatch property management',
      'automated maintenance assignment',
      'multifamily work orders',
    ],
    intro:
      'In a US multifamily or HOA portfolio, the delay is often not the repair — it is deciding who should take the work order. Automated assignment to technicians and vendors, using the building’s own history, shortens time to assignment and keeps the manager out of every routine dispatch.',
    sections: [
      {
        heading: 'Why manual assignment slows a management company',
        paragraphs: [
          'When every resident report waits for a manager to pick a technician or vendor, time to assignment stretches. Messages pile up in WhatsApp, email, and the office phone.',
          'Ticket assignment in BINO puts the work order on a technician or vendor with the building attached, so the person going on site already has the property context.',
        ],
      },
      {
        heading: 'What assignment should use besides a free-text category',
        paragraphs: [
          'A category such as “plumbing” is a start. Per-building history adds who has already worked that building, which vendor was last on that system, and whether the same issue came back after the last visit.',
        ],
        bullets: [
          'In-house technician versus outside vendor, based on the building’s prior work',
          'Recurring issue detection so a repeat call is not treated as a brand-new job',
          'SLA tracking so an unassigned work order is visible before the clock runs out',
        ],
      },
      {
        heading: 'Resident intake that feeds assignment instead of the manager’s inbox',
        paragraphs: [
          'WhatsApp and QR resident intake create a work order from the report itself. The manager reviews exceptions; routine assignment can move without retyping the resident’s message.',
          'Cost tracking then shows what that assignment path spent at the building, in USD, which matters when the same vendor keeps returning.',
        ],
      },
      {
        heading: 'Keeping the manager on the exceptions',
        paragraphs: [
          'Automated assignment is not a replacement for the manager. The goal is to handle routine work orders without a manager in the middle, and to leave the manager the expensive calls: access issues, board questions, and jobs that already failed once.',
        ],
      },
    ],
    faq: [
      {
        q: 'Can BINO assign both in-house technicians and outside vendors?',
        a: 'Yes. Ticket assignment covers technicians and vendors. Per-building history helps the manager see who has already worked that property.',
      },
      {
        q: 'What happens if the first assignee is the wrong fit?',
        a: 'The manager can reassign. SLA tracking still shows time to assignment and time to resolution, so a slow handoff is visible on that work order.',
      },
      {
        q: 'Do residents need to know which technician or vendor was assigned?',
        a: 'Residents report through WhatsApp or QR. Assignment happens on the work order inside BINO, so the resident does not have to chase the manager for a name.',
      },
    ],
    ctaLabel: 'Book a demo',
  },
]
