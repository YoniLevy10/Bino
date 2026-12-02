# Marketing — Public Aggregate Metrics (Social Proof)

**תאריך מחקר:** 2026-12-02  
**היקף:** המלצות בלבד — לא שינוי קוד. מקורות: `lib/database.types.ts`, `lib/ops/ops-intelligence-*.ts`, `lib/marketing/marketing-copy.ts`, שאילתות אגרגציה מוגבלות בפרודקשן (read-only).

---

## המלצה מסכמת (Top recommendation)

**להציג בלanding (social proof) 4 מספרים אגרגטיביים פשוטים שניתן לאמת מה-DB — בלי לפני/אחרי, בלי אחוזי חיסכון, בלי ₪:**

| # | מדד ציבורי (HE) | EN label | למה זה אמין |
|---|-----------------|----------|-------------|
| 1 | **{N}+ תקלות שטופלו בפלטפורמה** | Maintenance tickets resolved | ספירה ישירה מ-`tickets.closed_at IS NOT NULL` |
| 2 | **{N}+ בניינים ופרויקטים פעילים** | Active buildings / projects | `projects.is_active` (ב-BINO פרויקט ≈ בניין/אתר) |
| 3 | **{N}+ הודעות וואטסאפ תפעוליות** | WhatsApp ops messages | `whatsapp_messages` — **לא** מספר תקלות |
| 4 | **{N}+ דיירים מחוברים** | Connected residents | `residents` לפי `client_id` |

**ערכי ייחוס (פרודקשן, 2026-12-02, אחרי סינון Sandbox):** ~179 תקלות סגורות · 34 פרויקטים פעילים · ~899 הודעות WA ב-12 חודשים · 868 דיירים.  
**עיגול למרקטינג:** מותר `170+` / `30+` / `850+` / `850+` — לעדכן באוטומציה לפני פרסום.

**לא להציג ב-social proof (או להשאיר רק כ«מדדי מוצר לדוגמה» עם דיסקליימר בולט):** זמן עד שיוך/פתרון בלפני-אחרי, שיעור חוזרים כ«שיפור», עלות תחזוקה ב-₪, אחוז «ללא התערבות מנהל», כל אחוז חיסכון או ROI.

---

## הקשר מוצרי / North-star

| מטריקה צפונית (מוצר) | מתאימה ל-landing ציבורי? |
|----------------------|---------------------------|
| זמן עד שיוך | רק פנימית / דוח ללקוח — אין `assigned_at`; פרוקסי מ-`ticket_logs` |
| זמן עד פתרון | אפשר כסטטיסטיקה גולמית **בלי** השוואה ל«לפני BINO» |
| שיעור תקלות חוזרות | `is_recurring` הוא דגל במערכת — **לא** «שיעור שיפור» |
| עלות תחזוקה לבניין | אין חשבוניות ספק מלאות; אומדן שעות×תעריף בלבד (`ops-intelligence`) |
| % ללא התערבות מנהל | בקוד: פרוקסי = `auto_assign_pct` בלבד — **מטעה** לשימוש ציבורי |

---

## כללי סינון לקוחות (Exclusion rules)

### בסיס (חובה לכל מדד ציבורי)

```sql
-- prod_clients: לקוחות לפרסום אגרגטיבי
SELECT c.id
FROM clients c
WHERE c.is_active = true
  AND COALESCE(c.name, '') NOT ILIKE '%sandbox%'
  AND COALESCE(c.slug, '') NOT LIKE 'bino-sandbox-%';
```

| כלל | סיבה |
|-----|------|
| `is_active = true` | לא לספור טננטים מושבתים |
| שם לא מכיל `sandbox` | `BINO Sandbox` (`lib/sandbox/sandbox-lab.ts`) |
| `slug` לא `bino-sandbox-%` | יצירת Sandbox ב-`sandbox-lab-service.ts` |

### אופציונלי — «לקוחות paying / לא פנימי»

