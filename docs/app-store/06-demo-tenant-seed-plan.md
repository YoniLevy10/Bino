# BINO-75 — App Review demo tenant seed plan

**Parent:** BINO-70 / BINO-65 · Track D  
**Goal:** Dedicated **synthetic Hebrew** tenant for App Store Review — rich enough that reviewers never see empty multi-tenant UI.  
**Hard rules:** No real resident/manager PII · No Bamakor customer rows · No paid actions · No writes to customer tenants “for testing”  
**Related:** [05-app-review-notes-template.md](./05-app-review-notes-template.md) · [07-screenshot-capture-checklist.md](./07-screenshot-capture-checklist.md) · [OPSBRAIN_DEMO.md](../OPSBRAIN_DEMO.md) · [CLIENT_LAUNCH.md](../CLIENT_LAUNCH.md) · [SHIP_LATEST.md](../SHIP_LATEST.md) · `scripts/seed-opsbrain-chaim-bajayo-demo.sql`

---

## 1) Decision: dedicated client — do **not** reuse OpsBrain for Review

| Tenant | UUID (today) | Use |
|--------|--------------|-----|
| **OpsBrain** (sales) | `07773bb3-4969-4bce-8ce2-faab3b26383c` | Re-skin for sales calls — **keep separate** |
| **BINO App Review** (new) | *allocate on create* | Apple Review + screenshot capture only |

Why separate: sales re-skins OpsBrain frequently; Review needs a **stable** brand (“BINO App Review”), fixed password login, and zero risk of swapping prospect branding mid-review.

**Owner unlock required:** Yoni approves creating this synthetic client in production Supabase (config/data only — not a paid product). There is no `OWNER_UNLOCKS_CHECKLIST.md` on this branch — the owner action list is §8 below. Agents must **not** create the tenant, run seed SQL, or write production data from this pack.

---

## 2) Target demo inventory (minimum for Guideline 2.1)

| Artifact | Minimum | Notes |
|----------|---------|--------|
| Organization + client | 1 | Name HE: `BINO App Review` · slug e.g. `app-review` |
| Buildings (`projects`) | 3 | Hebrew names + fake Tel Aviv–style addresses |
| Residents | ≥6 | Synthetic names + **demo-safe phones only** |
| Workers | ≥2 | One for assign demos; optional worker token link for field frame |
| Tickets | ≥8 | Mix `NEW` / `ASSIGNED` / `IN_PROGRESS` / `CLOSED`; ≥1 with photo attach if storage allows |
| Recurring signal | ≥1 pair | Same building + similar description (elevator / leak) days apart |
| SLA-ish open | ≥1 | `URGENT` or old `NEW` past soft SLA |
| Collections | ≥2 charges | 1 unpaid-style + 1 paid-style (demo amounts; no live Grow charge required for Review screenshots) |
| Manager auth user | 1 | Email+password; `organization_users.role = admin` |
| Worker token link | Optional 1 | `/worker?token=…` — workers do **not** use email/password |

**Do not seed:** real Bamakor phones, real addresses of customers, production Grow live charges against real cards, Meta phone numbers belonging to live tenants.

---

## 3) Phone / PII policy (synthetic only)

Use the repo’s demo-safe range pattern (`lib/building-governance/auto-notify-gate.ts`):

| Kind | Pattern | Example |
|------|---------|---------|
| Demo-safe | `0500000xxx` → `972500000xxx` | `0500000101` |
| Seed script style (OpsBrain) | Fake `050999xxxx` / `0527…` sequences | OK if clearly non-customer |
| Forbidden | Real Israeli mobile of residents/managers | Never |

Names: invented Hebrew (e.g. `דייר בדיקה א׳`, `יוסי תחזוקה דמו`). Building names: `מגדל דמו א׳`, `רחוב הדגמה 12` — not real portfolio names.

---

## 4) Recommended create path (admin patterns)

Prefer **Superadmin launch wizard** for the client shell, then **SQL seed** for volume data (same pattern as OpsBrain).

### Step A — Create empty client (UI)

