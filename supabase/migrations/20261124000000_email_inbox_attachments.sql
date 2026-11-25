-- 受信メールの添付ファイル・インライン画像メタデータ保存および専用バケット作成
ALTER TABLE public.email_inbox_messages
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.email_inbox_messages.attachments IS '受信メールの添付ファイル・インライン画像のメタデータ配列';

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('mst-email-attachments', 'mst-email-attachments', false, 20971520)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 20971520;

DROP POLICY IF EXISTS "Users read own email inbox attachments" ON storage.objects;
CREATE POLICY "Users read own email inbox attachments"
  ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'mst-email-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users delete own email inbox attachments" ON storage.objects;
CREATE POLICY "Users delete own email inbox attachments"
  ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'mst-email-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

NOTIFY pgrst, 'reload schema';
