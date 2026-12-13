import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase, getSessionUserFast } from '../lib/supabaseClient';

export type AssetType = 'draft' | 'website' | 'landing_page' | 'image' | 'video' | 'document' | 'other';
export type AssetStatus = 'draft' | 'review' | 'approved' | 'published' | 'archived';
export type MaterialItemType = 'file' | 'link' | 'text';

export type MarketingAsset = {
  id: string;
  user_id?: string | null;
  title: string;
  file_name?: string | null;
  asset_type: AssetType;
  item_type?: MaterialItemType;
  source: 'upload' | 'url' | 'text';
  source_type?: 'manual' | 'muse' | 'auto' | 'import' | 'system' | string;
  storage_path: string | null;
  external_url: string | null;
  content_text?: string | null;
  mime_type: string | null;
  file_size_bytes: number | null;
  strategy_record_id: string | null;
  tool_record_id: string | null;
  product_id: string | null;
  status: AssetStatus;
  notes: string;
  legacy_local_id?: string | null;
  created_at: string;
  updated_at: string;
  is_local?: boolean;
  legacySource?: 'local_storage' | 'legacy_table';
};

export const TABLE_NAME = 'materials';
export const BUCKET_NAME = 'library-materials';
export const LEGACY_TABLE_NAME = 'mst_marketing_assets';
export const LEGACY_BUCKET_NAME = 'mst-marketing-assets';
export const LOCAL_STORAGE_KEY = 'mst_local_marketing_assets';

export const MAX_MATERIAL_FILE_BYTES = 50 * 1024 * 1024; // 50MB
export const SIGNED_URL_EXPIRES_IN_SHARE = 60 * 60 * 24 * 7; // 7日間 (604,800秒)
export const SIGNED_URL_EXPIRES_IN_VIEW = 600; // 閲覧用10分間

export const ASSET_TYPES: Array<{ value: AssetType; label: string; tabHint?: string }> = [
  { value: 'document', label: '営業提案書・資料', tabHint: 'strategy' },
  { value: 'image', label: '画像・バナー', tabHint: 'social' },
  { value: 'video', label: '動画・Reels', tabHint: 'video' },
  { value: 'website', label: 'HP・Web・LP', tabHint: 'media' },
  { value: 'landing_page', label: 'LP・集客導線', tabHint: 'funnel' },
  { value: 'draft', label: 'コピー・下書き', tabHint: 'content' },
  { value: 'other', label: 'その他素材' },
];

export const ASSET_STATUSES: Array<{ value: AssetStatus; label: string; badgeClass: string }> = [
  { value: 'draft', label: '草案・下書き', badgeClass: 'bg-slate-800 text-slate-300 border-slate-700' },
  { value: 'review', label: '確認中・レビュー', badgeClass: 'bg-amber-950/60 text-amber-300 border-amber-700/60' },
  { value: 'approved', label: '承認済み', badgeClass: 'bg-indigo-950/60 text-indigo-300 border-indigo-700/60' },
  { value: 'published', label: '公開中・利用中', badgeClass: 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60' },
  { value: 'archived', label: '保管・アーカイブ', badgeClass: 'bg-zinc-800 text-zinc-400 border-zinc-700' },
];

export const MIGRATION_FILE_NAME = 'supabase/migrations/20261201100000_materials_storage_and_table.sql';

export const MIGRATION_SQL = `-- 資料・成果物保管庫用テーブル (public.materials) と非公開バケット (library-materials)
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

CREATE INDEX IF NOT EXISTS idx_materials_updated_at ON public.materials(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_materials_category ON public.materials(category);
CREATE INDEX IF NOT EXISTS idx_materials_product_id ON public.materials(product_id);
CREATE INDEX IF NOT EXISTS idx_materials_links ON public.materials(strategy_record_id, tool_record_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_materials_legacy_local_id ON public.materials(legacy_local_id) WHERE legacy_local_id IS NOT NULL;

ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.materials FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.materials TO authenticated;

DROP POLICY IF EXISTS "Allow authenticated select materials" ON public.materials;
CREATE POLICY "Allow authenticated select materials" ON public.materials FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Allow authenticated insert materials" ON public.materials;
CREATE POLICY "Allow authenticated insert materials" ON public.materials FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Allow authenticated update materials" ON public.materials;
CREATE POLICY "Allow authenticated update materials" ON public.materials FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow authenticated delete materials" ON public.materials;
CREATE POLICY "Allow authenticated delete materials" ON public.materials FOR DELETE TO authenticated USING (true);

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('library-materials', 'library-materials', false, 52428800)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 52428800;

DROP POLICY IF EXISTS "Allow authenticated select library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated select library-materials"
  ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'library-materials');
DROP POLICY IF EXISTS "Allow authenticated insert library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated insert library-materials"
  ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'library-materials');
DROP POLICY IF EXISTS "Allow authenticated update library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated update library-materials"
  ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'library-materials') WITH CHECK (bucket_id = 'library-materials');
DROP POLICY IF EXISTS "Allow authenticated delete library-materials" ON storage.objects;
CREATE POLICY "Allow authenticated delete library-materials"
  ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'library-materials');`;

export function isDbMissingError(error: any): boolean {
  if (!error) return false;
  const code = String(error?.code || '').toUpperCase();
  const msg = (typeof error === 'string' ? error : error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('public.materials') ||
    msg.includes('relation "public.materials" does not exist') ||
    msg.includes('relation "materials" does not exist') ||
    msg.includes('does not exist') ||
    msg.includes('table not found') ||
    msg.includes('bucket not found') ||
    msg.includes('pgrst204') ||
    msg.includes('pgrst205')
  );
}

export function isLocalDataUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith('data:');
}

