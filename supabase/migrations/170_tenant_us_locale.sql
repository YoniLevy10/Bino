-- Tenant operational locale for US expansion. Existing Israeli tenants keep IL defaults.
-- Non-secret display fields: GRANT SELECT so authenticated reads cannot hit permission denied.

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'IL';

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'ILS';

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Jerusalem';

COMMENT ON COLUMN public.clients.country IS 'ISO 3166-1 alpha-2 tenant country. Default IL.';
COMMENT ON COLUMN public.clients.currency IS 'ISO 4217 tenant currency. Default ILS.';
COMMENT ON COLUMN public.clients.timezone IS 'IANA timezone for tenant calendar-day logic. Default Asia/Jerusalem.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clients_country_check'
      AND conrelid = 'public.clients'::regclass
  ) THEN
    ALTER TABLE public.clients
      ADD CONSTRAINT clients_country_check
      CHECK (country IN ('IL', 'US'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clients_currency_check'
      AND conrelid = 'public.clients'::regclass
  ) THEN
    ALTER TABLE public.clients
      ADD CONSTRAINT clients_currency_check
      CHECK (currency IN ('ILS', 'USD'));
  END IF;
END $$;

GRANT SELECT (country, currency, timezone) ON TABLE public.clients TO authenticated;
