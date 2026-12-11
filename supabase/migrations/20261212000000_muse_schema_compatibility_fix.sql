-- ==============================================================================
-- Migration: 20261212000000_muse_schema_compatibility_fix.sql
-- Purpose:
--   Muse連携API 読み取り/送信準備RPCのスキーマ耐性強化（カラム未適用環境での 42703 エラー防止）
--   - email_inbox_messages.is_read / leads.inquiry_type / deals.status /
--     prospects.(email, opted_out, contact_person) / contacts.email_consent_status /
--     companies.status / diagnosis_submissions.respondent_company_name 等の
--     マイグレーション未適用環境でも 500 にならず安全にフォールバック取得できるよう
--     to_jsonb() ベースの取得へ刷新する。
--   - 公開範囲（フェーズ1の受信トレイ・リード最小限）と read/write APIキー分離は維持。
-- ==============================================================================

BEGIN;

-- 1. 集計サマリー用データ取得（Dashboard KPI / タスク・承認 / パイプライン / 未対応受信トレイ）
CREATE OR REPLACE FUNCTION public.muse_api_get_summary(p_key_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_deals jsonb;
  v_leads_count bigint;
  v_customers_count bigint;
  v_invoices jsonb;
  v_tasks jsonb;
  v_ai_approvals jsonb;
  v_muse_queue jsonb;
  v_line_messages jsonb;
  v_line_friends jsonb;
  v_email_unread jsonb;
  v_forms_received jsonb;
  v_dismissed_raw text;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.dj->>'id',
    'proposal_plan_name', sub.dj->>'proposal_plan_name',
    'deal_name', sub.dj->>'deal_name',
    'total_amount', COALESCE(NULLIF(sub.dj->>'total_amount', '')::numeric, NULLIF(sub.dj->>'amount', '')::numeric, 0),
    'proposal_status', sub.dj->>'proposal_status',
    'stage', sub.dj->>'stage',
    'status', sub.dj->>'status'
  )), '[]'::jsonb)
  INTO v_deals
  FROM (
    SELECT to_jsonb(d) AS dj
    FROM public.deals d
  ) sub;

  SELECT count(*) INTO v_leads_count FROM public.leads;
  SELECT count(*) INTO v_customers_count FROM public.customers;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', COALESCE(NULLIF(sub.ij->>'legacy_id', ''), sub.ij->>'id'),
    'legacy_id', sub.ij->>'legacy_id',
    'status', sub.ij->>'status',
    'amount', NULLIF(sub.ij->>'amount', '')::numeric,
    'tax_amount', NULLIF(sub.ij->>'tax_amount', '')::numeric,
    'issue_date', sub.ij->>'issue_date',
    'due_date', sub.ij->>'due_date',
    'paid_at', sub.ij->>'paid_at'
  )), '[]'::jsonb)
  INTO v_invoices
  FROM (
    SELECT to_jsonb(inv) AS ij
    FROM public.customer_invoices inv
    WHERE inv.owner_id = v_key.owner_id
  ) sub;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'title', t.title,
    'status', t.status,
    'priority', t.priority,
    'due_date', t.due_date
  )), '[]'::jsonb)
  INTO v_tasks
  FROM public.mst_ai_tasks t
  WHERE t.user_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'status', a.status
  )), '[]'::jsonb)
  INTO v_ai_approvals
  FROM public.mst_ai_approvals a
  WHERE a.user_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'status', q.status,
    'action_type', q.action_type
  )), '[]'::jsonb)
  INTO v_muse_queue
  FROM public.muse_approval_queue q
  WHERE q.owner_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(m ORDER BY m.received_at DESC), '[]'::jsonb)
  INTO v_line_messages
  FROM (
    SELECT id, line_event_id, direction, line_user_id, body, status, received_at
    FROM public.line_inbox_messages
    WHERE owner_id = v_key.owner_id
    ORDER BY received_at DESC
    LIMIT 400
  ) m;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'line_user_id', f.line_user_id,
    'display_name', f.display_name
  )), '[]'::jsonb)
  INTO v_line_friends
  FROM public.line_friends f;

  -- email_inbox_messages.is_read が未適用環境でも 42703 エラーを起こさない
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', em.ej->>'id',
    'from_email', em.ej->>'from_email',
    'subject', em.ej->>'subject',
    'received_at', em.ej->>'received_at',
    'is_read', (em.ej->>'is_read')::boolean
  ) ORDER BY em.received_at DESC), '[]'::jsonb)
  INTO v_email_unread
  FROM (
    SELECT m.received_at, to_jsonb(m) AS ej
    FROM public.email_inbox_messages m
    WHERE m.owner_id = v_key.owner_id
      AND (to_jsonb(m)->>'is_read')::boolean IS FALSE
    ORDER BY m.received_at DESC
    LIMIT 200
  ) em;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.sj->>'id',
    'respondent_name', sub.sj->>'respondent_name',
    'respondent_email', sub.sj->>'respondent_email',
    'respondent_company_name', sub.sj->>'respondent_company_name',
    'submitted_at', sub.sj->>'submitted_at',
    'form_name', sub.fj->>'name'
  ) ORDER BY sub.submitted_at ASC), '[]'::jsonb)
  INTO v_forms_received
  FROM (
    SELECT s.submitted_at, to_jsonb(s) AS sj, to_jsonb(f) AS fj
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.status = 'received'
    ORDER BY s.submitted_at ASC
    LIMIT 200
  ) sub;

  SELECT ac.reason INTO v_dismissed_raw
  FROM public.automation_controls ac
  WHERE ac.id = 'line_awaiting_dismissed_' || v_key.owner_id::text
     OR (to_jsonb(ac)->>'target') = 'line_awaiting_dismissed_' || v_key.owner_id::text
  LIMIT 1;

  RETURN jsonb_build_object(
    'owner_id', v_key.owner_id,
    'deals', v_deals,
    'leads_count', v_leads_count,
    'customers_count', v_customers_count,
    'invoices', v_invoices,
    'tasks', v_tasks,
    'ai_approvals', v_ai_approvals,
    'muse_queue', v_muse_queue,
    'line_messages', v_line_messages,
    'line_friends', v_line_friends,
    'line_dismissed_raw', v_dismissed_raw,
    'email_unread', v_email_unread,
    'forms_received', v_forms_received
  );
