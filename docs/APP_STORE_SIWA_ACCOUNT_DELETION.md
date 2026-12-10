# App Store — Sign in with Apple + account deletion

**Track:** BINO-72 / App Store P0-5 + P0-6  
**Scope:** Web login + Settings deletion used by the `ios/BINO` WKWebView shell.

## What shipped in product

| Surface | Behavior |
|---------|----------|
| `/login` (iOS shell / iOS Safari) | **המשך עם Apple** equal height to Google; password login kept for App Review |
| `/login` (desktop) | Google + password (SIWA not required outside the iOS app) |
| Settings | **מחק חשבון** → confirm phrase → `POST /api/account/delete` |
| Delete API | Revokes SIWA tokens when possible, deletes push + Google Calendar link, then `auth.admin.deleteUser` |

Native shell OAuth allowlist includes `appleid.apple.com` (JS + Swift).

## Owner / reviewer configuration (required before SIWA works live)

### 1) Apple Developer

1. App ID `casa.bino.app` with **Sign in with Apple** capability.  
2. **Services ID** for web/OAuth (e.g. `casa.bino.app.web`) — Website URLs:  
   - Domains: your Supabase Auth host (e.g. `<ref>.supabase.co`)  
   - Return URL: `https://<ref>.supabase.co/auth/v1/callback`  
3. **Key** (Sign in with Apple) → download `.p8`, note Key ID + Team ID.

### 2) Supabase Auth

1. Authentication → Providers → **Apple** → enable.  
2. Client IDs: Services ID first (web OAuth), then App ID if using native later.  
3. Secret: generate Apple client secret (6‑month rotation) from the `.p8` and paste into Supabase.  
4. Redirect URLs allow-list:  
   - `https://bino.casa/auth/callback`  
   - `bino://auth/callback`

### 3) Vercel env (for server-side token revoke on delete)

| Variable | Purpose |
|----------|---------|
| `APPLE_TEAM_ID` | Already used for AASA; also signs revoke JWT |
| `APPLE_SIGN_IN_CLIENT_ID` | Services ID (same as Supabase web client id) |
| `APPLE_SIGN_IN_KEY_ID` | Key ID from Apple |
| `APPLE_SIGN_IN_PRIVATE_KEY` | Full `.p8` PEM (`\n` escapes OK) |

Without these four, account deletion still completes; SIWA revoke is skipped (`apple_revoke.status=skipped`) per Apple TN3194 when no token/credentials exist.

## App Review notes (suggested)

- Primary demo login: **email + password** (not OAuth).  
- On iOS shell, Google and Apple buttons are both present; SIWA uses the same ASWebAuthenticationSession bridge as Google.  
- Account deletion: Settings → scroll to **מחק חשבון** → type `מחק חשבון` → confirm.

## Ops / safety

- No middleware / tenant-resolution changes.  
- No paid actions.  
- Delete does **not** wipe the tenant/client — only the signed-in auth user.
