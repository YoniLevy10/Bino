# BINO-75 — App Review Notes (filled template)

**Parent:** BINO-70 / BINO-65 · Track D  
**Paste into:** App Store Connect → App Review Information → Notes  
**Also fill:** Demo Account username/password fields in ASC (do not put real passwords only in git)  
**Sibling:** [06-demo-tenant-seed-plan.md](./06-demo-tenant-seed-plan.md) · [07-screenshot-capture-checklist.md](./07-screenshot-capture-checklist.md) · [SIWA + deletion](../APP_STORE_SIWA_ACCOUNT_DELETION.md) · [iOS APNs / camera](../IOS_APNS.md) · [Ship latest](../SHIP_LATEST.md) · [העלאה ל-App Store](../APP_STORE_UPLOAD_HE.md)

This branch has no `02-app-review-compliance.md`, `03-store-listing-aso.md`, or `04-testflight-release-runbook.md`. Use the links above instead.

**Rule:** Use a **dedicated synthetic App Review tenant** — never Bamakor production customers, never real resident PII. Credentials below are **placeholders** until Yoni seeds + sets the password (see §Credentials hygiene).

---

## 1) Paste-ready Review Notes (English — primary for Apple)

Copy everything inside the fence into ASC Review Notes. Replace `‹…›` placeholders after seed.

