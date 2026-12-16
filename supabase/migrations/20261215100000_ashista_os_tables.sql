-- Ashista Ogaki OS dedicated tables & public published-blog RLS
-- Strictly isolated from MST core tables (contacts, leads, deals, line_channel_integrations, etc.)

BEGIN;

CREATE OR REPLACE FUNCTION public.touch_ashista_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TABLE IF NOT EXISTS public.ashista_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('care_manager', 'recruit', 'contact')),
  name text NOT NULL,
  organization text NOT NULL DEFAULT '',
  phone text NOT NULL,
  email text NOT NULL DEFAULT '',
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'done')),
  memo text NOT NULL DEFAULT '',
  replied_at timestamptz,
  last_reply_subject text,
  last_reply_body text,
  reply_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ashista_inquiries_owner_status_created
  ON public.ashista_inquiries(owner_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ashista_inquiries_owner_kind_created
  ON public.ashista_inquiries(owner_id, kind, created_at DESC);

ALTER TABLE public.ashista_inquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ashista inquiries" ON public.ashista_inquiries;
CREATE POLICY "Users manage own ashista inquiries"
  ON public.ashista_inquiries FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ashista_inquiries TO authenticated;

DROP TRIGGER IF EXISTS trg_ashista_inquiries_set_updated_at ON public.ashista_inquiries;
CREATE TRIGGER trg_ashista_inquiries_set_updated_at
  BEFORE UPDATE ON public.ashista_inquiries
  FOR EACH ROW EXECUTE FUNCTION public.touch_ashista_updated_at();

CREATE TABLE IF NOT EXISTS public.ashista_line_settings (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  bot_user_id text,
  rich_menu_id text,
  rich_menu_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  greeting_enabled boolean NOT NULL DEFAULT true,
  greeting_message text NOT NULL DEFAULT '',
  after_hours_enabled boolean NOT NULL DEFAULT true,
  after_hours_message text NOT NULL DEFAULT '',
  keyword_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ashista_line_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ashista line settings" ON public.ashista_line_settings;
CREATE POLICY "Users manage own ashista line settings"
  ON public.ashista_line_settings FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ashista_line_settings TO authenticated;

DROP TRIGGER IF EXISTS trg_ashista_line_settings_set_updated_at ON public.ashista_line_settings;
CREATE TRIGGER trg_ashista_line_settings_set_updated_at
  BEFORE UPDATE ON public.ashista_line_settings
  FOR EACH ROW EXECUTE FUNCTION public.touch_ashista_updated_at();

-- Allow Ashista Astro static build (anon key) to read ONLY published ashista_article rows
DROP POLICY IF EXISTS "Public can read published ashista articles" ON public.mst_ai_acquisition_records;
CREATE POLICY "Public can read published ashista articles"
  ON public.mst_ai_acquisition_records FOR SELECT TO anon
  USING (
    record_type = 'ashista_article'
    AND (
      status IN ('公開', 'published', '公開済み')
      OR payload->>'publishStatus' IN ('公開', 'published', '公開済み')
    )
  );

COMMIT;
