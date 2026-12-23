# העלאת BINO ל-App Store (TestFlight)

מעטפת ה-iOS נמצאת ב-`ios/BINO` (SwiftUI + WKWebView, bundle `casa.bino.app`, גרסה 1.0).
הבנייה וההעלאה ל-Apple דורשות macOS + Xcode, ולכן הן רצות ב-GitHub Actions
(`.github/workflows/ios-testflight.yml`) ולא מתוך סביבת הפיתוח.

## מה צריך פעם אחת ב-App Store Connect

1. **רישום ה-bundle** — ב-Developers → Certificates, Identifiers & Profiles נרשם App ID
   `casa.bino.app` (Associated Domains מופעל, כי `BINO.entitlements` משתמש בו).
2. **רשומת אפליקציה** — ב-App Store Connect → My Apps → **+** → New App:
   Platform iOS, Name, Primary Language, Bundle ID `casa.bino.app`, SKU חופשי.
   בלי הרשומה הזו ההעלאה נכשלת ב-`no suitable application records found`.
3. **App Store Connect API Key** — Users and Access → Integrations → App Store Connect API →
   Team Keys → **+** (Access: App Manager). מורידים את `AuthKey_XXXXXXXXXX.p8` **פעם אחת בלבד**,
   ושומרים את ה-Key ID וה-Issuer ID שמופיעים במסך.

## ארבעה secrets בארגז GitHub (Settings → Secrets and variables → Actions)

| Secret | מהיכן |
| --- | --- |
| `APPLE_TEAM_ID` | Apple Developer → Membership → Team ID (10 תווים) |
| `APP_STORE_CONNECT_KEY_ID` | ה-Key ID של המפתח שיצרתם |
| `APP_STORE_CONNECT_ISSUER_ID` | ה-Issuer ID שמופיע מעל טבלת המפתחות |
| `APP_STORE_CONNECT_KEY_P8_BASE64` | `base64 -i AuthKey_XXXXXXXXXX.p8 \| pbcopy` (או `base64 -w0` בלינוקס) |

הערכים נשמרים רק ב-GitHub. אין להעלות את קובץ ה-`.p8` לריפו.

## הרצה

Actions → **iOS · TestFlight upload** → Run workflow.
- מספר הבנייה נלקח אוטומטית ממספר הריצה, כך שכל העלאה מקבלת build ייחודי.
- שדה `marketing_version` אופציונלי (למשל `1.0.1`) — ריק משאיר את הערך שבפרויקט.
- החתימה אוטומטית (`-allowProvisioningUpdates`) עם מפתח ה-API, ולכן אין צורך ב-certificate ידני.
- בסיום: ה-IPA זמין כ-artifact, והבנייה מופיעה ב-TestFlight אחרי עיבוד של Apple (5–30 דקות).

## פרסום ל-App Store (אחרי TestFlight)

ההעלאה ל-TestFlight לא מפרסמת לחנות. ב-App Store Connect ממלאים בדף הגרסה:
תיאור, מילות מפתח, **צילומי מסך** (6.9" ו-6.5" לפחות), קטגוריה, כתובת תמיכה
ו-**Privacy Policy** — `https://bino.casa/privacy` (קיים ב-`app/privacy`), וכן
**חשבון דמו לבדיקה** (האפליקציה מאחורי התחברות). אחר כך Add for Review.

## סיכונים שכדאי לסגור לפני הגשה

- **Guideline 4.2 (Minimum Functionality)** — אפליקציה שהיא בעיקר אתר עטוף ב-WKWebView
  נדחית לעיתים קרובות. כדי להקטין סיכון: ערך מקורי בתוך המעטפת (התראות push, מסך offline,
  שיתוף/מצלמה native) ותיאור שמדגיש את השימוש היומיומי בשטח.
- **Guideline 5.1.1(v)** — יש הרשמה באפליקציה (`/signup`) אך אין מחיקת חשבון בתוך האפליקציה;
  Apple דורשת מחיקה יזומה על ידי המשתמש. מומלץ להוסיף לפני ההגשה.
- **App Tracking / Encryption** — `ITSAppUsesNonExemptEncryption = NO` מוגדר, ו-`PrivacyInfo.xcprivacy`
  קיים וריק מהצהרות איסוף; לעדכן אם מתווסף analytics/ads.
