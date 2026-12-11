-- ==============================================================================
-- Migration: 20261213100000_outbox_sender_metadata.sql
-- Purpose:
--   1. communication_outbox に送信時の差出人名・差出人アドレス・返信先を記録する
--      カラム (sender_name, sender_email, reply_to_email) を追加する。
--   2. muse_api_record_send_artifacts に差出人情報パラメータを追加し、
--      Muse経由のメール送信でも送信実績と差出人・返信先を保存する。
-- ==============================================================================

BEGIN;

ALTER TABLE public.communication_outbox
  ADD COLUMN IF NOT EXISTS sender_name text,
  ADD COLUMN IF NOT EXISTS sender_email text,
  ADD COLUMN IF NOT EXISTS reply_to_email text;

COMMENT ON COLUMN public.communication_outbox.sender_name IS 'メール送信時に使用した差出人表示名';
COMMENT ON COLUMN public.communication_outbox.sender_email IS 'メール送信時に使用した差出人メールアドレス';
COMMENT ON COLUMN public.communication_outbox.reply_to_email IS 'メール送信時に設定した返信先メールアドレス（Reply-To）';

DROP FUNCTION IF EXISTS public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text);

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
  p_reply_to_email text DEFAULT NULL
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
    owner_id, recipient_contact_id, channel, source_type,
    recipient_address, subject, body_text,
    sender_name, sender_email, reply_to_email,
    status, provider_message_id,
    sent_at, consent_basis, consent_confirmed_at, created_at, updated_at
  ) VALUES (
    v_owner_id,
    p_contact_id,
    p_channel,
    COALESCE(NULLIF(p_source_type, ''), 'muse_approved_send'),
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

REVOKE ALL ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