```text
BINO — Building Intelligence & Operations (B2B)

BINO is a multi-tenant Building Intelligence & Operations product for Israeli
property / building management and maintenance companies (Hebrew RTL).
It builds operational memory per building (ticket history, equipment, vendors,
costs, time-to-resolve), supports smart assignment, recurring-failure / SLA
signals, and proof of time/money saved — not a consumer social or generic
helpdesk app.

────────────────────────────────────────
DEMO LOGIN (manager — use this first)
────────────────────────────────────────
URL: https://bino.casa/login
Email: ‹APP_REVIEW_MANAGER_EMAIL›
Password: ‹APP_REVIEW_MANAGER_PASSWORD›

Please prefer email + password (not Google / Apple) for the fastest review path.
On the iOS shell, login also shows «המשך עם Apple» and «המשך עם Google».
Desktop login shows Google + password (Apple is offered on iOS).

New users can also create an account in the app: «פתיחת חשבון חדש» on the
login screen → enter the code from the email → add a building address.
No payment is requested during sign-up.

Optional field-worker UI (not email/password):
Open https://bino.casa/worker?token=‹APP_REVIEW_WORKER_TOKEN›
Workers use a personal SMS/token link from «העובדים שלי» — there is no
worker mailbox password. Put the token in ASC notes only; never commit it.

Demo tenant name in UI: «BINO App Review» (synthetic Hebrew buildings only).
Pre-seeded: ≥3 open tickets (incl. photo where available), ≥1 assigned worker,
≥1 resident, recurring-style ticket pair, SLA-relevant open item.
Collections board and WhatsApp inbox appear only if those tenant addon flags
are on (DB flags on the synthetic tenant — not a live Grow charge). If a flag
is off, skip that optional frame / tell the reviewer to use a WhatsApp-sourced
ticket instead of /whatsapp-inbox.

────────────────────────────────────────
SUGGESTED REVIEW PATH (< 3 minutes)
────────────────────────────────────────
1. Sign in with the manager email/password above.
2. Open Dashboard (ticket KPIs + recent tickets). Optional: /projects for the
   three synthetic buildings.
3. Open Tickets — open a ticket with building history / assignment context.
4. Assign or change worker on an open ticket (smart-assign context).
5. Open WhatsApp inbox at /whatsapp-inbox (addon must be on) or a ticket
   created from WhatsApp intake.
6. Open /summary — monthly KPIs (open / in treatment / opened / closed).
   Native iOS launch opens /dashboard (ticket KPIs + recent tickets).
   Multi-building cards live at /projects.
7. (Optional) Worker token link → update status / attach photo close-out.
8. (Optional) Collections — sample building-fee charge status only
   (addon must be on).
9. Open «אוטומציה» (Automation) from the menu. The demo account shows sample
   exceptions and activity. Automation messages in this account are simulated
   and never sent to real people.

────────────────────────────────────────
NATIVE vs IN-APP WEB (Guideline 4.2)
────────────────────────────────────────
Native (iOS shell — casa.bino.app) — confirm on the **submit binary**:
• SwiftUI shell, RTL root, linear progress, pull-to-refresh
• Offline retry overlay («אין חיבור ל-BINO» / «נסו שוב»)
• ASWebAuthenticationSession for Google and Apple OAuth and for connecting a
  read-only invoice mailbox
• Universal Links applinks:bino.casa + bino:// callback
• Home URL https://bino.casa/dashboard (BinoIOS user-agent on / is redirected
  to /login; the shell does not browse the marketing site)
• ‹CONFIRM AT SUBMIT: APNs registration + notification tap routing›
• ‹CONFIRM AT SUBMIT: native camera → ticket photo attach›
• ‹CONFIRM AT SUBMIT: native ops strip (דשבורד / תקלות / צלם + open-ticket chips)›

In-app web surface (authenticated WKWebView → https://bino.casa):
• Dense manager boards: tickets table, finance/collections, settings,
  WhatsApp inbox, multi-building ops analytics — same authenticated session
  as the shell (not a public marketing site browse).

The app is the operational tool for building managers, including self-serve
accounts created in the app. It is not a repackaged marketing website. Marketing pages are not the primary Review path.

────────────────────────────────────────
WHATSAPP / SMS INTAKE (Guideline 2.1)
────────────────────────────────────────
Residents typically open tickets via WhatsApp (Meta Cloud API webhook) or a
post-QR web form — there is no separate resident App Store app required.
Reviewers will not receive live Meta webhooks on Apple devices.
Please watch the attached short video: «whatsapp-ticket-intake.mp4»
(or see screenshots frames 2–4). Transactional ops messages only; no cold
sales outreach automation in the binary.

────────────────────────────────────────
PAYMENTS — Guideline 3.1.3(e) / companion app
────────────────────────────────────────
Building-fee charges (bank transfer, SUMIT or Grow) are real-world building management fees
and maintenance / physical services consumed outside the app
(Guideline 3.1.3(e)). Card numbers are processed by the payment provider;
BINO does not store full PAN.

The iOS app is free to download and sign-up in the app is free.
• No In-App Purchase SKUs in v1 for management fees or SaaS seats.
• ‹CONFIRM AT SUBMIT: paid add-on pricing (/addons, /billing) was reviewed
  against Guideline 3.1.1 / 3.1.3 now that accounts are created in the app›

────────────────────────────────────────
ACCOUNT DELETION — Guideline 5.1.1(v)
────────────────────────────────────────
Path: Settings → «מחק חשבון» (bottom of every settings tab) → type the phrase shown → confirm.
API: POST /api/account/delete (deletes the signed-in auth user and disconnects
mailboxes they connected; other tenant data stays). The Settings panel is wired on this ship branch. Confirm the
control is visible after login on the submit binary before filing.
Please initiate deletion only on the demo account if testing this path.

────────────────────────────────────────
SIGN IN WITH APPLE — Guideline 4.8
────────────────────────────────────────
On iOS, login shows «המשך עם Apple» with equal prominence to Google.
‹CONFIRM AT SUBMIT› Apple Developer + Supabase Apple provider must be live
for SIWA to succeed. Demo password login remains the preferred Review path.

────────────────────────────────────────
PRIVACY / SUPPORT
────────────────────────────────────────
Privacy Policy: https://bino.casa/privacy
Support / contact: https://bino.casa/contact
Contact during review: ‹YONI_PHONE› · ‹YONI_EMAIL›

No advertising tracking / ATT prompt for v1 app paths
(NSPrivacyTracking = false; no ad SDK). Product ops data is for app
functionality (tickets, phones, photos, user id) as declared in Privacy
Nutrition Labels.
```

---

## 2) Short Hebrew companion (optional ASC attachment / internal)

Not required by Apple; useful if a Hebrew-speaking reviewer or co-pilot helps:

