-- ==============================================================================
-- Migration: 20261201110000_rls_audit_remove_public_policies.sql
-- Purpose:
--   1. Remove lingering {public} and {anon} RLS policies across CRM / OS tables
--   2. Recreate explicit TO authenticated policies (SELECT/INSERT/UPDATE/DELETE)
--   3. Revoke excessive anon privileges & clean_dummy_crm_data RPC access (if present)
--   4. Preserve intentional HP public content read (mst_ai_acquisition_records)
--      and HP public PDF download bucket ('materials') without {public} role ambiguity
--   ※ Non-destructive: does NOT modify or delete any table rows.
-- ==============================================================================

BEGIN;

-- 1. anon の過剰なテーブル・シーケンス権限を剥奪（HP公開記事/商品 SELECT のみ維持）
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

DO $$
BEGIN
  IF to_regclass('public.mst_ai_acquisition_records') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.mst_ai_acquisition_records TO anon';
  END IF;
END $$;

-- SECURITY DEFINER の全件削除RPCが存在する場合のみ、public / anon 実行権限を剥奪
DO $$
BEGIN
  IF to_regprocedure('public.clean_dummy_crm_data(boolean)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.clean_dummy_crm_data(boolean) FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON FUNCTION public.clean_dummy_crm_data(boolean) FROM anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.clean_dummy_crm_data(boolean) TO authenticated';
  END IF;
END $$;

-- 2. CRM 13テーブル + automation_controls + prospect_import_batches のポリシー統一
DO $$
DECLARE
  tbl text;
  pol record;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'companies',
    'prospects',
    'leads',
    'products',
    'deals',
    'customers',
    'contacts',
    'customer_contracts',
    'customer_invoices',
    'customer_documents',
    'customer_service_engagements',
    'diagnoses',
    'communication_outbox',
    'automation_controls',
    'prospect_import_batches'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);

    -- public / anon を含む古いポリシー（接続テスト用等も含む）をすべて削除
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = tbl
        AND (roles::text[] && ARRAY['public', 'anon'])
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
    END LOOP;

    -- authenticated 向けの4操作ポリシーを整備
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Allow authenticated read ' || tbl, tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', 'Allow authenticated read ' || tbl, tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Allow authenticated insert ' || tbl, tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (true)', 'Allow authenticated insert ' || tbl, tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Allow authenticated update ' || tbl, tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (true) WITH CHECK (true)', 'Allow authenticated update ' || tbl, tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Allow authenticated delete ' || tbl, tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (true)', 'Allow authenticated delete ' || tbl, tbl);

    IF tbl <> 'diagnoses' THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);
    END IF;
  END LOOP;

  IF to_regclass('public.diagnoses') IS NOT NULL THEN
    EXECUTE 'GRANT DELETE ON TABLE public.diagnoses TO authenticated';
  END IF;
END $$;

-- 3. 所有者限定テーブルの {public} 表記を TO authenticated に明記修正（存在テーブルのみ安全に適用）
DO $$
BEGIN
  IF to_regclass('public.proposal_plan_templates') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners manage proposal plan templates" ON public.proposal_plan_templates';
    EXECUTE 'CREATE POLICY "Owners manage proposal plan templates" ON public.proposal_plan_templates FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid())';
  END IF;

  IF to_regclass('public.email_channel_integrations') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners manage email channel integration" ON public.email_channel_integrations';
    EXECUTE 'CREATE POLICY "Owners manage email channel integration" ON public.email_channel_integrations FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id)';
  END IF;

  IF to_regclass('public.email_inbox_messages') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners manage email inbox messages" ON public.email_inbox_messages';
    EXECUTE 'CREATE POLICY "Owners manage email inbox messages" ON public.email_inbox_messages FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id)';
  END IF;

  IF to_regclass('public.marketing_automation_scenarios') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners manage marketing scenarios" ON public.marketing_automation_scenarios';
    EXECUTE 'CREATE POLICY "Owners manage marketing scenarios" ON public.marketing_automation_scenarios FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id)';
  END IF;

  IF to_regclass('public.marketing_automation_jobs') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "temp_block_all" ON public.marketing_automation_jobs';

    EXECUTE 'DROP POLICY IF EXISTS "Owners read marketing automation jobs" ON public.marketing_automation_jobs';
    EXECUTE 'CREATE POLICY "Owners read marketing automation jobs" ON public.marketing_automation_jobs FOR SELECT TO authenticated USING (auth.uid() = owner_id)';

    EXECUTE 'DROP POLICY IF EXISTS "Owners enqueue marketing automation jobs" ON public.marketing_automation_jobs';
    EXECUTE 'CREATE POLICY "Owners enqueue marketing automation jobs" ON public.marketing_automation_jobs FOR INSERT TO authenticated WITH CHECK (auth.uid() = owner_id)';
  END IF;

  IF to_regclass('public.mst_ai_acquisition_records') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Allow anon read published articles" ON public.mst_ai_acquisition_records';
  END IF;

  IF to_regclass('public.email_blocklist') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Owners manage their email blocklist" ON public.email_blocklist';
    EXECUTE 'CREATE POLICY "Owners manage their email blocklist" ON public.email_blocklist FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id)';
  END IF;
END $$;

-- 4. HP公開PDFバケット ('materials') の読み取りを TO public から TO anon, authenticated に明確化し、古い重複 {public} ポリシーを削除
DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS "materials_bucket_public_read" ON storage.objects';
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'materials') THEN
    EXECUTE 'DROP POLICY IF EXISTS "Public materials are readable by anyone" ON storage.objects';
    EXECUTE 'CREATE POLICY "Public materials are readable by anyone" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = ''materials'')';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
