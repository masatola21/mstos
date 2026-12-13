-- ==============================================================================
-- Migration: 20261218000000_muse_extended_operations_api.sql
-- Purpose:
--   Muse連携APIの対応領域を拡張し、すべての変更・外部送信を
--   「下書き作成（pending）→ OSオーナー承認（approved）→ 実行（executed）」
--   の muse_approval_queue フローに乗せる。
--
--   追加領域:
--   1. 契約・請求・顧問支援（下書き作成まで／確定はOS承認必須）
--      - GET /api/muse/operations (muse_api_get_operations)
--      - POST /api/muse/drafts/contract (contract_draft)
--      - POST /api/muse/drafts/invoice (invoice_draft)
--      - POST /api/muse/drafts/retainer (retainer_draft)
--   2. タスク管理（読み取り＋作成・更新）
--      - GET /api/muse/tasks (muse_api_get_tasks)
--      - POST /api/muse/drafts/task (task_upsert)
--   3. 受信トレイ振り分け
--      - POST /api/muse/drafts/inbox-triage (inbox_triage)
--      - email_inbox_messages に triage_* カラムを追加
--   4. 見込み企業登録（企業・担当者・開拓リスト登録）
--      - POST /api/muse/drafts/prospect-company (prospect_company_register)
--   5. 営業メール（OSセット文面ベースの個別化下書き）
--      - GET /api/muse/sales/outreach-templates (muse_api_get_outreach_templates)
--      - muse_api_resolve_outreach_context
--      - POST /api/muse/drafts/personalized-outreach (personalized_sales_outreach)
-- ==============================================================================

BEGIN;

-- 0. 受信メールの振り分け分類・状態・メモ用カラム追加
ALTER TABLE public.email_inbox_messages
  ADD COLUMN IF NOT EXISTS triage_category text,
  ADD COLUMN IF NOT EXISTS triage_status text,
  ADD COLUMN IF NOT EXISTS triage_note text,
  ADD COLUMN IF NOT EXISTS triaged_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_email_inbox_messages_owner_triage
  ON public.email_inbox_messages(owner_id, triage_status, is_read);

-- 1. muse_approval_queue.action_type CHECK制約を拡張（全16種別）
DO $$
DECLARE
  v_constraint_name text;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'muse_approval_queue'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%action_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.muse_approval_queue DROP CONSTRAINT IF EXISTS %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.muse_approval_queue
  ADD CONSTRAINT muse_approval_queue_action_type_check
  CHECK (
    action_type IN (
      'inbox_reply',
      'sales_outreach',
      'automation_rule_change',
      'article_publish',
      'knowledge_create',
      'knowledge_update',
      'document_create',
      'document_send',
      'deal_update',
      'contract_draft',
      'invoice_draft',
      'retainer_draft',
      'task_upsert',
      'inbox_triage',
      'prospect_company_register',
      'personalized_sales_outreach'
    )
  );

