# WhatsApp AI Agent Stabilization Report

Branch: `fix/whatsapp-ai-agent-stabilize`  
Date: 2026-12-16  
Scope: inspect → baseline → audit → tests → Testing Lab → eval → P0/P1 fixes → docs.  
**Not claiming production readiness** without rollout checklist + owner enable.

---

## 1) Verified capabilities matrix

| Capability | Status | Evidence |
|------------|--------|----------|
| AI chat actions (reply / portal / open / status / handoff) | Verified | `decision.ts` + `run.ts` |
| Vague → clarify (cap ~3) then open with merge | Verified | skill + `resolveAiChatTurn` |
| Language match latest message (he/en/fr) | Verified (+ FR improved) | `detectResidentLangFromText` |
| Unknown-resident intake + name register | Verified | intake + `unknown-resident-register` |
| AI chat no longer skips name register | **Fixed** | `run.ts` before `open_ticket` |
| Manager takeover silence (~30m) | Verified | `whatsapp-manager-takeover` |
| Takeover check fail → bot silent | **Fixed** (fail-closed) | `dispatch-inbound.ts` |
| Gateway 12s timeout + serverFallback | Verified | `#331/#332` + tests |
| Per-tenant chat gate | **Default-on** (owner): no row → on; `enabled=false` opts out | `gate.ts` |
| Pilot phone allowlist | Verified | `gate.ts` |
| History 2h / last 8 + topic split after ticket-opened | **Improved** | `filterAiChatHistoryMessages` |
| Model invent guard on ticket description | **Fixed** | `modelDescriptionIsFaithfulToResident` |
| Priority from merged description | **Fixed** | dispatch uses merge+latest |
| Meta fail still “handled” (anti double-reply) | Intentional | logged as Meta fail |
| Template rewrite helper | Exists, **not wired** | gap unchanged |
| Testing Lab | **Added** | `/dev/whatsapp-ai-lab` |
| Offline eval ≥50 HE/EN/FR | **Added** | `lib/whatsapp-ai-eval/` |

---

## 2) Confirmed bugs + root causes

| # | Claim | Verdict | Severity | Root cause |
|---|-------|---------|----------|------------|
| 1 | AI chat bypasses unknown-resident registration | **Confirmed** | P0 | Chat could bind building + `open_ticket` without name FSM |
| 2 | AI on without tenant config row | **Kept** (owner: default-on) | — | Missing row inherits master; only `enabled=false` opts out |
| 3 | History mixes unrelated issues | **Partial** | P1 | 2h window kept prior issues; no topic cut |
| 4 | Failed Meta marked handled | **Confirmed (intentional)** | P2 | Avoid template double-reply; logging improved |
| 5 | Incorrect FR/EN detection | **Partial** | P1 | Unaccented FR often → `en` |
| 6 | Bot replies when takeover check fails | **Confirmed** | P0 | Catch continued normal flow |
| 7 | Duplicate tickets on retries | **Partial → mitigated** | P1 | Id dedupe strong; wired `findOpenTicketForReporterInWindow` (90s) before insert |
| 8 | AI invents facts in description | **Confirmed** | P0 | Model polish unshifted into merge |
| 9 | Inbound persistence race | **Confirmed → fixed** | P1 | Inbound `persistWhatsAppMessage` now **awaited** before AI/history (was fire-and-forget) |
| 10 | Priority from earlier turn ignored | **Confirmed** | P1 | Priority only from latest `textBody` |
| — | Location follow-up dropped from merge | **Confirmed** | P1 | Address guard rejected “קומה 3…” |
| — | EN status questions not detected | **Confirmed** | P1 | `isStatusQuestion` HE-only |

---

## 3) Implemented fixes

1. **P0** Unknown resident: AI chat starts name registration instead of opening.
2. **P0** Takeover DB/check errors → fail-closed (no bot).
3. **P0** Faithful model description only; inventing polish dropped.
4. **P1** Tenant chat **default-on** when master env is set: missing row → on; `enabled=false` opts out (owner rejected breaking opt-in-only).
5. **P1** History sliced after prior “ticket opened” bot confirmation.
6. **P1** Ticket priority from merged AI/register description + latest text.
7. **P1** Location follow-ups merge into ticket description.
8. **P1** EN/FR status question detection.
9. **P1** Stronger FR detection + location hints (`etage`, `entree`, `interphone`).
10. **P1** `דחופה` maps to URGENT priority.
11. Testing Lab + offline eval framework + regression tests.
12. **Follow-up from [Audit](e4b3a55a-2dbc-4766-a2fa-c3efae5e2f58):** await inbound persist; 90s reporter open-ticket window; migration `161` comment aligns default-on with `gate.ts`.

---

## 4) Before / after test results

