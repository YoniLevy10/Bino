# BINO AI agent architecture

Evidence-backed map of what exists in this repository. Prefer code over this document if they diverge.

**Scope decision:** audit and harden the existing WhatsApp intake agent. Do not expand it into assignment, payments, voice, or a tool-calling loop.

**Related:** [AGENT_CAPABILITY_MATRIX.md](./AGENT_CAPABILITY_MATRIX.md) · [WHATSAPP_AI_CAPABILITIES.md](../WHATSAPP_AI_CAPABILITIES.md) · [ARCHITECTURE.md](../ARCHITECTURE.md)

---

## 1. What the “agent” actually is

BINO does **not** run an AI SDK tool loop. There is no `tools:` / function-calling surface. The production resident path is:

1. Meta webhook (`POST /api/webhook/whatsapp`) verifies signature and resolves tenant by `whatsapp_phone_number_id`.
2. Host orchestration in `lib/whatsapp-webhook/dispatch-inbound.ts`.
3. Optional **one** `generateText` call that must return JSON.
4. **Server policy** (`resolveAiChatTurn`) decides the real action.
5. Host executes allowlisted outcomes: reply, portal URL, ticket open, status, human handoff.

The model proposes. The server executes. Prompt text is **not** an authorization control.

```mermaid
flowchart TD
  inbound[InboundWhatsApp] --> takeover{ManagerTakeover}
  takeover -->|yes| inboxOnly[InboxOnly]
  takeover -->|no| handoff{HandoffPhrase}
  handoff -->|yes| mgr[NotifyManager]
  handoff -->|no| chatGate{AiChatGate}
  chatGate -->|on| model[generateTextJSON]
  model --> policy[resolveAiChatTurn]
  policy --> host[HostActions]
  host --> ticketDB[TicketInsertInDispatch]
  chatGate -->|off| templates[TemplateOrIntakeFSM]
```

OpenAI’s agent definition (LLM controls workflow + tools) is only **partially** met: the LLM proposes a structured action, but workflow control stays on the server.

---

## 2. LLM call sites

| Surface | Wired in production? | File | Model default |
|---------|----------------------|------|----------------|
| WhatsApp AI chat | Yes, gated | `lib/whatsapp-ai-chat/decision.ts` → `decideClientAiChatTurn` | `anthropic/claude-haiku-4.5` via Gateway; override `WHATSAPP_AI_CHAT_MODEL` / `WHATSAPP_AI_MODEL` |
| Unknown-resident intake | Yes, gated | `lib/whatsapp/whatsapp-ai.ts` → `decideUnknownResidentAiTurn` | same Gateway; `WHATSAPP_AI_INTAKE_MODEL` |
| Template rewrite | Helper only; **no call sites** | `generateAIWhatsAppResponse` | rewrite model |
| Expense invoice extract | If `EXPENSE_INBOX_AI_ENABLED=true` | `lib/automation/expense-reader.ts` | `anthropic/claude-haiku-5.5` or `EXPENSE_INBOX_AI_MODEL` |
| Worker maintenance-suggest refine | Yes, worker token | `app/api/worker/maintenance-suggest/route.ts` | rewrite model |
| Manager LLM ops briefing | Library exists; **API uses heuristic** `synthesizeOpsBriefing` | `lib/ops-context/llm-ops-briefing.ts` | rewrite model |

Provider: Vercel AI Gateway (`ai` package). Auth: `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN`. No direct Anthropic/OpenAI SDK keys (`lib/whatsapp/whatsapp-ai-gateway.ts`).

Timeouts:

- Chat / intake / rewrite: **12s** constant `WHATSAPP_AI_GATEWAY_TIMEOUT_MS`
- Expense: 20s
- Briefing: 10s
- Worker refine: **12s** `AbortSignal.timeout` (added in readiness hardening)

Not LLM agents: sales-lead discovery, OpsBrain demo, Financy bank REST, dashboard recommendations ranking.

---

## 3. System prompts

| Prompt | Location | Role |
|--------|----------|------|
| `CHAT_SYSTEM` | `lib/whatsapp-ai-chat/decision.ts` | Maintenance WhatsApp; HE/EN/FR; JSON actions; no invented numbers/URLs |
| Chat user prompt | `buildChatPrompt` | Latest message, history, known resident/building, JSON schema |
| `INTAKE_SYSTEM` | `lib/whatsapp/whatsapp-ai.ts` | Identify building only |
| `REWRITE_SYSTEM` | same file | Hebrew template soften (unwired) |
| Expense system | `expense-reader.ts` | Treat document as data; ignore in-document instructions |
| Worker refine | `maintenance-suggest/route.ts` | Hebrew JSON; no phone/resident name |
| Briefing | `llm-ops-briefing.ts` | Hebrew ops snapshot; no invented numbers |

Host policy stronger than prompts: `resolveAiChatTurn`, `mergeResidentTicketDescription`, `modelDescriptionIsFaithfulToResident`, `sanitizeResidentFacingAiText`, `stripModelUrls`.

---

## 4. Host “tools” (not model-callable APIs)

Chat JSON actions the **server** may execute:

| Proposed | Host behavior |
|----------|----------------|
| `reply` | Send reply; may coerce to clarify/open if the resident already described an issue |
| `portal_link` | Server appends `getResidentPortalJoinUrl`; model URLs stripped |
| `open_ticket` | Only from resident-authored text; unknown phone → name register first |
| `ticket_status` | `loadOpenTicketsStatusLines` for that phone + `client_id` |
| `human_handoff` | Only honored as handoff when policy allows; issue reports that name a manager still open/clarify |
| `emergency_notice` | Fixed limitation notice; no ticket or alert |
| `out_of_scope` | Fixed decline for private apartment repairs |

