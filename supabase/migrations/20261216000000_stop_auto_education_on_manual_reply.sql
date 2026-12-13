-- ==============================================================================
-- Migration: 20261216000000_stop_auto_education_on_manual_reply.sql
-- Purpose:
--   フォームからの自動教育（ステップ配信）ジョブ停止ロジックを追加する。
--   1. marketing_automation_jobs.manual_resumed_at カラムを追加（手動再開時刻）
--   2. 手動返信メール判定関数 & 自動教育ターゲット判定関数を追加
--   3. enqueue_marketing_automation_jobs() を更新し、すでに手動返信済みの相手には
--      自動教育ジョブを再登録しないようにする
--   4. communication_outbox に手動返信メールが送信済みで記録された際、待機中(queued)の
--      自動教育ジョブを即時 skipped へ変更するトリガーを追加
--   5. 既存の待機中(queued)ジョブのうち、すでに手動返信メール送信済みの相手（例：既存顧客）の
--      自動教育ジョブを一括停止(skipped)する
-- ==============================================================================

BEGIN;

-- 1. 手動再開時刻カラムとインデックス
ALTER TABLE public.marketing_automation_jobs
  ADD COLUMN IF NOT EXISTS manual_resumed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_marketing_jobs_queued_contact
  ON public.marketing_automation_jobs(status, contact_id)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_outbox_email_sent_contact_addr
  ON public.communication_outbox(owner_id, channel, status, recipient_contact_id, lower(recipient_address));

