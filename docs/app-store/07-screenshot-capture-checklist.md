# BINO-75 — Screenshot capture checklist (Building Intelligence story)

**Parent:** BINO-70 / BINO-65 · Track D  
**Source storyboard:** captions live in §2 below (`03-store-listing-aso.md` is not on this branch)  
**Capture on:** seeded **BINO App Review** tenant ([06](./06-demo-tenant-seed-plan.md)) via TestFlight shell or authenticated Safari → later crop to device frames  
**Related:** [05 notes](./05-app-review-notes-template.md) · [SHIP_LATEST.md](../SHIP_LATEST.md) · [APP_STORE_UPLOAD_HE.md](../APP_STORE_UPLOAD_HE.md)  
**Minimum ship set:** **frames 1–5** · frames 6–7 optional  
**No paid ASO tools** · scrub all PII · real UI preferred over mockups

---

## 1) What Yoni must capture on device (owner action)

Apple Connect needs **your** iPhone (or Simulator export matching sizes). Agents cannot finish ASC upload without device/ASC access.

### Devices / pixel sizes (portrait)

Ship **at least** the sizes Connect requires for the current year from the same masters:

| Slot | Device class | Pixel size (portrait) | Priority |
|------|----------------|----------------------|----------|
| **A** | iPhone 6.9" (16 Pro Max class) | **1320 × 2868** | **Required** |
| **B** | iPhone 6.7" / 6.5" | 1290 × 2796 / 1284 × 2778 | If Connect still asks |
| **C** | iPad 13" / 12.9" Pro | 2064 × 2752 / 2048 × 2732 | Only if iPad listed |

**Practical capture:** Physical iPhone matching slot A (or closest), full-screen app, then export/resize in design tool to exact px. Do not upload desktop browser chrome.

### Before you start

- [ ] App Review tenant seeded; login works  
- [ ] Status bar clean (full battery, good signal, no personal notifications)  
- [ ] Hebrew UI (`he`) for primary storefront screenshots  
- [ ] No real resident phones/names; demo tenant only  
- [ ] Hide any “Buy seats / pricing” chrome if present  
- [ ] Prefer TestFlight binary that matches submit build; else `bino.casa` mobile Safari is OK for draft masters

### How to shoot

1. Login with Review manager password account.  
2. Navigate to each route below; wait for data (no skeletons).  
3. Capture → save as `frame-0N-he.png` (and `frame-0N-en.png` if localizing captions separately).  
4. Optional: add short brand caption bar in Figma (HE/EN from table) — **one job per frame**, no purple AI gradients, no fake stat stickers.  
5. Export exact pixel sizes → upload to ASC for `he` (and `en-US` localization).

---

## 2) Five-frame Building Intelligence story (minimum)

Order = App Store order. Captions are defined in this table.

| # | Story beat | Capture this | Route / UI target | HE caption | EN caption | Pass criteria |
|---|------------|--------------|-------------------|------------|------------|---------------|
| **1** | Brand + promise | Multi-building cards (preferred) or dashboard KPIs after native launch | `/projects` (preferred) · `/dashboard` is ticket KPIs + recent tickets | יותר בניינים. פחות כאבי ראש. | More buildings. Fewer headaches. | Brand readable; **not** a bare empty ticket list as hero |
| **2** | Ops memory | Tickets with building context / history / recurring-style signal | `/tickets` → open ticket detail or board with related history | זיכרון תפעולי לכל בניין | Operational memory per building | Shows memory/context — not generic helpdesk only |
| **3** | Smart assign | Assign worker/vendor sheet or assigned ticket with worker | `/tickets` assign UI · or `/workers` + assigned ticket | שיוך חכם — פחות רדיפה | Smart assign — less chase | Worker/vendor context visible |
| **4** | WhatsApp intake | WhatsApp inbox **or** ticket clearly from WA intake | `/whatsapp-inbox` (needs `whatsapp_inbox` addon flag) or WA-sourced ticket | דייר מדווח בוואטסאפ | Residents report on WhatsApp | Makes “no resident App Store app” story clear |
| **5** | Savings / north-star | Summary KPIs: פתוחות כעת / בטיפול / נפתחו / נסגרו | `/summary` (preferred) | כמה זמן נחסך לניהול | Proof of time saved | Echoes north-star; no invented fake stickers that contradict UI |

