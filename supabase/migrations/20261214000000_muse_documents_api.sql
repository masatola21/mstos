-- ==============================================================================
-- Migration: 20261214000000_muse_documents_api.sql
-- Purpose:
--   Muse連携API（Claude連携）に重要書類（提案書・見積書・契約書・請求書・月次報告書）の
--   一覧・詳細・PDF取得、下書き作成→承認→確定、承認経由メール送信・送信履歴記録を追加する。
--   - service_role不使用（_muse_resolve_api_key で read / write スコープ分離）
--   - 書き込みはすべて muse_approval_queue（下書き→人間承認→実行）経由
--   - communication_outbox.document_id へ紐付けて送信履歴を画面と完全一致させる
-- ==============================================================================

BEGIN;

-- 1. muse_approval_queue.action_type CHECK制約を拡張（document_create, document_send を追加）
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
      'document_send'
    )
  );

-- 2. 読み取りRPC：重要書類一覧・紐付けCRM参照・送信履歴（readキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_get_documents(
  p_key_hash text,
  p_limit integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 300), 500));
  v_documents jsonb;
  v_companies jsonb;
  v_contacts jsonb;
  v_deals jsonb;
  v_outbox jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(d), '[]'::jsonb)
  INTO v_documents
  FROM (
    SELECT
      doc.id,
      doc.title,
      doc.document_type,
      doc.status,
      doc.body_html,
      doc.company_id,
      doc.contact_id,
      doc.lead_id,
      doc.deal_id,
      doc.diagnosis_id,
      doc.created_at,
      doc.updated_at
    FROM public.customer_documents doc
    WHERE doc.owner_id = v_key.owner_id
    ORDER BY doc.created_at DESC
    LIMIT v_lim
  ) d;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'company_name', c.company_name
  )), '[]'::jsonb)
  INTO v_companies
  FROM public.companies c
  WHERE EXISTS (
    SELECT 1 FROM public.customer_documents doc
    WHERE doc.owner_id = v_key.owner_id AND doc.company_id = c.id
  );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ct.id,
    'company_id', ct.company_id,
    'full_name', ct.full_name,
    'email', ct.email,
    'line_user_id', ct.line_user_id
  )), '[]'::jsonb)
  INTO v_contacts
  FROM public.contacts ct
  WHERE EXISTS (
    SELECT 1 FROM public.customer_documents doc
    WHERE doc.owner_id = v_key.owner_id
      AND (doc.contact_id = ct.id OR (doc.company_id IS NOT NULL AND doc.company_id = ct.company_id))
  );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', dl.id,
    'proposal_plan_name', dl.proposal_plan_name,
    'total_amount', dl.total_amount,
    'proposal_status', dl.proposal_status,
    'status', dl.status
  )), '[]'::jsonb)
  INTO v_deals
  FROM public.deals dl
  WHERE EXISTS (
    SELECT 1 FROM public.customer_documents doc
    WHERE doc.owner_id = v_key.owner_id AND doc.deal_id = dl.id
  );

  SELECT COALESCE(jsonb_agg(ob), '[]'::jsonb)
  INTO v_outbox
  FROM (
    SELECT
      o.id,
      o.document_id,
      o.channel,
      o.status,
      o.recipient_address,
      o.subject,
      o.sent_at,
      o.created_at,
      o.error_message
    FROM public.communication_outbox o
    WHERE o.owner_id = v_key.owner_id
      AND o.document_id IS NOT NULL
    ORDER BY o.created_at DESC
    LIMIT 500
  ) ob;

  RETURN jsonb_build_object(
    'documents', v_documents,
    'companies', v_companies,
    'contacts', v_contacts,
    'deals', v_deals,
    'outbox_history', v_outbox
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_documents(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_documents(text, integer) TO anon, authenticated;

-- 3. 読み取りRPC：重要書類1件の詳細・PDF用取得（readキー必須）
CREATE OR REPLACE FUNCTION public.muse_api_get_document(
  p_key_hash text,
  p_document_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_doc public.customer_documents%ROWTYPE;
  v_company jsonb := NULL;
  v_contact jsonb := NULL;
  v_deal jsonb := NULL;
  v_outbox jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT *
  INTO v_doc
  FROM public.customer_documents doc
  WHERE doc.id = p_document_id
    AND doc.owner_id = v_key.owner_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の重要書類が見つかりません';
  END IF;

  IF v_doc.company_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', c.id, 'company_name', c.company_name)
    INTO v_company
    FROM public.companies c
    WHERE c.id = v_doc.company_id
    LIMIT 1;
  END IF;

  IF v_doc.contact_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', ct.id,
      'company_id', ct.company_id,
      'full_name', ct.full_name,
      'email', ct.email,
      'line_user_id', ct.line_user_id
    )
    INTO v_contact
    FROM public.contacts ct
    WHERE ct.id = v_doc.contact_id
    LIMIT 1;
  ELSIF v_doc.company_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', ct.id,
      'company_id', ct.company_id,
      'full_name', ct.full_name,
      'email', ct.email,
      'line_user_id', ct.line_user_id
    )
    INTO v_contact
    FROM public.contacts ct
    WHERE ct.company_id = v_doc.company_id
    ORDER BY ct.created_at ASC
    LIMIT 1;
  END IF;

  IF v_doc.deal_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', dl.id,
      'proposal_plan_name', dl.proposal_plan_name,
      'total_amount', dl.total_amount,
      'proposal_status', dl.proposal_status,
      'status', dl.status
    )
    INTO v_deal
    FROM public.deals dl
    WHERE dl.id = v_doc.deal_id
    LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(ob), '[]'::jsonb)
  INTO v_outbox
  FROM (
    SELECT
      o.id,
      o.document_id,
      o.channel,
      o.status,
      o.recipient_address,
      o.subject,
      o.sent_at,
      o.created_at,
      o.error_message
    FROM public.communication_outbox o
    WHERE o.owner_id = v_key.owner_id
      AND o.document_id = v_doc.id
    ORDER BY o.created_at DESC
    LIMIT 100
  ) ob;

  RETURN jsonb_build_object(
    'document', to_jsonb(v_doc),
    'company', v_company,
    'contact', v_contact,
    'deal', v_deal,
    'outbox_history', v_outbox
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_document(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_document(text, uuid) TO anon, authenticated;

-- 4. muse_api_create_draft: document_create / document_send 対応を追加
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
  -- document vars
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
    'document_send'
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

-- 5. muse_api_prepare_send_execution: document_send 実行時の書類・会社・担当者解決を追加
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

-- 6. muse_api_apply_and_complete: document_create / document_send を追加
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

-- 7. muse_api_record_send_artifacts: p_document_id を追加し communication_outbox.document_id に記録
ALTER TABLE public.communication_outbox
  ADD COLUMN IF NOT EXISTS sender_name text,
  ADD COLUMN IF NOT EXISTS sender_email text,
  ADD COLUMN IF NOT EXISTS reply_to_email text,
  ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES public.customer_documents(id) ON DELETE SET NULL;

DROP FUNCTION IF EXISTS public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text, text, text, text, uuid);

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