| כלל | מתי להשתמש |
|-----|------------|
| `name <> 'Bamakor'` (או שלילת `BAMAKOR_CLIENT_ID`) | כשהמסר הוא «לקוחות חיצוניים» בלבד — משאיר בעיקר פיילוטים כמו סביון |
| `plan_tier IN ('pro','enterprise')` | אם רוצים להדגיש לקוחות בתשלום — דורש אימות עסקי לפני פרסום |

**אזהרה (2026-12-02):** אחרי סינון Sandbox נשארים **2** לקוחות פעילים (Bamakor + סביון). מדד «חברות ניהול» בודד הוא **לא** social proof חזק — עדיף מספרים של נפח (תקלות, בניינים, דיירים, הודעות).

### סינון ישויות

| ישות | תנאים נוספים |
|------|--------------|
| **Tickets** | `deleted_at IS NULL` AND `COALESCE(is_merged, false) = false` |
| **Projects** | `is_active = true` |
| **WhatsApp messages** | לא למזג עם tickets; לסנן `direction` אם רוצים רק inbound מדיירים |
| **Collection charges** | **לא** לשלב במדדי תפעול תחזוקה — ישות גבייה נפרדת |

---

## הבחנה: הודעות / תקלות / חיובים

```
דייר ──WhatsApp/SMS──► whatsapp_messages (שיחה, תבניות, סטטוס משלוח)
                    └──► tickets (קריאת שירות אחת, מחזור חיים, שיוך, סגירה)
מנהל ──Grow/VaadPay──► collection_charges (חיוב, קישור תשלום, paid_at)
```

| טבלה | מה סופרים | מה לא לטעון |
|------|-----------|-------------|
| `tickets` | קריאות שירות / תקלות | לא «הודעות» |
| `whatsapp_messages` | אירועי מסר ב-WA inbox | לא כל הודעה = תקלה חדשה |
| `collection_charges` | דרישות תשלום / גבייה | לא «עלות תחזוקה» או חיסכון תפעולי |

**ערוץ פתיחת תקלות (פרודקשן, מסונן):** ~98% `source_channel = whatsapp` — מדד משני אמין («רוב הדיווחים בוואטסאפ») אם מגדירים במפורש שזה תקלות, לא הודעות.

---

## מועמדים מפורטים (3–4 מומלצים + אלטרנטיבות)

### 1) תקלות שטופלו — **מומלץ לפרסום**

**תווית:** «תקלות שטופלו בפלטפורמה» / «Maintenance tickets resolved»

```sql
SELECT count(*)::int AS tickets_closed
FROM tickets t
WHERE t.client_id IN (SELECT id FROM prod_clients)
  AND t.deleted_at IS NULL
  AND COALESCE(t.is_merged, false) = false
  AND t.closed_at IS NOT NULL;
```

| אמינות | גבוהה — ספירה.objective |
| הסתר אם | N < 50 (עדיין לא מרשים) או אם רוב הנפח מטננט פנימי אחד בלי אישור |

---

### 2) פרויקטים / בניינים פעילים — **מומלץ לפרסום**

**תווית:** «בניינים ופרויקטים פעילים» (לא לכתוב «לקוחות» אם רק 2)

```sql
SELECT count(*)::int AS active_projects
FROM projects p
WHERE p.is_active = true
  AND p.client_id IN (SELECT id FROM prod_clients);
```

| אמינות | גבוהה |
| הסתר אם | רוצים להסתיר גודל פורטפוליו עד שיש יותר לקוחות חיצוניים |

---

### 3) הודעות וואטסאפ תפעוליות (12 חודשים) — **מומלץ לפרסום**

**תווית חובה:** «הודעות וואטסאפ» — לא «תקלות בוואטסאפ»

```sql
SELECT count(*)::int AS wa_messages_12mo
FROM whatsapp_messages m
WHERE m.client_id IN (SELECT id FROM prod_clients)
  AND m.created_at >= now() - interval '12 months';
```

אופציונלי — רק נכנסות מדיירים:

```sql
AND m.direction = 'inbound'  -- לאמת ערך enum בפרודקשן לפני פרסום
```