### Optional frames (add if Review narrative needs them)

| # | Beat | Target | HE | EN |
|---|------|--------|----|----|
| 6 | Field worker | `/worker?token=…` status + photo close-out (token link, not password) | עדכון מהשטח | Update from the field |
| 7 | Collections | `/collections` unpaid+paid demo (`collections` addon flag on) | גבייה מסודרת לדיירים | Resident collections, organized |

---

## 3) North-star echo (keep visible in frames 2 / 5)

Prefer UI that surfaces (even lightly):

- זמן עד שיוך  
- זמן עד פתרון  
- שיעור תקלות חוזרות  
- עלות תחזוקה לבניין  
- % תקלות ללא התערבות מנהל  

If `/summary` is sparse, seed more closed/assigned tickets first ([06](./06-demo-tenant-seed-plan.md)) — **do not** Photoshop fake KPIs onto a blank screen.

---

## 4) Visual / metadata rules (Guideline 2.3)

| Do | Do not |
|----|--------|
| Real seeded iPhone UI | Desktop Safari window chrome |
| Brand-first short captions | Walls of marketing text on the shot |
| RTL Hebrew primary set | English-only for Israel primary |
| Match binary under review | Screenshots of features not in the build |
| Scrub notifications / personal iMessage | Live customer PII |
| One composition job per frame | Card soup / purple glow / fake badges |

---

## 5) App Preview video (optional for 1.0; recommended later)

15–30s beats: Brand → WA intake → smart assign → recurring/SLA → savings → `bino.casa` end card. Silent + captions OK. Same device class as screenshots.

Also produce **`whatsapp-ticket-intake.mp4`** for ASC Review attachment (can be separate from store preview).

---

## 6) ASC upload checklist

- [ ] Frames 1–5 exported for slot **A** (and B/C if required)  
- [ ] HE localization screenshots uploaded  
- [ ] EN localization screenshots uploaded (same frames, EN captions)  
- [ ] Order matches table above  
- [ ] No PII in any frame  
- [ ] Listing subtitle still `זיכרון תפעולי לבניינים` / `Building Ops Intelligence`  
- [ ] Preview video optional; Review WA video attached in App Review Information  

---

## 7) File naming (suggested)

```
media/app-store/screenshots/
  iphone-69/
    01-dashboard-he.png
    02-ops-memory-he.png
    03-smart-assign-he.png
    04-whatsapp-intake-he.png
    05-savings-proof-he.png
    01-dashboard-en.png
    …
  review/
    whatsapp-ticket-intake.mp4
```

Store masters under Project media when captured; ASC is source of truth after upload.

---

## 8) Owner capture run sheet (print / phone notes)

1. Unlock Review demo login.  
2. Frame 1 — `/projects` (or `/dashboard` KPIs)  
3. Frame 2 — `/tickets` + detail with history  
4. Frame 3 — assign worker  
5. Frame 4 — `/whatsapp-inbox` if addon on, else WA-sourced ticket  
6. Frame 5 — `/summary`  
7. Optional 6–7 — worker + collections  
8. AirDrop / cable to Mac → resize → ASC  
9. Attach WA intake video in Review Information  

**Blocked without you:** physical device screenshots + ASC media upload. Docs/seed can be ready first.

---

*BINO-75 Track D · updated 2026-12-27 (Asia/Jerusalem) · docs only · synthetic tenant · no Bamakor customer PII · no paid ASO tools / no paid actions*
