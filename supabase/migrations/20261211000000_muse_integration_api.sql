-- ==============================================================================
-- Migration: 20261211000000_muse_integration_api.sql
-- Purpose:
--   MST経営OS Muse連携API（2026-12-11）
--   - service_roleキーを使わず、専用APIキー（読み取り用 / 書き込み用の分離・失効・再発行）で認証
--   - 承認待ちキュー（下書き・変更案 -> ユーザー承認 -> 実行）
--   - すべての書き込み・ルール変更・ナレッジ追加更新の実行ログ・変更履歴
--   - 個人情報はフェーズ1の受信トレイ・リード範囲に限定し、RPC単位でテーブル・カラムを厳格制限
-- ==============================================================================

BEGIN;

-- 1. APIキー管理テーブル（平文は保存せずSHA-256ハッシュのみ保持、read / write 完全分離）
CREATE TABLE IF NOT EXISTS public.muse_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('read', 'write')),
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  replaced_by_id uuid REFERENCES public.muse_api_keys(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_muse_api_keys_owner_scope
  ON public.muse_api_keys(owner_id, scope, created_at DESC);

-- 2. 承認待ちキュー（下書き・変更案 → 承認 → 実行）
CREATE TABLE IF NOT EXISTS public.muse_approval_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (
    action_type IN (
      'inbox_reply',
      'sales_outreach',
      'automation_rule_change',
      'article_publish',
      'knowledge_create',
      'knowledge_update'
    )
  ),
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  target_ref jsonb NOT NULL DEFAULT '{}'::jsonb,
  draft_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'executing', 'executed', 'failed')
  ),
  requested_by text NOT NULL DEFAULT 'Muse',
  requested_key_id uuid REFERENCES public.muse_api_keys(id) ON DELETE SET NULL,
  resolution_note text,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  rejected_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  rejected_at timestamptz,
  executed_at timestamptz,
  execution_result jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_muse_approval_queue_owner_status
  ON public.muse_approval_queue(owner_id, status, created_at DESC);

-- 3. 実行・監査ログ（誰が・いつ・何を）
CREATE TABLE IF NOT EXISTS public.muse_execution_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  queue_item_id uuid REFERENCES public.muse_approval_queue(id) ON DELETE SET NULL,
  actor text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('muse_api', 'user', 'system')),
  action_type text NOT NULL,
  operation text NOT NULL,
  target_summary text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_muse_execution_logs_owner_created
  ON public.muse_execution_logs(owner_id, created_at DESC);

-- 4. 自動送信ルール変更履歴
CREATE TABLE IF NOT EXISTS public.muse_rule_change_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  queue_item_id uuid REFERENCES public.muse_approval_queue(id) ON DELETE SET NULL,
  rule_source text NOT NULL CHECK (rule_source IN ('marketing_automation_scenarios', 'mst_ai_automation_rules', 'line_auto_reply_rules')),
  rule_id text NOT NULL,
  rule_name text NOT NULL,
  change_type text NOT NULL CHECK (change_type IN ('create', 'update', 'toggle', 'delete')),
  before_state jsonb,
  after_state jsonb,
  applied_by text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_muse_rule_change_history_owner_applied
  ON public.muse_rule_change_history(owner_id, applied_at DESC);

-- 5. 社内ナレッジ追加・更新履歴
CREATE TABLE IF NOT EXISTS public.muse_knowledge_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  queue_item_id uuid REFERENCES public.muse_approval_queue(id) ON DELETE SET NULL,
  knowledge_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('create', 'update')),
  before_state jsonb,
  after_state jsonb NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_muse_knowledge_history_owner_changed
  ON public.muse_knowledge_history(owner_id, changed_at DESC);

-- RLS 有効化・anon完全遮断・authenticatedオーナー限定
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'muse_api_keys',
    'muse_approval_queue',
    'muse_execution_logs',
    'muse_rule_change_history',
    'muse_knowledge_history'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Owners manage ' || tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id)',
      'Owners manage ' || tbl,
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', tbl);
  END LOOP;
END $$;

