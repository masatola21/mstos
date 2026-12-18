import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSupabase, getAuthHeaders, getSessionUserFast } from '../../lib/supabaseClient';
import { Plus, Save, Trash2, Sparkles, RefreshCw, Globe, ExternalLink, Send, CheckCircle2, AlertCircle, Wrench, FileText, ArrowRight, Code2, Zap, Layers, Pencil, TrendingUp, BarChart2, Edit3, ChevronRight, ChevronDown, ChevronUp, Upload, Key, FileSpreadsheet, HelpCircle, X, Film, BookOpen, Image as ImageIcon, Eye, EyeOff, Search, ArrowUpDown, AlertTriangle } from 'lucide-react';
import { MEDIA_TEMPLATE_ARTICLES } from '../../data/mediaTemplateArticles';
import { HpProductListingManager } from './HpProductListingManager';
import { ListSkeleton } from '../common/LoadingSkeleton';
import { HelpTip } from '../common/HelpTip';
import { OverflowMenu, type OverflowMenuItem } from '../common/OverflowMenu';
import type { OwnMediaSubTab, SeoSubMode } from '../../utils/workspaceRoutePersistence';
import {
  buildCanonicalHpUrl,
  buildDeterministicSeoRecordId,
  deduplicateStoredSeoRecords,
  evaluateArticleSeoReadiness,
  findSeoRecordForArticle,
  findSeoRecordForPath,
  getSeoRecordDedupKey,
  mergeIncomingSeoRows,
  parseSeoCsv,
  resolvePageInfo,
  type MergeableSeoItem,
  type ParseCsvResult,
} from '../../utils/seoCsvParser';
import { parseVideoEmbed } from '../../utils/mediaVideoEmbed';
import type { VideoToArticleDraftPayload } from '../../utils/videoSocialLink';
import { loadKnowledgeItems } from '../../utils/storage';
import { fetchMarketingAssets, type MarketingAsset } from '../../services/marketingAssetService';
import type { KnowledgeItem } from '../../types/ai-president';
import { RESEARCH_KIND_LABELS, type ResearchProduct, type ResearchReference } from '../../utils/contentResearchContext';
import {
  LOCAL_SEO_PRESETS,
  buildOwnMediaArticlePrompt,
  type ArticleLengthMode,
  type ArticleToSnsDraftPayload,
} from '../../utils/articleSnsLink';
import {
  SMALL_COMPANY_SEO_PRESETS,
  matchSmallCompanySeoKeywords,
  splitKeywordList,
  syncArticleKeywordsPayload,
} from '../../utils/articleSeoPolicy';
import {
  isTimestampLikeSlug,
  buildReadableArticleSlug,
} from '../../utils/articleSlug';
import {
  HP_RELATED_SERVICE_OPTIONS,
  resolveArticleRelatedServicePayload,
  resolveRelatedServiceForProduct,
} from '../../utils/articleRelatedService';
import {
  SNS_ACCOUNTS_UPDATED_EVENT,
  dedupeSnsAccounts,
  fetchSnsAccountsRegistry,
  formatSnsAccountAsMaterialText,
  hasUsableSnsMaterial,
  isAutoFetchableSnsPlatform,
  isEligibleForArticleMaterialSelect,
  loadLocalSnsAccounts,
  normalizeSnsUrl,
  persistSnsAccountsRegistry,
  resolveLatestPostDisplay,
  safeDecodeDisplayUrl,
  sanitizeSnsPostText,
  type SnsAccountProfile,
  type SnsFetchStatus,
} from '../../utils/snsAccountsRegistry';
import { loadMasterProductsForMarketing } from '../../utils/marketingProductsLoader';
import { extractJsonObjectFromAiText, readAiChatResponseText } from '../../utils/aiChatResponse';
import {
  MAX_ARTICLE_IMAGE_BYTES,
  MAX_ARTICLE_IMAGE_SERVER_BYTES,
  OWN_MEDIA_IMAGES_BUCKET,
  buildArticleImageStoragePath,
  extensionForArticleImageMime,
  normalizeArticleImageMimeType,
} from '../../utils/articleImageUpload';

type Kind = 'media' | 'article' | 'product' | 'seo' | 'rewrite' | 'attribution';
type Row = {
  id: string;
  record_type: Kind;
  title: string;
  product_id: string | null;
  status: string | null;
  payload: Record<string, any>;
  updated_at: string;
};
type Product = ResearchProduct;
const kinds: Kind[] = ['media', 'article', 'product', 'seo', 'rewrite', 'attribution'];

// タブ構成（3つにスリム化）
const sections = [
  ['articles', '記事作成・HP公開'],
  ['settings', '自社HP・連携設定'],
  ['seo', 'SEO分析＆リライト管理'],
] as const;
type Tab = typeof sections[number][0];

const cls = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500';

const ARTICLE_CATEGORY_DEFAULT_IMAGE: Record<string, string> = {
  '経営改善・利益改善': '/images/service-strategy.jpg',
  '業務改善・業務効率化': '/images/service-it-dx.jpg',
  'マーケティング・集客': '/images/service-marketing.jpg',
  'IT・DX・AI活用': '/images/service-system.jpg',
  '新規事業・事業づくり': '/images/consulting-meeting.jpg',
};

const HP_ARTICLE_PRESET_IMAGES: Array<{ value: string; label: string }> = [
  { value: '/images/service-strategy.jpg', label: '経営戦略・ミーティング（標準）' },
  { value: '/images/service-it-dx.jpg', label: 'IT・業務改善ワーク' },
  { value: '/images/service-marketing.jpg', label: 'マーケティング・分析' },
  { value: '/images/service-system.jpg', label: 'システム開発・AI設計' },
  { value: '/images/consulting-meeting.jpg', label: '伴走コンサルティング面談' },
  { value: '/images/system-blueprint.jpg', label: '設計図・仕組み化イメージ' },
  { value: '/images/hero-consulting.jpg', label: 'コーポレートメインビジュアル' },
];

export function isPublishedArticleStatus(status?: string | null, publishStatus?: string | null): boolean {
  return (
    ['公開', 'published', '公開済み'].includes(String(status || '').trim()) ||
    ['公開', 'published', '公開済み'].includes(String(publishStatus || '').trim())
  );
}

export function getArticleBodyText(payload?: Record<string, any> | null): string {
  return String(payload?.body || payload?.content || '');
}

export function getArticleMetaDescription(payload?: Record<string, any> | null): string {
  return String(payload?.metaDescription || payload?.excerpt || '');
}

export function getArticleKeywordText(payload?: Record<string, any> | null): string {
  if (typeof payload?.keyword === 'string' && payload.keyword.trim()) {
    return payload.keyword.trim();
  }
  if (Array.isArray(payload?.keywords)) {
    return payload.keywords.map((k: any) => String(k || '').trim()).filter(Boolean).join(', ');
  }
  if (typeof payload?.keywords === 'string' && payload.keywords.trim()) {
    return payload.keywords.trim();
  }
  return '';
}

export { isTimestampLikeSlug, buildReadableArticleSlug };

export function isSampleSeoRecord(r: Pick<Row, 'title' | 'payload'>): boolean {
  const src = String(r.payload?.source || '').trim().toLowerCase();
  if (src === 'sample') return true;
  if (String(r.payload?.isSample || '').toLowerCase() === 'true') return true;
  if (src === 'gsc_api' || src === 'csv') return false;
  const text = `${r.title || ''} ${r.payload?.memo || ''} ${r.payload?.pageUrl || ''}`;
  return /(サンプル|sample|ダミー|dummy|テストデータ|テスト用|モック|mock|初期データ|example\.com)/i.test(text);
}

export interface SeoRecordBadgeInfo {
  kind: 'gsc_live' | 'gsc_cached' | 'csv' | 'sample' | 'manual';
  label: string;
  isRealData: boolean;
  badgeClass: string;
}

export function classifySeoRecordBadge(
  r: Pick<Row, 'title' | 'payload'>,
  isGoogleConnected: boolean,
): SeoRecordBadgeInfo {
  const src = String(r.payload?.source || '').trim().toLowerCase();
  if (src === 'gsc_api') {
    if (isGoogleConnected) {
      return {
        kind: 'gsc_live',
        label: 'GSC自動同期（実データ）',
        isRealData: true,
        badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-700',
      };
    }
    return {
      kind: 'gsc_cached',
      label: '過去Google同期データ（現在API未接続）',
      isRealData: true,
      badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
    };
  }
  if (src === 'csv') {
    return {
      kind: 'csv',
      label: 'CSV実データ（手動取込）',
      isRealData: true,
      badgeClass: 'bg-blue-50 border-blue-200 text-blue-700',
    };
  }
  if (isSampleSeoRecord(r)) {
    return {
      kind: 'sample',
      label: 'サンプル／テスト（非実データ）',
      isRealData: false,
      badgeClass: 'bg-rose-50 border-rose-200 text-rose-700',
    };
  }
  return {
    kind: 'manual',
    label: '手動入力（非自動データ）',
    isRealData: false,
    badgeClass: 'bg-slate-100 border-slate-300 text-slate-700',
  };
}

