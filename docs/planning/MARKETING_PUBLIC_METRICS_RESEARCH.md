# Marketing — Public Aggregate Metrics (Social Proof)

**תאריך מחקר:** 2026-12-02  
**מקור נתונים:** Supabase production, `execute_sql` read-only (אין migrations / כתיבות).  
**היקף:** המלצות + הגדרות SQL — לא שינוי קוד.

---

## המלצה מסכמת — מה להציג בלanding (ללא שמות לקוח / PII)

**4 מדדים ציבוריים מומלצים** (אגרגט פלטפורמה, מסונן Sandbox/ניסיון):

| # | תווית ציבורית (HE) | EN | ערך גולמי (2026-12-02) | עיגול מוצע לפרסום |
|---|-------------------|-----|------------------------|-------------------|
| 1 | תקלות שטופלו בפלטפורמה | Maintenance tickets resolved | **179** | **170+** |
| 2 | בניינים ופרויקטים פעילים | Active buildings / projects | **34** | **30+** |
| 3 | הודעות וואטסאפ תפעוליות (12 חודשים) | WhatsApp ops messages (12 mo) | **899** | **850+** |
| 4 | דיירים רשומים במערכת | Residents on platform | **780*** | **750+** |

\* דיירים: מומלץ לפרסום **780** (`deleted_at IS NULL`). הספירה **868** (כולל רשומות עם מחיקה רכה) תואמת את `lib/marketing/public-stats.ts` היום — לבחור הגדרה אחת לפני go-live.

**מדדי משנה (אופציונלי, במשפט אחד + footnote):** ~**98%** מקריאות השירות נפתחו בערוץ `source_channel = whatsapp` (210 מתוך 215 תקלות) — **זה תקלות, לא הודעות**.

**לא להציג ב-social proof:** מספר חברות ניהול (רק **2** לקוחות פעילים אחרי סינון), עובדי שטח (**16**), אחוז סגירה (**83.3%**), חציון זמן לפתרון (~**25 שעות** — אמין מתמטית אך לא impressive ללא הקשר), חיובי Grow (**36** charges), כל לפני/אחרי / חיסכון ₪ / % שיפור.

---

## North-star / Ops (סוכן)

| פריט | הערה |
|------|------|
| North-star | ממפה מדדי מוצר (זמן שיוך/פתרון, חוזרים) ל-4 ספירות מאומתות — לא ROI מומצא |
| Ops risk | שאילתות read-only בלבד; לא נגע ב-runtime |
| Bamakor smoke | N/A — מסמך תכנון |
| Paid actions | לא בוצעו |

---

## כללי סינון לקוחות (Exclusion rules)

### הגדרת `prod_clients` (ברירת מחדל לכל מדד ציבורי)

```sql
-- prod_clients
SELECT c.id
FROM clients c
WHERE c.is_active = true
  AND COALESCE(c.name, '') NOT ILIKE '%sandbox%'
  AND COALESCE(c.slug, '') NOT LIKE 'bino-sandbox-%'
  AND COALESCE(c.name, '') NOT ILIKE '%demo%'
  AND COALESCE(c.name, '') NOT ILIKE '%test%'
  AND c.name <> 'ניסיון';
```

| כלל | סיבה |
|-----|------|
| `is_active = true` | טננטים מושבתים לא נספרים |
| שם מכיל `sandbox` (case-insensitive) | `BINO Sandbox` — מעבדת פיתוח (`lib/sandbox/sandbox-lab.ts`) |
| `slug` מתחיל ב-`bino-sandbox-%` | יצירת sandbox ב-`sandbox-lab-service.ts` |
| שם מכיל `demo` / `test` | לקוחות דמו סטנדרטיים |
| שם מדויק `ניסיון` | טננט הרשמה/ניסיון (נוסף 2026-12-02, 0 תקלות) |

**לא כלול בסינון ברירת מחדל:** `Bamakor` (סביבת בדיקה/דוגמה פנימית עם נפח גבוה). אופציה ל«לקוחות חיצוניים בלבד» — ראו למטה.

### לקוחות פעילים אחרי סינון (מזהי UUID בלבד — פנימי)

| client_id | plan_tier | הערה פנימית |
|-----------|-----------|-------------|
| `7573f5ad-70e5-4357-8fef-1d96ec38d169` | enterprise | נפח תקלות/WA גבוה |
| `07773bb3-4969-4bce-8ce2-faab3b26383c` | pro | פיילוט |

**מספר חברות ניהול פעילות (מסונן):** **2** — חלש ל-social proof; אל תפרסמו כמספר ראשי.

### מושלם מסינון (2026-12-02)

| לקוח (פנימי) | סיבה |
|--------------|------|
| BINO Sandbox | sandbox בשם |
| ניסיון | שם trial |

### סינון אופציונלי — רק לקוחות חיצוניים

```sql
AND COALESCE(c.name, '') NOT ILIKE 'bamakor%'
```

משאיר בעיקר טננט פיילוט יחיד; מדדי נפח יורדים משמעותית (ראו פירוט נפח פנימי).

