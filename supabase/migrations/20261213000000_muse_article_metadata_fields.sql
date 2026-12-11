-- ==============================================================================
-- Migration: 20261213000000_muse_article_metadata_fields.sql
-- Purpose:
--   1. Muse連携API (POST /api/muse/drafts/article → 承認実行) で
--      metaTitle / metaDescription(excerpt兼用) / keyword(keywords) /
--      relatedServiceName・relatedServiceHref(productId) /
--      heroImage・thumbnailUrl(eyecatchImage) / videoUrl / outline / body・content /
--      mediaId / publishStatus / publishedUrl / publishedDate を
--      mst_ai_acquisition_records へ完全同期する。
--   2. 既存のMuse経由記事（例: ogaki-business-succession-systematization）について、
--      OS編集画面で「公開中」「メディア設定済み」「本文あり」として正しく表示・編集できるよう
--      冪等にバックフィルする。
-- ==============================================================================

BEGIN;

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

-- 2. 既存記事レコードの同期（Muse連携API経由で作成・公開された記事を含む）
--    - status: 'published' -> '公開', 'draft' -> '下書き'
--    - payload.body / payload.content を相互補完
--    - payload.mediaId 未設定時は 'mst_official_corporate_hp' を補完
--    - payload.publishStatus / payload.publishedUrl / payload.publishedDate を補完
UPDATE public.mst_ai_acquisition_records AS a
SET
  status = CASE
    WHEN a.status IN ('published', '公開済み') THEN '公開'
    WHEN a.status = 'draft' THEN '下書き'
    ELSE a.status
  END,
  payload = a.payload || jsonb_build_object(
    'body', COALESCE(NULLIF(a.payload->>'body', ''), NULLIF(a.payload->>'content', ''), ''),
    'content', COALESCE(NULLIF(a.payload->>'content', ''), NULLIF(a.payload->>'body', ''), ''),
    'mediaId', COALESCE(NULLIF(a.payload->>'mediaId', ''), 'mst_official_corporate_hp'),
    'metaDescription', COALESCE(NULLIF(a.payload->>'metaDescription', ''), NULLIF(a.payload->>'excerpt', ''), ''),
    'excerpt', COALESCE(NULLIF(a.payload->>'excerpt', ''), NULLIF(a.payload->>'metaDescription', ''), ''),
    'publishStatus', CASE
      WHEN COALESCE(NULLIF(a.status, ''), a.payload->>'publishStatus', '') IN ('公開', 'published', '公開済み') THEN '公開'
      WHEN COALESCE(NULLIF(a.status, ''), a.payload->>'publishStatus', '') IN ('scheduled', '予約') THEN '予約'
      ELSE COALESCE(NULLIF(a.payload->>'publishStatus', ''), '下書き')
    END,
    'publishedDate', CASE
      WHEN COALESCE(NULLIF(a.status, ''), a.payload->>'publishStatus', '') IN ('公開', 'published', '公開済み') THEN
        COALESCE(
          NULLIF(a.payload->>'publishedDate', ''),
          to_char(COALESCE(NULLIF(a.payload->>'publishedAt', '')::timestamptz, a.created_at) AT TIME ZONE 'Asia/Tokyo', 'YYYY.MM.DD')
        )
      ELSE COALESCE(a.payload->>'publishedDate', '')
    END,
    'publishedUrl', CASE
      WHEN COALESCE(NULLIF(a.status, ''), a.payload->>'publishStatus', '') IN ('公開', 'published', '公開済み') THEN
        COALESCE(
          NULLIF(a.payload->>'publishedUrl', ''),
          COALESCE(
            (
              SELECT regexp_replace(
                COALESCE(
                  NULLIF(m.payload->>'mediaUrl', ''),
                  CASE WHEN NULLIF(m.payload->>'url', '') IS NOT NULL THEN regexp_replace(m.payload->>'url', '/+$', '') || '/media' ELSE NULL END,
                  'https://corp.mstcorp.info/media'
                ),
                '/+$',
                ''
              )
              FROM public.mst_ai_acquisition_records m
              WHERE m.user_id = a.user_id
                AND m.record_type = 'media'
                AND m.id = COALESCE(NULLIF(a.payload->>'mediaId', ''), 'mst_official_corporate_hp')
              LIMIT 1
            ),
            'https://corp.mstcorp.info/media'
          ) || '/' || COALESCE(NULLIF(a.payload->>'slug', ''), regexp_replace(a.id, '^article-', '')) || '/'
        )
      ELSE COALESCE(a.payload->>'publishedUrl', '')
    END
  ),
  updated_at = now()
WHERE a.record_type = 'article'
  AND (
    a.status IN ('published', '公開済み', 'draft')
    OR COALESCE(a.payload->>'source', '') = 'muse'
    OR (COALESCE(a.payload->>'body', '') = '' AND COALESCE(a.payload->>'content', '') <> '')
    OR COALESCE(a.payload->>'mediaId', '') = ''
    OR COALESCE(a.payload->>'publishStatus', '') = ''
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