-- ==============================================================================
-- 内部APIキー検証ヘルパー（読み取り用・書き込み用を厳格分離）
-- ==============================================================================
CREATE OR REPLACE FUNCTION public._muse_resolve_api_key(
  p_key_hash text,
  p_required_scope text
)
RETURNS TABLE(key_id uuid, owner_id uuid, key_name text, scope text, key_prefix text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.muse_api_keys%ROWTYPE;
BEGIN
  IF p_key_hash IS NULL OR length(trim(p_key_hash)) < 32 THEN
    RAISE EXCEPTION 'MUSE_UNAUTHORIZED: APIキーが指定されていません';
  END IF;

  SELECT * INTO v_row
  FROM public.muse_api_keys
  WHERE key_hash = trim(p_key_hash)
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_UNAUTHORIZED: 無効なAPIキーです';
  END IF;

  IF v_row.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'MUSE_UNAUTHORIZED: このAPIキーは失効しています';
  END IF;

  IF p_required_scope IS NOT NULL AND v_row.scope <> p_required_scope THEN
    RAISE EXCEPTION 'MUSE_FORBIDDEN: この操作には % 用APIキーが必要です（現在のキー: % 用）', p_required_scope, v_row.scope;
  END IF;

  UPDATE public.muse_api_keys
  SET last_used_at = now()
  WHERE id = v_row.id;

  RETURN QUERY SELECT v_row.id, v_row.owner_id, v_row.name, v_row.scope, v_row.key_prefix;
END;
$$;

REVOKE ALL ON FUNCTION public._muse_resolve_api_key(text, text) FROM PUBLIC, anon, authenticated;

-- ==============================================================================
-- フェーズ1：読み取りRPC（readスコープキー必須・必要最小限テーブルのみ参照）
-- ==============================================================================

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
    'id', d.id,
    'proposal_plan_name', d.proposal_plan_name,
    'total_amount', d.total_amount,
    'proposal_status', d.proposal_status,
    'status', d.status
  )), '[]'::jsonb)
  INTO v_deals
  FROM public.deals d;

  SELECT count(*) INTO v_leads_count FROM public.leads;
  SELECT count(*) INTO v_customers_count FROM public.customers;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', COALESCE(inv.legacy_id, inv.id::text),
    'status', inv.status,
    'amount', inv.amount,
    'tax_amount', inv.tax_amount,
    'issue_date', inv.issue_date,
    'due_date', inv.due_date,
    'paid_at', inv.paid_at
  )), '[]'::jsonb)
  INTO v_invoices
  FROM public.customer_invoices inv
  WHERE inv.owner_id = v_key.owner_id;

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

  SELECT COALESCE(jsonb_agg(m), '[]'::jsonb)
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

  SELECT COALESCE(jsonb_agg(em), '[]'::jsonb)
  INTO v_email_unread
  FROM (
    SELECT id, from_email, subject, received_at, is_read
    FROM public.email_inbox_messages
    WHERE owner_id = v_key.owner_id
      AND is_read = false
    ORDER BY received_at DESC
    LIMIT 200
  ) em;

  SELECT COALESCE(jsonb_agg(sub), '[]'::jsonb)
  INTO v_forms_received
  FROM (
    SELECT s.id, s.respondent_name, s.respondent_email, s.respondent_company_name, s.submitted_at, f.name AS form_name
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.status = 'received'
    ORDER BY s.submitted_at ASC
    LIMIT 200
  ) sub;

  SELECT ac.reason INTO v_dismissed_raw
  FROM public.automation_controls ac
  WHERE ac.id = 'line_awaiting_dismissed_' || v_key.owner_id::text
     OR ac.target = 'line_awaiting_dismissed_' || v_key.owner_id::text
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

