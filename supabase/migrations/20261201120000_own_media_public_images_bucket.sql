-- ==============================================================================
-- オウンドメディア記事アイキャッチ用の公開画像バケット（mst-own-media-images）
-- 公式HP（https://corp.mstcorp.info）の匿名閲覧者からも画像を表示できるよう public = true とする。
-- ==============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'mst-own-media-images',
  'mst-own-media-images',
  true,
  10485760, -- 10MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

-- 公式HPの閲覧者（anon含む）による公開読み取りを許可
DROP POLICY IF EXISTS "Public own media images are readable by anyone" ON storage.objects;
CREATE POLICY "Public own media images are readable by anyone"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'mst-own-media-images');

-- 認証済みユーザーは自身のフォルダ（{auth.uid()}/...）のみアップロード・更新・削除可能
DROP POLICY IF EXISTS "Users manage own article images insert" ON storage.objects;
CREATE POLICY "Users manage own article images insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'mst-own-media-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users manage own article images update" ON storage.objects;
CREATE POLICY "Users manage own article images update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'mst-own-media-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'mst-own-media-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users manage own article images delete" ON storage.objects;
CREATE POLICY "Users manage own article images delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'mst-own-media-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