END;
$$;

-- 2. 受信トレイ読み取り（未対応一覧：LINE要返信・メール未読・フォーム未対応）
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

  SELECT COALESCE(jsonb_agg(m ORDER BY m.received_at DESC), '[]'::jsonb)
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

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', em.ej->>'id',
    'from_email', em.ej->>'from_email',
    'to_emails', em.ej->'to_emails',
    'subject', em.ej->>'subject',
    'text_body', em.ej->>'text_body',
    'html_body', em.ej->>'html_body',
    'received_at', em.ej->>'received_at',
    'is_read', (em.ej->>'is_read')::boolean
  ) ORDER BY em.received_at ASC), '[]'::jsonb)
  INTO v_email_unread
  FROM (
    SELECT m.received_at, to_jsonb(m) AS ej
    FROM public.email_inbox_messages m
    WHERE m.owner_id = v_key.owner_id
      AND (to_jsonb(m)->>'is_read')::boolean IS FALSE
    ORDER BY m.received_at ASC
    LIMIT v_lim
  ) em;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.sj->>'id',
    'form_id', sub.sj->>'form_id',
    'contact_id', sub.sj->>'contact_id',
    'company_id', sub.sj->>'company_id',
    'lead_id', sub.sj->>'lead_id',
    'respondent_name', sub.sj->>'respondent_name',
    'respondent_email', sub.sj->>'respondent_email',
    'respondent_company_name', sub.sj->>'respondent_company_name',
    'answers', sub.sj->'answers',
    'submitted_at', sub.sj->>'submitted_at',
    'status', sub.sj->>'status',
    'form_name', sub.fj->>'name',
    'form_type', sub.fj->>'form_type'
  ) ORDER BY sub.submitted_at ASC), '[]'::jsonb)
  INTO v_forms_received
  FROM (
    SELECT s.submitted_at, to_jsonb(s) AS sj, to_jsonb(f) AS fj
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.status = 'received'
    ORDER BY s.submitted_at ASC
    LIMIT v_lim
  ) sub;

  SELECT ac.reason INTO v_dismissed_raw
  FROM public.automation_controls ac
  WHERE ac.id = 'line_awaiting_dismissed_' || v_key.owner_id::text
     OR (to_jsonb(ac)->>'target') = 'line_awaiting_dismissed_' || v_key.owner_id::text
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

