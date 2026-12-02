-- Cached public marketing aggregates (social proof). Service-role write; anon read via API only.
CREATE TABLE IF NOT EXISTS public.marketing_public_stats (
  id text PRIMARY KEY DEFAULT 'latest',
  computed_at timestamptz NOT NULL DEFAULT now(),
  tickets_closed bigint,
  projects_active bigint,
  whatsapp_messages_12m bigint,
  residents_connected bigint,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE public.marketing_public_stats ENABLE ROW LEVEL SECURITY;

-- No direct anon/authenticated table access — Next.js API uses service role.
REVOKE ALL ON TABLE public.marketing_public_stats FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.marketing_public_stats TO service_role;

COMMENT ON TABLE public.marketing_public_stats IS
  'Last-good public marketing aggregates; filled by cron; served by GET /api/marketing/public-stats';