REVOKE ALL ON FUNCTION public.muse_api_get_summary(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_summary(text) TO anon, authenticated;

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
    SELECT id, from_email, to_emails, subject, text_body, html_body, received_at, is_read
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
           s.respondent_company_name, s.answers, s.submitted_at, s.status, f.name AS form_name, f.form_type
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
  v_email_row record;
  v_form_row record;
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
    SELECT id, from_email, to_emails, subject, text_body, html_body, received_at, is_read
    INTO v_email_row
    FROM public.email_inbox_messages
    WHERE id::text = v_thread_id
      AND owner_id = v_key.owner_id
    LIMIT 1;

    IF NOT FOUND THEN
      -- from_email 直接指定にも対応
      SELECT COALESCE(jsonb_agg(item ORDER BY item->>'timestamp' ASC), '[]'::jsonb)
      INTO v_messages
      FROM (
        SELECT jsonb_build_object(
          'id', em.id,
          'direction', 'inbound',
          'sender', em.from_email,
          'subject', em.subject,
          'body', COALESCE(em.text_body, em.html_body, ''),
          'is_read', em.is_read,
          'timestamp', em.received_at
        ) AS item
        FROM public.email_inbox_messages em
        WHERE em.owner_id = v_key.owner_id
          AND lower(em.from_email) = lower(v_thread_id)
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
          AND lower(ob.recipient_address) = lower(v_thread_id)
      ) t;

      RETURN jsonb_build_object(
        'channel', 'email',
        'thread_id', v_thread_id,
        'messages', v_messages
      );
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'timestamp' ASC), '[]'::jsonb)
    INTO v_messages
    FROM (
      SELECT jsonb_build_object(
        'id', em.id,
        'direction', 'inbound',
        'sender', em.from_email,
        'subject', em.subject,
        'body', COALESCE(em.text_body, em.html_body, ''),
        'is_read', em.is_read,
        'timestamp', em.received_at
      ) AS item
      FROM public.email_inbox_messages em
      WHERE em.owner_id = v_key.owner_id
        AND lower(em.from_email) = lower(v_email_row.from_email)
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
        AND lower(ob.recipient_address) = lower(v_email_row.from_email)
    ) t;

    SELECT jsonb_build_object(
      'id', c.id,
      'full_name', c.full_name,
      'email', c.email,
      'company_id', c.company_id
    ) INTO v_contact
    FROM public.contacts c
    WHERE lower(c.email) = lower(v_email_row.from_email)
    LIMIT 1;

    RETURN jsonb_build_object(
      'channel', 'email',
      'thread_id', v_thread_id,
      'anchor', to_jsonb(v_email_row),
      'contact', v_contact,
      'messages', v_messages
    );
  ELSIF v_channel = 'forms' THEN
    SELECT s.id, s.form_id, s.contact_id, s.company_id, s.lead_id, s.respondent_name, s.respondent_email,
           s.respondent_company_name, s.answers, s.submitted_at, s.status, s.reviewer_memo,
           f.name AS form_name, f.form_type
    INTO v_form_row
    FROM public.diagnosis_submissions s
    LEFT JOIN public.diagnosis_forms f ON f.id = s.form_id
    WHERE s.id::text = v_thread_id
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('channel', 'forms', 'thread_id', v_thread_id, 'messages', '[]'::jsonb);
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'timestamp' ASC), '[]'::jsonb)
    INTO v_messages
    FROM (
      SELECT jsonb_build_object(
        'id', v_form_row.id,
        'direction', 'inbound',
        'sender', COALESCE(v_form_row.respondent_name, v_form_row.respondent_email, 'フォーム回答者'),
        'subject', COALESCE(v_form_row.form_name, 'フォーム回答'),
        'answers', v_form_row.answers,
        'status', v_form_row.status,
        'timestamp', v_form_row.submitted_at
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
          (v_form_row.contact_id IS NOT NULL AND ob.recipient_contact_id = v_form_row.contact_id)
          OR (v_form_row.respondent_email IS NOT NULL AND lower(ob.recipient_address) = lower(v_form_row.respondent_email))
        )
    ) t;

    RETURN jsonb_build_object(
      'channel', 'forms',
      'thread_id', v_thread_id,
      'submission', to_jsonb(v_form_row),
      'messages', v_messages
    );
  ELSE
    RAISE EXCEPTION 'MUSE_BAD_REQUEST: 未対応のチャネルです (%)', p_channel;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_inbox_thread(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_inbox_thread(text, text, text) TO anon, authenticated;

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

  SELECT COALESCE(jsonb_agg(l), '[]'::jsonb)
  INTO v_leads
  FROM (
    SELECT id, company_id, contact_id, line_user_id, source, service_type, inquiry_type,
           status, priority_channel, meeting_date, next_action_at, created_at, updated_at
    FROM public.leads
    ORDER BY created_at DESC
    LIMIT v_lim
  ) l;

  SELECT COALESCE(jsonb_agg(p), '[]'::jsonb)
  INTO v_prospects
  FROM (
    SELECT id, company_id, source, approach_method, status, email, opted_out, contact_person,
           target_flag, last_contacted_at, ai_reason, created_at, updated_at
    FROM public.prospects
    ORDER BY created_at DESC
    LIMIT v_lim
  ) p;

  SELECT COALESCE(jsonb_agg(d), '[]'::jsonb)
  INTO v_deals
  FROM (
    SELECT id, company_id, lead_id, product_id, proposal_plan_name,
           total_amount, proposal_status, status, proposal_date,
           meeting_date, next_followup_at, created_at, updated_at
    FROM public.deals
    ORDER BY created_at DESC
    LIMIT v_lim
  ) d;

  -- リード・開拓の社名解決に限定した最小カラム
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'company_name', c.company_name,
    'industry', c.industry,
    'status', c.status
  )), '[]'::jsonb)
  INTO v_companies
  FROM public.companies c;

  -- リード・開拓・受信トレイ範囲の連絡先最小カラム
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ct.id,
    'company_id', ct.company_id,
    'full_name', ct.full_name,
    'email', ct.email,
    'line_user_id', ct.line_user_id,
    'email_consent_status', ct.email_consent_status,
    'source', ct.source
  )), '[]'::jsonb)
  INTO v_contacts
  FROM public.contacts ct;

  SELECT COALESCE(jsonb_agg(ob), '[]'::jsonb)
  INTO v_outbox
  FROM (
    SELECT id, recipient_contact_id, channel, source_type, recipient_address,
           subject, status, sent_at, created_at
    FROM public.communication_outbox
    WHERE owner_id = v_key.owner_id
    ORDER BY created_at DESC
    LIMIT 200
  ) ob;

  SELECT COALESCE(jsonb_agg(j), '[]'::jsonb)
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

