import React, { useEffect, useMemo, useState, useRef } from 'react';
import {
  Download,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  FileText,
  Link2,
  Search,
  Trash2,
  Upload,
  CheckCircle2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  X,
  FileUp,
  RefreshCw,
  Copy,
  Check,
  LayoutGrid,
  List,
  Briefcase,
  Cloud,
  HardDrive,
  AlertTriangle,
  ArrowRightLeft,
} from 'lucide-react';
import {
  AssetStatus,
  AssetType,
  ASSET_TYPES,
  createMarketingAsset,
  deleteMarketingAsset,
  fetchMarketingAssets,
  getAssetShareUrl,
  getAssetViewUrl,
  MarketingAsset,
  MAX_MATERIAL_FILE_BYTES,
  migrateLocalAssetsToSupabase,
  type MigrationProgress,
  type MigrationResult,
} from '../../services/marketingAssetService';
import { MigrationAlertBanner } from './MigrationAlertBanner';
import { CardGridSkeleton } from '../common/LoadingSkeleton';

type MarketingRecord = {
  id: string;
  record_type: string;
  title: string;
  product_id: string | null;
  status: string | null;
  payload: Record<string, string>;
  created_at?: string;
  updated_at: string;
};

type Product = { id: string; product_name: string };

const inputClass =
  'mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:ring-1 focus:ring-purple-500 focus:outline-none';

function detectAssetTypeFromFile(fileName: string): AssetType {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'ico'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv'].includes(ext)) return 'video';
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv'].includes(ext)) return 'document';
  if (['html', 'htm'].includes(ext)) return 'landing_page';
  if (['txt', 'md'].includes(ext)) return 'draft';
  return 'document';
}

function detectAssetTypeFromUrl(url: string): AssetType {
  const lower = url.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be') || lower.includes('vimeo.com') || lower.includes('tiktok.com')) return 'video';
  if (lower.includes('drive.google.com') || lower.includes('docs.google.com') || lower.includes('notion.so') || lower.includes('dropbox.com') || lower.includes('docsend.com')) return 'document';
  if (lower.includes('/lp') || lower.includes('lp.') || lower.includes('landing')) return 'landing_page';
  if (lower.match(/\.(jpg|jpeg|png|webp|gif)/i)) return 'image';
  if (lower.match(/\.(mp4|mov|webm)/i)) return 'video';
  return 'website';
}

function cleanFileNameToTitle(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ').trim();
}

function formatByteSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const MarketingAssetLibrary: React.FC<{
  records?: MarketingRecord[];
  products: Product[];
  onOpenRecord?: (record: any) => void;
  userId?: string;
}> = ({ products, userId }) => {
  const [assets, setAssets] = useState<MarketingAsset[]>([]);
  const [pendingLocalAssets, setPendingLocalAssets] = useState<MarketingAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDbReady, setIsDbReady] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // 移行ステート
  const [migrating, setMigrating] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState<MigrationProgress | null>(null);
  const [migrationResult, setMigrationResult] = useState<MigrationResult | null>(null);

  // 削除確認モーダル & テキスト閲覧モーダル用
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState<MarketingAsset | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewTextAsset, setPreviewTextAsset] = useState<MarketingAsset | null>(null);

  // 表示モード（グリッド vs リスト）
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // フィルター & 検索
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('all');
  const [selectedSourceFilter, setSelectedSourceFilter] = useState<'all' | 'muse' | 'manual'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProductFilter, setSelectedProductFilter] = useState<string>('all');

  // クリップボードコピー
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // かんたん即時登録（Quick Upload）用ステート
  const [uploadMode, setUploadMode] = useState<'file' | 'url' | 'text'>('file');
  const [isDragOver, setIsDragOver] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // フォーム用ステート
  const [title, setTitle] = useState('');
  const [assetType, setAssetType] = useState<AssetType>('document');
  const [status, setStatus] = useState<AssetStatus>('published');
  const [file, setFile] = useState<File | null>(null);
  const [externalUrl, setExternalUrl] = useState('');
  const [contentText, setContentText] = useState('');
  const [strategyRecordId, setStrategyRecordId] = useState('');
  const [toolRecordId, setToolRecordId] = useState('');
  const [productId, setProductId] = useState('');
  const [notes, setNotes] = useState('');

  const copyAssetLink = async (asset: MarketingAsset) => {
    setError('');
    try {
      if (asset.item_type === 'text' && !asset.external_url && !asset.storage_path) {
        await navigator.clipboard.writeText(asset.content_text || '');
        setCopiedId(asset.id);
        setNotice(`「${asset.title}」の本文テキストをクリップボードにコピーしました。`);
        setTimeout(() => setCopiedId(null), 2500);
        return;
      }
      const result = await getAssetShareUrl(asset);
      if (!result.url) {
        setError(result.error || '共有リンクを取得できませんでした。');
        return;
      }
      await navigator.clipboard.writeText(result.url);
      setCopiedId(asset.id);
      if (result.expiresInSeconds) {
        setNotice(`「${asset.title}」の7日間有効な署名付きURLをコピーしました。`);
      } else {
        setNotice(`「${asset.title}」の共有リンクをコピーしました。`);
      }
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      setError('コピーに失敗しました。');
    }
  };

  const load = async () => {
    setLoading(true);
    setError('');
    const res = await fetchMarketingAssets(userId);
    setAssets(res.assets);
    setPendingLocalAssets(res.pendingLocalAssets);
    setIsDbReady(res.isDbReady);
    if (!res.isDbReady && res.errorMessage) {
      setError(res.errorMessage);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [userId]);

  const handleSelectFile = (selectedFile: File) => {
    if (!selectedFile) return;
    if (selectedFile.size > MAX_MATERIAL_FILE_BYTES) {
      setError(`「${selectedFile.name}」は50MBの上限を超えているため選択できません。`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setFile(selectedFile);
    setExternalUrl('');
    const cleanTitle = cleanFileNameToTitle(selectedFile.name);
    if (!title.trim() || title === '未設定の素材') {
      setTitle(cleanTitle);
    }
    const detected = detectAssetTypeFromFile(selectedFile.name);
    setAssetType(detected);
    setStatus('published');
    setError('');
  };

  const handleUrlInput = (newUrl: string) => {
    setExternalUrl(newUrl);
    setFile(null);
    if (newUrl.trim()) {
      const detected = detectAssetTypeFromUrl(newUrl);
      setAssetType(detected);
      setStatus('published');
      if (!title.trim()) {
        try {
          const parsed = new URL(newUrl);
          if (newUrl.includes('youtube') || newUrl.includes('youtu.be')) {
            setTitle('YouTube動画リンク');
          } else if (newUrl.includes('drive.google') || newUrl.includes('docs.google')) {
            setTitle('Googleドライブ資料リンク');
          } else if (newUrl.includes('/lp') || newUrl.includes('landing')) {
            setTitle(`${parsed.hostname} LPリンク`);
          } else {
            setTitle(`${parsed.hostname} 公式Webサイト`);
          }
        } catch {
          // ignore
        }
      }
      setError('');
    }
  };

  const resetForm = () => {
    setTitle('');
    setAssetType('document');
    setStatus('published');
    setFile(null);
    setExternalUrl('');
    setContentText('');
    setStrategyRecordId('');
    setToolRecordId('');
    setProductId('');
    setNotes('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('素材名を入力してください。');
      return;
    }
    if (uploadMode === 'file' && !file) {
      setError('ファイルを選択してください。');
      return;
    }
    if (uploadMode === 'url' && !externalUrl.trim()) {
      setError('URLリンクを入力してください。');
      return;
    }
    if (uploadMode === 'text' && !contentText.trim()) {
      setError('保管するテキスト本文を入力してください。');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');

    try {
      const result = await createMarketingAsset(
        {
          title: title.trim(),
          asset_type: assetType,
          status,
          file: uploadMode === 'file' ? file || undefined : undefined,
          external_url: uploadMode === 'url' ? externalUrl.trim() || undefined : undefined,
          content_text: uploadMode === 'text' ? contentText.trim() || undefined : undefined,
          strategy_record_id: strategyRecordId || undefined,
          tool_record_id: toolRecordId || undefined,
          product_id: productId || undefined,
          notes: notes.trim() || undefined,
        },
        userId
      );

      if (!result.savedToDb || !result.asset) {
        if (result.isDbMissing) {
          setIsDbReady(false);
        }
        setError(result.message || 'クラウド保管庫への保存に失敗しました。');
        return;
      }

      setNotice(result.message || '素材・成果物をクラウド保管しました。');
      resetForm();
      await load();
    } catch (err: any) {
      setError(err?.message || '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const confirmAndRemove = async () => {
    if (!confirmDeleteAsset) return;
    const target = confirmDeleteAsset;
    setDeletingId(target.id);
    setError('');
    setNotice('');
    try {
      const result = await deleteMarketingAsset(target);
      if (!result.success) {
        setError(result.message || '削除に失敗しました。');
        return;
      }
      setConfirmDeleteAsset(null);
      setNotice(result.message || '素材を削除しました。');
      await load();
    } finally {
      setDeletingId(null);
    }
  };

  const openAsset = async (asset: MarketingAsset) => {
    setError('');
    if (asset.item_type === 'text' || (!asset.storage_path && !asset.external_url && asset.content_text)) {
      setPreviewTextAsset(asset);
      return;
    }
    try {
      const url = await getAssetViewUrl(asset);
      if (url) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else if (asset.content_text) {
        setPreviewTextAsset(asset);
      } else {
        setError('ファイルまたはリンクのURLを取得できませんでした。');
      }
    } catch (err: any) {
      setError(err.message || 'ファイルを開けませんでした。');
    }
  };

  const downloadTextAsset = (asset: MarketingAsset) => {
    const body = asset.content_text || '';
    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = asset.file_name || `${asset.title.replace(/[\\/:*?"<>|]/g, '_')}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleMigrateToSupabase = async () => {
    if (migrating || pendingLocalAssets.length === 0) return;
    setMigrating(true);
    setError('');
    setNotice('');
    setMigrationResult(null);
    setMigrationProgress({ current: 0, total: pendingLocalAssets.length, currentTitle: '準備中…' });

    try {
      const result = await migrateLocalAssetsToSupabase({
        items: pendingLocalAssets,
        userId,
        onProgress: (p) => setMigrationProgress(p),
      });
      setMigrationResult(result);

      if (result.failedItems.length === 0) {
        const totalOk = result.migratedCount + result.skippedDuplicateCount;
        setNotice(`ローカル保管データ ${totalOk} 件をすべてクラウド保管庫へ移行しました。`);
      } else {
        setError(
          `${result.migratedCount} 件は移行完了しましたが、${result.failedItems.length} 件は失敗したためローカルに残しています。下の詳細をご確認ください。`
        );
      }
      await load();
    } catch (err: any) {
      setError(err?.message || 'クラウド保管庫への移行中にエラーが発生しました。');
    } finally {
      setMigrating(false);
      setMigrationProgress(null);
    }
  };

  const pendingSummary = useMemo(() => {
    let fileCount = 0;
    let linkCount = 0;
    let totalBytes = 0;
    for (const item of pendingLocalAssets) {
      if (item.source === 'upload' || item.item_type === 'file') {
        fileCount += 1;
        totalBytes += Number(item.file_size_bytes || 0);
      } else {
        linkCount += 1;
      }
    }
    return {
      total: pendingLocalAssets.length,
      fileCount,
      linkCount,
      totalMb: (totalBytes / (1024 * 1024)).toFixed(1),
    };
  }, [pendingLocalAssets]);

  const filteredAssets = useMemo(() => {
    return assets.filter((asset) => {
      if (selectedTypeFilter !== 'all') {
        if (selectedTypeFilter === 'sales_doc') {
          if (asset.asset_type !== 'document') return false;
        } else if (selectedTypeFilter === 'website') {
          if (asset.asset_type !== 'website' && asset.asset_type !== 'landing_page') return false;
        } else if (asset.asset_type !== selectedTypeFilter) {
          return false;
        }
      }
      if (selectedSourceFilter === 'muse' && asset.source_type !== 'muse') {
        return false;
      }
      if (selectedSourceFilter === 'manual' && asset.source_type === 'muse') {
        return false;
      }
      if (selectedProductFilter !== 'all' && asset.product_id !== selectedProductFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = asset.title.toLowerCase().includes(q);
        const matchFileName = asset.file_name ? asset.file_name.toLowerCase().includes(q) : false;
        const matchNotes = asset.notes ? asset.notes.toLowerCase().includes(q) : false;
        const matchUrl = asset.external_url ? asset.external_url.toLowerCase().includes(q) : false;
        const matchText = asset.content_text ? asset.content_text.toLowerCase().includes(q) : false;
        if (!matchTitle && !matchFileName && !matchNotes && !matchUrl && !matchText) return false;
      }
      return true;
    });
  }, [assets, selectedTypeFilter, selectedSourceFilter, selectedProductFilter, searchQuery]);

  return (
    <section className="space-y-3.5 text-slate-800">
      {/* ── コンパクトヘッダー ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <Briefcase className="h-4 w-4 text-purple-700 shrink-0" />
          <h2 className="text-sm font-bold text-slate-900 shrink-0">資料・成果物保管庫</h2>
          <span className="hidden sm:inline text-xs text-slate-500 truncate">
            （営業資料・配布PDF・画像動画・投稿下書きのクラウド保管場所）
          </span>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer shadow-2xs shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-purple-600' : 'text-slate-500'}`} />
          <span>再読み込み</span>
        </button>
      </div>

      {/* DB未適用案内バナー */}
      {!isDbReady && <MigrationAlertBanner onRefresh={load} />}

      {/* 既存ローカル保管データのSupabase移行バナー */}
      {isDbReady && pendingSummary.total > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="rounded-xl bg-amber-100 p-2 text-amber-700 border border-amber-200 shrink-0">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div className="space-y-0.5">
                <p className="font-bold text-slate-900">
                  未移行のローカル保管データが見つかりました（合計 {pendingSummary.total} 件：ファイル {pendingSummary.fileCount} 件 / 約 {pendingSummary.totalMb} MB、外部リンク {pendingSummary.linkCount} 件）
                </p>
                <p className="text-[11px] text-amber-900/90">
                  他のブラウザ・別端末からも共有閲覧できるよう、クラウド保管庫へ1件ずつ検証しながら移行します。成功したデータのみローカルから削除され、失敗分はそのまま残ります。
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleMigrateToSupabase()}
              disabled={migrating}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white hover:bg-amber-100 px-4 py-2 text-xs font-bold text-amber-900 shadow-2xs transition cursor-pointer disabled:opacity-50 shrink-0"
            >
              <ArrowRightLeft className={`h-3.5 w-3.5 ${migrating ? 'animate-spin' : ''}`} />
              <span>{migrating ? 'クラウド保管庫へ移行中…' : 'クラウド保管庫へ移行'}</span>
            </button>
          </div>

          {migrationProgress && (
            <div className="space-y-1.5 rounded-xl bg-white/80 border border-amber-200 p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                <span>進行中: {migrationProgress.currentTitle}</span>
                <span>
                  {migrationProgress.current} / {migrationProgress.total} 件
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-amber-100 overflow-hidden">
                <div
                  className="h-full bg-amber-600 transition-all duration-200"
                  style={{
                    width: `${Math.round((migrationProgress.current / Math.max(1, migrationProgress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {migrationResult && migrationResult.failedItems.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-1.5 text-rose-900">
              <p className="font-bold text-[11px]">
                移行に失敗したアイテム（ローカルに保持されています・再試行可能）:
              </p>
              <ul className="space-y-1 text-[11px]">
                {migrationResult.failedItems.map((fail) => (
                  <li key={fail.id} className="flex flex-col sm:flex-row sm:items-center gap-1">
                    <span className="font-semibold">・{fail.title}:</span>
                    <span className="text-rose-700">{fail.error}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* メッセージ */}
      {(error || notice) && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl p-3.5 text-xs shadow-xs ${
            error
              ? 'border border-rose-200 bg-rose-50 text-rose-800'
              : 'border border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {error ? <X className="h-4 w-4 shrink-0 text-rose-600" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
            <span className="font-medium leading-relaxed">{error || notice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
            }}
            className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
            title="閉じる"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ── 2カラム構成: 左側アップロード / 右側資料一覧 ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 左側: かんたんアップロード＆登録フォーム (4カラム) */}
        <form onSubmit={(e) => void handleSubmit(e)} className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileUp className="h-4 w-4 text-purple-600" />
                営業資料・成果物を登録
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                PDF・提案書・画像動画・Webリンクをクラウド保管
              </p>
            </div>
            <span className="rounded-full bg-purple-50 px-2 py-0.5 text-[10px] font-semibold text-purple-700 border border-purple-200">
              クラウド保管
            </span>
          </div>

          {/* モード切替タブ */}
          <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setUploadMode('file');
                setExternalUrl('');
                setContentText('');
              }}
              className={`flex-1 py-1.5 px-2.5 rounded-lg transition flex items-center justify-center gap-1 cursor-pointer ${
                uploadMode === 'file' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              ファイル
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadMode('url');
                setFile(null);
                setContentText('');
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className={`flex-1 py-1.5 px-2.5 rounded-lg transition flex items-center justify-center gap-1 cursor-pointer ${
                uploadMode === 'url' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              URLリンク
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadMode('text');
                setFile(null);
                setExternalUrl('');
                setAssetType('draft');
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className={`flex-1 py-1.5 px-2.5 rounded-lg transition flex items-center justify-center gap-1 cursor-pointer ${
                uploadMode === 'text' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              テキスト
            </button>
          </div>

          {/* ファイル選択エリア */}
          {uploadMode === 'file' && (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*,video/*,text/html,application/zip,.csv,.txt,.xlsx,.xls"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) handleSelectFile(selected);
                }}
                className="hidden"
              />

              {!file ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) handleSelectFile(dropped);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center gap-2 cursor-pointer transition ${
                    isDragOver
                      ? 'border-purple-400 bg-purple-50/60'
                      : 'border-slate-300 bg-slate-50/70 hover:border-purple-400 hover:bg-purple-50/30'
                  }`}
                >
                  <div className="h-10 w-10 rounded-full bg-purple-100 flex items-center justify-center text-purple-700">
                    <Upload className="h-5 w-5" />
                  </div>
                  <div className="text-center">
                    <span className="text-xs font-bold text-slate-800">クリックしてファイルを選択</span>
                    <span className="text-xs text-slate-500 block mt-0.5">またはドラッグ＆ドロップ</span>
                  </div>
                  <p className="text-[10px] text-slate-500 text-center">
                    PDF提案書・会社案内・動画・画像（最大50MB）<br />
                    ファイル名から分類と名称を自動判別します
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-900 truncate">{file.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono shrink-0">
                        ({formatByteSize(file.size)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="text-slate-400 hover:text-rose-600 p-1 text-xs cursor-pointer"
                      title="取り消す"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-slate-600">自動分類:</span>
                    <span className="rounded bg-purple-100 px-2 py-0.5 font-bold text-purple-800 border border-purple-200">
                      {ASSET_TYPES.find((t) => t.value === assetType)?.label || assetType}
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-purple-700 hover:underline ml-auto text-[10px] cursor-pointer"
                    >
                      ファイルを変更
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* URLリンクモード */}
          {uploadMode === 'url' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Googleドライブ・Notion・DocSend・HP URL
              </label>
              <input
                type="url"
                value={externalUrl}
                onChange={(e) => handleUrlInput(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none"
                placeholder="https://drive.google.com/... または Notion / YouTube"
              />
              {externalUrl && (
                <div className="flex items-center gap-2 text-[11px] text-slate-600">
                  <span>判定分類:</span>
                  <span className="rounded bg-purple-100 px-2 py-0.5 font-bold text-purple-800 border border-purple-200">
                    {ASSET_TYPES.find((t) => t.value === assetType)?.label || assetType}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* テキストモード */}
          {uploadMode === 'text' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                成果物テキスト本文 <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={5}
                value={contentText}
                onChange={(e) => setContentText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none"
                placeholder="構成案・LPコピー・動画台本・レポート本文などを直接保存できます"
              />
            </div>
          )}

          {/* 資料名・用途 */}
          <div className="space-y-1">
            <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>資料名・タイトル <span className="text-rose-600">*</span></span>
              <span className="text-[10px] text-slate-500 font-normal">（自動補完・修正可）</span>
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none"
              placeholder="例: 会社案内 2026年最新版、業務改善提案書テンプレート"
            />
          </div>

          {/* メイン保存ボタン */}
          <button
            type="submit"
            disabled={
              saving ||
              !isDbReady ||
              (uploadMode === 'file' ? !file : uploadMode === 'url' ? !externalUrl.trim() : !contentText.trim())
            }
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 p-3 text-xs font-bold text-white shadow-xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Upload className="h-4 w-4" />
            {saving ? 'クラウド保管庫に保存中…' : '保管庫に保存する'}
          </button>
          {!saving && (
            !isDbReady ? (
              <p className="text-[11px] text-amber-700">
                ※ クラウド保存の準備が完了してから保存できます。
              </p>
            ) : (uploadMode === 'file' ? !file : uploadMode === 'url' ? !externalUrl.trim() : !contentText.trim()) ? (
              <p className="text-[11px] text-slate-500">
                ※ {uploadMode === 'file' ? 'ファイルを選択する' : uploadMode === 'url' ? '公開・共有URLを入力する' : 'テキスト内容を入力する'}と保存できます。
              </p>
            ) : null
          )}

          {/* 任意: 詳細紐付け設定 */}
          <div className="border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="w-full flex items-center justify-between py-1 text-xs text-slate-500 hover:text-slate-800 transition cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-purple-600" />
                任意設定（商品紐付け・分類変更・メモ）
              </span>
              {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs">
                <div>
                  <label className="block text-slate-600 mb-1">分類の手動変更</label>
                  <select
                    value={assetType}
                    onChange={(e) => setAssetType(e.target.value as AssetType)}
                    className={inputClass}
                  >
                    {ASSET_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">対象商品（販売商品・料金台帳）</label>
                  <select
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">指定しない</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.product_name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">補足メモ・営業活用用途</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className={inputClass}
                    placeholder="例: 初回商談用、送付用、契約時確認事項など"
                  />
                </div>
              </div>
            )}
          </div>
        </form>

        {/* 右側: 資料一覧・検索・クイック共有 (8カラム) */}
        <div className="lg:col-span-8 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-slate-900">保管中の営業資料・成果物一覧</h3>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-purple-700 font-bold border border-slate-200">
                  {filteredAssets.length} 件
                </span>
              </div>

              {/* グリッド/リスト切り替え */}
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 rounded-md transition cursor-pointer ${
                      viewMode === 'grid' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="グリッド表示"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 rounded-md transition cursor-pointer ${
                      viewMode === 'list' ? 'bg-white text-purple-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="リスト表示"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* クイック分類フィルターバー */}
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs">
              {[
                { id: 'all', label: 'すべて' },
                { id: 'document', label: '営業提案書・資料' },
                { id: 'image', label: '画像・バナー' },
                { id: 'video', label: '動画・Reels' },
                { id: 'website', label: 'HP・Web・LP' },
                { id: 'draft', label: 'コピー・下書き' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedTypeFilter(f.id)}
                  className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                    selectedTypeFilter === f.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* 検索・生成元・商品フィルター（5件以上または絞り込み中のみ表示） */}
            {(assets.length >= 5 || searchQuery.trim() || selectedTypeFilter !== 'all' || selectedSourceFilter !== 'all' || selectedProductFilter !== 'all') && (
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="資料名・ファイル名・本文・URLで検索"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-8 pr-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <select
                  value={selectedSourceFilter}
                  onChange={(e) => setSelectedSourceFilter(e.target.value as 'all' | 'muse' | 'manual')}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                >
                  <option value="all">すべての作成元</option>
                  <option value="muse">Muse自動登録のみ</option>
                  <option value="manual">手動登録のみ</option>
                </select>

                <select
                  value={selectedProductFilter}
                  onChange={(e) => setSelectedProductFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                >
                  <option value="all">すべての関連商品</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.product_name}</option>
                  ))}
                </select>
              </div>
            )}

            {loading ? (
              <CardGridSkeleton cards={4} />
            ) : filteredAssets.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 space-y-2">
                <p>該当する営業資料・保管成果物はありません。</p>
                <p className="text-[11px] text-slate-400">
                  左側のフォームから会社案内、提案書PDF、画像動画、またはドライブURLを登録してください。
                </p>
              </div>
            ) : viewMode === 'grid' ? (
              /* ── グリッド表示モード ── */
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-h-[560px] overflow-y-auto pr-1">
                {filteredAssets.map((asset) => {
                  const isVideo = asset.asset_type === 'video';
                  const isImage = asset.asset_type === 'image';
                  const isDoc = asset.asset_type === 'document';
                  const isCopied = copiedId === asset.id;
                  const isFile = asset.source === 'upload' || asset.item_type === 'file';
                  const sizeLabel = formatByteSize(asset.file_size_bytes);

                  return (
                    <div
                      key={asset.id}
                      className={`rounded-xl border bg-white p-4 flex flex-col justify-between gap-3 hover:border-purple-300 hover:shadow-xs transition shadow-2xs group ${
                        asset.is_local ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-slate-50 p-2 text-purple-600 border border-slate-200">
                              {isVideo ? <Film className="h-4 w-4 text-purple-600" /> : isImage ? <ImageIcon className="h-4 w-4 text-emerald-600" /> : isDoc ? <FileText className="h-4 w-4 text-amber-600" /> : <Globe className="h-4 w-4 text-sky-600" />}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                              {ASSET_TYPES.find((t) => t.value === asset.asset_type)?.label || asset.asset_type}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAsset(asset)}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded hover:bg-rose-50 transition cursor-pointer"
                            title="削除"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <h4 className="mt-2.5 text-xs font-bold text-slate-900 line-clamp-2 leading-relaxed">
                          {asset.title}
                        </h4>

                        {asset.file_name && asset.file_name !== asset.title && (
                          <p className="mt-0.5 text-[10px] text-slate-400 truncate" title={asset.file_name}>
                            {asset.file_name}
                          </p>
                        )}

                        {asset.notes && (
                          <p className="mt-1 text-[11px] text-slate-600 line-clamp-2 leading-normal bg-slate-50 p-1.5 rounded border border-slate-100">
                            {asset.notes}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {asset.source_type === 'muse' && (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                              <Sparkles className="h-2.5 w-2.5" />
                              Muse登録
                            </span>
                          )}
                          {asset.is_local ? (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                              <HardDrive className="h-2.5 w-2.5" />
                              {asset.legacySource === 'legacy_table' ? '旧テーブル（未移行）' : 'ローカル保管（未移行）'}
                            </span>
                          ) : isFile ? (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Cloud className="h-2.5 w-2.5" />
                              クラウド保管
                            </span>
                          ) : asset.item_type === 'text' ? (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <FileText className="h-2.5 w-2.5" />
                              テキスト成果物
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                              <Link2 className="h-2.5 w-2.5" />
                              外部共有リンク
                            </span>
                          )}
                          {sizeLabel && (
                            <span className="text-slate-500">・ {sizeLabel}</span>
                          )}
                        </div>
                      </div>

                      {/* アクションボタン群 */}
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void copyAssetLink(asset)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            isCopied
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
                          }`}
                          title={asset.item_type === 'text' && !asset.external_url ? '本文テキストをコピー' : isFile ? '7日間有効な署名付きURLをコピー' : '共有リンクをクリップボードにコピー'}
                        >
                          {isCopied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3 text-slate-500" />}
                          <span>{isCopied ? 'コピー完了' : asset.item_type === 'text' && !asset.external_url ? '本文コピー' : 'リンク取得'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void openAsset(asset)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition shadow-2xs cursor-pointer ml-auto"
                        >
                          {isFile ? <Download className="h-3 w-3" /> : asset.item_type === 'text' && !asset.external_url ? <FileText className="h-3 w-3" /> : <ExternalLink className="h-3 w-3" />}
                          <span>{asset.item_type === 'text' && !asset.external_url ? '本文を表示' : '開く / 閲覧'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* ── リスト表示モード ── */
              <ul className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto pr-1">
                {filteredAssets.map((asset) => {
                  const isCopied = copiedId === asset.id;
                  const isFile = asset.source === 'upload' || asset.item_type === 'file';
                  const sizeLabel = formatByteSize(asset.file_size_bytes);
                  return (
                    <li key={asset.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                            {ASSET_TYPES.find((t) => t.value === asset.asset_type)?.label}
                          </span>
                          {asset.source_type === 'muse' && (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-purple-100 text-purple-800 border border-purple-200">
                              <Sparkles className="h-2.5 w-2.5" />
                              Muse
                            </span>
                          )}
                          <span className="font-bold text-xs text-slate-900 truncate">{asset.title}</span>
                          {asset.is_local ? (
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                              ローカル保管（未移行）
                            </span>
                          ) : isFile ? (
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              クラウド保管{sizeLabel ? `・${sizeLabel}` : ''}
                            </span>
                          ) : asset.item_type === 'text' ? (
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              テキスト成果物
                            </span>
                          ) : (
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                              外部共有リンク
                            </span>
                          )}
                        </div>
                        {asset.notes && (
                          <p className="mt-1 text-[11px] text-slate-500 line-clamp-1">{asset.notes}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyAssetLink(asset)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs"
                        >
                          {isCopied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          <span>{isCopied ? 'コピー済' : asset.item_type === 'text' && !asset.external_url ? 'コピー' : 'リンク'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void openAsset(asset)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer shadow-2xs"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>{asset.item_type === 'text' && !asset.external_url ? '表示' : '開く'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAsset(asset)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* テキスト成果物プレビューモーダル */}
      {previewTextAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {previewTextAsset.source_type === 'muse' && (
                    <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                      <Sparkles className="h-3 w-3" />
                      Muse生成成果物
                    </span>
                  )}
                  <h3 className="text-sm font-bold text-slate-900 truncate">{previewTextAsset.title}</h3>
                </div>
                {previewTextAsset.notes && (
                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">{previewTextAsset.notes}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewTextAsset(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
                title="閉じる"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 bg-white">
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-4">
                {previewTextAsset.content_text || '（本文なし）'}
              </pre>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => void copyAssetLink(previewTextAsset)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>本文をコピー</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTextAsset(previewTextAsset)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-xs font-bold text-white cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>テキスト保存 (.md)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* インライン削除確認モーダル */}
      {confirmDeleteAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-2 text-rose-600 shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">資料・成果物を削除しますか？</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  「<span className="font-semibold text-slate-900">{confirmDeleteAsset.title}</span>」を保管庫から削除します。
                  {confirmDeleteAsset.storage_path ? 'クラウド保管庫上のファイルも同時に削除されます。' : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmDeleteAsset(null)}
                disabled={Boolean(deletingId)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void confirmAndRemove()}
                disabled={Boolean(deletingId)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
              >
                {deletingId ? '削除中…' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