```text
BINO — זיכרון תפעולי לבניינים (B2B לחברות ניהול).
כניסה: אימייל+סיסמה בדמו למעלה (לא Google).
מסלול: דשבורד → תקלות → שיוך → וואטסאפ/סיכום.
תשלומים: דמי ועד/אחזקה דרך ספק חיצוני (3.1.3(e)); אין IAP למושבים.
האפליקציה חינמית כלקוח נלווה; בלי CTA «קנו מושבים» בתוך iOS.
```

---

## 3) ASC App Review Information checklist

| Field | Value / action |
|-------|----------------|
| Sign-in required | **Yes** |
| User name | `‹APP_REVIEW_MANAGER_EMAIL›` |
| Password | `‹APP_REVIEW_MANAGER_PASSWORD›` (ASC field; rotate after approval) |
| Contact | Phone + email monitored during review week |
| Notes | Paste §1 |
| Attachment | `whatsapp-ticket-intake.mp4` (15–60s) when ready |
| Notes — native list | Must match **shipped** binary (update placeholders before Submit) |

---

## 4) Native vs web — fill before Submit (owner / eng)

Complete this table on the build that goes to Review; then sync §1 placeholders.

| Surface | Status on submit build | Demo tip for reviewer |
|---------|------------------------|------------------------|
| WKWebView → `bino.casa/dashboard` authenticated app | Expected on this branch | Primary dense UI |
| ASWebAuthenticationSession / OAuth (Google + Apple) | Expected | Prefer password demo |
| Universal Links `applinks:bino.casa` | ‹Yes when AASA 200› | Open ticket deep link if provided |
| APNs | ‹Confirm on submit binary› | Trigger test ticket if Yes |
| Native camera → ticket attach | ‹Confirm on submit binary› | Ops strip «צלם» or ticket attach |
| Native ops strip | ‹Confirm on submit binary› | After login |
| Account deletion control | ‹Required Yes — confirm Settings shows מחק חשבון› | Settings path |
| Sign in with Apple | Shown on iOS login with Google | Optional vs password |

---

## 5) Payments posture summary (do not contradict in listing)

| Topic | Posture |
|-------|---------|
| Resident / building fees (VaadPay, Grow) | **3.1.3(e)** — outside the app; external processor |
| BINO SaaS seats / subscriptions | Free sign-up in the app; review /addons and /billing against 3.1.1 before the next submission |
| IAP | **None** for v1 |
| In-app “Buy on web” for digital seats | **Forbidden** in binary |
| Demo collections UI | Synthetic amounts only; label sandbox/demo if obvious |

---

## 6) Credentials hygiene

1. Create mailbox reserved for Apple Review (e.g. `app-review@…` or dedicated alias) — **not** a real customer.  
2. Store password in ASC + password manager only; **never commit** plaintext to git or public docs.  
3. After Approve / after review ends: rotate password; optionally deactivate worker demo.  
4. Keep backend `https://bino.casa` stable for the entire review window.  
5. Do **not** point reviewers at `bamakor.vercel.app` for browsing (308 → `bino.casa`).
6. Never reuse OpsBrain / Bamakor customer mailboxes or passwords for Apple Review.

---

## 7) Coordination

| Track | Dependency |
|-------|------------|
| [06 demo seed](./06-demo-tenant-seed-plan.md) | Must exist before credentials work |
| [07 screenshots](./07-screenshot-capture-checklist.md) | Frames must match this demo tenant |
| Packaging / 4.2 | Native bullet list must match the submit binary |
| [SIWA + deletion](../APP_STORE_SIWA_ACCOUNT_DELETION.md) | SIWA + deletion + privacy must be green |
| [iOS APNs](../IOS_APNS.md) | Push / camera / ops-strip device proof |
| [Ship latest](../SHIP_LATEST.md) · [העלאה](../APP_STORE_UPLOAD_HE.md) | Same credentials for Internal TF soak |

---

*BINO-75 Track D · updated 2026-12-27 (Asia/Jerusalem) · docs only · synthetic tenant · no Bamakor customer PII · no paid actions*
