import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUCKET_NAME,
  buildMaterialStoragePath,
  createMarketingAsset,
  dataUrlToBlob,
  deleteMarketingAsset,
  fetchMarketingAssets,
  getAssetShareUrl,
  getAssetViewUrl,
  LOCAL_STORAGE_KEY,
  mapMaterialRowToAsset,
  migrateLocalAssetsToSupabase,
  SIGNED_URL_EXPIRES_IN_SHARE,
  SIGNED_URL_EXPIRES_IN_VIEW,
  TABLE_NAME,
  validateExternalUrl,
  type MarketingAsset,
} from '../src/services/marketingAssetService.js';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

function createMockSupabase(options?: {
  failUploadForContains?: string;
  failInsertForTitleContains?: string;
  existingLegacyIds?: string[];
  initialMaterials?: any[];
}) {
  const uploadedFiles = new Map<string, { data: any; contentType?: string }>();
  const removedPaths: string[] = [];
  const insertedRows: any[] = [];
  const deletedRowIds: string[] = [];
  const signedCalls: Array<{ bucket: string; path: string; expiresIn: number }> = [];

  const materialsRows: any[] = [
    ...(options?.initialMaterials || []),
    ...(options?.existingLegacyIds || []).map((legacyId, idx) => ({
      id: `existing-uuid-${idx + 1}`,
      title: `Existing Migrated ${legacyId}`,
      category: 'document',
      item_type: 'link',
      external_url: 'https://example.com/already-migrated',
      legacy_local_id: legacyId,
      notes: '',
      status: 'published',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    })),
  ];

  const client: any = {
    storage: {
      from(bucket: string) {
        return {
          async upload(storagePath: string, fileBody: any, opts?: any) {
            if (options?.failUploadForContains && storagePath.includes(options.failUploadForContains)) {
              return { data: null, error: { message: 'simulated upload failure' } };
            }
            uploadedFiles.set(`${bucket}/${storagePath}`, { data: fileBody, contentType: opts?.contentType });
            return { data: { path: storagePath }, error: null };
          },
          async remove(paths: string[]) {
            for (const p of paths) {
              removedPaths.push(`${bucket}/${p}`);
              uploadedFiles.delete(`${bucket}/${p}`);
            }
            return { data: paths, error: null };
          },
          async createSignedUrl(storagePath: string, expiresIn: number) {
            signedCalls.push({ bucket, path: storagePath, expiresIn });
            return {
              data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${storagePath}?token=mock&exp=${expiresIn}` },
              error: null,
            };
          },
          async download() {
            return { data: null, error: { message: 'not found' } };
          },
        };
      },
    },
    from(table: string) {
      if (table === TABLE_NAME) {
        return {
          select(_cols?: string) {
            const chain: any = {
              not(_col: string, _op: string, _val: any) {
                return Promise.resolve({
                  data: materialsRows.filter((r) => r.legacy_local_id != null),
                  error: null,
                });
              },
              order() {
                return Promise.resolve({ data: [...materialsRows], error: null });
              },
            };
            return chain;
          },
          insert(row: any) {
            return {
              select() {
                return {
                  async single() {
                    if (
                      options?.failInsertForTitleContains &&
                      String(row.title || '').includes(options.failInsertForTitleContains)
                    ) {
                      return { data: null, error: { message: 'simulated db insert error' } };
                    }
                    const created = {
                      id: `mat-${insertedRows.length + 1}`,
                      created_at: row.created_at || '2026-12-01T00:00:00.000Z',
                      updated_at: row.updated_at || '2026-12-01T00:00:00.000Z',
                      ...row,
                    };
                    insertedRows.push(created);
                    materialsRows.push(created);
                    return { data: created, error: null };
                  },
                };
              },
            };
          },
          delete() {
            return {
              async eq(_col: string, val: string) {
                deletedRowIds.push(val);
                return { error: null };
              },
            };
          },
        };
      }
      // mst_marketing_assets fallback returns table-not-found style harmless empty
      return {
        select() {
          return {
            order() {
              return Promise.resolve({ data: [], error: null });
            },
          };
        },
      };
    },
  };

  return {
    client,
    uploadedFiles,
    removedPaths,
    insertedRows,
    deletedRowIds,
    signedCalls,
  };
}

describe('Materials Storage & Migration Service Tests', () => {
  it('sanitizes Japanese filenames into safe ASCII Storage paths', () => {
    const p = buildMaterialStoragePath('営業提案書（2026年最新版）★.pdf', 'uuid-123');
    assert.equal(p.startsWith('shared/uuid-123-'), true);
    assert.equal(p.endsWith('.pdf'), true);
    assert.match(p, /^shared\/uuid-123-[a-zA-Z0-9._-]+$/);
  });

  it('validates external URLs and blocks javascript/data schemes', () => {
    assert.equal(validateExternalUrl('https://drive.google.com/file/d/abc/view').ok, true);
    assert.equal(validateExternalUrl('http://example.com/guide').ok, true);
    assert.equal(validateExternalUrl('javascript:alert(1)').ok, false);
    assert.equal(validateExternalUrl('data:text/plain;base64,SGVsbG8=').ok, false);
    assert.equal(validateExternalUrl('not-a-url').ok, false);
  });

  it('decodes DataURL into a non-empty Blob preserving MIME type', () => {
    const { blob, mimeType } = dataUrlToBlob('data:application/pdf;base64,JVBERi0xLjQK');
    assert.equal(mimeType, 'application/pdf');
    assert.equal(blob.size > 0, true);
    assert.throws(() => dataUrlToBlob('invalid-data-url'));
  });

  it('maps public.materials rows cleanly to MarketingAsset', () => {
    const mapped = mapMaterialRowToAsset({
      id: 'abc-1',
      title: '会社案内PDF',
      file_name: '会社案内.pdf',
      storage_path: 'shared/u1-file.pdf',
      file_size: 204800,
      mime_type: 'application/pdf',
      category: 'document',
      item_type: 'file',
      external_url: null,
      product_id: 'prod-1',
      notes: '初回商談用',
      status: 'published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    });

    assert.equal(mapped.source, 'upload');
    assert.equal(mapped.item_type, 'file');
    assert.equal(mapped.file_name, '会社案内.pdf');
    assert.equal(mapped.file_size_bytes, 204800);
    assert.equal(mapped.is_local, false);
  });

  it('creates file material in private library-materials bucket and cleans up on DB failure', async () => {
    const mock = createMockSupabase();
    const file = new File([new Uint8Array([1, 2, 3, 4])], '提案書資料.pdf', { type: 'application/pdf' });

    const okRes = await createMarketingAsset(
      { title: '提案書資料', asset_type: 'document', file },
      'user-1',
      { client: mock.client }
    );
    assert.equal(okRes.savedToDb, true);
    assert.equal(okRes.asset?.file_name, '提案書資料.pdf');
    assert.equal(mock.uploadedFiles.size, 1);
    const uploadedKey = [...mock.uploadedFiles.keys()][0];
    assert.equal(uploadedKey.startsWith(`${BUCKET_NAME}/shared/`), true);

    const failMock = createMockSupabase({ failInsertForTitleContains: 'DB失敗' });
    const failRes = await createMarketingAsset(
      { title: 'DB失敗テスト', asset_type: 'document', file },
      'user-1',
      { client: failMock.client }
    );
    assert.equal(failRes.savedToDb, false);
    assert.equal(failRes.asset, null);
    assert.equal(failMock.uploadedFiles.size, 0);
    assert.equal(failMock.removedPaths.length, 1);
  });

  it('generates 7-day signed URL for share and 10-min signed URL for view', async () => {
    const mock = createMockSupabase();
    const cloudAsset: MarketingAsset = {
      id: 'mat-1',
      title: '営業資料',
      file_name: '営業資料.pdf',
      asset_type: 'document',
      item_type: 'file',
      source: 'upload',
      storage_path: 'shared/test.pdf',
      external_url: null,
      mime_type: 'application/pdf',
      file_size_bytes: 1234,
      strategy_record_id: null,
      tool_record_id: null,
      product_id: null,
      status: 'published',
      notes: '',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      is_local: false,
    };

    const shareRes = await getAssetShareUrl(cloudAsset, { client: mock.client });
    assert.ok(shareRes.url);
    assert.equal(shareRes.expiresInSeconds, SIGNED_URL_EXPIRES_IN_SHARE);
    assert.equal(SIGNED_URL_EXPIRES_IN_SHARE, 604800);

    const viewUrl = await getAssetViewUrl(cloudAsset, { client: mock.client });
    assert.ok(viewUrl);
    assert.equal(mock.signedCalls[0].bucket, BUCKET_NAME);
    assert.equal(mock.signedCalls[0].expiresIn, SIGNED_URL_EXPIRES_IN_SHARE);
    assert.equal(mock.signedCalls[1].expiresIn, SIGNED_URL_EXPIRES_IN_VIEW);

    // Local unmigrated DataURL should refuse share URL generation
    const localFileAsset: MarketingAsset = {
      ...cloudAsset,
      id: 'local-1',
      storage_path: null,
      external_url: 'data:application/pdf;base64,JVBERi0=',
      is_local: true,
    };
    const localShare = await getAssetShareUrl(localFileAsset, { client: mock.client });
    assert.equal(localShare.url, null);
    assert.ok(localShare.error);
  });

  it('migrates local items 1-by-1, deletes only succeeded items from localStorage, preserves failures, and skips duplicates', async () => {
    const localItems: MarketingAsset[] = [
      {
        id: 'local-file-ok',
        title: 'OK資料.pdf',
        asset_type: 'document',
        source: 'url', // mimics legacy marketingAssetService bug saving DataURL under external_url
        storage_path: null,
        external_url: 'data:application/pdf;base64,JVBERi0xLjQK',
        mime_type: 'application/pdf',
        file_size_bytes: 9,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'published',
        notes: 'PDFデータ',
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
        is_local: true,
      },
      {
        id: 'local-link-ok',
        title: 'Googleドライブ資料',
        asset_type: 'document',
        source: 'url',
        storage_path: null,
        external_url: 'https://drive.google.com/drive/folders/abc123',
        mime_type: null,
        file_size_bytes: null,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'published',
        notes: '外部リンク',
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
        is_local: true,
      },
      {
        id: 'local-file-fail',
        title: '失敗テスト資料',
        asset_type: 'document',
        source: 'upload',
        storage_path: null,
        external_url: 'data:application/pdf;base64,JVBERi0xLjQK',
        mime_type: 'application/pdf',
        file_size_bytes: 9,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'published',
        notes: '',
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
        is_local: true,
      },
      {
        id: 'local-already-migrated',
        title: '重複スキップ対象',
        asset_type: 'document',
        source: 'url',
        storage_path: null,
        external_url: 'https://example.com/dup',
        mime_type: null,
        file_size_bytes: null,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'published',
        notes: '',
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
        is_local: true,
      },
    ];

    const storage = createMemoryStorage({
      [LOCAL_STORAGE_KEY]: JSON.stringify(localItems),
    });

    const mock = createMockSupabase({
      failInsertForTitleContains: '失敗テスト資料',
      existingLegacyIds: ['local-already-migrated'],
    });

    const fetchedBefore = await fetchMarketingAssets('user-1', { client: mock.client, storage });
    assert.equal(fetchedBefore.isDbReady, true);
    // local-already-migrated is filtered out from pending because it is already in DB
    assert.equal(fetchedBefore.pendingLocalAssets.length, 3);

    const result = await migrateLocalAssetsToSupabase({
      items: localItems,
      userId: 'user-1',
      client: mock.client,
      storage,
    });

    assert.equal(result.totalAttempted, 4);
    assert.equal(result.migratedCount, 2);
    assert.equal(result.skippedDuplicateCount, 1);
    assert.equal(result.failedItems.length, 1);
    assert.equal(result.failedItems[0].id, 'local-file-fail');

    // Only the failed item remains in localStorage; succeeded & duplicate items were removed
    const remainingRaw = storage.getItem(LOCAL_STORAGE_KEY);
    assert.ok(remainingRaw);
    const remaining = JSON.parse(remainingRaw);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, 'local-file-fail');

    // Failed item's uploaded blob was rolled back cleanly
    assert.equal(mock.uploadedFiles.size, 1);
    assert.equal(mock.removedPaths.length, 1);

    // Check inserted DB rows: 1 file + 1 link
    assert.equal(mock.insertedRows.length, 2);
    const fileRow = mock.insertedRows.find((r) => r.legacy_local_id === 'local-file-ok');
    const linkRow = mock.insertedRows.find((r) => r.legacy_local_id === 'local-link-ok');
    assert.equal(fileRow.item_type, 'file');
    assert.equal(fileRow.external_url, null);
    assert.ok(fileRow.storage_path?.startsWith('shared/'));
    assert.equal(linkRow.item_type, 'link');
    assert.equal(linkRow.storage_path, null);
    assert.equal(linkRow.external_url, 'https://drive.google.com/drive/folders/abc123');
  });

  it('deletes cloud asset from both Storage and public.materials', async () => {
    const mock = createMockSupabase();
    const res = await deleteMarketingAsset(
      {
        id: 'mat-del-1',
        title: '削除テスト',
        asset_type: 'document',
        item_type: 'file',
        source: 'upload',
        storage_path: 'shared/del.pdf',
        external_url: null,
        mime_type: 'application/pdf',
        file_size_bytes: 100,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'published',
        notes: '',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        is_local: false,
      },
      { client: mock.client }
    );
    assert.equal(res.success, true);
    assert.deepEqual(mock.removedPaths, [`${BUCKET_NAME}/shared/del.pdf`]);
    assert.deepEqual(mock.deletedRowIds, ['mat-del-1']);
  });

  it('verifies new SQL migrations enforce authenticated-only policies and revoke public/anon CRM access', () => {
    const materialsSql = fs.readFileSync(
      path.resolve('supabase/migrations/20261201100000_materials_storage_and_table.sql'),
      'utf8'
    );
    assert.match(materialsSql, /REVOKE ALL ON TABLE public\.materials FROM anon/i);
    assert.match(materialsSql, /VALUES \('library-materials', 'library-materials', false, 52428800\)/i);
    assert.match(materialsSql, /FOR SELECT TO authenticated/i);

    const rlsSql = fs.readFileSync(
      path.resolve('supabase/migrations/20261201110000_rls_audit_remove_public_policies.sql'),
      'utf8'
    );
    assert.match(rlsSql, /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon/i);
    assert.match(rlsSql, /REVOKE ALL ON FUNCTION public\.clean_dummy_crm_data\(boolean\) FROM anon/i);
    assert.match(rlsSql, /FOR DELETE TO authenticated USING \(true\)/i);
  });
});
