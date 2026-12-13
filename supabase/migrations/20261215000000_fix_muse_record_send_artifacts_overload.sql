-- ==============================================================================
-- Migration: 20261215000000_fix_muse_record_send_artifacts_overload.sql
-- Purpose:
--   20261213100000_outbox_sender_metadata.sql を経由せず 20261214000000_muse_documents_api.sql
--   を適用した場合などに残存する 10引数版 public.muse_api_record_send_artifacts と
--   14引数版の関数オーバーロード競合（PGRST203: Could not choose the best candidate function）
--   および communication_outbox 欠損カラムを解消する。
-- ==============================================================================

BEGIN;

ALTER TABLE public.communication_outbox
  ADD COLUMN IF NOT EXISTS sender_name text,
  ADD COLUMN IF NOT EXISTS sender_email text,
  ADD COLUMN IF NOT EXISTS reply_to_email text,
  ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES public.customer_documents(id) ON DELETE SET NULL;

DO $$
DECLARE
  fn_sig text;
BEGIN
  FOR fn_sig IN
    SELECT p.oid::regprocedure::text
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'muse_api_record_send_artifacts'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', fn_sig);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.muse_api_record_send_artifacts(
  p_key_hash text,
  p_channel text,
  p_contact_id uuid,
  p_company_id uuid,
  p_recipient_address text,
  p_subject text,
  p_body_text text,
  p_source_type text,
  p_provider_message_id text,
  p_prospect_id text DEFAULT NULL,
  p_sender_name text DEFAULT NULL,
  p_sender_email text DEFAULT NULL,
  p_reply_to_email text DEFAULT NULL,
  p_document_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_owner_id uuid;
  v_now timestamptz := now();
BEGIN
  IF p_key_hash IS NOT NULL AND trim(p_key_hash) <> '' THEN
    SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');
    v_owner_id := v_key.owner_id;
  ELSE
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'MUSE_UNAUTHORIZED: 認証が必要です';
    END IF;
    v_owner_id := auth.uid();
  END IF;

  INSERT INTO public.communication_outbox (
    owner_id, recipient_contact_id, channel, source_type, document_id,
    recipient_address, subject, body_text,
    sender_name, sender_email, reply_to_email,
    status, provider_message_id,
    sent_at, consent_basis, consent_confirmed_at, created_at, updated_at
  ) VALUES (
    v_owner_id,
    p_contact_id,
    p_channel,
    COALESCE(NULLIF(p_source_type, ''), 'muse_approved_send'),
    p_document_id,
    p_recipient_address,
    p_subject,
    p_body_text,
    NULLIF(trim(COALESCE(p_sender_name, '')), ''),
    NULLIF(trim(COALESCE(p_sender_email, '')), ''),
    NULLIF(trim(COALESCE(p_reply_to_email, '')), ''),
    'sent',
    p_provider_message_id,
    v_now,
    'ユーザー承認済みMuse送信',
    v_now,
    v_now,
    v_now
  );

  IF p_channel = 'line' AND p_recipient_address <> '' THEN
    INSERT INTO public.line_inbox_messages (
      owner_id, line_event_id, direction, contact_id, line_user_id,
      message_type, body, status, received_at
    ) VALUES (
      v_owner_id,
      'muse-' || COALESCE(NULLIF(p_provider_message_id, ''), gen_random_uuid()::text),
      'outbound',
      p_contact_id,
      p_recipient_address,
      'text',
      p_body_text,
      'sent',
      v_now
    )
    ON CONFLICT (owner_id, line_event_id, direction) DO NOTHING;
  END IF;

  IF p_prospect_id IS NOT NULL AND trim(p_prospect_id) <> '' THEN
    UPDATE public.prospects
    SET last_contacted_at = v_now,
        status = CASE WHEN COALESCE(status, '') IN ('', '新規', '未アプローチ') THEN 'アプローチ済' ELSE status END,
        updated_at = v_now
    WHERE id::text = p_prospect_id
      AND owner_id = v_owner_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text, uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
