# WhatsApp AI — capabilities & resilience

Canonical map of what the Bino WhatsApp AI agent can do, how it is gated, and how it fails safely. Grounded in code under `lib/whatsapp-ai-chat/`, `lib/whatsapp/whatsapp-ai*.ts`, and `lib/whatsapp-webhook/`.

**Product intent:** better intake → faster assignment / less manager chase — not generic ticket CRUD. Policy skill: [`.cursor/skills/whatsapp-ticket-intake-flow/SKILL.md`](../.cursor/skills/whatsapp-ticket-intake-flow/SKILL.md).

**Related:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [LIB_LAYOUT.md](./LIB_LAYOUT.md) · [DOMAIN.md](./DOMAIN.md)

---

## Contents

1. [Capabilities](#1-capabilities--יכולות)
2. [Flows](#2-flows--known-vs-unknown)
3. [Gating / flags / env](#3-gating--flags--env)
4. [Failure modes + fallback](#4-failure-modes--fallback--נפילות)
5. [Logging](#5-logging)
6. [Code map](#6-code-map)
7. [Related docs / skills](#7-related-docs--skills)
8. [Gaps / caveats](#8-gaps--caveats)

---

## 1. Capabilities — יכולות

Three AI surfaces share Vercel AI Gateway (`AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN`). Gateway hard timeout: **12s** (`WHATSAPP_AI_GATEWAY_TIMEOUT_MS`).

| Surface | What it does | Gate |
|---------|--------------|------|
| **AI chat** (default-on chatbot) | Structured actions for maintenance conversation | `WHATSAPP_AI_CHAT_ENABLED` + client opt-out + optional pilot phones |
| **Unknown-resident intake** | Building search/pick → name register → ticket | `WHATSAPP_AI_ENABLED` (+ intake flag) |
| **Template rewrite** | Soften outbound template copy (Hebrew) | `WHATSAPP_AI_ENABLED` — helper exists; see [§8](#8-gaps--caveats) |

### AI chat actions (`AiChatAction`)

Server executes only these (model proposes; `resolveAiChatTurn` is source of truth):

| Action | Behavior |
|--------|----------|
| `reply` | Clarify / greet / ask for building. Vague issues: **1 clarifying question per turn**, cap **~2–3** bot turns, then open with merged history. |
| `portal_link` | Server appends real resident-portal URL (`getResidentPortalJoinUrl`). Model URLs stripped. |
| `open_ticket` | Opens only from **resident-authored** text (history + latest). Model `ticket_description` is polish, never sole source. |
| `ticket_status` | Server loads open tickets for that phone; never invents numbers/status. |
| `human_handoff` | Notifies manager (push/SMS); polite reply without phone; enters manager takeover. |

Languages: **he / en / fr** — match the **latest** resident message (not stale Hebrew history).

### Unknown-resident intake

1. Building hint → `search_query` → host `searchProjectsByBuilding`
2. 0 matches → ask street+number / QR; 1 → bind; many → numbered list + pending selection
3. If phone not an approved resident for that project → **ask name → confirm name+phone → upsert resident**
4. Then open ticket (if description already known) or ask “מה התקלה?”

### What it does **not** do

- Invent ticket numbers, statuses, buildings, worker names, phones, or URLs
- Promise arrival times / prices
- Free chat off maintenance / portal / handoff
- Location/GPS message parsing (archived — redirect template only)
- Cold WhatsApp blasts to sales leads

---

## 2. Flows — known vs unknown

Inbound orchestration: `lib/whatsapp-webhook/dispatch-inbound.ts`.

```mermaid
flowchart TD
  inbound[Inbound text] --> takeover{Manager takeover active?}
  takeover -->|yes| silence[Inbox only — no AI / templates]
  takeover -->|no| handoffEarly{Human handoff phrase?}
  handoffEarly -->|yes| mgr[handoffResidentToManager]
  handoffEarly -->|no| reg{Session awaiting name?}
  reg -->|yes| nameFlow[unknown-resident-register]
  reg -->|no| chatGate{AI chat gate on?}
  chatGate -->|yes| chat[runClientWhatsAppAiChat]
  chat -->|handled| done[Return]
  chat -->|open_ticket| ticket[Existing ticket-open path]
  chat -->|passthrough| sessionCheck{Active / known session?}
  chatGate -->|no| sessionCheck
  sessionCheck -->|no + unknown + intake on| intake[runUnknownResidentAiIntake]
  sessionCheck -->|yes| legacy[Templates / ticket create]
  intake -->|handled / open_ticket| done
  intake -->|fail| fsm[Legacy language→building FSM]
```

### Known resident (approved phone + project)

- Prefer resident’s `project_id`; never re-ask which building.
- If AI chat gate on: `runClientWhatsAppAiChat` → clarify / open / portal / status / handoff.
- Ticket description merges all resident user turns so clarifies do not drop the original issue.

### Unknown resident

1. **Intake** (`WHATSAPP_AI_INTAKE_ENABLED` / default follow `WHATSAPP_AI_ENABLED`): building search & pick.
2. **Register** (`unknown-resident-register`): `awaiting_name` → `awaiting_name_confirm` → upsert.
3. If **AI chat** is also on after a building is bound into the session, chat uses that session project so it does not re-ask building.

### Manager takeover (silence bot ~30m)

- Idle window: `MANAGER_TAKEOVER_IDLE_MS` = **30 minutes**.
- Entered when manager sends from inbox / template / media, ticket reply paths, or after `human_handoff`.
- On resident inbound: `refreshManagerTakeoverIfActive` — if active, **skip all bot automation** (AI, open/close, template prompts); inbox only.
- Refreshed on further messages while active; expires after idle silence.

---

## 3. Gating / flags / env

### Master switches

| Flag / source | Effect |
|---------------|--------|
| `WHATSAPP_AI_ENABLED=true` | Enables Gateway AI for **intake** (and rewrite helper). Requires Gateway auth. |
| `WHATSAPP_AI_INTAKE_ENABLED` | `false` → intake off (rewrite-only intent). `true` → requires `WHATSAPP_AI_ENABLED`. Unset → follows `WHATSAPP_AI_ENABLED`. |
| `WHATSAPP_AI_CHAT_ENABLED=true` | Master for **AI chat** chatbot. Independent of `WHATSAPP_AI_ENABLED`, but chat still needs Gateway auth to call the model. |
| `client_whatsapp_ai_chat.enabled` | Per-tenant flag: **missing row → ON** (inherits master). `enabled=true` → on; `enabled=false` → **off**. Unreadable row → off (fail-closed). |
| `WHATSAPP_AI_CHAT_PILOT_PHONES` | Optional comma/space allowlist of digits. **Empty / unset = all phones.** When set → **pilot-only**. |

Gate implementation: `lib/whatsapp-ai-chat/gate.ts` → `isWhatsAppAiChatEnabledForInbound`.

### Models & timeout

| Env | Role |
|-----|------|
| `AI_GATEWAY_API_KEY` / `VERCEL_OIDC_TOKEN` | Auth for Gateway |
| `WHATSAPP_AI_MODEL` | Default model slug (fallback `anthropic/claude-haiku-4.5`) |
| `WHATSAPP_AI_CHAT_MODEL` | Override for chat |
| `WHATSAPP_AI_INTAKE_MODEL` | Override for intake |
| `WHATSAPP_AI_GATEWAY_TIMEOUT_MS` | Constant **12000** in code (not env-overridable today) |

Resolver: `lib/whatsapp/whatsapp-ai-gateway.ts` (`resolveWhatsAppAiModel('rewrite' \| 'intake' \| 'chat')`).

### History window (chat + intake)

- Only WhatsApp inbox turns newer than **2 hours** (`AI_CHAT_HISTORY_MAX_AGE_MS`), then last **8** turns — avoids reopening old tickets as “history”.

---

## 4. Failure modes + fallback — נפילות

| Failure | Behavior |
|---------|----------|
| Gateway / model down (chat) | `serverFallbackAiChatDecision`: still runs `human_handoff`, `ticket_status`, and `open_ticket`/clarify when project known + resident text looks like an issue. Else **passthrough** to templates. |
| Gateway / model down (intake) | Soft host fallback: ask for building address; `resolveBuildingSearchQuery` still searches street-like resident text even if model omitted `search_query`. |
| Bad JSON from model | Logged; treated as null → same soft fallbacks. |
| Rewrite fail | Return original interpolated template (when rewrite is invoked). |
| Meta send fail | Log `phoneTail` only; still mark turn **handled** where designed so templates do **not** double-reply (intentional anti-double-send). |
| Takeover check throw | **Fail closed** — skip bot automation (prefer not interrupting a possible manager thread). |
| Inbox persist after Meta | **Awaited** persist (`outboundSource: 'ai_chat'`) so Vercel does not freeze before the mirror row (#359 class). |
| Inbound persist before AI | **Awaited** inbound mirror before chat/intake so history includes the current turn. |
| Near-duplicate ticket open | Exact-description dup check + **90s** same-phone open-ticket window before insert. |
| Chat gate / chat throw | Fall through to existing template / ticket flow. |
| Intake throw | Fall through to **legacy language→building FSM**. |
| `open_ticket` with greeting / no resident text | Coerced to `reply` — never invent a ticket from model alone. |
| Unknown phone + AI chat would open | Ask name → confirm (same as intake) before opening. |
| Model `ticket_description` invents facts | Faithfulness check — unfaithful polish dropped; resident-authored merge wins. |
| Vague issue + &lt; 3 bot turns | Clarify instead of open; after cap, open with merged description. |

Server policy over prompt trust: prefer `resolveAiChatTurn` / host search / register FSM over raw model JSON.

---

## 5. Logging

| Channel | Typical events | PII |
|---------|----------------|-----|
| `WA_AI` | rewrite / chat / intake decision failures, bad JSON | Error message truncated; **no full resident body** in these warns |
| `WEBHOOK` | gate unread, chat/intake Meta send fail, takeover, fallback used | `phoneTail` (last 4) only where needed |

Do not log full phone numbers or message bodies into `WA_AI` decision failure paths.

---

## 6. Code map

| Path | Role |
|------|------|
| `lib/whatsapp-ai-chat/gate.ts` | Chat master + client opt-out + pilot phones |
| `lib/whatsapp-ai-chat/decision.ts` | `CHAT_SYSTEM`, `resolveAiChatTurn`, `serverFallbackAiChatDecision`, `mergeResidentTicketDescription` |
| `lib/whatsapp-ai-chat/run.ts` | `runClientWhatsAppAiChat` — execute actions, history filter, Meta+persist |
| `lib/whatsapp/whatsapp-ai-gateway.ts` | Auth, model resolve, 12s timeout |
| `lib/whatsapp/whatsapp-ai.ts` | Rewrite helper, intake decide/parse, soft prompt + building search helpers |
| `lib/whatsapp-webhook/ai-unknown-resident-intake.ts` | Unknown-resident AI intake host |
| `lib/whatsapp-webhook/unknown-resident-register.ts` | Name → confirm → upsert |
| `lib/whatsapp-webhook/dispatch-inbound.ts` | Wiring: takeover → register → chat → intake → FSM |
| `lib/whatsapp/whatsapp-manager-takeover.ts` | 30m manager ownership |
| `lib/whatsapp/whatsapp-resident-handoff.ts` | `human_handoff` notify + enter takeover |

Tests (regression): `npx vitest run lib/whatsapp-ai-chat/` (+ `lib/whatsapp/whatsapp-ai-*.test.ts`).

---

## 7. Related docs / skills

| Resource | Why |
|----------|-----|
| [`.cursor/skills/whatsapp-ticket-intake-flow/SKILL.md`](../.cursor/skills/whatsapp-ticket-intake-flow/SKILL.md) | Intake policy + multilingual regression cases |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System map; WhatsApp → ticket flow |
| [LIB_LAYOUT.md](./LIB_LAYOUT.md) | `whatsapp-ai-chat/` / `whatsapp-webhook/` folders |
| `CLAUDE.md` env table | Partial WA AI env list (chat/pilot may live only here + gate.ts) |
| `docs/planning/BINO_FINANCE_ARCHITECT_RECOMMENDATIONS_HE.md` §0 | Pilot vs next-tenant chat activation notes |

---

## 8. Gaps / caveats

1. **Template rewrite is implemented but not wired** — `generateAIWhatsAppResponse` in `lib/whatsapp/whatsapp-ai.ts` has no production call sites today. Fail→original-template semantics exist; outbound send paths still use templates directly until wired.
2. **`WHATSAPP_AI_GATEWAY_TIMEOUT_MS` is a code constant (12s)**, not an env override, despite the name looking like env.
3. **`CLAUDE.md` env table** documents rewrite/intake/`WHATSAPP_AI_MODEL` but not chat master / pilot / per-route model overrides — this doc is authoritative for those.
4. **Pilot phones** — when `WHATSAPP_AI_CHAT_PILOT_PHONES` is set, chat is pilot-only; intake still follows `WHATSAPP_AI_*` intake flags separately (not phone-pilot gated in `gate.ts`).
5. **Chat vs intake independence** — chat uses `WHATSAPP_AI_CHAT_ENABLED`; intake uses `WHATSAPP_AI_ENABLED` / `WHATSAPP_AI_INTAKE_ENABLED`. Both need Gateway auth for LLM calls.
6. **Agent Testing Lab** — `/dev/whatsapp-ai-lab` + `POST /api/dev/whatsapp-ai-lab` (superadmin; disabled in production unless `WHATSAPP_AI_LAB_ENABLED=true`). Reuses production orchestration via DI. See [WHATSAPP_AI_AGENT_STABILIZATION_REPORT.md](./planning/WHATSAPP_AI_AGENT_STABILIZATION_REPORT.md).
7. **Offline eval** — `lib/whatsapp-ai-eval/` (≥50 HE/EN/FR cases scored against server policy). Real-model evals require `WHATSAPP_AI_EVAL_REAL_MODEL=true` / lab `WHATSAPP_AI_LAB_REAL_MODEL=true` and are optional.

---

*Last grounded against repo sources listed above. Prefer code + skill over this doc if they diverge.*
