# BINO Access — PalGate / חניונים — Phase 1 Feasibility

**תאריך:** 2026-12-02  
**סטטוס:** מחקר בלבד — אין מודול מלא, אין Deploy ל־Production, אין רכישת שירותים.  
**עיקרון:** One platform, one workspace, minimum friction.  
**הפרדה חשובה:** הצגת ממשק PAL ≠ סנכרון נתונים / זיכרון תפעולי ב־BINO.

---

## 0) סיכום מנהלים

| שאלה | תשובה |
|------|--------|
| האם iframe אפשרי בפועל? | **טכנית כן** (POC נצבע; אין X-Frame על ה־HTML). **משפטית לא** — תנאי השימוש של PAL §5.3 / §7.6 אוסרים iframe באתר חיצוני. |
| האם זה מספיק למוצר? | Embed **נעצר**. Phase 2 = deep-link לפורטל הרשמי מ־`/parking` בלבד. |
| Remote Browser? | לא בנתיב הנוכחי (ToS + עלות; דורש אישור בעלים אם יישקל בעתיד). |
| המלצה | **Deep-link בלבד** עד אישור כתוב מ־PAL או API רשמי. לא להרחיב Linked Device כתחליף לניהול הרשאות. |
| North-star | Deep-link מפחית חיכוך חלקית; **לא** מעמיק זיכרון תפעולי. |

---

## 1) מה נבדק (שיטה)

1. כותרות HTTP ל־`https://portal.pal-es.com/` ו־`/p3/` (`curl -sSI`).
2. מבנה SPA Angular תחת `/p3` (runtime / polyfills / scripts / main).
3. חיפוש frame-busting ב־`main.*.js` (`frameElement`, `top.location`, `self!==top`, `frame-ancestors`).
4. POC מקומי: דף HTML עם `<iframe src="https://portal.pal-es.com/">` מ־`http://127.0.0.1:8765` ומ־`file://`.
5. צילומי מסך Headless Chrome (לא שינוי בהרשאות רכבים; לא הוזנו סיסמאות).
6. סקירת קוד BINO הקיים: `lib/palgate/*`, `/parking`, middleware allowlist, `docs/VENDOR_INTEGRATIONS_TRACKER.md`.
7. מחקר תמחור ציבורי: Browserbase, Browserless, Kasm (ללא רכישה).

**לא בוצע (בכוונה):** התחברות לחשבון אמיתי, שינוי רכבים, Reverse Proxy להסרת כותרות, שימוש ב־API פנימי לא מתועד לניהול הרשאות, הקמת תשתית בתשלום.

---

## 2) אפשרות A — iframe

### 2.1 תוצאות בדיקות

| בדיקה | תוצאה |
|--------|--------|
| `X-Frame-Options` | **לא נשלח** על תשובת ה־HTML של הפורטל |
| `Content-Security-Policy` / `frame-ancestors` | **לא נשלח** על תשובת ה־HTML שנבדקה |
| טעינה ב־iframe | **הצלחה חזותית** — מסך LOGIN TO YOUR ACCOUNT נצבע במלואו |
| Session persistence | **לא אומת** (אין Login אמיתי בשלב זה) |
| Third-party cookies | **סיכון פתוח** — Safari ITP / Chrome 3P cookie phaseout / PWA עלולים לשבור Session בתוך iframe גם אם Login נראה |
| התחברות רגילה | הפורטל מציג Email/Password רשמי; 2FA אם קיים אצל הלקוח — **לא נעקף** (נשאר בתוך PAL) |
| גישת הורה ל־DOM | `contentDocument=null` / cross-origin — **צפוי ותקין** |
| Frame-busting בקוד | `frameElement` ב־main הוא עזר Tabbability של Angular CDK, **לא** `top.location` redirect |
| Chrome (desktop headless) | POC עובד |
| Safari / iOS / PWA | **לא אומת במכשיר** — חובה לפני GA |

### 2.2 צילומי POC