-- 3. 個別スレッド履歴取得
CREATE OR REPLACE FUNCTION public.muse_api_get_inbox_thread(
  p_key_hash text,
  p_channel text,
  p_thread_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_channel text := lower(trim(COALESCE(p_channel, '')));
  v_thread_id text := trim(COALESCE(p_thread_id, ''));
  v_friend jsonb;
  v_contact jsonb;
  v_messages jsonb := '[]'::jsonb;
  v_email_row jsonb;
  v_form_row jsonb;
  v_from_email text;
  v_form_contact_id uuid;
  v_form_email text;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  IF v_channel = 'line' THEN
    SELECT jsonb_build_object(
      'line_user_id', f.line_user_id,
      'display_name', f.display_name,
      'contact_id', f.contact_id,
      'status', f.status,
      'consent_status', f.consent_status
    ) INTO v_friend
    FROM public.line_friends f
    WHERE f.line_user_id = v_thread_id
    LIMIT 1;

    SELECT jsonb_build_object(
      'id', c.id,
      'full_name', c.full_name,
      'email', c.email,
      'company_id', c.company_id
    ) INTO v_contact
    FROM public.contacts c
    WHERE c.line_user_id = v_thread_id
    LIMIT 1;

    SELECT COALESCE(jsonb_agg(m ORDER BY m.received_at ASC), '[]'::jsonb)
    INTO v_messages
    FROM (
      SELECT id, line_event_id, direction, message_type, body, status, received_at
      FROM public.line_inbox_messages
      WHERE owner_id = v_key.owner_id
        AND line_user_id = v_thread_id
      ORDER BY received_at DESC
      LIMIT 100
    ) m;

    RETURN jsonb_build_object(
      'channel', 'line',
      'thread_id', v_thread_id,
      'friend', v_friend,
      'contact', v_contact,
      'messages', v_messages
    );
  ELSIF v_channel = 'email' THEN
    SELECT to_jsonb(em)
    INTO v_email_row
    FROM public.email_inbox_messages em
    WHERE em.id::text = v_thread_id
      AND em.owner_id = v_key.owner_id
    LIMIT 1;

    IF v_email_row IS NULL THEN
      v_from_email := v_thread_id;
    ELSE
      v_from_email := COALESCE(v_email_row->>'from_email', '');
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'timestamp' ASC), '[]'::jsonb)
    INTO v_messages
    FROM (
      SELECT jsonb_build_object(
        'id', ej->>'id',
        'direction', 'inbound',
        'sender', ej->>'from_email',
        'subject', ej->>'subject',
        'body', COALESCE(NULLIF(ej->>'text_body', ''), ej->>'html_body', ''),
        'is_read', (ej->>'is_read')::boolean,
        'timestamp', ej->>'received_at'
      ) AS item
      FROM (
        SELECT to_jsonb(em) AS ej
        FROM public.email_inbox_messages em
        WHERE em.owner_id = v_key.owner_id
          AND lower(em.from_email) = lower(v_from_email)
      ) em_sub
      UNION ALL
      SELECT jsonb_build_object(
        'id', ob.id,
        'direction', 'outbound',
        'sender', 'MST経営OS',
        'recipient', ob.recipient_address,
        'subject', ob.subject,
        'body', ob.body_text,
        'status', ob.status,
        'timestamp', COALESCE(ob.sent_at, ob.created_at)
      ) AS item
      FROM public.communication_outbox ob
      WHERE ob.owner_id = v_key.owner_id
        AND ob.channel = 'email'
        AND lower(ob.recipient_address) = lower(v_from_email)
    ) t;

    IF v_email_row IS NULL THEN
      RETURN jsonb_build_object(
        'channel', 'email',
        'thread_id', v_thread_id,
        'messages', v_messages
      );
    END IF;

    SELECT jsonb_build_object(
      'id', c.id,
      'full_name', c.full_name,
      'email', c.email,
      'company_id', c.company_id
    ) INTO v_contact
    FROM public.contacts c
    WHERE lower(c.email) = lower(v_from_email)
    LIMIT 1;

    RETURN jsonb_build_object(
      'channel', 'email',
      'thread_id', v_thread_id,
      'anchor', v_email_row,
      'contact', v_contact,
      'messages', v_messages
    );
  ELSIF v_channel = 'forms' THEN
    SELECT to_jsonb(s) || jsonb_build_object(
      'form_name', to_jsonb(f)->>'name',
      'form_type', to_jsonb(f)->>'form_type'
    )
    INTO v_form_row
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.id::text = v_thread_id
    LIMIT 1;

    IF v_form_row IS NULL THEN
      RETURN jsonb_build_object('channel', 'forms', 'thread_id', v_thread_id, 'messages', '[]'::jsonb);
    END IF;

    v_form_contact_id := NULLIF(v_form_row->>'contact_id', '')::uuid;
    v_form_email := NULLIF(v_form_row->>'respondent_email', '');

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'timestamp' ASC), '[]'::jsonb)
    INTO v_messages
    FROM (
      SELECT jsonb_build_object(
        'id', v_form_row->>'id',
        'direction', 'inbound',
        'sender', COALESCE(NULLIF(v_form_row->>'respondent_name', ''), v_form_email, 'フォーム回答者'),
        'subject', COALESCE(NULLIF(v_form_row->>'form_name', ''), 'フォーム回答'),
        'answers', v_form_row->'answers',
        'status', v_form_row->>'status',
        'timestamp', v_form_row->>'submitted_at'
      ) AS item
      UNION ALL
      SELECT jsonb_build_object(
        'id', ob.id,
        'direction', 'outbound',
        'sender', 'MST経営OS',
        'channel', ob.channel,
        'subject', ob.subject,
        'body', ob.body_text,
        'status', ob.status,
        'timestamp', COALESCE(ob.sent_at, ob.created_at)
      ) AS item
      FROM public.communication_outbox ob
      WHERE ob.owner_id = v_key.owner_id
        AND (
          (v_form_contact_id IS NOT NULL AND ob.recipient_contact_id = v_form_contact_id)
          OR (v_form_email IS NOT NULL AND lower(ob.recipient_address) = lower(v_form_email))
        )
    ) t;

    RETURN jsonb_build_object(
      'channel', 'forms',
      'thread_id', v_thread_id,
      'submission', v_form_row,
      'messages', v_messages
    );
  ELSE
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: 未対応のチャネルです (%)', p_channel;
  END IF;
