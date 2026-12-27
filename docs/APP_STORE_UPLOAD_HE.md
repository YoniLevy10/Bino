# העלאת BINO ל-App Store (TestFlight)

מעטפת ה-iOS נמצאת ב-`ios/BINO` (SwiftUI + WKWebView, bundle `casa.bino.app`).
האתר עצמו מתעדכן מ-`main` ב-Vercel. TestFlight צריך בנייה חדשה רק כשמשתנה הקוד ב-`ios/`.

תהליך הדחיפה לכל הפלטפורמות: [`SHIP_LATEST.md`](SHIP_LATEST.md).

## מה צריך פעם אחת ב-App Store Connect

1. **רישום ה-bundle** — App ID `casa.bino.app` עם Associated Domains.
2. **רשומת אפליקציה** ב-App Store Connect ל-bundle הזה.
3. **App Store Connect API Key** (Access: App Manager). שומרים Key ID, Issuer ID, ואת קובץ ה-`.p8` פעם אחת.

## ארבעה secrets ב-GitHub Actions

| Secret | מהיכן |
| --- | --- |
| `APPLE_TEAM_ID` | Apple Developer → Membership → Team ID |
| `APP_STORE_CONNECT_KEY_ID` | Key ID של מפתח ה-API |
| `APP_STORE_CONNECT_ISSUER_ID` | Issuer ID |
| `APP_STORE_CONNECT_KEY_P8_BASE64` | `base64 -i AuthKey_XXXXXXXXXX.p8` |

אין להעלות את קובץ ה-`.p8` לריפו.

## הרצה

רק אחרי אישור כתוב של הבעלים באותו תור (runner של macOS עלול לחייב דקות Actions):

Actions → **iOS · TestFlight upload** → Run workflow.

מספר הבנייה הוא `max(CURRENT_PROJECT_VERSION, 3, last App Store Connect build + 1)`. לא משתמשים ב-`github.run_number` כי הריצה הראשונה יכולה להיות 1.

## אחרי TestFlight

העלאה ל-TestFlight אינה פרסום לחנות. הגשה ל-App Store דורשת צילומי מסך, מדיניות פרטיות (`https://bino.casa/privacy`), וחשבון דמו.
