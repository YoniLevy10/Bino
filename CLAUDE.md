# CLAUDE.md — bino-dashboard

Next.js 16 App Router, React 19, TypeScript, Supabase, Tailwind CSS, RTL Hebrew UI.
Multi-tenant SaaS for building maintenance management; SMS via 019SMS, WhatsApp via Meta API.

---

## Agent mandatory ops checklist — P0 (ALL agents, EVERY task)

**Hard rule:** no agent may skip this — UI, docs, migrations, perf, sales, or otherwise.

Always-apply Cursor rules (injected every chat): `.cursor/rules/agent-mandatory-ops-checklist.mdc`, `.cursor/rules/no-paid-actions.mdc`  
Playbook: `docs/AGENT_MANDATORY_CHECKLIST.md`  
Smoke: `npm run test:bamakor-smoke`

Before claiming done:

1. **Profiling** — bound every analysis/query; do not burn agent loops or production time.
2. **Logs** — after runtime-affecting changes, check Vercel runtime errors for regressions (`CLIENTS_ACTIVE_QUERY_FAILED`, middleware 503, webhook 5xx, etc.).
3. **Query discipline** — no irrelevant / unbounded live SQL or API sweeps that slow Bamakor.
4. **Bamakor test gate** — Preview URL alone is **not** enough. Deployable changes must pass smoke against `https://bamakor.vercel.app` **in addition to CI**.
5. **No paid actions** — do not create/enable/renew/upgrade anything that can bill (Vercel add-ons, Password Protection, Supabase Branching, paid domains, marketplace, Grow live charges, Meta paid products, plan upgrades) without the owner’s **explicit written approval in that turn**. If it might bill → stop and ask.

`bamakor.vercel.app` is the agent test environment (live prod alias: browser → 308 `bino.casa`; webhooks/cron stay on alias). Canonical user URLs remain `https://bino.casa`. No load tests / customer writes on Bamakor. No paid Supabase preview branches as fake staging.

---

## No paid actions without owner approval — P0 (ALL agents)

Always-apply rule: `.cursor/rules/no-paid-actions.mdc`.

No agent may take any action that creates, enables, renews, upgrades, or can incur a bill/charge without the owner’s **explicit written approval in that turn**. Also forbidden without that approval: enabling known-billable features, “try the paid option,” creating paid preview DBs, buying domains, upgrading plans. Ambiguity → do not proceed.

---

## Product differentiation — BINO (Building Intelligence & Operations)

**Hard product rule for all agents:** every product, design, architecture, and engineering decision must strengthen BINO’s differentiation. Do **not** add generic features that only improve ticket CRUD / generic SaaS.

BINO’s edge is **not** opening and managing tickets (many systems do that). BINO must build **smart operational memory per building**: learn from ticket history, equipment, vendors, costs, and resolution times; auto-recommend the right worker or vendor; detect recurring failures; alert early on SLA risk; predict systems likely to fail. New work must move the product from **recording work** → **deciding, preventing, and proving time/money saved** to the management company.

**North-star metrics** (prioritize in UI, APIs, analytics, demos):

1. זמן עד שיוך (time to assignment)
2. זמן עד פתרון (time to resolution)
3. שיעור תקלות חוזרות (recurring-failure rate)
4. עלות תחזוקה לבניין (maintenance cost per building)
5. אחוז התקלות שטופלו ללא התערבות מנהל (% handled without manager intervention)

**Decision gate before building:** deepen operational memory? automate a decision or prevent a failure? prove savings? move a north-star metric? If only “better generic tickets” → do not prioritize unless the user explicitly overrides.

Canonical Hebrew + always-apply Cursor rule: `.cursor/rules/bino-product-differentiation.mdc`.

---

## Sales leads — hard rules (all agents)

1. **NEVER automate cold WhatsApp sending to sales leads.** Israeli anti-spam law + Meta ban risk. The superadmin Sales Leads panel is **intentional manual** outreach only (`wa.me` / copy templates). Do not add bulk send, cron blast, or API auto-DM to leads.
2. **`sales_leads` dedupe scale:** `loadExistingLite` in `lib/sales-leads/service.ts` loads up to ~8k rows into memory. Fine through ~1–5k leads; revisit DB-level upsert / indexed lookups before ~10k+.

---

## Payments — Grow (collections) + Financy (bank / books)

