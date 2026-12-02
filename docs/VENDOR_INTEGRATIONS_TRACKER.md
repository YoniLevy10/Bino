# מעקב ספקים — כספים / חניון / בנק

עדכון אחרון: 2026-12-02. מקור מיילים: `opsbrain1@gmail.com` · פיילוט כפר דוד: [`docs/planning/KEFER_DAVID_PILOT_HE.md`](./planning/KEFER_DAVID_PILOT_HE.md).

| ספק | נושא | מייל אחרון | סטטוס | פעולה ב־BINO |
|-----|------|------------|--------|---------------|
| **Grow** | מנוי API / גבייה | ביטול נשלח 17.11 ואז «לא לסגור בינתיים» | **Hold — פעיל**; לא נסגר בכתב | גבייה ברירת מחדל; לא לנתק עד מסלול `paid` חלופי |
| **Grow** | עמלת כרטיס אשראי **זר** (~2.5% לפי רן) | טרם נשלח | **ממתין לשאילתה** | אין UI עמלה; אחרי תשובה — שורת קריאה בלבד בכרטיס חיוב אם יש שדה ב־webhook/`getTransactionInfo` |
| **Financy / Open Finance** | B2B 50–60 חשבונות ועד | נשלח 18.11 ל־`ask@open-finance.ai` | **ממתין לתשובה** | AIS/העברות חברת ניהול; לא סליקת דיירים |
| **Financy** | מנוי | Pro עד 17/12/2026 → Starter שנתי | פעיל | תזכורת מכסות לפני הדמוטינג |
| **PalGate** | API רשמי | בעלים אישר: **אין API מסחרי** | **אין API רשמי — confirmed** | פיילוט Linked Device סביון + **Management = deep-link בלבד** ל־`portal.pal-es.com` (ToS §5.3/§7.6 **אוסרים iframe**). ראו [`BINO_ACCESS_PALGATE_FEASIBILITY_HE.md`](./planning/BINO_ACCESS_PALGATE_FEASIBILITY_HE.md). בלי כפר דוד / הרחבה |
| **עופר שערים** | שערים / בקרת כניסה | — | **אין חיבור בקוד** (probe 2026-12-02) | מחקר: [`docs/planning/OFER_GATES_INTEGRATION_RESEARCH_HE.md`](./planning/OFER_GATES_INTEGRATION_RESEARCH_HE.md) |
| **אינטרקום / ביומטרי** | כניסה לבניינים (כפר דוד) | טרם זוהה יצרן | **מחקר** | אין קוד; לאסוף דגם/יצרן מרן |
| **Feezback** | בנקאות פתוחה | השיבו 17.11 | PIS בלי רישיון; AIS דורש רישיון ISA | לא מסלול פעיל כרגע |

## Grow hold (W6)

- חיוב אחרון ידוע: ~₪590 (500+מע״מ) לפי הסכם/קבלה.
- בקוד: `collections_payment_provider` ברירת מחדל `grow`.
- ביטול מנוי סופי רק אחרי (א) מסלול `paid` חלופי מוכח, או (ב) החלטת בעלים בכתב.

## Grow — כרטיסים זרים (כפר דוד)

- צורך: שקיפות עמלה לדיירים עם כרטיס חו״ל (~2.5% לפי רן).
- שאלות ל־Grow / Lial: האם webhook/`getTransactionInfo` מחזיר fee / FX / card country? האם יש תוספת על foreign card מעבר לעמלת הסכם?
- **אין** שינוי קוד עד תשובה בכתב.

## PalGate

- **אין API רשמי** (אישור בעלים 2026-12).
- **Management (2026-12-02):** POC טכני הראה ש־iframe נצבע, אך [תנאי השימוש של PAL](https://www.pal-es.com/he/terms/) §5.3 ו־§7.6 **אוסרים במפורש** הצגת תוכן האפליקציה באתר חיצוני / ב־iframe. Phase 2: **עצירת embed** → deep-link בלבד מ־`/parking`. דוח: [`planning/BINO_ACCESS_PALGATE_FEASIBILITY_HE.md`](./planning/BINO_ACCESS_PALGATE_FEASIBILITY_HE.md).
- פיילוט סביון: Linked Device + `api1.pal-es.com` לא־רשמי בלבד; מסך `/parking` מפריד במפורש בין פורטל רשמי לבין פיילוט פתיחת שער.
- Device ID / טלפון לפיילוט סביון נשמרו אצל הבעלים — session token דורש Device Linking.
- **כפר דוד:** לא ב־allowlist (`lib/palgate/pilot.ts`) עד ספק עם API אמיתי + החלטת בעלים.
- **המשך:** רק אחרי אישור כתוב מ־PAL להטמעה או API מסחרי.

## עופר שערים

- Probe בקוד/דוקס (2026-12-02): **לא נמצא** חיבור, credentials, או אינטגרציה קיימת.
- המשך: מסמך מחקר `OFER_GATES_INTEGRATION_RESEARCH_HE.md` — בלי קוד מוצר עד החלטת בעלים.

## אינטרקום / בקרת כניסה (כפר דוד)

- לברר מרן: יצרן + דגם (אינטרקום / טביעת אצבע / פנים).
- לבדוק: API / webhook / ייצוא הרשאות / אינטגרציה דרך מתקין.
- עד אז: משימות מחזוריות + תקלות על נושא «אינטרקום» בלבד (בלי חיבור חומרה).
