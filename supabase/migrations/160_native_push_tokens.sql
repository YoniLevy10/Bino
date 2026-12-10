-- APNs / native shell device tokens (iOS App Store binary).
-- Web Push stays in push_subscriptions / worker_push_subscriptions (VAPID).

CREATE TABLE IF NOT EXISTS public.native_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  platform text NOT NULL DEFAULT 'ios'
    CHECK (platform IN ('ios')),
  device_token text NOT NULL,
  bundle_id text NOT NULL DEFAULT 'casa.bino.app',
  environment text NOT NULL DEFAULT 'production'
    CHECK (environment IN ('sandbox', 'production')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_native_push_tokens_device_token
  ON public.native_push_tokens (device_token);

CREATE UNIQUE INDEX IF NOT EXISTS idx_native_push_tokens_user_client_platform
  ON public.native_push_tokens (user_id, client_id, platform);

CREATE INDEX IF NOT EXISTS idx_native_push_tokens_client
  ON public.native_push_tokens (client_id);

ALTER TABLE public.native_push_tokens ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  CREATE POLICY service_role_bypass_native_push_tokens ON public.native_push_tokens
    FOR ALL TO service_role USING (true) WITH CHECK (true);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Browser JWT must not read/write device tokens; API uses service role only.
REVOKE ALL ON TABLE public.native_push_tokens FROM anon, authenticated;

COMMENT ON TABLE public.native_push_tokens IS
  'APNs device tokens for the iOS WKWebView shell (casa.bino.app); dual-sent with VAPID web push.';