export const OwnMediaWorkspace: React.FC<{
  products: Product[];
  onAskAI?: (prompt: string) => void;
  strategyContext?: string;
  userId?: string;
  initialSubTab?: OwnMediaSubTab;
  initialSeoSubMode?: SeoSubMode;
  onSubTabChange?: (nextTab: OwnMediaSubTab, nextSeoSubMode: SeoSubMode) => void;
  hideReloadButton?: boolean;
  reloadTrigger?: number;
  initialArticleDraft?: VideoToArticleDraftPayload | null;
  onConsumeInitialArticleDraft?: () => void;
  onCreateSnsFromArticle?: (article: ArticleToSnsDraftPayload) => void;
}> = ({
  products: propProducts,
  onAskAI,
  strategyContext = '',
  userId: propUserId,
  initialSubTab = 'articles',
  initialSeoSubMode = 'seo',
  onSubTabChange,
  hideReloadButton = false,
  reloadTrigger = 0,
  initialArticleDraft,
  onConsumeInitialArticleDraft,
  onCreateSnsFromArticle,
}) => {
  const [products, setProducts] = useState<Product[]>(propProducts || []);
  const [tab, setTab] = useState<Tab>(initialSubTab || 'articles');
  const [rows, setRows] = useState<Row[]>([]);
  const [userId, setUserId] = useState(propUserId || '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [title, setTitle] = useState('');
  const [productId, setProductId] = useState('');
  const [payload, setPayload] = useState<Record<string, any>>({});
  const [form, setForm] = useState(false);
  const [saving, setSaving] = useState(false);

  // SEO分析＆リライト統合タブ用: サブモード ('seo' | 'content' | 'rewrite')
  const [seoSubMode, setSeoSubMode] = useState<'seo' | 'content' | 'rewrite'>(initialSeoSubMode || 'seo');

  // 記事一覧フィルタ・ソート・展開・3ステップエディタ
  const [articleSearch, setArticleSearch] = useState('');
  const [articleStatusFilter, setArticleStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [articleCategoryFilter, setArticleCategoryFilter] = useState<string>('all');
  const [articleSort, setArticleSort] = useState<'published_desc' | 'published_asc' | 'updated_desc'>('published_desc');
  const [expandedArticleIds, setExpandedArticleIds] = useState<Set<string>>(() => new Set());
  const [articleEditorStep, setArticleEditorStep] = useState<'basic' | 'body' | 'seo'>('basic');

  // SEOテーブルソート
  const [seoSortKey, setSeoSortKey] = useState<'impressions' | 'ctr' | 'avgPosition'>('impressions');
  const [seoSortDir, setSeoSortDir] = useState<'asc' | 'desc'>('desc');

  // アプリ内確認ダイアログ（window.confirm不使用）
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const selectOwnMediaTab = (nextTab: Tab) => {
    setTab(nextTab);
    setForm(false);
    setEditing(null);
    setNotice('');
    setError('');
    setAiNotice('');
    setAiError('');
    onSubTabChange?.(nextTab, seoSubMode);
  };

  const selectSeoMode = (nextMode: 'seo' | 'content' | 'rewrite') => {
    setSeoSubMode(nextMode);
    onSubTabChange?.(tab, nextMode);
  };

  useEffect(() => {
    if (initialSubTab && initialSubTab !== tab) {
      setTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (initialSeoSubMode && initialSeoSubMode !== seoSubMode) {
      setSeoSubMode(initialSeoSubMode);
    }
  }, [initialSeoSubMode]);

  // 記事作成の材料・SNS連携・AI生成状態
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeItem[]>(() => loadKnowledgeItems());
  const [assetRecords, setAssetRecords] = useState<MarketingAsset[]>([]);
  const [snsAccounts, setSnsAccounts] = useState<SnsAccountProfile[]>(() => loadLocalSnsAccounts());
  const [articleLength, setArticleLength] = useState<ArticleLengthMode>('deep');
  const [selectedKnowledgeId, setSelectedKnowledgeId] = useState<string>('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [selectedSnsAccountId, setSelectedSnsAccountId] = useState<string>('');
  const [refreshingSnsId, setRefreshingSnsId] = useState<string | null>(null);
  const [referencedSources, setReferencedSources] = useState<ResearchReference[]>([]);
  const [referenceNote, setReferenceNote] = useState<string>('');

  // AI自動生成状態
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [aiError, setAiError] = useState('');

  // CMS投稿状態
  const [cmsPosting, setCmsPosting] = useState<string | null>(null);
  const [cmsResult, setCmsResult] = useState<{ id: string; success: boolean; message: string; url?: string } | null>(null);

  // アイキャッチ画像アップロード状態
  const articleImageInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState('');
  const [showManualImageUrl, setShowManualImageUrl] = useState(false);

  // 自社公式HP / オウンドメディア URL設定（localStorage & Supabase連動）
  // メイン公式URL: https://corp.mstcorp.info / https://corp.mstcorp.info/media
  const [customSiteUrl, setCustomSiteUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('mst_official_site_url');
      if (saved && saved.startsWith('http')) return saved;
      return 'https://corp.mstcorp.info';
    }
    return 'https://corp.mstcorp.info';
  });

  const [customMediaUrl, setCustomMediaUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('mst_official_media_url');
      if (saved && saved.startsWith('http')) return saved;
      return 'https://corp.mstcorp.info/media';
    }
    return 'https://corp.mstcorp.info/media';
  });

  const [showUrlModal, setShowUrlModal] = useState<boolean>(false);
  const [tempSiteUrl, setTempSiteUrl] = useState<string>('');
  const [tempMediaUrl, setTempMediaUrl] = useState<string>('');
  const [savingUrlConfig, setSavingUrlConfig] = useState<boolean>(false);

  // SEO CSVインポート用ステート
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvParsed, setCsvParsed] = useState<ParseCsvResult | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvError, setCsvError] = useState('');

  // Google API自動連携用ステート（Search Console ＆ GA4）
  const [showGoogleModal, setShowGoogleModal] = useState(false);
  const [googleKeyJson, setGoogleKeyJson] = useState(() => {
    try { return localStorage.getItem('mst_google_sa_key') || ''; } catch { return ''; }
  });
  const [isGoogleConnected, setIsGoogleConnected] = useState(() => {
    try { return Boolean(localStorage.getItem('mst_google_sa_key')); } catch { return false; }
  });

  // Google Search Console 同期用ステート
  const [gscSyncing, setGscSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cleaningSeoDupes, setCleaningSeoDupes] = useState(false);
  const [seoDataFilter, setSeoDataFilter] = useState<'all' | 'real_only'>('all');

  // Vercel Deploy Hook テスト状態
  const [testingDeployHook, setTestingDeployHook] = useState(false);
  const [deployHookNotice, setDeployHookNotice] = useState<string | null>(null);
  const [showDeployHook, setShowDeployHook] = useState(false);
  const [showArticleAdvanced, setShowArticleAdvanced] = useState(false);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [showGoogleSetupGuide, setShowGoogleSetupGuide] = useState(false);

  const kickDeployHook = async (mediaId?: string | null): Promise<{ triggered: boolean; error?: string }> => {
    const targetMedia = media.find((m) => m.id === mediaId) || media[0] || DEFAULT_OFFICIAL_MEDIA;
    const hook = targetMedia?.payload?.vercelDeployHook;
    if (!hook || !hook.startsWith('https://')) {
      return { triggered: false };
    }
    try {
      await fetch(hook, { method: 'POST', mode: 'no-cors' });
      return { triggered: true };
    } catch (e: any) {
      console.warn('Deploy hook invocation failed:', e);
      return { triggered: false, error: e?.message || 'Network error' };
    }
  };

  const testVercelDeployHook = async (hookUrl?: string) => {
    const url = hookUrl || payload.vercelDeployHook;
    if (!url || !url.startsWith('https://')) {
      setDeployHookNotice('有効な公式HP自動更新URL（https://...）を入力してください。');
      return;
    }
    setTestingDeployHook(true);
    setDeployHookNotice(null);
    try {
      await fetch(url, { method: 'POST', mode: 'no-cors' });
      setDeployHookNotice('✅ 公式HPの更新反映を送信しました！まもなく最新内容が公開反映されます。');
    } catch (err: any) {
      setDeployHookNotice('⚠️ 自動更新リクエストに失敗しました: ' + (err.message || 'ネットワークエラー'));
    } finally {
      setTestingDeployHook(false);
    }
  };

  const load = async () => {
    const db = getSupabase();
    setLoading(true);
    setError('');
    if (!db) {
      setError('データベースに接続できません。接続状態を確認してください。');
      setLoading(false);
      return;
    }
    const user = await getSessionUserFast(db);
    if (!user) {
      setError('ログイン状態を確認できません。');
      setLoading(false);
      return;
    }
    setUserId(user.id);
    const [saved, knowRes, assetsRes, syncedSns, masterProdRes] = await Promise.all([
      db.from('mst_ai_acquisition_records').select('*').eq('user_id', user.id).in('record_type', kinds).order('updated_at', { ascending: false }),
      db.from('mst_ai_knowledge_items').select('payload').eq('user_id', user.id).order('updated_at', { ascending: false }),
      fetchMarketingAssets(user.id),
      fetchSnsAccountsRegistry(),
      loadMasterProductsForMarketing(db),
    ]);
    setSnsAccounts(dedupeSnsAccounts(syncedSns));
    if (!masterProdRes.error) {
      setProducts(masterProdRes.products);
    }
    const { data, error: e } = saved;
    if (e) {
      setError('自社メディアデータを読み込めませんでした: ' + e.message);
      setLoading(false);
      return;
    }

    if (knowRes.data && knowRes.data.length > 0) {
      const remoteKnow = knowRes.data
        .map((r: any) => r.payload as KnowledgeItem)
        .filter((k) => k && k.id && k.title);
      if (remoteKnow.length > 0) {
        setKnowledgeItems((prev) => {
          const map = new Map<string, KnowledgeItem>();
          [...remoteKnow, ...prev].forEach((item) => {
            if (item?.id && !map.has(item.id)) map.set(item.id, item);
          });
          return Array.from(map.values());
        });
      }
    }

    if (assetsRes.assets) {
      setAssetRecords(assetsRes.assets);
    }

    const rowsData = (data || []) as Row[];
    setRows(rowsData);

    // 保存済みの公式メディアレコードがあればURLを同期
    const officialRow = rowsData.find((r) => r.record_type === 'media' && (r.id === 'mst_official_corporate_hp' || (r.payload?.cms || '').includes('Astro') || (r.payload?.url || '').includes('mstcorp.info')));
    if (officialRow?.payload?.url) {
      setCustomSiteUrl(officialRow.payload.url);
      if (typeof window !== 'undefined') localStorage.setItem('mst_official_site_url', officialRow.payload.url);
    }
    if (officialRow?.payload?.mediaUrl) {
      setCustomMediaUrl(officialRow.payload.mediaUrl);
      if (typeof window !== 'undefined') localStorage.setItem('mst_official_media_url', officialRow.payload.mediaUrl);
    }

    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (reloadTrigger > 0) {
      void load();
    }
  }, [reloadTrigger]);

  useEffect(() => {
    if (Array.isArray(propProducts) && propProducts.length > 0) {
      setProducts(propProducts);
    }
  }, [propProducts]);

  useEffect(() => {
    const handleSnsUpdate = (e: Event) => {
      const detail = (e as CustomEvent<SnsAccountProfile[]>).detail;
      if (Array.isArray(detail)) {
        setSnsAccounts(dedupeSnsAccounts(detail));
      }
    };
    window.addEventListener(SNS_ACCOUNTS_UPDATED_EVENT, handleSnsUpdate);
    return () => {
      window.removeEventListener(SNS_ACCOUNTS_UPDATED_EVENT, handleSnsUpdate);
    };
  }, []);

  useEffect(() => {
    if (!initialArticleDraft) return;
    const nextLength: ArticleLengthMode = initialArticleDraft.articleLength === 'standard' ? 'standard' : 'deep';
    selectOwnMediaTab('articles');
    setArticleEditorStep('basic');
    setEditing(null);
    setTitle(initialArticleDraft.title || '');
    setProductId(initialArticleDraft.productId || '');
    setArticleLength(nextLength);
    setSelectedKnowledgeId('');
    setSelectedAssetId('');
    setSelectedSnsAccountId('');
    setReferencedSources([]);
    setReferenceNote('');
    const initialRelated = resolveArticleRelatedServicePayload({
      productId: initialArticleDraft.productId || '',
      products,
      hpProducts: allProducts,
      category: '経営改善・利益改善',
    });
    const initialKeywordSync = syncArticleKeywordsPayload({
      title: initialArticleDraft.title || '',
      keyword: initialArticleDraft.keyword || '',
      keywords: initialArticleDraft.keywords,
      category: '経営改善・利益改善',
      outline: initialArticleDraft.outline || '',
      body: initialArticleDraft.bodyDraft || '',
      sourceMemo: initialArticleDraft.sourceMemo || '',
    });
    setPayload({
      mediaId: media[0]?.id ?? DEFAULT_OFFICIAL_MEDIA.id,
      publishStatus: '下書き',
      category: '経営改善・利益改善',
      slug: '',
      keyword: initialKeywordSync.keyword,
      keywords: initialKeywordSync.keywords,
      outline: initialArticleDraft.outline || '',
      body: initialArticleDraft.bodyDraft || '',
      metaTitle: '',
      metaDescription: initialArticleDraft.metaDescription || '',
      cta: initialArticleDraft.cta || '',
      thumbnailUrl: '',
      videoUrl: initialArticleDraft.videoUrl || '',
      sourceMemo: initialArticleDraft.sourceMemo || '',
      articleLength: nextLength,
      relatedServiceName: initialRelated.relatedServiceName,
      relatedServiceHref: initialRelated.relatedServiceHref,
    });
    setForm(true);
    setNotice('');
    setError('');
    setAiError('');
    setCmsResult(null);
    setAiNotice(
      initialArticleDraft.sourceMemo
        ? `📣 ${initialArticleDraft.sourceLabel || 'SNS投稿'}の内容を読み込みました！「✨ AIで記事を一括生成する」を押すと、このSNSの要点を核に社内ナレッジ・商品情報を補ってボリュームのある記事へ展開します。`
        : '🎬 動画作成・SNS運用から動画データを読み込みました！「✨ AIで記事を一括生成する」を押すとこの動画内容をもとにSEO記事へ展開できます（動画URLがある場合はそのまま記事上部に埋め込まれます）。'
    );
    onConsumeInitialArticleDraft?.();
  }, [initialArticleDraft]);

  // 自社公式HP・オウンドメディア URL設定の保存
  const handleSaveUrlConfig = async () => {
    let cleanMediaUrl = tempMediaUrl.trim();
    let cleanSiteUrl = tempSiteUrl.trim();
    if (!cleanMediaUrl) {
      cleanMediaUrl = 'https://corp.mstcorp.info/media';
    }
    if (!cleanSiteUrl) {
      cleanSiteUrl = 'https://corp.mstcorp.info';
    }
    if (!cleanMediaUrl.startsWith('http://') && !cleanMediaUrl.startsWith('https://')) {
      cleanMediaUrl = `https://${cleanMediaUrl}`;
    }
    if (!cleanSiteUrl.startsWith('http://') && !cleanSiteUrl.startsWith('https://')) {
      cleanSiteUrl = `https://${cleanSiteUrl}`;
    }

    setSavingUrlConfig(true);
    try {
      setCustomSiteUrl(cleanSiteUrl);
      setCustomMediaUrl(cleanMediaUrl);
      if (typeof window !== 'undefined') {
        localStorage.setItem('mst_official_site_url', cleanSiteUrl);
        localStorage.setItem('mst_official_media_url', cleanMediaUrl);
      }

      const db = getSupabase();
      if (db && userId) {
        const targetMediaId = 'mst_official_corporate_hp';
        const existing = media.find((m) => m.id === targetMediaId) || DEFAULT_OFFICIAL_MEDIA;
        const newPayload = {
          ...existing.payload,
          url: cleanSiteUrl,
          mediaUrl: cleanMediaUrl,
        };
        await db.from('mst_ai_acquisition_records').upsert({
          user_id: userId,
          id: targetMediaId,
          record_type: 'media',
          title: existing.title || '有限会社MST 公式オウンドメディア / コーポレートHP',
          status: '連携稼働中',
          payload: newPayload,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,id' });

        setRows((prev) => {
          const others = prev.filter((r) => r.id !== targetMediaId);
          return [
            {
              id: targetMediaId,
              record_type: 'media',
              title: existing.title || '有限会社MST 公式オウンドメディア / コーポレートHP',
              product_id: null,
              status: '連携稼働中',
              payload: newPayload,
              updated_at: new Date().toISOString(),
            } as Row,
            ...others,
          ];
        });
      }

      setNotice(`✅ 自社公式HPの公開先URLを「${cleanMediaUrl}」に更新しました。`);
      setShowUrlModal(false);
    } catch (e: any) {
      setError('URL設定の保存に失敗しました: ' + (e.message || ''));
    } finally {
      setSavingUrlConfig(false);
    }
  };

  const DEFAULT_OFFICIAL_MEDIA: Row = useMemo(() => ({
    id: 'mst_official_corporate_hp',
    record_type: 'media',
    title: '有限会社MST 公式オウンドメディア / コーポレートHP',
    product_id: null,
    status: '連携稼働中',
    payload: {
      url: customSiteUrl,
      mediaUrl: customMediaUrl,
      mediaType: '自社公式メディア / コーポレートHP',
      cms: 'Astro + Supabase (Vercel) / Google Antigravity',
      githubRepo: 'mst-corporate-website (/hp)',
      connectionType: 'supabase_direct',
      target: '中小企業・小規模事業者の経営者・事業責任者',
      purpose: '現場実践の利益改善・業務標準化・DX/AIノウハウの発信とリード獲得',
      vercelDeployHook: '',
    },
    updated_at: new Date().toISOString(),
  }), [customSiteUrl, customMediaUrl]);

  // ユーザー指示に基づき、他のメディアは全統合・排除し、メインの公式自社メディア1本に集約
  const media = useMemo(() => {
    const saved = rows.find((r) => r.id === DEFAULT_OFFICIAL_MEDIA.id);
    if (!saved) return [DEFAULT_OFFICIAL_MEDIA];
    return [{
      ...DEFAULT_OFFICIAL_MEDIA,
      title: saved.title || DEFAULT_OFFICIAL_MEDIA.title,
      payload: { ...DEFAULT_OFFICIAL_MEDIA.payload, ...saved.payload, url: customSiteUrl, mediaUrl: customMediaUrl },
    }];
  }, [DEFAULT_OFFICIAL_MEDIA, rows, customSiteUrl, customMediaUrl]);

  const articles = useMemo(() => rows.filter((r) => r.record_type === 'article'), [rows]);
  const publishedArticles = useMemo(
    () =>
      articles.filter(
        (a) =>
          isPublishedArticleStatus(a.status, a.payload?.publishStatus) ||
          Boolean(a.payload?.publishedUrl)
      ),
    [articles],
  );
  const allProducts = useMemo(
    () =>
      rows
        .filter((r) => r.record_type === 'product')
        .sort(
          (a, b) =>
            Number(a.payload?.sortOrder || 999) - Number(b.payload?.sortOrder || 999) ||
            String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
        ),
    [rows],
  );
  const publishedProducts = useMemo(
    () =>
      allProducts.filter((r) =>
        isPublishedArticleStatus(r.status, r.payload?.publishStatus)
      ),
    [allProducts],
  );
  const hasDeployHook = useMemo(
    () => Boolean(media[0]?.payload?.vercelDeployHook?.startsWith('https://')),
    [media],
  );
  const seoList = useMemo(() => rows.filter((r) => r.record_type === 'seo'), [rows]);
  const sampleSeoRecords = useMemo(() => seoList.filter((r) => isSampleSeoRecord(r)), [seoList]);
  const displayedSeoList = useMemo(
    () => (isGoogleConnected ? seoList.filter((r) => !isSampleSeoRecord(r)) : seoList),
    [seoList, isGoogleConnected],
  );
  const dedupedSeo = useMemo(() => deduplicateStoredSeoRecords(displayedSeoList, articles), [displayedSeoList, articles]);
  const seoBreakdown = useMemo(() => {
    let gsc = 0;
    let csv = 0;
    let manual = 0;
    let sample = 0;
    dedupedSeo.unique.forEach((r) => {
      const badge = classifySeoRecordBadge(r, isGoogleConnected);
      if (badge.kind === 'gsc_live' || badge.kind === 'gsc_cached') gsc += 1;
      else if (badge.kind === 'csv') csv += 1;
      else if (badge.kind === 'sample') sample += 1;
      else manual += 1;
    });
    return {
      total: dedupedSeo.unique.length,
      gsc,
      csv,
      manual,
      sample,
      realTotal: gsc + csv,
      nonRealTotal: manual + sample,
    };
  }, [dedupedSeo.unique, isGoogleConnected]);
  const visibleSeoRows = useMemo(
    () =>
      seoDataFilter === 'real_only'
        ? dedupedSeo.unique.filter((r) => classifySeoRecordBadge(r, isGoogleConnected).isRealData)
        : dedupedSeo.unique,
    [dedupedSeo.unique, seoDataFilter, isGoogleConnected],
  );
  const rewriteList = useMemo(() => rows.filter((r) => r.record_type === 'rewrite'), [rows]);

  const reset = () => {
    setEditing(null);
    setTitle('');
    setProductId('');
    setArticleLength('deep');
    setSelectedKnowledgeId('');
    setSelectedAssetId('');
    setReferencedSources([]);
    setReferenceNote('');
    setPayload(
      tab === 'articles'
        ? {
            mediaId: media[0]?.id ?? DEFAULT_OFFICIAL_MEDIA.id,
            publishStatus: '下書き',
            category: '経営改善・利益改善',
            slug: '',
            body: '',
            outline: '',
            metaTitle: '',
            metaDescription: '',
            keyword: '',
            keywords: [],
            thumbnailUrl: '',
            videoUrl: '',
            sourceMemo: '',
            articleLength: 'deep',
            relatedServiceName: '',
            relatedServiceHref: '',
          }
        : tab === 'settings'
        ? {
            url: customSiteUrl,
            mediaUrl: customMediaUrl,
            cms: 'Astro + Supabase (Vercel) / Google Antigravity',
            target: '',
            purpose: '',
            connectionType: 'supabase_direct',
            vercelDeployHook: '',
          }
        : {}
    );
    setForm(true);
    setArticleEditorStep('basic');
    setNotice('');
    setError('');
    setAiNotice('');
    setAiError('');
    setCmsResult(null);
    setImageUploadError('');
    setShowManualImageUrl(false);
  };

  const edit = (r: Row) => {
    setEditing(r);
    setTitle(r.title);
    setProductId(r.product_id || '');
    setArticleLength(r.payload?.articleLength === 'standard' ? 'standard' : 'deep');
    setSelectedKnowledgeId(r.payload?.selectedKnowledgeId || '');
    setSelectedAssetId(r.payload?.selectedAssetId || '');
    setReferencedSources([]);
    setReferenceNote('');
    const initialImage = r.payload?.heroImage || r.payload?.thumbnailUrl || r.payload?.eyecatchImage || r.payload?.thumbnail || r.payload?.image || '';
    const resolvedRelated =
      r.record_type === 'article'
        ? resolveArticleRelatedServicePayload({
            productId: r.product_id,
            products,
            hpProducts: allProducts,
            category: r.payload?.category,
            currentRelatedServiceName: r.payload?.relatedServiceName,
            currentRelatedServiceHref: r.payload?.relatedServiceHref,
          })
        : null;
    const syncedBody = getArticleBodyText(r.payload);
    const syncedMetaDescription = getArticleMetaDescription(r.payload);
    const syncedKeyword = getArticleKeywordText(r.payload);
    const existingKeywords = splitKeywordList(r.payload?.keywords);
    const syncedKeywords =
      existingKeywords.length > 0
        ? existingKeywords
        : matchSmallCompanySeoKeywords({
            title: r.title,
            keyword: syncedKeyword,
            category: r.payload?.category,
            outline: r.payload?.outline,
            body: syncedBody,
            sourceMemo: r.payload?.sourceMemo,
          });
    const isPub = isPublishedArticleStatus(r.status, r.payload?.publishStatus);
    const resolvedMediaId = r.payload?.mediaId || (media[0]?.id ?? DEFAULT_OFFICIAL_MEDIA.id);
    setPayload({
      ...(r.payload || {}),
      ...(r.record_type === 'article'
        ? {
            mediaId: resolvedMediaId,
            body: syncedBody,
            content: syncedBody,
            metaDescription: syncedMetaDescription,
            excerpt: syncedMetaDescription,
            keyword: syncedKeyword,
            keywords: syncedKeywords,
            publishStatus: isPub ? '公開' : (r.payload?.publishStatus || '下書き'),
          }
        : {}),
      thumbnailUrl: initialImage,
      heroImage: initialImage,
      ...(resolvedRelated
        ? {
            relatedServiceName: resolvedRelated.relatedServiceName,
            relatedServiceHref: resolvedRelated.relatedServiceHref,
          }
        : {}),
    });
    setForm(true);
    setArticleEditorStep('basic');
    setNotice('');
    setError('');
    setAiNotice('');
    setAiError('');
    setCmsResult(null);
    setImageUploadError('');
    setShowManualImageUrl(false);
  };

  const readBlobAsDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('画像ファイルの読み込みに失敗しました。'));
      reader.readAsDataURL(blob);
    });

  const optimizeArticleImageIfNeeded = async (
    file: File,
  ): Promise<{ blob: Blob; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; ext: 'jpg' | 'png' | 'webp' | 'gif' }> => {
    const normalized = normalizeArticleImageMimeType(file.type);
    if (!normalized) {
      throw new Error('対応している画像形式は JPG / PNG / WebP / GIF です。');
    }

    if (normalized === 'image/gif' || file.size <= 2.4 * 1024 * 1024) {
      if (file.size > MAX_ARTICLE_IMAGE_BYTES) {
        throw new Error('画像サイズは10MB以下にしてください。');
      }
      return {
        blob: file,
        mimeType: normalized,
        ext: extensionForArticleImageMime(normalized),
      };
    }

    if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
      if (file.size > MAX_ARTICLE_IMAGE_BYTES) {
        throw new Error('画像サイズは10MB以下にしてください。');
      }
      return {
        blob: file,
        mimeType: normalized,
        ext: extensionForArticleImageMime(normalized),
      };
    }

    const bitmap = await createImageBitmap(file);
    try {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width || 1, bitmap.height || 1));
      const width = Math.max(1, Math.round((bitmap.width || maxDim) * scale));
      const height = Math.max(1, Math.round((bitmap.height || maxDim) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob: file, mimeType: normalized, ext: extensionForArticleImageMime(normalized) };
      }
      ctx.drawImage(bitmap, 0, 0, width, height);

      const targetMime: 'image/webp' | 'image/jpeg' = normalized === 'image/png' ? 'image/webp' : 'image/jpeg';
      const targetExt = extensionForArticleImageMime(targetMime);
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), targetMime, 0.86),
      );
      if (compressed && compressed.size > 0 && compressed.size < file.size) {
        return { blob: compressed, mimeType: targetMime, ext: targetExt };
      }
      return { blob: file, mimeType: normalized, ext: extensionForArticleImageMime(normalized) };
    } finally {
      bitmap.close?.();
    }
  };

  const handleArticleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingImage(true);
    setImageUploadError('');

    try {
      const prepared = await optimizeArticleImageIfNeeded(file);
      const db = getSupabase();
      let uploadedUrl = '';
      let directErrorMessage = '';

      // 1. 認証済みクライアントから直接 Supabase 公開バケットへアップロード
      if (db && userId) {
        const storagePath = buildArticleImageStoragePath(
          userId,
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : Math.random().toString(36).slice(2, 10),
          prepared.ext,
        );
        const { error: storageErr } = await db.storage
          .from(OWN_MEDIA_IMAGES_BUCKET)
          .upload(storagePath, prepared.blob, {
            contentType: prepared.mimeType,
            upsert: false,
          });
        if (!storageErr) {
          const { data: pubData } = db.storage.from(OWN_MEDIA_IMAGES_BUCKET).getPublicUrl(storagePath);
          if (pubData?.publicUrl) {
            uploadedUrl = pubData.publicUrl;
          }
        } else {
          directErrorMessage = storageErr.message || '';
        }
      }

      // 2. バケット未作成等の場合はサーバー経由で公開バケット自動作成＋保存
      if (!uploadedUrl) {
        if (prepared.blob.size > MAX_ARTICLE_IMAGE_SERVER_BYTES) {
          throw new Error('サーバー経由でのアップロード上限（3MB）を超えています。少し小さめの画像をお選びください。');
        }
        const dataUrl = await readBlobAsDataUrl(prepared.blob);
        const authHeaders = await getAuthHeaders();
        const res = await fetch('/api/marketing/upload-article-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ dataUrl, filename: file.name }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success || !data?.url) {
          throw new Error(data?.error || directErrorMessage || '画像のアップロードに失敗しました。');
        }
        uploadedUrl = data.url;
      }

      setPayload((p) => ({ ...p, thumbnailUrl: uploadedUrl, heroImage: uploadedUrl }));
      setNotice('アイキャッチ画像をアップロードしました。');
    } catch (err: any) {
      setImageUploadError(err?.message || '画像のアップロードに失敗しました。');
    } finally {
      setUploadingImage(false);
    }
  };

  const save = async (e?: React.FormEvent, customPayload?: Record<string, any>) => {
    if (e) e.preventDefault();
    if (!title.trim()) {
      setError('名称を入力してください。');
      return;
    }

    const rawPayload = customPayload || payload;
    const rawVideoMeta = tab === 'articles' ? parseVideoEmbed(rawPayload.videoUrl) : null;
    const autoYoutubeThumb = rawVideoMeta?.provider === 'youtube' ? String(rawVideoMeta.thumbnailUrl || '').trim() : '';
    const cleanThumbnail =
      tab === 'articles'
        ? String(rawPayload.thumbnailUrl || rawPayload.heroImage || autoYoutubeThumb || '').trim()
        : '';
    const cleanBody = tab === 'articles' ? getArticleBodyText(rawPayload) : '';
    const cleanMetaDesc = tab === 'articles' ? getArticleMetaDescription(rawPayload) : '';
    const resolvedRelated =
      tab === 'articles'
        ? resolveArticleRelatedServicePayload({
            productId: productId || null,
            products,
            hpProducts: allProducts,
            category: rawPayload.category,
            currentRelatedServiceName: rawPayload.relatedServiceName,
            currentRelatedServiceHref: rawPayload.relatedServiceHref,
          })
        : null;
    const articleKeywordSync =
      tab === 'articles'
        ? syncArticleKeywordsPayload({
            title: title.trim(),
            keyword: rawPayload.keyword,
            keywords: rawPayload.keywords,
            category: rawPayload.category,
            outline: rawPayload.outline,
            body: cleanBody,
            sourceMemo: rawPayload.sourceMemo,
          })
        : null;
    const resolvedSlug =
      tab === 'articles'
        ? buildReadableArticleSlug({
            title: title.trim(),
            slug: rawPayload.slug,
            existingId: editing?.id,
            keyword: articleKeywordSync?.keyword || rawPayload.keyword,
            keywords: articleKeywordSync?.keywords || rawPayload.keywords,
            category: rawPayload.category,
          })
        : rawPayload.slug;
    const payloadToSave: Record<string, any> = {
      ...rawPayload,
      ...(tab === 'articles'
        ? {
            slug: resolvedSlug,
            body: cleanBody,
            content: cleanBody,
            metaDescription: cleanMetaDesc,
            excerpt: cleanMetaDesc,
            keyword: articleKeywordSync?.keyword || '',
            keywords: articleKeywordSync?.keywords || [],
            articleLength,
            selectedKnowledgeId,
            selectedAssetId,
            thumbnailUrl: cleanThumbnail,
            heroImage: cleanThumbnail,
            relatedServiceName: resolvedRelated?.relatedServiceName || '',
            relatedServiceHref: resolvedRelated?.relatedServiceHref || '',
          }
        : {}),
    };

    if (tab === 'settings' && !payloadToSave.url?.trim()) {
      setError('メディア・HPのURLを入力してください。');
      return;
    }
    if (tab === 'settings') {
      const cleanUrl = String(payloadToSave.url || '').trim().replace(/\/+$/, '') || 'https://corp.mstcorp.info';
      const cleanMediaUrl = String(payloadToSave.mediaUrl || `${cleanUrl}/media`).trim().replace(/\/+$/, '');
      payloadToSave.url = cleanUrl;
      payloadToSave.mediaUrl = cleanMediaUrl;
    }
    if (tab === 'articles' && !payloadToSave.mediaId) {
      payloadToSave.mediaId = media[0]?.id ?? DEFAULT_OFFICIAL_MEDIA.id;
    }

    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続してログインしてください。');
      return;
    }
    setSaving(true);
    setError('');
    const id = editing?.id || `${tab === 'settings' ? 'media' : tab === 'articles' ? 'article' : tab}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const currentRecordType: Kind = tab === 'settings' ? 'media' : tab === 'articles' ? 'article' : tab === 'seo' ? (seoSubMode === 'rewrite' ? 'rewrite' : 'seo') : (tab as Kind);
    const status = currentRecordType === 'article' ? payloadToSave.publishStatus || '下書き' : payloadToSave.status || null;

    const row = {
      user_id: userId,
      id,
      record_type: currentRecordType,
      title: title.trim(),
      product_id: productId || null,
      status,
      payload: payloadToSave,
      updated_at: new Date().toISOString(),
    };

    const { error: saveError } = await db.from('mst_ai_acquisition_records').upsert(row, { onConflict: 'user_id,id' });
    setSaving(false);
    if (saveError) {
      setError('保存できませんでした: ' + saveError.message);
      return;
    }
    if (currentRecordType === 'media' && payloadToSave.url) {
      setCustomSiteUrl(payloadToSave.url);
      setCustomMediaUrl(payloadToSave.mediaUrl || `${payloadToSave.url}/media`);
      if (typeof window !== 'undefined') {
        localStorage.setItem('mst_official_site_url', payloadToSave.url);
        localStorage.setItem('mst_official_media_url', payloadToSave.mediaUrl || `${payloadToSave.url}/media`);
      }
    }
    setRows((p) => [{ ...row } as Row, ...p.filter((r) => r.id !== id)]);
    setForm(false);
    setEditing(null);

    if (currentRecordType === 'article' && status === '公開') {
      const deployRes = await kickDeployHook(payloadToSave.mediaId);
      setNotice(
        '保存しました。' +
          (deployRes.triggered
            ? '（HPの静的HTML / サイトマップ更新デプロイも自動送信しました）'
            : '（HPのブラウザ表示には即時反映されます）'),
      );
      return;
    }

    setNotice('保存しました。');
  };

  // SEO CSVファイル読み込み・解析ハンドラー
  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFile(file);
    setCsvError('');

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = String(event.target?.result || '');
        const parsed = parseSeoCsv(text, articles);
        if (parsed.errors.length > 0) {
          setCsvError(parsed.errors.join(' '));
        } else if (parsed.rows.length === 0) {
          setCsvError('データ行が見つかりませんでした。Search ConsoleのCSVファイルかご確認ください。');
        } else {
          setCsvParsed(parsed);
        }
      } catch (err: any) {
        setCsvError('ファイルの読み込みに失敗しました: ' + (err?.message || err));
      }
    };
    reader.onerror = () => setCsvError('ファイルの読み込みに失敗しました。');
    reader.readAsText(file, 'utf-8');
  };

  // SEO CSV一括取り込み保存ハンドラー
  const handleImportCsv = async () => {
    if (!csvParsed || csvParsed.rows.length === 0 || !userId) return;
    const db = getSupabase();
    if (!db) { setError('データベースに接続してください。'); return; }

    setCsvImporting(true);
    setCsvError('');
    try {
      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
      const mergedRows = mergeIncomingSeoRows(csvParsed.rows, articles);
      const obsoleteIdSet = new Set<string>();

      const newRows: Row[] = mergedRows.map((item) => {
        const existingPrimary = dedupedSeo.keyToRecord.get(item.targetKey);
        const id = existingPrimary?.id || buildDeterministicSeoRecordId(item.targetKey);
        seoList.forEach((existing) => {
          if (existing.id !== id && getSeoRecordDedupKey(existing, articles) === item.targetKey) {
            obsoleteIdSet.add(existing.id);
          }
        });
        const displayLabel = item.resolvedTitle || (item.targetType === 'query' ? `🔍 ${item.target}` : (item.matchedArticleTitle || item.target));
        const pageUrl = item.targetType === 'page' ? (item.canonicalUrl || buildCanonicalHpUrl(item.target, customSiteUrl || 'https://corp.mstcorp.info') || item.target) : '';
        return {
          user_id: userId,
          id,
          record_type: 'seo' as Kind,
          title: `${today} ${displayLabel.slice(0, 40)}`,
          product_id: null,
          status: null,
          payload: {
            ...(existingPrimary?.payload?.leads ? { leads: existingPrimary.payload.leads } : {}),
            articleId: item.matchedArticleId || existingPrimary?.payload?.articleId || '',
            impressions: String(item.impressions),
            clicks: String(item.clicks),
            avgPosition: String(item.avgPosition),
            ctr: `${item.ctr}%`,
            source: 'csv',
            pageUrl,
            cleanPath: item.cleanPath || '',
            query: item.targetType === 'query' ? item.target : '',
            resolvedTitle: displayLabel,
            memo: `Search Console CSVより一括取り込み（${item.targetType === 'query' ? '検索クエリ' : 'ページ別'}）`,
          },
          updated_at: nowIso,
        };
      });

      const { error: upsertErr } = await db.from('mst_ai_acquisition_records').upsert(newRows, { onConflict: 'user_id,id' });
      if (upsertErr) throw upsertErr;

      const obsoleteIds = Array.from(obsoleteIdSet);
      if (obsoleteIds.length > 0) {
        await db.from('mst_ai_acquisition_records').delete().eq('user_id', userId).in('id', obsoleteIds);
      }

      const replaceOrRemoveIds = new Set([...newRows.map((n) => n.id), ...obsoleteIds]);
      setRows((prev) => [...newRows, ...prev.filter((r) => !replaceOrRemoveIds.has(r.id))]);
      setShowCsvModal(false);
      setCsvParsed(null);
      setCsvFile(null);
      setNotice(`${newRows.length} 件のSEO実績データを反映しました（同一ページ・クエリは重複せず最新値に更新）。`);
    } catch (err: any) {
      setCsvError('取り込みに失敗しました: ' + (err?.message || err));
    } finally {
      setCsvImporting(false);
    }
  };

  // Google APIキー保存ハンドラー
  const handleSaveGoogleKey = () => {
    setError('');
    try {
      if (!googleKeyJson.trim()) {
        localStorage.removeItem('mst_google_sa_key');
        setIsGoogleConnected(false);
        setNotice('Google連携設定を解除しました。');
        setShowGoogleModal(false);
        return;
      }
      const parsed = JSON.parse(googleKeyJson);
      if (!parsed.client_email || !parsed.private_key) {
        throw new Error('サービスアカウントのJSON形式が正しくありません（client_email または private_key が見当たりません）。');
      }
      localStorage.setItem('mst_google_sa_key', googleKeyJson.trim());
      setIsGoogleConnected(true);
      setNotice(`Google Cloud サービスアカウント（${parsed.client_email}）との連携キーを保存しました！`);
      setShowGoogleModal(false);
    } catch (err: any) {
      setError('Google連携キーの保存エラー: ' + (err?.message || 'JSONの解析に失敗しました。'));
    }
  };

  // Google Search Console API から SEO実績を自動同期
  const handleSyncGsc = async () => {
    const keyJson = googleKeyJson || (() => { try { return localStorage.getItem('mst_google_sa_key') || ''; } catch { return ''; } })();
    setError('');
    if (!keyJson) {
      setError('Google検索データの連携設定からサービスアカウントキーを登録してください。');
      setShowGoogleModal(true);
      return;
    }
    setGscSyncing(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/seo/sync-gsc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          serviceAccountKey: keyJson,
          siteUrl: customSiteUrl || 'https://corp.mstcorp.info',
          dimension: 'page',
          days: 28,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error((err as any)?.error || 'データ取得に失敗しました。');
      }
      const data = await res.json() as { rows: Array<{ keys: string[]; clicks: number; impressions: number; ctr: number; position: number }>; startDate: string; endDate: string };
      const db = getSupabase();
      if (!db || !userId) throw new Error('データベースに接続してください。');
      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();

      const rawItems: MergeableSeoItem[] = data.rows.map((r) => {
        const target = r.keys?.[0] || '';
        const resolved = resolvePageInfo(target, articles);
        return {
          target,
          targetType: resolved.pageType === 'query' ? 'query' : 'page',
          impressions: r.impressions,
          clicks: r.clicks,
          avgPosition: r.position,
          ctr: r.ctr,
          matchedArticleId: resolved.matchedArticleId,
          matchedArticleTitle: resolved.matchedArticleTitle,
          resolvedTitle: resolved.displayName,
          cleanPath: resolved.cleanPath,
        };
      });

      const mergedRows = mergeIncomingSeoRows(rawItems, articles);
      const obsoleteIdSet = new Set<string>();

      const newRows: Row[] = mergedRows.map((item) => {
        const existingPrimary = dedupedSeo.keyToRecord.get(item.targetKey);
        const id = existingPrimary?.id || buildDeterministicSeoRecordId(item.targetKey);
        seoList.forEach((existing) => {
          if (existing.id !== id && getSeoRecordDedupKey(existing, articles) === item.targetKey) {
            obsoleteIdSet.add(existing.id);
          }
        });
        const pageUrl = item.canonicalUrl || buildCanonicalHpUrl(item.target, customSiteUrl || 'https://corp.mstcorp.info') || item.target;
        const resolved = resolvePageInfo(pageUrl, articles);
        return {
          user_id: userId,
          id,
          record_type: 'seo' as Kind,
          title: `${today} ${resolved.displayName.slice(0, 40)}`,
          product_id: null,
          status: null,
          payload: {
            ...(existingPrimary?.payload?.leads ? { leads: existingPrimary.payload.leads } : {}),
            articleId: item.matchedArticleId || resolved.matchedArticleId || existingPrimary?.payload?.articleId || '',
            impressions: String(item.impressions),
            clicks: String(item.clicks),
            avgPosition: String(item.avgPosition),
            ctr: `${item.ctr}%`,
            source: 'gsc_api',
            pageUrl,
            cleanPath: resolved.cleanPath,
            pageType: resolved.pageType,
            resolvedTitle: resolved.displayName,
            memo: `Search Console API自動同期（${data.startDate}〜${data.endDate}）`,
          },
          updated_at: nowIso,
        };
      });

      if (newRows.length > 0) {
        await db.from('mst_ai_acquisition_records').upsert(newRows, { onConflict: 'user_id,id' });
        const obsoleteIds = Array.from(obsoleteIdSet);
        if (obsoleteIds.length > 0) {
          await db.from('mst_ai_acquisition_records').delete().eq('user_id', userId).in('id', obsoleteIds);
        }
        const replaceOrRemoveIds = new Set([...newRows.map((n) => n.id), ...obsoleteIds]);
        setRows((prev) => [...newRows, ...prev.filter((r) => !replaceOrRemoveIds.has(r.id))]);
      }
      const syncTime = new Date().toLocaleString('ja-JP');
      setLastSyncedAt(syncTime);
      setNotice(`✅ ${newRows.length} 件のSEO実績をSearch Consoleから同期・更新しました！（${data.startDate}〜${data.endDate}）`);
    } catch (err: any) {
      setError('Search Console同期エラー: ' + (err?.message || String(err)));
    } finally {
      setGscSyncing(false);
    }
  };

  const cleanupDuplicateSeoRecords = async () => {
    if (dedupedSeo.duplicateIds.length === 0) return;
    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続してログインしてください。');
      return;
    }
    setCleaningSeoDupes(true);
    setError('');
    try {
      const ids = dedupedSeo.duplicateIds;
      const { error: delErr } = await db
        .from('mst_ai_acquisition_records')
        .delete()
        .eq('user_id', userId)
        .in('id', ids);
      if (delErr) throw delErr;
      const idSet = new Set(ids);
      setRows((prev) => prev.filter((r) => !idSet.has(r.id)));
      setNotice(`重複していたSEO実績データ ${ids.length} 件を整理し、最新データのみ残しました。`);
    } catch (err: any) {
      setError('重複データの整理に失敗しました: ' + (err?.message || String(err)));
    } finally {
      setCleaningSeoDupes(false);
    }
  };

  const cleanupSampleSeoRecords = async () => {
    if (sampleSeoRecords.length === 0) return;
    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続してログインしてください。');
      return;
    }
    setCleaningSeoDupes(true);
    setError('');
    try {
      const ids = sampleSeoRecords.map((r) => r.id);
      const { error: delErr } = await db
        .from('mst_ai_acquisition_records')
        .delete()
        .eq('user_id', userId)
        .in('id', ids);
      if (delErr) throw delErr;
      const idSet = new Set(ids);
      setRows((prev) => prev.filter((r) => !idSet.has(r.id)));
      setNotice(`サンプル・テスト用SEOデータ ${ids.length} 件を削除しました。`);
    } catch (err: any) {
      setError('サンプルデータの削除に失敗しました: ' + (err?.message || String(err)));
    } finally {
      setCleaningSeoDupes(false);
    }
  };

  // HPのお役立ち情報に最初から入っていたテンプレート記事5本を、OSの記事として公開状態で復元する。
  // 登録後は通常の記事と同じく、ゴミ箱ボタンでOSから削除できる（削除時はHPも再デプロイされる）。
  const [restoringTemplates, setRestoringTemplates] = useState(false);

  const executeRestoreTemplateArticles = async (targets: typeof MEDIA_TEMPLATE_ARTICLES) => {
    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続してログインしてください。');
      return;
    }
    setRestoringTemplates(true);
    setError('');
    setNotice('');
    const mediaId = media[0]?.id ?? DEFAULT_OFFICIAL_MEDIA.id;
    const now = new Date().toISOString();
    const newRows = targets.map((t) => ({
      user_id: userId,
      id: t.id,
      record_type: 'article' as const,
      title: t.title,
      product_id: null,
      status: '公開',
      payload: { ...t.payload, mediaId, publishStatus: '公開' },
      updated_at: now,
    }));

    const { error: upsertErr } = await db.from('mst_ai_acquisition_records').upsert(newRows, { onConflict: 'user_id,id' });
    setRestoringTemplates(false);
    if (upsertErr) {
      setError('テンプレート記事を復元できませんでした: ' + upsertErr.message);
      return;
    }
    setRows((p) => [...(newRows as Row[]), ...p.filter((r) => !targets.some((t) => t.id === r.id))]);

    const deployRes = await kickDeployHook(mediaId);
    setNotice(
      `テンプレート記事を ${targets.length} 件復元しました。` +
        (deployRes.triggered ? '（HPの再デプロイを開始しました）' : '（※HPに反映するには再デプロイが必要です）')
    );
  };

  const restoreTemplateArticles = () => {
    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続してログインしてください。');
      return;
    }
    const existingIds = new Set(rows.map((r) => r.id));
    const targets = MEDIA_TEMPLATE_ARTICLES.filter((t) => !existingIds.has(t.id));
    if (targets.length === 0) {
      setNotice('テンプレート記事はすべて登録済みです。');
      return;
    }
    setConfirmModal({
      title: 'テンプレート記事を復元しますか？',
      message: `テンプレート記事 ${targets.length} 件を「公開」状態で復元します。公式HPにも反映されます。`,
      confirmLabel: '復元する',
      onConfirm: () => executeRestoreTemplateArticles(targets),
    });
  };

  const executeRemove = async (r: Row) => {
    const db = getSupabase();
    if (!db) return;
    const { error: e } = await db.from('mst_ai_acquisition_records').delete().eq('user_id', userId).eq('id', r.id);
    if (e) {
      setError('削除できませんでした: ' + e.message);
      return;
    }
    setRows((p) => p.filter((x) => x.id !== r.id));

    let deployNote = '';
    if (r.record_type === 'article' && (r.status === '公開' || r.status === 'published' || r.status === '公開済み')) {
      const deployRes = await kickDeployHook(r.payload?.mediaId);
      if (deployRes.triggered) {
        deployNote = '（公開中記事の削除に伴い、公式HPへの更新反映を送信しました）';
      } else {
        deployNote = '（※公式HPへ反映するには更新操作が必要です）';
      }
    }
    setNotice(`削除しました。${deployNote}`);
  };

  const remove = (r: Row) => {
    setConfirmModal({
      title: 'レコードを削除しますか？',
      message: `「${r.title}」を削除します。この操作は元に戻せません。`,
      confirmLabel: '削除する',
      danger: true,
      onConfirm: () => executeRemove(r),
    });
  };

  const refreshSelectedSnsAccount = async (account: SnsAccountProfile) => {
    const targetUrl = normalizeSnsUrl(account.url);
    if (!targetUrl) return;
    setRefreshingSnsId(account.id);
    const attemptIso = new Date().toISOString();
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-sns-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: targetUrl, platform: account.platform }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        const failedList = dedupeSnsAccounts(
          snsAccounts.map((item) =>
            item.id === account.id
              ? {
                  ...item,
                  lastFetchedAt: attemptIso,
                  lastFetchStatus: 'error' as SnsFetchStatus,
                  lastFetchMessage: sanitizeSnsPostText(data?.reason || data?.error) || '取得に失敗しました',
                  updatedAt: attemptIso,
                }
              : item,
          ),
        );
        setSnsAccounts(failedList);
        await persistSnsAccountsRegistry(failedList);
        return;
      }

      const nowIso = data.fetchedAt || attemptIso;
      const recentPosts = Array.isArray(data.recentPosts) ? data.recentPosts : [];
      const latestPost = data.latestPost || recentPosts[0];
      let fetchStatus: SnsFetchStatus = 'success';
      let fetchMessage = '最新投稿を取得しました';
      if (data.profileOnly || !data.supported) {
        fetchStatus = isAutoFetchableSnsPlatform(account.platform) ? 'partial' : 'manual_only';
        fetchMessage = sanitizeSnsPostText(data.reason) || 'ログイン制限等のためプロフィールのみ取得';
      }

      const nextList = dedupeSnsAccounts(
        snsAccounts.map((item) => {
          if (item.id !== account.id) return item;
          return {
            ...item,
            fetchedTitle: data.title || item.fetchedTitle,
            fetchedSummary: data.summary || item.fetchedSummary,
            fetchedAt: nowIso,
            lastFetchedAt: nowIso,
            lastFetchStatus: fetchStatus,
            lastFetchMessage: fetchMessage,
            ...(data.supported && latestPost
              ? {
                  latestPostTitle: latestPost.title || item.latestPostTitle,
                  latestPostExcerpt: latestPost.excerpt || item.latestPostExcerpt,
                  latestPostDate: latestPost.publishedAt || item.latestPostDate,
                  latestPostUrl: latestPost.url ? normalizeSnsUrl(latestPost.url) || item.latestPostUrl : item.latestPostUrl,
                  lastPostedAt: latestPost.publishedAt || item.lastPostedAt,
                  recentPosts: recentPosts.length > 0 ? recentPosts : item.recentPosts,
                }
              : {}),
            updatedAt: nowIso,
          };
        }),
      );

      setSnsAccounts(nextList);
      await persistSnsAccountsRegistry(nextList);

      if (account.platform === 'youtube' && latestPost?.url) {
        const parsedLatest = parseVideoEmbed(latestPost.url);
        const latestYtThumb = parsedLatest?.provider === 'youtube' ? String(parsedLatest.thumbnailUrl || '').trim() : '';
        setPayload((p) => {
          const nextVideoUrl = !p.videoUrl?.trim() ? latestPost.url : p.videoUrl;
          const currentThumb = String(p.thumbnailUrl || '').trim();
          const isAutoYt = /^https:\/\/img\.youtube\.com\/vi\/[^/]+\/(hq|mq|sd|maxres)?default\.jpg$/i.test(currentThumb);
          const shouldSetThumb = Boolean(latestYtThumb) && (!p.videoUrl?.trim() && (!currentThumb || isAutoYt));
          return {
            ...p,
            videoUrl: nextVideoUrl,
            ...(shouldSetThumb ? { thumbnailUrl: latestYtThumb, heroImage: latestYtThumb } : {}),
          };
        });
      }
    } catch (err) {
      console.warn('SNS account refresh failed:', err);
    } finally {
      setRefreshingSnsId(null);
    }
  };

  const generateArticleByAI = async () => {
    const chosenSnsAccount = snsAccounts.find((s) => s.id === selectedSnsAccountId) || null;
    if (!title.trim() && !payload.keyword?.trim() && !payload.sourceMemo?.trim() && !chosenSnsAccount) {
      setAiError('記事のタイトル、キーワード、SNS素材、または一次情報メモのいずれかを先に入力・選択してください。');
      return;
    }
    setAiGenerating(true);
    setAiError('');
    setAiNotice('');

    try {
      const selectedProduct = products.find((p) => p.id === productId) || null;
      const targetMedia = media.find((m) => m.id === payload.mediaId) || media[0];
      const chosenKnowledge = knowledgeItems.find((k) => k.id === selectedKnowledgeId) || null;
      const chosenAsset = assetRecords.find((a) => a.id === selectedAssetId) || null;

      const { promptText, knowledgeContext, autoContext } = buildOwnMediaArticlePrompt({
        title:
          title.trim() ||
          payload.keyword?.trim() ||
          chosenSnsAccount?.latestPostTitle?.trim() ||
          'SNS発信テーマの深掘り解説',
        keyword: payload.keyword,
        category: payload.category,
        articleLength,
        selectedProduct,
        mediaTitle: targetMedia?.title,
        mediaTarget: targetMedia?.payload?.target,
        mediaPurpose: targetMedia?.payload?.purpose,
        strategyContext,
        sourceMemo: payload.sourceMemo,
        selectedAsset: chosenAsset,
        selectedKnowledge: chosenKnowledge,
        selectedSnsAccount: chosenSnsAccount,
        videoUrl: payload.videoUrl,
        outline: payload.outline,
        bodyDraft: payload.body,
        knowledgeItems,
        articles: articles.filter((a) => a.id !== editing?.id),
        assets: assetRecords,
        products,
        snsAccounts,
      });

      setReferencedSources(autoContext.references);
      setReferenceNote(
        [
          autoContext.usedFallback ? 'テーマに近い情報が少なかったため、直近の社内ナレッジで補完しました。' : '',
          autoContext.excludedKnowledgeCount > 0
            ? `参照範囲の設定により ${autoContext.excludedKnowledgeCount}件のナレッジは対象外です。`
            : '',
        ]
          .filter(Boolean)
          .join(' ')
      );

      const authHeaders = await getAuthHeaders();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [{ role: 'user', content: promptText }],
          workModeId: 'marketing_execution',
          knowledgeContext: knowledgeContext || undefined,
          character: {
            name: 'CMS専属AIライター',
            role: 'SEO記事制作・構成・一次情報深掘り',
            personality: '社内ナレッジとSNSの要点を結びつけ、具体的で実務に役立つ長文記事を書く',
            tone: '誠実でわかりやすく信頼感がある',
          },
          stream: true,
          thinkingLevel: 'low',
        }),
      });

      const aiText = await readAiChatResponseText(response);
      const parsed = extractJsonObjectFromAiText<{
        title?: string;
        keywords?: string[] | string;
        outline?: string;
        body?: string;
        metaTitle?: string;
        metaDescription?: string;
        excerpt?: string;
        cta?: string;
      }>(aiText);

      const resolvedGeneratedTitle = parsed.title && !title.trim() ? parsed.title : title;
      if (parsed.title && !title.trim()) {
        setTitle(parsed.title);
      }

      setPayload((prev) => {
        const nextOutline = parsed.outline || prev.outline || '';
        const nextBody = parsed.body || prev.body || '';
        const keywordSync = syncArticleKeywordsPayload({
          title: resolvedGeneratedTitle,
          keyword: prev.keyword,
          keywords: parsed.keywords ?? prev.keywords,
          category: prev.category,
          outline: nextOutline,
          body: nextBody,
          sourceMemo: prev.sourceMemo,
        });
        return {
          ...prev,
          keyword: keywordSync.keyword,
          keywords: keywordSync.keywords,
          outline: nextOutline,
          body: nextBody,
          metaTitle: parsed.metaTitle || prev.metaTitle || '',
          metaDescription: parsed.metaDescription || prev.metaDescription || '',
          excerpt: parsed.excerpt || prev.excerpt || '',
          cta: parsed.cta || prev.cta || '',
          articleLength,
        };
      });

      setAiNotice(
        `✨ 社内ナレッジ・商品情報・SNSメモ等の材料を統合して${articleLength === 'deep' ? 'しっかり解説（長文）' : '標準'}記事を一括生成しました！`
      );
    } catch (err: any) {
      console.error(err);
      setAiError(err.message || 'AI記事生成に失敗しました。');
    } finally {
      setAiGenerating(false);
    }
  };

  const triggerCreateSnsFromArticle = (articleRow?: Row) => {
    if (!onCreateSnsFromArticle) return;
    const targetTitle = articleRow ? articleRow.title : title;
    const targetPayload = articleRow ? articleRow.payload : payload;
    const targetId = articleRow ? articleRow.id : (editing?.id || `draft-${Date.now()}`);
    const targetBody = getArticleBodyText(targetPayload);
    if (!targetTitle.trim() && !targetBody.trim()) {
      setError('SNS投稿を作るには、先に記事タイトルまたは本文を入力してください。');
      return;
    }
    onCreateSnsFromArticle({
      articleId: targetId,
      title: targetTitle.trim() || '無題の記事',
      outline: targetPayload.outline || '',
      body: targetBody,
      keyword: getArticleKeywordText(targetPayload),
      metaDescription: getArticleMetaDescription(targetPayload),
      publishedUrl: targetPayload.publishedUrl || '',
      slug: targetPayload.slug || '',
      videoUrl: targetPayload.videoUrl || '',
      productId: articleRow ? (articleRow.product_id || undefined) : (productId || undefined),
    });
  };

  const publishToOfficialWebsite = async (articleRow?: Row, newStatus: '公開' | '下書き' = '公開') => {
    const articleTitle = articleRow ? articleRow.title : title;
    const articlePayload = articleRow ? articleRow.payload : payload;
    const articleId = articleRow ? articleRow.id : editing?.id;

    if (!articleTitle.trim()) {
      setError('記事タイトルを入力してください。');
      return;
    }

    const db = getSupabase();
    if (!db || !userId) {
      setError('データベースに接続されていません。');
      return;
    }

    setCmsPosting(articleId || 'current');
    setCmsResult(null);

    try {
      const cleanSlug = buildReadableArticleSlug({
        title: articleTitle,
        slug: articlePayload.slug,
        existingId: articleId,
        keyword: articlePayload.keyword,
        keywords: articlePayload.keywords,
        category: articlePayload.category,
      });

      const targetMediaId = (articlePayload as Record<string, any>).mediaId || payload.mediaId || media[0]?.id || DEFAULT_OFFICIAL_MEDIA.id;
      const activeMedia = media.find((m) => m.id === targetMediaId) || media[0] || DEFAULT_OFFICIAL_MEDIA;
      const baseMediaUrl = (activeMedia?.payload?.mediaUrl || customMediaUrl || `${(activeMedia?.payload?.url || customSiteUrl).replace(/\/$/, '')}/media`).replace(/\/$/, '');
      const hpUrl = `${baseMediaUrl}/${cleanSlug}/`;
      const resolvedProductId = articleRow ? (articleRow.product_id || null) : (productId || null);

      const publishVideoMeta = parseVideoEmbed(articlePayload.videoUrl);
      const autoYoutubeThumb = publishVideoMeta?.provider === 'youtube' ? String(publishVideoMeta.thumbnailUrl || '').trim() : '';
      const cleanThumbnail = (
        articlePayload.thumbnailUrl ||
        articlePayload.heroImage ||
        articlePayload.eyecatchImage ||
        articlePayload.thumbnail ||
        articlePayload.image ||
        autoYoutubeThumb ||
        ''
      ).trim();
      const syncedBody = getArticleBodyText(articlePayload);
      const syncedMetaDesc = getArticleMetaDescription(articlePayload);
      const resolvedRelated = resolveArticleRelatedServicePayload({
        productId: resolvedProductId,
        products,
        hpProducts: allProducts,
        category: articlePayload.category,
        currentRelatedServiceName: articlePayload.relatedServiceName,
        currentRelatedServiceHref: articlePayload.relatedServiceHref,
      });
      const publishKeywordSync = syncArticleKeywordsPayload({
        title: articleTitle,
        keyword: articlePayload.keyword,
        keywords: articlePayload.keywords,
        category: articlePayload.category,
        outline: articlePayload.outline,
        body: syncedBody,
        sourceMemo: articlePayload.sourceMemo,
      });
      const updatedPayload = {
        ...articlePayload,
        mediaId: targetMediaId,
        body: syncedBody,
        content: syncedBody,
        metaDescription: syncedMetaDesc,
        excerpt: syncedMetaDesc,
        keyword: publishKeywordSync.keyword,
        keywords: publishKeywordSync.keywords,
        slug: cleanSlug,
        thumbnailUrl: cleanThumbnail,
        heroImage: cleanThumbnail,
        relatedServiceName: resolvedRelated.relatedServiceName,
        relatedServiceHref: resolvedRelated.relatedServiceHref,
        publishedUrl: newStatus === '公開' ? hpUrl : '',
        publishStatus: newStatus,
        publishedDate: newStatus === '公開' ? (articlePayload.publishedDate || new Date().toISOString().slice(0, 10).replace(/-/g, '.')) : '',
      };

      if (!articleRow) {
        setPayload(updatedPayload);
      }

      const rowId = articleId || `article-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const { error: upsertErr } = await db.from('mst_ai_acquisition_records').upsert({
        user_id: userId,
        id: rowId,
        record_type: 'article',
        title: articleTitle,
        product_id: resolvedProductId,
        status: newStatus,
        payload: updatedPayload,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,id' });

      if (upsertErr) throw upsertErr;

      const savedRow: Row = {
        id: rowId,
        record_type: 'article',
        title: articleTitle,
        product_id: resolvedProductId,
        status: newStatus,
        payload: updatedPayload,
        updated_at: new Date().toISOString(),
      };

      setRows((prev) => [
        savedRow,
        ...prev.filter((r) => r.id !== rowId),
      ]);

      if (!articleRow) {
        setForm(false);
        setEditing(null);
      }

      let deployNotice = '';
      const deployRes = await kickDeployHook(activeMedia?.id);
      if (deployRes.triggered) {
        deployNotice = '（公式HPへの更新反映を送信しました）';
      } else {
        deployNotice = '（HP側にも即時反映されます）';
      }

      setCmsResult({
        id: rowId,
        success: true,
        message: newStatus === '公開'
          ? `🎉 自社公式HP（${hpUrl}）に公開しました！${deployNotice}`
          : '📁 記事を「下書き」に戻しました。',
        url: newStatus === '公開' ? hpUrl : undefined,
      });
    } catch (err: any) {
      console.error(err);
      setCmsResult({
        id: articleId || 'current',
        success: false,
        message: err.message || '公式HPへの公開処理に失敗しました。',
      });
    } finally {
      setCmsPosting(null);
    }
  };

  return (
    <section className="space-y-4 text-slate-800">
      {/* サブタブナビゲーション（Level 2 ボックス型サブタブ） */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-100 p-1" aria-label="自社メディア運用">
          {sections.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                selectOwnMediaTab(id);
                setForm(false);
                setError('');
                setNotice('');
                setAiNotice('');
                setAiError('');
                setCmsResult(null);
              }}
              aria-current={tab === id ? 'page' : undefined}
              className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                tab === id
                  ? 'bg-white font-bold text-purple-700 shadow-2xs border border-purple-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
        {!hideReloadButton && (
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition shadow-2xs cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-purple-600' : 'text-slate-500'}`} />
            <span>更新</span>
          </button>
        )}
      </div>

      {/* アラート・通知メッセージ */}
      {(error || notice) && (
        <div className={`flex items-center gap-2 rounded-xl p-3.5 text-xs shadow-xs ${error ? 'bg-rose-50 border border-rose-200 text-rose-800' : 'bg-emerald-50 border border-emerald-200 text-emerald-800'}`}>
          {error ? <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
          <span>{error || notice}</span>
        </div>
      )}

      {/* CMS投稿結果メッセージ */}
      {cmsResult && (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 text-xs shadow-xs ${cmsResult.success ? 'bg-emerald-50 border border-emerald-200 text-emerald-900' : 'bg-amber-50 border border-amber-200 text-amber-900'}`}>
          <div className="flex items-center gap-2">
            {cmsResult.success ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertCircle className="h-4 w-4 text-amber-600" />}
            <div>
              <p className="font-semibold">{cmsResult.message}</p>
              {cmsResult.url && (
                <p className="text-[11px] text-slate-600 mt-0.5">
                  記事URL: <a href={cmsResult.url} target="_blank" rel="noopener noreferrer" className="underline text-purple-700 hover:text-purple-900 font-mono">{cmsResult.url}</a>
                </p>
              )}
            </div>
          </div>
          {cmsResult.url && (
            <div className="flex flex-wrap items-center gap-2">
              {onCreateSnsFromArticle && cmsResult.success && (() => {
                const publishedRow = rows.find((r) => r.id === cmsResult.id);
                return publishedRow ? (
                  <button
                    type="button"
                    onClick={() => triggerCreateSnsFromArticle(publishedRow)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-white hover:bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-800 shadow-xs transition cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    この記事からSNS投稿を作成
                  </button>
                ) : null;
              })()}
              <a
                href={cmsResult.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 shadow-2xs"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                投稿記事を確認
              </a>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          {/* ========================================================
              TAB 1: 記事作成・自社HP公開
             ======================================================== */}
          {tab === 'articles' && (
            <div className="space-y-4">
              {/* ヘッダー */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <Globe className="h-5 w-5 text-purple-600" />
                    <h3 className="font-bold text-base text-slate-900">自社メディア記事一覧 & HP即時公開</h3>
                    <HelpTip title="自社メディア・記事公開について">
                      AIで見出し・本文・メタ情報を一括作成し、そのまま自社公式HPへ即時公開できます。公開先URLの変更は「自社HP・連携設定」タブから行えます。
                    </HelpTip>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 mt-1">
                    <span>公開先:</span>
                    <a
                      href={customMediaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-purple-700 underline font-mono inline-flex items-center gap-1 hover:text-purple-900 font-semibold"
                    >
                      <span>{customMediaUrl}</span>
                      <ExternalLink className="h-3 w-3 inline" />
                    </a>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => selectOwnMediaTab('settings')}
                      className="text-[11px] font-semibold text-slate-600 hover:text-purple-700 underline cursor-pointer"
                    >
                      HP連携設定で変更
                    </button>
                  </div>
                </div>
                {!form && (
                  <div className="flex items-center gap-2">
                    <OverflowMenu
                      label="記事メニュー"
                      items={[
                        {
                          id: 'restore-templates',
                          label: restoringTemplates ? '復元中…' : 'テンプレート記事を復元',
                          icon: <RefreshCw className={`h-3.5 w-3.5 ${restoringTemplates ? 'animate-spin' : ''}`} />,
                          disabled: restoringTemplates,
                          onClick: () => void restoreTemplateArticles(),
                        },
                      ]}
                    />
                    <button
                      type="button"
                      onClick={reset}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs transition cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                      新しい記事を作成
                    </button>
                  </div>
                )}
              </div>

              {/* 記事作成・編集フォーム（3ステップ構成 + 下部固定バー） */}
              {form && (
                <form onSubmit={(e) => void save(e)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-5 w-5 text-purple-600 shrink-0" />
                      <h4 className="font-bold text-slate-900 text-base truncate">
                        {editing ? `記事を編集: ${editing.title}` : '新規記事を作成'}
                      </h4>
                    </div>
                    <div className="flex items-center gap-2">
                      {/* 3ステップ切り替え */}
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs" role="tablist" aria-label="記事編集ステップ">
                        {[
                          { id: 'basic' as const, label: '1. 基本' },
                          { id: 'body' as const, label: '2. 本文' },
                          { id: 'seo' as const, label: '3. SEO・公開' },
                        ].map((step) => (
                          <button
                            key={step.id}
                            type="button"
                            role="tab"
                            aria-selected={articleEditorStep === step.id}
                            onClick={() => setArticleEditorStep(step.id)}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                              articleEditorStep === step.id
                                ? 'bg-white text-purple-700 shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {step.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setForm(false)}
                        className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        一覧へ戻る
                      </button>
                    </div>
                  </div>

                  {/* STEP 1: 基本 */}
                  {articleEditorStep === 'basic' && (
                    <div className="space-y-4">
                      <div className="grid gap-4 md:grid-cols-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            対象メディア（自社公式HP）
                          </label>
                          {media.length <= 1 ? (
                            <div className="mt-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                              <div className="font-semibold truncate">{media[0]?.title || DEFAULT_OFFICIAL_MEDIA.title}</div>
                              <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">{media[0]?.payload?.url || customSiteUrl}</div>
                            </div>
                          ) : (
                            <select
                              value={payload.mediaId || (media[0]?.id ?? '')}
                              onChange={(e) => setPayload((p) => ({ ...p, mediaId: e.target.value }))}
                              className={cls}
                            >
                              {media.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.title} {m.payload?.url ? `(${m.payload.url})` : ''}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            記事タイトル / テーマ <span className="text-rose-600">*</span>
                          </label>
                          <input
                            required
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="例: 【大垣・西濃】小さな会社のAI活用で現場の負担を減らす実践ロードマップ"
                            className={cls}
                          />
                        </div>
                      </div>

                      <div className="grid gap-4 md:grid-cols-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            公式HPの記事URL末尾（空欄で自動作成）
                          </label>
                          <input
                            value={payload.slug || ''}
                            onChange={(e) => setPayload((p) => ({ ...p, slug: e.target.value }))}
                            placeholder="例: ai-automation-roadmap"
                            className={cls}
                          />
                          <p className="mt-1 text-[11px] text-slate-500 font-mono truncate">
                            公開URL: {customMediaUrl.replace(/\/+$/, '')}/{(payload.slug || '').trim() ? (payload.slug || '').trim().replace(/^https?:\/\/[^/]+\/?(media\/)?/i, '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'auto-slug' : (editing?.id ? editing.id.replace(/^article-/, '') : '自動生成')}/
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            自社メディア カテゴリ
                          </label>
                          <select
                            value={payload.category || '経営改善・利益改善'}
                            onChange={(e) => setPayload((p) => ({ ...p, category: e.target.value }))}
                            className={cls}
                          >
                            <option value="経営改善・利益改善">経営改善・利益改善</option>
                            <option value="業務改善・業務効率化">業務改善・業務効率化</option>
                            <option value="マーケティング・集客">マーケティング・集客</option>
                            <option value="IT・DX・AI活用">IT・DX・AI活用</option>
                            <option value="新規事業・事業づくり">新規事業・事業づくり</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            関連商品・サービス（任意）
                          </label>
                          {products.length === 0 ? (
                            <div className="mt-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                              商品未登録（商品登録後に選択できます）
                            </div>
                          ) : (
                            <select
                              value={productId}
                              onChange={(e) => {
                                const nextProductId = e.target.value;
                                const prevProduct = products.find((item) => item.id === productId);
                                const nextProduct = products.find((item) => item.id === nextProductId);
                                setProductId(nextProductId);
                                if (nextProduct) {
                                  const resolved = resolveRelatedServiceForProduct({
                                    product: nextProduct,
                                    hpProducts: allProducts,
                                    category: payload.category,
                                  });
                                  setPayload((p) => ({
                                    ...p,
                                    relatedServiceName: resolved.name,
                                    relatedServiceHref: resolved.href,
                                  }));
                                } else {
                                  setPayload((p) => {
                                    const currentName = (p.relatedServiceName || '').trim();
                                    const shouldClear = !currentName || (prevProduct && currentName === prevProduct.product_name.trim());
                                    return shouldClear
                                      ? { ...p, relatedServiceName: '', relatedServiceHref: '' }
                                      : p;
                                  });
                                }
                              }}
                              className={cls}
                            >
                              <option value="">商品を選択（任意）</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.product_name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>

                      {/* 記事の材料・SNS連携 */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h5 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              <BookOpen className="h-4 w-4 text-purple-600" />
                              <span>記事の材料・SNS連携（AI参照データ）</span>
                            </h5>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              SNS投稿・社内ナレッジ・商品情報をもとに、薄くならない実務的な記事を作成します。
                            </p>
                          </div>
                          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setArticleLength('deep')}
                              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer whitespace-nowrap ${
                                articleLength === 'deep'
                                  ? 'bg-white text-slate-900 shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              しっかり解説（3,500〜5,000字）
                            </button>
                            <button
                              type="button"
                              onClick={() => setArticleLength('standard')}
                              className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer whitespace-nowrap ${
                                articleLength === 'standard'
                                  ? 'bg-white text-slate-900 shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              標準（1,800〜2,500字）
                            </button>
                          </div>
                        </div>

                        <div className="grid gap-3 md:grid-cols-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              優先反映したい社内ナレッジ（任意）
                            </label>
                            {knowledgeItems.length === 0 ? (
                              <div className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[11px] text-slate-500">
                                登録済みナレッジ0件（自動補完します）
                              </div>
                            ) : (
                              <select
                                value={selectedKnowledgeId}
                                onChange={(e) => setSelectedKnowledgeId(e.target.value)}
                                className={cls}
                              >
                                <option value="">自動選定におまかせ（{knowledgeItems.length}件から自動抽出）</option>
                                {knowledgeItems.map((k) => (
                                  <option key={k.id} value={k.id}>
                                    {k.title}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              元にする保管庫のSNS投稿・資料（任意）
                            </label>
                            {assetRecords.length === 0 ? (
                              <div className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[11px] text-slate-500">
                                登録済み資料0件（下のメモ欄へ直接貼り付け可）
                              </div>
                            ) : (
                              <select
                                value={selectedAssetId}
                                onChange={(e) => {
                                  const nextId = e.target.value;
                                  setSelectedAssetId(nextId);
                                  const matched = assetRecords.find((a) => a.id === nextId);
                                  if (matched && !payload.sourceMemo?.trim() && matched.notes?.trim()) {
                                    setPayload((p) => ({
                                      ...p,
                                      sourceMemo: `【参考素材: ${matched.title}】\n${matched.notes.slice(0, 1200)}`,
                                    }));
                                  }
                                }}
                                className={cls}
                              >
                                <option value="">自動選定におまかせ（{assetRecords.length}件から自動抽出）</option>
                                {assetRecords.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.title}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>

                          <div>
                            <div className="flex items-center justify-between gap-1">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                登録SNSアカウントを素材にする（任意）
                              </label>
                              {selectedSnsAccountId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const matched = dedupeSnsAccounts(snsAccounts).find((s) => s.id === selectedSnsAccountId);
                                    if (!matched) return;
                                    const block = formatSnsAccountAsMaterialText(matched);
                                    setPayload((p) => ({
                                      ...p,
                                      sourceMemo: [p.sourceMemo?.trim(), block].filter(Boolean).join('\n\n'),
                                    }));
                                  }}
                                  className="text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer shrink-0"
                                >
                                  メモ欄に追記
                                </button>
                              )}
                            </div>
                            {(() => {
                              const eligibleSns = dedupeSnsAccounts(snsAccounts).filter((s) => isEligibleForArticleMaterialSelect(s));
                              const usableCount = eligibleSns.filter((s) => hasUsableSnsMaterial(s)).length;
                              const selectedSns = eligibleSns.find((s) => s.id === selectedSnsAccountId) || null;
                              const selectedLatest = selectedSns ? resolveLatestPostDisplay(selectedSns) : null;

                              if (eligibleSns.length === 0) {
                                return (
                                  <div className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[11px] text-slate-500">
                                    利用可能なSNSアカウント未登録（下のメモ欄へ直接ご入力ください）
                                  </div>
                                );
                              }

                              return (
                                <>
                                  <select
                                    value={selectedSnsAccountId}
                                    onChange={(e) => {
                                      const nextId = e.target.value;
                                      setSelectedSnsAccountId(nextId);
                                      const matched = eligibleSns.find((s) => s.id === nextId);
                                      if (matched) {
                                        if (
                                          matched.platform === 'youtube' &&
                                          matched.latestPostUrl &&
                                          !payload.videoUrl?.trim()
                                        ) {
                                          const parsedMatched = parseVideoEmbed(matched.latestPostUrl);
                                          const matchedYtThumb =
                                            parsedMatched?.provider === 'youtube'
                                              ? String(parsedMatched.thumbnailUrl || '').trim()
                                              : '';
                                          setPayload((p) => {
                                            const currentThumb = String(p.thumbnailUrl || '').trim();
                                            const isAutoYt = /^https:\/\/img\.youtube\.com\/vi\/[^/]+\/(hq|mq|sd|maxres)?default\.jpg$/i.test(
                                              currentThumb,
                                            );
                                            const shouldSetThumb = Boolean(matchedYtThumb) && (!currentThumb || isAutoYt);
                                            return {
                                              ...p,
                                              videoUrl: matched.latestPostUrl,
                                              ...(shouldSetThumb ? { thumbnailUrl: matchedYtThumb, heroImage: matchedYtThumb } : {}),
                                            };
                                          });
                                        }
                                        if (
                                          isAutoFetchableSnsPlatform(matched.platform) &&
                                          matched.url.trim() &&
                                          !hasUsableSnsMaterial(matched)
                                        ) {
                                          void refreshSelectedSnsAccount(matched);
                                        }
                                      }
                                    }}
                                    className={cls}
                                  >
                                    <option value="">
                                      {usableCount > 0
                                        ? `自動選定におまかせ（取得・取込済み ${usableCount}件 / 全${eligibleSns.length}件）`
                                        : `自動選定におまかせ（登録SNS ${eligibleSns.length}件）`}
                                    </option>
                                    {eligibleSns.map((s) => {
                                      const latest = resolveLatestPostDisplay(s);
                                      const statusHint = latest?.title
                                        ? `最新: ${latest.title.slice(0, 24)}${latest.title.length > 24 ? '…' : ''}`
                                        : hasUsableSnsMaterial(s)
                                        ? 'メモ・取得情報あり'
                                        : isAutoFetchableSnsPlatform(s.platform)
                                        ? '選択時に最新投稿を取得'
                                        : 'URL・メモ連携可';
                                      return (
                                        <option key={s.id} value={s.id}>
                                          {s.label}
                                          {s.accountName ? ` (${s.accountName})` : ''}
                                          {` — ${statusHint}`}
                                        </option>
                                      );
                                    })}
                                  </select>
                                  {selectedSns && (
                                    <div className="mt-1.5 rounded-lg border border-purple-200/80 bg-white px-2.5 py-2 text-[11px] text-slate-700 space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-purple-900 truncate">
                                          反映素材: {selectedLatest?.title || selectedSns.fetchedTitle || selectedSns.label}
                                        </span>
                                        {(isAutoFetchableSnsPlatform(selectedSns.platform) || selectedSns.platform === 'threads') &&
                                          selectedSns.url.trim() && (
                                            <button
                                              type="button"
                                              disabled={refreshingSnsId === selectedSns.id}
                                              onClick={() => void refreshSelectedSnsAccount(selectedSns)}
                                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-purple-700 hover:underline disabled:opacity-50 cursor-pointer shrink-0"
                                            >
                                              <RefreshCw
                                                className={`h-3 w-3 ${refreshingSnsId === selectedSns.id ? 'animate-spin' : ''}`}
                                              />
                                              {refreshingSnsId === selectedSns.id ? '取得中…' : '最新を再取得'}
                                            </button>
                                          )}
                                      </div>
                                      <p className="text-[11px] text-slate-500 line-clamp-2">
                                        {refreshingSnsId === selectedSns.id
                                          ? 'SNSから最新投稿を取得しています…'
                                          : selectedLatest?.excerpt ||
                                            selectedSns.recentInsightsMemo ||
                                            selectedSns.themeDirection ||
                                            selectedSns.fetchedSummary ||
                                            'アカウントの最新投稿・運用情報をもとに記事へ反映します。'}
                                      </p>
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            SNSで書いた内容・一次情報メモ（任意）
                          </label>
                          <textarea
                            rows={3}
                            value={payload.sourceMemo || ''}
                            onChange={(e) => setPayload((p) => ({ ...p, sourceMemo: e.target.value }))}
                            placeholder="SNS投稿や顧客の相談例・伝えたい結論を入力（空欄でも社内ナレッジ・戦略・商品情報から自動収集します）"
                            className={cls}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 2: 本文 */}
                  {articleEditorStep === 'body' && (
                    <div className="space-y-4">
                      {/* AI一括自動生成バナー */}
                      <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h5 className="font-bold text-sm text-purple-950 flex items-center gap-1.5">
                              <Sparkles className="h-4 w-4 text-purple-600" />
                              AI記事一括自動生成
                            </h5>
                            <p className="text-xs text-slate-600 mt-0.5">
                              基本ステップのタイトル・キーワード・SNSメモ・社内ナレッジをもとに記事を一括執筆します。
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={aiGenerating}
                            onClick={() => void generateArticleByAI()}
                            className="inline-flex items-center gap-2 rounded-xl border border-purple-300 bg-white hover:bg-purple-50 px-4 py-2 text-xs font-bold text-purple-800 shadow-2xs disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Sparkles className="h-4 w-4" />
                            {aiGenerating ? '材料を収集してAIが執筆中…' : 'AIで記事を一括生成する'}
                          </button>
                        </div>
                        {referencedSources.length > 0 && (
                          <div className="rounded-lg border border-purple-200/80 bg-white px-3 py-2 text-[11px] text-slate-700 space-y-1">
                            <div className="font-semibold text-purple-900">AIが参照した社内材料（{referencedSources.length}件）</div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-600">
                              {referencedSources.map((ref) => (
                                <span key={`${ref.kind}:${ref.id}`} className="inline-flex items-center gap-1">
                                  <span className="font-semibold text-purple-700">{RESEARCH_KIND_LABELS[ref.kind]}:</span>
                                  <span className="truncate max-w-[16rem]">{ref.title}</span>
                                </span>
                              ))}
                            </div>
                            {referenceNote && <p className="text-amber-700">{referenceNote}</p>}
                          </div>
                        )}
                        {aiNotice && <p className="text-xs font-semibold text-emerald-700">{aiNotice}</p>}
                        {aiError && <p className="text-xs font-semibold text-rose-700">{aiError}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          見出し構成案（アウトライン）
                        </label>
                        <textarea
                          value={payload.outline || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, outline: e.target.value }))}
                          rows={4}
                          placeholder="AI生成するとH2/H3の構成が入ります（先に骨子メモを書くこともできます）"
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 font-mono leading-relaxed focus:bg-white focus:outline-none focus:border-purple-500"
                        />
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="text-xs font-semibold text-slate-700">
                            記事本文（HTML / Markdown・空行を挟んでYouTube URLを1行貼ると動画埋め込み可）
                          </label>
                          <span className="text-[11px] text-slate-500 tabular-nums font-mono">
                            文字数: {getArticleBodyText(payload).length.toLocaleString()} 文字
                          </span>
                        </div>
                        <textarea
                          value={getArticleBodyText(payload)}
                          onChange={(e) => setPayload((p) => ({ ...p, body: e.target.value, content: e.target.value }))}
                          rows={14}
                          placeholder="AI一括生成ボタンを押すか、本文を入力・貼り付けしてください。"
                          className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 font-mono leading-relaxed focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500"
                        />
                      </div>
                    </div>
                  )}

                  {/* STEP 3: SEO・公開 */}
                  {articleEditorStep === 'seo' && (
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            狙うキーワード（keywords / 自動補完対応）
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const synced = syncArticleKeywordsPayload({
                                title,
                                keyword: payload.keyword,
                                keywords: payload.keywords,
                                category: payload.category,
                                outline: payload.outline,
                                body: payload.body,
                                sourceMemo: payload.sourceMemo,
                              });
                              setPayload((p) => ({
                                ...p,
                                keyword: synced.keyword,
                                keywords: synced.keywords,
                              }));
                            }}
                            className="text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer"
                          >
                            記事内容から自動抽出
                          </button>
                        </div>
                        <input
                          value={payload.keyword || ''}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            const matched = matchSmallCompanySeoKeywords({
                              title,
                              keyword: nextVal,
                              category: payload.category,
                              outline: payload.outline,
                              body: payload.body,
                              sourceMemo: payload.sourceMemo,
                            });
                            setPayload((p) => ({ ...p, keyword: nextVal, keywords: matched }));
                          }}
                          placeholder="例: 小さな会社のDX, 大垣, 西濃"
                          className={cls}
                        />
                        {(() => {
                          const previewKeywords =
                            Array.isArray(payload.keywords) && payload.keywords.length > 0
                              ? payload.keywords
                              : matchSmallCompanySeoKeywords({
                                  title,
                                  keyword: payload.keyword,
                                  category: payload.category,
                                  outline: payload.outline,
                                  body: payload.body,
                                  sourceMemo: payload.sourceMemo,
                                });
                          return (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-slate-500">自動判定:</span>
                              <span className="text-[11px] text-purple-800 font-medium">{previewKeywords.join(' · ')}</span>
                            </div>
                          );
                        })()}
                      </div>

                      {/* 地域・特定キーワードクイックセット */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-800">
                            SEOキーワード＆地域（大垣・西濃・岐阜）クイックセット
                          </span>
                          <span className="text-[10px] text-slate-500">
                            押すとキーワード・カテゴリ・関連ページを自動設定
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {SMALL_COMPANY_SEO_PRESETS.map((preset) => {
                            const activeKeywords = Array.isArray(payload.keywords) ? payload.keywords : [];
                            const isActive =
                              activeKeywords.includes(preset.keyword) ||
                              String(payload.keyword || '').includes(preset.keyword);
                            return (
                              <button
                                key={preset.keyword}
                                type="button"
                                onClick={() => {
                                  if (!title.trim()) setTitle(preset.suggestedTitle);
                                  setPayload((p) => ({
                                    ...p,
                                    keyword: `${preset.keyword}, 大垣, 西濃, 岐阜`,
                                    keywords: [preset.keyword],
                                    category: preset.category,
                                    slug: (p.slug || '').trim() || preset.suggestedSlug,
                                    relatedServiceName:
                                      productId && (p.relatedServiceName || '').trim()
                                        ? p.relatedServiceName
                                        : preset.relatedServiceName,
                                    relatedServiceHref:
                                      productId && (p.relatedServiceHref || '').trim()
                                        ? p.relatedServiceHref
                                        : preset.relatedServiceHref,
                                  }));
                                }}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                  isActive
                                    ? 'border-purple-600 bg-purple-50 text-purple-800'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {preset.keyword}
                              </button>
                            );
                          })}
                          {LOCAL_SEO_PRESETS.map((preset) => {
                            const isActive = (payload.keyword || '').includes(preset.label);
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                  if (!title.trim()) setTitle(preset.suggestedTitle);
                                  const presetSync = syncArticleKeywordsPayload({
                                    title: title.trim() || preset.suggestedTitle,
                                    keyword: preset.keyword,
                                    keywords: preset.keywords,
                                    category: preset.category,
                                  });
                                  setPayload((p) => ({
                                    ...p,
                                    keyword: presetSync.keyword,
                                    keywords: presetSync.keywords,
                                    category: preset.category,
                                    slug: (p.slug || '').trim() || preset.suggestedSlug,
                                    relatedServiceName:
                                      productId && (p.relatedServiceName || '').trim()
                                        ? p.relatedServiceName
                                        : preset.relatedServiceName,
                                    relatedServiceHref:
                                      productId && (p.relatedServiceHref || '').trim()
                                        ? p.relatedServiceHref
                                        : preset.relatedServiceHref,
                                  }));
                                }}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                  isActive
                                    ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            メタタイトル案（検索結果表示）
                          </label>
                          <input
                            value={payload.metaTitle || ''}
                            onChange={(e) => setPayload((p) => ({ ...p, metaTitle: e.target.value }))}
                            placeholder="例: 【2026年最新】中小企業のAI導入手順と成功のポイント"
                            className={cls}
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            メタディスクリプション / 抜粋
                          </label>
                          <textarea
                            rows={2}
                            value={payload.metaDescription || payload.excerpt || ''}
                            onChange={(e) => setPayload((p) => ({ ...p, metaDescription: e.target.value, excerpt: e.target.value }))}
                            placeholder="記事の要約・読者がクリックしたくなる説明文"
                            className={cls}
                          />
                        </div>
                      </div>

                      {/* HP「お役立ち情報」関連サービス */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-700">
                            HP「お役立ち情報」関連サービス表示（商品未指定時はHP既定値）
                          </span>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600">HP上の表示名</label>
                            <input
                              value={payload.relatedServiceName || ''}
                              onChange={(e) => setPayload((p) => ({ ...p, relatedServiceName: e.target.value }))}
                              placeholder="例: 経営戦略・利益改善顧問"
                              className={cls}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600">遷移先ページ</label>
                            <select
                              value={
                                HP_RELATED_SERVICE_OPTIONS.some((opt) => opt.href === (payload.relatedServiceHref || ''))
                                  ? (payload.relatedServiceHref || '')
                                  : '__custom__'
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '__custom__') return;
                                setPayload((p) => ({ ...p, relatedServiceHref: val }));
                              }}
                              className={cls}
                            >
                              {HP_RELATED_SERVICE_OPTIONS.map((opt) => (
                                <option key={opt.href || 'default'} value={opt.href}>
                                  {opt.label}
                                </option>
                              ))}
                              {payload.relatedServiceHref &&
                                !HP_RELATED_SERVICE_OPTIONS.some((opt) => opt.href === payload.relatedServiceHref) && (
                                  <option value="__custom__">カスタム ({payload.relatedServiceHref})</option>
                                )}
                            </select>
                          </div>
                        </div>
                      </div>

                      {/* アイキャッチ画像 */}
                      {(() => {
                        const customThumb = (payload.thumbnailUrl || '').trim();
                        const parsedVideoForThumb = parseVideoEmbed(payload.videoUrl);
                        const youtubeThumbUrl =
                          parsedVideoForThumb?.provider === 'youtube'
                            ? String(parsedVideoForThumb.thumbnailUrl || '').trim()
                            : '';
                        const categoryDefaultPath = ARTICLE_CATEGORY_DEFAULT_IMAGE[payload.category || '経営改善・利益改善'] || '/images/hero-consulting.jpg';
                        const activeImgPath = customThumb || youtubeThumbUrl || categoryDefaultPath;
                        const siteBase = (customSiteUrl || 'https://corp.mstcorp.info').replace(/\/+$/, '');
                        const previewSrc = activeImgPath.startsWith('/') ? `${siteBase}${activeImgPath}` : activeImgPath;
                        const matchedPreset = HP_ARTICLE_PRESET_IMAGES.some((item) => item.value === customThumb) ? customThumb : '';
                        const isUploadedStorageImage = Boolean(customThumb && !matchedPreset && customThumb.includes('/storage/v1/object/public/'));
                        const isYoutubeThumbSelected = Boolean(youtubeThumbUrl && customThumb === youtubeThumbUrl);
                        const isYoutubeThumbAuto = Boolean(youtubeThumbUrl && !customThumb);

                        return (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                                <ImageIcon className="h-4 w-4 text-purple-600" />
                                アイキャッチ画像（任意）
                              </label>
                              <span className="text-[11px] font-medium text-slate-600">
                                {isUploadedStorageImage
                                  ? 'アップロード画像'
                                  : isYoutubeThumbSelected
                                  ? 'YouTubeサムネイル'
                                  : isYoutubeThumbAuto
                                  ? 'YouTubeサムネイル自動候補'
                                  : customThumb
                                  ? '個別画像を指定'
                                  : `カテゴリ自動画像（${payload.category || '経営改善・利益改善'}）`}
                              </span>
                            </div>
                            <div className="grid gap-3 md:grid-cols-[160px_1fr] items-start">
                              <div className="h-24 w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                                <img src={previewSrc} alt="アイキャッチ画像" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                              </div>
                              <div className="space-y-2">
                                <input
                                  ref={articleImageInputRef}
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp,image/gif"
                                  onChange={handleArticleImageFileChange}
                                  className="hidden"
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={uploadingImage}
                                    onClick={() => articleImageInputRef.current?.click()}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
                                  >
                                    <Upload className="h-3.5 w-3.5" />
                                    {uploadingImage ? 'アップロード中…' : '画像をアップロード'}
                                  </button>
                                  {youtubeThumbUrl && !isYoutubeThumbSelected && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPayload((p) => ({ ...p, thumbnailUrl: youtubeThumbUrl, heroImage: youtubeThumbUrl }));
                                        setImageUploadError('');
                                      }}
                                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                                    >
                                      <Film className="h-3.5 w-3.5" />
                                      YouTubeサムネイルを使う
                                    </button>
                                  )}
                                  {customThumb && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPayload((p) => ({ ...p, thumbnailUrl: '', heroImage: '' }));
                                        setImageUploadError('');
                                      }}
                                      className="rounded-xl border border-slate-200 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer"
                                    >
                                      自動画像に戻す
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setShowManualImageUrl((prev) => !prev)}
                                    className="text-[11px] text-purple-700 hover:underline font-medium cursor-pointer"
                                  >
                                    {showManualImageUrl ? 'URL欄を閉じる' : '画像URLを直接入力'}
                                  </button>
                                </div>
                                <select
                                  value={matchedPreset}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPayload((p) => ({ ...p, thumbnailUrl: val, heroImage: val }));
                                    setImageUploadError('');
                                  }}
                                  className={cls}
                                >
                                  <option value="">HP標準プリセット画像（カテゴリ自動）</option>
                                  {HP_ARTICLE_PRESET_IMAGES.map((preset) => (
                                    <option key={preset.value} value={preset.value}>
                                      {preset.label}
                                    </option>
                                  ))}
                                </select>
                                {imageUploadError && <p className="text-[11px] font-semibold text-rose-700">{imageUploadError}</p>}
                                {(showManualImageUrl || (customThumb && !matchedPreset && !isUploadedStorageImage)) && (
                                  <input
                                    type="text"
                                    value={payload.thumbnailUrl || ''}
                                    onChange={(e) => setPayload((p) => ({ ...p, thumbnailUrl: e.target.value, heroImage: e.target.value }))}
                                    placeholder={`https://... （空欄時: ${categoryDefaultPath}）`}
                                    className={cls}
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* 動画埋め込み */}
                      {(() => {
                        const parsedVideo = parseVideoEmbed(payload.videoUrl);
                        return (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                                <Film className="h-4 w-4 text-purple-600" />
                                埋め込み動画URL（YouTube / Vimeo / MP4・任意）
                              </label>
                              {parsedVideo && (
                                <span className="text-[11px] font-semibold text-emerald-700">動画プレイヤー埋め込み有効</span>
                              )}
                            </div>
                            <input
                              type="url"
                              value={payload.videoUrl || ''}
                              onChange={(e) => {
                                const nextVideoUrl = e.target.value;
                                const nextParsed = parseVideoEmbed(nextVideoUrl);
                                const nextYoutubeThumb =
                                  nextParsed?.provider === 'youtube' ? String(nextParsed.thumbnailUrl || '').trim() : '';
                                setPayload((p) => {
                                  const currentThumb = String(p.thumbnailUrl || '').trim();
                                  const isAutoYt = /^https:\/\/img\.youtube\.com\/vi\/[^/]+\/(hq|mq|sd|maxres)?default\.jpg$/i.test(currentThumb);
                                  const shouldSetThumb = Boolean(nextYoutubeThumb) && (!currentThumb || isAutoYt);
                                  return {
                                    ...p,
                                    videoUrl: nextVideoUrl,
                                    ...(shouldSetThumb ? { thumbnailUrl: nextYoutubeThumb, heroImage: nextYoutubeThumb } : {}),
                                  };
                                });
                              }}
                              placeholder="https://www.youtube.com/watch?v=... または https://youtu.be/..."
                              className={cls}
                            />
                            {payload.videoUrl?.trim() && !parsedVideo && (
                              <p className="text-[11px] text-amber-700">対応形式: YouTube・Vimeo・.mp4/.webm URL</p>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* 下部固定バー（スクロール追従 sticky bottom-0） */}
                  <div className="sticky bottom-0 z-20 -mx-5 -mb-5 border-t border-slate-200 bg-white/95 backdrop-blur-xs px-5 py-3 rounded-b-2xl flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {saving
                          ? '保存中…'
                          : editing && isPublishedArticleStatus(editing.status, payload.publishStatus)
                          ? '変更を保存（公開維持）'
                          : '下書きとして保存'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm(false)}
                        className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        キャンセル
                      </button>
                      {articleEditorStep !== 'basic' && (
                        <button
                          type="button"
                          onClick={() => setArticleEditorStep(articleEditorStep === 'seo' ? 'body' : 'basic')}
                          className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          前へ
                        </button>
                      )}
                      {articleEditorStep !== 'seo' && (
                        <button
                          type="button"
                          onClick={() => setArticleEditorStep(articleEditorStep === 'basic' ? 'body' : 'seo')}
                          className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          次へ
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {onCreateSnsFromArticle && (
                        <button
                          type="button"
                          disabled={!title.trim() && !payload.body?.trim()}
                          onClick={() => triggerCreateSnsFromArticle()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <Send className="h-3.5 w-3.5 text-purple-600" />
                          <span>この記事からSNS投稿を作成</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={cmsPosting === (editing?.id || 'current')}
                        onClick={() => void publishToOfficialWebsite(undefined, '公開')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Globe className="h-4 w-4" />
                        {cmsPosting === (editing?.id || 'current') ? 'HPへ反映中…' : '自社公式HPへ即時公開'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* 記事一覧（検索・絞り込み・ソート + 1行リスト展開型） */}
              {!form && (() => {
                const categoryOptions = Array.from(
                  new Set(articles.map((a) => String(a.payload?.category || '').trim()).filter(Boolean)),
                );
                const q = articleSearch.trim().toLowerCase();
                const filteredArticles = articles
                  .filter((art) => {
                    const isPosted =
                      isPublishedArticleStatus(art.status, art.payload?.publishStatus) ||
                      Boolean(art.payload?.publishedUrl);
                    if (articleStatusFilter === 'published' && !isPosted) return false;
                    if (articleStatusFilter === 'draft' && isPosted) return false;
                    if (articleCategoryFilter !== 'all' && String(art.payload?.category || '') !== articleCategoryFilter) {
                      return false;
                    }
                    if (!q) return true;
                    const hay = `${art.title} ${art.payload?.slug || ''} ${getArticleKeywordText(art.payload)} ${art.payload?.relatedServiceName || ''}`.toLowerCase();
                    return hay.includes(q);
                  })
                  .sort((a, b) => {
                    if (articleSort === 'updated_desc') {
                      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
                    }
                    const aDate = String(a.payload?.publishedDate || a.updated_at || '');
                    const bDate = String(b.payload?.publishedDate || b.updated_at || '');
                    return articleSort === 'published_asc'
                      ? aDate.localeCompare(bDate)
                      : bDate.localeCompare(aDate);
                  });

                return (
                  <div className="space-y-3">
                    {articles.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                          <div className="relative flex-1 min-w-[180px] max-w-xs">
                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="search"
                              value={articleSearch}
                              onChange={(e) => setArticleSearch(e.target.value)}
                              placeholder="記事タイトル・キーワード検索…"
                              className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-purple-500 focus:outline-none"
                            />
                          </div>
                          <select
                            aria-label="状態絞り込み"
                            value={articleStatusFilter}
                            onChange={(e) => setArticleStatusFilter(e.target.value as 'all' | 'published' | 'draft')}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                          >
                            <option value="all">すべて ({articles.length})</option>
                            <option value="published">公開中 ({publishedArticles.length})</option>
                            <option value="draft">下書き ({Math.max(0, articles.length - publishedArticles.length)})</option>
                          </select>
                          {categoryOptions.length > 1 && (
                            <select
                              aria-label="カテゴリ絞り込み"
                              value={articleCategoryFilter}
                              onChange={(e) => setArticleCategoryFilter(e.target.value)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                            >
                              <option value="all">全カテゴリ</option>
                              {categoryOptions.map((cat) => (
                                <option key={cat} value={cat}>{cat}</option>
                              ))}
                            </select>
                          )}
                          <select
                            aria-label="並び替え"
                            value={articleSort}
                            onChange={(e) => setArticleSort(e.target.value as 'published_desc' | 'published_asc' | 'updated_desc')}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                          >
                            <option value="published_desc">公開日 新しい順</option>
                            <option value="published_asc">公開日 古い順</option>
                            <option value="updated_desc">更新日 新しい順</option>
                          </select>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {filteredArticles.length} / {articles.length}件
                        </span>
                      </div>
                    )}

                    {articles.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center shadow-xs">
                        <FileText className="mx-auto h-8 w-8 text-slate-400 mb-2" />
                        <p className="text-sm font-semibold text-slate-700">作成された記事はまだありません。</p>
                        <p className="text-xs text-slate-500 mt-1">「新しい記事を作成」からAIを使って記事を作成できます。</p>
                      </div>
                    ) : filteredArticles.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                        条件に一致する記事が見つかりません。検索条件や絞り込みを変更してください。
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                        {filteredArticles.map((art) => {
                          const isPosted =
                            isPublishedArticleStatus(art.status, art.payload?.publishStatus) ||
                            Boolean(art.payload?.publishedUrl);
                          const isExpanded = expandedArticleIds.has(art.id);
                          const rawSlug = (art.payload?.slug || '').trim();
                          const fallbackIdSlug = art.id.replace(/^article-/, '');
                          const cleanSlug = rawSlug || (/^\d{10,}$/.test(fallbackIdSlug) ? '' : fallbackIdSlug);
                          const computedUrl =
                            art.payload?.publishedUrl ||
                            (isPosted && cleanSlug ? `${customMediaUrl.replace(/\/+$/, '')}/${cleanSlug}/` : '');
                          const articleKeyword = getArticleKeywordText(art.payload);
                          const articleMetaDesc = getArticleMetaDescription(art.payload);
                          const resolvedRelated = resolveArticleRelatedServicePayload({
                            productId: art.product_id,
                            products,
                            hpProducts: allProducts,
                            category: art.payload?.category,
                            currentRelatedServiceName: art.payload?.relatedServiceName,
                            currentRelatedServiceHref: art.payload?.relatedServiceHref,
                          });
                          const dateText = art.payload?.publishedDate || (art.updated_at ? art.updated_at.slice(0, 10) : '');

                          const menuItems: OverflowMenuItem[] = [
                            ...(onCreateSnsFromArticle
                              ? [{
                                  id: 'sns',
                                  label: 'この記事からSNS投稿を作成',
                                  icon: <Send className="h-3.5 w-3.5 text-purple-600" />,
                                  onClick: () => triggerCreateSnsFromArticle(art),
                                }]
                              : []),
                            ...(computedUrl
                              ? [{
                                  id: 'open',
                                  label: '公開記事を開く',
                                  icon: <ExternalLink className="h-3.5 w-3.5" />,
                                  onClick: () => {
                                    window.open(computedUrl, '_blank', 'noopener,noreferrer');
                                  },
                                }]
                              : []),
                            {
                              id: 'delete',
                              label: '記事を削除',
                              icon: <Trash2 className="h-3.5 w-3.5" />,
                              danger: true,
                              onClick: () => remove(art),
                            },
                          ];

                          return (
                            <div key={art.id} className="hover:bg-slate-50/70 transition">
                              <div className="flex items-center justify-between gap-3 px-4 py-3">
                                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    aria-label={isExpanded ? `${art.title}の詳細を閉じる` : `${art.title}の詳細を開く`}
                                    onClick={() => {
                                      setExpandedArticleIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(art.id)) next.delete(art.id);
                                        else next.add(art.id);
                                        return next;
                                      });
                                    }}
                                    className="mt-0.5 rounded p-0.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                                  >
                                    {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <button
                                        type="button"
                                        onClick={() => edit(art)}
                                        className="font-semibold text-sm text-slate-900 hover:text-purple-700 text-left truncate max-w-full cursor-pointer"
                                      >
                                        {art.title}
                                      </button>
                                      <span
                                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold border ${
                                          isPosted
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                            : 'bg-slate-100 border-slate-200 text-slate-600'
                                        }`}
                                      >
                                        {isPosted ? 'HP公開中' : '下書き'}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                      {[
                                        art.payload?.category || '一般',
                                        resolvedRelated.relatedServiceName ? `関連: ${resolvedRelated.relatedServiceName}` : '',
                                        dateText ? `公開日 ${dateText}` : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isPosted ? (
                                    <button
                                      type="button"
                                      disabled={cmsPosting === art.id}
                                      onClick={() => {
                                        setConfirmModal({
                                          title: '記事を下書きに戻しますか？',
                                          message: `記事「${art.title}」の公開ステータスを下書きへ戻します。公開ページ一覧からは非表示になります。`,
                                          confirmLabel: '下書きに戻す',
                                          onConfirm: async () => {
                                            await publishToOfficialWebsite(art, '下書き');
                                          },
                                        });
                                      }}
                                      className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      下書きに戻す
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={cmsPosting === art.id}
                                      onClick={() => void publishToOfficialWebsite(art, '公開')}
                                      className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      HPに公開
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => edit(art)}
                                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer"
                                  >
                                    編集
                                  </button>
                                  <OverflowMenu label={`${art.title}の操作`} items={menuItems} />
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="border-t border-slate-100 bg-slate-50/70 px-10 py-3 space-y-1.5 text-xs text-slate-600">
                                  {computedUrl && (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-slate-700">公開URL:</span>
                                      <a
                                        href={computedUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-mono text-purple-700 underline hover:text-purple-900 break-all inline-flex items-center gap-1"
                                      >
                                        <span>{safeDecodeDisplayUrl(computedUrl)}</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    </div>
                                  )}
                                  {articleMetaDesc && (
                                    <p className="text-slate-600 leading-relaxed">
                                      <span className="font-semibold text-slate-700 mr-1.5">抜粋:</span>
                                      {articleMetaDesc}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                                    {articleKeyword && <span>狙うKW: {articleKeyword}</span>}
                                    {parseVideoEmbed(art.payload?.videoUrl) && <span>· 埋め込み動画あり</span>}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* ========================================================
              TAB 2: 自社HP・メディア連携設定
             ======================================================== */}
          {tab === 'settings' && (() => {
            const officialMedia = media[0] || DEFAULT_OFFICIAL_MEDIA;
            const latestUpdateRaw = [officialMedia?.updated_at, ...publishedArticles.map((a) => a.updated_at), ...publishedProducts.map((p) => p.updated_at)]
              .filter(Boolean)
              .sort((a, b) => String(b).localeCompare(String(a)))[0];
            const latestUpdateLabel = latestUpdateRaw
              ? new Date(latestUpdateRaw).toLocaleString('ja-JP', {
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '未記録';

            return (
              <div className="space-y-6">
                {/* メイン連携ステータスカード */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="h-9 w-9 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-700 shrink-0">
                        <Globe className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">自社HP・連携設定</h3>
                          <span className="rounded px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            自動連携中
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1 tabular-nums">
                          自動連携中 · 最終更新: <span className="font-mono">{latestUpdateLabel}</span> · 公開記事 {publishedArticles.length}件・HP掲載商品 {publishedProducts.length}件
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-1">
                          <span>
                            サイトURL:{' '}
                            <a href={customSiteUrl} target="_blank" rel="noreferrer" className="text-purple-700 underline font-mono">
                              {customSiteUrl}
                            </a>
                          </span>
                          <span>·</span>
                          <span>
                            メディア:{' '}
                            <a href={customMediaUrl} target="_blank" rel="noreferrer" className="text-purple-700 underline font-mono">
                              {customMediaUrl}
                            </a>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          edit({
                            ...officialMedia,
                            payload: {
                              ...(officialMedia.payload || {}),
                              url: officialMedia.payload?.url || customSiteUrl,
                              mediaUrl: officialMedia.payload?.mediaUrl || customMediaUrl,
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 transition cursor-pointer shadow-2xs"
                      >
                        <Pencil className="h-3.5 w-3.5 text-purple-600" />
                        <span>URL・HP設定を編集</span>
                      </button>
                      <a
                        href={customMediaUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 border border-slate-200 transition shadow-2xs"
                      >
                        <span>本番メディアを開く</span>
                        <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                      </a>
                    </div>
                  </div>

                  {(officialMedia?.payload?.target || officialMedia?.payload?.purpose) && (
                    <div className="space-y-1 text-xs text-slate-600">
                      {officialMedia?.payload?.target && <p>ターゲット: {officialMedia.payload.target}</p>}
                      {officialMedia?.payload?.purpose && <p className="text-slate-500">目的: {officialMedia.payload.purpose}</p>}
                    </div>
                  )}

                  {/* 自動更新フック・技術詳細（折りたたみ） */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/50">
                    <button
                      type="button"
                      onClick={() => setShowTechDetails((v) => !v)}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      <span>自動更新フック・連携詳細</span>
                      {showTechDetails ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
                    </button>
                    {showTechDetails && (
                      <div className="space-y-4 px-4 pb-4 pt-2 border-t border-slate-200/70">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                          <div className="rounded-xl bg-white p-3 border border-slate-200 space-y-1">
                            <span className="text-[10px] text-slate-500 font-semibold">サイト基盤</span>
                            <p className="font-bold text-slate-900 flex items-center gap-1.5">
                              <Layers className="h-3.5 w-3.5 text-purple-600" />
                              公式Webサイト連携
                            </p>
                          </div>
                          <div className="rounded-xl bg-white p-3 border border-slate-200 space-y-1">
                            <span className="text-[10px] text-slate-500 font-semibold">データ同期</span>
                            <p className="font-bold text-emerald-700 flex items-center gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              リアルタイム同期
                            </p>
                          </div>
                          <div className="rounded-xl bg-white p-3 border border-slate-200 space-y-1">
                            <span className="text-[10px] text-slate-500 font-semibold">公開反映</span>
                            <p className="font-bold text-slate-900 flex items-center gap-1.5">
                              <Zap className="h-3.5 w-3.5 text-amber-600" />
                              自動更新対応
                            </p>
                          </div>
                          <div className="rounded-xl bg-white p-3 border border-slate-200 space-y-1">
                            <span className="text-[10px] text-slate-500 font-semibold">反響取り込み</span>
                            <p className="font-bold text-indigo-700 flex items-center gap-1.5">
                              <ArrowRight className="h-3.5 w-3.5 text-indigo-600" />
                              リード自動集約
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h5 className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                                <Zap className="h-4 w-4 text-amber-600" />
                                公開時の自動再構築フック設定（任意）
                              </h5>
                              <p className="text-[11px] text-slate-500">
                                自動更新用URLを登録すると、「HPに公開」実行時に静的ページ再生成を自動で開始します。
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={testingDeployHook}
                              onClick={() => void testVercelDeployHook(officialMedia?.payload?.vercelDeployHook)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 transition disabled:opacity-50 cursor-pointer shadow-2xs"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${testingDeployHook ? 'animate-spin text-purple-600' : 'text-slate-500'}`} />
                              {testingDeployHook ? 'テスト送信中…' : '反映テストを送信'}
                            </button>
                          </div>

                          {deployHookNotice && (
                            <div className="p-2.5 rounded-lg bg-purple-50 border border-purple-200 text-xs text-purple-900">
                              {deployHookNotice}
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                            <div className="sm:col-span-10 relative">
                              <input
                                type={showDeployHook ? 'url' : 'password'}
                                autoComplete="off"
                                value={officialMedia?.payload?.vercelDeployHook || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const officialId = officialMedia?.id || DEFAULT_OFFICIAL_MEDIA.id;
                                  setRows((prev) =>
                                    prev.some((r) => r.id === officialId)
                                      ? prev.map((r) =>
                                          r.id === officialId ? { ...r, payload: { ...r.payload, vercelDeployHook: val } } : r
                                        )
                                      : [{ ...officialMedia, payload: { ...officialMedia.payload, vercelDeployHook: val } } as Row, ...prev]
                                  );
                                }}
                                placeholder="https://...（自動更新用Webhook URL）"
                                className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-2.5 pr-9 text-xs text-slate-900 font-mono focus:border-purple-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowDeployHook((v) => !v)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                title={showDeployHook ? 'Hook URLを隠す' : 'Hook URLを表示'}
                                aria-label={showDeployHook ? 'Hook URLを隠す' : 'Hook URLを表示'}
                              >
                                {showDeployHook ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                            <div className="sm:col-span-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  const db = getSupabase();
                                  if (db && userId) {
                                    await db.from('mst_ai_acquisition_records').upsert({
                                      user_id: userId,
                                      id: officialMedia.id,
                                      record_type: 'media',
                                      title: officialMedia.title,
                                      status: '連携稼働中',
                                      payload: officialMedia.payload,
                                      updated_at: new Date().toISOString(),
                                    }, { onConflict: 'user_id,id' });
                                    setNotice('自動更新フック設定を保存しました。');
                                    setTimeout(() => setNotice(''), 3000);
                                  }
                                }}
                                className="w-full py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition shadow-2xs cursor-pointer"
                              >
                                設定を保存
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* URL・HP連携設定 統合編集フォーム */}
                {form && (
                  <form onSubmit={(e) => void save(e)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <h4 className="font-bold text-slate-900 text-base">
                        {editing ? `URL・HP連携設定を編集: ${editing.title}` : '新規メディア・CMSを登録'}
                      </h4>
                      <button
                        type="button"
                        onClick={() => setForm(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        閉じる
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold text-slate-600">URLプリセット候補:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { site: 'https://corp.mstcorp.info', mediaUrl: 'https://corp.mstcorp.info/media', label: 'corp.mstcorp.info/media（公式メディア）' },
                          { site: 'https://corp.mstcorp.info', mediaUrl: 'https://corp.mstcorp.info', label: 'corp.mstcorp.info（トップ直下）' },
                        ].map((preset) => (
                          <button
                            key={preset.mediaUrl}
                            type="button"
                            onClick={() => setPayload((p) => ({ ...p, url: preset.site, mediaUrl: preset.mediaUrl }))}
                            className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-purple-50 text-slate-700 hover:text-purple-700 border border-slate-200 cursor-pointer transition font-mono"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          メディア名称 <span className="text-rose-600">*</span>
                        </label>
                        <input
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="例: 有限会社MST 公式オウンドメディア"
                          className={cls}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          コーポレートHP トップURL <span className="text-rose-600">*</span>
                        </label>
                        <input
                          required
                          type="url"
                          value={payload.url || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, url: e.target.value }))}
                          placeholder="https://corp.mstcorp.info"
                          className={cls}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          記事公開先メディアURL <span className="text-rose-600">*</span>
                        </label>
                        <input
                          required
                          type="url"
                          value={payload.mediaUrl || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, mediaUrl: e.target.value }))}
                          placeholder="https://corp.mstcorp.info/media"
                          className={cls}
                        />
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          CMS・システム種別
                        </label>
                        <select
                          value={payload.cms || 'Astro + Supabase (Vercel) / Google Antigravity'}
                          onChange={(e) => setPayload((p) => ({ ...p, cms: e.target.value }))}
                          className={cls}
                        >
                          <option value="Astro + Supabase (Vercel) / Google Antigravity">
                            自社公式HP連携（推奨）
                          </option>
                          <option value="WordPress">外部WordPress（REST API）</option>
                          <option value="その他・自社独自CMS">その他・自社独自CMS</option>
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            HP自動更新用Webhook URL（任意・マスク保護）
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowDeployHook((v) => !v)}
                            className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            {showDeployHook ? '隠す' : '一時表示'}
                          </button>
                        </div>
                        <input
                          type={showDeployHook ? 'url' : 'password'}
                          autoComplete="off"
                          value={payload.vercelDeployHook || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, vercelDeployHook: e.target.value }))}
                          placeholder="https://...（自動更新用Webhook URL）"
                          className={cls}
                        />
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">ターゲット読者</label>
                        <input
                          value={payload.target || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, target: e.target.value }))}
                          placeholder="例: 業務改善やAI活用を検討する経営層・事業責任者"
                          className={cls}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">運用目的・ゴール</label>
                        <input
                          value={payload.purpose || ''}
                          onChange={(e) => setPayload((p) => ({ ...p, purpose: e.target.value }))}
                          placeholder="例: 利益改善・DXノウハウ発信による無料診断受診・リード獲得"
                          className={cls}
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setForm(false)}
                        className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        キャンセル
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs cursor-pointer"
                      >
                        {saving ? '保存中…' : '設定を保存'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 公式HP「商品・ツール」ページの掲載管理（自社HP連携設定の下） */}
                <HpProductListingManager
                  rows={rows}
                  userId={userId}
                  onRowsChange={(updater) => setRows((prev) => updater(prev as any) as Row[])}
                  kickDeploy={async () => (await kickDeployHook()).triggered}
                />
              </div>
            );
          })()}

          {/* ========================================================
              TAB 3: SEO分析＆リライト管理（統合）
             ======================================================== */}
          {tab === 'seo' && (
            <div className="space-y-4">

              {/* ヘッダー＆連携状況バナー */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5 text-purple-600" />
                      <h3 className="font-bold text-base text-slate-900">SEO分析＆リライト管理</h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      公開記事 {publishedArticles.length} / {articles.length}件 · HP掲載商品 {publishedProducts.length} / {allProducts.length}件 · {hasDeployHook ? 'サイト自動更新設定あり' : '自動更新の設定なし'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <OverflowMenu
                      label="取り込み・記録"
                      items={[
                        {
                          id: 'csv-import',
                          label: 'CSV一括取り込み',
                          icon: <Upload className="h-3.5 w-3.5 text-purple-600" />,
                          onClick: () => {
                            setShowCsvModal(true);
                            setCsvError('');
                            setCsvParsed(null);
                            setCsvFile(null);
                          },
                        },
                        {
                          id: 'manual-seo',
                          label: '手動で実績を記録',
                          icon: <Plus className="h-3.5 w-3.5" />,
                          onClick: () => {
                            reset();
                            selectSeoMode('seo');
                          },
                        },
                        ...(!isGoogleConnected && sampleSeoRecords.length > 0
                          ? [
                              {
                                id: 'cleanup-samples',
                                label: `サンプル削除（${sampleSeoRecords.length}件）`,
                                icon: <Trash2 className="h-3.5 w-3.5" />,
                                danger: true,
                                disabled: cleaningSeoDupes,
                                onClick: () => void cleanupSampleSeoRecords(),
                              },
                            ]
                          : []),
                        ...(dedupedSeo.duplicateIds.length > 0
                          ? [
                              {
                                id: 'cleanup-dupes',
                                label: `重複整理（${dedupedSeo.duplicateIds.length}件）`,
                                icon: <RefreshCw className="h-3.5 w-3.5" />,
                                disabled: cleaningSeoDupes,
                                onClick: () => void cleanupDuplicateSeoRecords(),
                              },
                            ]
                          : []),
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() => setShowGoogleModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition shadow-2xs cursor-pointer"
                    >
                      <Key className="h-3.5 w-3.5 text-slate-500" />
                      <span>{isGoogleConnected ? 'Google検索データの連携設定' : '連携設定'}</span>
                    </button>
                    {isGoogleConnected && (
                      <button
                        type="button"
                        onClick={() => void handleSyncGsc()}
                        disabled={gscSyncing}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-3.5 py-2 text-xs font-bold text-white transition shadow-xs cursor-pointer disabled:opacity-50"
                        title="Google Search Console API から直近28日分のSEO実績を同期"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${gscSyncing ? 'animate-spin' : ''}`} />
                        <span>{gscSyncing ? '同期中…' : 'Google検索データを更新'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 1行ステータスバナー */}
                {isGoogleConnected ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      Google検索データと連携済み（実データのみ表示{lastSyncedAt ? ` · 最終同期 ${lastSyncedAt}` : ''}）
                    </span>
                    {!hasDeployHook && (
                      <button
                        type="button"
                        onClick={() => selectOwnMediaTab('settings')}
                        className="text-[11px] font-semibold text-emerald-900 underline cursor-pointer"
                      >
                        自動更新を設定
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-950">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                      <span className="truncate font-medium">
                        Google検索データとの連携は未設定（手動入力・CSV取込中{seoBreakdown.gsc > 0 ? ` · 過去Google同期 ${seoBreakdown.gsc}件` : ''}）
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowGoogleModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition cursor-pointer shrink-0"
                    >
                      Google検索データと連携
                    </button>
                  </div>
                )}
              </div>

              {/* Level 3: セグメント切替（SEO実績 ↔ 公開コンテンツSEO ↔ リライトタスク） */}
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 w-fit" role="tablist" aria-label="SEO詳細モード">
                <button
                  type="button"
                  role="tab"
                  aria-selected={seoSubMode === 'seo'}
                  onClick={() => { selectSeoMode('seo'); setForm(false); }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer ${seoSubMode === 'seo' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <BarChart2 className="h-3.5 w-3.5" />
                  <span>SEO実績データ{dedupedSeo.unique.length > 0 ? ` (${dedupedSeo.unique.length})` : ''}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={seoSubMode === 'content'}
                  onClick={() => { selectSeoMode('content'); setForm(false); }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer ${seoSubMode === 'content' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>公開コンテンツSEO（記事{publishedArticles.length}・商品{publishedProducts.length}）</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={seoSubMode === 'rewrite'}
                  onClick={() => { selectSeoMode('rewrite'); setForm(false); }}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer ${seoSubMode === 'rewrite' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>リライトタスク{rewriteList.length > 0 ? ` (${rewriteList.length})` : ''}</span>
                </button>
              </div>

              {/* ===== SEO実績サブパネル ===== */}
              {seoSubMode === 'seo' && (
                <div className="space-y-3">
                  {form && (
                    <form onSubmit={(e) => void save(e)} className="space-y-4 rounded-2xl border border-purple-200 bg-purple-50/40 p-5 shadow-xs">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                          <BarChart2 className="h-4 w-4 text-purple-600" />
                          SEO実績を記録（Search Consoleの数値を入力）
                        </h4>
                        <button type="button" onClick={() => setForm(false)} className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer">閉じる</button>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">記録タイトル <span className="text-rose-500">*</span></label>
                          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例: 2026年11月 検索パフォーマンスレポート" className={cls} />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">対象記事</label>
                          {articles.length === 0 ? (
                            <div className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-500">
                              サイト全体（登録記事0件）
                            </div>
                          ) : (
                            <select value={payload.articleId || ''} onChange={(e) => setPayload((p) => ({ ...p, articleId: e.target.value }))} className={cls}>
                              <option value="">全体 / 記事を選択</option>
                              {articles.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                            </select>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">検索表示回数（インプレッション）</label>
                          <input type="number" min="0" value={payload.impressions || ''} onChange={(e) => setPayload((p) => ({ ...p, impressions: e.target.value }))} placeholder="例: 1200" className={cls} />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">クリック数</label>
                          <input type="number" min="0" value={payload.clicks || ''} onChange={(e) => setPayload((p) => ({ ...p, clicks: e.target.value }))} placeholder="例: 48" className={cls} />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">平均掲載順位</label>
                          <input type="number" step="0.1" min="1" value={payload.avgPosition || ''} onChange={(e) => setPayload((p) => ({ ...p, avgPosition: e.target.value }))} placeholder="例: 8.3" className={cls} />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">問い合わせ数 / リード数</label>
                          <input type="number" min="0" value={payload.leads || ''} onChange={(e) => setPayload((p) => ({ ...p, leads: e.target.value }))} placeholder="例: 3" className={cls} />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700">メモ（気づき・課題など）</label>
                          <input value={payload.memo || ''} onChange={(e) => setPayload((p) => ({ ...p, memo: e.target.value }))} placeholder="例: 順位8位なのにCTRが2%台。タイトル改善でクリック率上げられそう。" className={cls} />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button type="button" onClick={() => setForm(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer">キャンセル</button>
                        <button type="submit" disabled={saving} className="rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs cursor-pointer">
                          {saving ? '保存中…' : '実績を保存'}
                        </button>
                      </div>
                    </form>
                  )}

                  {!form && (
                    dedupedSeo.unique.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center shadow-xs space-y-3">
                        <BarChart2 className="mx-auto h-8 w-8 text-slate-300" />
                        <div>
                          <p className="text-sm font-semibold text-slate-700">SEO実績データがまだありません</p>
                          <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto leading-relaxed">
                            Search ConsoleのCSVファイルを取り込むか、右上の「取り込み・記録」メニューから手動入力してください。
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                          <button
                            type="button"
                            onClick={() => { setShowCsvModal(true); setCsvError(''); setCsvParsed(null); setCsvFile(null); }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 transition shadow-2xs cursor-pointer"
                          >
                            <Upload className="h-4 w-4 text-purple-600" />
                            CSVから一括取り込み
                          </button>
                          <button
                            type="button"
                            onClick={reset}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                            手動で実績を記録
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* データ種別内訳・フィルタ */}
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2 text-slate-600 tabular-nums">
                            <span className="font-semibold text-slate-800">内訳:</span>
                            <span>{isGoogleConnected ? 'Google同期' : '過去のGoogle取得'} {seoBreakdown.gsc}件</span>
                            <span>· CSV {seoBreakdown.csv}件</span>
                            <span>· 手動 {seoBreakdown.manual}件</span>
                            {seoBreakdown.sample > 0 && <span className="text-rose-700 font-semibold">· サンプル {seoBreakdown.sample}件</span>}
                          </div>
                          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                            <button
                              type="button"
                              onClick={() => setSeoDataFilter('all')}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                seoDataFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              すべて ({seoBreakdown.total})
                            </button>
                            <button
                              type="button"
                              onClick={() => setSeoDataFilter('real_only')}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                seoDataFilter === 'real_only' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              実データのみ ({seoBreakdown.realTotal})
                            </button>
                          </div>
                        </div>

                        {visibleSeoRows.length === 0 ? (
                          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                            実データ（Google同期・CSV取込）に該当するレコードがまだありません。「すべて」に切り替えるか、Google連携設定・CSV取り込みを行ってください。
                          </div>
                        ) : (() => {
                          const toggleSort = (key: 'impressions' | 'ctr' | 'avgPosition') => {
                            if (seoSortKey === key) {
                              setSeoSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                            } else {
                              setSeoSortKey(key);
                              setSeoSortDir(key === 'avgPosition' ? 'asc' : 'desc');
                            }
                          };

                          const computedRows = visibleSeoRows.map((r) => {
                            const linkedArticle = articles.find((a) => a.id === r.payload.articleId);
                            const resolved = resolvePageInfo(r.payload.pageUrl || r.payload.query || r.title, articles);
                            const finalArticle = linkedArticle || (resolved.matchedArticleId ? articles.find((a) => a.id === resolved.matchedArticleId) : undefined);
                            const displayTitle = finalArticle?.title || resolved.displayName || r.title;
                            const dataBadge = classifySeoRecordBadge(r, isGoogleConnected);
                            const fullUrl = r.payload.pageUrl || resolved.fullUrl;
                            const cleanPath = resolved.cleanPath || (fullUrl ? fullUrl.replace(/^https?:\/\/[^/]+/, '') : '');
                            const imp = Number(r.payload.impressions || 0);
                            const clicks = Number(r.payload.clicks || 0);
                            const ctrNum = imp > 0 ? (clicks / imp) * 100 : 0;
                            const avgPosNum = r.payload.avgPosition ? Number(r.payload.avgPosition) : null;
                            let rewriteReason: string | null = null;
                            if (avgPosNum !== null && avgPosNum >= 3 && avgPosNum <= 15 && ctrNum < 3) {
                              rewriteReason = `順位 ${avgPosNum.toFixed(1)}位でCTR ${ctrNum.toFixed(1)}%（3%未満）`;
                            } else if (avgPosNum !== null && avgPosNum > 10 && avgPosNum <= 20) {
                              rewriteReason = `平均順位 ${avgPosNum.toFixed(1)}位（11〜20位・1ページ目圏外）`;
                            } else if (imp >= 100 && ctrNum < 1.5) {
                              rewriteReason = `表示 ${imp.toLocaleString()}回でCTR ${ctrNum.toFixed(1)}%（クリック改善推奨）`;
                            }
                            return {
                              row: r,
                              resolved,
                              finalArticle,
                              displayTitle,
                              dataBadge,
                              fullUrl,
                              cleanPath,
                              imp,
                              clicks,
                              ctrNum,
                              avgPosNum,
                              rewriteReason,
                            };
                          });

                          const sortedSeoRows = [...computedRows].sort((a, b) => {
                            let av = 0;
                            let bv = 0;
                            if (seoSortKey === 'impressions') {
                              av = a.imp;
                              bv = b.imp;
                            } else if (seoSortKey === 'ctr') {
                              av = a.ctrNum;
                              bv = b.ctrNum;
                            } else {
                              av = a.avgPosNum ?? 999;
                              bv = b.avgPosNum ?? 999;
                            }
                            return seoSortDir === 'asc' ? av - bv : bv - av;
                          });

                          return (
                            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                  <tr>
                                    <th className="py-2.5 px-3 font-semibold">ページ / クエリ</th>
                                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                      <button type="button" onClick={() => toggleSort('impressions')} className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer">
                                        <span>表示回数</span>
                                        <ArrowUpDown className={`h-3 w-3 ${seoSortKey === 'impressions' ? 'text-purple-600' : 'text-slate-400'}`} />
                                      </button>
                                    </th>
                                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                      <button type="button" onClick={() => toggleSort('ctr')} className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer">
                                        <span>クリック / CTR</span>
                                        <ArrowUpDown className={`h-3 w-3 ${seoSortKey === 'ctr' ? 'text-purple-600' : 'text-slate-400'}`} />
                                      </button>
                                    </th>
                                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                      <button type="button" onClick={() => toggleSort('avgPosition')} className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer">
                                        <span>平均順位</span>
                                        <ArrowUpDown className={`h-3 w-3 ${seoSortKey === 'avgPosition' ? 'text-purple-600' : 'text-slate-400'}`} />
                                      </button>
                                    </th>
                                    <th className="py-2.5 px-3 font-semibold">リライト推奨理由</th>
                                    <th className="py-2.5 px-3 font-semibold text-right">操作</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200">
                                  {sortedSeoRows.map(({ row: r, resolved, finalArticle, displayTitle, dataBadge, fullUrl, cleanPath, imp, clicks, ctrNum, avgPosNum, rewriteReason }) => {
                                    const ctrLabel = imp > 0 ? `${ctrNum.toFixed(1)}%` : '-';
                                    const posLabel = avgPosNum !== null ? `${avgPosNum.toFixed(1)}位` : '-';
                                    const overflowItems: OverflowMenuItem[] = [
                                      ...(finalArticle
                                        ? [{
                                            id: 'edit-article',
                                            label: '対象記事を編集',
                                            icon: <Edit3 className="h-3.5 w-3.5 text-purple-600" />,
                                            onClick: () => {
                                              selectOwnMediaTab('articles');
                                              edit(finalArticle);
                                            },
                                          }]
                                        : []),
                                      ...(resolved.pageType === 'product'
                                        ? [{
                                            id: 'edit-products',
                                            label: 'HP掲載商品設定へ',
                                            icon: <Globe className="h-3.5 w-3.5" />,
                                            onClick: () => selectOwnMediaTab('settings'),
                                          }]
                                        : []),
                                      ...(fullUrl
                                        ? [{
                                            id: 'open-page',
                                            label: '実際のページを開く',
                                            icon: <ExternalLink className="h-3.5 w-3.5" />,
                                            onClick: () => {
                                              window.open(fullUrl, '_blank', 'noopener,noreferrer');
                                            },
                                          }]
                                        : []),
                                      {
                                        id: 'edit-seo',
                                        label: '記録値を編集',
                                        icon: <Pencil className="h-3.5 w-3.5" />,
                                        onClick: () => edit(r),
                                      },
                                      {
                                        id: 'delete-seo',
                                        label: '削除',
                                        icon: <Trash2 className="h-3.5 w-3.5" />,
                                        danger: true,
                                        onClick: () => remove(r),
                                      },
                                    ];

                                    return (
                                      <tr key={r.id} className="hover:bg-slate-50/70">
                                        <td className="py-2.5 px-3 max-w-[280px]">
                                          <div className="font-semibold text-slate-900 truncate" title={displayTitle}>
                                            {displayTitle}
                                          </div>
                                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate mt-0.5">
                                            <span>{finalArticle ? '自社記事' : resolved.typeLabel}</span>
                                            <span>·</span>
                                            <span>{dataBadge.label}</span>
                                            {cleanPath && (
                                              <>
                                                <span>·</span>
                                                <span className="font-mono truncate" title={safeDecodeDisplayUrl(cleanPath)}>
                                                  {safeDecodeDisplayUrl(cleanPath)}
                                                </span>
                                              </>
                                            )}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                          {imp.toLocaleString()}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                          <span className="text-slate-900 font-semibold">{clicks.toLocaleString()}</span>
                                          <span className="text-slate-400 mx-1">/</span>
                                          <span className={ctrNum > 0 && ctrNum < 3 ? 'text-orange-700 font-semibold' : 'text-slate-600'}>{ctrLabel}</span>
                                        </td>
                                        <td className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${avgPosNum !== null && avgPosNum > 10 ? 'text-orange-700 font-semibold' : 'text-slate-800'}`}>
                                          {posLabel}
                                        </td>
                                        <td className="py-2.5 px-3 max-w-[260px]">
                                          {rewriteReason ? (
                                            <span className="inline-block rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800">
                                              {rewriteReason}
                                            </span>
                                          ) : (
                                            <span className="text-[11px] text-slate-400">問題なし</span>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center gap-1.5">
                                            {rewriteReason && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  selectSeoMode('rewrite');
                                                  setTitle(`【リライト】${finalArticle?.title || displayTitle}`);
                                                  setPayload({ articleId: finalArticle?.id || r.payload.articleId || '', change: rewriteReason });
                                                  setEditing(null);
                                                  setForm(true);
                                                }}
                                                className="rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 px-2 py-1 text-[11px] font-semibold text-orange-800 cursor-pointer"
                                              >
                                                リライト登録
                                              </button>
                                            )}
                                            <OverflowMenu label={`${displayTitle}の操作`} items={overflowItems} />
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          );
                        })()}
                      </div>
                    )
                  )}
                </div>
              )}

              {/* ===== 公開コンテンツSEO（記事・商品ツール連動）サブパネル ===== */}
              {seoSubMode === 'content' && (() => {
                const baseSiteUrl = (media[0]?.payload?.url || customSiteUrl || 'https://corp.mstcorp.info').replace(/\/+$/, '');
                const baseMediaDir = (media[0]?.payload?.mediaUrl || customMediaUrl || `${baseSiteUrl}/media`).replace(/\/+$/, '');
                const productsSeo = findSeoRecordForPath(dedupedSeo.unique, '/products');
                const sortedArticles = [...articles].sort((a, b) => {
                  const aPub = ['公開', 'published', '公開済み'].includes(a.status || a.payload?.publishStatus || '') ? 1 : 0;
                  const bPub = ['公開', 'published', '公開済み'].includes(b.status || b.payload?.publishStatus || '') ? 1 : 0;
                  if (aPub !== bPub) return bPub - aPub;
                  return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
                });

                return (
                  <div className="space-y-4">
                    {/* 商品・ツール一覧ページ (/products/) SEOカード */}
                    <article className="rounded-2xl border border-teal-200 bg-white p-4 shadow-xs space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            <span className="inline-flex items-center rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700">
                              商品・ツール一覧ページ
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600">
                              公開中 {publishedProducts.length}件 / 全 {allProducts.length}件
                            </span>
                          </div>
                          <h4 className="font-bold text-slate-900 text-sm">🛠️ 業務改善ツール・自社商品一覧</h4>
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                            <span className="font-mono">/products/</span>
                            <a
                              href={`${baseSiteUrl}/products/`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-purple-600 hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              ページを開く
                            </a>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => selectOwnMediaTab('settings')}
                          className="rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 px-3 py-1.5 text-xs font-bold text-teal-800 cursor-pointer"
                        >
                          商品・ツールを編集
                        </button>
                      </div>

                      {productsSeo ? (() => {
                        const prodSeoBadge = classifySeoRecordBadge(productsSeo, isGoogleConnected);
                        return (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${prodSeoBadge.badgeClass}`}>
                                {prodSeoBadge.label}
                              </span>
                            </div>
                            <div className="grid grid-cols-4 gap-2">
                              {[
                                { label: '表示回数', value: `${Number(productsSeo.payload.impressions || 0).toLocaleString()}回` },
                                { label: 'クリック', value: `${Number(productsSeo.payload.clicks || 0).toLocaleString()}回` },
                                {
                                  label: 'CTR',
                                  value:
                                    Number(productsSeo.payload.impressions || 0) > 0
                                      ? ((Number(productsSeo.payload.clicks || 0) / Number(productsSeo.payload.impressions || 1)) * 100).toFixed(1) + '%'
                                      : '-',
                                },
                                {
                                  label: '平均順位',
                                  value: productsSeo.payload.avgPosition ? `${Number(productsSeo.payload.avgPosition).toFixed(1)}位` : '-',
                                },
                              ].map((stat) => (
                                <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-center">
                                  <p className="text-[10px] text-slate-500">{stat.label}</p>
                                  <p className="text-sm font-bold text-slate-900">{stat.value}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })() : (
                        <p className="text-[11px] text-slate-500 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                          Search Consoleの `/products/` 実績はまだ同期されていません（「Google検索データを更新」またはCSV取り込みで数値が紐付きます）。
                        </p>
                      )}

                      {allProducts.length > 0 && (
                        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50">
                          {allProducts.map((prod) => {
                            const isPub = ['公開', 'published', '公開済み'].includes(prod.status || prod.payload?.publishStatus || '');
                            const hasDesc = Boolean((prod.payload?.desc || '').trim());
                            const updatedLabel = prod.updated_at ? prod.updated_at.slice(0, 10) : '';
                            return (
                              <div key={prod.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`rounded px-1.5 py-0.2 text-[10px] font-bold border ${isPub ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                      {isPub ? 'HP掲載中' : '非公開'}
                                    </span>
                                    <span className="font-semibold text-slate-800">{prod.title}</span>
                                    {prod.payload?.category && (
                                      <span className="text-[10px] text-slate-500">[{prod.payload.category}]</span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className={hasDesc ? 'text-emerald-700' : 'text-amber-700 font-semibold'}>
                                    {hasDesc ? '説明文OK' : '説明文未設定'}
                                  </span>
                                  {updatedLabel && <span className="font-mono text-slate-400">{updatedLabel}</span>}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </article>

                    {/* 記事別SEOチェック＆Search Console実績連動 */}
                    {sortedArticles.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center shadow-xs space-y-2">
                        <p className="text-sm font-semibold text-slate-700">記事がまだ登録されていません</p>
                        <button
                          type="button"
                          onClick={() => selectOwnMediaTab('articles')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 cursor-pointer"
                        >
                          記事作成・HP公開タブへ
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {sortedArticles.map((article) => {
                          const isPub = ['公開', 'published', '公開済み'].includes(article.status || article.payload?.publishStatus || '');
                          const rawSlug = (article.payload?.slug || '').trim();
                          const fallbackSlug = article.id.replace(/^article-/, '');
                          const slug = rawSlug || (/^\d{10,}$/.test(fallbackSlug) ? '' : fallbackSlug);
                          const articleUrl = article.payload?.publishedUrl || (slug ? `${baseMediaDir}/${slug}/` : '');
                          const readiness = evaluateArticleSeoReadiness(article);
                          const matchedSeo = findSeoRecordForArticle(dedupedSeo.unique, article);
                          const imp = matchedSeo ? Number(matchedSeo.payload.impressions || 0) : 0;
                          const clicks = matchedSeo ? Number(matchedSeo.payload.clicks || 0) : 0;
                          const ctr = imp > 0 ? ((clicks / imp) * 100).toFixed(1) + '%' : '-';
                          const pos = matchedSeo?.payload.avgPosition ? `${Number(matchedSeo.payload.avgPosition).toFixed(1)}位` : '-';

                          return (
                            <article key={article.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap mb-1">
                                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${isPub ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                      {isPub ? '公開中' : '下書き'}
                                    </span>
                                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                                      readiness.score >= 85
                                        ? 'bg-purple-50 text-purple-700 border-purple-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}>
                                      SEO設定 {readiness.score}/100
                                    </span>
                                    {article.updated_at && (
                                      <span className="text-[11px] font-mono text-slate-400">
                                        更新: {article.updated_at.slice(0, 10)}
                                      </span>
                                    )}
                                  </div>
                                  <h4 className="font-bold text-slate-900 text-sm leading-snug">{article.title}</h4>
                                  <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                                    <span className="font-mono text-slate-500 truncate max-w-[320px]">
                                      {slug ? `/media/${safeDecodeDisplayUrl(slug)}/` : '記事URL末尾未設定（保存時に自動作成）'}
                                    </span>
                                    {isPub && articleUrl && (
                                      <a
                                        href={articleUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 text-purple-600 hover:underline shrink-0"
                                      >
                                        <ExternalLink className="h-3 w-3" />
                                        ページを開く
                                      </a>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      selectOwnMediaTab('articles');
                                      edit(article);
                                    }}
                                    className="rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-xs font-semibold text-purple-700 cursor-pointer"
                                  >
                                    記事を編集
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      selectSeoMode('rewrite');
                                      setTitle(`【リライト】${article.title}`);
                                      setPayload({
                                        articleId: article.id,
                                        change: readiness.issues.length > 0 ? `未設定項目あり: ${readiness.issues.join('・')}` : '',
                                      });
                                      setEditing(null);
                                      setForm(true);
                                    }}
                                    className="rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 px-2.5 py-1 text-xs font-semibold text-orange-700 cursor-pointer"
                                  >
                                    リライト登録
                                  </button>
                                </div>
                              </div>

                              {/* オンページSEO設定状況 */}
                              <div className="flex flex-wrap gap-1.5 text-[11px]">
                                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
                                  タイトル: {readiness.titleLength}字
                                </span>
                                <span className={`rounded-md border px-2 py-0.5 ${readiness.hasMetaDescription ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800 font-semibold'}`}>
                                  {readiness.hasMetaDescription ? 'メタ説明: 設定済み' : 'メタ説明: 未設定'}
                                </span>
                                <span className={`rounded-md border px-2 py-0.5 ${readiness.hasEyecatch ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                  {readiness.hasEyecatch ? 'OGP画像: 個別設定' : 'OGP画像: ジャンル自動'}
                                </span>
                                <span className={`rounded-md border px-2 py-0.5 ${readiness.hasKeyword ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800 font-semibold'}`}>
                                  {readiness.hasKeyword ? `KW: ${getArticleKeywordText(article.payload)}` : '狙うKW: 未設定'}
                                </span>
                              </div>

                              {matchedSeo ? (() => {
                                const articleSeoBadge = classifySeoRecordBadge(matchedSeo, isGoogleConnected);
                                return (
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-2">
                                      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${articleSeoBadge.badgeClass}`}>
                                        {articleSeoBadge.label}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-4 gap-2">
                                      {[
                                        { label: '表示回数', value: `${imp.toLocaleString()}回` },
                                        { label: 'クリック', value: `${clicks.toLocaleString()}回` },
                                        { label: 'CTR', value: ctr },
                                        { label: '平均順位', value: pos },
                                      ].map((stat) => (
                                        <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-center">
                                          <p className="text-[10px] text-slate-500">{stat.label}</p>
                                          <p className="text-sm font-bold text-slate-900">{stat.value}</p>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })() : (
                                <p className="text-[11px] text-slate-500 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5">
                                  Search Console実績未連携（Google側のインデックス後に「Google検索データを更新」またはCSV取り込みで検索順位・クリック数が紐付きます）
                                </p>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ===== リライトタスクサブパネル ===== */}
              {seoSubMode === 'rewrite' && (
                <div className="space-y-3">
                  {!form && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => { reset(); selectSeoMode('rewrite'); }}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 shadow-2xs cursor-pointer"
                      >
                        <Plus className="h-4 w-4 text-purple-600" />
                        リライトタスクを追加
                      </button>
                    </div>
                  )}

                  {form && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const db = getSupabase();
                        if (!db || !userId) { setError('ログインしてください。'); return; }
                        setSaving(true);
                        const id = editing?.id || `rewrite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                        const row = { user_id: userId, id, record_type: 'rewrite' as Kind, title: title.trim(), product_id: null, status: payload.status || '未対応', payload, updated_at: new Date().toISOString() };
                        const { error: saveError } = await db.from('mst_ai_acquisition_records').upsert(row, { onConflict: 'user_id,id' });
                        setSaving(false);
                        if (saveError) { setError('保存できませんでした: ' + saveError.message); return; }
                        setRows((p) => [{ ...row } as Row, ...p.filter((r) => r.id !== id)]);
                        setForm(false);
                        setEditing(null);
                        setNotice('リライトタスクを保存しました。');
                      }}
                      className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/50 p-5 shadow-xs"
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                          <Edit3 className="h-4 w-4 text-purple-600" />
                          リライトタスクを登録
                        </h4>
                        <button type="button" onClick={() => setForm(false)} className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer">閉じる</button>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        <div className="md:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700">タスクタイトル <span className="text-rose-500">*</span></label>
                          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例: CTR改善のための見出し・タイトル見直し" className={cls} />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">対象記事</label>
                          {articles.length === 0 ? (
                            <div className="mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-500">
                              登録記事0件
                            </div>
                          ) : (
                            <select value={payload.articleId || ''} onChange={(e) => setPayload((p) => ({ ...p, articleId: e.target.value }))} className={cls}>
                              <option value="">記事を選択してください</option>
                              {articles.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                            </select>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">ステータス</label>
                          <select value={payload.status || '未対応'} onChange={(e) => setPayload((p) => ({ ...p, status: e.target.value }))} className={cls}>
                            <option value="未対応">未対応</option>
                            <option value="対応中">対応中</option>
                            <option value="完了">完了</option>
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-xs font-semibold text-slate-700">改善内容・具体的な指示</label>
                          <textarea rows={3} value={payload.change || ''} onChange={(e) => setPayload((p) => ({ ...p, change: e.target.value }))} placeholder="例: H1タイトルに「2026年最新」を追加。メタディスクリプションにCTAを入れる。" className={cls} />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button type="button" onClick={() => setForm(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer">キャンセル</button>
                        <button type="submit" disabled={saving} className="rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs cursor-pointer">
                          {saving ? '保存中…' : 'タスクを保存'}
                        </button>
                      </div>
                    </form>
                  )}

                  {!form && (
                    rewriteList.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center shadow-xs">
                        <Edit3 className="mx-auto h-7 w-7 text-slate-300 mb-2" />
                        <p className="text-sm font-semibold text-slate-600">リライトタスクはまだありません</p>
                        <p className="text-xs text-slate-400 mt-1">
                          SEO実績タブで「リライト推奨」と表示された記事から、ワンクリックでタスクを作成できます。
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {rewriteList.map((r) => {
                          const linkedArticle = articles.find((a) => a.id === r.payload.articleId);
                          const statusColor = r.payload.status === '完了'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : r.payload.status === '対応中'
                            ? 'bg-blue-50 border-blue-200 text-blue-700'
                            : 'bg-orange-50 border-orange-200 text-orange-700';
                          return (
                            <article key={r.id} className={`rounded-2xl border bg-white p-4 shadow-xs ${r.payload.status === '完了' ? 'border-slate-200 opacity-70' : 'border-orange-100'}`}>
                              <div className="flex justify-between items-start gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h4 className={`font-bold text-sm ${r.payload.status === '完了' ? 'line-through text-slate-400' : 'text-slate-900'}`}>{r.title}</h4>
                                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusColor}`}>
                                      {r.payload.status || '未対応'}
                                    </span>
                                  </div>
                                  {linkedArticle && <p className="text-[11px] text-slate-400 mt-0.5">記事: {linkedArticle.title}</p>}
                                </div>
                                <div className="flex gap-2 shrink-0">
                                  <button onClick={() => edit(r)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer">編集</button>
                                  <button onClick={() => void remove(r)} className="rounded-lg border border-slate-200 p-1 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                                </div>
                              </div>
                              {r.payload.change && <p className="mt-2 text-xs text-slate-600 leading-relaxed">{r.payload.change}</p>}
                            </article>
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              )}

            </div>
          )}

        </>
      )}

      {/* 自社公式HP / オウンドメディア URL変更モーダル */}
      {showUrlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-bold text-base text-slate-900">
                <Globe className="h-5 w-5 text-purple-600" />
                <span>自社公式HP / オウンドメディア公開先URL設定</span>
              </div>
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              記事公開ボタンを押した際に公開される自社公式HPのURLを設定します。
              変更すると記事一覧のリンク・案内文・即時公開先URLが自動で更新されます。
            </p>

            {/* プリセット選択チップ */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-700">ワンクリック選択（プリセット候補）:</label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { site: 'https://corp.mstcorp.info', media: 'https://corp.mstcorp.info/media', label: 'corp.mstcorp.info/media（公式本番メディア・メイン）' },
                  { site: 'https://corp.mstcorp.info', media: 'https://corp.mstcorp.info', label: 'corp.mstcorp.info（トップ直下）' },
                ].map((preset) => (
                  <button
                    key={preset.media}
                    type="button"
                    onClick={() => {
                      setTempSiteUrl(preset.site);
                      setTempMediaUrl(preset.media);
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-purple-50 text-slate-700 hover:text-purple-700 border border-slate-200 cursor-pointer transition font-mono"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 入力欄 */}
            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  メディア・記事ディレクトリURL <span className="text-purple-600">*</span>
                </label>
                <input
                  type="url"
                  value={tempMediaUrl}
                  onChange={(e) => setTempMediaUrl(e.target.value)}
                  placeholder="例: https://corp.mstcorp.info/media"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-purple-500 font-mono"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  ※ 記事公開時に <code>{tempMediaUrl ? tempMediaUrl.replace(/\/$/, '') : 'https://...'}/[記事URL末尾]</code> のURLが生成されます。
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  コーポレートHP トップURL <span className="text-purple-600">*</span>
                </label>
                <input
                  type="url"
                  value={tempSiteUrl}
                  onChange={(e) => setTempSiteUrl(e.target.value)}
                  placeholder="例: https://corp.mstcorp.info"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-purple-500 font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={savingUrlConfig || !tempMediaUrl.trim()}
                onClick={() => void handleSaveUrlConfig()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 shadow-xs cursor-pointer"
              >
                {savingUrlConfig ? '保存中…' : '保存してURLを反映'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SEO CSV一括取り込みモーダル */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-bold text-base text-slate-900">
                <FileSpreadsheet className="h-5 w-5 text-purple-600" />
                <span>Search Console / GA4 CSV一括取り込み</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto pr-1">
              {/* 手順ガイド */}
              <div className="rounded-xl bg-purple-50/60 border border-purple-200/60 p-3 text-xs text-purple-900 leading-relaxed space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-purple-950">
                  <HelpCircle className="h-4 w-4 text-purple-600" />
                  <span>Search Console からの書き出し手順：</span>
                </p>
                <ol className="list-decimal list-inside space-y-0.5 text-purple-800 text-[11px] pl-1">
                  <li><a href="https://search.google.com/search-console" target="_blank" rel="noreferrer" className="underline font-semibold">Google Search Console</a> の「検索パフォーマンス」画面を開く</li>
                  <li>右上の「エクスポート」ボタンから「CSV」をダウンロード</li>
                  <li>ZIPファイル内の <strong>Pages.csv</strong>（ページ別）または <strong>Queries.csv</strong>（キーワード別）を下にアップロード</li>
                </ol>
              </div>

              {/* ファイルドロップエリア */}
              <div className="rounded-2xl border-2 border-dashed border-purple-300 bg-purple-50/20 p-5 text-center hover:bg-purple-50/40 transition">
                <input
                  type="file"
                  id="seo-csv-file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFileChange}
                  className="hidden"
                />
                <label htmlFor="seo-csv-file" className="cursor-pointer block space-y-2">
                  <Upload className="mx-auto h-8 w-8 text-purple-500" />
                  <div>
                    <span className="text-xs font-bold text-purple-700 hover:underline">
                      {csvFile ? csvFile.name : 'CSVファイルを選択またはドラッグ＆ドロップ'}
                    </span>
                    <p className="text-[11px] text-slate-400 mt-0.5">Pages.csv または Queries.csv（最大10MB）</p>
                  </div>
                </label>
              </div>

              {csvError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                  <span>{csvError}</span>
                </div>
              )}

              {/* 解析結果プレビュー */}
              {csvParsed && csvParsed.rows.length > 0 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2 text-center text-xs">
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                      <span className="text-[10px] text-slate-500 block">取り込み対象</span>
                      <strong className="text-sm font-bold text-purple-700">{csvParsed.rows.length} 件</strong>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                      <span className="text-[10px] text-slate-500 block">合計表示回数</span>
                      <strong className="text-sm font-bold text-slate-800">{csvParsed.totalImpressions.toLocaleString()}</strong>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                      <span className="text-[10px] text-slate-500 block">合計クリック</span>
                      <strong className="text-sm font-bold text-slate-800">{csvParsed.totalClicks.toLocaleString()}</strong>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                      <span className="text-[10px] text-slate-500 block">平均CTR</span>
                      <strong className="text-sm font-bold text-emerald-700">
                        {csvParsed.totalImpressions > 0 ? ((csvParsed.totalClicks / csvParsed.totalImpressions) * 100).toFixed(1) + '%' : '0%'}
                      </strong>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden max-h-56 overflow-y-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3">対象（URL / クエリ）</th>
                          <th className="py-2 px-2 text-right">表示回数</th>
                          <th className="py-2 px-2 text-right">クリック</th>
                          <th className="py-2 px-2 text-right">CTR</th>
                          <th className="py-2 px-2 text-right">順位</th>
                          <th className="py-2 px-3">紐付け記事</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {csvParsed.rows.slice(0, 50).map((r, i) => (
                          <tr key={i} className="hover:bg-purple-50/30">
                            <td className="py-1.5 px-3 max-w-[220px]" title={r.target}>
                              <div className="font-semibold text-slate-900 truncate">
                                {r.resolvedTitle || r.target}
                              </div>
                              {r.cleanPath && r.cleanPath !== r.resolvedTitle && (
                                <div className="text-[10px] text-slate-400 font-mono truncate">
                                  {r.cleanPath}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono">{r.impressions.toLocaleString()}</td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-purple-700">{r.clicks.toLocaleString()}</td>
                            <td className="py-1.5 px-2 text-right font-mono">{r.ctr}%</td>
                            <td className="py-1.5 px-2 text-right font-mono">{r.avgPosition || '-'}</td>
                            <td className="py-1.5 px-3 truncate max-w-[140px] text-slate-500">
                              {r.matchedArticleTitle ? (
                                <span className="text-purple-700 font-semibold" title={r.matchedArticleTitle}>
                                  ✓ {r.matchedArticleTitle}
                                </span>
                              ) : (
                                <span className="text-slate-400">全体/未紐付け</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {csvParsed.rows.length > 50 && (
                    <p className="text-[10px] text-slate-400 text-right">※ プレビューは先頭50件を表示しています（全 {csvParsed.rows.length} 件が取り込まれます）</p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={csvImporting || !csvParsed || csvParsed.rows.length === 0}
                onClick={() => void handleImportCsv()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 shadow-xs cursor-pointer"
              >
                {csvImporting ? '取り込み中…' : `${csvParsed?.rows.length || 0} 件のSEO実績を一括登録`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Google API自動連携設定モーダル */}
      {showGoogleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-bold text-base text-slate-900">
                <Key className="h-5 w-5 text-purple-600" />
                <span>Google検索・アクセスデータの連携設定</span>
              </div>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                className="text-slate-400 hover:text-slate-700 text-sm cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto pr-1">
              {/* ステータスバナー */}
              <div className={`rounded-xl border p-3.5 text-xs flex items-start gap-3 ${
                isGoogleConnected ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}>
                {isGoogleConnected ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <h4 className="font-bold text-sm">
                    {isGoogleConnected ? 'Google Cloud サービスアカウント連携: 有効' : 'Google Cloud 連携: 未設定'}
                  </h4>
                  <p className="text-[11px] mt-0.5 leading-relaxed opacity-90">
                    {isGoogleConnected
                      ? 'サービスアカウントキーが設定されています。Search Console および GA4 のデータを自動同期できます。'
                      : 'Google Cloudでサービスアカウントキーを発行して登録すると、手動CSVアップロードなしで自動同期が可能になります。'}
                  </p>
                </div>
              </div>

              {/* 設定手順ガイド */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs text-slate-700">
                <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <span>🛠️ 設定手順（Google Cloud側で1回だけ行います）</span>
                </h4>
                <ol className="list-decimal list-inside space-y-1.5 text-[11px] leading-relaxed text-slate-600">
                  <li>
                    <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer" className="text-purple-700 underline font-semibold">Google Cloud Console</a> でプロジェクトを作成し、<strong>「Google Search Console API」</strong> と <strong>「Google Analytics Data API」</strong> を有効化
                  </li>
                  <li>
                    「IAMと管理 &gt; サービスアカウント」で連携用アカウントを作成し、<strong>「鍵を作成（JSON）」</strong> をダウンロード
                  </li>
                  <li>
                    <a href="https://search.google.com/search-console" target="_blank" rel="noreferrer" className="text-purple-700 underline font-semibold">Search Console</a> の「設定 &gt; ユーザーと権限」で、そのサービスアカウントのメールアドレスを<strong>「閲覧者」</strong>として追加（GA4も同様）
                  </li>
                  <li>
                    ダウンロードしたJSONキーファイルの中身を下の枠に貼り付けて「保存」をクリック
                  </li>
                </ol>
              </div>

              {/* JSONキー入力エリア */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  サービスアカウント秘密鍵（JSON形式）
                </label>
                <textarea
                  rows={6}
                  value={googleKeyJson}
                  onChange={(e) => setGoogleKeyJson(e.target.value)}
                  placeholder='{"type": "service_account", "project_id": "...", "private_key": "...", "client_email": "..."}'
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-[11px] font-mono text-slate-800 placeholder:text-slate-400 outline-none focus:border-purple-500 leading-normal"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  ※ キー情報はブラウザローカル環境に暗号化保存され、外部へ送信されません。
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <div>
                {isGoogleConnected && (
                  <button
                    type="button"
                    onClick={() => { setGoogleKeyJson(''); handleSaveGoogleKey(); }}
                    className="text-xs text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                  >
                    連携を解除する
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGoogleModal(false)}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveGoogleKey}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs cursor-pointer"
                >
                  設定を保存
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* アプリ内確認ダイアログ（削除・下書き戻し・テンプレート復元） */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ownmedia-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className={`h-5 w-5 shrink-0 mt-0.5 ${confirmModal.danger ? 'text-rose-600' : 'text-amber-600'}`} />
              <div>
                <h4 id="ownmedia-confirm-title" className="text-sm font-bold text-slate-900">
                  {confirmModal.title}
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{confirmModal.message}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmModal(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmModal.onConfirm();
                    setConfirmModal(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`rounded-xl px-4 py-2 text-xs font-bold text-white shadow-xs cursor-pointer disabled:opacity-50 ${
                  confirmModal.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-purple-600 hover:bg-purple-700'
                }`}
              >
                {confirmBusy ? '処理中…' : confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
