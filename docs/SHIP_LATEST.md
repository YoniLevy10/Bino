# Ship latest — every platform

**Source of truth:** `origin/main`. If it is not on `main`, it is not the latest product.

When the owner says **push / תדחוף / תעלה**, that means the latest `main` on every platform BINO actually uses — not a preview URL, not an old TestFlight build, not a side branch.

## Platforms

| Platform | What users open | How latest arrives |
|----------|-----------------|--------------------|
| Web | `https://bino.casa` | Merge to `main` → Vercel Production |
| Agent alias | `https://bamakor.vercel.app` | Same Production deployment (browser 308 → `bino.casa`) |
| PWA (home screen) | Same site + `public/sw.js` | Same Production deploy. Bump `CACHE_VERSION` in `sw.js` when the worker itself changes |
| iOS TestFlight / App Store | `ios/BINO` WKWebView of `bino.casa` | **Web UI updates with Production.** Native shell changes need a new TestFlight build |
| Staging | `staging` branch / local | Must not be treated as Production. Keep it from drifting if used for QA |
| Android | — | No Android app in this repo |

There is no separate resident/worker native app. Those surfaces are the same web app.

## Why TestFlight looked stale

The iOS shell used to open `https://bino.casa/` (the public marketing site). Production web work lives behind login (`/dashboard`, tickets, nav). Opening marketing made TestFlight look like an old product.

Installed TestFlight builds already send user-agent `BinoIOS`. After this ships to Production, those installs are redirected from marketing to `/login` without waiting for a new IPA. The next native build also opens `/dashboard` and reloads ignoring local cache.

## Feature parity in the iOS app

Web changes reach installed apps with Production, but some flows need care inside WKWebView:

- Email verification includes a typed code; links use `buildLoginLink` on `bino.casa`.
- Generated files go through `saveGeneratedFile`, print documents through `printHtmlInApp`.
- Build 8 adds native confirm/prompt dialogs, the share sheet, printing, and keeps a link that cold-starts the app. Older builds ignore `window.confirm`.

## Push checklist (owner said push)

1. Confirm `HEAD` is the intended latest, based on `origin/main` (no leftover side-branch-only work).
2. `npm run ship:status` — Production SHA, iOS shell routing, open PRs.
3. Merge/deploy web to `main` so `bino.casa` updates. Preview URLs are not proof.
4. `npm run test:bamakor-smoke` + Vercel runtime errors.
5. If `ios/` changed since the last TestFlight build: upload a new build (`CURRENT_PROJECT_VERSION` must increase). GitHub Action **iOS · TestFlight upload** is manual (`workflow_dispatch`) and needs owner approval that turn (macOS minutes can bill) plus the four App Store Connect secrets.
6. Open PRs that never merged are **not** latest. Rebase onto `main` or close them. Do not merge a stale branch that rewrites unrelated `main` commits (example: old `app-store-upload` vs current WhatsApp fixes).

## GitHub secrets for TestFlight (one-time)

`APPLE_TEAM_ID`, `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_KEY_P8_BASE64`.

As of this writing the repo had **zero** Actions secrets, so CI cannot upload until the owner adds them.

## Open work that is not on main

Keep a single queue. Rebase onto current `main` before merge:

- Mobile bottom-nav fit (also landed in this ship branch from the useful part of that PR)
- Sign in with Apple + account deletion
- PrivacyInfo / tracking strip
- APNs + native camera
- App Review demo pack
- TestFlight GitHub Action (this ship branch ports the workflow onto current `main`)

Do not run several iOS versions in parallel. One `main`, one TestFlight pipeline, one Production site.
