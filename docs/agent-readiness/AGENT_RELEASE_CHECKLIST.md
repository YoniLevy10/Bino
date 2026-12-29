# Agent release checklist

Shipping still requires the owner to say push / תדחוף. Then follow `docs/SHIP_LATEST.md`.

## Hard blockers

- [x] Live Gateway eval of the corrected prompt — [AGENT_EXTERNAL_HOLDOUT_REPORT.md](./AGENT_EXTERNAL_HOLDOUT_REPORT.md)
- [x] R25 (P0) emergency screening on every path; R26 shared-system wording
- [x] Migration 164 lock table confirmed in production
- [x] Production apply of migration `168`
- [x] Owner written approval to push
- [x] External acceptance suite rerun passed (54/54)
- promptfoo / full 200-bank live coverage was not required for this release

Scope: [AGENT_EMERGENCY_POLICY.md](./AGENT_EMERGENCY_POLICY.md).

## Before any merge

- [x] `npm run test:agent` green
- [x] `npm run test:agent:security` green
- [x] `npm run test:agent:integration` green
- [x] `npx vitest run lib/whatsapp-ai-chat/ lib/whatsapp/` still green
- [x] `npm run lint` / `npm run typecheck`
- [ ] CI `Offline agent eval suite` green
- [x] No middleware / auth / `clients` GRANT changes in the same PR
- [x] No paid actions, no Supabase preview branches

## After deploy (only if owner asked to push)

- [ ] `npm run test:bamakor-smoke`
- [ ] Vercel runtime errors: no `CLIENTS_ACTIVE_QUERY_FAILED`, no middleware 503 flood, no webhook 5xx spike
- [ ] iOS shell: `BinoIOS` on `/` redirects to login/dashboard
- [ ] `npm run ship:status`

## Continuous eval

Re-run `npm run test:agent` when changing: chat prompt, Gateway model slug, `resolveAiChatTurn`, WhatsApp dispatch, resident lookup, ticket insert, handoff/takeover, or logging redaction.

Future production bugs become anonymized regression scenarios in `lib/whatsapp-ai-eval/agent-scenarios.ts`.