| אמינות | גבוהה אם התווית נכונה |
| הסתר אם | משתמשים בניסוח שמרמז שכל הודעה = תקלה |

---

### 4) דיירים מחוברים — **מומלץ לפרסום**

```sql
SELECT count(*)::int AS residents
FROM residents r
WHERE r.client_id IN (SELECT id FROM prod_clients);
```

| אמינות | גבוהה (רשומות ב-DB) |
| הסתר אם | ייבוא המוני לפיילוט בודד מנפח את המספר בלי «לקוחות» מתאימים |

---

### אלטרנטיבות (מקום 3–4 או שורת משנה)

| מדד | SQL sketch | אמינות ציבורית | הערה |
|-----|------------|----------------|------|
| עובדי שטח רשומים | `COUNT(*) FROM workers WHERE client_id IN (...)` | בינונית | 18 היום — חלש כמספר ראשי |
| אירועי שיוך ביומן | `ticket_logs` где `action_type = 'ASSIGNED_TO_WORKER'` | בינונית | 189 — טכני מדי ללanding |
| חיובים ששולמו | `collection_charges WHERE status = 'paid'` | נמוכה לתפעול | 19 — גבייה, לא תחזוקה |
| חציון זמן לסגירה | `closed_at - opened_at` על תקלות סגורות | בינונית בלי לפני/אחרי | ~25.3h חציון (179 סגירות) — רק עם מתודולוגיה ו footnote |

---

## מדדים להסתיר אם לא מאומתים (Hide if unverified)

| מדד | סיבה |
|-----|------|
| כל **לפני / אחרי** ו-% שיפור | אין baseline «לפני BINO» מאומת per customer |
| **עלות תחזוקה לבניין** ב-₪ בlanding | `maintenance_cost_available` לעיתים false; אומדן שעות בלבד |
| **אחוז ללא התערבות מנהל** | ב-`ops-intelligence-analytics`: `without_manager_proxy_pct := auto_assign_pct` |
| **זמן עד שיוך** כמספר שיווקי | תלוי ב-`ASSIGNED_TO_WORKER` logs; אין עמודת `assigned_at` |
| **שיעור תקלות חוזרות כשיפור** | `is_recurring` = דגל במערכת (~33% מהתקלות) — לא מדד ROI |
| **«חברות ניהול שסומכות על BINO»** כמספר בודד | 2 orgs — חשוף מדי עד שגדל הפורטפוליו |
| **חיסכון כספי מצטבר** | אין טבלת «חיסכון מאומת» — אסור להמציא |
| **מספר תשלומים / גבייה** כ-social proof תפעולי | מבלבל מוצר גבייה עם BINO Operations |

---

## יישום מוצע ב-UI (עתידי)

1. **אזור social proof** (`proofPoints` ב-`MarketingLanding.tsx`): להוסיף שורת 4 ספירות אגרגטיביות **מעל או מתחת** לשלושת העקרונות — עם כיתוב «נתוני פלטפורמה מצטברים, לא לקוח בודד».
2. **אזור #impact**: להשאיר כרטיסי north-star רק כ**דוגמה** (כמו `sampleNote` היום) או להחליף בתיאור יכולות בלי מספרים.
3. **Cron / build-time:** endpoint או job שמריץ 4 שאילתות מוגבלות, cache ב-Edge Config / ISR, threshold מינימום לפני הצגה.

---

## Audit — `lib/marketing/marketing-copy.ts` (read-only)

### מה תקין / ניתן להשאיר

- `sampleNote`: «מספרי דוגמה להמחשה — לא נתוני לקוח אמיתי» — **חייב** להישאר אם נשארים כרטיסי לפני/אחרי.
- `proofPoints` — טענות איכותיות (זיכרון, המלצות, SLA) **בלי מספרים** — אינן מטעות.
- `/savings-report` metadata מציין דוגמה (מקור נפרד באותם מספרים).

### מה להסיר או לשנות כ**מטעה / מסוכן** (גם עם sample note קטן)

