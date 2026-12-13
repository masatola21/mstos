-- ==============================================================================
-- Migration: 20261219000000_funnel_handoff_and_muse_materials_api.sql
-- Purpose:
--   1. public.materials を拡張し、Museが生成したテキスト成果物 (item_type='text') と
--      source_type ('manual' | 'muse' | 'auto' | 'import') を保管可能にする
--   2. Muse成果物保管庫API用RPC (muse_api_get_materials / muse_api_register_material) を追加
--   3. enqueue_marketing_automation_jobs() & marketing_automation_contracts を修正し、
--      customer_contracts 締結時（INSERT/UPDATE双方）に contact_signed 自動配信を確実に発火させる
--   4. muse_api_apply_and_complete() を更新し、
--      - article_publish / document_create 実行時に public.materials へ自動登録
--      - deal_update 実行時に進行ステージ応じた書類下書き (customer_documents) を自動作成
--      - contract_draft (signed) 実行時に 請求下書き + 顧問支援 を自動作成し contactId を返却
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. public.materials テーブル拡張（テキスト成果物・生成元トラッキング）
-- ------------------------------------------------------------------------------
ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS content_text text,
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'manual';

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.materials'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%item_type%'
        OR conname IN ('materials_item_type_check', 'materials_item_type_location_check', 'materials_source_type_check')
      )
  LOOP
    EXECUTE format('ALTER TABLE public.materials DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.materials
  ADD CONSTRAINT materials_item_type_check CHECK (item_type IN ('file', 'link', 'text')),
  ADD CONSTRAINT materials_source_type_check CHECK (source_type IN ('manual', 'muse', 'auto', 'import', 'system')),
  ADD CONSTRAINT materials_item_type_location_check CHECK (
    (item_type = 'file' AND storage_path IS NOT NULL AND external_url IS NULL)
    OR (item_type = 'link' AND external_url IS NOT NULL AND storage_path IS NULL)
    OR (item_type = 'text' AND content_text IS NOT NULL AND storage_path IS NULL)
  );

CREATE INDEX IF NOT EXISTS idx_materials_source_type
  ON public.materials(source_type);

-- ------------------------------------------------------------------------------
-- 2. Muse 成果物保管庫 読み取りRPC（readスコープAPIキー用）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.muse_api_get_materials(
  p_key_hash text,
  p_query text DEFAULT '',
  p_category text DEFAULT 'all',
  p_item_type text DEFAULT 'all',
  p_source_type text DEFAULT 'all',
  p_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
  v_query text := lower(trim(COALESCE(p_query, '')));
  v_cat text := COALESCE(NULLIF(trim(COALESCE(p_category, '')), ''), 'all');
  v_item_type text := COALESCE(NULLIF(trim(COALESCE(p_item_type, '')), ''), 'all');
  v_source_type text := COALESCE(NULLIF(trim(COALESCE(p_source_type, '')), ''), 'all');
  v_items jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(to_jsonb(sub)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      m.id,
      m.title,
      m.file_name,
      m.category,
      m.item_type,
      m.source_type,
      m.status,
      m.external_url,
      m.content_text,
      m.storage_path,
      m.mime_type,
      m.file_size,
      m.product_id,
      m.notes,
      m.strategy_record_id,
      m.tool_record_id,
      m.legacy_local_id,
      m.created_at,
      m.updated_at
    FROM public.materials m
    WHERE (m.user_id = v_key.owner_id OR m.user_id IS NULL)
      AND (p_id IS NULL OR m.id = p_id)
      AND (v_cat = 'all' OR m.category = v_cat)
      AND (v_item_type = 'all' OR m.item_type = v_item_type)
      AND (v_source_type = 'all' OR m.source_type = v_source_type)
      AND (
        v_query = ''
        OR lower(COALESCE(m.title, '')) LIKE '%' || v_query || '%'
        OR lower(COALESCE(m.notes, '')) LIKE '%' || v_query || '%'
        OR lower(COALESCE(m.file_name, '')) LIKE '%' || v_query || '%'
        OR lower(COALESCE(m.external_url, '')) LIKE '%' || v_query || '%'
        OR lower(COALESCE(m.content_text, '')) LIKE '%' || v_query || '%'
      )
    ORDER BY m.updated_at DESC
    LIMIT v_limit
  ) sub;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_materials(text, text, text, text, text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_materials(text, text, text, text, text, uuid, integer) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. Muse 成果物保管庫 登録RPC（writeスコープAPIキー用）
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.muse_api_register_material(
  p_key_hash text,
  p_title text,
  p_category text DEFAULT 'document',
  p_item_type text DEFAULT NULL,
  p_external_url text DEFAULT NULL,
  p_content_text text DEFAULT NULL,
  p_status text DEFAULT 'published',
  p_product_id text DEFAULT NULL,
  p_notes text DEFAULT '',
  p_external_key text DEFAULT NULL,
  p_strategy_record_id text DEFAULT NULL,
  p_tool_record_id text DEFAULT NULL,
  p_actor text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_title text := trim(COALESCE(p_title, ''));
  v_category text := COALESCE(NULLIF(trim(COALESCE(p_category, '')), ''), 'document');
  v_status text := COALESCE(NULLIF(trim(COALESCE(p_status, '')), ''), 'published');
  v_external_url text := NULLIF(trim(COALESCE(p_external_url, '')), '');
  v_content_text text := NULLIF(COALESCE(p_content_text, ''), '');
  v_item_type text := lower(NULLIF(trim(COALESCE(p_item_type, '')), ''));
  v_product_id text := NULLIF(trim(COALESCE(p_product_id, '')), '');
  v_external_key text := NULLIF(trim(COALESCE(p_external_key, '')), '');
  v_legacy_id text := NULL;
  v_actor text;
  v_row public.materials%ROWTYPE;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');
  v_actor := COALESCE(NULLIF(trim(COALESCE(p_actor, '')), ''), format('Muse (%s: %s)', v_key.key_name, v_key.key_prefix));

  IF v_title = '' THEN
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: 成果物タイトル（title）は必須です';
  END IF;

  IF v_item_type IS NULL THEN
    IF v_external_url IS NOT NULL THEN
      v_item_type := 'link';
    ELSE
      v_item_type := 'text';
    END IF;
  END IF;

  IF v_item_type NOT IN ('link', 'text') THEN
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: itemType は link または text のみ指定できます (%)', v_item_type;
  END IF;

  IF v_item_type = 'link' THEN
    IF v_external_url IS NULL OR v_external_url !~* '^https?://' THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: externalUrl は http:// または https:// で始まる有効なURLを指定してください';
    END IF;
  ELSE
    IF v_content_text IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: contentText を指定してください';
    END IF;
    v_external_url := NULL;
  END IF;

  IF v_category NOT IN ('draft', 'website', 'landing_page', 'image', 'video', 'document', 'other') THEN
    v_category := 'document';
  END IF;

  IF v_status NOT IN ('draft', 'review', 'approved', 'published', 'archived') THEN
    v_status := 'published';
  END IF;

  IF v_product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_product_id) THEN
    v_product_id := NULL;
  END IF;

  IF v_external_key IS NOT NULL THEN
    v_legacy_id := 'muse:ext:' || substr(v_key.owner_id::text, 1, 8) || ':' || v_external_key;
  END IF;

  IF v_legacy_id IS NOT NULL THEN
    UPDATE public.materials
    SET title = v_title,
        category = v_category,
        notes = COALESCE(p_notes, ''),
        item_type = v_item_type,
        external_url = CASE WHEN v_item_type = 'link' THEN v_external_url ELSE NULL END,
        content_text = v_content_text,
        status = v_status,
        source_type = 'muse',
        product_id = COALESCE(v_product_id, product_id),
        strategy_record_id = COALESCE(NULLIF(trim(COALESCE(p_strategy_record_id, '')), ''), strategy_record_id),
        tool_record_id = COALESCE(NULLIF(trim(COALESCE(p_tool_record_id, '')), ''), tool_record_id),
        updated_at = now()
    WHERE legacy_local_id = v_legacy_id
      AND (user_id = v_key.owner_id OR user_id IS NULL)
    RETURNING * INTO v_row;
  END IF;

  IF NOT FOUND OR v_legacy_id IS NULL THEN
    INSERT INTO public.materials (
      user_id, title, category, notes, item_type, external_url, content_text,
      status, source_type, product_id, strategy_record_id, tool_record_id,
      legacy_local_id, created_at, updated_at
    ) VALUES (
      v_key.owner_id,
      v_title,
      v_category,
      COALESCE(p_notes, ''),
      v_item_type,
      CASE WHEN v_item_type = 'link' THEN v_external_url ELSE NULL END,
      v_content_text,
      v_status,
      'muse',
      v_product_id,
      NULLIF(trim(COALESCE(p_strategy_record_id, '')), ''),
      NULLIF(trim(COALESCE(p_tool_record_id, '')), ''),
      v_legacy_id,
      now(),
      now()
    )
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.muse_execution_logs (
    owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
  ) VALUES (
    v_key.owner_id,
    NULL,
    v_actor,
    'muse_api',
    'material_register',
    'registered',
    v_row.title,
    jsonb_build_object(
      'materialId', v_row.id,
      'itemType', v_row.item_type,
      'category', v_row.category,
      'sourceType', v_row.source_type,
      'legacyLocalId', v_row.legacy_local_id
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_register_material(text, text, text, text, text, text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_register_material(text, text, text, text, text, text, text, text, text, text, text, text, text) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 4. enqueue_marketing_automation_jobs() と customer_contracts トリガー修正
--    - INSERT / UPDATE 両方で contract_signed / contract_sent を検知
--    - owner_id / user_id を auth.uid() より先に確認し SECURITY DEFINER RPC 経由でも発火
--    - TG_TABLE_NAME = 'customer_contracts' の contact_id 解決を追加
-- ------------------------------------------------------------------------------
DROP TRIGGER IF EXISTS marketing_automation_contracts ON public.customer_contracts;
CREATE TRIGGER marketing_automation_contracts
  AFTER INSERT OR UPDATE ON public.customer_contracts
  FOR EACH ROW
  EXECUTE FUNCTION public.enqueue_marketing_automation_jobs();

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
  -- owner_idの解決（レコードの owner_id / user_id を優先）
  IF NULLIF(trim(COALESCE(v_new->>'owner_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_owner := trim(v_new->>'owner_id')::uuid;
  ELSIF NULLIF(trim(COALESCE(v_new->>'user_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_owner := trim(v_new->>'user_id')::uuid;
  ELSE
    v_owner := auth.uid();
  END IF;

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
  ELSIF TG_TABLE_NAME = 'customer_contracts'
    AND (TG_OP = 'INSERT' OR coalesce(v_old->>'status','') <> coalesce(v_new->>'status',''))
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
  ELSIF TG_TABLE_NAME = 'customer_contracts' THEN
    IF nullif(v_new->>'contact_id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_contact_id := trim(v_new->>'contact_id')::uuid;
    END IF;
    IF v_contact_id IS NULL AND nullif(v_new->>'deal_id','') IS NOT NULL THEN
      SELECT l.contact_id INTO v_contact_id
      FROM public.deals dl
      JOIN public.leads l ON l.id = dl.lead_id
      WHERE dl.id = v_new->>'deal_id' AND l.contact_id IS NOT NULL
      LIMIT 1;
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

-- ------------------------------------------------------------------------------
-- 5. muse_api_apply_and_complete の拡張:
--    - article_publish / document_create -> public.materials へ自動登録
--    - deal_update -> ステージ前進時に customer_documents 下書きを自動作成
--    - contract_draft (signed) -> 請求下書き + 顧問支援 を自動作成し contactId 返却
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.muse_api_apply_and_complete(
  p_key_hash text,
  p_queue_id uuid,
  p_actor text DEFAULT NULL,
  p_actor_type text DEFAULT 'muse_api',
  p_external_result jsonb DEFAULT NULL,
  p_external_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_owner_id uuid;
  v_actor text;
  v_actor_type text;
  v_row public.muse_approval_queue%ROWTYPE;
  v_payload jsonb;
  v_target jsonb;
  v_result jsonb := COALESCE(p_external_result, '{}'::jsonb);
  -- rule vars
  v_rule_source text;
  v_rule_id text;
  v_rule_name text;
  v_change_type text;
  v_proposed jsonb;
  v_before jsonb;
  v_after jsonb;
  -- article vars
  v_article_id text;
  v_article_status text;
  v_publish_action text;
  v_publish_status_label text;
  v_media_id text;
  v_product_id text;
  v_clean_slug text;
  v_base_media_url text;
  v_published_url text;
  v_published_date text;
  v_article_body text;
  v_article_title text;
  v_article_category text;
  v_meta_title text;
  v_meta_description text;
  v_excerpt text;
  v_keyword text;
  v_keywords jsonb;
  v_related_name text;
  v_related_href text;
  v_eyecatch text;
  v_video_url text;
  v_outline text;
  v_article_payload jsonb;
  -- material vault vars
  v_mat_id uuid := NULL;
  v_mat_legacy_key text;
  v_mat_item_type text;
  v_mat_content text;
  -- knowledge vars
  v_k_id text;
  v_k_title text;
  v_k_cat text;
  v_k_content text;
  v_k_tags jsonb;
  v_k_before jsonb;
  v_k_after jsonb;
  -- document vars
  v_doc_id_text text;
  v_doc_id uuid;
  v_doc_type text;
  v_doc_title text;
  v_doc_html text;
  v_doc_company_id text;
  v_doc_contact_id uuid;
  v_doc_lead_id uuid;
  v_doc_deal_id text;
  v_doc_row public.customer_documents%ROWTYPE;
  -- deal update vars
  v_deal_id text;
  v_deal_new_status text;
  v_deal_has_note boolean;
  v_deal_note text;
  v_deal_row public.deals%ROWTYPE;
  v_deal_after_row public.deals%ROWTYPE;
  v_deal_before_json jsonb;
  v_deal_after_json jsonb;
  v_deal_before_status text;
  v_deal_before_note text;
  v_deal_after_note text;
  v_deal_name text;
  v_deal_doc_type text := NULL;
  v_deal_doc_title text;
  v_deal_doc_html text;
  v_deal_doc_id uuid := NULL;
  v_deal_company_id text;
  v_deal_contact_id uuid := NULL;
  v_deal_lead_id uuid := NULL;
  v_deal_company_name text;
  v_deal_contact_name text;
  -- contract vars
  v_ct_id_text text;
  v_ct_id uuid;
  v_ct_row public.customer_contracts%ROWTYPE;
  v_ct_company_id text;
  v_ct_contact_id uuid;
  v_ct_doc_id uuid;
  v_ct_status text;
  v_ct_customer_synced boolean := false;
  v_ct_resolved_contact_id uuid := NULL;
  v_ct_invoice_id uuid := NULL;
  v_ct_invoice_num text;
  v_ct_invoice_due date;
  v_ct_engagement_id uuid := NULL;
  v_ct_company_name text;
  -- invoice vars
  v_inv_id_text text;
  v_inv_id uuid;
  v_inv_row public.customer_invoices%ROWTYPE;
  v_inv_num text;
  v_inv_company_id text;
  v_inv_contact_id uuid;
  v_inv_contract_id uuid;
  v_inv_doc_id uuid;
  v_inv_status text;
  v_inv_amount numeric;
  v_inv_tax numeric;
  -- retainer vars
  v_eng_id_text text;
  v_eng_id uuid;
  v_eng_row public.customer_service_engagements%ROWTYPE;
  v_eng_company_id text;
  v_eng_contact_id uuid;
  v_eng_contract_id uuid;
  v_eng_meeting jsonb;
  v_eng_meeting_id uuid := NULL;
  v_eng_next_meeting timestamptz;
  -- task vars
  v_task_id text;
  v_task_op text;
  v_task_row public.mst_ai_tasks%ROWTYPE;
  v_task_exists boolean := false;
  v_task_payload jsonb;
  v_task_title text;
  v_task_status text;
  v_task_priority text;
  v_task_due date;
  v_task_project_id text;
  -- triage vars
  v_tr_channel text;
  v_tr_item_id text;
  v_tr_item_uuid uuid;
  v_tr_mark_read boolean;
  v_tr_dismiss boolean;
  v_tr_category text;
  v_tr_status text;
  v_tr_memo text;
  v_tr_contact_id uuid;
  v_tr_company_id text;
  v_tr_reason_raw text;
  v_tr_reason_json jsonb;
  -- prospect company vars
  v_pc_company_id text;
  v_pc_company_name text;
  v_pc_contact_id uuid := NULL;
  v_pc_prospect_id uuid := NULL;
  v_pc_contact_name text;
  v_pc_contact_email text;
  v_pc_reg_prospect boolean;
  v_now_ms bigint := floor(extract(epoch from now()) * 1000)::bigint;
BEGIN
  IF p_key_hash IS NOT NULL AND trim(p_key_hash) <> '' THEN
    SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');
    v_owner_id := v_key.owner_id;
    v_actor := COALESCE(NULLIF(trim(p_actor), ''), format('Muse (%s: %s)', v_key.key_name, v_key.key_prefix));
    v_actor_type := 'muse_api';
  ELSE
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'MUSE_UNAUTHORIZED: 認証が必要です';
    END IF;
    v_owner_id := auth.uid();
    v_actor := COALESCE(NULLIF(trim(p_actor), ''), 'Owner (' || auth.uid()::text || ')');
    v_actor_type := COALESCE(NULLIF(trim(p_actor_type), ''), 'user');
  END IF;

  SELECT * INTO v_row
  FROM public.muse_approval_queue
  WHERE id = p_queue_id AND owner_id = v_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の承認キューアイテムが見つかりません';
  END IF;

  IF v_row.status NOT IN ('approved', 'executing') THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: 承認されていないアイテムは実行できません（現在の状態: %）', v_row.status;
  END IF;

  IF p_external_error IS NOT NULL AND trim(p_external_error) <> '' THEN
    UPDATE public.muse_approval_queue
    SET status = 'failed',
        error_message = p_external_error,
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;

    INSERT INTO public.muse_execution_logs (
      owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
    ) VALUES (
      v_owner_id, v_row.id, v_actor, v_actor_type, v_row.action_type, 'execution_failed',
      v_row.title, jsonb_build_object('error', p_external_error)
    );
    RETURN to_jsonb(v_row);
  END IF;

  v_payload := COALESCE(v_row.draft_payload, '{}'::jsonb);
  v_target := COALESCE(v_row.target_ref, '{}'::jsonb);

  IF v_row.action_type = 'automation_rule_change' THEN
    v_rule_source := COALESCE(v_target->>'ruleSource', v_payload->>'ruleSource', 'marketing_automation_scenarios');
    v_rule_id := COALESCE(NULLIF(v_target->>'ruleId', ''), NULLIF(v_payload->>'ruleId', ''), 'rule-' || v_now_ms::text);
    v_change_type := COALESCE(v_payload->>'changeType', 'update');
    v_proposed := COALESCE(v_payload->'proposedRule', '{}'::jsonb);
    v_before := v_payload->'beforeState';
    v_rule_name := COALESCE(v_proposed->>'name', v_proposed->>'title', v_before->'config'->>'name', v_before->>'name', v_rule_id);

    IF v_rule_source = 'marketing_automation_scenarios' THEN
      IF v_change_type = 'delete' THEN
        DELETE FROM public.marketing_automation_scenarios
        WHERE owner_id = v_owner_id AND scenario_id = v_rule_id;
        v_after := NULL;
      ELSE
        SELECT jsonb_build_object('scenario_id', s.scenario_id, 'config', s.config)
        INTO v_before
        FROM public.marketing_automation_scenarios s
        WHERE s.owner_id = v_owner_id AND s.scenario_id = v_rule_id
        LIMIT 1;

        INSERT INTO public.marketing_automation_scenarios (owner_id, scenario_id, config, updated_at)
        VALUES (
          v_owner_id,
          v_rule_id,
          COALESCE(v_before->'config', '{}'::jsonb) || v_proposed,
          now()
        )
        ON CONFLICT (owner_id, scenario_id) DO UPDATE SET
          config = COALESCE(public.marketing_automation_scenarios.config, '{}'::jsonb) || v_proposed,
          updated_at = now();

        SELECT jsonb_build_object('scenario_id', s.scenario_id, 'config', s.config)
        INTO v_after
        FROM public.marketing_automation_scenarios s
        WHERE s.owner_id = v_owner_id AND s.scenario_id = v_rule_id
        LIMIT 1;
      END IF;
    ELSIF v_rule_source = 'mst_ai_automation_rules' THEN
      IF v_change_type = 'delete' THEN
        DELETE FROM public.mst_ai_automation_rules
        WHERE user_id = v_owner_id AND id = v_rule_id;
        v_after := NULL;
      ELSE
        INSERT INTO public.mst_ai_automation_rules (
          user_id, id, trigger_event, is_enabled, ai_mode, approval_policy, task_due_in_days, updated_at, payload
        ) VALUES (
          v_owner_id,
          v_rule_id,
          COALESCE(NULLIF(v_proposed->>'triggerEvent', ''), NULLIF(v_proposed->>'trigger_event', ''), 'diagnosis_submitted'),
          COALESCE((v_proposed->>'isEnabled')::boolean, (v_proposed->>'is_enabled')::boolean, false),
          COALESCE(NULLIF(v_proposed->>'aiMode', ''), NULLIF(v_proposed->>'ai_mode', ''), 'suggest'),
          COALESCE(NULLIF(v_proposed->>'approvalPolicy', ''), NULLIF(v_proposed->>'approval_policy', ''), 'always'),
          COALESCE(NULLIF(v_proposed->>'taskDueInDays', '')::integer, NULLIF(v_proposed->>'task_due_in_days', '')::integer, 1),
          now(),
          jsonb_build_object('id', v_rule_id) || v_proposed
        )
        ON CONFLICT (user_id, id) DO UPDATE SET
          trigger_event = COALESCE(NULLIF(v_proposed->>'triggerEvent', ''), NULLIF(v_proposed->>'trigger_event', ''), public.mst_ai_automation_rules.trigger_event),
          is_enabled = COALESCE((v_proposed->>'isEnabled')::boolean, (v_proposed->>'is_enabled')::boolean, public.mst_ai_automation_rules.is_enabled),
          ai_mode = COALESCE(NULLIF(v_proposed->>'aiMode', ''), NULLIF(v_proposed->>'ai_mode', ''), public.mst_ai_automation_rules.ai_mode),
          approval_policy = COALESCE(NULLIF(v_proposed->>'approvalPolicy', ''), NULLIF(v_proposed->>'approval_policy', ''), public.mst_ai_automation_rules.approval_policy),
          task_due_in_days = COALESCE(NULLIF(v_proposed->>'taskDueInDays', '')::integer, NULLIF(v_proposed->>'task_due_in_days', '')::integer, public.mst_ai_automation_rules.task_due_in_days),
          updated_at = now(),
          payload = public.mst_ai_automation_rules.payload || v_proposed;

        SELECT to_jsonb(r) INTO v_after FROM public.mst_ai_automation_rules r WHERE r.user_id = v_owner_id AND r.id = v_rule_id LIMIT 1;
      END IF;
    ELSIF v_rule_source = 'line_auto_reply_rules' THEN
      IF v_change_type = 'delete' THEN
        DELETE FROM public.line_auto_reply_rules
        WHERE owner_id = v_owner_id AND id::text = v_rule_id;
        v_after := NULL;
      ELSE
        UPDATE public.line_auto_reply_rules
        SET name = COALESCE(NULLIF(v_proposed->>'name', ''), name),
            match_mode = COALESCE(NULLIF(v_proposed->>'match_mode', ''), match_mode),
            match_text = COALESCE(NULLIF(v_proposed->>'match_text', ''), match_text),
            reply_text = COALESCE(v_proposed->>'reply_text', reply_text),
            priority = COALESCE(NULLIF(v_proposed->>'priority', '')::integer, priority),
            enabled = COALESCE((v_proposed->>'enabled')::boolean, enabled),
            updated_at = now()
        WHERE owner_id = v_owner_id AND id::text = v_rule_id;
        SELECT to_jsonb(lr) INTO v_after FROM public.line_auto_reply_rules lr WHERE lr.owner_id = v_owner_id AND lr.id::text = v_rule_id LIMIT 1;
      END IF;
    END IF;

    INSERT INTO public.muse_rule_change_history (
      owner_id, queue_item_id, rule_source, rule_id, rule_name, change_type, before_state, after_state, applied_by
    ) VALUES (
      v_owner_id, v_row.id, v_rule_source, v_rule_id, v_rule_name, v_change_type, v_before, v_after, v_actor
    );

    v_result := v_result || jsonb_build_object('ruleSource', v_rule_source, 'ruleId', v_rule_id, 'changeType', v_change_type);

  ELSIF v_row.action_type = 'article_publish' THEN
    v_article_id := COALESCE(NULLIF(v_target->>'articleId', ''), NULLIF(v_payload->>'articleId', ''), 'article-' || v_now_ms::text);
    v_publish_action := COALESCE(NULLIF(v_payload->>'publishAction', ''), 'draft');
    v_article_status := CASE
      WHEN v_publish_action = 'publish' THEN '公開'
      WHEN v_publish_action = 'schedule' THEN 'scheduled'
      ELSE '下書き'
    END;
    v_publish_status_label := CASE
      WHEN v_publish_action = 'publish' THEN '公開'
      WHEN v_publish_action = 'schedule' THEN '予約'
      ELSE '下書き'
    END;

    v_media_id := COALESCE(NULLIF(v_payload->>'mediaId', ''), NULLIF(v_target->>'mediaId', ''), 'mst_official_corporate_hp');
    v_product_id := COALESCE(NULLIF(v_payload->>'productId', ''), NULLIF(v_target->>'productId', ''));
    IF v_product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_product_id) THEN
      v_product_id := NULL;
    END IF;

    v_clean_slug := COALESCE(NULLIF(v_payload->>'slug', ''), NULLIF(v_target->>'slug', ''), '');
    IF v_clean_slug = '' THEN
      v_clean_slug := regexp_replace(v_article_id, '^article-', '');
    END IF;
    v_clean_slug := trim(both '-' from regexp_replace(regexp_replace(lower(v_clean_slug), '[^a-z0-9_-]+', '-', 'g'), '-+', '-', 'g'));
    IF v_clean_slug = '' THEN
      v_clean_slug := 'insight-' || v_now_ms::text;
    END IF;

    SELECT regexp_replace(
      COALESCE(
        NULLIF(m.payload->>'mediaUrl', ''),
        CASE WHEN NULLIF(m.payload->>'url', '') IS NOT NULL THEN regexp_replace(m.payload->>'url', '/+$', '') || '/media' ELSE NULL END,
        'https://corp.mstcorp.info/media'
      ),
      '/+$',
      ''
    )
    INTO v_base_media_url
    FROM public.mst_ai_acquisition_records m
    WHERE m.user_id = v_owner_id
      AND m.record_type = 'media'
      AND m.id = v_media_id
    LIMIT 1;

    v_base_media_url := COALESCE(NULLIF(v_base_media_url, ''), 'https://corp.mstcorp.info/media');
    v_published_url := CASE WHEN v_article_status = '公開' THEN v_base_media_url || '/' || v_clean_slug || '/' ELSE '' END;
    v_published_date := CASE WHEN v_article_status = '公開' THEN to_char(now() AT TIME ZONE 'Asia/Tokyo', 'YYYY.MM.DD') ELSE '' END;

    v_article_title := COALESCE(NULLIF(v_payload->>'title', ''), v_row.title);
    v_article_category := COALESCE(NULLIF(v_payload->>'category', ''), '経営改善・利益改善');
    v_article_body := COALESCE(NULLIF(v_payload->>'body', ''), NULLIF(v_payload->>'content', ''), '');
    v_outline := COALESCE(v_payload->>'outline', '');
    v_meta_title := COALESCE(v_payload->>'metaTitle', '');
    v_meta_description := COALESCE(NULLIF(v_payload->>'metaDescription', ''), NULLIF(v_payload->>'excerpt', ''), '');
    v_excerpt := COALESCE(NULLIF(v_payload->>'excerpt', ''), NULLIF(v_payload->>'metaDescription', ''), '');

    v_keyword := COALESCE(NULLIF(v_payload->>'keyword', ''), '');
    IF v_keyword = '' AND jsonb_typeof(v_payload->'keywords') = 'array' THEN
      SELECT COALESCE(string_agg(elem, ', '), '')
      INTO v_keyword
      FROM jsonb_array_elements_text(v_payload->'keywords') AS elem
      WHERE trim(elem) <> '';
    END IF;

    IF jsonb_typeof(v_payload->'keywords') = 'array' THEN
      v_keywords := v_payload->'keywords';
    ELSIF v_keyword <> '' THEN
      v_keywords := to_jsonb(regexp_split_to_array(v_keyword, '\s*[,、]\s*'));
    ELSE
      v_keywords := '[]'::jsonb;
    END IF;

    v_related_name := COALESCE(v_payload->>'relatedServiceName', '');
    v_related_href := COALESCE(v_payload->>'relatedServiceHref', '');
    v_eyecatch := COALESCE(
      NULLIF(v_payload->>'heroImage', ''),
      NULLIF(v_payload->>'thumbnailUrl', ''),
      NULLIF(v_payload->>'eyecatchImage', ''),
      ''
    );
    v_video_url := COALESCE(v_payload->>'videoUrl', '');

    v_article_payload := jsonb_build_object(
      'id', v_article_id,
      'mediaId', v_media_id,
      'title', v_article_title,
      'body', v_article_body,
      'content', v_article_body,
      'outline', v_outline,
      'category', v_article_category,
      'slug', v_clean_slug,
      'metaTitle', v_meta_title,
      'metaDescription', v_meta_description,
      'excerpt', v_excerpt,
      'keyword', v_keyword,
      'keywords', v_keywords,
      'tags', COALESCE(v_payload->'tags', '[]'::jsonb),
      'relatedServiceName', v_related_name,
      'relatedServiceHref', v_related_href,
      'eyecatchImage', v_eyecatch,
      'heroImage', v_eyecatch,
      'thumbnailUrl', v_eyecatch,
      'videoUrl', v_video_url,
      'publishStatus', v_publish_status_label,
      'publishedDate', v_published_date,
      'publishedUrl', v_published_url,
      'scheduledAt', v_payload->>'scheduledAt',
      'publishedAt', CASE WHEN v_article_status = '公開' THEN now()::text ELSE NULL END,
      'source', 'muse'
    );

    INSERT INTO public.mst_ai_acquisition_records (
      user_id, id, record_type, title, product_id, status, payload, created_at, updated_at
    ) VALUES (
      v_owner_id,
      v_article_id,
      'article',
      v_article_title,
      v_product_id,
      v_article_status,
      v_article_payload,
      now(),
      now()
    )
    ON CONFLICT (user_id, id) DO UPDATE SET
      title = EXCLUDED.title,
      product_id = COALESCE(EXCLUDED.product_id, public.mst_ai_acquisition_records.product_id),
      status = EXCLUDED.status,
      payload = public.mst_ai_acquisition_records.payload
        || EXCLUDED.payload
        || jsonb_build_object(
          'publishedDate',
          CASE
            WHEN EXCLUDED.status = '公開' THEN COALESCE(
              NULLIF(public.mst_ai_acquisition_records.payload->>'publishedDate', ''),
              EXCLUDED.payload->>'publishedDate'
            )
            ELSE ''
          END
        ),
      updated_at = now();

    -- 成果物保管庫へ自動登録（冪等）
    v_mat_legacy_key := 'muse:article:' || v_article_id;
    v_mat_item_type := CASE WHEN v_published_url <> '' THEN 'link' ELSE 'text' END;
    v_mat_content := NULLIF(COALESCE(NULLIF(v_article_body, ''), NULLIF(v_outline, ''), v_article_title), '');

    UPDATE public.materials
    SET title = v_article_title,
        category = CASE WHEN v_published_url <> '' THEN 'website' ELSE 'draft' END,
        product_id = COALESCE(v_product_id, product_id),
        notes = COALESCE(NULLIF(v_excerpt, ''), notes, 'Muse記事自動登録'),
        item_type = v_mat_item_type,
        external_url = CASE WHEN v_mat_item_type = 'link' THEN v_published_url ELSE NULL END,
        content_text = v_mat_content,
        status = CASE WHEN v_article_status = '公開' THEN 'published' ELSE 'draft' END,
        source_type = 'muse',
        updated_at = now()
    WHERE legacy_local_id = v_mat_legacy_key
    RETURNING id INTO v_mat_id;

    IF v_mat_id IS NULL THEN
      INSERT INTO public.materials (
        user_id, title, category, product_id, notes, item_type, external_url, content_text,
        status, source_type, legacy_local_id, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_article_title,
        CASE WHEN v_published_url <> '' THEN 'website' ELSE 'draft' END,
        v_product_id,
        COALESCE(NULLIF(v_excerpt, ''), 'Muse記事自動登録'),
        v_mat_item_type,
        CASE WHEN v_mat_item_type = 'link' THEN v_published_url ELSE NULL END,
        v_mat_content,
        CASE WHEN v_article_status = '公開' THEN 'published' ELSE 'draft' END,
        'muse',
        v_mat_legacy_key,
        now(),
        now()
      )
      RETURNING id INTO v_mat_id;
    END IF;

    v_result := v_result || jsonb_build_object(
      'articleId', v_article_id,
      'articleStatus', v_article_status,
      'mediaId', v_media_id,
      'slug', v_clean_slug,
      'publishedUrl', v_published_url,
      'materialId', v_mat_id
    );

  ELSIF v_row.action_type IN ('knowledge_create', 'knowledge_update') THEN
    v_k_id := COALESCE(NULLIF(v_target->>'knowledgeId', ''), NULLIF(v_payload->>'knowledgeId', ''), 'knowledge-muse-' || v_now_ms::text);
    v_k_cat := COALESCE(NULLIF(v_payload->>'category', ''), 'business');
    IF v_k_cat NOT IN ('business', 'product', 'customer', 'decision', 'research', 'deliverable') THEN
      v_k_cat := 'business';
    END IF;
    v_k_tags := COALESCE(v_payload->'tags', '[]'::jsonb);

    IF v_row.action_type = 'knowledge_update' THEN
      SELECT jsonb_build_object(
        'id', k.id, 'title', k.title, 'category', k.category, 'content', k.content, 'tags', k.tags, 'updated_at', k.updated_at
      )
      INTO v_k_before
      FROM public.mst_ai_knowledge_items k
      WHERE k.user_id = v_owner_id AND k.id = v_k_id
      LIMIT 1;
      v_k_title := COALESCE(NULLIF(v_payload->>'title', ''), v_k_before->>'title', v_row.title);
      v_k_content := COALESCE(v_payload->>'content', v_k_before->>'content', '');
    ELSE
      v_k_before := NULL;
      v_k_title := COALESCE(NULLIF(v_payload->>'title', ''), v_row.title);
      v_k_content := COALESCE(v_payload->>'content', '');
    END IF;

    INSERT INTO public.mst_ai_knowledge_items (
      user_id, id, title, category, content, tags, created_at, updated_at, payload
    ) VALUES (
      v_owner_id,
      v_k_id,
      v_k_title,
      v_k_cat,
      v_k_content,
      v_k_tags,
      now(),
      now(),
      jsonb_build_object(
        'id', v_k_id,
        'title', v_k_title,
        'category', v_k_cat,
        'content', v_k_content,
        'tags', v_k_tags,
        'createdAt', v_now_ms,
        'updatedAt', v_now_ms,
        'knowledgeAccess', jsonb_build_object('scope', 'all', 'roleIds', '[]'::jsonb)
      )
    )
    ON CONFLICT (user_id, id) DO UPDATE SET
      title = EXCLUDED.title,
      category = EXCLUDED.category,
      content = EXCLUDED.content,
      tags = EXCLUDED.tags,
      updated_at = now(),
      payload = public.mst_ai_knowledge_items.payload || jsonb_build_object(
        'title', EXCLUDED.title,
        'category', EXCLUDED.category,
        'content', EXCLUDED.content,
        'tags', EXCLUDED.tags,
        'updatedAt', v_now_ms
      );

    v_k_after := jsonb_build_object(
      'id', v_k_id, 'title', v_k_title, 'category', v_k_cat, 'content', v_k_content, 'tags', v_k_tags
    );

    INSERT INTO public.muse_knowledge_history (
      owner_id, queue_item_id, knowledge_id, operation, before_state, after_state, changed_by
    ) VALUES (
      v_owner_id,
      v_row.id,
      v_k_id,
      CASE WHEN v_row.action_type = 'knowledge_update' THEN 'update' ELSE 'create' END,
      v_k_before,
      v_k_after,
      v_actor
    );

    v_result := v_result || jsonb_build_object('knowledgeId', v_k_id, 'operation', v_row.action_type);

  ELSIF v_row.action_type = 'document_create' THEN
    v_doc_id_text := NULLIF(trim(COALESCE(v_target->>'documentId', v_payload->>'documentId', '')), '');
    v_doc_type := COALESCE(NULLIF(trim(COALESCE(v_payload->>'documentType', '')), ''), 'proposal');
    IF v_doc_type NOT IN ('proposal', 'estimate', 'contract', 'invoice', 'monthly_report', 'diagnosis_report', 'other') THEN
      v_doc_type := 'proposal';
    END IF;
    v_doc_title := COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), v_row.title);
    v_doc_html := replace(
      replace(
        COALESCE(NULLIF(v_payload->>'bodyHtml', ''), NULLIF(v_payload->>'body_html', ''), ''),
        '__MUSE_COMPANY_NAME__',
        ''
      ),
      '__MUSE_CONTACT_NAME__',
      ''
    );

    v_doc_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', v_target->>'companyId', '')), '');
    IF v_doc_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_doc_company_id) THEN
      v_doc_company_id := NULL;
    END IF;

    v_doc_contact_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contactId', v_target->>'contactId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_doc_contact_id := trim(COALESCE(v_payload->>'contactId', v_target->>'contactId'))::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_doc_contact_id) THEN
        v_doc_contact_id := NULL;
      END IF;
    END IF;

    v_doc_lead_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'leadId', v_target->>'leadId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_doc_lead_id := trim(COALESCE(v_payload->>'leadId', v_target->>'leadId'))::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = v_doc_lead_id) THEN
        v_doc_lead_id := NULL;
      END IF;
    END IF;

    v_doc_deal_id := NULLIF(trim(COALESCE(v_payload->>'dealId', v_target->>'dealId', '')), '');
    IF v_doc_deal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.deals dl WHERE dl.id = v_doc_deal_id) THEN
      v_doc_deal_id := NULL;
    END IF;

    IF v_doc_id_text IS NOT NULL AND v_doc_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_doc_id := v_doc_id_text::uuid;
      UPDATE public.customer_documents
      SET document_type = v_doc_type,
          title = v_doc_title,
          status = 'approved',
          body_html = replace(v_doc_html, '/docs/preview', '/docs/' || v_doc_id::text),
          company_id = COALESCE(v_doc_company_id, company_id),
          contact_id = COALESCE(v_doc_contact_id, contact_id),
          lead_id = COALESCE(v_doc_lead_id, lead_id),
          deal_id = COALESCE(v_doc_deal_id, deal_id),
          updated_at = now()
      WHERE id = v_doc_id
        AND owner_id = v_owner_id
      RETURNING * INTO v_doc_row;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の重要書類が見つかりません (%)', v_doc_id_text;
      END IF;
    ELSE
      INSERT INTO public.customer_documents (
        owner_id, document_type, title, status, body_html,
        company_id, contact_id, lead_id, deal_id, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_doc_type,
        v_doc_title,
        'approved',
        v_doc_html,
        v_doc_company_id,
        v_doc_contact_id,
        v_doc_lead_id,
        v_doc_deal_id,
        now(),
        now()
      )
      RETURNING * INTO v_doc_row;

      IF v_doc_row.body_html LIKE '%/docs/preview%' THEN
        UPDATE public.customer_documents
        SET body_html = replace(body_html, '/docs/preview', '/docs/' || v_doc_row.id::text)
        WHERE id = v_doc_row.id
        RETURNING * INTO v_doc_row;
      END IF;
    END IF;

    -- 成果物保管庫へ自動登録（冪等）
    v_mat_legacy_key := 'muse:document:' || v_doc_row.id::text;
    UPDATE public.materials
    SET title = v_doc_row.title,
        category = 'document',
        notes = 'Muse作成書類（種別: ' || COALESCE(v_doc_row.document_type, 'proposal') || '）',
        item_type = 'link',
        external_url = 'https://corp.mstcorp.info/docs/' || v_doc_row.id::text,
        content_text = NULLIF(v_doc_row.body_html, ''),
        status = 'approved',
        source_type = 'muse',
        updated_at = now()
    WHERE legacy_local_id = v_mat_legacy_key
    RETURNING id INTO v_mat_id;

    IF v_mat_id IS NULL THEN
      INSERT INTO public.materials (
        user_id, title, category, notes, item_type, external_url, content_text,
        status, source_type, legacy_local_id, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_doc_row.title,
        'document',
        'Muse作成書類（種別: ' || COALESCE(v_doc_row.document_type, 'proposal') || '）',
        'link',
        'https://corp.mstcorp.info/docs/' || v_doc_row.id::text,
        NULLIF(v_doc_row.body_html, ''),
        'approved',
        'muse',
        v_mat_legacy_key,
        now(),
        now()
      )
      RETURNING id INTO v_mat_id;
    END IF;

    v_result := v_result || jsonb_build_object(
      'documentId', v_doc_row.id,
      'title', v_doc_row.title,
      'documentType', v_doc_row.document_type,
      'status', v_doc_row.status,
      'pdfPath', '/api/muse/documents/' || v_doc_row.id::text || '/pdf',
      'publicApplyUrl', 'https://corp.mstcorp.info/docs/' || v_doc_row.id::text,
      'materialId', v_mat_id
    );

  ELSIF v_row.action_type = 'document_send' THEN
    v_doc_id_text := NULLIF(trim(COALESCE(v_target->>'documentId', v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NOT NULL AND v_doc_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_doc_id := v_doc_id_text::uuid;
      UPDATE public.customer_documents
      SET status = CASE WHEN status = 'archived' THEN 'archived' ELSE 'sent' END,
          updated_at = now()
      WHERE id = v_doc_id
        AND owner_id = v_owner_id;

      v_result := v_result || jsonb_build_object(
        'documentId', v_doc_id,
        'documentStatus', 'sent'
      );
    END IF;

  ELSIF v_row.action_type = 'deal_update' THEN
    v_deal_id := NULLIF(trim(COALESCE(v_target->>'dealId', v_payload->>'dealId', '')), '');
    v_deal_new_status := NULLIF(trim(COALESCE(v_payload->>'status', v_target->>'status', '')), '');
    v_deal_has_note := COALESCE((v_payload->>'hasNote')::boolean, v_payload ? 'note');
    v_deal_note := CASE
      WHEN v_deal_has_note AND v_payload->'note' = 'null'::jsonb THEN NULL
      WHEN v_deal_has_note THEN v_payload->>'note'
      ELSE NULL
    END;

    IF v_deal_id IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 更新対象の商談ID（dealId）が指定されていません';
    END IF;
    IF v_deal_new_status IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 更新後の商談ステータス（status）が指定されていません';
    END IF;

    SELECT * INTO v_deal_row
    FROM public.deals
    WHERE id = v_deal_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の商談が見つかりません (%)', v_deal_id;
    END IF;

    v_deal_before_json := to_jsonb(v_deal_row);
    v_deal_before_status := COALESCE(
      NULLIF(trim(COALESCE(v_deal_before_json->>'proposal_status', '')), ''),
      NULLIF(trim(COALESCE(v_deal_before_json->>'status', '')), ''),
      NULLIF(trim(COALESCE(v_deal_before_json->>'stage', '')), ''),
      '未設定'
    );
    v_deal_before_note := NULLIF(COALESCE(v_deal_before_json->>'memo', v_deal_before_json->>'notes', ''), '');
    v_deal_name := COALESCE(
      NULLIF(trim(COALESCE(v_deal_before_json->>'deal_name', '')), ''),
      NULLIF(trim(COALESCE(v_deal_before_json->>'proposal_plan_name', '')), ''),
      '商談 ' || v_deal_id
    );

    UPDATE public.deals
    SET proposal_status = v_deal_new_status,
        status = v_deal_new_status,
        memo = CASE WHEN v_deal_has_note THEN NULLIF(trim(COALESCE(v_deal_note, '')), '') ELSE memo END,
        updated_at = now()
    WHERE id = v_deal_id
    RETURNING * INTO v_deal_after_row;

    v_deal_after_json := to_jsonb(v_deal_after_row);
    v_deal_after_note := NULLIF(COALESCE(v_deal_after_json->>'memo', ''), '');

    INSERT INTO public.muse_deal_update_history (
      owner_id, queue_item_id, deal_id,
      before_status, after_status,
      before_note, after_note,
      before_state, after_state,
      note, changed_by
    ) VALUES (
      v_owner_id,
      v_row.id,
      v_deal_id,
      v_deal_before_status,
      v_deal_new_status,
      v_deal_before_note,
      v_deal_after_note,
      jsonb_build_object(
        'dealId', v_deal_id,
        'dealName', v_deal_name,
        'status', v_deal_before_status,
        'proposal_status', v_deal_before_json->>'proposal_status',
        'memo', v_deal_before_note,
        'updated_at', v_deal_before_json->>'updated_at'
      ),
      jsonb_build_object(
        'dealId', v_deal_id,
        'dealName', v_deal_name,
        'status', v_deal_new_status,
        'proposal_status', v_deal_after_json->>'proposal_status',
        'memo', v_deal_after_note,
        'updated_at', v_deal_after_json->>'updated_at'
      ),
      CASE WHEN v_deal_has_note THEN v_deal_after_note ELSE NULL END,
      v_actor
    );

    -- 商談ステージ進行に応じた書類下書き自動作成（冪等）
    IF v_deal_new_status IN ('面談完了', '要件提案', '提案中', '商談中', '提案済') THEN
      v_deal_doc_type := 'proposal';
    ELSIF v_deal_new_status IN ('見積提示', '見積提出') THEN
      v_deal_doc_type := 'estimate';
    ELSIF v_deal_new_status IN ('最終交渉') THEN
      v_deal_doc_type := 'contract';
    ELSE
      v_deal_doc_type := NULL;
    END IF;

    IF v_deal_doc_type IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.customer_documents cd
      WHERE cd.owner_id = v_owner_id
        AND cd.deal_id = v_deal_id
        AND cd.document_type = v_deal_doc_type
        AND COALESCE(cd.status, 'draft') <> 'archived'
    ) THEN
      v_deal_company_id := NULLIF(trim(COALESCE(v_deal_after_json->>'company_id', '')), '');
      IF NULLIF(trim(COALESCE(v_deal_after_json->>'lead_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_deal_lead_id := trim(v_deal_after_json->>'lead_id')::uuid;
      END IF;
      IF v_deal_lead_id IS NOT NULL THEN
        SELECT l.contact_id INTO v_deal_contact_id FROM public.leads l WHERE l.id = v_deal_lead_id LIMIT 1;
      END IF;
      IF v_deal_contact_id IS NULL AND v_deal_company_id IS NOT NULL THEN
        SELECT ct.id INTO v_deal_contact_id FROM public.contacts ct WHERE ct.company_id = v_deal_company_id ORDER BY ct.updated_at DESC LIMIT 1;
      END IF;

      SELECT c.company_name INTO v_deal_company_name FROM public.companies c WHERE c.id = v_deal_company_id LIMIT 1;
      SELECT ct.full_name INTO v_deal_contact_name FROM public.contacts ct WHERE ct.id = v_deal_contact_id LIMIT 1;

      v_deal_doc_title := COALESCE(NULLIF(v_deal_company_name, ''), v_deal_name) || ' ' || CASE v_deal_doc_type
        WHEN 'proposal' THEN 'ご提案書（下書き）'
        WHEN 'estimate' THEN '御見積書（下書き）'
        ELSE '契約書（下書き）'
      END;

      v_deal_doc_html := '<section><h1>'
        || replace(replace(replace(v_deal_doc_title, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || '</h1><p>対象企業: '
        || replace(replace(replace(COALESCE(v_deal_company_name, '未設定'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || ' / ご担当者: '
        || replace(replace(replace(COALESCE(v_deal_contact_name, 'ご担当者様'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || '</p><p>商談「'
        || replace(replace(replace(v_deal_name, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || '」が「'
        || replace(replace(replace(v_deal_new_status, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
        || '」へ進行したため自動生成された下書きです。</p></section>';

      INSERT INTO public.customer_documents (
        owner_id, document_type, title, status, body_html,
        company_id, contact_id, lead_id, deal_id, created_at, updated_at
      ) VALUES (
        v_owner_id, v_deal_doc_type, v_deal_doc_title, 'draft', v_deal_doc_html,
        v_deal_company_id, v_deal_contact_id, v_deal_lead_id, v_deal_id, now(), now()
      )
      RETURNING id INTO v_deal_doc_id;
    END IF;

    v_result := v_result || jsonb_build_object(
      'dealId', v_deal_id,
      'dealName', v_deal_name,
      'beforeStatus', v_deal_before_status,
      'afterStatus', v_deal_new_status,
      'status', v_deal_new_status,
      'beforeNote', v_deal_before_note,
      'afterNote', v_deal_after_note,
      'note', v_deal_after_note,
      'updatedAt', v_deal_after_json->>'updated_at',
      'autoDocumentId', v_deal_doc_id,
      'autoDocumentType', v_deal_doc_type
    );

  ELSIF v_row.action_type = 'contract_draft' THEN
    v_ct_id_text := NULLIF(trim(COALESCE(v_target->>'contractId', v_payload->>'contractId', '')), '');
    v_ct_status := COALESCE(NULLIF(trim(COALESCE(v_payload->>'status', '')), ''), 'draft');
    IF v_ct_status NOT IN ('draft', 'under_review', 'sent', 'signed', 'expired', 'canceled') THEN
      v_ct_status := 'draft';
    END IF;
    v_ct_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_ct_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_ct_company_id) THEN
      v_ct_company_id := NULL;
    END IF;
    v_ct_contact_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_ct_contact_id := trim(v_payload->>'contactId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_ct_contact_id) THEN v_ct_contact_id := NULL; END IF;
    END IF;
    v_ct_doc_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'documentId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_ct_doc_id := trim(v_payload->>'documentId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.customer_documents doc WHERE doc.id = v_ct_doc_id AND doc.owner_id = v_owner_id) THEN v_ct_doc_id := NULL; END IF;
    END IF;

    IF v_ct_id_text IS NOT NULL AND v_ct_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_ct_id := v_ct_id_text::uuid;
      UPDATE public.customer_contracts
      SET title = COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), title),
          counterparty_name = COALESCE(NULLIF(trim(COALESCE(v_payload->>'counterpartyName', '')), ''), counterparty_name),
          contract_type = COALESCE(NULLIF(trim(COALESCE(v_payload->>'contractType', '')), ''), contract_type),
          status = v_ct_status,
          company_id = COALESCE(v_ct_company_id, company_id),
          contact_id = COALESCE(v_ct_contact_id, contact_id),
          deal_id = COALESCE(NULLIF(trim(COALESCE(v_payload->>'dealId', '')), ''), deal_id),
          product_id = COALESCE(NULLIF(trim(COALESCE(v_payload->>'productId', '')), ''), product_id),
          document_id = COALESCE(v_ct_doc_id, document_id),
          amount = COALESCE(NULLIF(v_payload->>'amount', '')::numeric, amount),
          start_date = COALESCE(NULLIF(v_payload->>'startDate', '')::date, start_date),
          end_date = COALESCE(NULLIF(v_payload->>'endDate', '')::date, end_date),
          notes = COALESCE(NULLIF(v_payload->>'notes', ''), notes),
          updated_at = now()
      WHERE id = v_ct_id AND owner_id = v_owner_id
      RETURNING * INTO v_ct_row;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の契約が見つかりません (%)', v_ct_id_text;
      END IF;
    ELSE
      INSERT INTO public.customer_contracts (
        owner_id, title, counterparty_name, contract_type, status,
        company_id, contact_id, deal_id, product_id, document_id,
        amount, start_date, end_date, notes, created_at, updated_at
      ) VALUES (
        v_owner_id,
        COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), v_row.title),
        NULLIF(trim(COALESCE(v_payload->>'counterpartyName', '')), ''),
        COALESCE(NULLIF(trim(COALESCE(v_payload->>'contractType', '')), ''), 'service_agreement'),
        v_ct_status,
        v_ct_company_id,
        v_ct_contact_id,
        NULLIF(trim(COALESCE(v_payload->>'dealId', '')), ''),
        NULLIF(trim(COALESCE(v_payload->>'productId', '')), ''),
        v_ct_doc_id,
        COALESCE(NULLIF(v_payload->>'amount', '')::numeric, 0),
        NULLIF(v_payload->>'startDate', '')::date,
        NULLIF(v_payload->>'endDate', '')::date,
        NULLIF(v_payload->>'notes', ''),
        now(),
        now()
      )
      RETURNING * INTO v_ct_row;
    END IF;

    IF v_ct_row.status = 'signed' THEN
      IF v_ct_row.company_id IS NOT NULL THEN
        INSERT INTO public.customers (
          company_id, contract_status, contract_start_date, last_updated_at, memo, created_at
        ) VALUES (
          v_ct_row.company_id,
          '契約中',
          COALESCE(v_ct_row.start_date, CURRENT_DATE),
          now(),
          'Muse承認済み契約確定により自動連携',
          now()
        )
        ON CONFLICT (company_id) DO UPDATE SET
          contract_status = '契約中',
          contract_start_date = COALESCE(public.customers.contract_start_date, EXCLUDED.contract_start_date),
          last_updated_at = now();
        v_ct_customer_synced := true;
      END IF;

      -- 連絡先解決
      v_ct_resolved_contact_id := v_ct_row.contact_id;
      IF v_ct_resolved_contact_id IS NULL AND v_ct_row.deal_id IS NOT NULL THEN
        SELECT l.contact_id INTO v_ct_resolved_contact_id
        FROM public.deals dl
        JOIN public.leads l ON l.id = dl.lead_id
        WHERE dl.id = v_ct_row.deal_id AND l.contact_id IS NOT NULL
        LIMIT 1;
      END IF;
      IF v_ct_resolved_contact_id IS NULL AND v_ct_row.company_id IS NOT NULL THEN
        SELECT ct.id INTO v_ct_resolved_contact_id
        FROM public.contacts ct
        WHERE ct.company_id = v_ct_row.company_id
        ORDER BY ct.updated_at DESC
        LIMIT 1;
      END IF;

      SELECT COALESCE(
        NULLIF(v_ct_row.counterparty_name, ''),
        (SELECT c.company_name FROM public.companies c WHERE c.id = v_ct_row.company_id LIMIT 1),
        '顧客'
      ) INTO v_ct_company_name;

      -- 請求下書きの自動作成（冪等）
      SELECT i.id INTO v_ct_invoice_id
      FROM public.customer_invoices i
      WHERE i.owner_id = v_owner_id
        AND i.contract_id = v_ct_row.id
        AND COALESCE(i.status, 'draft') <> 'canceled'
      ORDER BY i.created_at DESC
      LIMIT 1;

      IF v_ct_invoice_id IS NULL THEN
        v_ct_invoice_num := 'INV-' || to_char(now() AT TIME ZONE 'Asia/Tokyo', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
        v_ct_invoice_due := (date_trunc('month', COALESCE(v_ct_row.start_date, CURRENT_DATE)::timestamp) + interval '2 months' - interval '1 day')::date;
        INSERT INTO public.customer_invoices (
          owner_id, invoice_number, title, recipient_name, status,
          company_id, contact_id, contract_id, product_id, document_id,
          amount, tax_amount, issue_date, due_date, notes, created_at, updated_at
        ) VALUES (
          v_owner_id,
          v_ct_invoice_num,
          COALESCE(NULLIF(v_ct_row.title, ''), '契約') || ' ご請求書',
          v_ct_company_name,
          'draft',
          v_ct_row.company_id,
          v_ct_resolved_contact_id,
          v_ct_row.id,
          v_ct_row.product_id,
          v_ct_row.document_id,
          COALESCE(v_ct_row.amount, 0),
          floor(COALESCE(v_ct_row.amount, 0) * 0.1),
          COALESCE(v_ct_row.start_date, CURRENT_DATE),
          v_ct_invoice_due,
          '契約締結に伴い自動作成された請求書下書き',
          now(),
          now()
        )
        RETURNING id INTO v_ct_invoice_id;
      END IF;

      -- 顧問・導入支援レコードの自動作成（冪等）
      SELECT e.id INTO v_ct_engagement_id
      FROM public.customer_service_engagements e
      WHERE e.owner_id = v_owner_id
        AND e.contract_id = v_ct_row.id
        AND COALESCE(e.status, 'planned') <> 'canceled'
      ORDER BY e.created_at DESC
      LIMIT 1;

      IF v_ct_engagement_id IS NULL THEN
        INSERT INTO public.customer_service_engagements (
          owner_id, company_id, contact_id, contract_id, service_type, title, status,
          milestone_data, support_details, notes, created_at, updated_at
        ) VALUES (
          v_owner_id,
          v_ct_row.company_id,
          v_ct_resolved_contact_id,
          v_ct_row.id,
          CASE WHEN COALESCE(v_ct_row.contract_type, '') = 'retainer' THEN 'retainer' ELSE 'implementation_support' END,
          COALESCE(NULLIF(v_ct_row.title, ''), '契約支援') || '（導入・顧問支援）',
          'planned',
          '[]'::jsonb,
          jsonb_build_object('source', 'contract_signed_auto', 'contractId', v_ct_row.id),
          '契約締結に伴い自動作成',
          now(),
          now()
        )
        RETURNING id INTO v_ct_engagement_id;
      END IF;
    END IF;

    v_result := v_result || jsonb_build_object(
      'contractId', v_ct_row.id,
      'title', v_ct_row.title,
      'status', v_ct_row.status,
      'requiresConfirmation', COALESCE((v_payload->>'requiresConfirmation')::boolean, false),
      'customerSynced', v_ct_customer_synced,
      'contactId', v_ct_resolved_contact_id,
      'invoiceId', v_ct_invoice_id,
      'engagementId', v_ct_engagement_id
    );

  ELSIF v_row.action_type = 'invoice_draft' THEN
    v_inv_id_text := NULLIF(trim(COALESCE(v_target->>'invoiceId', v_payload->>'invoiceId', '')), '');
    v_inv_status := COALESCE(NULLIF(trim(COALESCE(v_payload->>'status', '')), ''), 'draft');
    IF v_inv_status NOT IN ('draft', 'awaiting_approval', 'issued', 'paid', 'overdue', 'canceled') THEN
      v_inv_status := 'draft';
    END IF;
    v_inv_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_inv_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_inv_company_id) THEN
      v_inv_company_id := NULL;
    END IF;
    v_inv_contact_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_inv_contact_id := trim(v_payload->>'contactId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_inv_contact_id) THEN v_inv_contact_id := NULL; END IF;
    END IF;
    v_inv_contract_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contractId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_inv_contract_id := trim(v_payload->>'contractId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.customer_contracts c WHERE c.id = v_inv_contract_id AND c.owner_id = v_owner_id) THEN v_inv_contract_id := NULL; END IF;
    END IF;
    v_inv_doc_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'documentId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_inv_doc_id := trim(v_payload->>'documentId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.customer_documents doc WHERE doc.id = v_inv_doc_id AND doc.owner_id = v_owner_id) THEN v_inv_doc_id := NULL; END IF;
    END IF;

    v_inv_amount := NULLIF(v_payload->>'amount', '')::numeric;
    v_inv_tax := NULLIF(v_payload->>'taxAmount', '')::numeric;

    IF v_inv_id_text IS NOT NULL AND v_inv_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_inv_id := v_inv_id_text::uuid;
      UPDATE public.customer_invoices
      SET invoice_number = COALESCE(NULLIF(trim(COALESCE(v_payload->>'invoiceNumber', '')), ''), invoice_number),
          title = COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), title),
          recipient_name = COALESCE(NULLIF(trim(COALESCE(v_payload->>'recipientName', '')), ''), recipient_name),
          status = v_inv_status,
          company_id = COALESCE(v_inv_company_id, company_id),
          contact_id = COALESCE(v_inv_contact_id, contact_id),
          contract_id = COALESCE(v_inv_contract_id, contract_id),
          product_id = COALESCE(NULLIF(trim(COALESCE(v_payload->>'productId', '')), ''), product_id),
          document_id = COALESCE(v_inv_doc_id, document_id),
          amount = COALESCE(v_inv_amount, amount),
          tax_amount = COALESCE(v_inv_tax, tax_amount),
          issue_date = COALESCE(NULLIF(v_payload->>'issueDate', '')::date, issue_date),
          due_date = COALESCE(NULLIF(v_payload->>'dueDate', '')::date, due_date),
          paid_at = COALESCE(
            NULLIF(v_payload->>'paidAt', '')::date,
            CASE WHEN v_inv_status = 'paid' THEN COALESCE(paid_at, CURRENT_DATE) ELSE paid_at END
          ),
          notes = COALESCE(NULLIF(v_payload->>'notes', ''), notes),
          updated_at = now()
      WHERE id = v_inv_id AND owner_id = v_owner_id
      RETURNING * INTO v_inv_row;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の請求が見つかりません (%)', v_inv_id_text;
      END IF;
    ELSE
      v_inv_num := COALESCE(
        NULLIF(trim(COALESCE(v_payload->>'invoiceNumber', '')), ''),
        'INV-' || to_char(now() AT TIME ZONE 'Asia/Tokyo', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
      );
      INSERT INTO public.customer_invoices (
        owner_id, invoice_number, title, recipient_name, status,
        company_id, contact_id, contract_id, product_id, document_id,
        amount, tax_amount, issue_date, due_date, paid_at, notes, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_inv_num,
        COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), v_row.title),
        NULLIF(trim(COALESCE(v_payload->>'recipientName', '')), ''),
        v_inv_status,
        v_inv_company_id,
        v_inv_contact_id,
        v_inv_contract_id,
        NULLIF(trim(COALESCE(v_payload->>'productId', '')), ''),
        v_inv_doc_id,
        COALESCE(v_inv_amount, 0),
        COALESCE(v_inv_tax, floor(COALESCE(v_inv_amount, 0) * 0.1)),
        COALESCE(NULLIF(v_payload->>'issueDate', '')::date, CURRENT_DATE),
        NULLIF(v_payload->>'dueDate', '')::date,
        COALESCE(NULLIF(v_payload->>'paidAt', '')::date, CASE WHEN v_inv_status = 'paid' THEN CURRENT_DATE ELSE NULL END),
        NULLIF(v_payload->>'notes', ''),
        now(),
        now()
      )
      RETURNING * INTO v_inv_row;
    END IF;

    v_result := v_result || jsonb_build_object(
      'invoiceId', v_inv_row.id,
      'invoiceNumber', v_inv_row.invoice_number,
      'title', v_inv_row.title,
      'status', v_inv_row.status,
      'requiresConfirmation', COALESCE((v_payload->>'requiresConfirmation')::boolean, false)
    );

  ELSIF v_row.action_type = 'retainer_draft' THEN
    v_eng_id_text := NULLIF(trim(COALESCE(v_target->>'engagementId', v_payload->>'engagementId', '')), '');
    v_eng_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_eng_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_eng_company_id) THEN
      v_eng_company_id := NULL;
    END IF;
    v_eng_contact_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_eng_contact_id := trim(v_payload->>'contactId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_eng_contact_id) THEN v_eng_contact_id := NULL; END IF;
    END IF;
    v_eng_contract_id := NULL;
    IF NULLIF(trim(COALESCE(v_payload->>'contractId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_eng_contract_id := trim(v_payload->>'contractId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.customer_contracts c WHERE c.id = v_eng_contract_id AND c.owner_id = v_owner_id) THEN v_eng_contract_id := NULL; END IF;
    END IF;
    v_eng_meeting := CASE WHEN jsonb_typeof(v_payload->'meeting') = 'object' THEN v_payload->'meeting' ELSE NULL END;
    v_eng_next_meeting := COALESCE(
      NULLIF(v_payload->>'nextMeetingAt', '')::timestamptz,
      NULLIF(COALESCE(v_eng_meeting->>'nextMeetingAt', ''), '')::timestamptz
    );

    IF v_eng_id_text IS NOT NULL AND v_eng_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_eng_id := v_eng_id_text::uuid;
      UPDATE public.customer_service_engagements
      SET title = COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), title),
          service_type = CASE
            WHEN v_payload->>'serviceType' IN ('retainer', 'implementation_support') THEN v_payload->>'serviceType'
            ELSE service_type
          END,
          status = CASE
            WHEN v_payload->>'status' IN ('planned', 'active', 'paused', 'completed', 'canceled') THEN v_payload->>'status'
            ELSE status
          END,
          company_id = COALESCE(v_eng_company_id, company_id),
          contact_id = COALESCE(v_eng_contact_id, contact_id),
          contract_id = COALESCE(v_eng_contract_id, contract_id),
          next_meeting_at = COALESCE(v_eng_next_meeting, next_meeting_at),
          support_details = COALESCE(support_details, '{}'::jsonb) || COALESCE(v_payload->'supportDetails', '{}'::jsonb),
          milestone_data = CASE WHEN jsonb_typeof(v_payload->'milestones') = 'array' THEN v_payload->'milestones' ELSE milestone_data END,
          notes = COALESCE(NULLIF(v_payload->>'notes', ''), notes),
          updated_at = now()
      WHERE id = v_eng_id AND owner_id = v_owner_id
      RETURNING * INTO v_eng_row;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の顧問支援が見つかりません (%)', v_eng_id_text;
      END IF;
    ELSE
      INSERT INTO public.customer_service_engagements (
        owner_id, company_id, contact_id, contract_id, service_type, title, status,
        next_meeting_at, milestone_data, support_details, notes, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_eng_company_id,
        v_eng_contact_id,
        v_eng_contract_id,
        CASE WHEN v_payload->>'serviceType' = 'implementation_support' THEN 'implementation_support' ELSE 'retainer' END,
        COALESCE(NULLIF(trim(COALESCE(v_payload->>'title', '')), ''), v_row.title),
        CASE WHEN v_payload->>'status' IN ('planned', 'active', 'paused', 'completed', 'canceled') THEN v_payload->>'status' ELSE 'planned' END,
        v_eng_next_meeting,
        CASE WHEN jsonb_typeof(v_payload->'milestones') = 'array' THEN v_payload->'milestones' ELSE '[]'::jsonb END,
        COALESCE(v_payload->'supportDetails', '{}'::jsonb),
        NULLIF(v_payload->>'notes', ''),
        now(),
        now()
      )
      RETURNING * INTO v_eng_row;
    END IF;

    IF v_eng_meeting IS NOT NULL AND NULLIF(trim(COALESCE(v_eng_meeting->>'topic', '')), '') IS NOT NULL THEN
      INSERT INTO public.customer_service_meetings (
        owner_id, engagement_id, company_id, occurred_at, purpose, topic,
        discussion, decisions, unresolved_items, client_homework, mst_homework,
        next_topic, next_meeting_at, created_at, updated_at
      ) VALUES (
        v_owner_id,
        v_eng_row.id,
        v_eng_row.company_id,
        COALESCE(NULLIF(v_eng_meeting->>'occurredAt', '')::timestamptz, now()),
        COALESCE(v_eng_meeting->>'purpose', ''),
        COALESCE(v_eng_meeting->>'topic', ''),
        COALESCE(v_eng_meeting->>'discussion', ''),
        COALESCE(v_eng_meeting->>'decisions', ''),
        COALESCE(v_eng_meeting->>'unresolvedItems', ''),
        COALESCE(v_eng_meeting->>'clientHomework', ''),
        COALESCE(v_eng_meeting->>'mstHomework', ''),
        COALESCE(v_eng_meeting->>'nextTopic', ''),
        NULLIF(COALESCE(v_eng_meeting->>'nextMeetingAt', ''), '')::timestamptz,
        now(),
        now()
      )
      RETURNING id INTO v_eng_meeting_id;
    END IF;

    v_result := v_result || jsonb_build_object(
      'engagementId', v_eng_row.id,
      'meetingId', v_eng_meeting_id,
      'title', v_eng_row.title,
      'status', v_eng_row.status,
      'requiresConfirmation', COALESCE((v_payload->>'requiresConfirmation')::boolean, false)
    );

  ELSIF v_row.action_type = 'task_upsert' THEN
    v_task_op := lower(COALESCE(NULLIF(trim(COALESCE(v_payload->>'operation', '')), ''), 'create'));
    v_task_id := COALESCE(
      NULLIF(trim(COALESCE(v_target->>'taskId', v_payload->>'taskId', '')), ''),
      'task-muse-' || v_now_ms::text
    );

    SELECT * INTO v_task_row
    FROM public.mst_ai_tasks t
    WHERE t.user_id = v_owner_id AND t.id = v_task_id
    FOR UPDATE;
    v_task_exists := FOUND;

    v_task_title := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'title', '')), ''),
      CASE WHEN v_task_exists THEN v_task_row.title ELSE NULL END,
      v_row.title
    );
    v_task_status := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'status', '')), ''),
      CASE WHEN v_task_exists THEN v_task_row.status ELSE 'waiting' END
    );
    IF v_task_status NOT IN ('waiting', 'in_progress', 'pending_approval', 'completed', 'blocked') THEN
      v_task_status := 'waiting';
    END IF;
    v_task_priority := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'priority', '')), ''),
      CASE WHEN v_task_exists THEN v_task_row.priority ELSE 'medium' END
    );
    IF v_task_priority NOT IN ('high', 'medium', 'low') THEN
      v_task_priority := 'medium';
    END IF;
    v_task_due := CASE
      WHEN COALESCE((v_payload->>'hasDueDate')::boolean, false) THEN NULLIF(v_payload->>'dueDate', '')::date
      WHEN v_task_exists THEN v_task_row.due_date
      ELSE NULLIF(v_payload->>'dueDate', '')::date
    END;
    v_task_project_id := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'projectId', '')), ''),
      CASE WHEN v_task_exists THEN v_task_row.project_id ELSE NULL END
    );

    v_task_payload := COALESCE(CASE WHEN v_task_exists THEN v_task_row.payload ELSE '{}'::jsonb END, '{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object(
        'id', v_task_id,
        'title', v_task_title,
        'status', v_task_status,
        'priority', v_task_priority,
        'dueDate', v_task_due::text,
        'projectId', v_task_project_id,
        'description', NULLIF(v_payload->>'description', ''),
        'assigneeType', NULLIF(v_payload->>'assigneeType', ''),
        'workArea', NULLIF(v_payload->>'workArea', ''),
        'sourceCategory', NULLIF(v_payload->>'sourceCategory', ''),
        'taskKind', NULLIF(v_payload->>'taskKind', ''),
        'relatedRecord', CASE WHEN jsonb_typeof(v_payload->'relatedRecord') = 'object' THEN v_payload->'relatedRecord' ELSE NULL END,
        'completionCriteria', NULLIF(v_payload->>'completionCriteria', ''),
        'resultNotes', NULLIF(v_payload->>'resultNotes', ''),
        'updatedAt', v_now_ms,
        'source', 'muse'
      ));

    IF NOT v_task_exists THEN
      v_task_payload := v_task_payload || jsonb_build_object('createdAt', v_now_ms);
    END IF;

    INSERT INTO public.mst_ai_tasks (
      user_id, id, project_id, title, status, priority, due_date, related_record,
      created_at, updated_at, payload
    ) VALUES (
      v_owner_id,
      v_task_id,
      v_task_project_id,
      v_task_title,
      v_task_status,
      v_task_priority,
      v_task_due,
      CASE
        WHEN jsonb_typeof(v_payload->'relatedRecord') = 'object' THEN v_payload->'relatedRecord'
        WHEN v_task_exists THEN v_task_row.related_record
        ELSE NULL
      END,
      now(),
      now(),
      v_task_payload
    )
    ON CONFLICT (user_id, id) DO UPDATE SET
      project_id = EXCLUDED.project_id,
      title = EXCLUDED.title,
      status = EXCLUDED.status,
      priority = EXCLUDED.priority,
      due_date = EXCLUDED.due_date,
      related_record = COALESCE(EXCLUDED.related_record, public.mst_ai_tasks.related_record),
      updated_at = now(),
      payload = v_task_payload;

    v_result := v_result || jsonb_build_object(
      'taskId', v_task_id,
      'operation', CASE WHEN v_task_exists THEN 'update' ELSE 'create' END,
      'title', v_task_title,
      'status', v_task_status,
      'priority', v_task_priority
    );

  ELSIF v_row.action_type = 'inbox_triage' THEN
    v_tr_channel := lower(COALESCE(v_payload->>'channel', v_target->>'channel', ''));
    v_tr_item_id := NULLIF(trim(COALESCE(v_payload->>'itemId', v_target->>'itemId', '')), '');
    v_tr_mark_read := COALESCE((v_payload->>'markRead')::boolean, false);
    v_tr_dismiss := COALESCE((v_payload->>'dismiss')::boolean, false);
    v_tr_category := NULLIF(trim(COALESCE(v_payload->>'triageCategory', '')), '');
    v_tr_status := NULLIF(trim(COALESCE(v_payload->>'status', '')), '');
    v_tr_memo := NULLIF(trim(COALESCE(v_payload->>'memo', '')), '');

    IF v_tr_channel = 'email' THEN
      v_tr_item_uuid := v_tr_item_id::uuid;
      UPDATE public.email_inbox_messages
      SET is_read = CASE WHEN v_tr_mark_read THEN true ELSE is_read END,
          read_at = CASE WHEN v_tr_mark_read THEN COALESCE(read_at, now()) ELSE read_at END,
          triage_category = COALESCE(v_tr_category, triage_category),
          triage_status = COALESCE(v_tr_status, CASE WHEN v_tr_mark_read THEN COALESCE(triage_status, 'triaged') ELSE triage_status END),
          triage_note = COALESCE(v_tr_memo, triage_note),
          triaged_at = now()
      WHERE id = v_tr_item_uuid
        AND owner_id = v_owner_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の受信メールが見つかりません (%)', v_tr_item_id;
      END IF;
    ELSIF v_tr_channel = 'line' THEN
      IF v_tr_mark_read THEN
        UPDATE public.line_inbox_messages
        SET status = 'read'
        WHERE owner_id = v_owner_id
          AND line_user_id = v_tr_item_id
          AND direction = 'inbound'
          AND status <> 'read';
      END IF;
      IF v_tr_dismiss THEN
        SELECT ac.reason INTO v_tr_reason_raw
        FROM public.automation_controls ac
        WHERE ac.id = 'line_awaiting_dismissed_' || v_owner_id::text
        LIMIT 1;
        IF v_tr_reason_raw IS NOT NULL AND v_tr_reason_raw ~ '^\s*\{' THEN
          v_tr_reason_json := v_tr_reason_raw::jsonb;
        ELSE
          v_tr_reason_json := '{}'::jsonb;
        END IF;
        v_tr_reason_json := v_tr_reason_json || jsonb_build_object(v_tr_item_id, now()::text);
        INSERT INTO public.automation_controls (
          id, target, paused, reason, updated_by, updated_at
        ) VALUES (
          'line_awaiting_dismissed_' || v_owner_id::text,
          'all',
          false,
          v_tr_reason_json::text,
          v_actor,
          now()
        )
        ON CONFLICT (id) DO UPDATE SET
          reason = EXCLUDED.reason,
          updated_by = EXCLUDED.updated_by,
          updated_at = now();
      END IF;
    ELSIF v_tr_channel = 'forms' THEN
      v_tr_item_uuid := v_tr_item_id::uuid;
      v_tr_contact_id := NULL;
      IF NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_tr_contact_id := trim(v_payload->>'contactId')::uuid;
        IF NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_tr_contact_id) THEN v_tr_contact_id := NULL; END IF;
      END IF;
      v_tr_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
      IF v_tr_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_tr_company_id) THEN
        v_tr_company_id := NULL;
      END IF;

      UPDATE public.diagnosis_submissions
      SET status = CASE
            WHEN v_tr_status IN ('received', 'reviewing', 'converted', 'rejected') THEN v_tr_status
            WHEN v_tr_mark_read OR v_tr_dismiss THEN CASE WHEN status = 'received' THEN 'reviewing' ELSE status END
            ELSE status
          END,
          reviewer_memo = COALESCE(
            CASE
              WHEN v_tr_category IS NOT NULL AND v_tr_memo IS NOT NULL THEN '[' || v_tr_category || '] ' || v_tr_memo
              WHEN v_tr_memo IS NOT NULL THEN v_tr_memo
              WHEN v_tr_category IS NOT NULL THEN '[' || v_tr_category || ']'
              ELSE NULL
            END,
            reviewer_memo
          ),
          reviewed_at = now(),
          contact_id = COALESCE(v_tr_contact_id, contact_id),
          company_id = COALESCE(v_tr_company_id, company_id)
      WHERE id = v_tr_item_uuid;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象のフォーム回答が見つかりません (%)', v_tr_item_id;
      END IF;
    END IF;

    v_result := v_result || jsonb_build_object(
      'channel', v_tr_channel,
      'itemId', v_tr_item_id,
      'triageCategory', v_tr_category,
      'status', v_tr_status,
      'markedRead', v_tr_mark_read,
      'dismissed', v_tr_dismiss
    );

  ELSIF v_row.action_type = 'prospect_company_register' THEN
    v_pc_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', v_payload->>'matchedExistingCompanyId', '')), '');
    v_pc_company_name := NULLIF(trim(COALESCE(v_payload->>'companyName', '')), '');
    v_pc_contact_name := NULLIF(trim(COALESCE(v_payload->>'contactName', '')), '');
    v_pc_contact_email := NULLIF(trim(COALESCE(v_payload->>'contactEmail', v_payload->>'email', '')), '');
    v_pc_reg_prospect := COALESCE((v_payload->>'registerProspect')::boolean, true);

    IF v_pc_company_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = v_pc_company_id) THEN
      UPDATE public.companies
      SET company_name = COALESCE(v_pc_company_name, company_name),
          industry = COALESCE(NULLIF(trim(COALESCE(v_payload->>'industry', '')), ''), industry),
          contact_name = COALESCE(v_pc_contact_name, contact_name),
          website = COALESCE(NULLIF(trim(COALESCE(v_payload->>'website', '')), ''), website),
          email = COALESCE(NULLIF(trim(COALESCE(v_payload->>'email', '')), ''), email),
          phone = COALESCE(NULLIF(trim(COALESCE(v_payload->>'phone', '')), ''), phone),
          postal_code = COALESCE(NULLIF(trim(COALESCE(v_payload->>'postalCode', '')), ''), postal_code),
          address = COALESCE(NULLIF(trim(COALESCE(v_payload->>'address', '')), ''), address),
          status = COALESCE(NULLIF(trim(COALESCE(v_payload->>'companyStatus', '')), ''), status),
          updated_at = now()
      WHERE id = v_pc_company_id
      RETURNING company_name INTO v_pc_company_name;
    ELSE
      INSERT INTO public.companies (
        id, company_name, industry, contact_name, website, email, phone, postal_code, address, status, created_at, updated_at
      ) VALUES (
        NULL,
        COALESCE(v_pc_company_name, '見込み企業'),
        NULLIF(trim(COALESCE(v_payload->>'industry', '')), ''),
        v_pc_contact_name,
        NULLIF(trim(COALESCE(v_payload->>'website', '')), ''),
        NULLIF(trim(COALESCE(v_payload->>'email', '')), ''),
        NULLIF(trim(COALESCE(v_payload->>'phone', '')), ''),
        NULLIF(trim(COALESCE(v_payload->>'postalCode', '')), ''),
        NULLIF(trim(COALESCE(v_payload->>'address', '')), ''),
        COALESCE(NULLIF(trim(COALESCE(v_payload->>'companyStatus', '')), ''), '見込み'),
        now(),
        now()
      )
      RETURNING id, company_name INTO v_pc_company_id, v_pc_company_name;
    END IF;

    IF v_pc_contact_name IS NOT NULL OR v_pc_contact_email IS NOT NULL THEN
      SELECT ct.id INTO v_pc_contact_id
      FROM public.contacts ct
      WHERE (v_pc_contact_email IS NOT NULL AND lower(COALESCE(ct.email, '')) = lower(v_pc_contact_email))
         OR (ct.company_id = v_pc_company_id AND v_pc_contact_name IS NOT NULL AND ct.full_name = v_pc_contact_name)
      LIMIT 1;

      IF v_pc_contact_id IS NULL THEN
        INSERT INTO public.contacts (
          company_id, full_name, email, phone, role_title, preferred_channel, source, created_at, updated_at
        ) VALUES (
          v_pc_company_id,
          COALESCE(v_pc_contact_name, v_pc_company_name || ' ご担当者'),
          v_pc_contact_email,
          NULLIF(trim(COALESCE(v_payload->>'contactPhone', v_payload->>'phone', '')), ''),
          NULLIF(trim(COALESCE(v_payload->>'contactRoleTitle', '')), ''),
          'email',
          COALESCE(NULLIF(trim(COALESCE(v_payload->>'source', '')), ''), 'Muse登録'),
          now(),
          now()
        )
        RETURNING id INTO v_pc_contact_id;
      END IF;
    END IF;

    IF v_pc_reg_prospect THEN
      SELECT p.id INTO v_pc_prospect_id
      FROM public.prospects p
      WHERE p.company_id = v_pc_company_id
        AND (v_pc_contact_email IS NULL OR lower(COALESCE(p.email, '')) = lower(v_pc_contact_email))
      ORDER BY p.created_at DESC
      LIMIT 1;

      IF v_pc_prospect_id IS NULL THEN
        INSERT INTO public.prospects (
          company_id, source, approach_method, status, email, opted_out,
          contact_person, memo, ai_score, ai_reason, target_flag, registered_at, created_at, updated_at
        ) VALUES (
          v_pc_company_id,
          COALESCE(NULLIF(trim(COALESCE(v_payload->>'source', '')), ''), 'Muse登録'),
          COALESCE(NULLIF(trim(COALESCE(v_payload->>'approachMethod', '')), ''), 'メール'),
          COALESCE(NULLIF(trim(COALESCE(v_payload->>'prospectStatus', '')), ''), '新規'),
          v_pc_contact_email,
          false,
          v_pc_contact_name,
          NULLIF(trim(COALESCE(v_payload->>'memo', '')), ''),
          NULLIF(v_payload->>'aiScore', '')::integer,
          NULLIF(trim(COALESCE(v_payload->>'aiReason', '')), ''),
          COALESCE((v_payload->>'targetFlag')::boolean, true),
          now(),
          now(),
          now()
        )
        RETURNING id INTO v_pc_prospect_id;
      END IF;
    END IF;

    v_result := v_result || jsonb_build_object(
      'companyId', v_pc_company_id,
      'companyName', v_pc_company_name,
      'contactId', v_pc_contact_id,
      'prospectId', v_pc_prospect_id
    );

  ELSIF v_row.action_type = 'personalized_sales_outreach' THEN
    v_result := v_result || jsonb_build_object(
      'templateKey', v_payload->>'templateKey',
      'recipientEmail', COALESCE(v_result->>'recipientAddress', v_payload->>'recipientEmail'),
      'companyId', v_payload->>'companyId',
      'contactId', v_payload->>'contactId',
      'prospectId', v_payload->>'prospectId'
    );
  END IF;

  UPDATE public.muse_approval_queue
  SET status = 'executed',
      executed_at = now(),
      execution_result = v_result,
      error_message = NULL,
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  INSERT INTO public.muse_execution_logs (
    owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
  ) VALUES (
    v_owner_id, v_row.id, v_actor, v_actor_type, v_row.action_type, 'executed',
    v_row.title, v_result
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_apply_and_complete(text, uuid, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_apply_and_complete(text, uuid, text, text, jsonb, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