1. Sign in as platform superadmin → `/superadmin` → **+ לקוח חדש** / launch wizard (`docs/CLIENT_LAUNCH.md`).  
2. Identity:
   - Name / display: `BINO App Review`
   - Plan: enough buildings for 3+ projects (e.g. pro)
   - Manager email: dedicated Review mailbox (placeholder in Notes)
3. Skip live WhatsApp/019/Grow production binding if not needed for Review screenshots; collections can be **DB-only demo rows**.  
4. Record: `client_id`, `organization_id` → paste into seed SQL header.  
5. Activate with tickets-hub nav seed if offered (`seedTicketsHubNav`) so manager sees ops IA.

### Step B — Auth user (service role pattern)

Mirror `scripts/ensure-opsbrain-demo-user.ts`:

1. `auth.admin.createUser` / `updateUserById` with `email_confirm: true`.  
2. Upsert `organization_users` (`organization_id`, `user_id`, `role: 'admin'`).  
3. Keep mailbox **single-tenant** (delete other `organization_users` for that user).  
4. Env sketch (local only — never commit password):

```bash
APP_REVIEW_CLIENT_ID=<uuid>
APP_REVIEW_LOGIN_EMAIL=app-review@…   # placeholder domain you control
APP_REVIEW_LOGIN_PASSWORD='…'         # password manager + ASC only
```

Optional: copy script to `scripts/ensure-app-review-demo-user.ts` later (eng); for first Review, running a one-off `tsx` clone of the OpsBrain helper is enough.

### Step C — Data seed SQL (outline)

Create `scripts/seed-app-review-demo.sql` (or run once in Supabase SQL editor) modeled on `scripts/seed-opsbrain-chaim-bajayo-demo.sql`:

```sql
-- BINO App Review — synthetic seed (SAFE TO RE-RUN for this client only)
-- REPLACE these UUIDs after Step A:
--   client_id:        '‹APP_REVIEW_CLIENT_ID›'
--   organization_id:  '‹APP_REVIEW_ORG_ID›'
--
-- NEVER point this script at Bamakor / customer client_ids.

BEGIN;

-- 1) Wipe prior demo rows for THIS client only (order matters for FKs)
--    ticket_attachments → ticket_logs → ticket_internal_messages → tickets
--    collection_charges → residents → projects → workers
--    (mirror DELETE order in seed-opsbrain-chaim-bajayo-demo.sql)

-- 2) Brand
UPDATE clients SET
  name = 'BINO App Review',
  company_name = 'BINO App Review',
  display_name = 'BINO App Review',
  contact_name = 'App Review Demo',
  is_active = true
WHERE id = '‹APP_REVIEW_CLIENT_ID›';

UPDATE organizations
SET name = 'BINO App Review', slug = 'app-review'
WHERE id = '‹APP_REVIEW_ORG_ID›';

-- 3) Workers (phones in demo-safe range)
INSERT INTO workers (client_id, organization_id, full_name, name, phone, role, is_active)
VALUES
  ('‹…›', '‹…›', 'יוסי תחזוקה דמו', 'יוסי תחזוקה דמו', '0500000101', 'טכנאי', true),
  ('‹…›', '‹…›', 'נועה שטח דמו', 'נועה שטח דמו', '0500000102', 'טכנאי', true);

-- 4) Projects (3 buildings, Hebrew)
INSERT INTO projects (client_id, organization_id, name, project_code, address, address_en, qr_identifier, is_active)
VALUES
  (… 'מגדל דמו א׳', 'AR-A', 'רחוב הדגמה 1, תל אביב', …),
  (… 'מגדל דמו ב׳', 'AR-B', 'רחוב הדגמה 2, תל אביב', …),
  (… 'מגדל דמו ג׳', 'AR-C', 'רחוב הדגמה 3, תל אביב', …);

-- 5) Residents (synthetic; normalized_phone 972500000…)
-- 6) Tickets — statuses must match tickets_status_check
--    (NEW, ASSIGNED, IN_PROGRESS, WAITING_PARTS, SITE_TOUR, PROFESSIONAL_ESCORT, CLOSED)
--    Include: photo-ready ticket, assigned ticket, recurring pair, URGENT open
-- 7) Optional: collection_charges demo rows (draft/sent/paid) — no live Grow API call
-- 8) Optional: enable tenant addon **flags** (`whatsapp_inbox`, `collections`)
--    only if screenshots need /whatsapp-inbox or /collections.
--    Flags on the synthetic tenant are config — do **not** run live Grow
--    charges, buy add-ons, or enable billable vendor products.

COMMIT;
```