| מיקום | תוכן | בעיה | המלצה |
|-------|------|------|--------|
| `metrics[]` (HE+EN) | לפני/אחרי + `~75%`, `~61%`, `₪1,700`, `67%` | נראה כ-ROI אמיתי; sample note לא מספיק bar lehavin שאין baseline | **הסר** מספרי לפני/אחרי מה-landing או העבר **רק** לדף דוגמה מבודד; ב-social proof השתמש ב-4 אגרגטים למעלה |
| `metrics[].note` | אחוזי ירידה וחיסכון ₪ | ישירות נוגד «לא להמציא חיסכון» | הסר את שדה ה-note המספרי או החלף בטקסט יכולת ללא % |
| `support`, `audienceBody`, EN mirror | «מראה כמה זמן וכסף נחסכו» / «proven savings» | טענת הוכחה עובדתית שלא נתמכת באגרגט ציבורי | רכך ל: «מציג מדדים תפעוליים» / «designed to surface operational metrics» |
| `shots[2]` caption | «הוכחת חיסכון לחברת הניהול» | מרמז דוח אמיתי | «דוח לדוגמה» או «מדדים לדוגמה» |
| `steps[2]` «מוכיחים חיסכון» | אותו דבר | החלף ב«מציגים מדדים» |
| FAQ HE/EN | «מוכיחה חיסכון» / «proves time and money saved» | טענת מוצר חזקה מדי | עדכון ניסוח כמו ב-support |
| `metricsMore` → `/savings-report` | קישור בולט מתחת למדדים | מחזק את אשלית הדוח כחלק מה-landing | אם נשארים רק אגרגטים אמיתיים — קשר לדוגמה כ«למסלול לדוגמה» בצד |

### סיכום ביקורת

המצב הנוכחי: **דיסקליימר קיים** אך **העיצוב והניסוח סביבו מדמים הצלחת לקוח**. לפי מדיניות המחקר — **אסור** לפרסם אחוזי חיסכון או לפני/אחרי כאילו הם נגזרו מפרודקשן. Social proof ציבורי = **ספירות אגרגטיביות מאומתות** (סעיף המלצה מסכמת).

---

## נספח — סכימה רלוונטית (מקור: `lib/database.types.ts`)

| טבלה | שדות מפתח למדדים |
|------|------------------|
| `clients` | `id`, `name`, `slug`, `is_active`, `plan_tier` |
| `projects` | `client_id`, `is_active`, `name`, `project_code` |
| `tickets` | `client_id`, `project_id`, `status`, `opened_at`, `closed_at`, `created_at`, `deleted_at`, `is_merged`, `is_recurring`, `source`, `source_channel`, `assigned_worker_id` |
| `ticket_logs` | `ticket_id`, `action_type` (`ASSIGNED_TO_WORKER`), `created_at`, `meta` |
| `whatsapp_messages` | `client_id`, `direction`, `message_type`, `ticket_id`, `created_at` |
| `residents` | `client_id` |
| `workers` | `client_id`, `hourly_rate` |
| `collection_charges` | `client_id`, `status`, `paid_at`, `amount` — **גבייה בלבד** |

לוגיקת north-star פנימית: `lib/ops/ops-intelligence-analytics.ts`, `lib/ops/ops-intelligence-slices.ts` (`buildFirstAssignMap`, `computeOpsSlice`).

---

## North-star / Ops checklist (סוכן)

| פריט | סטטוס |
|------|--------|
| North-star | ממפה מדדי מוצר ל-PR ציבורי מאומת — לא מספרי ROI מומצאים |
| Ops risk | אין שינוי runtime; שאילתות read-only מוגבלות |
| Bamakor smoke | N/A — מסמך תכנון בלבד |
| Paid actions | לא בוצעו |

---

*מסמך זה הוא baseline למימוש עתידי (API מדדים ציבורי + עדכון `marketing-copy`). לפני go-live: להריץ מחדש את 4 שאילתות הספירה ולעדכן עיגולים.*