![iframe POC file://](./assets/palgate-iframe-poc-file.png)

![iframe POC http://127.0.0.1](./assets/palgate-iframe-poc-http.png)

### 2.3 מסקנת iframe

**הטמעה ויזואלית אפשרית היום.** זה משנה את המסקנה הישנה ב־Vendor Tracker («נדחה בגלל X-Frame») — הסירוב הקודם לא התבסס על POC חי.

**POC טכני תקף, אבל Phase 2 עצר את ה־embed** אחרי מציאת איסור מפורש ב־ToS (§5.3 / §7.6) — ראו סעיף 10.

---

## 3) אפשרות B — Embedded Remote Browser

רלוונטי **רק אם** iframe נכשל ב־Session/מובייל/ToS, או אם נדרש בידוד מוחלט של Session מצד השרת.

| פתרון | עלות (ציבורי, משוער) | אבטחה / בידוד | 2FA / Login | מובייל | Session | הטמעה ב־BINO | Next/Vercel | תחזוקה |
|--------|----------------------|----------------|-------------|--------|---------|--------------|-------------|--------|
| **Browserbase Live View** | Free→Dev $20/mo (100h אח״כ ~$0.12/h); Startup $99/mo (500h ~$0.10/h) | ספק צד ג׳; Session URL = שליטה בדפדפן | משתמש מתחבר ידנית ב־Live View | Docs: embedding incl. mobile | ספק מנהל; timeout לפי session | iframe ל־`debuggerFullscreenUrl` | API משרת BINO | נמוכה־בינונית |
| **Browserless** | Free; Prototyping ~$25/mo; Starter ~$140/mo; Scale ~$350/mo (יחידות/שעות) | דומה | ידני ב־stream | תלוי hybrid/stream | מגבלת אורך session לפי תוכנית | אפשרי | דומה | בינונית |
| **Kasm Cloud** | ~$5–$10/user/mo; Cloud מינ׳ ~25 users | בידוד חזק (VDI) | מלא בדפדפן מרוחק | טוב יחסית (streaming) | פרופילים | Embed/stream | לא native ל־Vercel — שירות חיצוני | בינונית־גבוהה אם self-host |
| **Kasm / Guacamole / noVNC self-host** | Compute (VPS) + זמן אדם | תלוי הקשחה | כן | בינוני | כן | iframe/VNC | **לא מתאים ל־Vercel serverless** — צריך VM תמיד־דולק | **גבוהה** — לא מומלץ ל־BINO כעת |
| **Apache Guacamole / noVNC גולמי** | תשתית עצמית | דורש הקשחה מלאה | כן | חלש יותר | כן | כן | לא על Vercel | גבוהה |

**העדפה אם B נדרש:** Browserbase (או Browserless) עם **session on-demand** — נפתח רק בכניסה ללשונית חניונים, נסגר אחרי idle (למשל 10–15 דק׳).  
**לא** self-host Guacamole/Kasm בלי צוות infra — עלות התחזוקה גבוהה מהמסחרי ל־BINO הנוכחי.

**איסורי brief:** אין לעקוף CAPTCHA/2FA של PAL; אין להקליט מסכי Login; אין לשמור סיסמאות PAL ב־Supabase; URL של Live View חייב להיות קצר־חיים ומונפק בשרת בלבד.

---

## 4) עלויות משוערות (Remote Browser בלבד)

הנחות שימוש לחברת ניהול אחת (מנהל פעיל):

| תרחיש | דקות/חודש | שעות דפדפן |
|--------|-----------|------------|
| נמוך | ~30 דק׳ | 0.5h |
| בינוני | ~3 שעות | 3h |
| גבוה | ~15 שעות | 15h |

עלויות **Browserbase-like** (~$0.10–0.12/h אחרי included; או צריכה מתוך מכסת Startup):

| חברות | נמוך | בינוני | גבוה | הערה |
|-------|------|--------|------|------|
| 1 | ≈ $0–20 | ≈ $20 | ≈ $20–22 | כמעט תמיד נכנס ל־Developer floor |
| 10 | ≈ $20 | ≈ $20–30 | ≈ $30–50 | מקביליות חשובה יותר משעות |
| 50 | ≈ $20–99 | ≈ $99 | ≈ $99–150+ | Startup + overage / Scale |
| 100 | ≈ $99 | ≈ $99–200 | ≈ $200–400+ | תלוי concurrency בצהריים |

**iframe (אפשרות A):** עלות תשתית שולית (~$0) מעבר ל־BINO הקיים.  
**Kasm Cloud Teams** ל־100 מנהלים: סדר גודל $1,000/mo (אם per-user) — יקר משמעותית מ־usage-based browser hours לשימוש ספורדי.

**רווחיות:** לשימוש ספורדי של מנהלים, **iframe עדיף כלכלית**. Remote Browser מוצדק רק כ־fallback או לפיילוט קטן עם תקרת תקציב.

---

## 5) מצב קיים ב־BINO (ארכיטקטורה)

היום קיים **פיילוט סביון נפרד**:

- `lib/palgate/*` — Linked Device + derived token → `api1.pal-es.com` (**לא API מסחרי רשמי**).
- `/parking` — רישום לוחיות מקומי + `open-gate`.
- Middleware / nav — `parking` רק ל־allowlist / `palgate_enabled`.

זה **לא** ניהול הרשאות דרך פורטל PAL, ו**אין** לטעון שהוא תחליף ל־Management UI.

### BINO Access (מודולרי — הצעה ל־Phase 3/4)

הפרדה לוגית (טבלאות/שירותים עתידיים — **לא מיושם בשלב זה**):

| שכבה | אחריות |
|------|---------|
| Parking Management | בניינים, חניונים, לוחיות BINO (אופציונלי) |
| Gate Providers | `pal` / עתידי `ofer` / … |
| Provider Connections | קישור client ↔ ספק, סטטוס, לא סיסמאות PAL |
| Authentication Sessions | מצביע ל־session חיצוני (iframe user-owned / remote browser id) + timeout |
| Building Associations | חניון ↔ בניין ↔ ספק |
| Audit Logs | פעולות BINO בלבד (פתיחת לשונית, חיבור/ניתוק) — **בלי** טענה לתיעוד CRUD בתוך PAL |

```text
[BINO UI: חניונים]
        │
        ├─ A: iframe → portal.pal-es.com (user PAL login)
        ├─ B: (optional) Remote browser Live View → same portal
        └─ (separate pilot) Linked Device open-gate — לא Management
```

---

## 6) אבטחה ופרטיות

| כלל | יישום מוצע |
|-----|------------|
| אין סיסמאות PAL ב־Supabase | Login רק בתוך ממשק PAL |
| אין Cookies/tokens של PAL בצד לקוח BINO | iframe/remote מנהלים Session שלהם; BINO לא קורא אותם |
| אין שיתוף Session בין מנהלים/חברות | connection per `client_id` + user; remote browser session מבודד |
| 2FA | נשאר אצל PAL |
| אין הקלטת Login | לכבות recording בספק remote אם מופעל |
| Session timeout | idle close ל־remote; ל־iframe — הסתמכות על timeout של PAL + הודעת BINO |
| RBAC BINO | לשונית לפי תפקיד / `enabled_nav_features` |
| Audit | `parking_portal_opened`, `provider_connect_clicked`, `provider_disconnect` |
| אין Reverse Proxy להסרת כותרות | מאושר כ־forbidden |
| אין API לא מתועד לניהול | Management = פורטל רשמי בלבד |

---

## 7) מגבלות מובייל / PWA

- iframe: סיכון גבוה יותר ל־cookie partitioning ב־Safari.
- מקלדת / מסכי Login צפופים בתוך iframe מוטמע.
- PWA standalone: third-party iframe עלול להתנהג שונה מ־Safari רגיל.
- Remote browser streaming: עובד אבל צורך רשת + עלות; UX פחות «native».
- **גיבוי חובה בכל מקרה:** כפתור «פתח את פורטל PAL בחלון חדש».

---

## 8) הצגת ממשק PAL מול סנכרון ל־BINO

| יכולת | iframe / Remote | סנכרון אמיתי ל־BINO |
|--------|-----------------|---------------------|
| הוספת/הסרת רכב | בממשק PAL | לא (אלא אם API רשמי) |
| משתמשי הרשאה | בממשק PAL | לא |
| רשימת רכבים ב־BINO | לא אוטומטי | דורש API / ייצוא |
| זיכרון תפעולי / המלצות | לא | דורש נתונים ב־BINO |
| open-gate פיילוט | נפרד (Linked Device) | לא Management |

**מסקנה מוצרית:** Phase 1–2 פותרים **חיכוך** («לא לצאת מ־BINO»). הם **לא** מחזקים north-star metrics עד שיש מקור נתונים נתמך.

---

## 9) ארכיטקטורה מומלצת (מעודכן אחרי ToS)

1. **ברירת מחדל (Phase 2):** לשונית «חניונים» → CTA **deep-link** ל־`https://portal.pal-es.com/` בחלון/לשונית חדשה (ללא iframe) + פיילוט Linked Device משני.
2. **אין Remote Browser** שמציג את תוכן PAL — גם זה «הצגת תוכן» בניגוד ל־ToS, וגם עלות חוזרת.
3. **אל תערבב** open-gate Linked Device עם Management באותו CTA בלי תווית סיכון ברורה.
4. שמור abstraction `GateProvider` לעתיד — מימוש Management כרגע: `pal_portal_deeplink` בלבד. `pal_portal_embed` רק אחרי אישור כתוב מ־PAL.

---

## 10) Phase 2 stop — איסור iframe בתנאי השימוש של PAL (2026-12-02)

**עצירה לפי brief:** «במקרה של איסור מפורש, עצור ודווח.»

מקורות רשמיים (עדכון אחרון 9 באוקטובר 2025):

- [תנאי שימוש (עברית)](https://www.pal-es.com/he/terms/)
- [Terms of Use (English)](https://www.pal-es.com/terms/)

ציטוטים מפורשים:

| סעיף | נוסח |
|------|------|
| **§5.3 (EN)** | “It is forbidden to display the Application’s Content in external sites (e.g., via iframe) or to alter the interface design.” |
| **§5.3 (HE)** | «חל איסור להציג את תכני האפליקציה באתרים חיצוניים (למשל, באמצעות iframe) או לשנות את עיצוב הממשק.» |
| **§7.6 (EN)** | “it is prohibited to display Content from the Application within a visible or hidden ‘frame’ (iframe)…” |
| **§7.6 (HE)** | «חל איסור להציג תכנים מהאפליקציה בתוך “מסגרת” (iframe) גלויה או נסתרת…» |

**מסקנה:** למרות ש־POC טכני (Phase 1) הצליח לצבוע את Login בתוך iframe, **הנתיב אסור משפטית**. אין להטמיע iframe ב־BINO ואין לעקוף (Reverse Proxy / Remote Browser שמציג את אותו תוכן).

**מה כן מותר ב־Phase 2:** deep-link לפורטל הרשמי בלשונית/חלון נפרד מהדפדפן של המנהל — שימוש רגיל באפליקציית PAL, בלי הצגה בתוך מסגרת באתר BINO.

**מימוש:** [`app/(manager)/parking/page.tsx`](../../app/(manager)/parking/page.tsx) — כרטיס ראשי «ניהול בפורטל PAL» + פיילוט Linked Device משני.

---

## 11) חסמים שדורשים החלטת בעלים

1. **אישור כתוב מ־PAL** להטמעת iframe / שותפות API — בלי זה Management נשאר deep-link בלבד.
2. **האם מספיק «workspace אחד»** עם deep-link (חיכוך נמוך חלקי) מול דרישה לסנכרון / זיכרון תפעולי.
3. **אין תקציב Remote Browser** בנתיב הנוכחי (ToS + עלות).
4. **היקף פיילוט** Linked Device (סביון) מול שיווק Management כ־deep-link לכל לקוח עם `parking` ב־nav.

---

## 12) שלבים הבאים

| Phase | מצב | פעולה |
|-------|-----|--------|
| 1 Research | **הושלם** | iframe נצבע טכנית |
| 2 ToS + deep-link | **הושלם מקומית** | עצירת embed; CTA לפורטל הרשמי ב־`/parking` |
| 3 Architecture | מושהה | רק אחרי אישור כתוב מ־PAL או API רשמי |
| 4 Full module | **חסום** | אין Merge/Deploy ל־Production בלי אישור |

---

## 13) רשימת בדיקה לבעלים (ידנית — בלי שינוי הרשאות רכבים)

הרצה מקומית: `npm run dev` → התחברות ללקוח עם לשונית «חניונים» (`parking` / `palgate_enabled`).

| # | תרחיש | מה לבדוק | תוצאה (למלא) |
|---|--------|-----------|---------------|
| 1 | Chrome desktop | מ־`/parking` → «פתח פורטל PAL» → Login בחשבון מורשה | |
| 2 | ניהול רכבים | צפייה במסכי רכבים/שערים בפורטל (בלי לשנות הרשאות) | |
| 3 | מעבר בין שערים | ניווט בין שערים שכבר קיימים בחשבון PAL | |
| 4 | Session אחרי רענון | רענון לשונית הפורטל — האם נשאר מחובר | |
| 5 | יציאה/חזרה ל־BINO | חזרה ל־`/parking` ואז שוב לפורטל | |
| 6 | Safari iPhone | אותו deep-link מ־BINO (או מ־PWA) | |
| 7 | BINO PWA | התקנה/מצב standalone → פתיחת פורטל | |
| 8 | אין שינוי נתונים | לא להוסיף/להסיר רכבים ולא לשנות הרשאות בבדיקה | |

רשמו כאן בעיות cookies/Session בלשונית PAL **עצמאית** (לא iframe):

- Chrome:
- Safari iPhone:
- PWA:

---

## 14) Ops checklist (Phase 2 מקומי)

- Profiling: שינוי UI בלבד — ללא שאילתות חדשות.
- Logs / Bamakor smoke: **N/A** — אין Deploy ל־Production.
- Paid actions: **לא בוצעו**.
- Middleware / auth / RLS: **לא נגעו**.

---

*מקורות תמחור ציבוריים (עלולים להשתנות): [Browserbase Pricing](https://www.browserbase.com/pricing), [Browserbase Live View](https://docs.browserbase.com/platform/browser/observability/session-live-view), [Browserless Pricing](https://www.browserless.io/pricing/), [Kasm Cloud vs Server](https://kasm.com/cloud-vs-server).*  
*תנאי שימוש PAL: [he/terms](https://www.pal-es.com/he/terms/) · [en/terms](https://www.pal-es.com/terms/).*