### סינון ישויות (בנוסף ל-`client_id IN prod_clients`)

| ישות | תנאים |
|------|--------|
| **tickets** | `deleted_at IS NULL` AND `COALESCE(is_merged, false) = false` |
| **projects** | `is_active = true` AND `deleted_at IS NULL` |
| **residents** | מומלץ לפרסום: `deleted_at IS NULL` |
| **workers** | `deleted_at IS NULL` AND `is_active = true` |
| **whatsapp_messages** | **לא** למזג עם tickets; `direction` בפרודקשן = `'in'` / `'out'` (לא `inbound`) |

---

## הבחנה: הודעות / תקלות / חיובים

```
דייר ──WhatsApp──► whatsapp_messages (כל אירוע מסר ב-inbox)
                └──► tickets (קריאת שירות אחת — מחזור חיים, שיוך, סגירה)

מנהל ──Grow──► collection_charges (גבייה — לא תחזוקה)
```

| מדד | טבלה | ערך גולמי (מסונן) | הערה |
|-----|------|-------------------|------|
| הודעות WA | `whatsapp_messages` | 899 (12 ח') | 441 `in` + 458 `out`; לא כל הודעה = תקלה |
| תקלות | `tickets` | 215 סה״כ, 179 סגורות | נפרד לחלוטין מ-WA count |
| תקלות מ-WA | `tickets.source_channel` | 210 whatsapp, 5 portal | ≠ מספר הודעות |
| קישור הודעה↔תקלה | `whatsapp_messages.ticket_id` | 166 הודעות עם ticket_id | שיחות / עדכונים חוזרים |
| חיובים | `collection_charges` | 36 שורות | **לא** ל-landing תפעולי |

---

## תוצאות אגרגציה — מספרים גולמיים (2026-12-02, `prod_clients`)

### סיכום ראשי

| מדד | ערך |
|-----|-----|
| לקוחות פעילים (מסונן) | 2 |
| פרויקטים פעילים | 34 |
| דיירים (`deleted_at IS NULL`) | 780 |
| דיירים (ללא סינון מחיקה) | 868 |
| עובדים פעילים | 16 |
| תקלות (לא ממוזגות, לא נמחקות) | 215 |
| תקלות סגורות (`closed_at IS NOT NULL`) | 179 |
| תקלות פתוחות | 36 |
| אחוז סגירה (סגורות / כל התקלות) | 83.3% |
| תקלות עם `is_recurring` | 72 (~33.5%) |
| הודעות WA (כל הזמנים בטווח נתונים) | 899 |
| הודעות WA 30d / 90d | 240 / 434 |
| תקלות שנפתחו 30d / 90d | 53 / 119 |
| תקלות שנסגרו 30d / 90d | 48 / 106 |
| אירועי שיוך (`ticket_logs` ASSIGNED_TO_WORKER) | 189 |

### זמן עד פתרון (תקלות סגורות בלבד, n=179)

| סטטיסטיקה | שעות |
|-----------|------|
| חציון (`closed_at - COALESCE(opened_at, created_at)`) | **25.26** |
| ממוצע | 52.94 |
| p90 | 141.83 |

**פרסום:** רק עם footnote מתודולוגי; לא כ-headline — מושפע מעומס טננט יחיד ופיילוטים.

### WhatsApp — כיוון (`direction`)

| direction | ספירה (כל הזמנים בטווח) |
|-----------|------------------------|
| `in` | 441 |
| `out` | 458 |

### `marketing_public_stats` (שורת cache ב-DB)

| שדה | ערך | `computed_at` |
|-----|-----|---------------|
| tickets_closed | 179 | 2026-12-02T11:16:16Z |
| projects_active | 34 | |
| whatsapp_messages_12m | 899 | |
| residents_connected | 868 | |

Cache תואם לספירות למעט דיירים (ללא `deleted_at` — כמו `computeMarketingPublicStats`).

---

## הגדרות SQL מדויקות (להעתקה)

החלפת `prod_clients` ב-CTE:

```sql
WITH prod_clients AS (
  SELECT c.id FROM clients c
  WHERE c.is_active = true
    AND COALESCE(c.name, '') NOT ILIKE '%sandbox%'
    AND COALESCE(c.slug, '') NOT LIKE 'bino-sandbox-%'
    AND COALESCE(c.name, '') NOT ILIKE '%demo%'
    AND COALESCE(c.name, '') NOT ILIKE '%test%'
    AND c.name <> 'ניסיון'
)
```

**1. תקלות שטופלו (מומלץ לפרסום)**

```sql
SELECT count(*)::int AS tickets_closed
FROM tickets t
WHERE t.client_id IN (SELECT id FROM prod_clients)
  AND t.deleted_at IS NULL
  AND COALESCE(t.is_merged, false) = false
  AND t.closed_at IS NOT NULL;
-- תוצאה: 179
```

**2. פרויקטים פעילים (מומלץ לפרסום)**

```sql
SELECT count(*)::int AS active_projects
FROM projects p
WHERE p.client_id IN (SELECT id FROM prod_clients)
  AND p.is_active = true
  AND p.deleted_at IS NULL;
-- תוצאה: 34
```

**3. הודעות וואטסאפ — 12 חודשים (מומלץ לפרסום; תווית «הודעות» חובה)**

```sql
SELECT count(*)::int AS wa_messages_12mo
FROM whatsapp_messages m
WHERE m.client_id IN (SELECT id FROM prod_clients)
  AND m.created_at >= now() - interval '12 months';
-- תוצאה: 899 (במערכת הנוכחית כל ההודעות בטווח < 12 ח')
```

אופציונלי — רק נכנסות מדיירים:

```sql
AND m.direction = 'in'  -- 441 ב-12 ח'
```

**4. דיירים (מומלץ לפרסום)**

```sql
SELECT count(*)::int AS residents
FROM residents r
WHERE r.client_id IN (SELECT id FROM prod_clients)
  AND r.deleted_at IS NULL;
-- תוצאה: 780
```

**תקלות ממקור WhatsApp (מדד משני — לא להחליף בספירת הודעות)**

```sql
SELECT count(*)::int
FROM tickets t
WHERE t.client_id IN (SELECT id FROM prod_clients)
  AND t.deleted_at IS NULL
  AND COALESCE(t.is_merged, false) = false
  AND t.source_channel = 'whatsapp';
-- תוצאה: 210
```

**עובדים פעילים (לא ל-headline)**

```sql
SELECT count(*)::int FROM workers w
WHERE w.client_id IN (SELECT id FROM prod_clients)
  AND w.deleted_at IS NULL AND w.is_active = true;
-- תוצאה: 16
```

**חציון זמן לסגירה**

```sql
SELECT percentile_cont(0.5) WITHIN GROUP (
  ORDER BY EXTRACT(EPOCH FROM (closed_at - COALESCE(opened_at, created_at))) / 3600.0
) AS median_hours
FROM tickets t
WHERE t.client_id IN (SELECT id FROM prod_clients)
  AND t.deleted_at IS NULL
  AND COALESCE(t.is_merged, false) = false
  AND t.closed_at IS NOT NULL;
-- תוצאה: ~25.26
```

---

## פירוט נפח לפי טננט (פנימי — לא לפרסום)

| טננט | tickets | wa_msgs | residents | projects פעילים |
|------|---------|---------|-----------|----------------|
| Bamakor | 178 | 879 | 812 | 17 |
| סביון | 37 | 20 | 56 | 17 |
| BINO Sandbox (מוחרג) | 7 | 0 | 1 | 1 |
| ניסיון (מוחרג) | 0 | 0 | 0 | 0 |

רוב המדדים הציבוריים מושפעים מטננט enterprise יחיד — לכן עדיף ניסוח «בפלטפורמה» / «מצטבר» ולא «לקוחות מרוצים».

---

## מדדים להסתיר (רגיש / קטן / מטעה)

| מדד | ערך / סיבה |
|-----|------------|
| חברות ניהול | 2 — חושף גודל מוקדם מדי |
| עובדי שטח | 16 |
| אחוז סגירה כשיווק | 83.3% — פתוחות בתהליך מעוותים |
| חציון ~25h כ-hero | בלי baseline «לפני BINO» |
| שיעור חוזרים 33% | `is_recurring` — לא «שיפור» |
| collection_charges | גבייה ≠ תחזוקה |
| לפני/אחרי, ₪ חיסכון, % ללא מנהל | אין baseline מאומת בפרודקשן |

---

## סכימה (טבלאות רלוונטיות)

| טבלה | שדות למדדים |
|------|-------------|
| `clients` | `id`, `name`, `slug`, `is_active`, `plan_tier` |
| `projects` | `client_id`, `is_active`, `deleted_at` |
| `tickets` | `client_id`, `status`, `opened_at`, `closed_at`, `created_at`, `deleted_at`, `is_merged`, `is_recurring`, `source_channel` |
| `whatsapp_messages` | `client_id`, `direction` (`in`/`out`), `ticket_id`, `created_at` |
| `residents` | `client_id`, `deleted_at` |
| `workers` | `client_id`, `is_active`, `deleted_at` |
| `ticket_logs` | `action_type = 'ASSIGNED_TO_WORKER'` — זמן עד שיוך פנימי בלבד |
| `collection_charges` | גבייה — לא social proof תפעולי |
| `marketing_public_stats` | cache ל-4 מדדים (`id = 'latest'`) |

קוד יישום עתידי: `lib/marketing/public-stats.ts` (סינון sandbox תואם; דיירים ללא `deleted_at`).

---

## ביקורת marketing-copy (read-only)

- **להשאיר:** `proofPoints` ללא מספרים; `sampleNote` על כרטיסי דוגמה.
- **להימנע ב-landing:** מספרי לפני/אחרי, % חיסכון, ₪, «מוכיח חיסכון» — לא נתמכים באגרגט ציבורי למעלה.

---

*לפני go-live: להריץ מחדש את 4 שאילתות הספירה, לעדכן עיגולים, וליישר הגדרת דיירים (780 מול 868) עם הקוד.*