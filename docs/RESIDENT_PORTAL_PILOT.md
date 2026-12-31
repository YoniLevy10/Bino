# פורטל דיירים — פיילוט והפעלה

## מה יושם (ענף `cursor/resident-portal`)

1. **זהות והרשאות** — `resident_portal_memberships`, כניסה בקישור בניין + Phone OTP (SMS מספרי), Email OTP כגיבוי, `requireResidentContext`.
2. **מידע בניין** — הודעות, מתקנים, מסמכים עם `visibility=residents`.
3. **תשלומים** — רשימת חיובים מפורסמים + תשלום דרך `/pay/[token]` הקיים.
4. **תקלות ובוט** — טופס, שיחה, שירות יצירה משותף, מידרג deep-link (ללא API הזמנות).
5. **ניהול** — קישור פתוח לבניין במסך פרויקט (להעתקה / וואטסאפ).

## מיגרציות להרצה (לפני פיילוט)

```
107_resident_portal_foundation.sql
108_resident_portal_content.sql
109_resident_portal_payments.sql
110_resident_portal_tickets.sql
117_resident_portal_phone_otp.sql
```

**חסימה:** בסביבת הסוכן אין `supabase link` — יש להריץ מול הפרויקט המקושר אצלכם ולאמת עם `npm run db:types`.

## הפעלת פיילוט — בניין אחד

1. בחרו פרויקט יחיד.
2. במסך פרויקט → פעולות מתקדמות → **קישור לאזור אישי לדיירים**: העתיקו / שלחו בוואטסאפ (מפעיל את הפורטל אוטומטית).
3. שלחו את הקישור בקבוצת הוואטסאפ של הוועד.
4. דייר נכנס עם **טלפון רשום** + **סיסמה מספרית חד־פעמית** שנשלחת ב-SMS (משתנה בכל בקשה).
5. ודאו addon גבייה + Grow ללקוח אם בודקים תשלומים.
6. אל תפעילו פרויקטים נוספים לפני משוב ומדדים.

מיגרציה נוספת לכניסת טלפון: `117_resident_portal_phone_otp.sql`.

## מדדים

- הצלחת כניסה (OTP)
- הפעלת הזמנות
- השלמת תשלום (סטטוס שרת, לא URL)
- שגיאות הרשאה (403 בין לקוחות/דירות)
- פתיחת קריאה (כולל idempotency)
- ביצועי טעינת `/resident`

## בדיקות קבלה חובה

ראו `docs/archive/2026-completed-plans/BINO_Resident_Portal_Plan_HE.md` §11. יחידות רצות: `tests/resident-portal-*.test.ts`, `tests/midrag-external-search.test.ts`.

## מחוץ לפיילוט

הוראת קבע, יצירת חיובים חודשיים אוטומטית, הזמנת מתקנים, Midrag booking API.