REVOKE ALL ON FUNCTION public.muse_api_get_sales_data(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_sales_data(text, integer) TO anon, authenticated;

-- 5. 自動送信ルール一覧・変更履歴取得
CREATE OR REPLACE FUNCTION public.muse_api_get_rules(p_key_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_scenarios jsonb;
  v_ai_rules jsonb;
  v_line_rules jsonb;
  v_history jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'scenario_id', s.scenario_id,
    'config', s.config,
    'updated_at', s.updated_at
  ) ORDER BY s.updated_at DESC), '[]'::jsonb)
  INTO v_scenarios
  FROM public.marketing_automation_scenarios s
  WHERE s.owner_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'trigger_event', r.trigger_event,
    'is_enabled', r.is_enabled,
    'ai_mode', r.ai_mode,
    'approval_policy', r.approval_policy,
    'task_due_in_days', r.task_due_in_days,
    'updated_at', r.updated_at,
    'payload', r.payload
  ) ORDER BY r.updated_at DESC), '[]'::jsonb)
  INTO v_ai_rules
  FROM public.mst_ai_automation_rules r
  WHERE r.user_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', lr.id,
    'name', lr.name,
    'match_mode', lr.match_mode,
    'match_text', lr.match_text,
    'reply_text', lr.reply_text,
    'reply_type', lr.reply_type,
    'priority', lr.priority,
    'enabled', lr.enabled,
    'updated_at', lr.updated_at
  ) ORDER BY lr.priority ASC), '[]'::jsonb)
  INTO v_line_rules
  FROM public.line_auto_reply_rules lr
  WHERE lr.owner_id = v_key.owner_id;

  SELECT COALESCE(jsonb_agg(h), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT id, queue_item_id, rule_source, rule_id, rule_name, change_type,
           before_state, after_state, applied_by, applied_at
    FROM public.muse_rule_change_history
    WHERE owner_id = v_key.owner_id
    ORDER BY applied_at DESC
    LIMIT 50
  ) h;

  RETURN jsonb_build_object(
    'marketing_automation_scenarios', v_scenarios,
    'ai_automation_rules', v_ai_rules,
    'line_auto_reply_rules', v_line_rules,
    'change_history', v_history
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_rules(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_rules(text) TO anon, authenticated;

-- 6. 社内ナレッジ読み取り（検索・一覧・本文取得・変更履歴）
CREATE OR REPLACE FUNCTION public.muse_api_get_knowledge(
  p_key_hash text,
  p_query text DEFAULT '',
  p_category text DEFAULT 'all',
  p_id text DEFAULT NULL,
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
  v_q text := lower(trim(COALESCE(p_query, '')));
  v_cat text := trim(COALESCE(p_category, 'all'));
  v_items jsonb;
  v_history jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  IF p_id IS NOT NULL AND trim(p_id) <> '' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', k.id,
      'title', k.title,
      'category', k.category,
      'content', k.content,
      'tags', k.tags,
      'created_at', k.created_at,
      'updated_at', k.updated_at,
      'payload', k.payload
    )), '[]'::jsonb)
    INTO v_items
    FROM public.mst_ai_knowledge_items k
    WHERE k.user_id = v_key.owner_id
      AND k.id = trim(p_id);

    SELECT COALESCE(jsonb_agg(h), '[]'::jsonb)
    INTO v_history
    FROM (
      SELECT id, queue_item_id, knowledge_id, operation, before_state, after_state, changed_by, changed_at
      FROM public.muse_knowledge_history
      WHERE owner_id = v_key.owner_id
        AND knowledge_id = trim(p_id)
      ORDER BY changed_at DESC
      LIMIT 30
    ) h;

    RETURN jsonb_build_object('items', v_items, 'history', v_history);
  END IF;

  SELECT COALESCE(jsonb_agg(item), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT k.id, k.title, k.category, k.content, k.tags, k.created_at, k.updated_at
    FROM public.mst_ai_knowledge_items k
    WHERE k.user_id = v_key.owner_id
      AND (v_cat = '' OR v_cat = 'all' OR k.category = v_cat)
      AND (
        v_q = ''
        OR lower(k.title) LIKE '%' || v_q || '%'
        OR lower(k.content) LIKE '%' || v_q || '%'
        OR lower(k.tags::text) LIKE '%' || v_q || '%'
      )
    ORDER BY k.updated_at DESC
    LIMIT v_lim
  ) item;

  SELECT COALESCE(jsonb_agg(h), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT id, queue_item_id, knowledge_id, operation, before_state, after_state, changed_by, changed_at
    FROM public.muse_knowledge_history
    WHERE owner_id = v_key.owner_id
    ORDER BY changed_at DESC
    LIMIT 30
  ) h;

  RETURN jsonb_build_object('items', v_items, 'history', v_history);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_knowledge(text, text, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_knowledge(text, text, text, text, integer) TO anon, authenticated;

-- 7. キュー・実行ログ読み取り
CREATE OR REPLACE FUNCTION public.muse_api_get_queue(
  p_key_hash text,
  p_status text DEFAULT 'all',
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key record;
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_status text := trim(COALESCE(p_status, 'all'));
  v_items jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(q), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT id, action_type, title, summary, target_ref, draft_payload, status,
           requested_by, resolution_note, approved_at, rejected_at, executed_at,
           execution_result, error_message, created_at, updated_at
    FROM public.muse_approval_queue
    WHERE owner_id = v_key.owner_id
      AND (v_status = '' OR v_status = 'all' OR status = v_status)
    ORDER BY created_at DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_queue(text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_queue(text, text, integer) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.muse_api_get_logs(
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
  v_logs jsonb;
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'read');

  SELECT COALESCE(jsonb_agg(l), '[]'::jsonb)
  INTO v_logs
  FROM (
    SELECT id, queue_item_id, actor, actor_type, action_type, operation, target_summary, details, created_at
    FROM public.muse_execution_logs
    WHERE owner_id = v_key.owner_id
    ORDER BY created_at DESC
    LIMIT v_lim
  ) l;

  RETURN jsonb_build_object('logs', v_logs);
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_get_logs(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_get_logs(text, integer) TO anon, authenticated;

-- ==============================================================================
-- フェーズ2：書き込みRPC（writeスコープキー必須・下書きキュー作成 + 承認済みのみ実行）
-- ==============================================================================

-- 1. 下書き・変更案の作成（承認待ちキューに積むだけで、実データへの適用・送信は一切行わない）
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

-- 2. 承認済みアイテムの実行クレーム（approved 以外は絶対拒否）
CREATE OR REPLACE FUNCTION public.muse_api_claim_approved(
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
BEGIN
  SELECT * INTO v_key FROM public._muse_resolve_api_key(p_key_hash, 'write');

  SELECT * INTO v_row
  FROM public.muse_approval_queue
  WHERE id = p_queue_id AND owner_id = v_key.owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MUSE_NOT_FOUND: 対象の承認キューアイテムが見つかりません';
  END IF;

  IF v_row.status <> 'approved' THEN
    RAISE EXCEPTION 'MUSE_NOT_APPROVED: 承認されていないアイテムは実行できません（現在の状態: %）', v_row.status;
  END IF;

  UPDATE public.muse_approval_queue
  SET status = 'executing',
      updated_at = now()
  WHERE id = v_row.id;

  SELECT * INTO v_row FROM public.muse_approval_queue WHERE id = p_queue_id;
  RETURN jsonb_build_object(
    'queue_item', to_jsonb(v_row),
    'actor', format('Muse (%s: %s)', v_key.key_name, v_key.key_prefix),
    'owner_id', v_key.owner_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_claim_approved(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_claim_approved(text, uuid) TO anon, authenticated;

-- 3. 実行完了・DB反映・実行ログ・履歴記録（writeキー または 承認ユーザー実行用）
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
  -- knowledge vars
  v_k_id text;
  v_k_title text;
  v_k_cat text;
  v_k_content text;
  v_k_tags jsonb;
  v_k_before jsonb;
  v_k_after jsonb;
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

  -- アクション別DB適用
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
    v_article_status := CASE
      WHEN COALESCE(v_payload->>'publishAction', 'draft') = 'publish' THEN 'published'
      WHEN COALESCE(v_payload->>'publishAction', 'draft') = 'schedule' THEN 'scheduled'
      ELSE 'draft'
    END;

    INSERT INTO public.mst_ai_acquisition_records (
      user_id, id, record_type, title, status, payload, created_at, updated_at
    ) VALUES (
      v_owner_id,
      v_article_id,
      'article',
      COALESCE(NULLIF(v_payload->>'title', ''), v_row.title),
      v_article_status,
      jsonb_build_object(
        'id', v_article_id,
        'title', COALESCE(NULLIF(v_payload->>'title', ''), v_row.title),
        'content', COALESCE(v_payload->>'content', ''),
        'category', COALESCE(v_payload->>'category', '業務改善コラム'),
        'slug', COALESCE(v_payload->>'slug', ''),
        'excerpt', COALESCE(v_payload->>'excerpt', ''),
        'tags', COALESCE(v_payload->'tags', '[]'::jsonb),
        'scheduledAt', v_payload->>'scheduledAt',
        'publishedAt', CASE WHEN v_article_status = 'published' THEN now()::text ELSE NULL END,
        'source', 'muse'
      ),
      now(),
      now()
    )
    ON CONFLICT (user_id, id) DO UPDATE SET
      title = EXCLUDED.title,
      status = EXCLUDED.status,
      payload = public.mst_ai_acquisition_records.payload || EXCLUDED.payload,
      updated_at = now();

    v_result := v_result || jsonb_build_object('articleId', v_article_id, 'articleStatus', v_article_status);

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

-- 4. 外部送信（返信・営業アプローチ）の実行前検証・送信先解決（writeキー または 承認ユーザー用）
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

  RETURN jsonb_build_object(
    'queue_item', to_jsonb(v_row),
    'kill_switch_paused', COALESCE(v_kill_paused, false),
    'kill_switch_reason', COALESCE(v_kill_reason, ''),
    'email_settings', v_email_settings,
    'recipients', v_recipients
  );
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_prepare_send_execution(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_prepare_send_execution(text, uuid) TO anon, authenticated;

-- 5. 外部送信実績の記録（communication_outbox / line_inbox_messages / prospects.last_contacted_at）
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
  p_prospect_id text DEFAULT NULL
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
    recipient_address, subject, body_text, status, provider_message_id,
    sent_at, consent_basis, consent_confirmed_at, created_at, updated_at
  ) VALUES (
    v_owner_id,
    p_contact_id,
    p_channel,
    COALESCE(NULLIF(p_source_type, ''), 'muse_approved_send'),
    p_recipient_address,
    p_subject,
    p_body_text,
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
    WHERE id::text = trim(p_prospect_id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.muse_api_record_send_artifacts(text, text, uuid, uuid, text, text, text, text, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