| Suite | Before (baseline) | After |
|-------|-------------------|-------|
| `lib/whatsapp-ai-chat/` + related WA AI | **78 passed** | See below |
| Stabilization + lab + eval (targeted) | n/a | **48 passed** (`whatsapp-ai-chat` + lab + eval packs) |
| Offline eval dataset | n/a | **55/55 (100%)** server-policy scoring |
| Lab scenarios | n/a | **All predefined scenarios PASS** |

Baseline command (pre-fix):

```bash
npx vitest run lib/whatsapp-ai-chat/ lib/whatsapp/whatsapp-ai \
  lib/whatsapp/whatsapp-manager-takeover lib/whatsapp/whatsapp-resident-handoff \
  lib/whatsapp-webhook/unknown-resident-register lib/whatsapp/whatsapp-webhook-dedupe
# → 11 files, 78 tests passed
```

After:

```bash
npx vitest run lib/whatsapp-ai-chat/ lib/whatsapp-ai-lab/ lib/whatsapp-ai-eval/
# → 7 files, 48 tests passed
```

Eval actuals (honest — **offline server policy**, not live LLM):

| Metric | Proposed target | Actual |
|--------|-----------------|--------|
| Overall pass rate | 90% | **100% (55/55)** |
| HE | 85% | **20/20** |
| EN | 85% | **20/20** |
| FR | 85% | **15/15** |

Live-model eval: **not run** (gated; no Gateway calls in CI).

---

## 5) Agent Testing Lab instructions

1. Local/dev (or `WHATSAPP_AI_LAB_ENABLED=true` in non-default envs).
2. Sign in as **superadmin**.
3. Open `/dev/whatsapp-ai-lab`.
4. Configure known/unknown, language, building known, simulate AI/Meta failure.
5. Multi-turn chat; inspect model decision / server result / tickets / register state.
6. **Run scenarios** for expected vs actual; **Copy export JSON**.
7. API: `GET/POST /api/dev/whatsapp-ai-lab` (same auth + disable rules).
8. Real model: only if `WHATSAPP_AI_LAB_REAL_MODEL=true` (optional).

Code: `lib/whatsapp-ai-lab/*`, `app/dev/whatsapp-ai-lab/page.tsx`, `app/api/dev/whatsapp-ai-lab/route.ts`.

---

## 6) Remaining risks

- Gate remains default-on (`no row` → chat on when master env is set); use `enabled=false` or pilot phones to limit blast radius.
- FR without markers can still look like EN.
- Meta fail → handled is correct for anti-double-send but residents may see silence.
- Fail-closed takeover may drop automation during transient DB errors.
- No live-model eval / no production shadow traffic in this PR.
- Template rewrite still unwired.
- Concurrent different Meta message IDs can still race ticket insert (DB dup helpers mitigate).

---

## 7) Files changed (high level)

- `lib/whatsapp-ai-chat/{gate,decision,run}.ts` + tests
- `lib/whatsapp-webhook/dispatch-inbound.ts`
- `lib/whatsapp/whatsapp-intent.ts`
- `lib/whatsapp-ai-lab/*` (new)
- `lib/whatsapp-ai-eval/*` (new)
- `app/dev/whatsapp-ai-lab/page.tsx` (new)
- `app/api/dev/whatsapp-ai-lab/route.ts` (new)
- `docs/WHATSAPP_AI_CAPABILITIES.md`, `docs/ARCHITECTURE.md`, `docs/LIB_LAYOUT.md`
- This report

---

## 8) Production rollout checklist

- [ ] Confirm whether global `WHATSAPP_AI_CHAT_ENABLED` should stay as-is (this PR does not flip it)
- [ ] Optional: set `enabled=false` on tenants that must stay off; otherwise missing row = on
- [ ] Set `WHATSAPP_AI_CHAT_PILOT_PHONES` during pilot to limit phones
- [ ] Gateway auth present (`AI_GATEWAY_API_KEY` / OIDC) — do not print secrets
- [ ] Bamakor smoke after deploy: `npm run test:bamakor-smoke`
- [ ] Vercel runtime errors window: no webhook 5xx / `CLIENTS_ACTIVE_QUERY_FAILED`
- [ ] Manual Gmail → dashboard smoke if any middleware touched (**this PR: no**)
- [ ] Lab remains off in production unless explicitly enabled
- [ ] Do **not** send real resident messages as a test

---

## 9) Tasks requiring Yoni

1. Approve merge when CI + Vercel green.
2. Confirm pilot scope via `WHATSAPP_AI_CHAT_PILOT_PHONES` and/or per-tenant `enabled=false` opt-outs (default-on when master env is set).
3. Confirm env flags for pilot (`WHATSAPP_AI_CHAT_ENABLED`, pilot phones).
4. Optional: authorize live-model eval run / lab real-model flag.
5. Optional: wire template rewrite later (out of scope).

---

## Ops checklist notes

- Profiling: bounded vitest + offline eval only; no prod load / no customer writes.
- Paid actions: none.
- Bamakor smoke: run after deployable PR is on Vercel (pre-merge local verification below).
- Logs: N/A until deploy; post-deploy required.
