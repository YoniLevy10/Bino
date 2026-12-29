# WhatsApp agent scope and emergency policy

Updated 2026-12-29. Replaces the Phase 2 emergency workflow.

BINO is exclusively a building common-area maintenance management system. It is not an emergency management or emergency dispatch system.

## Immediate emergencies

When a message describes immediate danger, the host sends one fixed limitation notice and stops. The notice:

1. Says BINO handles shared-area maintenance only and is not an emergency service.
2. Gives the relevant Israeli emergency number.
3. States that no request was opened and no one was alerted through this chat.

| Kind | Examples | Number |
|------|----------|--------|
| Gas | gas smell or leak | 102 |
| Fire | active fire, flames, smoke | 102 |
| Trapped in elevator | a person stuck inside | 102 |
| Electrical | sparks, exposed live wires, shock, water on an electrical panel | 102 or 103 from the host detector; 100 / 101 / 102 when only the model flags it |
| Medical | unconscious, not breathing | 101 |
| Security | intruder, suspicious object | 100 |
| Other | "this is an emergency", collapsing ceiling | 100 / 101 / 102 |

The agent does not create emergency tickets, raise priority for emergencies, merge them into existing tickets, hand them to a manager, alert anyone, or contact emergency services. The inbound message stays in the normal WhatsApp inbox like any other message.

## Ordinary maintenance

These remain maintenance tickets: an empty stuck elevator, leaks and flooding, power outages, the word "urgent", fire doors, extinguishers, smoke detectors, fire alarms, emergency lights and exits, and repairs after a past incident. Priority for maintenance tickets is unchanged from `main`.

## Enforcement

`lib/whatsapp-webhook/inbound-safety-gate.ts` is the single gate for free text and media captions. `dispatch-inbound.ts` runs it before handoff, media attach, status, building selection, registration, follow-up, and AI chat.

1. `lib/whatsapp/whatsapp-emergency.ts` detects known danger phrasing in Hebrew, English, and French.
2. Closed-form input passes without the model: greetings, yes/no, one- or two-digit choices, QR codes, and a few exact status and handoff commands.
3. Everything else gets one model decision. `emergency_notice` ends the turn. Otherwise every later branch reuses that decision. The host always writes the notice.
4. If the model cannot screen the message, it is held. The reply lists 100, 101, and 102, says nothing was opened or updated and no one was alerted, and offers the exact command "נציג" / "agent" / "conseiller".

- **AI off for a tenant:** the model is never called. Free text is held. This removes automatic intake for tenants that opt out.
- **Model unavailable:** one retry after a fast failure, then the message is held.
- **Carried-over text** (registration, building choice, retry) reuses the clearance stored on the inbox row for two hours. Without it, the text is screened again.
- **Retry:** a redelivered event is screened before its confirmation is sent.
- Only exact automation replies and staff expense uploads run before the model step. The host detector still runs first.
- `post-open-followup.ts` and media recovery refuse emergency content.
- `outbound-truth.ts` replaces model text claiming someone was notified or is on the way.
- Clarifying questions no longer ask about danger.
- Manager takeover: if the resident is only waiting after a handoff request, the notice is still sent. If a manager is actively chatting, the bot stays silent.

## Common areas only

`lib/whatsapp/whatsapp-maintenance-scope.ts` classifies requests.

- Private apartment repairs (kitchen, bathroom, bedroom, living room, private appliances) are declined with fixed copy.
- A shared system wins over a private location: intercom, roof, main pipe, whole building, several apartments. Hebrew matching tolerates prefixes, the definite article, gender, number, and spelling variants.
- An apartment number used as a landmark or identity ("near apartment 5", "I live in apartment 8") does not make a request private.
- After a decline, if the resident explains that a shared system is the cause, the request can proceed.
- The model may return `out_of_scope`. The host ignores that for clearly shared faults.

**Coverage exception.** Private repairs are allowed only when building management policy explicitly covers them. The only stored values of `projects.resident_portal_private_ticket_policy` are `midrag_search`, `contact_only`, and `disabled`, and none of them does. `PRIVATE_COVERAGE_POLICIES` is therefore empty and every private WhatsApp request is declined. Adding a covering policy needs owner approval and was not built.

This applies to the WhatsApp channel. The resident portal bot (`lib/resident-portal/bot.ts`) was not changed and can still record private-scope tickets.

## Limits

Phrasing outside the host detector depends on the model. Voice notes and photos without captions are not analyzed. Live results: [AGENT_EXTERNAL_HOLDOUT_REPORT.md](./AGENT_EXTERNAL_HOLDOUT_REPORT.md).
