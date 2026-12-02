# מחקר: עופר שערים ↔ BINO

עדכון: 2026-12-02. סטטוס: **מחקר בלבד** — אין קוד מוצר / אין חשבון ספק בתשלום עד החלטת בעלים.

## Probe (חיבור קיים?)

| בדיקה | תוצאה |
|--------|--------|
| קוד (`lib/`, `app/api/`) | לא נמצא מודול / credentials / env ל־Ofer |
| `docs/VENDOR_INTEGRATIONS_TRACKER.md` | לא היה רשום לפני העדכון |
| השוואה ל־PalGate | רק `lib/palgate/*` + `/parking` לפיילוט סביון |

**מסקנה probe:** אין חיבור קיים ב־BINO.

---

## OferSearch — ספק (ציבורי)

| פריט | ממצא |
|------|------|
| אתר | [ofergates.com](https://ofergates.com/) — שערים אוטומטיים / חניונים / LPR |
| חניון בתשלום | [ofergates.com/paid-parking](https://ofergates.com/paid-parking/) — LPR, עמדות כניסה/יציאה, ענן |
| ניהול | אפליקציה + ממשק אינטרנטי; אזכור **API להתממשקות** בעמוד המוצר (בלי docs ציבוריים של endpoints) |
| App | [App Store — עופר שערים](https://apps.apple.com/il/app/עופר-שערים/id1625569108) — פתיחת שער / צפייה במצלמה לבעלי LPR |
| פיתוח מערכת | Bit-Gem תיעדו פרויקט web+LPR עבור עופר ([bit-gem.com/project/ofer_gates](https://bit-gem.com/project/ofer_gates)) |
| יצירת קשר (ציבורי) | דרך האתר; Bit-Gem מציגים `03-5030343` / `info@bit-gem.com` (שותף פיתוח — לא תחליף לאישור מסחרי מעופר) |

**חסר בציבור:** OpenAPI / Postman / webhook docs / מחיר API / sandbox. דורש פנייה מסחרית ל־עופר שערים.

---

## OferMerge — התאמה ל־BINO

דפוס קיים ב־BINO (PalGate):

- `lib/palgate/*` — credentials per client / env pilot, derived token, `open-gate` server-only
- `/parking` — רישום רכבים + כפתור פתיחה
- Middleware / allowlist — פיילוט סביון; Management iframe = מחקר נפרד (`BINO_ACCESS_PALGATE_FEASIBILITY_HE.md`)

| אפשרות מיזוג | יתרון | חיסרון | המלצה |
|--------------|--------|---------|--------|
| **A. API רשמי** (אם יאושר) | זיכרון תפעולי ב־BINO, open-gate כמו PalGate | תלוי חוזה + docs | **מועדף** אם יש API אמיתי |
| **B. Deep-link / אפליקציה** | מהיר, בלי reverse-engineer | בלי operational memory | מקובל כ־MVP זמני |
| **C. iframe Management** | חיכוך נמוך בלבד | auth נפרד / cookies / בלי בידול / ToS | PalGate: POC iframe **כן נצבע** — ראו `BINO_ACCESS_PALGATE_FEASIBILITY_HE.md`; לא ברירת מחדל ל־Ofer בלי בדיקה מקבילה |
| **D. Reverse-engineer** | — | שביר / ToS | לא להרחיב מעבר לפיילוט PalGate |

### MVP מוצע (רק אחרי אישור API בכתב)

1. טבלת credentials ללקוח (בדומה ל־`palgate_*`) או addon נפרד.
2. `POST /api/parking/open-gate` abstraction עם provider `palgate | ofer`.
3. רישום לוחיות ב־BINO → sync אופציונלי ל־Ofer אם ה־API תומך.
4. לשונית חניונים דרך `enabled_nav_features` (PR-A).

### סיכונים

- API משווק בשיווק בלי SDK ציבורי — עלול להיות partner-only.
- כפל ספקים (PalGate סביון + Ofer בבניינים אחרים) דורש abstraction.
- אין להבטיח ללקוחות פתיחת שער מ־BINO לפני חוזה.

---

## המלצת סגירה

1. **PalGate:** פיילוט Linked Device סביון נשאר נפרד; iframe לפורטל — ראו `BINO_ACCESS_PALGATE_FEASIBILITY_HE.md` (POC נצבע; מודול מלא רק אחרי אישור). בלי כפר דוד.
2. **עופר שערים:** לפנות בכתב לאישור API (docs + sandbox) — אם יש → תכנון אינטגרציה לפי אפשרות A; אם אין → deep-link בלבד או ספק אחר.
3. **עד החלטה:** אין קוד מוצר, אין paid signup, אין live open.
