# BINO-75 — App Review Notes (filled template)

**Parent:** BINO-70 / BINO-65 · Track D  
**Paste into:** App Store Connect → App Review Information → Notes  
**Also fill:** Demo Account username/password fields in ASC (do not put real passwords only in git)  
**Sibling:** [02-app-review-compliance.md](./02-app-review-compliance.md) · [06-demo-tenant-seed-plan.md](./06-demo-tenant-seed-plan.md) · [03-store-listing-aso.md](./03-store-listing-aso.md)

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

Please prefer email + password (not Google) for the fastest review path.
Optional Sign in with Apple / Google may also be present on the login screen
when enabled for the binary under review.

Optional worker login (field UI):
Email: ‹APP_REVIEW_WORKER_EMAIL›
Password: ‹APP_REVIEW_WORKER_PASSWORD›
Worker portal path after login: follow in-app worker / field links, or
https://bino.casa (same session routing).

Demo tenant name in UI: «BINO App Review» (synthetic Hebrew buildings only).
Pre-seeded: ≥3 open tickets (incl. photo where available), ≥1 assigned worker,
≥1 resident, recurring-style ticket pair, SLA-relevant open item, and a
collections board sample (unpaid + paid style charge — sandbox/demo amounts).

────────────────────────────────────────
SUGGESTED REVIEW PATH (< 3 minutes)
────────────────────────────────────────
1. Sign in with the manager email/password above.
2. Open Dashboard — portfolio / buildings overview.
3. Open Tickets — open a ticket with building history / assignment context.
4. Assign or change worker on an open ticket (smart-assign context).
5. Open WhatsApp inbox (or a ticket marked as WhatsApp-sourced) to see intake.
6. Open Summary / metrics view for time-to-assign / resolve style KPIs.
7. (Optional) Worker login → update status / attach photo close-out.
8. (Optional) Collections — sample building-fee charge status only.

────────────────────────────────────────
NATIVE vs IN-APP WEB (Guideline 4.2)
────────────────────────────────────────
Native (iOS shell — casa.bino.app):
• ‹LIST AT SUBMIT: e.g. SwiftUI shell chrome, safe-area / RTL root,
  ASWebAuthenticationSession OAuth, Universal Links / bino:// callback,
  pull-to-refresh, offline retry overlay, progress indicator›
• ‹LIST IF SHIPPED: APNs push registration + notification tap routing›
• ‹LIST IF SHIPPED: native camera capture → ticket photo attach›
• ‹LIST IF SHIPPED: native home / ticket list strip or other ops surface›

In-app web surface (authenticated WKWebView → https://bino.casa):
• Dense manager boards: tickets table, finance/collections, settings,
  WhatsApp inbox, multi-building ops analytics — same authenticated session
  as the shell (not a public marketing site browse).

The app is a field / ops companion for existing BINO customers, not a
repackaged marketing website. Marketing pages are not the primary Review path.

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
VaadPay / Grow charges shown in demo are real-world building management fees
and maintenance / physical services consumed outside the app
(Guideline 3.1.3(e)). Card numbers are processed by the payment provider;
BINO does not store full PAN.

The iOS app is a FREE companion for existing B2B customers
(Guideline 3.1.3(f) / enterprise B2B posture).
• No In-App Purchase SKUs in v1 for management fees or SaaS seats.
• No “Buy seats / Upgrade / Pricing” CTA inside the iOS binary.
• Customer / seat provisioning for BINO software remains on the web.

────────────────────────────────────────
ACCOUNT DELETION — Guideline 5.1.1(v)
────────────────────────────────────────
‹CONFIRM AT SUBMIT› Path: Settings → Account → Delete account
(or the in-app control that opens the hosted deletion flow directly).
Please initiate deletion only on the demo account if testing this path.

────────────────────────────────────────
SIGN IN WITH APPLE — Guideline 4.8
────────────────────────────────────────
‹CONFIRM AT SUBMIT› If Google Sign-In is offered, Sign in with Apple is
offered with equal prominence. Demo password login remains the preferred
Review path.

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
| WKWebView → `bino.casa` authenticated app | Expected | Primary dense UI |
| ASWebAuthenticationSession / OAuth | ‹Yes / N/A› | Prefer password demo |
| Universal Links `applinks:bino.casa` | ‹Yes when AASA 200› | Open ticket deep link if provided |
| APNs | ‹Yes / deferred› | Trigger test ticket assign if Yes |
| Native camera → ticket attach | ‹Yes / deferred› | Open ticket → attach |
| Native ops list / home strip | ‹Yes / deferred› | First screen after launch |
| Account deletion control | ‹Required Yes› | Settings path |
| Sign in with Apple | ‹Required if Google shown› | Optional vs password |

---

## 5) Payments posture summary (do not contradict in listing)

| Topic | Posture |
|-------|---------|
| Resident / building fees (VaadPay, Grow) | **3.1.3(e)** — outside the app; external processor |
| BINO SaaS seats / subscriptions | **Not sold in iOS** — free companion; provision on web |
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

---

## 7) Coordination

| Track | Dependency |
|-------|------------|
| [06 demo seed](./06-demo-tenant-seed-plan.md) | Must exist before credentials work |
| [07 screenshots](./07-screenshot-capture-checklist.md) | Frames must match this demo tenant |
| Packaging / 4.2 | Native bullet list must be truthful |
| Compliance [02](./02-app-review-compliance.md) | SIWA + deletion + privacy must be green |
| TestFlight [04](./04-testflight-release-runbook.md) | Same credentials for Internal TF soak |

---

*BINO-75 Track D · 2026-12-11 (Asia/Jerusalem) · docs only · no paid actions*