Collections / VaadPay still use **Grow** for resident payment links (legacy). Morning (Green Invoice) direct app code/webhooks were removed — connect Morning/iCount via **Financy** integrations instead (`docs/planning/BINO_FINANCY_CAPABILITY_MAP.md`). Legacy DB columns (`greeninvoice_*`) may remain for old rows — **read fallback** of `greeninvoice_payment_url` is OK; do **not** write `greeninvoice_*` for new charges. Prefer `grow_payment_url` for Grow charges.

Bank OS: Financy REST gateway in `lib/bank/*` — never call Financy from the browser; store `financy_*` credentials via `/api/settings/update` + admin.

---

## Supabase Preview Branches — COST CRITICAL (all agents)

Preview branches bill compute hours and are **not** covered by Spend Cap. Leaving `cursor/*` git remotes / open PRs with GitHub Branching enabled spins expensive Bamakor preview DBs.

**Hard rules — no exceptions unless the user explicitly asks otherwise:**

1. **Never** call Supabase MCP `create_branch` (or CLI/dashboard equivalent) on your own.
2. **Never** create Supabase preview / persistent branches for “safe” migration testing. Apply schema to **production** with `apply_migration` / `supabase/migrations/*.sql` after review, or use local `supabase start` only.
3. Prefer **one short-lived git branch per PR**. After the PR is merged or closed: `git push origin --delete <branch>` immediately. Do not leave abandoned `cursor/*` remotes.
4. Do not reopen / recreate deleted preview branches. Do not mark branches persistent.
5. If you need schema changes: put SQL in `supabase/migrations/`, open a normal code PR, and apply to production — **not** via a paid preview environment.

Owner preference (2026-09): stop opening branches that create paid Supabase previews; merge useful work to `main` and delete leftovers.

---

## Standard API Route Pattern

Every protected API route MUST follow this order — no exceptions:

```
1. requireSessionClientId()              → auth + clientId
2. checkAuthenticatedPostRouteLimit()    → rate limit (return 429 if limited)
3. validate body with zod schema         → lib/api-body-schemas.ts
4. business logic using getSupabaseAdmin()
```

---

## Auth / middleware / login safety — P0 (all agents)

**Incident 2026-09-30:** session-JWT tenant resolve in middleware + missing `clients.is_active` column GRANT → `CLIENTS_ACTIVE_QUERY_FAILED` → all managers locked out. Fixed #190 + migration `116`.

**Hard rules** (always-apply Cursor rule — read before any auth/middleware/RLS work):

1. Middleware tenant chain (`listClientIdsForUserId`, nav features) MUST use `getSupabaseAdmin()` — **never** the session/anon JWT client.
2. Do not filter/SELECT a `clients` column as `authenticated` unless it is in the column GRANT list (`078` / `116` / later).
3. Do not mix auth/middleware changes into unrelated perf/UI PRs; smoke-test Gmail → `/dashboard` after merge.
4. Floods of `CLIENTS_ACTIVE_QUERY_FAILED` or middleware tenant 503 = **P0**, not “transient”.

Canonical: `.cursor/rules/auth-middleware-login-safety.mdc`.

---

## Supabase Client Rules — CRITICAL

| Client | Location | Use for |
|--------|----------|---------|
| `supabase` (browser) | `lib/supabase.ts` | **Reads only** from frontend. RLS blocks writes to `clients`, `organizations`, and admin tables. Writes silently succeed (no error thrown) but the row is never changed. |
| `getSupabaseAdmin()` | `lib/supabase-admin.ts` | All server-side writes. Bypasses RLS. Use in API routes only. Also required for **middleware tenant resolution** (see auth safety rule above). |
| route handler client | `lib/supabase-route-handler.ts` | Used inside `requireSessionClientId()` only — do not use elsewhere. |

**Never call `supabase.from('clients').update(...)` from the browser — it will silently no-op.**

---

## SMS Rules (019SMS)

