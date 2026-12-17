# iOS shell — APNs + native elevation

Companion to the App Store WKWebView shell in `ios/BINO` (`casa.bino.app`).

## What shipped

| Layer | Behavior |
|-------|----------|
| Native | `UNUserNotificationCenter` + remote notification registration; token uploaded after login |
| API | `POST /api/push/native/register` (session + write role) stores `native_push_tokens` |
| Dual-send | `notifyNewTicketPush` sends **VAPID** (PWA) and **APNs** (shell) when each is configured |
| Camera | Swift `UIImagePickerController` → `POST /api/tickets/attachments` (uses camera usage string) |
| Ops strip | SwiftUI strip (dashboard / tickets / camera + open-ticket chips) via `GET /api/native/ops-strip` |
| Deep links | Universal Links / `bino://` / notification `url` → in-app WebView route |

## Vercel / server secrets (do **not** commit)

Create an Apple Push Key (.p8) in [Apple Developer → Keys](https://developer.apple.com/account/resources/authkeys/list) with **Apple Push Notifications service (APNs)** enabled. Then set:

| Variable | Example / notes |
|----------|-----------------|
| `APNS_KEY_ID` | 10-character Key ID |
| `APNS_TEAM_ID` | 10-character Team ID (may match `APPLE_TEAM_ID`) |
| `APNS_PRIVATE_KEY` | Full `.p8` PEM; in Vercel use literal `\n` for newlines |
| `APNS_BUNDLE_ID` | Optional; default `casa.bino.app` |
| `APNS_PRODUCTION` | Exact `true` for `api.push.apple.com`; omit/false → sandbox |

Also required for Universal Links (already documented): `APPLE_TEAM_ID`.

**Paid-action note:** Creating the free APNs auth key inside an existing Apple Developer membership is configuration, not a new purchase. Do not buy extra Apple/Vercel billable products without owner written approval.

## Apple portal checklist (owner Mac)

1. App ID `casa.bino.app` → enable **Push Notifications** + Associated Domains.
2. Entitlements include `aps-environment` (Xcode may rewrite development vs production per profile).
3. For TestFlight / App Store archives, use a **distribution** profile (production APNs) and set `APNS_PRODUCTION=true` on Vercel.
4. Physical device required for APNs + camera; Simulator is insufficient for push delivery proof.

## How to test on device

1. Open `ios/BINO.xcodeproj` on a Mac with Team ID set (`DEVELOPMENT_TEAM`).
2. Run on a physical iPhone (Push capability + camera).
3. Sign in as a manager → allow notifications when prompted.
4. Confirm a row appears in `native_push_tokens` for that `user_id` / `client_id` (service-role / SQL editor).
5. Open a new ticket (WhatsApp or dashboard) for that tenant → lock-screen alert should arrive.
6. Tap the notification → app opens the ticket/dashboard route in the WebView.
7. From the native strip, tap **צלם**, capture a photo → it attaches to the newest open ticket (or the ticket selected via JS bridge).
8. Confirm the ops strip shows open tickets after login (not WebView-only chrome).

## Related code

- `lib/push/apns.ts` — HTTP/2 sender
- `lib/push/native-push-tokens.ts` — upsert / exclusivity
- `lib/push/push-notifications.ts` — dual-send on new ticket
- `supabase/migrations/160_native_push_tokens.sql`
- `ios/BINO/BinoPushManager.swift`, `BinoOpsStripView.swift`, `BinoCameraCapture.swift`
