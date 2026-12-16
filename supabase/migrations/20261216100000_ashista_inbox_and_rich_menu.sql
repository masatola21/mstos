-- Ashista Ogaki OS: Isolated Email Inbox (ashista@mstcorp.info), Draft->Approval->Send Outbox,
-- Email Blocklist, and LINE Rich Menu Image/History Persistence.
-- Strictly isolated from MST core tables (email_inbox_messages, communication_outbox, contacts, leads, deals).

BEGIN;

CREATE OR REPLACE FUNCTION public.touch_ashista_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- 1. Dedicated Ashista Inbound Emails (ashista@mstcorp.info)
CREATE TABLE IF NOT EXISTS public.ashista_email_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider_email_id text NOT NULL,
  from_email text NOT NULL,
  to_emails text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL DEFAULT '',
  text_body text NOT NULL DEFAULT '',
  html_body text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  category text NOT NULL DEFAULT 'unassigned'
    CHECK (category IN ('unassigned', 'care_manager', 'recruit', 'contact', 'vendor', 'archive', 'spam')),
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'done')),
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  memo text NOT NULL DEFAULT '',
  replied_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, provider_email_id)
);

CREATE INDEX IF NOT EXISTS idx_ashista_email_messages_owner_received
  ON public.ashista_email_messages(owner_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_ashista_email_messages_owner_cat_status
  ON public.ashista_email_messages(owner_id, category, status, received_at DESC);

ALTER TABLE public.ashista_email_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ashista email messages" ON public.ashista_email_messages;
CREATE POLICY "Users manage own ashista email messages"
  ON public.ashista_email_messages FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ashista_email_messages TO authenticated;

DROP TRIGGER IF EXISTS trg_ashista_email_messages_set_updated_at ON public.ashista_email_messages;
CREATE TRIGGER trg_ashista_email_messages_set_updated_at
  BEFORE UPDATE ON public.ashista_email_messages
  FOR EACH ROW EXECUTE FUNCTION public.touch_ashista_updated_at();

-- 2. Dedicated Ashista Outbox / Draft -> Approval -> Send Queue
CREATE TABLE IF NOT EXISTS public.ashista_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_type text NOT NULL DEFAULT 'email'
    CHECK (target_type IN ('email', 'inquiry', 'direct')),
  source_email_id uuid,
  source_inquiry_id uuid,
  recipient_name text NOT NULL DEFAULT '',
  to_email text NOT NULL,
  subject text NOT NULL DEFAULT '',
  body_text text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'contact',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'sent', 'failed', 'canceled')),
  approval_note text NOT NULL DEFAULT '',
  approved_at timestamptz,
  approved_by uuid,
  sent_at timestamptz,
  provider_message_id text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ashista_email_outbox_owner_status_created
  ON public.ashista_email_outbox(owner_id, status, created_at DESC);

ALTER TABLE public.ashista_email_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ashista email outbox" ON public.ashista_email_outbox;
CREATE POLICY "Users manage own ashista email outbox"
  ON public.ashista_email_outbox FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ashista_email_outbox TO authenticated;

DROP TRIGGER IF EXISTS trg_ashista_email_outbox_set_updated_at ON public.ashista_email_outbox;
CREATE TRIGGER trg_ashista_email_outbox_set_updated_at
  BEFORE UPDATE ON public.ashista_email_outbox
  FOR EACH ROW EXECUTE FUNCTION public.touch_ashista_updated_at();

-- 3. Dedicated Ashista Email Blocklist
CREATE TABLE IF NOT EXISTS public.ashista_email_blocklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pattern text NOT NULL,
  match_type text NOT NULL DEFAULT 'address' CHECK (match_type IN ('address', 'domain')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, pattern)
);

ALTER TABLE public.ashista_email_blocklist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ashista email blocklist" ON public.ashista_email_blocklist;
CREATE POLICY "Users manage own ashista email blocklist"
  ON public.ashista_email_blocklist FOR ALL TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ashista_email_blocklist TO authenticated;

-- 4. Rich Menu Image Persistence, Applied Snapshot & History Columns on ashista_line_settings
ALTER TABLE public.ashista_line_settings
  ADD COLUMN IF NOT EXISTS rich_menu_image_url text,
  ADD COLUMN IF NOT EXISTS rich_menu_image_path text,
  ADD COLUMN IF NOT EXISTS rich_menu_applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS applied_rich_menu_config jsonb,
  ADD COLUMN IF NOT EXISTS applied_rich_menu_image_url text,
  ADD COLUMN IF NOT EXISTS rich_menu_history jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMIT;