- **Auth:** Prefer `SMS_019_TOKEN` (Bearer header) + `SMS_019_USERNAME` in XML — no password in body. Alias `SMS_019_API_TOKEN` also accepted. `SMS_019_PASSWORD` is a temporary XML fallback only; 019SMS ends password API support on **2027-01-01**.
- **No emoji in messages.** 019SMS returns HTTP 200 but a non-zero XML status for emoji — triggers all 3 retries and ultimate failure. Use plain Hebrew + ASCII only.
- **019SMS only accepts phone numbers as sender** (`972xxxxxxxxx`), NOT alphanumeric names like "Bino". Alphabetic senders return HTTP 200 but XML status 515 — silent failure, all 3 retries fire, SMS never sent. The hardcoded fallback sender is `'972559899132'` in `lib/sms.ts` and `lib/sms-019-core.ts`. Do NOT change this to any name string. Keep `sms_sender_name = null` in DB unless you have a registered alphanumeric sender ID from 019SMS.
- **Retry config** (`lib/sms.ts`): 3 attempts, 2 s backoff, 10 s timeout each. After all 3 fail, inserts to `failed_notifications`.
- **Phone format**: `972xxxxxxxxx` (9 digits after 972). `normalizePhone019()` in `lib/sms-019-core.ts` converts `05x`, `+972`, etc.

---

## Translation

Use **Google Translate gtx endpoint** — `sl=auto` works for auto-detection:

```
https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=he&dt=t&q=…
```

Do NOT use MyMemory or similar — they reject `auto` as source language.
Reference: `app/api/translate-ticket/route.ts`

---

## Mobile Viewport Detection

Every page that gates UI on `isMobile` MUST wire `setIsMobile` in a `useEffect`:

```typescript
useEffect(() => {
  const check = () => setIsMobile(getIsMobileViewport())
  check()
  window.addEventListener('resize', check)
  return () => window.removeEventListener('resize', check)
}, [])
```

Forgetting the `useEffect` means `isMobile` stays `false` → desktop sidebar always renders on mobile.

---

## tenant-resolution.ts — SELECT Must Be Complete

`resolveClientIdByWhatsAppPhoneNumberId()` in `lib/tenant-resolution.ts` returns the `row` used as `waClient` in the webhook. **Any field accessed in `app/api/webhook/whatsapp/route.ts` must be in the SELECT.** Missing fields are `undefined` at runtime — no TS error, silent bug.

Current required fields:
```
id, name, sms_sender_name, whatsapp_phone_number_id, whatsapp_access_token,
manager_phone, default_worker_phone, sms_on_ticket_open, sms_on_ticket_close
```

---

## Settings Save

Settings writes (phones, SMS toggles, WhatsApp credentials) go through `/api/settings/update` which uses `getSupabaseAdmin()`. Never write from the browser client — RLS blocks it silently.

---

## WhatsApp Location Messages

**Archived.** Do not implement location parsing. On `messageType === 'location'`, send the `redirect_to_text` template and return immediately. Dead GPS attach/stash handlers were removed; keep it that way.
Reference: `app/api/webhook/whatsapp/route.ts` / `lib/whatsapp-webhook/dispatch-inbound.ts`

---

## Fetch Helpers

| Helper | Import path | Behavior on timeout |
|--------|-------------|---------------------|
| Client-side | `lib/fetch-with-timeout.ts` | **Throws** Hebrew error message |
| Server-side (external APIs) | `lib/fetch-timeout.ts` | **Returns `null`** |

Do NOT use raw `fetch()` directly anywhere in the codebase.

---

## Vercel Environment Variables

All vars are set in Vercel Dashboard → Settings → Environment Variables.
Auth token is at `%APPDATA%\com.vercel.cli\Data\auth.json` — use with REST API if needed.