END;
$$;

-- 4. 集客・営業開拓読み取り（リード・開拓リスト・送信履歴・商談進捗）
CREATE OR REPLACE FUNCTION public.muse_api_get_sales_data(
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
  v_leads jsonb;
  v_prospects jsonb;
  v_deals jsonb;
  v_companies jsonb;
  v_contacts jsonb;
  v_outbox jsonb;
  v_jobs jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  -- leads.inquiry_type / contact_id 等の未適用環境でも 42703 を起こさずホワイトリスト項目のみ返す
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.lj->>'id',
    'company_id', sub.lj->>'company_id',
    'contact_id', sub.lj->>'contact_id',
    'line_user_id', sub.lj->>'line_user_id',
    'source', sub.lj->>'source',
    'service_type', sub.lj->>'service_type',
    'inquiry_type', sub.lj->>'inquiry_type',
    'status', sub.lj->>'status',
    'priority_channel', sub.lj->>'priority_channel',
    'meeting_date', sub.lj->>'meeting_date',
    'next_action_at', sub.lj->>'next_action_at',
    'created_at', sub.lj->>'created_at',
    'updated_at', sub.lj->>'updated_at'
  ) ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_leads
  FROM (
    SELECT l.created_at, to_jsonb(l) AS lj
    FROM public.leads l
    ORDER BY l.created_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.pj->>'id',
    'company_id', sub.pj->>'company_id',
    'contact_id', sub.pj->>'contact_id',
    'source', sub.pj->>'source',
    'approach_method', sub.pj->>'approach_method',
    'status', sub.pj->>'status',
    'email', sub.pj->>'email',
    'opted_out', (sub.pj->>'opted_out')::boolean,
    'contact_person', sub.pj->>'contact_person',
    'target_flag', (sub.pj->>'target_flag')::boolean,
    'last_contacted_at', sub.pj->>'last_contacted_at',
    'ai_reason', sub.pj->>'ai_reason',
    'created_at', sub.pj->>'created_at',
    'updated_at', sub.pj->>'updated_at'
  ) ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_prospects
  FROM (
    SELECT p.created_at, to_jsonb(p) AS pj
    FROM public.prospects p
    ORDER BY p.created_at DESC
    LIMIT v_lim
  ) sub;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.dj->>'id',
    'company_id', sub.dj->>'company_id',
    'lead_id', sub.dj->>'lead_id',
    'product_id', sub.dj->>'product_id',
    'deal_name', sub.dj->>'deal_name',
    'proposal_plan_name', sub.dj->>'proposal_plan_name',
    'total_amount', COALESCE(NULLIF(sub.dj->>'total_amount', '')::numeric, NULLIF(sub.dj->>'amount', '')::numeric, 0),
    'proposal_status', sub.dj->>'proposal_status',
    'stage', sub.dj->>'stage',
    'status', sub.dj->>'status',
    'proposal_date', sub.dj->>'proposal_date',
    'close_date', sub.dj->>'close_date',
    'meeting_date', sub.dj->>'meeting_date',
    'next_followup_at', sub.dj->>'next_followup_at',
    'created_at', sub.dj->>'created_at',
    'updated_at', sub.dj->>'updated_at'
  ) ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_deals
  FROM (
    SELECT d.created_at, to_jsonb(d) AS dj
    FROM public.deals d
    ORDER BY d.created_at DESC
    LIMIT v_lim
  ) sub;

  -- リード・開拓の社名解決に限定した最小カラム
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.cj->>'id',
    'company_name', sub.cj->>'company_name',
    'industry', sub.cj->>'industry',
    'status', sub.cj->>'status'
  )), '[]'::jsonb)
  INTO v_companies
  FROM (
    SELECT to_jsonb(c) AS cj
    FROM public.companies c
  ) sub;

  -- リード・開拓・受信トレイ範囲の連絡先最小カラム
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.ctj->>'id',
    'company_id', sub.ctj->>'company_id',
    'full_name', sub.ctj->>'full_name',
    'email', sub.ctj->>'email',
    'line_user_id', sub.ctj->>'line_user_id',
    'email_consent_status', sub.ctj->>'email_consent_status',
    'source', sub.ctj->>'source'
  )), '[]'::jsonb)
  INTO v_contacts
  FROM (
    SELECT to_jsonb(ct) AS ctj
    FROM public.contacts ct
  ) sub;

  SELECT COALESCE(jsonb_agg(ob ORDER BY ob.created_at DESC), '[]'::jsonb)
  INTO v_outbox
  FROM (
    SELECT id, recipient_contact_id, channel, source_type, recipient_address,
           subject, status, sent_at, created_at
    FROM public.communication_outbox
    WHERE owner_id = v_key.owner_id
    ORDER BY created_at DESC
    LIMIT 200
  ) ob;

  SELECT COALESCE(jsonb_agg(j ORDER BY j.created_at DESC), '[]'::jsonb)
  INTO v_jobs
  FROM (
    SELECT id, scenario_id, contact_id, channel, subject, status, due_at, created_at, updated_at
    FROM public.marketing_automation_jobs
    WHERE owner_id = v_key.owner_id
    ORDER BY created_at DESC
    LIMIT 200
  ) j;

  RETURN jsonb_build_object(
    'leads', v_leads,
    'prospects', v_prospects,
    'deals', v_deals,
    'companies', v_companies,
    'contacts', v_contacts,
    'outbox_history', v_outbox,
    'automation_jobs', v_jobs
  );
