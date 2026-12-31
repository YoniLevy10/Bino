-- Per-actor UI language for managers, workers, and residents.
-- Cookie BINO_LOCALE remains the request-time source; these columns persist the choice.
-- Writes go through service-role APIs. No new clients GRANTs (preferred_language already granted).

ALTER TABLE public.organization_users
  ADD COLUMN IF NOT EXISTS ui_language TEXT;

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS ui_language TEXT;

ALTER TABLE public.residents
  ADD COLUMN IF NOT EXISTS preferred_language TEXT;

COMMENT ON COLUMN public.organization_users.ui_language IS
  'Manager UI locale: he | en | fr | es | ru';
COMMENT ON COLUMN public.workers.ui_language IS
  'Worker portal and outbound worker messages locale: he | en | fr | es | ru';
COMMENT ON COLUMN public.residents.preferred_language IS
  'Resident portal / WhatsApp / SMS locale: he | en | fr | es | ru';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'organization_users_ui_language_check'
      AND conrelid = 'public.organization_users'::regclass
  ) THEN
    ALTER TABLE public.organization_users
      ADD CONSTRAINT organization_users_ui_language_check
      CHECK (ui_language IS NULL OR ui_language IN ('he', 'en', 'fr', 'es', 'ru'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workers_ui_language_check'
      AND conrelid = 'public.workers'::regclass
  ) THEN
    ALTER TABLE public.workers
      ADD CONSTRAINT workers_ui_language_check
      CHECK (ui_language IS NULL OR ui_language IN ('he', 'en', 'fr', 'es', 'ru'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'residents_preferred_language_check'
      AND conrelid = 'public.residents'::regclass
  ) THEN
    ALTER TABLE public.residents
      ADD CONSTRAINT residents_preferred_language_check
      CHECK (preferred_language IS NULL OR preferred_language IN ('he', 'en', 'fr', 'es', 'ru'));
  END IF;
END $$;
