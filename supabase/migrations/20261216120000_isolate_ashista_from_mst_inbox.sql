-- Migrate any Ashista-addressed inbound emails (ashista@mstcorp.info) out of MST Inbox
-- and ensure strict isolation between Ashista Inbox and MST Inbox/CRM.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'email_inbox_messages'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'ashista_email_messages'
  ) THEN
    INSERT INTO public.ashista_email_messages (
      owner_id,
      provider_email_id,
      from_email,
      to_emails,
      subject,
      text_body,
      html_body,
      attachments,
      category,
      status,
      is_read,
      read_at,
      memo,
      received_at,
      backup_status,
      created_at
    )
    SELECT
      m.owner_id,
      m.provider_email_id,
      m.from_email,
      m.to_emails,
      coalesce(m.subject, ''),
      coalesce(m.text_body, ''),
      coalesce(m.html_body, ''),
      coalesce(m.attachments, '[]'::jsonb),
      'unassigned',
      'new',
      coalesce(m.is_read, false),
      m.read_at,
      '',
      coalesce(m.received_at, m.created_at, now()),
      'pending',
      coalesce(m.created_at, now())
    FROM public.email_inbox_messages m
    WHERE EXISTS (
      SELECT 1
      FROM unnest(coalesce(m.to_emails, ARRAY[]::text[])) AS t
      WHERE lower(t) LIKE '%ashista@mstcorp.info%'
         OR lower(t) ~ 'ashista(\+[^@]+)?@([a-z0-9-]+\.)*resend\.app'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.ashista_email_messages a
      WHERE a.provider_email_id = m.provider_email_id
    )
    ON CONFLICT (owner_id, provider_email_id) DO NOTHING;

    DELETE FROM public.email_inbox_messages m
    WHERE EXISTS (
      SELECT 1
      FROM unnest(coalesce(m.to_emails, ARRAY[]::text[])) AS t
      WHERE lower(t) LIKE '%ashista@mstcorp.info%'
         OR lower(t) ~ 'ashista(\+[^@]+)?@([a-z0-9-]+\.)*resend\.app'
    );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
