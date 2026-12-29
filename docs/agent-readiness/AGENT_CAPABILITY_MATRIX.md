# BINO AI capability matrix

Grounded in repository code. Status: **implemented**, **partial**, **unwired**, or **missing**.

Authorization on the WhatsApp path is **inbound phone + tenant resolved from Meta `phone_number_id`**, then service-role queries. There is no resident JWT on this path.

| Capability | Status | Where | Who | Reads | Writes | Failure | Tests |
|------------|--------|-------|-----|-------|--------|---------|-------|
| WhatsApp AI chat (JSON turn) | implemented | `lib/whatsapp-ai-chat/*`, dispatch | Resident inbound if chat gate on | residents, projects, sessions, whatsapp_messages, tickets, clients, client_whatsapp_ai_chat | whatsapp_messages, sessions, language; ticket insert later in dispatch | model null → fallback/passthrough; chat throw → templates | `lib/whatsapp-ai-chat/*.test.ts`, eval, lab |
| Server policy `resolveAiChatTurn` | implemented | `decision.ts` | Host only | latest text, history, project, portal URL | none (pure) | coerces unsafe model actions | decision-resolve, language, eval |
| Unknown-resident AI intake | implemented | `whatsapp-ai.ts`, `ai-unknown-resident-intake.ts` | Unknown phone, intake flag | pending_selections, history, projects, residents | sessions, pending_selections, language, outbound WA | model null → ask building; throw → legacy FSM | `whatsapp-ai-intake.test.ts` |
| Name register FSM | implemented | `unknown-resident-register.ts` | After building bind | session register state | resident upsert | invalid name re-asks | `unknown-resident-register.test.ts` |
| Ticket open from WhatsApp | implemented | `dispatch-inbound.ts` | After host `open_ticket` | session, project, duplicates | tickets insert, notify | duplicate → existing number; insert fail logged | flow-ticket, webhook tests |
| Vague → clarify (cap ~3) | implemented | `isVagueTicketDescription` + policy | Chat | history bot turns | none until open | after cap, open merged text | skill + decision tests |
| Merge resident turns into description | implemented | `mergeResidentTicketDescription` | Chat / intake | resident user turns | ticket description | empty parts → do not open | decision tests |
| Faithful model polish | implemented | `modelDescriptionIsFaithfulToResident` | Chat | resident parts | none | unfaithful polish dropped | invent-guard eval cases |
| Portal link | implemented | policy + `getResidentPortalJoinUrl` | Known project | project id | outbound text | unknown building → ask address | run tests |
| Ticket status | implemented | `whatsapp-ticket-status-reply.ts` | Same phone + tenant | open tickets limit 5 | outbound text | empty list → no-open copy | intent/status tests |
| Human handoff | implemented | `whatsapp-resident-handoff.ts` | Phrase or policy | manager phone | takeover, push, SMS, outbound | notify fail logged | handoff tests |
| Manager takeover silence | implemented | `whatsapp-manager-takeover.ts` | 30 min idle | conversation takeover cols | bot skipped | check error → fail closed | takeover tests |
| Language HE/EN/FR | implemented | detect + bilingual templates | Chat/intake | latest message script | resident language | wrong-language model reply dropped | language tests |
| Image/video attach | implemented | `inbound-media.ts` | Inbound media | media id, session/ticket | storage + attachments | fail template; vague caption asks text | media caption tests |
| Audio transcription | missing | dispatch redirects | — | — | — | `redirect_to_text` | — |
| Location/GPS intake | missing (archived) | dispatch redirects | — | parser still fills lat/lng unused | — | `redirect_to_text` | CLAUDE.md rule |
| Fault photo to chat model | missing | — | — | images stored, not sent to chat LLM | — | — | — |
| Duplicate ticket guard | partial | `flow-ticket.ts` 90s + exact desc | Dispatch | open tickets | none if dup | WA duplicate template | flow-ticket tests |
| WhatsApp insert idempotency key | implemented locally | `wa_inbound_message_id` + migration 168 | Dispatch | tickets by client+inbound id | ticket row | confirmation fail → 503 retry; **prod schema not migrated** | `wa-ticket-idempotency.test.ts` |
| Webhook message dedupe | implemented | `processed_webhooks` unique | Meta retries | — | insert/delete on fail | duplicate skip; process fail → 503 retry | webhook post tests |
| Per-phone inbound lock | implemented | `inbound-phone-lock.ts` | Webhook | lock row | upsert lock | fail closed; webhook 503 so Meta retries | `inbound-phone-lock.test.ts` |
| Auto-assign worker | implemented (host, not LLM) | `autoAssignTicketFromProject` / automation | After ticket open | project assigned_worker_id | ticket ASSIGNED | notify fail separate | assign tests |
| Worker/vendor LLM recommend | missing | rule-based `suggest-worker` / `rankVendors` | Manager UI | ticket history | none | — | recommendation tests |
| Recurring flag | implemented (host) | `mark-building-recurring`, `predictive-alerts` | After open | recent tickets | `is_recurring` | update fail logged | automation tests |
| Ticket classify category | missing | heuristics only (`issueFamilyId`) | — | description | — | — | sanitize tests |
| First-class reopen | missing | legacy DB `REOPENED`; app enum omits it | Manager update | tickets | status | — | — |
| Emergency limitation notice | implemented locally | `whatsapp-emergency.ts` | Chat + dispatch | resident text | none | fixed notice with emergency number; no ticket or alert | `whatsapp-emergency.test.ts` |
| Common-area scope check | implemented locally | `whatsapp-maintenance-scope.ts` | Chat + dispatch | resident text | none | declines private apartment repairs | `whatsapp-maintenance-scope.test.ts` |
| Template rewrite LLM | unwired | `generateAIWhatsAppResponse` | — | — | — | fail → original template | none in production path |
| Expense invoice AI | implemented, flagged | `expense-reader.ts` | Manager automation | document bytes | quota + inbox via caller | AI fail → heuristic | automation flag/quota tests |
| Worker maintenance-suggest LLM | implemented | worker API | Worker token | last 40 assigned tickets | none | AI fail → heuristic draft | heuristic unit tests |
| LLM ops briefing | unwired in API | `llm-ops-briefing.ts` | — | snapshot | — | fail → heuristic | briefing tests |
| Payments on WA agent | missing | Grow/Financy separate | — | — | — | — | payment tests elsewhere |
| Lab simulator | implemented | `lib/whatsapp-ai-lab` | Superadmin / non-prod | in-memory | none | canned decisions | lab tests |
| Offline policy eval | implemented | `lib/whatsapp-ai-eval` | CI/local | 55 + 200 scenarios | none | mocked model | `npm run test:agent` |
| Live model eval | implemented locally | `run-live-eval.ts` + `test:agent:model` | Owner-approved spend | 109 policy scenarios | none | refuses unless `LIVE_EVAL_OWNER_APPROVED=1` and cap ≤ $2 | `agent-live-eval-results.json` |
| Agent run tracing (run id / latency / action) | partial | `lib/whatsapp-ai-chat/run-log.ts` | Host | redacted turn fields | Sentry breadcrumb | usage logged from `generateText`; cost is estimate | `run-log.test.ts` |
| Sales leads “agent” | not LLM | `lib/sales-leads` | Superadmin | Places/OSM | sales_leads | — | sales tests |
| Dashboard manager chat | missing | no chat API | — | — | — | — | — |

## Missing vs a digital building-management employee

These are **out of scope** for this program (owner: do not expand the agent role). They remain product gaps:

- Assign / tell the resident who is coming (beyond status if already assigned)
- Choose vendor, request quotes
- Payments / vaad balances on WhatsApp
- Emergency tickets, escalation, or dispatch (out of product scope)
- Private apartment maintenance
- Read photos / voice
- Schedule visits
- Cross-session operational memory in the model (history is 2h, this phone)
- Manager dashboard copilot

## Host post-open (not the LLM)

After `open_ticket`, dispatch creates the ticket, may auto-assign, flags recurring issues, and notifies manager/workers. Assignment quality is a host automation concern, not a chat-tool concern.