-- 2. muse_api_get_inbox: triage_* および reviewer_memo を含めて返却
CREATE OR REPLACE FUNCTION public.muse_api_get_inbox(
  p_key_hash text,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
  v_line_messages jsonb;
  v_line_friends jsonb;
  v_email_unread jsonb;
  v_forms_received jsonb;
  v_dismissed_raw text;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(m), '[]'::jsonb)
  INTO v_line_messages
  FROM (
    SELECT id, line_event_id, direction, contact_id, line_user_id, body, status, received_at
    FROM public.line_inbox_messages
    WHERE owner_id = v_key.owner_id
    ORDER BY received_at DESC
    LIMIT 400
  ) m;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'line_user_id', f.line_user_id,
    'display_name', f.display_name,
    'contact_id', f.contact_id,
    'status', f.status,
    'consent_status', f.consent_status
  )), '[]'::jsonb)
  INTO v_line_friends
  FROM public.line_friends f;

  SELECT COALESCE(jsonb_agg(em), '[]'::jsonb)
  INTO v_email_unread
  FROM (
    SELECT id, from_email, to_emails, subject, text_body, html_body, received_at, is_read,
           triage_category, triage_status, triage_note
    FROM public.email_inbox_messages
    WHERE owner_id = v_key.owner_id
      AND is_read = false
    ORDER BY received_at ASC
    LIMIT v_lim
  ) em;

  SELECT COALESCE(jsonb_agg(sub), '[]'::jsonb)
  INTO v_forms_received
  FROM (
    SELECT s.id, s.form_id, s.contact_id, s.company_id, s.lead_id, s.respondent_name, s.respondent_email,
           s.respondent_company_name, s.answers, s.submitted_at, s.status, s.reviewer_memo,
           f.name AS form_name, f.form_type
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.status = 'received'
    ORDER BY s.submitted_at ASC
    LIMIT v_lim
  ) sub;

  SELECT ac.reason INTO v_dismissed_raw
  FROM public.automation_controls ac
  WHERE ac.id = 'line_awaiting_dismissed_' || v_key.owner_id::text
     OR ac.target = 'line_awaiting_dismissed_' || v_key.owner_id::text
  LIMIT 1;

  RETURN jsonb_build_object(
    'line_messages', v_line_messages,
    'line_friends', v_line_friends,
    'line_dismissed_raw', v_dismissed_raw,
    'email_unread', v_email_unread,
    'forms_received', v_forms_received
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_inbox(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_inbox(text, integer) TO anon, authenticated;

-- 3. 読み取りRPC：契約・請求・顧問支援・議事履歴・顧客状態（readキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_get_operations(
  p_key_hash text,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 300));
  v_contracts jsonb;
  v_invoices jsonb;
  v_engagements jsonb;
  v_meetings jsonb;
  v_customers jsonb;
  v_companies jsonb;
  v_contacts jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(sub.cj ORDER BY sub.updated_at DESC), '[]'::jsonb)
  INTO v_contracts
  FROM (
    SELECT c.updated_at, to_jsonb(c) AS cj
    FROM public.customer_contracts c
    WHERE c.owner_id = v_key.owner_id
    ORDER BY c.updated_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(sub.ij ORDER BY sub.updated_at DESC), '[]'::jsonb)
  INTO v_invoices
  FROM (
    SELECT inv.updated_at, to_jsonb(inv) AS ij
    FROM public.customer_invoices inv
    WHERE inv.owner_id = v_key.owner_id
    ORDER BY inv.updated_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(sub.ej ORDER BY sub.updated_at DESC), '[]'::jsonb)
  INTO v_engagements
  FROM (
    SELECT e.updated_at, to_jsonb(e) AS ej
    FROM public.customer_service_engagements e
    WHERE e.owner_id = v_key.owner_id
    ORDER BY e.updated_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(sub.mj ORDER BY sub.occurred_at DESC), '[]'::jsonb)
  INTO v_meetings
  FROM (
    SELECT m.occurred_at, to_jsonb(m) AS mj
    FROM public.customer_service_meetings m
    WHERE m.owner_id = v_key.owner_id
    ORDER BY m.occurred_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(sub.cuj ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_customers
  FROM (
    SELECT cu.created_at, to_jsonb(cu) AS cuj
    FROM public.customers cu
    ORDER BY cu.created_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'company_name', c.company_name
  )), '[]'::jsonb)
  INTO v_companies
  FROM public.companies c;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ct.id,
    'company_id', ct.company_id,
    'full_name', ct.full_name,
    'email', ct.email
  )), '[]'::jsonb)
  INTO v_contacts
  FROM public.contacts ct;

  RETURN jsonb_build_object(
    'contracts', v_contracts,
    'invoices', v_invoices,
    'engagements', v_engagements,
    'meetings', v_meetings,
    'customers', v_customers,
    'companies', v_companies,
    'contacts', v_contacts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_operations(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_operations(text, integer) TO anon, authenticated;

-- 4. 読み取りRPC：タスク・プロジェクト一覧（readキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_get_tasks(
  p_key_hash text,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 300));
  v_tasks jsonb;
  v_projects jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(t ORDER BY t.updated_at DESC), '[]'::jsonb)
  INTO v_tasks
  FROM (
    SELECT id, project_id, title, status, priority, due_date, related_record, created_at, updated_at, payload
    FROM public.mst_ai_tasks
    WHERE user_id = v_key.owner_id
    ORDER BY updated_at DESC
    LIMIT v_lim
  ) t;

  SELECT COALESCE(jsonb_agg(p ORDER BY p.updated_at DESC), '[]'::jsonb)
  INTO v_projects
  FROM (
    SELECT id, name, status, priority, due_date, payload, updated_at
    FROM public.mst_ai_projects
    WHERE user_id = v_key.owner_id
    ORDER BY updated_at DESC
    LIMIT 200
  ) p;

  RETURN jsonb_build_object(
    'tasks', v_tasks,
    'projects', v_projects
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_tasks(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_tasks(text, integer) TO anon, authenticated;

-- 5. 読み取りRPC：OSセット営業メールテンプレート・公開診断フォーム（readキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_get_outreach_templates(
  p_key_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_scenarios jsonb;
  v_forms jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'scenario_id', s.scenario_id,
    'config', s.config,
    'updated_at', s.updated_at
  )), '[]'::jsonb)
  INTO v_scenarios
  FROM public.marketing_automation_scenarios s
  WHERE s.owner_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(f ORDER BY f.created_at DESC), '[]'::jsonb)
  INTO v_forms
  FROM (
    SELECT id, name, public_slug, form_type, created_at
    FROM public.diagnosis_forms
    WHERE status = 'published'
    ORDER BY created_at DESC
    LIMIT 20
  ) f;

  RETURN jsonb_build_object(
    'scenarios', v_scenarios,
    'forms', v_forms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_outreach_templates(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_outreach_templates(text) TO anon, authenticated;

-- 6. 書き込み補助RPC：個別化営業メール送信先の事前解決（writeキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_resolve_outreach_context(
  p_key_hash text,
  p_prospect_id uuid DEFAULT NULL,
  p_company_id text DEFAULT NULL,
  p_contact_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_prospect_json jsonb := NULL;
  v_company_json jsonb := NULL;
  v_contact_json jsonb := NULL;
  v_scenarios jsonb := '[]'::jsonb;
  v_resolved_company_id text := NULLIF(trim(COALESCE(p_company_id, '')), '');
  v_prospect_email text := NULL;
  v_form_slug text := NULL;
  v_default_url text := 'https://corp.mstcorp.info/diagnosis';
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  IF p_prospect_id IS NOT NULL THEN
    SELECT to_jsonb(p)
    INTO v_prospect_json
    FROM public.prospects p
    WHERE p.id = p_prospect_id
    LIMIT 1;

    IF v_prospect_json IS NULL THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 指定された prospectId が見つかりません (%)', p_prospect_id;
    END IF;

    v_resolved_company_id := COALESCE(v_resolved_company_id, NULLIF(trim(COALESCE(v_prospect_json->>'company_id', '')), ''));
    v_prospect_email := NULLIF(trim(COALESCE(v_prospect_json->>'email', '')), '');
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT to_jsonb(ct)
    INTO v_contact_json
    FROM public.contacts ct
    WHERE ct.id = p_contact_id
    LIMIT 1;

    IF v_contact_json IS NULL THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 指定された contactId が見つかりません (%)', p_contact_id;
    END IF;

    v_resolved_company_id := COALESCE(v_resolved_company_id, NULLIF(trim(COALESCE(v_contact_json->>'company_id', '')), ''));
  END IF;

  IF v_resolved_company_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', c.id,
      'company_name', c.company_name,
      'industry', c.industry,
      'email', c.email,
      'contact_name', c.contact_name
    )
    INTO v_company_json
    FROM public.companies c
    WHERE c.id = v_resolved_company_id
    LIMIT 1;

    IF p_company_id IS NOT NULL AND trim(p_company_id) <> '' AND v_company_json IS NULL THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 指定された companyId が見つかりません (%)', p_company_id;
    END IF;
  END IF;

  IF v_contact_json IS NULL AND (v_prospect_email IS NOT NULL OR v_resolved_company_id IS NOT NULL) THEN
    SELECT to_jsonb(ct)
    INTO v_contact_json
    FROM public.contacts ct
    WHERE (v_prospect_email IS NOT NULL AND lower(COALESCE(ct.email, '')) = lower(v_prospect_email))
       OR (v_resolved_company_id IS NOT NULL AND ct.company_id = v_resolved_company_id)
    ORDER BY
      (v_prospect_email IS NOT NULL AND lower(COALESCE(ct.email, '')) = lower(v_prospect_email)) DESC,
      (NULLIF(trim(COALESCE(ct.email, '')), '') IS NOT NULL) DESC,
      ct.created_at ASC
    LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'scenario_id', s.scenario_id,
    'config', s.config
  )), '[]'::jsonb)
  INTO v_scenarios
  FROM public.marketing_automation_scenarios s
  WHERE s.owner_id = v_key.owner_id
    AND s.scenario_id IN ('prospect-one-shot', 'prospect-monitor-one-shot');

  SELECT df.public_slug
  INTO v_form_slug
  FROM public.diagnosis_forms df
  WHERE df.status = 'published'
  ORDER BY df.created_at DESC
  LIMIT 1;

  IF v_form_slug IS NOT NULL AND trim(v_form_slug) <> '' THEN
    v_default_url := 'https://corp.mstcorp.info/f/' || trim(v_form_slug);
  END IF;

  RETURN jsonb_build_object(
    'prospect', v_prospect_json,
    'company', v_company_json,
    'contact', v_contact_json,
    'scenarios', v_scenarios,
    'default_diagnostic_url', v_default_url
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_resolve_outreach_context(text, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_resolve_outreach_context(text, uuid, text, uuid) TO anon, authenticated;

-- 7. muse_api_prepare_send_execution: document_send 維持 + personalized_sales_outreach 解決追加
CREATE OR REPLACE FUNCTION public.muse_api_prepare_send_execution(
  p_key_hash text,
  p_queue_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_owner_id uuid;
  v_row public.muse_approval_queue%ROWTYPE;
  v_kill_paused boolean := false;
  v_kill_reason text := '';
  v_email_settings jsonb;
  v_recipients jsonb := '[]'::jsonb;
  v_prospect_ids text[];
  v_payload jsonb;
  v_doc_id_text text;
  v_doc_row public.customer_documents%ROWTYPE;
  v_doc_json jsonb := NULL;
  v_doc_company_name text := '';
  v_doc_contact jsonb := NULL;
  v_contact_id_text text;
  -- personalized_sales_outreach vars
  v_p_id_text text;
  v_c_id_text text;
  v_p_row public.prospects%ROWTYPE;
  v_c_row public.contacts%ROWTYPE;
  v_comp_name text := '';
  v_live_email text := '';
  v_live_consent text := 'unknown';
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

  SELECT * INTO v_row
  FROM public.muse_approval_queue
  WHERE id = p_queue_id AND owner_id = v_owner_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の承認キューアイテムが見つかりません';
  END IF;

  IF v_row.status NOT IN ('approved', 'executing') THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: 承認されていないアイテムは実行できません（現在の状態: %）', v_row.status;
  END IF;

  SELECT paused, reason INTO v_kill_paused, v_kill_reason
  FROM public.automation_controls
  WHERE id IN ('all', 'send') AND paused = true
  LIMIT 1;

  SELECT jsonb_build_object(
    'sender_name', s.sender_name,
    'sender_email', s.sender_email,
    'reply_to_email', s.reply_to_email
  )
  INTO v_email_settings
  FROM public.email_send_settings s
  WHERE s.owner_id = v_owner_id
  LIMIT 1;

  v_payload := COALESCE(v_row.draft_payload, '{}'::jsonb);

  IF v_row.action_type = 'sales_outreach' AND jsonb_typeof(v_payload->'prospectIds') = 'array' THEN
    SELECT ARRAY(SELECT jsonb_array_elements_text(v_payload->'prospectIds')) INTO v_prospect_ids;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'prospectId', p.id,
      'companyId', p.company_id,
      'companyName', COALESCE(comp.company_name, '企業名未設定'),
      'contactId', ct.id,
      'contactName', COALESCE(ct.full_name, p.contact_person, 'ご担当者様'),
      'email', COALESCE(ct.email, p.email, ''),
      'emailConsentStatus', CASE
        WHEN COALESCE(p.opted_out, false) OR COALESCE(ct.email_consent_status, '') = 'opted_out' THEN 'opted_out'
        ELSE COALESCE(ct.email_consent_status, 'unknown')
      END,
      'lineUserId', ct.line_user_id
    )), '[]'::jsonb)
    INTO v_recipients
    FROM public.prospects p
    LEFT JOIN public.companies comp ON comp.id = p.company_id
    LEFT JOIN LATERAL (
      SELECT ct.id, ct.full_name, ct.email, ct.email_consent_status, ct.line_user_id
      FROM public.contacts ct
      WHERE (p.email IS NOT NULL AND trim(p.email) <> '' AND lower(ct.email) = lower(p.email))
         OR ct.company_id = p.company_id
      ORDER BY (lower(COALESCE(ct.email, '')) = lower(COALESCE(p.email, ''))) DESC, ct.created_at ASC
      LIMIT 1
    ) ct ON true
    WHERE p.id::text = ANY(v_prospect_ids);
  END IF;

  IF v_row.action_type = 'personalized_sales_outreach' THEN
    v_p_id_text := NULLIF(trim(COALESCE(v_row.target_ref->>'prospectId', v_payload->>'prospectId', '')), '');
    v_contact_id_text := NULLIF(trim(COALESCE(v_row.target_ref->>'contactId', v_payload->>'contactId', '')), '');
    v_c_id_text := NULLIF(trim(COALESCE(v_row.target_ref->>'companyId', v_payload->>'companyId', '')), '');

    IF v_p_id_text IS NOT NULL AND v_p_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO v_p_row FROM public.prospects WHERE id = v_p_id_text::uuid LIMIT 1;
      IF FOUND THEN
        v_c_id_text := COALESCE(v_c_id_text, v_p_row.company_id);
      END IF;
    END IF;

    IF v_contact_id_text IS NOT NULL AND v_contact_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO v_c_row FROM public.contacts WHERE id = v_contact_id_text::uuid LIMIT 1;
      IF FOUND THEN
        v_c_id_text := COALESCE(v_c_id_text, v_c_row.company_id);
      END IF;
    END IF;

    IF v_c_id_text IS NOT NULL THEN
      SELECT COALESCE(c.company_name, '') INTO v_comp_name FROM public.companies c WHERE c.id = v_c_id_text LIMIT 1;
    END IF;

    v_live_email := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'recipientEmail', '')), ''),
      NULLIF(trim(COALESCE(v_c_row.email, '')), ''),
      NULLIF(trim(COALESCE(v_p_row.email, '')), ''),
      ''
    );
    v_live_consent := CASE
      WHEN COALESCE(v_p_row.opted_out, false) OR COALESCE(v_c_row.email_consent_status, '') = 'opted_out' THEN 'opted_out'
      ELSE COALESCE(NULLIF(v_c_row.email_consent_status, ''), NULLIF(v_payload->>'emailConsentStatus', ''), 'unknown')
    END;

    v_recipients := jsonb_build_array(jsonb_build_object(
      'prospectId', COALESCE(v_p_row.id::text, v_p_id_text),
      'companyId', v_c_id_text,
      'companyName', COALESCE(NULLIF(v_comp_name, ''), v_payload->>'companyName', '貴社'),
      'contactId', COALESCE(v_c_row.id::text, v_contact_id_text),
      'contactName', COALESCE(v_c_row.full_name, v_p_row.contact_person, v_payload->>'contactName', 'ご担当者様'),
      'email', v_live_email,
      'emailConsentStatus', v_live_consent
    ));
  END IF;

  IF v_row.action_type = 'document_send' THEN
    v_doc_id_text := NULLIF(trim(COALESCE(v_row.target_ref->>'documentId', v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NOT NULL AND v_doc_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO v_doc_row
      FROM public.customer_documents doc
      WHERE doc.id = v_doc_id_text::uuid AND doc.owner_id = v_owner_id
      LIMIT 1;
      IF FOUND THEN
        v_doc_json := to_jsonb(v_doc_row);
        IF v_doc_row.company_id IS NOT NULL THEN
          SELECT COALESCE(c.company_name, '') INTO v_doc_company_name
          FROM public.companies c WHERE c.id = v_doc_row.company_id LIMIT 1;
        END IF;
        v_contact_id_text := NULLIF(trim(COALESCE(v_payload->>'contactId', v_doc_row.contact_id::text, '')), '');
        IF v_contact_id_text IS NOT NULL AND v_contact_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          SELECT jsonb_build_object(
            'id', ct.id,
            'full_name', ct.full_name,
            'email', ct.email,
            'email_consent_status', ct.email_consent_status
          )
          INTO v_doc_contact
          FROM public.contacts ct
          WHERE ct.id = v_contact_id_text::uuid
          LIMIT 1;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'queue_item', to_jsonb(v_row),
    'kill_switch_paused', COALESCE(v_kill_paused, false),
    'kill_switch_reason', COALESCE(v_kill_reason, ''),
    'email_settings', v_email_settings,
    'recipients', v_recipients,
    'document', v_doc_json,
    'document_company_name', COALESCE(v_doc_company_name, ''),
    'document_contact', v_doc_contact
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_prepare_send_execution(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_prepare_send_execution(text, uuid) TO anon, authenticated;

-- 8. muse_api_create_draft: 既存9種別 + 新規7種別すべての事前検証・beforeState保存
CREATE OR REPLACE FUNCTION public.muse_api_create_draft(
  p_key_hash text,
  p_action_type text,
  p_title text,
  p_summary text,
  p_target_ref jsonb,
  p_draft_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_payload jsonb := COALESCE(p_draft_payload, '{}'::jsonb);
  v_target jsonb := COALESCE(p_target_ref, '{}'::jsonb);
  v_before jsonb := NULL;
  v_recipients jsonb := '[]'::jsonb;
  v_queue_row public.muse_approval_queue%ROWTYPE;
  v_rule_source text;
  v_rule_id text;
  v_knowledge_id text;
  v_prospect_ids text[];
  v_actor text;
  -- document / shared CRM vars
  v_doc_id_text text;
  v_doc_id uuid;
  v_doc_row public.customer_documents%ROWTYPE;
  v_company_id text;
  v_company_name text;
  v_contact_id_text text;
  v_contact_id uuid;
  v_contact_name text;
  v_contact_email text;
  v_deal_id text;
  v_deal_name text;
  v_lead_id_text text;
  v_lead_id uuid;
  v_recipient_email text;
  -- deal update vars
  v_deal_new_status text;
  v_deal_row public.deals%ROWTYPE;
  v_deal_json jsonb;
  v_deal_before_status text;
  v_deal_before_note text;
  -- contract / invoice / retainer vars
  v_contract_id_text text;
  v_contract_id uuid;
  v_contract_row public.customer_contracts%ROWTYPE;
  v_invoice_id_text text;
  v_invoice_id uuid;
  v_invoice_row public.customer_invoices%ROWTYPE;
  v_eng_id_text text;
  v_eng_id uuid;
  v_eng_row public.customer_service_engagements%ROWTYPE;
  v_req_status text;
  v_confirm_flag boolean;
  -- task vars
  v_task_id text;
  v_task_op text;
  v_task_row public.mst_ai_tasks%ROWTYPE;
  v_project_id text;
  -- triage vars
  v_triage_channel text;
  v_triage_item_id text;
  v_email_row public.email_inbox_messages%ROWTYPE;
  v_line_unread_cnt integer;
  v_form_row public.diagnosis_submissions%ROWTYPE;
  -- prospect company vars
  v_matched_company public.companies%ROWTYPE;
  -- personalized outreach vars
  v_po_prospect_id text;
  v_po_contact_id text;
  v_po_opted_out boolean := false;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  IF p_action_type NOT IN (
    'inbox_reply',
    'sales_outreach',
    'automation_rule_change',
    'article_publish',
    'knowledge_create',
    'knowledge_update',
    'document_create',
    'document_send',
    'deal_update',
    'contract_draft',
    'invoice_draft',
    'retainer_draft',
    'task_upsert',
    'inbox_triage',
    'prospect_company_register',
    'personalized_sales_outreach'
  ) THEN
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: 未対応のアクション種別です (%)', p_action_type;
  END IF;

  -- 営業送信の下書き作成時は送信先リストを事前確認・解決してdraft_payloadへ格納
  IF p_action_type = 'sales_outreach' THEN
    IF jsonb_typeof(v_payload->'prospectIds') = 'array' THEN
      SELECT ARRAY(SELECT jsonb_array_elements_text(v_payload->'prospectIds')) INTO v_prospect_ids;
      IF array_length(v_prospect_ids, 1) > 0 THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'prospectId', p.id,
          'companyId', p.company_id,
          'companyName', COALESCE(comp.company_name, '企業名未設定'),
          'contactId', ct.id,
          'contactName', COALESCE(ct.full_name, p.contact_person, 'ご担当者様'),
          'email', COALESCE(ct.email, p.email, ''),
          'emailConsentStatus', CASE
            WHEN COALESCE(p.opted_out, false) OR COALESCE(ct.email_consent_status, '') = 'opted_out' THEN 'opted_out'
            ELSE COALESCE(ct.email_consent_status, 'unknown')
          END,
          'lineUserId', ct.line_user_id,
          'deliverable', (
            COALESCE(ct.email, p.email, '') <> ''
            AND NOT COALESCE(p.opted_out, false)
            AND COALESCE(ct.email_consent_status, '') <> 'opted_out'
          )
        )), '[]'::jsonb)
        INTO v_recipients
        FROM public.prospects p
        LEFT JOIN public.companies comp ON comp.id = p.company_id
        LEFT JOIN LATERAL (
          SELECT ct.id, ct.full_name, ct.email, ct.email_consent_status, ct.line_user_id
          FROM public.contacts ct
          WHERE (p.email IS NOT NULL AND trim(p.email) <> '' AND lower(ct.email) = lower(p.email))
             OR ct.company_id = p.company_id
          ORDER BY (lower(COALESCE(ct.email, '')) = lower(COALESCE(p.email, ''))) DESC, ct.created_at ASC
          LIMIT 1
        ) ct ON true
        WHERE p.id::text = ANY(v_prospect_ids);

        v_payload := v_payload || jsonb_build_object('resolvedRecipients', v_recipients);
      END IF;
    END IF;
  END IF;

  -- ルール変更案の場合は現在のルール状態（beforeState）を保存
  IF p_action_type = 'automation_rule_change' THEN
    v_rule_source := COALESCE(v_target->>'ruleSource', v_payload->>'ruleSource', '');
    v_rule_id := COALESCE(v_target->>'ruleId', v_payload->>'ruleId', '');
    IF v_rule_id <> '' THEN
      IF v_rule_source = 'marketing_automation_scenarios' THEN
        SELECT jsonb_build_object('scenario_id', s.scenario_id, 'config', s.config, 'updated_at', s.updated_at)
        INTO v_before
        FROM public.marketing_automation_scenarios s
        WHERE s.owner_id = v_key.owner_id AND s.scenario_id = v_rule_id
        LIMIT 1;
      ELSIF v_rule_source = 'mst_ai_automation_rules' THEN
        SELECT jsonb_build_object(
          'id', r.id, 'trigger_event', r.trigger_event, 'is_enabled', r.is_enabled,
          'ai_mode', r.ai_mode, 'approval_policy', r.approval_policy,
          'task_due_in_days', r.task_due_in_days, 'payload', r.payload
        )
        INTO v_before
        FROM public.mst_ai_automation_rules r
        WHERE r.user_id = v_key.owner_id AND r.id = v_rule_id
        LIMIT 1;
      ELSIF v_rule_source = 'line_auto_reply_rules' THEN
        SELECT to_jsonb(lr)
        INTO v_before
        FROM public.line_auto_reply_rules lr
        WHERE lr.owner_id = v_key.owner_id AND lr.id::text = v_rule_id
        LIMIT 1;
      END IF;
      IF v_before IS NOT NULL THEN
        v_payload := v_payload || jsonb_build_object('beforeState', v_before);
      END IF;
    END IF;
  END IF;

  -- ナレッジ更新案の場合は対象記事の存在確認とbeforeState保存
  IF p_action_type = 'knowledge_update' THEN
    v_knowledge_id := COALESCE(v_target->>'knowledgeId', v_payload->>'knowledgeId', '');
    IF v_knowledge_id = '' THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 更新対象のナレッジIDが指定されていません';
    END IF;
    SELECT jsonb_build_object(
      'id', k.id, 'title', k.title, 'category', k.category,
      'content', k.content, 'tags', k.tags, 'updated_at', k.updated_at
    )
    INTO v_before
    FROM public.mst_ai_knowledge_items k
    WHERE k.user_id = v_key.owner_id AND k.id = v_knowledge_id
    LIMIT 1;

    IF v_before IS NULL THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象のナレッジが見つかりません (%)', v_knowledge_id;
    END IF;
    v_payload := v_payload || jsonb_build_object('beforeState', v_before);
  END IF;

  -- 重要書類の下書き作成時はCRM紐付け先・既存書類の存在確認と社名解決
  IF p_action_type = 'document_create' THEN
    v_doc_id_text := NULLIF(trim(COALESCE(v_target->>'documentId', v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NOT NULL THEN
      IF v_doc_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: documentId の形式が不正です';
      END IF;
      v_doc_id := v_doc_id_text::uuid;
      SELECT * INTO v_doc_row
      FROM public.customer_documents doc
      WHERE doc.id = v_doc_id AND doc.owner_id = v_key.owner_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の重要書類が見つかりません (%)', v_doc_id_text;
      END IF;
      v_payload := v_payload || jsonb_build_object(
        'beforeState', jsonb_build_object(
          'id', v_doc_row.id,
          'title', v_doc_row.title,
          'documentType', v_doc_row.document_type,
          'status', v_doc_row.status,
          'updatedAt', v_doc_row.updated_at
        )
      );
    END IF;

    v_company_id := NULLIF(trim(COALESCE(v_target->>'companyId', v_payload->>'companyId', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name
      FROM public.companies c
      WHERE c.id = v_company_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された companyId が見つかりません (%)', v_company_id;
      END IF;
    END IF;

    v_contact_id_text := NULLIF(trim(COALESCE(v_target->>'contactId', v_payload->>'contactId', '')), '');
    IF v_contact_id_text IS NOT NULL THEN
      IF v_contact_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: contactId の形式が不正です';
      END IF;
      v_contact_id := v_contact_id_text::uuid;
      SELECT ct.full_name, ct.email INTO v_contact_name, v_contact_email
      FROM public.contacts ct
      WHERE ct.id = v_contact_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contactId が見つかりません (%)', v_contact_id_text;
      END IF;
    END IF;

    v_deal_id := NULLIF(trim(COALESCE(v_target->>'dealId', v_payload->>'dealId', '')), '');
    IF v_deal_id IS NOT NULL THEN
      SELECT dl.proposal_plan_name INTO v_deal_name
      FROM public.deals dl
      WHERE dl.id = v_deal_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された dealId が見つかりません (%)', v_deal_id;
      END IF;
    END IF;

    v_lead_id_text := NULLIF(trim(COALESCE(v_target->>'leadId', v_payload->>'leadId', '')), '');
    IF v_lead_id_text IS NOT NULL THEN
      IF v_lead_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: leadId の形式が不正です';
      END IF;
      v_lead_id := v_lead_id_text::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = v_lead_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された leadId が見つかりません (%)', v_lead_id_text;
      END IF;
    END IF;

    v_payload := v_payload || jsonb_build_object(
      'resolvedCompanyName', COALESCE(v_company_name, v_payload->>'resolvedCompanyName'),
      'resolvedContactName', COALESCE(v_contact_name, v_payload->>'resolvedContactName'),
      'resolvedDealName', COALESCE(v_deal_name, v_payload->>'resolvedDealName'),
      'bodyHtml', replace(
        replace(
          COALESCE(v_payload->>'bodyHtml', ''),
          '__MUSE_COMPANY_NAME__',
          replace(replace(replace(replace(replace(COALESCE(v_company_name, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;')
        ),
        '__MUSE_CONTACT_NAME__',
        replace(replace(replace(replace(replace(COALESCE(v_contact_name, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;')
      ),
      'fields', COALESCE(v_payload->'fields', '{}'::jsonb)
        || CASE WHEN COALESCE(NULLIF(v_payload->'fields'->>'client_company', ''), '') = '' AND COALESCE(v_company_name, '') <> ''
             THEN jsonb_build_object('client_company', v_company_name)
             ELSE '{}'::jsonb
           END
        || CASE WHEN COALESCE(NULLIF(v_payload->'fields'->>'client_name', ''), '') = '' AND COALESCE(v_contact_name, '') <> ''
             THEN jsonb_build_object('client_name', v_contact_name)
             ELSE '{}'::jsonb
           END
    );
  END IF;

  -- 重要書類メール送信の下書き作成時は確定済み書類と送信先を確認・解決
  IF p_action_type = 'document_send' THEN
    v_doc_id_text := NULLIF(trim(COALESCE(v_target->>'documentId', v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NULL OR v_doc_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 送信対象の documentId（UUID）を指定してください';
    END IF;
    v_doc_id := v_doc_id_text::uuid;

    SELECT * INTO v_doc_row
    FROM public.customer_documents doc
    WHERE doc.id = v_doc_id AND doc.owner_id = v_key.owner_id
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 送信対象の重要書類が見つかりません (%)', v_doc_id_text;
    END IF;

    IF v_doc_row.status NOT IN ('approved', 'queued', 'sent') THEN
      RAISE EXCEPTION 'MUSE_NOT_APPROVED: 未確定（下書き等）の書類はメール送信の下書きにできません。先に書類を承認して確定してください（現在の状態: %）', v_doc_row.status;
    END IF;

    v_company_id := COALESCE(NULLIF(trim(COALESCE(v_payload->>'companyId', '')), ''), v_doc_row.company_id);
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name FROM public.companies c WHERE c.id = v_company_id LIMIT 1;
    END IF;

    v_contact_id_text := NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '');
    IF v_contact_id_text IS NOT NULL THEN
      IF v_contact_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: contactId の形式が不正です';
      END IF;
      v_contact_id := v_contact_id_text::uuid;
    ELSE
      v_contact_id := v_doc_row.contact_id;
    END IF;

    IF v_contact_id IS NOT NULL THEN
      SELECT ct.full_name, ct.email INTO v_contact_name, v_contact_email
      FROM public.contacts ct
      WHERE ct.id = v_contact_id
      LIMIT 1;
    ELSIF v_company_id IS NOT NULL THEN
      SELECT ct.id, ct.full_name, ct.email INTO v_contact_id, v_contact_name, v_contact_email
      FROM public.contacts ct
      WHERE ct.company_id = v_company_id AND ct.email IS NOT NULL AND trim(ct.email) <> ''
      ORDER BY ct.created_at ASC
      LIMIT 1;
    END IF;

    v_recipient_email := COALESCE(
      NULLIF(trim(COALESCE(v_payload->>'recipientEmail', '')), ''),
      NULLIF(trim(COALESCE(v_payload->>'recipientAddress', '')), ''),
      NULLIF(trim(COALESCE(v_contact_email, '')), '')
    );

    IF v_recipient_email IS NULL OR v_recipient_email = '' THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 送信先メールアドレスが特定できません。recipientEmail またはメール登録済みの contactId を指定してください';
    END IF;

    v_target := v_target || jsonb_build_object(
      'documentId', v_doc_row.id,
      'companyId', v_company_id,
      'contactId', v_contact_id,
      'recipientAddress', v_recipient_email
    );

    v_payload := v_payload || jsonb_build_object(
      'documentId', v_doc_row.id,
      'documentTitle', v_doc_row.title,
      'documentType', v_doc_row.document_type,
      'documentStatus', v_doc_row.status,
      'companyId', v_company_id,
      'companyName', v_company_name,
      'contactId', v_contact_id,
      'contactName', v_contact_name,
      'recipientAddress', v_recipient_email,
      'recipientEmail', v_recipient_email,
      'subject', COALESCE(NULLIF(trim(COALESCE(v_payload->>'subject', '')), ''), '【重要書類のご案内】' || v_doc_row.title)
    );
  END IF;

  -- 商談ステータス・メモ更新の下書き作成時は対象商談の存在確認とbeforeState保存
  IF p_action_type = 'deal_update' THEN
    v_deal_id := NULLIF(trim(COALESCE(v_target->>'dealId', v_payload->>'dealId', '')), '');
    v_deal_new_status := NULLIF(trim(COALESCE(v_payload->>'status', v_target->>'status', '')), '');
    IF v_deal_id IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 更新対象の商談ID（dealId）を指定してください';
    END IF;
    IF v_deal_new_status IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 更新後の商談ステータス（status）を指定してください';
    END IF;

    SELECT * INTO v_deal_row
    FROM public.deals dl
    WHERE dl.id = v_deal_id
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象の商談が見つかりません (%)', v_deal_id;
    END IF;

    v_deal_json := to_jsonb(v_deal_row);
    v_deal_name := COALESCE(
      NULLIF(trim(COALESCE(v_deal_json->>'deal_name', '')), ''),
      NULLIF(trim(COALESCE(v_deal_json->>'proposal_plan_name', '')), ''),
      '商談 ' || v_deal_id
    );
    v_company_id := NULLIF(trim(COALESCE(v_deal_json->>'company_id', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name
      FROM public.companies c
      WHERE c.id = v_company_id
      LIMIT 1;
    END IF;

    v_deal_before_status := COALESCE(
      NULLIF(trim(COALESCE(v_deal_json->>'proposal_status', '')), ''),
      NULLIF(trim(COALESCE(v_deal_json->>'status', '')), ''),
      NULLIF(trim(COALESCE(v_deal_json->>'stage', '')), ''),
      '未設定'
    );
    v_deal_before_note := NULLIF(COALESCE(v_deal_json->>'memo', v_deal_json->>'notes', ''), '');

    v_before := jsonb_build_object(
      'dealId', v_deal_row.id,
      'dealName', v_deal_name,
      'companyId', v_company_id,
      'companyName', v_company_name,
      'status', v_deal_before_status,
      'proposalStatus', v_deal_json->>'proposal_status',
      'note', v_deal_before_note,
      'updatedAt', v_deal_json->>'updated_at'
    );

    v_target := v_target || jsonb_build_object(
      'dealId', v_deal_row.id,
      'dealName', v_deal_name,
      'companyId', v_company_id,
      'companyName', v_company_name,
      'status', v_deal_new_status
    );

    v_payload := v_payload || jsonb_build_object(
      'dealId', v_deal_row.id,
      'dealName', v_deal_name,
      'companyId', v_company_id,
      'companyName', v_company_name,
      'status', v_deal_new_status,
      'beforeStatus', v_deal_before_status,
      'beforeNote', v_deal_before_note,
      'beforeState', v_before
    );
  END IF;

  -- 9. 契約下書き・確定承認の事前検証
  IF p_action_type = 'contract_draft' THEN
    v_contract_id_text := NULLIF(trim(COALESCE(v_target->>'contractId', v_payload->>'contractId', '')), '');
    v_req_status := lower(COALESCE(NULLIF(trim(COALESCE(v_payload->>'status', '')), ''), 'draft'));
    v_confirm_flag := COALESCE((v_payload->>'requiresConfirmation')::boolean, false);

    IF v_contract_id_text IS NOT NULL THEN
      IF v_contract_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: contractId の形式が不正です';
      END IF;
      v_contract_id := v_contract_id_text::uuid;
      SELECT * INTO v_contract_row
      FROM public.customer_contracts c
      WHERE c.id = v_contract_id AND c.owner_id = v_key.owner_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の契約が見つかりません (%)', v_contract_id_text;
      END IF;
      v_before := jsonb_build_object(
        'id', v_contract_row.id,
        'title', v_contract_row.title,
        'status', v_contract_row.status,
        'amount', v_contract_row.amount,
        'companyId', v_contract_row.company_id,
        'counterpartyName', v_contract_row.counterparty_name
      );
      v_payload := v_payload || jsonb_build_object('beforeState', v_before);
    ELSIF v_req_status IN ('sent', 'signed', 'expired', 'canceled') AND NOT v_confirm_flag THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 新規契約は下書き（draft / under_review）で作成してください';
    END IF;

    v_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name FROM public.companies c WHERE c.id = v_company_id LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された companyId が見つかりません (%)', v_company_id;
      END IF;
      v_payload := v_payload || jsonb_build_object('companyName', v_company_name);
    END IF;
    v_contact_id_text := NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '');
    IF v_contact_id_text IS NOT NULL THEN
      IF v_contact_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_contact_id_text::uuid) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contactId が見つかりません (%)', v_contact_id_text;
      END IF;
    END IF;
    v_deal_id := NULLIF(trim(COALESCE(v_payload->>'dealId', '')), '');
    IF v_deal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.deals dl WHERE dl.id = v_deal_id) THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された dealId が見つかりません (%)', v_deal_id;
    END IF;
    v_doc_id_text := NULLIF(trim(COALESCE(v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NOT NULL THEN
      IF v_doc_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.customer_documents doc WHERE doc.id = v_doc_id_text::uuid AND doc.owner_id = v_key.owner_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された documentId が見つかりません (%)', v_doc_id_text;
      END IF;
    END IF;
  END IF;

  -- 10. 請求下書き・確定承認の事前検証
  IF p_action_type = 'invoice_draft' THEN
    v_invoice_id_text := NULLIF(trim(COALESCE(v_target->>'invoiceId', v_payload->>'invoiceId', '')), '');
    v_req_status := lower(COALESCE(NULLIF(trim(COALESCE(v_payload->>'status', '')), ''), 'draft'));
    v_confirm_flag := COALESCE((v_payload->>'requiresConfirmation')::boolean, false);

    IF v_invoice_id_text IS NOT NULL THEN
      IF v_invoice_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: invoiceId の形式が不正です';
      END IF;
      v_invoice_id := v_invoice_id_text::uuid;
      SELECT * INTO v_invoice_row
      FROM public.customer_invoices inv
      WHERE inv.id = v_invoice_id AND inv.owner_id = v_key.owner_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の請求が見つかりません (%)', v_invoice_id_text;
      END IF;
      v_before := jsonb_build_object(
        'id', v_invoice_row.id,
        'invoiceNumber', v_invoice_row.invoice_number,
        'title', v_invoice_row.title,
        'status', v_invoice_row.status,
        'amount', v_invoice_row.amount,
        'taxAmount', v_invoice_row.tax_amount,
        'dueDate', v_invoice_row.due_date
      );
      v_payload := v_payload || jsonb_build_object('beforeState', v_before);
    ELSIF v_req_status IN ('issued', 'paid', 'overdue', 'canceled') AND NOT v_confirm_flag THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 新規請求は下書き（draft / awaiting_approval）で作成してください';
    END IF;

    v_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name FROM public.companies c WHERE c.id = v_company_id LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された companyId が見つかりません (%)', v_company_id;
      END IF;
      v_payload := v_payload || jsonb_build_object('companyName', v_company_name);
    END IF;
    v_contract_id_text := NULLIF(trim(COALESCE(v_payload->>'contractId', '')), '');
    IF v_contract_id_text IS NOT NULL THEN
      IF v_contract_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.customer_contracts c WHERE c.id = v_contract_id_text::uuid AND c.owner_id = v_key.owner_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contractId が見つかりません (%)', v_contract_id_text;
      END IF;
    END IF;
    v_contact_id_text := NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '');
    IF v_contact_id_text IS NOT NULL THEN
      IF v_contact_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_contact_id_text::uuid) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contactId が見つかりません (%)', v_contact_id_text;
      END IF;
    END IF;
    v_doc_id_text := NULLIF(trim(COALESCE(v_payload->>'documentId', '')), '');
    IF v_doc_id_text IS NOT NULL THEN
      IF v_doc_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.customer_documents doc WHERE doc.id = v_doc_id_text::uuid AND doc.owner_id = v_key.owner_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された documentId が見つかりません (%)', v_doc_id_text;
      END IF;
    END IF;
  END IF;

  -- 11. 顧問支援（リテイナー・伴走支援）下書き・確定承認の事前検証
  IF p_action_type = 'retainer_draft' THEN
    v_eng_id_text := NULLIF(trim(COALESCE(v_target->>'engagementId', v_payload->>'engagementId', '')), '');
    v_req_status := lower(COALESCE(NULLIF(trim(COALESCE(v_payload->>'status', '')), ''), 'planned'));
    v_confirm_flag := COALESCE((v_payload->>'requiresConfirmation')::boolean, false);

    IF v_eng_id_text IS NOT NULL THEN
      IF v_eng_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: engagementId の形式が不正です';
      END IF;
      v_eng_id := v_eng_id_text::uuid;
      SELECT * INTO v_eng_row
      FROM public.customer_service_engagements e
      WHERE e.id = v_eng_id AND e.owner_id = v_key.owner_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の顧問支援が見つかりません (%)', v_eng_id_text;
      END IF;
      v_before := jsonb_build_object(
        'id', v_eng_row.id,
        'title', v_eng_row.title,
        'serviceType', v_eng_row.service_type,
        'status', v_eng_row.status,
        'companyId', v_eng_row.company_id,
        'nextMeetingAt', v_eng_row.next_meeting_at
      );
      v_payload := v_payload || jsonb_build_object('beforeState', v_before);
    ELSIF v_req_status IN ('active', 'paused', 'completed', 'canceled') AND NOT v_confirm_flag THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 新規の顧問支援は計画中（planned）として下書き作成してください';
    END IF;

    v_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT c.company_name INTO v_company_name FROM public.companies c WHERE c.id = v_company_id LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された companyId が見つかりません (%)', v_company_id;
      END IF;
      v_payload := v_payload || jsonb_build_object('companyName', v_company_name);
    END IF;
    v_contract_id_text := NULLIF(trim(COALESCE(v_payload->>'contractId', '')), '');
    IF v_contract_id_text IS NOT NULL THEN
      IF v_contract_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.customer_contracts c WHERE c.id = v_contract_id_text::uuid AND c.owner_id = v_key.owner_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contractId が見つかりません (%)', v_contract_id_text;
      END IF;
    END IF;
    v_contact_id_text := NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '');
    IF v_contact_id_text IS NOT NULL THEN
      IF v_contact_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_contact_id_text::uuid) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された contactId が見つかりません (%)', v_contact_id_text;
      END IF;
    END IF;
  END IF;

  -- 12. タスク作成・更新の事前検証とbeforeState保存
  IF p_action_type = 'task_upsert' THEN
    v_task_op := lower(COALESCE(NULLIF(trim(COALESCE(v_payload->>'operation', '')), ''), 'create'));
    v_task_id := NULLIF(trim(COALESCE(v_target->>'taskId', v_payload->>'taskId', '')), '');
    IF v_task_op = 'update' OR v_task_id IS NOT NULL THEN
      IF v_task_id IS NULL THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: タスク更新には taskId が必要です';
      END IF;
      SELECT * INTO v_task_row
      FROM public.mst_ai_tasks t
      WHERE t.user_id = v_key.owner_id AND t.id = v_task_id
      LIMIT 1;
      IF NOT FOUND AND v_task_op = 'update' THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 更新対象のタスクが見つかりません (%)', v_task_id;
      END IF;
      IF FOUND THEN
        v_before := jsonb_build_object(
          'id', v_task_row.id,
          'title', v_task_row.title,
          'status', v_task_row.status,
          'priority', v_task_row.priority,
          'dueDate', v_task_row.due_date,
          'projectId', v_task_row.project_id
        );
        v_payload := v_payload || jsonb_build_object('beforeState', v_before);
      END IF;
    END IF;

    v_project_id := NULLIF(trim(COALESCE(v_payload->>'projectId', '')), '');
    IF v_project_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.mst_ai_projects pr WHERE pr.user_id = v_key.owner_id AND pr.id = v_project_id) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された projectId が見つかりません (%)', v_project_id;
      END IF;
    END IF;
  END IF;

  -- 13. 受信トレイ振り分けの対象存在確認・beforeState保存
  IF p_action_type = 'inbox_triage' THEN
    v_triage_channel := lower(COALESCE(v_payload->>'channel', v_target->>'channel', ''));
    v_triage_item_id := NULLIF(trim(COALESCE(v_payload->>'itemId', v_target->>'itemId', '')), '');
    IF v_triage_item_id IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 振り分け対象の itemId を指定してください';
    END IF;

    IF v_triage_channel = 'email' THEN
      IF v_triage_item_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: email の itemId はUUID形式で指定してください';
      END IF;
      SELECT * INTO v_email_row
      FROM public.email_inbox_messages em
      WHERE em.id = v_triage_item_id::uuid AND em.owner_id = v_key.owner_id
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の受信メールが見つかりません (%)', v_triage_item_id;
      END IF;
      v_before := jsonb_build_object(
        'id', v_email_row.id,
        'fromEmail', v_email_row.from_email,
        'subject', v_email_row.subject,
        'isRead', v_email_row.is_read,
        'triageCategory', v_email_row.triage_category,
        'triageStatus', v_email_row.triage_status,
        'triageNote', v_email_row.triage_note
      );
      v_payload := v_payload || jsonb_build_object(
        'fromEmail', v_email_row.from_email,
        'subject', v_email_row.subject,
        'beforeState', v_before
      );
    ELSIF v_triage_channel = 'line' THEN
      SELECT count(*) INTO v_line_unread_cnt
      FROM public.line_inbox_messages lm
      WHERE lm.owner_id = v_key.owner_id
        AND lm.line_user_id = v_triage_item_id
        AND lm.direction = 'inbound'
        AND lm.status <> 'read';
      IF NOT EXISTS (
        SELECT 1 FROM public.line_inbox_messages lm WHERE lm.owner_id = v_key.owner_id AND lm.line_user_id = v_triage_item_id
      ) AND NOT EXISTS (
        SELECT 1 FROM public.line_friends lf WHERE lf.line_user_id = v_triage_item_id
      ) THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象のLINEスレッドが見つかりません (%)', v_triage_item_id;
      END IF;
      v_before := jsonb_build_object('lineUserId', v_triage_item_id, 'unreadInboundCount', v_line_unread_cnt);
      v_payload := v_payload || jsonb_build_object('beforeState', v_before);
    ELSIF v_triage_channel = 'forms' THEN
      IF v_triage_item_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: forms の itemId はUUID形式で指定してください';
      END IF;
      SELECT * INTO v_form_row
      FROM public.diagnosis_submissions ds
      WHERE ds.id = v_triage_item_id::uuid
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象のフォーム回答が見つかりません (%)', v_triage_item_id;
      END IF;
      v_before := jsonb_build_object(
        'id', v_form_row.id,
        'respondentName', v_form_row.respondent_name,
        'respondentEmail', v_form_row.respondent_email,
        'status', v_form_row.status,
        'reviewerMemo', v_form_row.reviewer_memo
      );
      v_payload := v_payload || jsonb_build_object(
        'respondentName', v_form_row.respondent_name,
        'respondentEmail', v_form_row.respondent_email,
        'beforeState', v_before
      );
    ELSE
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: channel は email / line / forms のいずれかを指定してください';
    END IF;
  END IF;

  -- 14. 見込み企業登録の既存企業チェック
  IF p_action_type = 'prospect_company_register' THEN
    v_company_id := NULLIF(trim(COALESCE(v_payload->>'companyId', v_target->>'companyId', '')), '');
    IF v_company_id IS NOT NULL THEN
      SELECT * INTO v_matched_company FROM public.companies c WHERE c.id = v_company_id LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MUSE_NOT_FOUND: 指定された companyId が見つかりません (%)', v_company_id;
      END IF;
      v_before := jsonb_build_object(
        'mode', 'existing_company',
        'companyId', v_matched_company.id,
        'companyName', v_matched_company.company_name,
        'industry', v_matched_company.industry,
        'status', v_matched_company.status
      );
      v_payload := v_payload || jsonb_build_object('beforeState', v_before);
    ELSE
      v_company_name := NULLIF(trim(COALESCE(v_payload->>'companyName', '')), '');
      IF v_company_name IS NOT NULL THEN
        SELECT * INTO v_matched_company
        FROM public.companies c
        WHERE lower(trim(c.company_name)) = lower(trim(v_company_name))
        LIMIT 1;
        IF FOUND THEN
          v_payload := v_payload || jsonb_build_object(
            'matchedExistingCompanyId', v_matched_company.id,
            'beforeState', jsonb_build_object(
              'mode', 'matched_by_name',
              'companyId', v_matched_company.id,
              'companyName', v_matched_company.company_name
            )
          );
        END IF;
      END IF;
    END IF;
  END IF;

  -- 15. 個別化営業メールの最終チェック
  IF p_action_type = 'personalized_sales_outreach' THEN
    IF NULLIF(trim(COALESCE(v_payload->>'recipientEmail', '')), '') IS NULL
       OR NULLIF(trim(COALESCE(v_payload->>'subject', '')), '') IS NULL
       OR NULLIF(trim(COALESCE(v_payload->>'body', '')), '') IS NULL THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 個別化営業メール下書きには recipientEmail, subject, body が必須です';
    END IF;

    v_po_prospect_id := NULLIF(trim(COALESCE(v_payload->>'prospectId', '')), '');
    IF v_po_prospect_id IS NOT NULL AND v_po_prospect_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT COALESCE(p.opted_out, false) INTO v_po_opted_out
      FROM public.prospects p WHERE p.id = v_po_prospect_id::uuid LIMIT 1;
      IF COALESCE(v_po_opted_out, false) THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された宛先は配信停止済みのため下書き作成できません';
      END IF;
    END IF;

    v_po_contact_id := NULLIF(trim(COALESCE(v_payload->>'contactId', '')), '');
    IF v_po_contact_id IS NOT NULL AND v_po_contact_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      IF EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id = v_po_contact_id::uuid AND ct.email_consent_status = 'opted_out') THEN
        RAISE EXCEPTION 'MUSE_BAD_REQUEST: 指定された担当者は配信停止済みのため下書き作成できません';
      END IF;
    END IF;
  END IF;

  v_actor := format('Muse (%s: %s)', v_key.key_name, v_key.key_prefix);

  INSERT INTO public.muse_approval_queue (
    owner_id, action_type, title, summary, target_ref, draft_payload,
    status, requested_by, requested_key_id
  ) VALUES (
    v_key.owner_id,
    p_action_type,
    COALESCE(NULLIF(trim(p_title), ''), 'Muse提案'),
    COALESCE(p_summary, ''),
    v_target,
    v_payload,
    'pending',
    v_actor,
    v_key.key_id
  )
  RETURNING * INTO v_queue_row;

  INSERT INTO public.muse_execution_logs (
    owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
  ) VALUES (
    v_key.owner_id,
    v_queue_row.id,
    v_actor,
    'muse_api',
    p_action_type,
    'draft_created',
    v_queue_row.title,
    jsonb_build_object('status', 'pending', 'target_ref', v_target)
  );

  RETURN to_jsonb(v_queue_row);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_create_draft(text, text, text, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_create_draft(text, text, text, text, jsonb, jsonb) TO anon, authenticated;

-- 9. muse_api_apply_and_complete: 全既存 + 全新規7種別のアトミック実行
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
  -- contract vars
  v_ct_id_text text;
  v_ct_id uuid;
  v_ct_row public.customer_contracts%ROWTYPE;
  v_ct_company_id text;
  v_ct_contact_id uuid;
  v_ct_doc_id uuid;
  v_ct_status text;
  v_ct_customer_synced boolean := false;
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

    v_result := v_result || jsonb_build_object(
      'articleId', v_article_id,
      'articleStatus', v_article_status,
      'mediaId', v_media_id,
      'slug', v_clean_slug,
      'publishedUrl', v_published_url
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

    v_result := v_result || jsonb_build_object(
      'documentId', v_doc_row.id,
      'title', v_doc_row.title,
      'documentType', v_doc_row.document_type,
      'status', v_doc_row.status,
      'pdfPath', '/api/muse/documents/' || v_doc_row.id::text || '/pdf',
      'publicApplyUrl', 'https://corp.mstcorp.info/docs/' || v_doc_row.id::text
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

    v_result := v_result || jsonb_build_object(
      'dealId', v_deal_id,
      'dealName', v_deal_name,
      'beforeStatus', v_deal_before_status,
      'afterStatus', v_deal_new_status,
      'status', v_deal_new_status,
      'beforeNote', v_deal_before_note,
      'afterNote', v_deal_after_note,
      'note', v_deal_after_note,
      'updatedAt', v_deal_after_json->>'updated_at'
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

    IF v_ct_row.status = 'signed' AND v_ct_row.company_id IS NOT NULL THEN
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

    v_result := v_result || jsonb_build_object(
      'contractId', v_ct_row.id,
      'title', v_ct_row.title,
      'status', v_ct_row.status,
      'requiresConfirmation', COALESCE((v_payload->>'requiresConfirmation')::boolean, false),
      'customerSynced', v_ct_customer_synced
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

-- ==============================================================================
-- 10. 承認キュー項目の削除・一括整理RPC（writeキー用：executed/failed/rejectedのみ可）
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.muse_api_delete_queue_item(
  p_key_hash text,
  p_queue_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_row public.muse_approval_queue%ROWTYPE;
  v_deleted public.muse_approval_queue%ROWTYPE;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  SELECT * INTO v_row
  FROM public.muse_approval_queue
  WHERE id = p_queue_id
    AND owner_id = v_key.owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象のキュー項目が見つかりません';
  END IF;

  IF v_row.status = 'pending' THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: 承認待ちの項目は削除できません。先に承認または却下してください。';
  END IF;

  IF v_row.status NOT IN ('executed', 'failed', 'rejected') THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: この状態（%）の項目は削除できません。実行済み・実行失敗・却下の項目のみ削除できます。', v_row.status;
  END IF;

  DELETE FROM public.muse_approval_queue
  WHERE id = p_queue_id
    AND owner_id = v_key.owner_id
    AND status IN ('executed', 'failed', 'rejected')
  RETURNING * INTO v_deleted;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: 項目を削除できませんでした';
  END IF;

  INSERT INTO public.muse_execution_logs (
    owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
  ) VALUES (
    v_key.owner_id,
    NULL,
    v_key.key_name,
    'muse_api',
    v_row.action_type,
    'queue_deleted',
    v_row.title,
    jsonb_build_object(
      'queueItemId', v_row.id,
      'status', v_row.status
    )
  );

  RETURN jsonb_build_object(
    'deletedId', v_deleted.id,
    'status', v_deleted.status,
    'title', v_deleted.title
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_delete_queue_item(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_delete_queue_item(text, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.muse_api_cleanup_queue(
  p_key_hash text,
  p_statuses text[] DEFAULT ARRAY['executed', 'failed', 'rejected']
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_target_statuses text[];
  v_st text;
  v_deleted_ids uuid[] := ARRAY[]::uuid[];
  v_deleted_count integer := 0;
  v_by_status jsonb := '{}'::jsonb;
  v_rec record;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  IF p_statuses IS NULL OR cardinality(p_statuses) = 0 THEN
    v_target_statuses := ARRAY['executed', 'failed', 'rejected'];
  ELSE
    SELECT ARRAY(
      SELECT DISTINCT lower(trim(x))
      FROM unnest(p_statuses) AS x
      WHERE trim(x) <> ''
    ) INTO v_target_statuses;

    IF v_target_statuses IS NULL OR cardinality(v_target_statuses) = 0 THEN
      v_target_statuses := ARRAY['executed', 'failed', 'rejected'];
    END IF;
  END IF;

  FOREACH v_st IN ARRAY v_target_statuses LOOP
    IF v_st NOT IN ('executed', 'failed', 'rejected') THEN
      RAISE EXCEPTION 'MUSE_BAD_REQUEST: 承認待ち（pending）・承認済み・実行中の項目は削除できません（指定不可: %）。', v_st;
    END IF;
    v_by_status := v_by_status || jsonb_build_object(v_st, 0);
  END LOOP;

  FOR v_rec IN
    DELETE FROM public.muse_approval_queue
    WHERE owner_id = v_key.owner_id
      AND status = ANY(v_target_statuses)
    RETURNING id, status
  LOOP
    v_deleted_ids := array_append(v_deleted_ids, v_rec.id);
    v_deleted_count := v_deleted_count + 1;
    v_by_status := jsonb_set(
      v_by_status,
      ARRAY[v_rec.status],
      to_jsonb(COALESCE((v_by_status->>v_rec.status)::integer, 0) + 1)
    );
  END LOOP;

  IF v_deleted_count > 0 THEN
    INSERT INTO public.muse_execution_logs (
      owner_id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details
    ) VALUES (
      v_key.owner_id,
      NULL,
      v_key.key_name,
      'muse_api',
      'queue_cleanup',
      'queue_bulk_deleted',
      format('承認キュー一括整理（%s件削除）', v_deleted_count),
      jsonb_build_object(
        'deletedCount', v_deleted_count,
        'statuses', to_jsonb(v_target_statuses),
        'byStatus', v_by_status,
        'deletedIds', to_jsonb(v_deleted_ids)
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'deletedCount', v_deleted_count,
    'deletedIds', to_jsonb(v_deleted_ids),
    'statuses', to_jsonb(v_target_statuses),
    'byStatus', v_by_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_cleanup_queue(text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_cleanup_queue(text, text[]) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