export function validateExternalUrl(rawUrl: string): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, message: 'URLを入力してください。' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, message: 'URLは http:// または https:// で始まる有効なアドレスを指定してください。' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, message: '有効なURL形式（https://...）で入力してください。' };
  }
}

export function inferExtensionFromMime(mimeType?: string | null): string {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'text/html': 'html',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/zip': 'zip',
  };
  return map[clean] || 'bin';
}

export function buildMaterialStoragePath(fileName: string, uuid?: string): string {
  const rawName = String(fileName || 'material').trim();
  const dotIdx = rawName.lastIndexOf('.');
  const rawStem = dotIdx > 0 ? rawName.slice(0, dotIdx) : rawName;
  const rawExt = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const safeStem = rawStem
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'file';
  const extPart = rawExt ? `.${rawExt.slice(0, 12)}` : '';
  const uniqueId = uuid || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return `shared/${uniqueId}-${safeStem}${extPart}`;
}

export function dataUrlToBlob(
  dataUrl: string,
  fallbackMimeType?: string | null
): { blob: Blob; mimeType: string } {
  const trimmed = String(dataUrl || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (!trimmed.toLowerCase().startsWith('data:') || commaIdx === -1) {
    throw new Error('ローカルファイルのDataURL形式が不正です。');
  }
  const header = trimmed.slice(5, commaIdx);
  const body = trimmed.slice(commaIdx + 1);
  const parts = header.split(';').map((s) => s.trim()).filter(Boolean);
  const isBase64 = parts.some((p) => p.toLowerCase() === 'base64');
  const headerMime = parts.find((p) => p.includes('/')) || '';
  const mimeType = headerMime || fallbackMimeType || 'application/octet-stream';

  let bytes: Uint8Array;
  if (isBase64) {
    const cleanBase64 = body.replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const binary = atob(cleanBase64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      bytes = new Uint8Array(Buffer.from(cleanBase64, 'base64'));
    }
  } else {
    const decoded = decodeURIComponent(body);
    bytes = new TextEncoder().encode(decoded);
  }

  if (bytes.byteLength === 0) {
    throw new Error('ローカルファイルのデータが空（0バイト）です。');
  }

  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return {
    blob: new Blob([buffer], { type: mimeType }),
    mimeType,
  };
}

function normalizeAssetType(raw: unknown): AssetType {
  const v = String(raw || '').trim();
  if (
    v === 'draft' ||
    v === 'website' ||
    v === 'landing_page' ||
    v === 'image' ||
    v === 'video' ||
    v === 'document' ||
    v === 'other'
  ) {
    return v;
  }
  return 'document';
}

function normalizeAssetStatus(raw: unknown): AssetStatus {
  const v = String(raw || '').trim();
  if (v === 'draft' || v === 'review' || v === 'approved' || v === 'published' || v === 'archived') {
    return v;
  }
  return 'published';
}

export function mapMaterialRowToAsset(row: any): MarketingAsset {
  const itemType: MaterialItemType =
    row?.item_type === 'file' || Boolean(row?.storage_path)
      ? 'file'
      : row?.item_type === 'text' || (!row?.external_url && Boolean(row?.content_text))
        ? 'text'
        : 'link';
  return {
    id: String(row.id),
    user_id: row.user_id ?? null,
    title: String(row.title || '無題の資料'),
    file_name: row.file_name ?? null,
    asset_type: normalizeAssetType(row.category ?? row.asset_type),
    item_type: itemType,
    source: itemType === 'file' ? 'upload' : itemType === 'text' ? 'text' : 'url',
    source_type: String(row?.source_type || 'manual'),
    storage_path: row.storage_path ?? null,
    external_url: row.external_url ?? null,
    content_text: row.content_text ?? null,
    mime_type: row.mime_type ?? null,
    file_size_bytes: typeof row.file_size === 'number' ? row.file_size : typeof row.file_size_bytes === 'number' ? row.file_size_bytes : null,
    strategy_record_id: row.strategy_record_id ?? null,
    tool_record_id: row.tool_record_id ?? null,
    product_id: row.product_id ?? null,
    status: normalizeAssetStatus(row.status),
    notes: String(row.notes || ''),
    legacy_local_id: row.legacy_local_id ?? null,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
    is_local: false,
  };
}

function normalizeLocalItem(raw: any): MarketingAsset {
  const hasFileData = Boolean(raw?.storage_path) || isLocalDataUrl(raw?.external_url) || raw?.source === 'upload';
  return {
    id: String(raw?.id || `local-asset-${Date.now()}`),
    user_id: raw?.user_id ?? null,
    title: String(raw?.title || '無題の資料'),
    file_name: raw?.file_name ?? null,
    asset_type: normalizeAssetType(raw?.asset_type ?? raw?.category),
    item_type: hasFileData ? 'file' : 'link',
    source: hasFileData ? 'upload' : 'url',
    storage_path: raw?.storage_path ?? null,
    external_url: raw?.external_url ?? null,
    mime_type: raw?.mime_type ?? null,
    file_size_bytes: typeof raw?.file_size_bytes === 'number' ? raw.file_size_bytes : typeof raw?.file_size === 'number' ? raw.file_size : null,
    strategy_record_id: raw?.strategy_record_id ?? null,
    tool_record_id: raw?.tool_record_id ?? null,
    product_id: raw?.product_id ?? null,
    status: normalizeAssetStatus(raw?.status),
    notes: String(raw?.notes || ''),
    created_at: String(raw?.created_at || new Date().toISOString()),
    updated_at: String(raw?.updated_at || raw?.created_at || new Date().toISOString()),
    is_local: true,
    legacySource: 'local_storage',
  };
}

export function getLocalAssets(storage?: Pick<Storage, 'getItem'>): MarketingAsset[] {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeLocalItem);
  } catch {
    return [];
  }
}