**Implementation tip:** Fork the OpsBrain seed file, replace UUIDs/names/phones, shrink building count to 3, keep ticket status arrays valid. Do **not** run OpsBrain DELETE against the Review client (wrong id = disaster); always bind deletes to the Review `client_id`.

### Step D — Photo attachment (for screenshot + Review)

Prefer one real upload via UI after seed (manager session → open ticket → attach) so storage paths are valid. Avoid inventing storage URLs in SQL unless you know the bucket layout.

### Step E — WhatsApp intake video (no live Meta needed)

Record 15–60s: synthetic inbound → ticket appears (can use existing staging/demo footage or OpsBrain WA inbox demo **without** showing customer phones). Attach in ASC. Seed may mark a ticket `source`/note as WhatsApp for UI honesty.

---

## 5) Superadmin / admin API patterns (reference)

| Pattern | Where | Use for Review |
|---------|-------|----------------|
| Create client + org | Superadmin launch wizard / activation API | Step A |
| `seedTicketsHubNav` | `/api/superadmin/client/[id]/activation` | Manager nav |
| Auth + `organization_users` | `scripts/ensure-opsbrain-demo-user.ts` | Step B |
| Bulk Hebrew tickets/buildings | `scripts/seed-opsbrain-*.sql` | Step C fork |
| Staging local seed | `npm run seed:staging` + `docs/STAGING.md` | Local practice only — **not** a substitute for prod Review tenant |

All server writes that matter use **service role** / Superadmin — never browser `supabase.from('clients').update` (RLS silent no-op).

---

## 6) Verification checklist (before ASC credentials)

- [ ] Login email+password → `/dashboard` shows **BINO App Review** only  
- [ ] `/tickets` has ≥3 open rows; assign UI works  
- [ ] One ticket shows building history / related context useful for “ops memory” screenshot  
- [ ] `/whatsapp-inbox` visible **or** a WA-sourced ticket (inbox is addon-gated) **or** video attached  
- [ ] `/summary` shows non-empty monthly KPIs (פתוחות / בטיפול / נפתחו / נסגרו)  
- [ ] `/projects` shows the 3 synthetic buildings  
- [ ] `/collections` shows sample charges **or** Review Notes omit collections frame (addon-gated)  
- [ ] Optional worker token opens `/worker` (no worker password)  
- [ ] No real customer names/phones visible in any seeded row  
- [ ] Worker optional token link works if worker screenshots planned  
- [ ] Password stored in ASC + vault; not in git  
- [ ] Bamakor smoke still green after seed (`npm run test:bamakor-smoke`) — seed must not break middleware/auth for other tenants  

**Query discipline:** when verifying in SQL/MCP, filter `WHERE client_id = '‹APP_REVIEW_CLIENT_ID›'` with `LIMIT`; never full-table dumps.

---

## 7) What agents must not do

- Create paid Supabase preview branches for this seed  
- Copy production Bamakor residents into the Review tenant  
- Fire live SMS/WhatsApp to demo phones from production unless owner OK and phones are demo-safe  
- Point Apple Review at OpsBrain mid sales re-skin  
- Commit Review passwords or service-role dumps  

---

## 8) Owner action list (Yoni)

1. Approve dedicated App Review client create (synthetic).  
2. Create mailbox + strong password; keep for ASC.  
3. Run / approve seed SQL once UUIDs exist (or ask eng to land `scripts/seed-app-review-demo.sql` in a follow-up PR).  
4. Smoke login on phone Safari + TestFlight shell.  
5. Capture screenshots per [07](./07-screenshot-capture-checklist.md).  
6. Paste credentials into ASC + [05](./05-app-review-notes-template.md) placeholders.  
7. After Review: rotate password.

---

*BINO-75 Track D · updated 2026-12-27 (Asia/Jerusalem) · plan/outline only — no customer data written · synthetic tenant only · no Bamakor customer PII · no paid actions*
