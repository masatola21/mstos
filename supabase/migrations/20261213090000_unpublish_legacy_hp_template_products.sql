-- HP商品ページが新9点構成へ移行したため、旧構成の4テンプレート商品をOS側で非公開にする。
BEGIN;

UPDATE public.mst_ai_acquisition_records
SET
  status = '非公開',
  payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{publishStatus}', '"非公開"'::jsonb),
  updated_at = NOW()
WHERE record_type = 'product'
  AND id IN (
    'hpproduct-template-care-package-docs',
    'hpproduct-template-task-inventory-checklist',
    'hpproduct-template-profit-management-sheet',
    'hpproduct-template-ai-prompt-collection'
  );

COMMIT;