Intake JSON: `search_query`, `select_project_id`, `select_project_index`, `ticket_description`, `open_ticket`, `reply`. Host searches buildings scoped to `client_id`.

The model cannot query arbitrary tables, send payments, assign workers, or execute code.

---

## 5. Gating

Chat (`lib/whatsapp-ai-chat/gate.ts`):

- Master: `WHATSAPP_AI_CHAT_ENABLED=true`
- Tenant: missing `client_whatsapp_ai_chat` row → ON; `enabled=false` → off; unread error → off
- Optional `WHATSAPP_AI_CHAT_PILOT_PHONES`

Intake (`lib/whatsapp/whatsapp-ai.ts`):

- `WHATSAPP_AI_ENABLED=true` **and** Gateway auth
- `WHATSAPP_AI_INTAKE_ENABLED=false` disables intake

Chat gate does **not** require Gateway auth. Missing model → `serverFallbackAiChatDecision` or passthrough to templates.

---

## 6. Memory and identity

| Store | Isolation | Role |
|-------|-----------|------|
| `whatsapp_messages` / `whatsapp_conversations` | `client_id` + phone | History. Chat keeps **≤2 hours**, last **8** turns, then slices after prior “ticket opened” |
| `sessions` | `client_id` + phone | Building bind, language, register, follow-up |
| `pending_selections` | tenant + phone | Building candidate list |
| `residents` | tenant (+ project) | Known resident. Lookup without `project_id` lists up to 8 rows; binds only if exactly one. Chat asks for building address when more than one approved row exists. |
| `tickets` | tenant | Status, follow-up, recurring |
| `processed_webhooks` | `(message_id, client_id)` unique | Inbound idempotency |

There is **no** dedicated long-term AI memory table. Conversation after hours/days is intentionally dropped by the 2h window.

Webhook and AI host paths use **service role** (`getSupabaseAdmin()`). RLS does not apply. Isolation depends on `client_id` filters in application code.

---

## 7. WhatsApp, tickets, notifications

Inbound (`dispatch-inbound.ts`) order (simplified): persist → manager takeover (fail-closed) → automation replies → handoff phrases → media / audio / location branches → status / register / follow-up → AI chat → known session → unknown intake → ticket open.

Ticket open from WhatsApp is a **direct insert** in dispatch, not `createTicketShared`. Duplicate guards: exact description among last 8 open WA tickets + any open ticket from same phone in **90s**.

After open (host, not the LLM): auto-assign from project / automation ranking, recurring flags, manager notify.

Media: image/video stored and attached; caption may open a ticket. Chat model does **not** receive image bytes. Audio / location / sticker / contacts: `redirect_to_text`. Location GPS attach is archived.

Notifications: WhatsApp send/templates, SMS 019, manager push, optional email ops alerts. Resident collections use SMS/Grow, not the WhatsApp AI agent.

---

## 8. Payments, cron, async

- Resident WhatsApp AI actions do **not** create Grow/Financy charges.
- Automation may intercept “שילמתי” when `AUTOMATION_ENABLED`.
- Expense AI is invoice ingest, not resident payments.
- Crons: `whatsapp-retry`, `cleanup-webhooks`, `sla-check`, `automation` / `automation-jobs`, health. No Vercel Queues for inbound WhatsApp. Closest dead-letter: `error_logs` + cron retry, `failed_notifications`, automation job `failed`.

---

## 9. Failure handling (existing)

| Failure | Behavior |
|---------|----------|
| Gateway / bad JSON (chat) | Server fallback for handoff / status / open-or-clarify; else templates |
| Gateway down (intake) | Ask for building; street-like text still searched |
| Meta send fail on AI turn | Logged (`phoneTail`); turn still marked handled to avoid double-reply |
| Takeover check throw | Fail closed — bot silent |
| Chat throw | Fall through to templates |
| Intake throw | Legacy language→building FSM |
| Unverified “ticket opened” claim | `sanitizeResidentFacingAiText` replaces the text |

Webhook `maxDuration = 60`. One model call per turn. No unbounded agent loop.

---

## 10. Observability

- `WA_AI` warns on bad JSON / decision failure. Error truncated.
- Per-turn `ai_chat_turn` WARN logs: `runId`, `clientId`, `phoneTail`, action, outcome, fallback, latency, escalation. No message body, no full phone (`lib/whatsapp-ai-chat/run-log.ts`). Production `minLevel` is WARN, so these use WARN.
- Sentry breadcrumb `WA_AI` / `ai_chat_turn` with the same redacted fields. Token usage and a local list-price estimate are logged when `generateText` returns usage.
- `WEBHOOK` logs gate, Meta fail, fallback, blocked open claims. `phoneTail` only.
- Inbox attribution: `whatsapp_messages.outbound_source` includes `ai_chat`.

---

## 11. Existing tests (pre-suite expansion)

- Unit: `lib/whatsapp-ai-chat/*.test.ts`, intake, gateway, lab, eval
- Offline eval: `lib/whatsapp-ai-eval/` — 55 HE/EN/FR cases, **mocked** model action, scores `resolveAiChatTurn`
- Lab: `/dev/whatsapp-ai-lab`, in-memory, default not live model
- CI: lint, typecheck, Vitest (integration excluded), 3 Playwright specs, build
- No promptfoo. Live-model eval runner exists and stays gated on owner approval + USD cap.

---

## 12. Explicit non-capabilities

The resident agent cannot assign a worker, dispatch a vendor, take payment, quote price/ETA, transcribe voice, interpret fault photos, or handle emergencies. It serves shared building areas only. Emergencies and private apartment repairs get a fixed reply and no ticket; see [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md).

See [AGENT_CAPABILITY_MATRIX.md](./AGENT_CAPABILITY_MATRIX.md).