export function saveLocalAssets(assets: MarketingAsset[], storage?: Pick<Storage, 'setItem'>) {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(LOCAL_STORAGE_KEY, JSON.stringify(assets));
  } catch (err) {
    console.error('Failed to save local assets', err);
  }
}

export function removeSingleLocalAsset(
  localId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): MarketingAsset[] {
  const current = getLocalAssets(storage);
  const next = current.filter((item) => item.id !== localId);
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return next;
  if (next.length === 0) {
    try {
      store.removeItem(LOCAL_STORAGE_KEY);
    } catch {
      saveLocalAssets([], store);
    }
  } else {
    saveLocalAssets(next, store);
  }
  return next;
}

export async function fetchMarketingAssets(
  _userId?: string,
  options?: { client?: SupabaseClient; storage?: Pick<Storage, 'getItem'> }
): Promise<{
  assets: MarketingAsset[];
  pendingLocalAssets: MarketingAsset[];
  isDbReady: boolean;
  errorMessage?: string;
}> {
  const localItems = getLocalAssets(options?.storage);
  const db = options?.client || getSupabase();

  if (!db) {
    return {
      assets: localItems,
      pendingLocalAssets: localItems,
      isDbReady: false,
      errorMessage: 'Supabaseに接続されていません。接続設定を確認してください。',
    };
  }

  try {
    const authUser = options?.client ? { id: _userId || 'authenticated' } : await getSessionUserFast(db);
    if (!authUser) {
      return {
        assets: localItems,
        pendingLocalAssets: localItems,
        isDbReady: false,
        errorMessage: 'ログイン状態を確認できません。再度ログインしてください。',
      };
    }

    const { data, error } = await db
      .from(TABLE_NAME)
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      if (isDbMissingError(error)) {
        return {
          assets: localItems,
          pendingLocalAssets: localItems,
          isDbReady: false,
          errorMessage: `資料・成果物保管庫テーブル（public.materials）が未作成です。${MIGRATION_FILE_NAME} をSupabaseに適用してください。`,
        };
      }
      return {
        assets: localItems,
        pendingLocalAssets: localItems,
        isDbReady: false,
        errorMessage: '資料データの読み込みに失敗しました: ' + error.message,
      };
    }

    const dbAssets = (data || []).map(mapMaterialRowToAsset);
    const migratedLegacyIds = new Set(
      dbAssets.map((a) => a.legacy_local_id).filter((id): id is string => Boolean(id))
    );
    const dbIds = new Set(dbAssets.map((a) => a.id));

    // localStorage内の未移行アイテム
    const pendingFromLocal = localItems.filter(
      (item) => !migratedLegacyIds.has(item.id) && !dbIds.has(item.id)
    );

    // 旧テーブル (mst_marketing_assets) に残存する未移行アイテムも任意で確認（存在しない場合は無視）
    let pendingFromLegacyTable: MarketingAsset[] = [];
    try {
      const legacyRes = await db
        .from(LEGACY_TABLE_NAME)
        .select('*')
        .order('updated_at', { ascending: false });
      if (!legacyRes.error && Array.isArray(legacyRes.data) && legacyRes.data.length > 0) {
        pendingFromLegacyTable = legacyRes.data
          .filter((row: any) => !migratedLegacyIds.has(String(row.id)) && !dbIds.has(String(row.id)))
          .map((row: any) => {
            const hasFile = Boolean(row.storage_path) || isLocalDataUrl(row.external_url) || row.source === 'upload';
            return {
              id: String(row.id),
              user_id: row.user_id ?? null,
              title: String(row.title || '無題の資料'),
              file_name: row.file_name ?? null,
              asset_type: normalizeAssetType(row.asset_type),
              item_type: hasFile ? 'file' : 'link',
              source: hasFile ? 'upload' : 'url',
              storage_path: row.storage_path ?? null,
              external_url: row.external_url ?? null,
              mime_type: row.mime_type ?? null,
              file_size_bytes: row.file_size_bytes ?? null,
              strategy_record_id: row.strategy_record_id ?? null,
              tool_record_id: row.tool_record_id ?? null,
              product_id: row.product_id ?? null,
              status: normalizeAssetStatus(row.status),
              notes: String(row.notes || ''),
              created_at: String(row.created_at || new Date().toISOString()),
              updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
              is_local: true,
              legacySource: 'legacy_table' as const,
            };
          });
      }
    } catch {
      // 旧テーブルが存在しない場合はスキップ
    }

    const pendingAll = [...pendingFromLocal, ...pendingFromLegacyTable];
    const merged = [...pendingAll, ...dbAssets].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );

    return {
      assets: merged,
      pendingLocalAssets: pendingAll,
      isDbReady: true,
    };
  } catch (err: any) {
    return {
      assets: localItems,
      pendingLocalAssets: localItems,
      isDbReady: false,
      errorMessage: err?.message || '資料データの取得中にエラーが発生しました。',
    };
  }
}