END;
$$;

-- 5. 下書き・変更案の作成（sales_outreach 宛先解決のカラム互換対応）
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
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  IF p_action_type NOT IN (
    'inbox_reply',
    'sales_outreach',
    'automation_rule_change',
    'article_publish',
    'knowledge_create',
    'knowledge_update'
  ) THEN
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: 未対応のアクション種別です (%)', p_action_type;
  END IF;

  -- 営業送信の下書き作成時は送信先リストを事前確認・解決してdraft_payloadへ格納
  IF p_action_type = 'sales_outreach' THEN
    IF jsonb_typeof(v_payload->'prospectIds') = 'array' THEN
      SELECT ARRAY(SELECT jsonb_array_elements_text(v_payload->'prospectIds')) INTO v_prospect_ids;
      IF array_length(v_prospect_ids, 1) > 0 THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'prospectId', ps.pj->>'id',
          'companyId', ps.pj->>'company_id',
          'companyName', COALESCE(comp.company_name, '企業名未設定'),
          'contactId', ct.ctj->>'id',
          'contactName', COALESCE(NULLIF(ct.ctj->>'full_name', ''), NULLIF(ps.pj->>'contact_person', ''), 'ご担当者様'),
          'email', COALESCE(NULLIF(ct.ctj->>'email', ''), NULLIF(ps.pj->>'email', ''), ''),
          'emailConsentStatus', CASE
            WHEN COALESCE((ps.pj->>'opted_out')::boolean, false)
              OR COALESCE(ct.ctj->>'email_consent_status', '') = 'opted_out' THEN 'opted_out'
            ELSE COALESCE(NULLIF(ct.ctj->>'email_consent_status', ''), 'unknown')
          END,
          'lineUserId', ct.ctj->>'line_user_id',
          'deliverable', (
            COALESCE(NULLIF(ct.ctj->>'email', ''), NULLIF(ps.pj->>'email', ''), '') <> ''
            AND NOT COALESCE((ps.pj->>'opted_out')::boolean, false)
            AND COALESCE(ct.ctj->>'email_consent_status', '') <> 'opted_out'
          )
        )), '[]'::jsonb)
        INTO v_recipients
        FROM (
          SELECT p.id, p.company_id, to_jsonb(p) AS pj
          FROM public.prospects p
          WHERE p.id::text = ANY(v_prospect_ids)
        ) ps
        LEFT JOIN public.companies comp ON comp.id = ps.company_id
        LEFT JOIN LATERAL (
          SELECT to_jsonb(c) AS ctj
          FROM public.contacts c
          WHERE (NULLIF(trim(ps.pj->>'email'), '') IS NOT NULL AND lower(c.email) = lower(ps.pj->>'email'))
             OR c.company_id = ps.company_id
          ORDER BY (lower(COALESCE(c.email, '')) = lower(COALESCE(ps.pj->>'email', ''))) DESC, c.created_at ASC
          LIMIT 1
        ) ct ON true;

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

