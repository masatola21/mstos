-- 送信メールの添付ファイルメタデータ保存およびStorageアップロード権限追加
ALTER TABLE public.communication_outbox
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.communication_outbox.attachments IS '送信メールの添付ファイルメタデータ配列（filename, content_type, size, storage_path, bucket, document_id）';

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('mst-email-attachments', 'mst-email-attachments', false, 20971520)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 20971520;

DROP POLICY IF EXISTS "Users upload own email attachments" ON storage.objects;
CREATE POLICY "Users upload own email attachments"
  ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'mst-email-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users update own email attachments" ON storage.objects;
CREATE POLICY "Users update own email attachments"
  ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'mst-email-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'mst-email-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

NOTIFY pgrst, 'reload schema';