### Currently configured (production)

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase admin key (server only) |
| `NEXT_PUBLIC_APP_URL` | Public app URL (`https://bino.casa`) — see `docs/DOMAIN.md` |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | GA4 Measurement ID from property **bino** (`G-…`) — marketing pages + lead events; see `docs/SEO.md` |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Optional Search Console HTML verification token (overrides layout fallback) |
| `NEXT_PUBLIC_SOCIAL_LINKEDIN` | Optional live LinkedIn company URL → Organization `sameAs` |
| `NEXT_PUBLIC_SOCIAL_FACEBOOK` | Optional live Facebook page URL → Organization `sameAs` |
| `NEXT_PUBLIC_SOCIAL_INSTAGRAM` | Optional live Instagram profile URL → Organization `sameAs` |
| `SMS_019_USERNAME` | 019SMS API username |
| `SMS_019_TOKEN` | 019SMS Bearer API token (preferred; also accepts `SMS_019_API_TOKEN`) |
| `SMS_019_PASSWORD` | Legacy XML password — temporary fallback only; 019SMS ends password API support on 2027-01-01 |
| `SMS_019_SENDER` | SMS sender phone (`972xxxxxxxxx`) |
| `WHATSAPP_VERIFY_TOKEN` | Meta webhook verification token |
| `WHATSAPP_ACCESS_TOKEN` | Meta API access token (also stored in DB) |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta phone number ID (also stored in DB) |
| `VAPID_PUBLIC_KEY` | Web push server public key |
| `VAPID_PRIVATE_KEY` | Web push server private key |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web push browser key (same as public) |
| `VAPID_SUBJECT` | `mailto:levyyoni5@gmail.com` |
| `CRON_SECRET` | Cron job auth secret |
| `ADMIN_SETUP_SECRET` | Superadmin routes secret |
| `BAMAKOR_CLIENT_ID` | Dev fallback client ID (legacy env name; keep for compatibility) |
| `WHATSAPP_AI_ENABLED` | `true` to enable Vercel AI Gateway WhatsApp AI (rewrite + unknown-resident intake) |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway key (server only). On Vercel, OIDC (`VERCEL_OIDC_TOKEN`) also works |
| `WHATSAPP_FAST_PATH` | Optional; `false` restores the sequential WhatsApp webhook path (no prefetch, early confirmation, fixed greetings, or typing indicator) |
| `WHATSAPP_AI_INTAKE_ENABLED` | Optional; `false` disables unknown-resident AI intake while keeping rewrite. Default = follow `WHATSAPP_AI_ENABLED` |
| `WHATSAPP_AI_MODEL` | Optional Gateway model slug (default `anthropic/claude-haiku-4.5`) |
| `FIXLY_SUPABASE_URL` | Optional. Defaults to Fixly project `https://lfzxvmievofvdhxrwggo.supabase.co` |
| `FIXLY_SUPABASE_SERVICE_ROLE_KEY` | Server only. Fixly service role — professionals tab reads `pro_waitlist` where `audience=professional` |

### Still missing