-- 6. 外部送信（返信・営業アプローチ）の実行前検証・送信先解決（カラム互換対応）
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

  SELECT ac.paused, ac.reason INTO v_kill_paused, v_kill_reason
  FROM public.automation_controls ac
  WHERE (ac.id IN ('all', 'send') OR (to_jsonb(ac)->>'target') IN ('all', 'send'))
    AND ac.paused = true
  LIMIT 1;

  SELECT jsonb_build_object(
    'sender_name', sub.sj->>'sender_name',
    'sender_email', sub.sj->>'sender_email',
    'reply_to_email', sub.sj->>'reply_to_email'
  )
  INTO v_email_settings
  FROM (
    SELECT to_jsonb(s) AS sj
    FROM public.email_send_settings s
    WHERE s.owner_id = v_owner_id
    LIMIT 1
  ) sub;

  v_payload := COALESCE(v_row.draft_payload, '{}'::jsonb);

  IF v_row.action_type = 'sales_outreach' AND jsonb_typeof(v_payload->'prospectIds') = 'array' THEN
    SELECT ARRAY(SELECT jsonb_array_elements_text(v_payload->'prospectIds')) INTO v_prospect_ids;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'prospectId', ps.pj->>'id',
      'companyId', ps.pj->>'company_id',
      'companyName', COALESCE(comp.company_name, '企業名未設定'),
      'contactId', ct.ctj->>'id',
      'contactName', COALESCE(NULLIF(ct.ctj->>'full_name', ''), NULLIF(ps.pj->>'contact_person', ''), 'ご担当者様'),
      'email', COALESCE(NULLIF(ct.ctj->>'email', ''), NULLIF(ps.pj->>'email', ''), ''),
      'emailConsentStatus', CASE
        WHEN COALESCE((ps.pj->>'opted_out')::boolean, false)
          OR COALESCE(ct.ctj->>'email_consent_status', '') = 'opted_out' THEN 'opted_out'
        ELSE COALESCE(NULLIF(ct.ctj->>'email_consent_status', ''), 'unknown')
      END,
      'lineUserId', ct.ctj->>'line_user_id'
    )), '[]'::jsonb)
    INTO v_recipients
    FROM (
      SELECT p.id, p.company_id, to_jsonb(p) AS pj
      FROM public.prospects p
      WHERE p.id::text = ANY(v_prospect_ids)
    ) ps
    LEFT JOIN public.companies comp ON comp.id = ps.company_id
    LEFT JOIN LATERAL (
      SELECT to_jsonb(c) AS ctj
      FROM public.contacts c
      WHERE (NULLIF(trim(ps.pj->>'email'), '') IS NOT NULL AND lower(c.email) = lower(ps.pj->>'email'))
         OR c.company_id = ps.company_id
      ORDER BY (lower(COALESCE(c.email, '')) = lower(COALESCE(ps.pj->>'email', ''))) DESC, c.created_at ASC
      LIMIT 1
    ) ct ON true;
  END IF;

  RETURN jsonb_build_object(
    'queue_item', to_jsonb(v_row),
    'kill_switch_paused', COALESCE(v_kill_paused, false),
    'kill_switch_reason', COALESCE(v_kill_reason, ''),
    'email_settings', v_email_settings,
    'recipients', v_recipients
  );
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
