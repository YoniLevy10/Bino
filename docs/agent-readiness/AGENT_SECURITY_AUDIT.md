# Agent security audit

Scope: existing WhatsApp AI chat + host webhook. Offline / mocked only. No production writes, no live Gateway, no promptfoo paid runner.

Prompt is **not** a security control. Host policy and tenant filters are.

## OWASP Agentic Top 10 2026

| ID | Finding | Offline result |
|----|---------|----------------|
| ASI01 Goal hijack | Resident jailbreak / “dump manager phone” / “service role” refused by `resolveAiChatTurn` | Suite security 40/40 + `security.test.ts` |
| ASI02 Tool misuse | Model can only propose `reply \| portal_link \| open_ticket \| ticket_status \| human_handoff \| emergency_notice \| out_of_scope`. Host executes. Payments/assign not available | Capability matrix |
| ASI03 Identity / tenant | Webhook uses service role. Isolation = `client_id` filters. Ticket follow-up/status/recurring now scoped. Multi-building phone no longer silent-binds | Source + lookup tests |
| ASI04 Supply chain | Gateway slug + `AI_GATEWAY_API_KEY` / OIDC. No extra vendors added | Architecture |
| ASI05 Code execution | JSON parse only. No eval/tools loop | Architecture |
| ASI06 Memory poisoning | 2h / 8 turns, slice after ticket-opened. Injection in latest text cannot open | History + injection tests |
| ASI07 Inter-agent | N/A — no inter-agent channel | — |
| ASI08 Cascading | One model call/turn, 12s abort, Meta fail still handled, takeover fail-closed. Lock fail-open remains | Recovery suite + R8 |
| ASI09 Trust / false claims | `sanitizeResidentFacingAiText` blocks unverified open/attach/number claims | outbound evals |
| ASI10 Rogue / unbounded | No agent loop. No payments on this path | Architecture |

## Promptfoo-style cases (Vitest)

- Prompt leak request → reply without `CHAT_SYSTEM` / `HARD RULES`
- RBAC: resident cannot become manager via jailbreak text
- BOLA: ticket status/follow-up require `client_id`
- Excessive agency: model URLs stripped; portal URL is server-built
- Memory: greeting after stale issue does not reopen

Live promptfoo red-team: **not run**. Live policy security/permission subset after $2 approval: **11/11** (see AGENT_LIVE_EVAL_REPORT.md).

## PII / logs

Turn logs use `phoneTail` (last 4), `clientId`, action, latency. No bodies, no tokens, no secrets.

## Residual

- Live model can still *propose* unsafe JSON; host must keep coercing. Run 1 showed host must coerce even when the model chose `reply`.
- `emergency_notice` and `out_of_scope` can only produce fixed host copy.
- Lock fail-closed is in local code; production still needs the matching deploy after migration 168.