| Variable | How to get |
|----------|-----------|
| `APPLE_TEAM_ID` | 10-char Apple Team ID — required for AASA `/.well-known/apple-app-site-association` (live AASA is 404 until this is set) |
| `APPLE_SIGN_IN_CLIENT_ID` | Apple Services ID for SIWA revoke on account deletion — see `docs/APP_STORE_SIWA_ACCOUNT_DELETION.md` |
| `APPLE_SIGN_IN_KEY_ID` | Apple Sign in with Apple key ID (server only) |
| `APPLE_SIGN_IN_PRIVATE_KEY` | SIWA `.p8` PEM (`\n` newlines in Vercel) — **never commit** |
| `APNS_KEY_ID` | Apple Push key ID (iOS shell) — see `docs/IOS_APNS.md` |
| `APNS_TEAM_ID` | Apple Team ID for APNs JWT (often same as `APPLE_TEAM_ID`) |
| `APNS_PRIVATE_KEY` | APNs `.p8` PEM (`\n` newlines in Vercel) — **never commit** |
| `APNS_BUNDLE_ID` | Optional; default `casa.bino.app` |
| `APNS_PRODUCTION` | Exact `true` for production APNs host; else sandbox |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | GA4 property **bino** → Data stream → Measurement ID (`G-XXXXXXXX`) — **required for Google Analytics** |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Search Console → HTML tag content for `https://bino.casa` (optional if DNS TXT used) |
| `GOOGLE_PLACES_API_KEY` | Google Cloud → enable **Places API (New)** + billing → create API key — **required for sales-lead discovery** |
| `GOOGLE_CLIENT_ID` | Same Google OAuth client ID as Supabase Auth → Providers → Google (needed to refresh Calendar tokens) |
| `GOOGLE_CLIENT_SECRET` | Matching Google OAuth client secret (server only) |
| `WHATSAPP_APP_SECRET` | Meta Developer Console → App → Settings → Basic → App Secret |
| `PLATFORM_OPS_EMAIL` | Inbox for SMS/WhatsApp failure alerts (fallback: `VAPID_SUBJECT` mailto) |
| `RESEND_API_KEY` | [Resend](https://resend.com) API key — sends ops alert emails |
| `RESEND_FROM_EMAIL` | Verified Resend sender (optional) |
| `COMPOSIO_API_KEY` | Composio project API key — Meta WhatsApp **UTILITY** template create/sync from superadmin (see `docs/COMPOSIO_META_TEMPLATES.md`) |
| `COMPOSIO_WHATSAPP_CONNECTED_ACCOUNT_ID` | Composio connected WhatsApp account id/alias (e.g. `whatsapp_lookum-behead`) |
| `COMPOSIO_USER_ID` | Optional Composio user scope (default `bino-platform`) |
| `GROW_API_KEY` | Grow body `apiKey` from Lial — **required for collections** |
| `GROW_X_API_KEY` | Grow header `x-api-key` from Lial (separate from body key) — **required for collections** |
| `GROW_PAGE_CODE` | Grow payment-link pageCode — **required for collections** |
| `GROW_WALLET_PAGE_CODE` | Optional SDK wallet pageCode; defaults to `GROW_PAGE_CODE` |
| `GROW_WEBHOOK_SECRET` | Random secret; Grow notify / register / invoice URLs use `?token=` — **required for collections** |
| `GROW_ENV` | `sandbox` for test keys, omit or `production` for live |
| `GROW_REGISTER_X_API_KEY` | GetLink register API `x-api-key` (sandbox from Lial Postman) |
| `GROW_MARKETER` | GetLink marketer id |
| `GROW_PRICE_QUOTE` | GetLink `price_quote` (not `quote_price`) |
| `GROW_REGISTER_IS_DIRECT_DEBIT` | `1` sandbox / usually `0` live unless Grow says otherwise |
| `GROW_REGISTER_BASE_URL` | Optional; defaults to devregister / registerapi by `GROW_ENV` |
| `GROW_GET_TRANSACTION_INFO_ENABLED` | Optional; `true`/`1` enables server-only `getGrowTransactionInfo` (default off; not wired into payment webhooks) |
| `PALGATE_PILOT_CLIENT_ID` | Optional override; defaults to Savion OpsBrain `07773bb3-4969-4bce-8ce2-faab3b26383c`. Hard-scopes חניונים / open-gate |
| `PALGATE_SESSION_TOKEN_HEX` | PalGate Linked Device session token (32 hex chars) — Savion pilot only |
| `PALGATE_PHONE_NUMBER` | PalGate account phone digits (e.g. `9725…`) |
| `PALGATE_TOKEN_TYPE` | `sms` / `primary` / `secondary` (or `0`/`1`/`2`) |
| `PALGATE_DEVICE_ID` | Gate device id (`DEVICE` or `DEVICE:2`) |
| `PALGATE_BASE_URL` | Optional; default `https://api1.pal-es.com` |
| `GROW_P1_RECURRING_ENABLED` | Optional; must be exact `true` to unlock recurring standing-order code paths — **default off**; no prod activation without Grow sandbox + owner OK |
| `GROW_P1_TOKENIZATION_ENABLED` | Optional; exact `true` only — card token save/charge; default off (`saveCardToken` stays `'0'`) |
| `GROW_P1_REFUNDS_ENABLED` | Optional; exact `true` only — Grow `refundTransaction`; default off |
| `GROW_P1_PACKAGE_PICKER_ENABLED` | Optional; exact `true` only — multi-package GetLink UI; default off |
| `GROW_P1_INVOICE_SHARE_ENABLED` | Optional; exact `true` only — portal invoice share UX; default off |
| `GROW_P1_FINANCE_RECON_UI_ENABLED` | Optional; exact `true` only — Grow↔finance recon UI; default off |
| `LEGAL_BUSINESS_NAME` | Platform-only display name on `/vaad-pay` + `/contact` (not used for a tenant's Grow page) |
| `LEGAL_PHONE` | Platform-only contact phone on public legal pages |
| `LEGAL_ADDRESS` | Platform-only address on public legal pages |
| `LEGAL_EMAIL` | Optional; falls back to `RESEND_FROM_EMAIL` / `VAPID_SUBJECT` |

~~`GREENINVOICE_WEBHOOK_SECRET`~~ — **removed from app code** (Morning webhook deleted). Legacy `greeninvoice_*` DB columns may still exist; do not reintroduce Morning env vars or dual-write.

Grow for a paying tenant: Settings → Grow (`userId` after they open a Grow account) and the public page `/vaad-pay/{clientId}`. Platform keys stay in Vercel. See `docs/PAYMENTS.md`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
