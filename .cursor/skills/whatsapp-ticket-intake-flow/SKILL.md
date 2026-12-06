---
name: whatsapp-ticket-intake-flow
description: >-
  Verify and harden the WhatsApp AI ticket-open chat flow across HE/EN/FR:
  vague issues get 2–3 clarifying questions; detailed issues open immediately;
  language switches must not fall back to generic "How can I help?".
  Use when changing lib/whatsapp-ai-chat/*, WhatsApp inbound AI chat, or when
  the owner reports broken multilingual fault-report conversation.
---

# WhatsApp ticket intake flow (AI chat)

## Goal

BINO WhatsApp AI must open usable maintenance tickets: enough detail for a technician.
Not ticket CRUD polish — better intake → faster assignment / less manager chase.

## Policy (server is source of truth)

Code: `lib/whatsapp-ai-chat/decision.ts` (`CHAT_SYSTEM`, `isVagueTicketDescription`, `resolveAiChatTurn`, `mergeResidentTicketDescription`).

1. Match reply language to the **latest** resident message (not stale Hebrew history).
2. If issue is vague (no where / thin wording): ask **1 clarifying question per turn**, cap **2–3** bot turns, then open with merged history.
3. If issue is already detailed (what + where, or long clear text): `open_ticket` immediately — do not interrogate.
4. After language wipe empties a stale-language model reply, **never** emit generic "How can I help?" when the resident already described a problem.
5. Merge all resident user turns into `ticket_description` so clarifies do not drop the original issue.
6. Portal link requests stay `portal_link`; known building never re-asks which building.

## Regression cases (must stay green)

Run:

```bash
npx vitest run lib/whatsapp-ai-chat/
```

Critical scenarios in `decision-resolve.test.ts` / `decision-language.test.ts`:

| Case | Expect |
|------|--------|
| EN "There is a broken Windows" + known project after HE history wipe | EN clarify (where?), **not** "How can I help?" |
| HE "חלון שבור" | Clarify location, not immediate open |
| Detailed EN/HE with location | `open_ticket` |
| Location answer after clarify | `open_ticket` with **merged** prior issue + location |
| Resident asks for resident-area link | Portal URL from server only |

## When editing this area

1. Prefer server policy in `resolveAiChatTurn` over prompt-only trust.
2. Keep pilot gate (`WHATSAPP_AI_CHAT_PILOT_PHONES` / `gate.ts`) intact.
3. After deployable change: `npm run test:bamakor-smoke` + Vercel runtime errors window (webhook 5xx).
4. Do not mix auth/middleware or unrelated WhatsApp template PRs into intake fixes.
