-- ==============================================================================
-- Migration: 20261201100000_materials_storage_and_table.sql
-- Purpose:
--   1. Create dedicated public.materials table for 資料・成果物保管庫 metadata
--   2. Create private Storage bucket 'library-materials' (50MB max, public=false)
--      (Preserves existing public 'materials' bucket used by HP public_materials)
--   3. Configure authenticated-only shared RLS policies & revoke anon access
-- ==============================================================================

BEGIN;

-- 1. public.materials テーブル
CREATE TABLE IF NOT EXISTS public.materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  title text NOT NULL,
  file_name text,
  storage_path text,
  file_size bigint,
  mime_type text,
  category text NOT NULL CHECK (
    category IN ('draft', 'website', 'landing_page', 'image', 'video', 'document', 'other')
  ),
  product_id text REFERENCES public.products(id) ON DELETE SET NULL,
  notes text NOT NULL DEFAULT '',
  item_type text NOT NULL CHECK (item_type IN ('file', 'link')),
  external_url text,
  status text NOT NULL DEFAULT 'published' CHECK (
    status IN ('draft', 'review', 'approved', 'published', 'archived')
  ),
  strategy_record_id text,
  tool_record_id text,
  legacy_local_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT materials_item_type_location_check CHECK (
    (item_type = 'file' AND storage_path IS NOT NULL AND external_url IS NULL)
    OR (item_type = 'link' AND external_url IS NOT NULL AND storage_path IS NULL)
  )
);

-- インデックス
CREATE INDEX IF NOT EXISTS idx_materials_updated_at
  ON public.materials(updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_materials_category
  ON public.materials(category);

CREATE INDEX IF NOT EXISTS idx_materials_product_id
  ON public.materials(product_id);

CREATE INDEX IF NOT EXISTS idx_materials_links
  ON public.materials(strategy_record_id, tool_record_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_materials_legacy_local_id
  ON public.materials(legacy_local_id)
  WHERE legacy_local_id IS NOT NULL;

-- updated_at 自動更新トリガー
CREATE OR REPLACE FUNCTION public.touch_materials_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_materials_updated_at ON public.materials;
CREATE TRIGGER trg_materials_updated_at
  BEFORE UPDATE ON public.materials
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_materials_updated_at();

-- RLS設定（ログイン済み社内メンバー全員で共有、anonは完全遮断）
ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.materials FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.materials TO authenticated;

DROP POLICY IF EXISTS "Allow authenticated select materials" ON public.materials;
CREATE POLICY "Allow authenticated select materials"
  ON public.materials FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Allow authenticated insert materials" ON public.materials;
CREATE POLICY "Allow authenticated insert materials"
  ON public.materials FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated update materials" ON public.materials;
CREATE POLICY "Allow authenticated update materials"
  ON public.materials FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated delete materials" ON public.materials;
CREATE POLICY "Allow authenticated delete materials"
  ON public.materials FOR DELETE TO authenticated USING (true);

-- 2. 非公開Storageバケット 'library-materials'（最大50MB）
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('library-materials', 'library-materials', false, 52428800)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 52428800;

-- Storage RLS（authenticated のみ読み書き削除可能・public/anon不可）
DROP POLICY IF EXISTS "Allow authenticated select library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated select library-materials"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'library-materials');

DROP POLICY IF EXISTS "Allow authenticated insert library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated insert library-materials"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'library-materials');

DROP POLICY IF EXISTS "Allow authenticated update library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated update library-materials"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'library-materials')
  WITH CHECK (bucket_id = 'library-materials');

DROP POLICY IF EXISTS "Allow authenticated delete library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated delete library-materials"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'library-materials');

COMMENT ON TABLE public.materials IS '資料・成果物保管庫メタデータ（社内authenticatedメンバー共有・非公開Storage連携）';

NOTIFY pgrst, 'reload schema';

COMMIT;
