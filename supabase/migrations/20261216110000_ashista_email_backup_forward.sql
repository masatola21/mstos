-- Ashista Ogaki OS: Backup Forward (Gmail Copy) Status Tracking on ashista_email_messages
-- Strictly isolated from MST core tables (email_inbox_messages).

BEGIN;

ALTER TABLE public.ashista_email_messages
  ADD COLUMN IF NOT EXISTS backup_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS backup_error text,
  ADD COLUMN IF NOT EXISTS backup_sent_at timestamptz;

NOTIFY pgrst, 'reload schema';

COMMIT;
