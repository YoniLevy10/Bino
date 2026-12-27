<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Base44 sandbox (dev preview)

- App: `docker compose -f docker-compose.base44.yml up -d` → `next dev` from the bind-mounted source on host port 3000. Dependencies install into the repo's `node_modules` on first start.
- Data: a **local** Supabase stack, not production. Start it once with `npx supabase start` (host port 54321) from a project dir holding `config.toml` + `supabase/migrations`; the app reaches it through `NEXT_PUBLIC_SUPABASE_URL=https://54321-$BASE44_PUBLIC_HOST_SUFFIX` (set in the compose file). The anon / service_role keys are derived at container start from the local stack's fixed dev JWT secret — no keys are committed.
- Fresh local DBs stop at `160_whatsapp_manager_takeover.sql`: the migration chain is missing production-only columns (`tickets.source`, `tickets.reporter_phone`, `projects.address`, …). Add the missing columns locally (`ALTER TABLE … ADD COLUMN IF NOT EXISTS …`, derived from `lib/database.types.ts`) before/after the failing migration; do not push that drift to production.
- Demo tenant: run `npm run seed:staging` with `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and the local service key from `npx supabase status` → login `savion@bino.com` / `Savion2026!`.
- Verify UI: `curl -s localhost:3000` then preview at the mobile breakpoint (375px); the manager shell is behind the login above.