-- 2. 自動配信以外の「手動返信メール」かどうか判定する関数
CREATE OR REPLACE FUNCTION public._is_automatic_outbox_source(p_source_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    CASE
      WHEN NULLIF(trim(COALESCE(p_source_type, '')), '') IS NULL THEN false
      WHEN lower(trim(p_source_type)) IN (
        'marketing_automation',
        'marketing_broadcast',
        'marketing_outreach',
        'marketing_test_send',
        'scenario_step',
        'auto_reply',
        'line_auto_reply',
        'line_reply',
        'material_download',
        'care_package_inquiry',
        'contact_inquiry',
        'diagnosis_submission',
        'intake_thanks',
        'sales_outreach_announcement',
        'muse_sales_outreach'
      ) THEN true
      WHEN lower(trim(p_source_type)) LIKE 'marketing\_%' ESCAPE '\'
        OR lower(trim(p_source_type)) LIKE 'auto\_%' ESCAPE '\'
        OR lower(trim(p_source_type)) LIKE 'scenario\_%' ESCAPE '\' THEN true
      ELSE false
    END;
$$;

-- 3. 連絡先（contact_id または email）の最新手動返信メール送信日時を返す関数
CREATE OR REPLACE FUNCTION public._latest_manual_reply_email_at(
  p_owner_id uuid,
  p_contact_id uuid,
  p_email text
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT max(COALESCE(o.sent_at, o.created_at))
  FROM public.communication_outbox o
  WHERE o.channel = 'email'
    AND o.status = 'sent'
    AND NOT public._is_automatic_outbox_source(o.source_type)
    AND (p_owner_id IS NULL OR o.owner_id = p_owner_id)
    AND (
      (p_contact_id IS NOT NULL AND o.recipient_contact_id = p_contact_id)
      OR (
        NULLIF(trim(COALESCE(p_email, '')), '') IS NOT NULL
        AND lower(trim(o.recipient_address)) = lower(trim(p_email))
      )
    );
$$;

-- 4. ジョブ/シナリオが「フォーム経由の自動教育（ステップ配信）」対象か判定する関数
CREATE OR REPLACE FUNCTION public._is_form_auto_education_job(
  p_event_key text,
  p_scenario_config jsonb
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    COALESCE(p_scenario_config->>'phase', '') IN (
      'education_nurturing',
      'diagnosis_followup',
      'material_followup',
      'line_welcome_branch'
    )
    OR COALESCE(p_scenario_config->>'trigger', '') IN (
      'diagnosis_completed',
      'material_requested',
      'lead_created',
      'public_form_consultation',
      'line_registered',
      'consultation_human_replied'
    )
    OR (
      COALESCE(p_scenario_config->>'trigger', '') = 'tag_added'
      AND COALESCE(p_scenario_config->>'targetTag', '') IN ('選択:診断', '選択:個別相談', '介護保険外開業')
    )
    OR COALESCE(p_scenario_config->>'name', '') LIKE '%【第%話%'
    OR COALESCE(p_event_key, '') LIKE 'diagnosis_completed:%'
    OR COALESCE(p_event_key, '') LIKE 'material_requested:%'
    OR COALESCE(p_event_key, '') LIKE 'lead_created:%'
    OR COALESCE(p_event_key, '') LIKE 'public_form_consultation:%'
    OR COALESCE(p_event_key, '') LIKE 'line_registered:%'
    OR COALESCE(p_event_key, '') LIKE 'education_delayed:%'
    OR COALESCE(p_event_key, '') LIKE 'consultation_human_replied:%';
$$;

-- 5. communication_outbox に手動返信メールが送信済みで書き込まれた際に待機中の自動教育ジョブを停止
CREATE OR REPLACE FUNCTION public.stop_auto_education_jobs_for_outbox_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reply_at timestamptz;
  v_addr_lower text;
  v_contact_email text;
BEGIN
  IF NEW.channel <> 'email' OR NEW.status <> 'sent' THEN
    RETURN NEW;
  END IF;
  IF public._is_automatic_outbox_source(NEW.source_type) THEN
    RETURN NEW;
  END IF;

  v_reply_at := COALESCE(NEW.sent_at, NEW.created_at, now());
  v_addr_lower := NULLIF(lower(trim(COALESCE(NEW.recipient_address, ''))), '');

  IF v_addr_lower IS NULL AND NEW.recipient_contact_id IS NOT NULL THEN
    SELECT NULLIF(lower(trim(COALESCE(c.email, ''))), '')
    INTO v_contact_email
    FROM public.contacts c
    WHERE c.id = NEW.recipient_contact_id
    LIMIT 1;
    v_addr_lower := v_contact_email;
  END IF;

  UPDATE public.marketing_automation_jobs j
  SET status = 'skipped',
      error_message = '手動返信メール送信済みのため自動教育を停止（再開は手動操作のみ）',
      updated_at = now()
  WHERE j.owner_id = NEW.owner_id
    AND j.status = 'queued'
    AND (
      (NEW.recipient_contact_id IS NOT NULL AND j.contact_id = NEW.recipient_contact_id)
      OR (
        v_addr_lower IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.contacts ct
          WHERE ct.id = j.contact_id
            AND lower(trim(COALESCE(ct.email, ''))) = v_addr_lower
        )
      )
    )
    AND (
      j.manual_resumed_at IS NULL
      OR v_reply_at > j.manual_resumed_at
    )
    AND public._is_form_auto_education_job(
      j.event_key,
      (
        SELECT s.config
        FROM public.marketing_automation_scenarios s
        WHERE s.owner_id = j.owner_id
          AND s.scenario_id = j.scenario_id
        LIMIT 1
      )
    );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stop_auto_education_on_manual_reply ON public.communication_outbox;
CREATE TRIGGER trg_stop_auto_education_on_manual_reply
  AFTER INSERT OR UPDATE OF status, channel, source_type, recipient_contact_id, recipient_address
  ON public.communication_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.stop_auto_education_jobs_for_outbox_row();

-- 6. enqueue_marketing_automation_jobs() に「手動返信メール送信済みの相手には自動教育を再開しない」ガードを追加
CREATE OR REPLACE FUNCTION public.enqueue_marketing_automation_jobs()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_trigger text;
  v_owner uuid;
  v_contact_id uuid;
  v_contact record;
  v_scenario record;
  v_scenario_trigger text;
  v_status text;
  v_tag_name text;
  v_form_type text;
  v_form_slug text;
  v_form_name text;
  v_inquiry_val text;
  v_answers jsonb;
  v_material_keys_text text;
  v_req_has_care boolean := false;
  v_req_has_mgmt boolean := false;
  v_target_material text;
  v_scen_name text;
  v_line_deliverable boolean := false;
  v_has_email boolean := false;
  v_line_shift_days integer := 0;
  v_is_unified_post_meeting boolean := false;
  v_manual_reply_at timestamptz := NULL;
  channels text[];
  channel_name text;
  message_text text;
  delay_minutes integer;
  v_pref_time text;
  v_pref_hour integer;
  v_pref_min integer;
  v_jst_date date;
  due_time timestamptz;
  job_key text;
BEGIN
  -- owner_idの解決
  v_owner := auth.uid();
  IF v_owner IS NULL THEN
    SELECT owner_id INTO v_owner FROM public.line_channel_integrations LIMIT 1;
    IF v_owner IS NULL THEN
      SELECT id INTO v_owner FROM auth.users ORDER BY created_at ASC LIMIT 1;
    END IF;
  END IF;
  IF v_owner IS NULL THEN RETURN NEW; END IF;

  IF TG_TABLE_NAME = 'leads' AND TG_OP = 'INSERT' THEN
    v_trigger := 'lead_created';
  ELSIF TG_TABLE_NAME = 'contacts' AND (TG_OP = 'INSERT' OR coalesce(v_old->>'line_user_id','') = '') AND coalesce(v_new->>'line_user_id','') <> '' THEN
    v_trigger := 'line_registered';
  ELSIF TG_TABLE_NAME = 'prospects' AND TG_OP = 'UPDATE'
    AND (coalesce(v_old->>'is_selected','false') <> coalesce(v_new->>'is_selected','false')
      OR coalesce(v_old->>'status','') <> coalesce(v_new->>'status',''))
    AND (lower(coalesce(v_new->>'status','')) IN ('selected','target','営業対象') OR lower(coalesce(v_new->>'is_selected',''))='true') THEN
    v_trigger := 'prospect_selected';
  ELSIF TG_TABLE_NAME = 'line_friend_tags' AND TG_OP = 'INSERT' THEN
    v_trigger := 'tag_added';
    SELECT name INTO v_tag_name FROM public.line_tags WHERE id = nullif(v_new->>'tag_id','')::uuid;
  ELSIF TG_TABLE_NAME = 'customer_service_engagements' AND TG_OP = 'UPDATE'
    AND coalesce(v_old->>'status','') <> coalesce(v_new->>'status','')
    AND lower(coalesce(v_new->>'status','')) IN ('completed','complete','done','完了') THEN
    v_trigger := 'meeting_completed';
  ELSIF TG_TABLE_NAME = 'customer_invoices' AND TG_OP IN ('INSERT','UPDATE') THEN
    IF TG_OP='UPDATE' THEN
      UPDATE public.marketing_automation_jobs SET status='failed', error_message='請求情報が更新されたため予約配信を再評価します。', updated_at=now()
        WHERE owner_id=v_owner AND status='queued' AND event_key LIKE 'customer_invoices:'||coalesce(v_new->>'id','')||':%';
    END IF;
    IF TG_OP='UPDATE' AND lower(coalesce(v_new->>'status','')) IN ('paid','paid_full','cancelled','canceled') THEN
      UPDATE public.marketing_automation_jobs SET status='failed', error_message='請求状態が変更されたため予約配信を停止しました。', updated_at=now()
        WHERE owner_id=v_owner AND status='queued' AND event_key LIKE 'customer_invoices:'||coalesce(v_new->>'id','')||':%';
      RETURN NEW;
    END IF;
    v_trigger := 'invoice_due';
  ELSIF TG_TABLE_NAME = 'deals' AND TG_OP = 'UPDATE' AND coalesce(v_old->>'stage','') <> coalesce(v_new->>'stage','') THEN
    v_trigger := 'deal_stage_changed';
  ELSIF TG_TABLE_NAME = 'deals' AND TG_OP = 'UPDATE' AND coalesce(v_old->>'status','') <> coalesce(v_new->>'status','') THEN
    v_trigger := 'deal_stage_changed';
  ELSIF TG_TABLE_NAME = 'customer_contracts' AND TG_OP = 'UPDATE'
    AND coalesce(v_old->>'status','') <> coalesce(v_new->>'status','')
    AND lower(coalesce(v_new->>'status','')) IN ('sent','signed','active','executed','締結済み') THEN
    IF lower(coalesce(v_new->>'status','')) = 'sent' THEN v_trigger := 'contract_sent';
    ELSE v_trigger := 'contract_signed'; END IF;
  ELSIF TG_TABLE_NAME = 'customer_documents' AND TG_OP = 'UPDATE'
    AND coalesce(v_old->>'status','') <> coalesce(v_new->>'status','')
    AND lower(coalesce(v_new->>'status','')) IN ('approved','sent','signed','signed_complete') THEN
    v_status := lower(coalesce(v_new->>'status',''));
    IF v_status IN ('signed','signed_complete') AND lower(coalesce(v_new->>'document_type','')) LIKE '%contract%' THEN v_trigger := 'contract_signed';
    ELSIF v_status = 'sent' AND lower(coalesce(v_new->>'document_type','')) LIKE '%contract%' THEN v_trigger := 'contract_sent';
    ELSIF v_status = 'approved' AND lower(coalesce(v_new->>'document_type','')) LIKE '%proposal%' THEN v_trigger := 'proposal_approved';
    ELSIF v_status = 'approved' AND (lower(coalesce(v_new->>'document_type','')) LIKE '%report%' OR lower(coalesce(v_new->>'document_type','')) LIKE '%diagnosis%') THEN v_trigger := 'report_approved';
    ELSIF v_status = 'sent' AND lower(coalesce(v_new->>'document_type','')) LIKE '%proposal%' THEN v_trigger := 'proposal_sent';
    ELSIF v_status = 'sent' AND (lower(coalesce(v_new->>'document_type','')) LIKE '%report%' OR lower(coalesce(v_new->>'document_type','')) LIKE '%diagnosis%') THEN v_trigger := 'report_sent';
    ELSE RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'diagnosis_submissions' AND TG_OP = 'INSERT' THEN
    SELECT form_type, public_slug, name INTO v_form_type, v_form_slug, v_form_name
      FROM public.diagnosis_forms WHERE id = nullif(v_new->>'form_id','')::uuid;
    v_answers := coalesce(v_new->'answers', '{}'::jsonb);
    v_inquiry_val := coalesce(v_answers->>'q_inquiry_type', v_answers->>'inquiry_type', v_answers->>'inquiryType', '');

    IF coalesce(v_form_slug,'') = 'business-diagnosis' OR (
      coalesce(v_form_type,'') = 'diagnosis'
      AND coalesce(v_form_slug,'') NOT IN ('contact-inquiry', 'material-download', 'care-package-inquiry')
      AND coalesce(v_form_name,'') NOT LIKE '%相談%'
      AND coalesce(v_form_name,'') NOT LIKE '%問い合わせ%'
      AND coalesce(v_form_name,'') NOT LIKE '%お問合せ%'
    ) THEN
      v_trigger := 'diagnosis_completed';
    ELSIF coalesce(v_form_slug,'') = 'material-download'
      OR (coalesce(v_form_slug,'') = 'care-package-inquiry' AND v_inquiry_val IN ('資料請求', '両方希望'))
      OR (
        coalesce(v_form_slug,'') NOT IN ('contact-inquiry', 'business-diagnosis', 'care-package-inquiry')
        AND coalesce(v_form_name,'') LIKE '%資料%'
      ) THEN
      v_trigger := 'material_requested';
      v_material_keys_text := coalesce(v_answers->'material_keys', '[]'::jsonb)::text || ' ' || coalesce(v_answers->>'material_choice', '');
      v_req_has_care := (v_material_keys_text LIKE '%care-package-overview%' OR v_material_keys_text LIKE '%care%' OR coalesce(v_form_slug,'') = 'care-package-inquiry');
      v_req_has_mgmt := (v_material_keys_text LIKE '%management-guide%' OR v_material_keys_text LIKE '%management%');
      IF coalesce(v_answers->>'material_choice', '') = 'both' THEN
        v_req_has_care := true;
        v_req_has_mgmt := true;
      END IF;
    ELSE
      RETURN NEW;
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  -- 連絡先IDの解決
  IF TG_TABLE_NAME = 'contacts' THEN
    v_contact_id := (v_new->>'id')::uuid;
  ELSIF TG_TABLE_NAME = 'leads' THEN
    v_contact_id := nullif(v_new->>'contact_id','')::uuid;
  ELSIF TG_TABLE_NAME = 'line_friend_tags' THEN
    SELECT contact_id INTO v_contact_id FROM public.line_friends WHERE id = nullif(v_new->>'line_friend_id','')::uuid;
  ELSIF TG_TABLE_NAME = 'diagnosis_submissions' THEN
    v_contact_id := nullif(v_new->>'contact_id','')::uuid;
    IF v_contact_id IS NULL THEN
      SELECT contact_id INTO v_contact_id FROM public.leads WHERE id = nullif(v_new->>'lead_id','')::uuid;
    END IF;
  ELSIF TG_TABLE_NAME = 'customer_documents' THEN
    v_contact_id := nullif(v_new->>'contact_id','')::uuid;
    IF v_contact_id IS NULL AND nullif(v_new->>'lead_id','') IS NOT NULL THEN
      SELECT contact_id INTO v_contact_id FROM public.leads WHERE id = nullif(v_new->>'lead_id','')::uuid;
    END IF;
    IF v_contact_id IS NULL AND nullif(v_new->>'company_id','') IS NOT NULL THEN
      SELECT contact_id INTO v_contact_id FROM public.leads
        WHERE company_id = v_new->>'company_id' AND contact_id IS NOT NULL
        ORDER BY updated_at DESC LIMIT 1;
      IF v_contact_id IS NULL THEN
        SELECT id INTO v_contact_id FROM public.contacts
          WHERE company_id = v_new->>'company_id'
          ORDER BY updated_at DESC LIMIT 1;
      END IF;
    END IF;
  END IF;

  IF v_contact_id IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO v_contact FROM public.contacts WHERE id = v_contact_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  -- この連絡先へすでに手動返信メールが送信済みか事前確認（停止後は自動再開しない）
  v_manual_reply_at := public._latest_manual_reply_email_at(v_owner, v_contact_id, v_contact.email);

  v_line_deliverable := coalesce(v_contact.line_user_id, '') <> '' AND EXISTS (
    SELECT 1 FROM public.line_friends lf
    WHERE lf.line_user_id = v_contact.line_user_id
      AND lf.status = 'active'
      AND lf.consent_status = 'opted_in'
  );
  v_has_email := coalesce(v_contact.email, '') <> '' AND coalesce(v_contact.email_consent_status, '') <> 'opted_out';

  -- line_registered 時に既にWebフォーム履歴・分岐タグがあればA案シフト日数を算出
  IF v_trigger = 'line_registered' THEN
    IF EXISTS (SELECT 1 FROM public.leads WHERE contact_id = v_contact_id AND status IN ('資料請求', '診断申込'))
       OR EXISTS (SELECT 1 FROM public.diagnosis_submissions WHERE contact_id = v_contact_id) THEN
      v_line_shift_days := 9;
    ELSIF EXISTS (SELECT 1 FROM public.leads WHERE contact_id = v_contact_id AND status = '相談申込') THEN
      v_line_shift_days := 3;
    END IF;
  END IF;

  -- 対象シナリオの検索とジョブ投入
  FOR v_scenario IN SELECT scenario_id, config FROM public.marketing_automation_scenarios WHERE owner_id = v_owner LOOP
    v_scenario_trigger := coalesce(v_scenario.config->>'trigger', '');
    IF coalesce((v_scenario.config->>'automationEnabled')::boolean, false) IS NOT TRUE THEN
      CONTINUE;
    END IF;

    IF NOT (
      v_scenario_trigger = v_trigger
      OR (v_trigger IN ('report_sent', 'proposal_sent') AND v_scenario_trigger = 'report_or_proposal_sent')
    ) THEN
      CONTINUE;
    END IF;

    IF v_trigger = 'tag_added' AND coalesce(v_scenario.config->>'targetTag','') <> '' THEN
      IF coalesce(v_tag_name,'') <> (v_scenario.config->>'targetTag') THEN
        CONTINUE;
      END IF;
    END IF;

    -- 手動返信メール送信済みの相手には自動教育（ステップ配信）を開始・再開しない
    IF v_manual_reply_at IS NOT NULL
       AND public._is_form_auto_education_job(v_trigger || ':', v_scenario.config) THEN
      CONTINUE;
    END IF;

    -- 資料請求パターンの振り分け（経営改善 vs 介護保険外開業）
    IF v_trigger = 'material_requested' THEN
      v_scen_name := coalesce(v_scenario.config->>'name', '');
      v_target_material := coalesce(nullif(v_scenario.config->>'targetMaterial', ''), '');
      IF v_target_material = '' THEN
        IF v_scen_name LIKE '%介護開業%' OR v_scen_name LIKE '%介護保険外%' THEN
          v_target_material := 'care';
        ELSIF v_scen_name LIKE '%経営改善%' THEN
          v_target_material := 'management';
        ELSE
          v_target_material := 'all';
        END IF;
      END IF;

      IF v_target_material <> 'all' THEN
        IF v_req_has_care AND NOT v_req_has_mgmt THEN
          IF v_target_material <> 'care' THEN CONTINUE; END IF;
        ELSIF v_req_has_mgmt AND NOT v_req_has_care THEN
          IF v_target_material <> 'management' THEN CONTINUE; END IF;
        ELSIF v_req_has_care AND v_req_has_mgmt THEN
          IF coalesce(v_form_slug,'') = 'care-package-inquiry' THEN
            IF v_target_material <> 'care' THEN CONTINUE; END IF;
          ELSE
            IF v_target_material <> 'management' THEN CONTINUE; END IF;
          END IF;
        ELSE
          IF v_target_material <> 'management' THEN CONTINUE; END IF;
        END IF;
      END IF;
    END IF;

    v_is_unified_post_meeting := (v_scenario_trigger = 'report_or_proposal_sent');

    -- レポート＆提案書 統合フォローは、別種書類を後から送っても14日以内は重複スケジュールしない
    IF v_is_unified_post_meeting AND EXISTS (
      SELECT 1 FROM public.marketing_automation_jobs
      WHERE contact_id = v_contact_id
        AND scenario_id = v_scenario.scenario_id
        AND (
          status IN ('queued', 'processing')
          OR (status = 'sent' AND created_at > (now() - interval '14 days'))
        )
    ) THEN
      CONTINUE;
    END IF;

    IF v_scenario.config->>'channel' = 'both' THEN
      IF v_line_deliverable THEN
        channels := ARRAY['line'];
      ELSIF v_has_email THEN
        channels := ARRAY['email'];
      ELSE
        channels := ARRAY[]::text[];
      END IF;
    ELSIF v_scenario.config->>'channel' = 'email' THEN
      channels := CASE WHEN v_has_email THEN ARRAY['email'] ELSE ARRAY[]::text[] END;
    ELSE
      channels := CASE WHEN v_line_deliverable THEN ARRAY['line'] ELSE ARRAY[]::text[] END;
    END IF;

    FOREACH channel_name IN ARRAY channels LOOP
      IF EXISTS (
        SELECT 1 FROM public.marketing_automation_jobs
        WHERE contact_id = v_contact_id
          AND scenario_id = v_scenario.scenario_id
          AND channel = channel_name
          AND status IN ('queued', 'processing')
      ) THEN
        CONTINUE;
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.marketing_automation_jobs
        WHERE contact_id = v_contact_id
          AND scenario_id = v_scenario.scenario_id
          AND channel = channel_name
          AND created_at > (now() - interval '2 minutes')
      ) THEN
        CONTINUE;
      END IF;

      IF channel_name = 'email' THEN
        message_text := coalesce(v_scenario.config->>'emailBody','');
      ELSE
        message_text := coalesce(v_scenario.config->>'messageBody','');
        IF message_text = '' AND coalesce(v_scenario.config->>'lineMessageType','') = 'flex' THEN
          message_text := concat_ws(E'\n', nullif(v_scenario.config->>'flexTitle',''), nullif(v_scenario.config->>'flexBody',''));
        END IF;
      END IF;

      IF message_text = '' AND NOT (channel_name='line' AND coalesce(v_scenario.config->>'lineMessageType','') IN ('video','image')) THEN
        CONTINUE;
      END IF;

      delay_minutes := greatest(
        0,
        least(coalesce((v_scenario.config->>'waitMinutes')::integer, 0) + (CASE WHEN v_trigger = 'line_registered' THEN v_line_shift_days * 1440 ELSE 0 END), 525600)
      );

      v_pref_time := trim(coalesce(v_scenario.config->>'preferredSendTime', ''));
      IF delay_minutes > 0 AND (delay_minutes % 1440) = 0 AND v_pref_time ~ '^\d{1,2}:\d{2}$' THEN
        v_pref_hour := split_part(v_pref_time, ':', 1)::integer;
        v_pref_min := split_part(v_pref_time, ':', 2)::integer;
        IF v_pref_hour BETWEEN 0 AND 23 AND v_pref_min BETWEEN 0 AND 59 THEN
          v_jst_date := (now() AT TIME ZONE 'Asia/Tokyo')::date + (delay_minutes / 1440);
          due_time := (v_jst_date::timestamp + make_interval(hours => v_pref_hour, mins => v_pref_min)) AT TIME ZONE 'Asia/Tokyo';
        ELSE
          due_time := now() + make_interval(mins => delay_minutes);
        END IF;
      ELSE
        due_time := now() + make_interval(mins => delay_minutes);
      END IF;

      job_key := CASE
        WHEN v_is_unified_post_meeting THEN concat('report_or_proposal_sent:', v_contact_id, ':', v_scenario.scenario_id, ':', channel_name)
        WHEN v_trigger = 'line_registered' AND v_line_shift_days > 0 THEN concat('education_delayed:line_registered:', v_contact_id, ':', v_scenario.scenario_id, ':', channel_name)
        ELSE concat(v_trigger, ':', v_contact_id, ':', v_scenario.scenario_id, ':', channel_name)
      END;

      INSERT INTO public.marketing_automation_jobs(
        owner_id, event_key, scenario_id, contact_id, channel, subject, body_text, line_message_payload, consent_basis, due_at, status
      )
      VALUES (
        v_owner, job_key, v_scenario.scenario_id, v_contact_id, channel_name,
        nullif(v_scenario.config->>'emailSubject',''), message_text,
        NULL,
        coalesce(v_scenario.config->>'consentBasis', '配信同意に基づく'),
        due_time, 'queued'
      )
      ON CONFLICT(owner_id, event_key) DO NOTHING;
    END LOOP;
  END LOOP;

  RETURN NEW;
END $$;

-- 7. 既存データの一括停止：すでに手動返信メール送信済みの相手の待機中(queued)自動教育ジョブを停止
UPDATE public.marketing_automation_jobs j
SET status = 'skipped',
    error_message = '手動返信メール送信済みのため自動教育を停止（再開は手動操作のみ）',
    updated_at = now()
FROM public.contacts c
WHERE j.contact_id = c.id
  AND j.status = 'queued'
  AND public._is_form_auto_education_job(
    j.event_key,
    (
      SELECT s.config
      FROM public.marketing_automation_scenarios s
      WHERE s.owner_id = j.owner_id
        AND s.scenario_id = j.scenario_id
      LIMIT 1
    )
  )
  AND EXISTS (
    SELECT 1
    FROM public.communication_outbox o
    WHERE o.owner_id = j.owner_id
      AND o.channel = 'email'
      AND o.status = 'sent'
      AND NOT public._is_automatic_outbox_source(o.source_type)
      AND (
        o.recipient_contact_id = j.contact_id
        OR (
          NULLIF(trim(COALESCE(c.email, '')), '') IS NOT NULL
          AND lower(trim(o.recipient_address)) = lower(trim(c.email))
        )
      )
      AND (
        j.manual_resumed_at IS NULL
        OR COALESCE(o.sent_at, o.created_at) > j.manual_resumed_at
      )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