export async function createMarketingAsset(
  params: {
    title: string;
    asset_type: AssetType;
    status?: AssetStatus;
    external_url?: string;
    content_text?: string;
    file?: File | null;
    strategy_record_id?: string | null;
    tool_record_id?: string | null;
    product_id?: string | null;
    notes?: string;
  },
  userId?: string,
  options?: { client?: SupabaseClient }
): Promise<{
  asset: MarketingAsset | null;
  savedToDb: boolean;
  isDbMissing?: boolean;
  message?: string;
}> {
  const {
    title,
    asset_type,
    status = 'published',
    external_url,
    content_text,
    file,
    strategy_record_id,
    tool_record_id,
    product_id,
    notes,
  } = params;

  const trimmedTitle = String(title || '').trim();
  if (!trimmedTitle) {
    return { asset: null, savedToDb: false, message: '表示名を入力してください。' };
  }

  if (file && file.size > MAX_MATERIAL_FILE_BYTES) {
    return {
      asset: null,
      savedToDb: false,
      message: 'ファイルサイズが上限（50MB）を超えています。50MB以下のファイルを選択してください。',
    };
  }

  const trimmedText = String(content_text || '').trim();
  const isTextAsset = !file && !String(external_url || '').trim() && Boolean(trimmedText);

  let validatedUrl: string | null = null;
  if (!file && !isTextAsset) {
    const check = validateExternalUrl(external_url || '');
    if (!check.ok) {
      return { asset: null, savedToDb: false, message: check.message };
    }
    validatedUrl = check.url;
  }

  const db = options?.client || getSupabase();
  if (!db) {
    return {
      asset: null,
      savedToDb: false,
      message: 'Supabaseに接続されていません。保存するにはSupabaseへ接続してください。',
    };
  }

  const authUser = options?.client ? (userId ? { id: userId } : { id: 'authenticated' }) : await getSessionUserFast(db);
  if (!authUser) {
    return {
      asset: null,
      savedToDb: false,
      message: 'ログイン状態を確認できません。再度ログインしてください。',
    };
  }

  const effectiveUserId = userId || authUser.id;
  const now = new Date().toISOString();
  let uploadedStoragePath: string | null = null;

  try {
    if (file) {
      uploadedStoragePath = buildMaterialStoragePath(file.name);
      const { error: uploadError } = await db.storage
        .from(BUCKET_NAME)
        .upload(uploadedStoragePath, file, {
          contentType: file.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadError) {
        return {
          asset: null,
          savedToDb: false,
          isDbMissing: isDbMissingError(uploadError),
          message: `Storageへのアップロードに失敗しました: ${uploadError.message}`,
        };
      }
    }

    const row: Record<string, any> = {
      user_id: effectiveUserId,
      title: trimmedTitle,
      file_name: file ? file.name : isTextAsset ? `${trimmedTitle.slice(0, 60)}.md` : null,
      storage_path: uploadedStoragePath,
      file_size: file ? file.size : isTextAsset ? new TextEncoder().encode(trimmedText).length : null,
      mime_type: file ? file.type || 'application/octet-stream' : isTextAsset ? 'text/markdown' : null,
      category: asset_type,
      product_id: product_id || null,
      notes: notes?.trim() || '',
      item_type: file ? ('file' as const) : isTextAsset ? ('text' as const) : ('link' as const),
      external_url: file || isTextAsset ? null : validatedUrl,
      content_text: isTextAsset ? trimmedText : null,
      source_type: 'manual',
      status,
      strategy_record_id: strategy_record_id || null,
      tool_record_id: tool_record_id || null,
      updated_at: now,
    };

    const { data, error } = await db.from(TABLE_NAME).insert(row).select('*').single();
    if (error || !data) {
      if (uploadedStoragePath) {
        await db.storage.from(BUCKET_NAME).remove([uploadedStoragePath]).catch(() => {});
      }
      return {
        asset: null,
        savedToDb: false,
        isDbMissing: isDbMissingError(error),
        message: error
          ? `データベースへの保存に失敗しました: ${error.message}`
          : 'データベースへの保存に失敗しました。',
      };
    }

    return {
      asset: mapMaterialRowToAsset(data),
      savedToDb: true,
      message: file
        ? 'ファイルを非公開クラウド保管庫（Supabase）に保存しました。'
        : isTextAsset
          ? 'テキスト成果物をクラウド保管庫（Supabase）に保存しました。'
          : '外部共有リンクをクラウド保管庫（Supabase）に保存しました。',
    };
  } catch (err: any) {
    if (uploadedStoragePath) {
      await db.storage.from(BUCKET_NAME).remove([uploadedStoragePath]).catch(() => {});
    }
    return {
      asset: null,
      savedToDb: false,
      isDbMissing: isDbMissingError(err),
      message: err?.message || '保存中にエラーが発生しました。',
    };
  }
}

export async function deleteMarketingAsset(
  asset: MarketingAsset,
  options?: { client?: SupabaseClient; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }
): Promise<{ success: boolean; message?: string }> {
  if (asset.is_local) {
    if (asset.legacySource === 'legacy_table') {
      const db = options?.client || getSupabase();
      if (db) {
        if (asset.storage_path) {
          await db.storage.from(LEGACY_BUCKET_NAME).remove([asset.storage_path]).catch(() => {});
        }
        const { error } = await db.from(LEGACY_TABLE_NAME).delete().eq('id', asset.id);
        if (error) {
          return { success: false, message: '旧テーブルからの削除に失敗しました: ' + error.message };
        }
      }
      return { success: true, message: '旧データを削除しました。' };
    }
    removeSingleLocalAsset(asset.id, options?.storage);
    return { success: true, message: 'ローカル一時データを削除しました。' };
  }

  const db = options?.client || getSupabase();
  if (!db) {
    return { success: false, message: 'Supabaseに接続されていません。' };
  }

  try {
    if (asset.storage_path) {
      const { error: storageError } = await db.storage.from(BUCKET_NAME).remove([asset.storage_path]);
      if (storageError && !String(storageError.message || '').toLowerCase().includes('not found')) {
        return { success: false, message: 'Storageファイルの削除に失敗しました: ' + storageError.message };
      }
    }

    const { error } = await db.from(TABLE_NAME).delete().eq('id', asset.id);
    if (error) {
      return { success: false, message: 'DBからの削除に失敗しました: ' + error.message };
    }

    return { success: true, message: '保管庫から削除しました。' };
  } catch (err: any) {
    return { success: false, message: err?.message || '削除中にエラーが発生しました。' };
  }
}

export async function updateMarketingAssetStatus(
  asset: MarketingAsset,
  newStatus: AssetStatus,
  options?: { client?: SupabaseClient; storage?: Pick<Storage, 'getItem' | 'setItem'> }
): Promise<{ success: boolean; message?: string }> {
  const now = new Date().toISOString();

  if (asset.is_local) {
    const local = getLocalAssets(options?.storage);
    saveLocalAssets(
      local.map((item) => (item.id === asset.id ? { ...item, status: newStatus, updated_at: now } : item)),
      options?.storage
    );
    return { success: true };
  }

  const db = options?.client || getSupabase();
  if (!db) {
    return { success: false, message: 'Supabaseに接続されていません。' };
  }

  try {
    const { error } = await db
      .from(TABLE_NAME)
      .update({ status: newStatus, updated_at: now })
      .eq('id', asset.id);
    if (error) {
      return { success: false, message: '状態の更新に失敗しました: ' + error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, message: err?.message || '更新中にエラーが発生しました。' };
  }
}

/**
 * 閲覧・ダウンロード用の署名付きURL（短時間有効）または外部共有URLを取得する
 */
export async function getAssetViewUrl(
  asset: MarketingAsset,
  options?: { client?: SupabaseClient; expiresInSeconds?: number }
): Promise<string | null> {
  if (asset.is_local && asset.external_url) {
    return asset.external_url;
  }
  if (asset.item_type === 'link' || (!asset.storage_path && asset.external_url)) {
    const check = validateExternalUrl(asset.external_url || '');
    return check.ok ? check.url : null;
  }
  if (!asset.storage_path) {
    return null;
  }

  const db = options?.client || getSupabase();
  if (!db) return null;

  const bucket = asset.legacySource === 'legacy_table' ? LEGACY_BUCKET_NAME : BUCKET_NAME;
  const expiresIn = options?.expiresInSeconds || SIGNED_URL_EXPIRES_IN_VIEW;

  try {
    const { data, error } = await db.storage.from(bucket).createSignedUrl(asset.storage_path, expiresIn);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

/**
 * 「リンク取得」ボタン用: 7日間（604,800秒）有効な署名付きURLまたは外部URLを発行する
 */
export async function getAssetShareUrl(
  asset: MarketingAsset,
  options?: { client?: SupabaseClient }
): Promise<{ url: string | null; expiresInSeconds?: number; error?: string }> {
  if (asset.is_local && isLocalDataUrl(asset.external_url)) {
    return {
      url: null,
      error: 'ローカル未移行ファイルのため共有リンクを発行できません。先に「Supabaseへ移行」を実行してください。',
    };
  }
  if (asset.item_type === 'link' || (!asset.storage_path && asset.external_url)) {
    const check = validateExternalUrl(asset.external_url || '');
    if (!check.ok) {
      return { url: null, error: check.message };
    }
    return { url: check.url };
  }
  if (!asset.storage_path) {
    return { url: null, error: 'ファイルのStorageパスが見つかりません。' };
  }

  const db = options?.client || getSupabase();
  if (!db) {
    return { url: null, error: 'Supabaseに接続されていません。' };
  }

  try {
    const { data, error } = await db.storage
      .from(BUCKET_NAME)
      .createSignedUrl(asset.storage_path, SIGNED_URL_EXPIRES_IN_SHARE);
    if (error || !data?.signedUrl) {
      return {
        url: null,
        error: `署名付きURLの発行に失敗しました: ${error?.message || 'URLを取得できませんでした。'}`,
      };
    }
    return { url: data.signedUrl, expiresInSeconds: SIGNED_URL_EXPIRES_IN_SHARE };
  } catch (err: any) {
    return { url: null, error: err?.message || '署名付きURLの発行中にエラーが発生しました。' };
  }
}

export interface MigrationItemFailure {
  id: string;
  title: string;
  error: string;
}

export interface MigrationProgress {
  current: number;
  total: number;
  currentTitle: string;
}

export interface MigrationResult {
  totalAttempted: number;
  migratedCount: number;
  skippedDuplicateCount: number;
  failedItems: MigrationItemFailure[];
}

function resolveMigratedFileName(item: MarketingAsset, mimeType: string): string {
  if (item.file_name && item.file_name.trim()) {
    return item.file_name.trim();
  }
  const baseTitle = (item.title || 'material').trim().replace(/[\\/:*?"<>|]/g, '_');
  const ext = inferExtensionFromMime(mimeType);
  if (baseTitle.toLowerCase().endsWith(`.${ext}`)) {
    return baseTitle;
  }
  return `${baseTitle}.${ext}`;
}

/**
 * 既存のローカル保管アイテム（および旧テーブル残存分）を1件ずつSupabaseへ安全に移行する。
 * ・成功確認後のみローカルストレージから該当1件を削除する。
 * ・失敗したアイテムはローカルに残し、エラー詳細を返却する。
 * ・legacy_local_id により二重登録を防止する。
 */
export async function migrateLocalAssetsToSupabase(options?: {
  items?: MarketingAsset[];
  userId?: string;
  client?: SupabaseClient;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  onProgress?: (progress: MigrationProgress) => void;
}): Promise<MigrationResult> {
  const db = options?.client || getSupabase();
  if (!db) {
    throw new Error('Supabaseに接続されていません。接続設定を確認してください。');
  }

  const authUser = options?.client
    ? { id: options.userId || 'authenticated' }
    : await getSessionUserFast(db);
  if (!authUser) {
    throw new Error('ログインセッションが確認できません。再度ログインしてから移行を実行してください。');
  }

  const effectiveUserId = options?.userId || authUser.id;
  const targets = options?.items ? [...options.items] : getLocalAssets(options?.storage);

  if (targets.length === 0) {
    return {
      totalAttempted: 0,
      migratedCount: 0,
      skippedDuplicateCount: 0,
      failedItems: [],
    };
  }

  // 二重移行防止のため、既に登録済みの legacy_local_id 一覧を取得
  const { data: existingRows, error: existingErr } = await db
    .from(TABLE_NAME)
    .select('id, legacy_local_id')
    .not('legacy_local_id', 'is', null);

  if (existingErr) {
    throw new Error(`移行先テーブルの確認に失敗しました: ${existingErr.message}`);
  }

  const alreadyMigratedIds = new Set<string>(
    (existingRows || []).map((r: any) => String(r.legacy_local_id || '')).filter(Boolean)
  );

  let migratedCount = 0;
  let skippedDuplicateCount = 0;
  const failedItems: MigrationItemFailure[] = [];

  for (let i = 0; i < targets.length; i += 1) {
    const item = targets[i];
    options?.onProgress?.({
      current: i + 1,
      total: targets.length,
      currentTitle: item.title,
    });

    if (alreadyMigratedIds.has(item.id)) {
      if (item.legacySource !== 'legacy_table') {
        removeSingleLocalAsset(item.id, options?.storage);
      }
      skippedDuplicateCount += 1;
      continue;
    }

    let uploadedStoragePath: string | null = null;
    try {
      const hasDataUrl = isLocalDataUrl(item.external_url);
      const isFileItem = item.item_type === 'file' || item.source === 'upload' || hasDataUrl || Boolean(item.storage_path);

      let insertRow: Record<string, any>;

      if (isFileItem) {
        let blobToUpload: Blob | null = null;
        let resolvedMime = item.mime_type || 'application/octet-stream';
        let resolvedFileName = item.file_name || '';

        if (hasDataUrl && item.external_url) {
          const decoded = dataUrlToBlob(item.external_url, item.mime_type);
          blobToUpload = decoded.blob;
          resolvedMime = decoded.mimeType;
          resolvedFileName = resolveMigratedFileName(item, resolvedMime);
        } else if (item.storage_path) {
          const dlRes = await db.storage.from(LEGACY_BUCKET_NAME).download(item.storage_path);
          if (dlRes.error || !dlRes.data) {
            throw new Error(`旧バケットからのファイル取得に失敗しました: ${dlRes.error?.message || 'ファイルが見つかりません'}`);
          }
          blobToUpload = dlRes.data;
          resolvedMime = item.mime_type || dlRes.data.type || 'application/octet-stream';
          resolvedFileName = resolveMigratedFileName(item, resolvedMime);
        } else {
          throw new Error('ブラウザ内にファイル本体データが残っていません。元のファイルを再登録してください。');
        }

        if (blobToUpload.size > MAX_MATERIAL_FILE_BYTES) {
          throw new Error('ファイルサイズが上限（50MB）を超えているため移行できません。');
        }

        uploadedStoragePath = buildMaterialStoragePath(resolvedFileName);
        const { error: uploadError } = await db.storage
          .from(BUCKET_NAME)
          .upload(uploadedStoragePath, blobToUpload, {
            contentType: resolvedMime,
            upsert: false,
          });

        if (uploadError) {
          throw new Error(`Storageアップロード失敗: ${uploadError.message}`);
        }

        insertRow = {
          user_id: item.user_id && item.user_id !== 'local-user' ? item.user_id : effectiveUserId,
          title: item.title.trim() || resolvedFileName,
          file_name: resolvedFileName,
          storage_path: uploadedStoragePath,
          file_size: item.file_size_bytes || blobToUpload.size,
          mime_type: resolvedMime,
          category: normalizeAssetType(item.asset_type),
          product_id: item.product_id || null,
          notes: item.notes || '',
          item_type: 'file',
          external_url: null,
          status: normalizeAssetStatus(item.status),
          strategy_record_id: item.strategy_record_id || null,
          tool_record_id: item.tool_record_id || null,
          legacy_local_id: item.id,
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || item.created_at || new Date().toISOString(),
        };
      } else {
        const urlCheck = validateExternalUrl(item.external_url || '');
        if (!urlCheck.ok) {
          throw new Error(`外部URLが不正です: ${urlCheck.message}`);
        }
        insertRow = {
          user_id: item.user_id && item.user_id !== 'local-user' ? item.user_id : effectiveUserId,
          title: item.title.trim() || urlCheck.url,
          file_name: null,
          storage_path: null,
          file_size: null,
          mime_type: null,
          category: normalizeAssetType(item.asset_type),
          product_id: item.product_id || null,
          notes: item.notes || '',
          item_type: 'link',
          external_url: urlCheck.url,
          status: normalizeAssetStatus(item.status),
          strategy_record_id: item.strategy_record_id || null,
          tool_record_id: item.tool_record_id || null,
          legacy_local_id: item.id,
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || item.created_at || new Date().toISOString(),
        };
      }

      const { data: inserted, error: insertError } = await db
        .from(TABLE_NAME)
        .insert(insertRow)
        .select('id')
        .single();

      if (insertError || !inserted) {
        if (uploadedStoragePath) {
          await db.storage.from(BUCKET_NAME).remove([uploadedStoragePath]).catch(() => {});
          uploadedStoragePath = null;
        }
        throw new Error(`DB登録失敗: ${insertError?.message || 'レスポンスが空です'}`);
      }

      // DB登録・Storage保存の両方が成功した直後にのみローカル側を削除
      alreadyMigratedIds.add(item.id);
      if (item.legacySource !== 'legacy_table') {
        removeSingleLocalAsset(item.id, options?.storage);
      }
      migratedCount += 1;
    } catch (err: any) {
      if (uploadedStoragePath) {
        await db.storage.from(BUCKET_NAME).remove([uploadedStoragePath]).catch(() => {});
      }
      failedItems.push({
        id: item.id,
        title: item.title,
        error: err?.message || '移行中に予期しないエラーが発生しました。',
      });
    }
  }

  return {
    totalAttempted: targets.length,
    migratedCount,
    skippedDuplicateCount,
    failedItems,
  };
}
