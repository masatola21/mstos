import React, { useState, useEffect, useMemo } from 'react';
import {
  Sparkles,
  Check,
  Copy,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  FileText,
  MessageSquare,
  Bookmark,
  BookOpen,
  Globe,
  ChevronDown,
  ChevronUp,
  Loader2,
  Wand2,
  Film,
  Lightbulb,
  Clock,
  ArrowRight,
  Zap,
} from 'lucide-react';
import { getSupabase, getAuthHeaders } from '../../lib/supabaseClient';
import { createMarketingAsset, fetchMarketingAssets, MarketingAsset } from '../../services/marketingAssetService';
import { loadKnowledgeItems } from '../../utils/storage';
import { readAiChatResponseText } from '../../utils/aiChatResponse';
import {
  DEFAULT_OFFICIAL_LINKS,
  OFFICIAL_LINKS_UPDATED_EVENT,
  OFFICIAL_VERCEL_URLS,
  fetchOfficialHubLinks,
  loadStoredOfficialLinks,
} from '../../utils/marketingStorage';
import type { OfficialLinkItem } from '../../types/marketing';
import type { KnowledgeItem } from '../../types/ai-president';
import { SocialDmSalesStudio } from './SocialDmSalesStudio';
import {
  buildAutoContentContext,
  RESEARCH_KIND_LABELS,
  type ResearchProduct,
  type ResearchReference,
} from '../../utils/contentResearchContext';
import {
  collectLinkedVideoSources,
  buildVideoLinkedSnsContext,
  resolvePlatformsForLinkedVideo,
  parseVideoIdeasFromText,
  buildArticleDraftFromVideo,
  type LinkedVideoSource,
  type VideoIdeaItem,
  type VideoToArticleDraftPayload,
} from '../../utils/videoSocialLink';
import {
  buildArticleDraftFromSns,
  buildArticleLinkedSnsContext,
  type ArticleToSnsDraftPayload,
} from '../../utils/articleSnsLink';
import {
  SNS_ACCOUNTS_UPDATED_EVENT,
  SNS_PLATFORM_LABELS,
  buildSnsPostDraftContextFromAccount,
  canonicalizeSnsUrl,
  dedupeSnsAccounts,
  fetchSnsAccountsRegistry,
  loadLocalSnsAccounts,
  normalizeSnsUrl,
  type SnsAccountProfile,
  type SnsRecentPostItem,
} from '../../utils/snsAccountsRegistry';
import {
  dedupeOfficialLinks,
  detectSnsPlatformFromUrl,
  isSnsHubLink,
  loadAndReconcileSnsAndLinks,
  saveOfficialLinksAndSyncSns,
} from '../../utils/snsHubSync';

export interface SocialPlatformConfig {
  id: 'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube';
  name: string;
  badge: string;
  maxChars?: number;
  intentUrl?: (text: string, url: string) => string;
}

export const PLATFORMS: SocialPlatformConfig[] = [
  {
    id: 'threads',
    name: 'Threads',
    badge: '最大500字',
    maxChars: 500,
    intentUrl: (text) => `https://threads.net/intent/post?text=${encodeURIComponent(text)}`,
  },
  {
    id: 'facebook',
    name: 'Facebook',
    badge: '長文対応',
    intentUrl: (text, url) =>
      `https://www.facebook.com/sharer/sharer.php?quote=${encodeURIComponent(text)}&u=${encodeURIComponent(url || OFFICIAL_VERCEL_URLS.media_top)}`,
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    badge: 'BtoB向け',
    maxChars: 3000,
    intentUrl: (_text, url) =>
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url || OFFICIAL_VERCEL_URLS.media_top)}`,
  },
  {
    id: 'instagram',
    name: 'Instagram',
    badge: '手動投稿',
    maxChars: 2200,
  },
  {
    id: 'x',
    name: 'X (旧Twitter)',
    badge: '140字',
    maxChars: 140,
    intentUrl: (text) => `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
  },
  {
    id: 'youtube',
    name: 'YouTube',
    badge: '概要欄・投稿',
    maxChars: 5000,
  },
];

export type VideoFormatId = 'short_video' | 'youtube_explainer' | 'sales_promo' | 'idea_list';

export interface VideoFormatConfig {
  id: VideoFormatId;
  name: string;
  badge: string;
  durationHint: string;
  description: string;
}

export const VIDEO_FORMATS: VideoFormatConfig[] = [
  {
    id: 'short_video',
    name: 'ショート動画台本',
    badge: '30〜60秒・縦型',
    durationHint: 'Reels / TikTok / Shorts',
    description: '冒頭3秒のフックから要点・CTAまでテンポよく構成します',
  },
  {
    id: 'youtube_explainer',
    name: 'YouTube解説構成',
    badge: '3〜10分・横型',
    durationHint: 'ノウハウ解説・信頼獲得',
    description: '導入・3つのポイント・事例・まとめの章立てで台本化します',
  },
  {
    id: 'sales_promo',
    name: 'サービス紹介・営業動画',
    badge: '1〜3分・LP/商談用',
    durationHint: 'HP掲載・商談前送付',
    description: '課題共感→解決後の変化→サービス強み→無料診断案内を作ります',
  },
  {
    id: 'idea_list',
    name: '動画アイデア5本出し',
    badge: '企画ストック',
    durationHint: 'ネタ出し・シリーズ企画',
    description: '同じ情報・戦略から切り口の異なる動画企画を5パターン提案します',
  },
];

export interface GeneratedPostCandidate {
  platform: 'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube';
  text: string;
  hashtags: string;
  imagePrompt: string;
  trackingLink: string;
  savedAssetId?: string;
}

export interface GeneratedVideoDraft {
  format: VideoFormatId;
  titleHook: string;
  aiVideoPrompt?: string; // 動画生成AIへそのまま投げて1発出力するプロンプト
  scriptBody: string;
  visualNotes: string;
  ctaLine: string;
  captionText: string;   // 動画投稿時のSNSキャプション文
  imagePrompt: string;   // サムネイル・添え画像のAI生成指示文
  videoUrl?: string;     // 撮影・公開後の動画URL（任意）
  ideas?: VideoIdeaItem[]; // idea_list 用の構造化ネタ一覧
  savedAssetId?: string;
}

type InputSourceType = 'auto' | 'video_link' | 'knowledge' | 'website' | 'article_asset' | 'freeform';

export const SocialMediaBroadcastStudio: React.FC<{
  onNavigateTab?: (tab: string, options?: any) => void;
  onCreateHpArticleFromVideo?: (draft: VideoToArticleDraftPayload) => void;
  onCreateHpArticleFromSns?: (draft: VideoToArticleDraftPayload) => void;
  initialArticleForSns?: ArticleToSnsDraftPayload | null;
  onConsumeInitialArticleForSns?: () => void;
  initialSnsMaterial?: { account: SnsAccountProfile; selectedPost?: SnsRecentPostItem } | null;
  onConsumeInitialSnsMaterial?: () => void;
}> = ({
  onNavigateTab,
  onCreateHpArticleFromVideo,
  onCreateHpArticleFromSns,
  initialArticleForSns,
  onConsumeInitialArticleForSns,
  initialSnsMaterial,
  onConsumeInitialSnsMaterial,
}) => {
  // 2つのシンプルモード: ① SNS投稿・動画作成 / ② 営業DMテンプレート
  const [studioMode, setStudioMode] = useState<'content_creation' | 'dm_templates'>(() => {
    try {
      const saved = localStorage.getItem('social_studio_mode');
      if (saved === 'dm_templates' || saved === 'dm_sales') return 'dm_templates';
    } catch {}
    return 'content_creation';
  });

  // 作成タイプ: ① SNSテキスト投稿 / ② 動画構成案・アイデア
  const [creationKind, setCreationKind] = useState<'sns' | 'video'>('sns');

  // 入力元: ⓪ テーマから自動収集（既定） 🎬 作った動画 ① 社内ナレッジ ② ホームページ/URL ③ 記事・登録資料 ④ 自由メモ
  const [inputSourceType, setInputSourceType] = useState<InputSourceType>('auto');

  // ⓪ テーマ・タイトルを入れるだけで、OS内の情報をAIが自分で集めて使う
  const [autoTheme, setAutoTheme] = useState<string>('');
  const [autoAngle, setAutoAngle] = useState<string>('');
  const [referencedSources, setReferencedSources] = useState<ResearchReference[]>([]);
  const [referenceNote, setReferenceNote] = useState<string>('');

  // 🎬 作った動画からSNS連動
  const [videoRecords, setVideoRecords] = useState<any[]>([]);
  const [selectedVideoSourceKey, setSelectedVideoSourceKey] = useState<string>('');
  const [manualVideoUrl, setManualVideoUrl] = useState<string>('');
  const [manualVideoNotes, setManualVideoNotes] = useState<string>('');

  // ① 社内ナレッジ
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeItem[]>([]);
  const [selectedKnowledgeId, setSelectedKnowledgeId] = useState<string>('');
  const [knowledgeAngleNote, setKnowledgeAngleNote] = useState<string>('');

  // ② ホームページ / URL
  const [websiteUrl, setWebsiteUrl] = useState<string>(OFFICIAL_VERCEL_URLS.media_top);
  const [websiteTitle, setWebsiteTitle] = useState<string>('');
  const [websiteExtractedText, setWebsiteExtractedText] = useState<string>('');
  const [fetchingUrl, setFetchingUrl] = useState<boolean>(false);

  // ③ 記事・登録資料
  const [articleRecords, setArticleRecords] = useState<any[]>([]);
  const [assetRecords, setAssetRecords] = useState<MarketingAsset[]>([]);
  const [selectedArticleOrAssetKey, setSelectedArticleOrAssetKey] = useState<string>('');

  // ④ 自由メモ
  const [freeformType, setFreeformType] = useState<'case_study' | 'faq' | 'announcement' | 'insight'>('insight');
  const [freeformNotes, setFreeformNotes] = useState<string>('');

  // 媒体・スタイル設定（対象商品は任意＆デフォルト未選択）
  const [selectedPlatforms, setSelectedPlatforms] = useState<Array<'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube'>>([
    'threads',
    'facebook',
    'x',
  ]);
  const [tone, setTone] = useState<string>('プロフェッショナル・信頼感');
  const [destinationUrl, setDestinationUrl] = useState<string>(OFFICIAL_VERCEL_URLS.diagnosis);
  const [showOptionalSettings, setShowOptionalSettings] = useState<boolean>(false);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [targetAudience, setTargetAudience] = useState<string>('');

  // マスターデータ
  const [products, setProducts] = useState<Array<ResearchProduct>>([]);
  const [officialHubLinks, setOfficialHubLinks] = useState<OfficialLinkItem[]>(() => {
    const stored = loadStoredOfficialLinks();
    return stored && stored.length > 0 ? stored : DEFAULT_OFFICIAL_LINKS.map((d) => ({ ...d }));
  });
  const [mediaUrls, setMediaUrls] = useState<Array<{ label: string; url: string }>>([]);
  const hpUrls = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ label: string; url: string }> = [];
    for (const u of mediaUrls) {
      const key = canonicalizeSnsUrl(u.url) || u.url.trim();
      if (u.url && key && !seen.has(key)) {
        seen.add(key);
        list.push(u);
      }
    }
    for (const link of dedupeOfficialLinks(officialHubLinks)) {
      const key = canonicalizeSnsUrl(link.url) || link.url.trim();
      if (!isSnsHubLink(link) && link.url && key && !seen.has(key)) {
        seen.add(key);
        list.push({ label: link.title, url: link.url });
      }
    }
    if (list.length === 0) {
      return [
        { label: '公式コーポレートHP', url: OFFICIAL_VERCEL_URLS.media_top },
        { label: '介護保険外開業LP', url: OFFICIAL_VERCEL_URLS.care_consult },
        { label: '3分無料経営診断', url: OFFICIAL_VERCEL_URLS.diagnosis },
      ];
    }
    return list;
  }, [mediaUrls, officialHubLinks]);
  const [strategyRecords, setStrategyRecords] = useState<any[]>([]);
  const [selectedStrategyId, setSelectedStrategyId] = useState<string>('');

  // 投稿エディタ状態（AI生成前でも最初から手動で書ける）
  const [candidates, setCandidates] = useState<Record<string, GeneratedPostCandidate>>({});
  const [previewTab, setPreviewTab] = useState<'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube'>('threads');
  const [refineInstruction, setRefineInstruction] = useState<string>('');

  // 動画構成案・台本・アイデア作成用ステート
  const [selectedVideoFormats, setSelectedVideoFormats] = useState<VideoFormatId[]>(['short_video', 'idea_list']);
  const [videoTone, setVideoTone] = useState<string>('語りかけ・分かりやすく親しみやすい');
  const [videoSpeakerStyle, setVideoSpeakerStyle] = useState<string>('AI動画生成ツールで一発作成（9:16・ナレーション＋テロップ＋映像）');
  const [videoDrafts, setVideoDrafts] = useState<Partial<Record<VideoFormatId, GeneratedVideoDraft>>>({});
  const [videoPreviewTab, setVideoPreviewTab] = useState<VideoFormatId>('short_video');
  const [videoRefineInstruction, setVideoRefineInstruction] = useState<string>('');
  const [savingVideoFormat, setSavingVideoFormat] = useState<VideoFormatId | null>(null);

  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiRefining, setAiRefining] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snsAccounts, setSnsAccounts] = useState<SnsAccountProfile[]>(() => loadLocalSnsAccounts());

  useEffect(() => {
    const handleSnsUpdate = (e: Event) => {
      const detail = (e as CustomEvent<SnsAccountProfile[]>).detail;
      if (Array.isArray(detail)) {
        setSnsAccounts(dedupeSnsAccounts(detail));
      }
    };
    const handleLinksUpdate = (e: Event) => {
      const detail = (e as CustomEvent<OfficialLinkItem[]>).detail;
      if (Array.isArray(detail)) {
        setOfficialHubLinks(dedupeOfficialLinks(detail));
      }
    };
    window.addEventListener(SNS_ACCOUNTS_UPDATED_EVENT, handleSnsUpdate);
    window.addEventListener(OFFICIAL_LINKS_UPDATED_EVENT, handleLinksUpdate);
    return () => {
      window.removeEventListener(SNS_ACCOUNTS_UPDATED_EVENT, handleSnsUpdate);
      window.removeEventListener(OFFICIAL_LINKS_UPDATED_EVENT, handleLinksUpdate);
    };
  }, []);

  useEffect(() => {
    // ローカルナレッジを即座に読み込み
    const localKnowledge = loadKnowledgeItems();
    if (localKnowledge.length > 0) {
      setKnowledgeItems(localKnowledge);
      setSelectedKnowledgeId(localKnowledge[0].id);
    }

    const loadMasterData = async () => {
      const { accounts: reconciledSns, links: reconciledLinks } = await loadAndReconcileSnsAndLinks();

      setSnsAccounts(dedupeSnsAccounts(reconciledSns));
      setOfficialHubLinks(dedupeOfficialLinks(reconciledLinks));

      const db = getSupabase();
      if (!db) return;

      try {
        const { data: auth } = await db.auth.getUser();
        const userId = auth?.user?.id;

        const [prodRes, artRes, stratRes, mediaRes, videoRes, knowRes, assetsRes] = await Promise.all([
          db.from('products').select('*').order('product_name'),
          db.from('mst_ai_acquisition_records').select('*').eq('record_type', 'article').order('updated_at', { ascending: false }).limit(50),
          db.from('mst_ai_acquisition_records').select('*').eq('record_type', 'strategy').order('updated_at', { ascending: false }).limit(10),
          db.from('mst_ai_acquisition_records').select('*').eq('record_type', 'media').order('updated_at', { ascending: false }).limit(10),
          db.from('mst_ai_acquisition_records').select('*').eq('record_type', 'video').order('updated_at', { ascending: false }).limit(30),
          userId
            ? db.from('mst_ai_knowledge_items').select('payload').eq('user_id', userId).order('updated_at', { ascending: false })
            : Promise.resolve({ data: null }),
          fetchMarketingAssets(userId),
        ]);

        if (prodRes.data && prodRes.data.length > 0) {
          setProducts(prodRes.data);
          // 対象商品は任意のため、初期値は未選択のままにする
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
              const merged = Array.from(map.values());
              setSelectedKnowledgeId((curr) => curr || merged[0]?.id || '');
              return merged;
            });
          }
        }

        if (artRes.data && artRes.data.length > 0) {
          setArticleRecords(artRes.data);
          setSelectedArticleOrAssetKey((curr) => curr || `article:${artRes.data[0].id}`);
        }

        if (videoRes.data && videoRes.data.length > 0) {
          setVideoRecords(videoRes.data);
        }

        if (assetsRes.assets && assetsRes.assets.length > 0) {
          setAssetRecords(assetsRes.assets);
          if (!artRes.data?.length) {
            setSelectedArticleOrAssetKey((curr) => curr || `asset:${assetsRes.assets[0].id}`);
          }
        }

        if (mediaRes.data && mediaRes.data.length > 0) {
          const extraUrls = mediaRes.data
            .filter((m: any) => m.payload?.url)
            .map((m: any) => ({
              label: m.title || '登録メディアHP',
              url: String(m.payload.url),
            }));
          if (extraUrls.length > 0) {
            setMediaUrls(extraUrls);
          }
        }

        if (stratRes.data && stratRes.data.length > 0) {
          setStrategyRecords(stratRes.data);
          const snsPolicy =
            stratRes.data.find((s: any) => s.payload?.strategyType === 'SNS運用方針（1枚）' || s.payload?.snsPlatforms) ||
            stratRes.data[0];
          if (snsPolicy) {
            setSelectedStrategyId((curr) => curr || snsPolicy.id);
            if (snsPolicy.payload?.target) setTargetAudience((curr) => curr || snsPolicy.payload.target);
            if (snsPolicy.payload?.destination && String(snsPolicy.payload.destination).startsWith('http')) {
              setDestinationUrl(snsPolicy.payload.destination);
            }
          }
        }
      } catch (err) {
        console.warn('Master data load error:', err);
      }
    };

    void loadMasterData();
  }, []);

  const buildTrackingUrl = (platformId: string, campaignSlug = 'sns', baseUrlOverride?: string) => {
    let base = (baseUrlOverride !== undefined ? baseUrlOverride : destinationUrl).trim();
    if (!base) return '';
    if (!base.startsWith('http')) base = `https://${base}`;
    const sep = base.includes('?') ? '&' : '?';
    const cleanCampaign = (campaignSlug || 'sns').replace(/[^a-zA-Z0-9_\-]/g, '_');
    return `${base}${sep}utm_source=${platformId}&utm_medium=social&utm_campaign=${cleanCampaign}`;
  };

  // URLからホームページ本文を読み込む
  const fetchWebsiteContext = async (targetUrl?: string): Promise<{ title: string; text: string } | null> => {
    const urlToLoad = (targetUrl ?? websiteUrl).trim();
    if (!urlToLoad) {
      setFeedback({ type: 'error', message: '読み込むホームページのURLを入力してください。' });
      return null;
    }

    setFetchingUrl(true);
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-url-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: urlToLoad }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'ページの読み込みに失敗しました。');
      }

      const combinedText = [data.description ? `【概要】${data.description}` : '', data.text || '']
        .filter(Boolean)
        .join('\n\n');
      setWebsiteTitle(data.title || urlToLoad);
      setWebsiteExtractedText(combinedText);
      setFeedback({ type: 'success', message: `「${data.title || urlToLoad}」の内容を読み込みました。` });
      setTimeout(() => setFeedback(null), 3000);
      return { title: data.title || urlToLoad, text: combinedText };
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'URLの読み込みに失敗しました。' });
      return null;
    } finally {
      setFetchingUrl(false);
    }
  };

  const selectedKnowledge = useMemo(
    () => knowledgeItems.find((k) => k.id === selectedKnowledgeId) || null,
    [knowledgeItems, selectedKnowledgeId]
  );

  const activeStrategyPolicy = useMemo(
    () => strategyRecords.find((s) => s.id === selectedStrategyId) || null,
    [strategyRecords, selectedStrategyId]
  );

  const linkedVideoSources = useMemo<LinkedVideoSource[]>(
    () =>
      collectLinkedVideoSources({
        videoDrafts,
        videoRecords,
        assetRecords,
        articleRecords,
      }),
    [videoDrafts, videoRecords, assetRecords, articleRecords]
  );

  useEffect(() => {
    if (selectedVideoSourceKey === 'manual_url') return;
    if (linkedVideoSources.length > 0 && !linkedVideoSources.some((s) => s.key === selectedVideoSourceKey)) {
      setSelectedVideoSourceKey(linkedVideoSources[0].key);
    } else if (linkedVideoSources.length === 0 && !selectedVideoSourceKey) {
      setSelectedVideoSourceKey('manual_url');
    }
  }, [linkedVideoSources, selectedVideoSourceKey]);

  const activeLinkedVideoSource = useMemo(
    () => (selectedVideoSourceKey && selectedVideoSourceKey !== 'manual_url'
      ? linkedVideoSources.find((s) => s.key === selectedVideoSourceKey) || null
      : null),
    [linkedVideoSources, selectedVideoSourceKey]
  );

  const strategyDirectionText = useMemo(() => {
    if (!activeStrategyPolicy) return '';
    const p = activeStrategyPolicy.payload || {};
    const lines = [
      `戦略名: ${activeStrategyPolicy.title}`,
      p.target ? `ターゲット: ${p.target}` : '',
      p.goal ? `集客目標: ${p.goal}` : '',
      p.needs ? `顧客の課題: ${p.needs}` : '',
      p.strengths ? `強み・訴求ポイント: ${p.strengths}` : '',
      p.contentPillars || p.contentPolicy ? `発信の柱・方針: ${p.contentPillars || p.contentPolicy}` : '',
      p.destination ? `誘導先: ${p.destination}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  }, [activeStrategyPolicy]);

  // 共通: 選択中の入力元からAI向けコンテキストを組み立てる
  const resolveInputContext = async (): Promise<{
    inputContext: string;
    campaignSlug: string;
    knowledgeContextStr: string;
  }> => {
    let inputContext = '';
    let campaignSlug = 'sns_post';
    let knowledgeContextStr = '';

    if (inputSourceType === 'auto') {
      if (!autoTheme.trim()) {
        throw new Error('テーマ・タイトルを入力してください（例: 人手不足の中小企業が最初にやる仕組み化）。');
      }
      const auto = buildAutoContentContext({
        theme: autoTheme,
        angle: autoAngle,
        knowledgeItems,
        articles: articleRecords,
        assets: assetRecords,
        products,
        snsAccounts,
      });
      setReferencedSources(auto.references);
      setReferenceNote(
        [
          auto.usedFallback ? 'テーマに近い情報が見つからなかったため、直近のナレッジで補完しました。' : '',
          auto.excludedKnowledgeCount > 0
            ? `参照範囲の設定により ${auto.excludedKnowledgeCount}件のナレッジは対象外です（社内ナレッジで「全ロール参照可」にすると使えます）。`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      return {
        inputContext: auto.inputContext,
        campaignSlug: 'auto_theme',
        knowledgeContextStr: auto.knowledgeContext,
      };
    }

    setReferencedSources([]);
    setReferenceNote('');

    if (inputSourceType === 'video_link') {
      const targetUrl = (manualVideoUrl.trim() || activeLinkedVideoSource?.videoUrl || '').trim();
      let fetchedUrlSummary = '';
      if (targetUrl && /^https?:\/\//i.test(targetUrl) && !activeLinkedVideoSource?.scriptOrOutline && !manualVideoNotes.trim()) {
        try {
          const authHeaders = await getAuthHeaders();
          const res = await fetch('/api/marketing/fetch-url-context', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ url: targetUrl }),
          });
          const data = await res.json();
          if (res.ok && data?.success) {
            fetchedUrlSummary = [data.title ? `タイトル: ${data.title}` : '', data.description || '', data.text || '']
              .filter(Boolean)
              .join('\n');
          }
        } catch {
          // URLスクレイピング不可でもURL・手入力内容で続行
        }
      }

      const linkedCtx = buildVideoLinkedSnsContext({
        selectedSource: activeLinkedVideoSource,
        manualVideoUrl,
        manualVideoNotes,
        fetchedUrlSummary,
      });

      if (!linkedCtx.hasContent) {
        throw new Error('連動する動画を選ぶか、公開動画URL・動画の内容メモを入力してください。');
      }

      inputContext = linkedCtx.inputContext;
      campaignSlug = linkedCtx.campaignSlug;
    } else if (inputSourceType === 'knowledge') {
      if (!selectedKnowledge) {
        throw new Error('参照する社内ナレッジを選択してください（まだ未登録の場合は「自由メモ」や「HP・URL」から作成できます）。');
      }
      campaignSlug = 'knowledge';
      knowledgeContextStr = `【メイン参照ナレッジ: ${selectedKnowledge.title}】\n${selectedKnowledge.content}`;
      inputContext = `【入力元: 社内ナレッジ】\nタイトル: ${selectedKnowledge.title}\n切り口・補足指示: ${knowledgeAngleNote.trim() || 'このナレッジから経営者・見込み客にとって有益な学びや気づきを切り出してください。'}`;
    } else if (inputSourceType === 'website') {
      let loadedTitle = websiteTitle;
      let loadedText = websiteExtractedText;
      if (!loadedText.trim()) {
        const fetched = await fetchWebsiteContext(websiteUrl);
        if (!fetched || !fetched.text.trim()) {
          throw new Error('ホームページの内容が取得できませんでした。URLを確認するか、下のテキスト欄に要約を貼り付けてください。');
        }
        loadedTitle = fetched.title;
        loadedText = fetched.text;
      }
      campaignSlug = 'website';
      inputContext = `【入力元: ホームページ / Webページ】\nURL: ${websiteUrl}\nページタイトル: ${loadedTitle}\nページ内容:\n${loadedText.slice(0, 2500)}`;
    } else if (inputSourceType === 'article_asset') {
      if (!selectedArticleOrAssetKey) {
        throw new Error('参照する自社記事または登録資料を選択してください。');
      }
      if (selectedArticleOrAssetKey.startsWith('article:')) {
        const artId = selectedArticleOrAssetKey.replace('article:', '');
        const article = articleRecords.find((a) => a.id === artId);
        if (!article) throw new Error('選択した自社記事が見つかりません。');
        campaignSlug = article.payload?.slug || 'article';
        inputContext = `【入力元: 自社記事】\nタイトル: ${article.title}\n概要: ${article.payload?.outline || ''}\n本文抜粋: ${(article.payload?.body || '').slice(0, 1500)}`;
      } else {
        const assetId = selectedArticleOrAssetKey.replace('asset:', '');
        const asset = assetRecords.find((a) => a.id === assetId);
        if (!asset) throw new Error('選択した資料が見つかりません。');
        campaignSlug = 'asset';
        inputContext = `【入力元: 資料・成果物保管庫】\n資料名: ${asset.title}\nメモ・内容: ${asset.notes || ''}\nURL: ${asset.external_url || ''}`;
      }
    } else {
      const labelMap: Record<string, string> = {
        case_study: '改善事例・実績',
        faq: 'よくある質問（FAQ）',
        announcement: '会社からのお知らせ',
        insight: '日々の気づき・経営コラム',
      };
      if (!freeformNotes.trim()) {
        throw new Error('伝えたい内容やメモを入力してください。');
      }
      campaignSlug = `memo_${freeformType}`;
      inputContext = `【入力元: 自由メモ（${labelMap[freeformType]}）】\n内容:\n${freeformNotes.trim()}`;
    }

    if (!knowledgeContextStr && knowledgeItems.length > 0) {
      knowledgeContextStr = knowledgeItems
        .slice(0, 3)
        .map((k) => `・${k.title}: ${(k.content || '').slice(0, 300)}`)
        .join('\n');
    }

    return { inputContext, campaignSlug, knowledgeContextStr };
  };

  // 1. SNSテキスト投稿 AI一括生成
  const handleGeneratePostDrafts = async (override?: {
    inputContext: string;
    campaignSlug: string;
    knowledgeContextStr?: string;
    platforms?: Array<'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube'>;
    destinationUrlOverride?: string;
    noticeMessage?: string;
  }) => {
    const targetPlatforms = override?.platforms || selectedPlatforms;
    if (aiGenerating || targetPlatforms.length === 0) return;
    setAiGenerating(true);
    setFeedback({
      type: 'info',
      message: override?.noticeMessage
        ? override.noticeMessage
        : override
        ? '連動情報をもとに、各SNS向けの投稿案を作成中…'
        : 'AIが選んだ情報をもとに各SNS向けの投稿案を作成中…',
    });

    try {
      const resolved = override
        ? {
            inputContext: override.inputContext,
            campaignSlug: override.campaignSlug,
            knowledgeContextStr:
              override.knowledgeContextStr ||
              knowledgeItems
                .slice(0, 3)
                .map((k) => `・${k.title}: ${(k.content || '').slice(0, 300)}`)
                .join('\n'),
          }
        : await resolveInputContext();
      const { inputContext, campaignSlug, knowledgeContextStr } = resolved;
      const selectedProd = products.find((p) => p.id === selectedProductId);
      const effectiveDestUrl = (override?.destinationUrlOverride ?? destinationUrl).trim();

      const prompt = `あなたはBtoB集客・SNSライティングの専門家です。
以下の情報と集客戦略の方向性をもとに、指定されたSNS媒体（${targetPlatforms.join(', ')}）それぞれの読まれ方に合わせて投稿案を作成してください。

${inputContext}
${strategyDirectionText ? `\n【集客戦略・施策方針（方向性）】\n${strategyDirectionText}` : ''}

【作成条件】
・対象商品・切り口: ${selectedProd ? selectedProd.product_name : '指定なし（自社の経営仕組み化・業務改善全般の知見として発信）'}
・ターゲット層: ${targetAudience || activeStrategyPolicy?.payload?.target || '中小企業経営者・事業責任者'}
・文章トーン: ${tone}
・誘導先URL: ${effectiveDestUrl || '（必要な場合のみ案内）'}
・MSTの一貫した魅せ方（価値観の軸）: 「仕組み化や改善を続けるゴールは、社長がいなくても勝手に回る会社をつくり、次世代の後継者への事業承継やM&Aも選べる強い企業体質にすること」という視点をテーマに応じて自然に織り込む（不自然な押し付けはしない）。

【媒体別ルール】
- threads: 最大500字。1行目のフックと改行で読みやすく。
- facebook: 課題への共感→背景→具体的な視点→自然な案内。
- linkedin: ビジネス・経営層向けに論理的かつ簡潔な知見共有。
- instagram: 保存したくなる要点まとめ・キャプション形式。
- x: 140字以内厳守（URLやタグ分も含めて短く鋭く）。
- youtube: 動画概要欄・コミュニティ投稿向けに、要点・チャプター風の整理・自然なCTAと誘導リンク案内。

必ず以下のJSON形式（\`\`\`json ... \`\`\`）のみで返してください。
{
  "candidates": [
    {
      "platform": "threads",
      "text": "投稿本文",
      "hashtags": "#業務改善 #仕組み化"
    }
  ]
}`;

      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [{ role: 'user', content: prompt }],
          workModeId: 'marketing_execution',
          knowledgeContext: knowledgeContextStr || undefined,
          character: {
            name: 'SNS投稿作成ディレクター',
            role: 'マルチSNSコンテンツ作成・最適化',
            personality: '事実とナレッジをベースに、実務に根ざした説得力ある文章を書く',
            tone: '誠実でわかりやすく簡潔',
          },
          stream: true,
          thinkingLevel: 'low',
        }),
      });

      const responseText = await readAiChatResponseText(res);
      const cleaned = responseText.trim().replace(/^`{3}(?:json)?\s*/i, '').replace(/\s*`{3}$/i, '');
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
      const rawCandidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];

      const nextCandidates: Record<string, GeneratedPostCandidate> = { ...candidates };
      for (const item of rawCandidates) {
        if (item.platform && targetPlatforms.includes(item.platform)) {
          nextCandidates[item.platform] = {
            platform: item.platform,
            text: item.text || '',
            hashtags: item.hashtags || '',
            imagePrompt: item.imagePrompt || '',
            trackingLink: buildTrackingUrl(item.platform, campaignSlug, effectiveDestUrl),
          };
        }
      }

      setCandidates(nextCandidates);
      if (!targetPlatforms.includes(previewTab) && targetPlatforms.length > 0) {
        setPreviewTab(targetPlatforms[0]);
      }

      setFeedback({
        type: 'success',
        message: override
          ? '作成した動画に連動した各SNS向け投稿案を作成しました。右側で自由に調整・保存できます。'
          : '各SNS向けの投稿案を作成しました。右側で自由に手動修正・保存できます。',
      });
      setTimeout(() => setFeedback(null), 4000);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '生成に失敗しました。' });
    } finally {
      setAiGenerating(false);
    }
  };

  // 1-B. 動画の構成案・台本・アイデア AI一括作成
  const handleGenerateVideoDrafts = async () => {
    if (aiGenerating || selectedVideoFormats.length === 0) return;
    setAiGenerating(true);
    setFeedback({ type: 'info', message: 'AIが選んだ情報と戦略をもとに、動画のアイデア・構成案・台本を作成中…' });

    try {
      const { inputContext, knowledgeContextStr } = await resolveInputContext();
      const selectedProd = products.find((p) => p.id === selectedProductId);

      const formatDescriptions = selectedVideoFormats
        .map((fid) => {
          const cfg = VIDEO_FORMATS.find((f) => f.id === fid);
          return `- ${fid} (${cfg?.name} / ${cfg?.badge}): ${cfg?.description}`;
        })
        .join('\n');

      const prompt = `あなたはBtoB企業向けの動画マーケティング・台本ディレクターです。
以下の入力情報と集客戦略の方向性をもとに、指定された動画フォーマット（${selectedVideoFormats.join(', ')}）ごとに実用的な動画アイデア・構成案・台本を作成してください。

${inputContext}
${strategyDirectionText ? `\n【集客戦略・施策方針（方向性）】\n${strategyDirectionText}` : ''}

【制作条件】
・対象商品・切り口: ${selectedProd ? selectedProd.product_name : '指定なし（業務の仕組み化・経営改善全般）'}
・ターゲット層: ${targetAudience || activeStrategyPolicy?.payload?.target || '中小企業経営者・事業責任者'}
・話し方トーン: ${videoTone}
・撮影・出演スタイル: ${videoSpeakerStyle}
・誘導先（CTA）: ${destinationUrl || '無料経営診断・LINE案内'}
・MSTの一貫した魅せ方（価値観の軸）: 「仕組み化や改善を続けるゴールは、社長がいなくても勝手に回る会社をつくり、後継者への承継やM&Aの選択肢まで広げること」という視点をテーマや締め・アイデア案に自然に織り込む。

【出力してほしいフォーマット】
${formatDescriptions}

【フォーマット別の記載ルール】
- short_video: 【0〜3秒：冒頭フック】→【3〜15秒：課題共感】→【15〜45秒：要点・結論】→【45〜60秒：締め・CTA】の1分縦型(9:16)構成で、すぐ話せる・読み上げAIがそのまま発音できる自然な口語台本（約260〜320文字）を書く。
- youtube_explainer: 【冒頭フック＆動画の結論】→【チャプター1〜3（見出し＋話す内容の要点とセリフ例）】→【まとめ・CTA】の構成台本を書く。
- sales_promo: 【課題提起】→【解決後の変化】→【自社サービスの強み・特徴】→【次のアクション案内】の流れで1〜3分の構成台本を書く。
- idea_list: 同じ素材・戦略をベースに、切り口の違う動画企画アイデアを「案1〜案5」まで5本出力する（各案に「企画タイトル」「サムネ文言」「狙う悩み」「流れ（冒頭→本編→締め）」「おすすめ媒体・尺」を含め、さらに JSON の ideas 配列にも入れる）。

※重要：short_video / youtube_explainer / sales_promo では必ず「aiVideoPrompt」を作成してください。これは動画生成AI（Vrew / NoLang / HeyGen / Sora / CapCut AI等）へそのままコピペして1本動画を出力できる指示書で、動画サイズ・尺、シーン別のタイムライン（[00:00-00:03]等）、読み上げナレーション全文、画面テロップ文、背景映像・演出指示を1つのブロックに完結して書いてください。

必ず以下のJSON形式（\`\`\`json ... \`\`\`）のみで返してください。
{
  "videoDrafts": [
    {
      "format": "short_video",
      "titleHook": "視聴者の手が止まるタイトル／冒頭1行フック案",
      "aiVideoPrompt": "動画生成AIへそのまま貼って一発作成する指示プロンプト（縦型9:16・60秒・シーン別ナレーション・テロップ・映像指示を含む）",
      "scriptBody": "構成案・台本（または5本の企画アイデア一覧）",
      "visualNotes": "映像・撮影・テロップ・サムネイルの工夫メモ",
      "ctaLine": "最後の誘導フレーズ（例：プロフの無料診断へ）",
      "captionText": "この動画をSNS投稿する際のキャプション文（ハッシュタグ含む・150字前後）",
      "imagePrompt": "サムネイル画像をAIで生成する指示文（構図・色・テキスト要素を含む具体的な1〜2文）",
      "ideas": [
        { "title": "案1の企画タイトル", "hook": "冒頭フック・サムネ文言", "pain": "狙う悩み", "flow": "冒頭→本編→締めの流れ" }
      ]
    }
  ]
}`;

      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [{ role: 'user', content: prompt }],
          workModeId: 'marketing_execution',
          knowledgeContext: knowledgeContextStr || undefined,
          character: {
            name: '動画構成・企画ディレクター',
            role: '動画構成案・ショート台本・企画アイデア作成',
            personality: '視聴者が最初の3秒で自分事化できる構成と、動画生成AIに一発で通る実務的な台本を提案する',
            tone: 'わかりやすく具体的で実践的',
          },
          stream: true,
          thinkingLevel: 'low',
        }),
      });

      const responseText = await readAiChatResponseText(res);
      const cleaned = responseText.trim().replace(/^`{3}(?:json)?\s*/i, '').replace(/\s*`{3}$/i, '');
      const nextDrafts: Partial<Record<VideoFormatId, GeneratedVideoDraft>> = { ...videoDrafts };

      try {
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
        const rawList = Array.isArray(parsed.videoDrafts) ? parsed.videoDrafts : [];
        if (rawList.length === 0) throw new Error('empty');
        for (const item of rawList) {
          if (item.format && selectedVideoFormats.includes(item.format)) {
            const parsedIdeas: VideoIdeaItem[] | undefined = Array.isArray(item.ideas) && item.ideas.length > 0
              ? item.ideas
                  .filter((idItem: any) => idItem && typeof idItem.title === 'string' && idItem.title.trim())
                  .map((idItem: any) => ({
                    title: String(idItem.title).trim(),
                    hook: typeof idItem.hook === 'string' ? idItem.hook.trim() : undefined,
                    pain: typeof idItem.pain === 'string' ? idItem.pain.trim() : undefined,
                    flow: typeof idItem.flow === 'string' ? idItem.flow.trim() : undefined,
                  }))
              : item.format === 'idea_list'
              ? parseVideoIdeasFromText(item.scriptBody || '')
              : undefined;

            nextDrafts[item.format as VideoFormatId] = {
              format: item.format,
              titleHook: item.titleHook || '',
              aiVideoPrompt: item.aiVideoPrompt || '',
              scriptBody: item.scriptBody || '',
              visualNotes: item.visualNotes || '',
              ctaLine: item.ctaLine || '',
              captionText: item.captionText || '',
              imagePrompt: item.imagePrompt || '',
              videoUrl: item.videoUrl || nextDrafts[item.format as VideoFormatId]?.videoUrl || '',
              ideas: parsedIdeas,
            };
          }
        }
      } catch {
        // JSON解析できない場合は現在タブの台本欄へそのまま反映して失われないようにする
        const targetFmt = selectedVideoFormats[0] || videoPreviewTab;
        nextDrafts[targetFmt] = {
          format: targetFmt,
          titleHook: `${VIDEO_FORMATS.find((f) => f.id === targetFmt)?.name || '動画'}案`,
          scriptBody: responseText.trim(),
          visualNotes: '',
          ctaLine: '',
          captionText: '',
          imagePrompt: '',
        };
      }

      setVideoDrafts(nextDrafts);
      if (!selectedVideoFormats.includes(videoPreviewTab) && selectedVideoFormats.length > 0) {
        setVideoPreviewTab(selectedVideoFormats[0]);
      }

      setFeedback({ type: 'success', message: '動画の構成案・アイデアを作成しました。右側で自由に書き直し・保存できます。' });
      setTimeout(() => setFeedback(null), 4000);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '動画案の作成に失敗しました。' });
    } finally {
      setAiGenerating(false);
    }
  };

  // 表示中タブの投稿データ（未生成時でも手動で入力できるよう初期オブジェクトを返す）
  const activeDraft: GeneratedPostCandidate = candidates[previewTab] || {
    platform: previewTab,
    text: '',
    hashtags: '',
    imagePrompt: '',
    trackingLink: buildTrackingUrl(previewTab, 'manual'),
  };

  const updateActiveDraft = (patch: Partial<GeneratedPostCandidate>) => {
    setCandidates((prev) => ({
      ...prev,
      [previewTab]: {
        ...(prev[previewTab] || {
          platform: previewTab,
          text: '',
          hashtags: '',
          imagePrompt: '',
          trackingLink: buildTrackingUrl(previewTab, 'manual'),
        }),
        ...patch,
      },
    }));
  };

  // 右側エディタのAIブラッシュアップ
  const handleAiRefineCurrent = async (presetInstruction?: string) => {
    const inst = (presetInstruction ?? refineInstruction).trim();
    if (!activeDraft.text.trim()) {
      setFeedback({ type: 'error', message: '先に本文を入力するか、左側で投稿案を生成してください。' });
      return;
    }
    if (!inst) {
      setFeedback({ type: 'error', message: 'どう直したいか指示を入力してください。' });
      return;
    }

    setAiRefining(true);
    try {
      const plat = PLATFORMS.find((p) => p.id === previewTab);
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [
            {
              role: 'user',
              content: `次の ${plat?.name || previewTab} 用投稿案を、以下の指示どおりに書き直してください。
${plat?.maxChars ? `文字数上限: ${plat.maxChars}字以内` : ''}
指示: ${inst}

【現在の本文】
${activeDraft.text}

※書き直した本文のみをそのまま返してください（説明不要）。`,
            },
          ],
          workModeId: 'marketing_execution',
          knowledgeContext: selectedKnowledge ? `${selectedKnowledge.title}\n${selectedKnowledge.content}` : undefined,
          stream: true,
          thinkingLevel: 'low',
        }),
      });
      const refinedText = await readAiChatResponseText(res);
      updateActiveDraft({ text: refinedText.trim() });
      if (!presetInstruction) setRefineInstruction('');
      setFeedback({ type: 'success', message: `${plat?.name} の投稿文をブラッシュアップしました。` });
      setTimeout(() => setFeedback(null), 2500);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '調整に失敗しました。' });
    } finally {
      setAiRefining(false);
    }
  };

  // 資料・成果物保管庫へ保存
  const handleSaveToLibrary = async (platformId: string) => {
    const draft = candidates[platformId];
    if (!draft || !draft.text.trim()) return;

    setSavingId(platformId);
    try {
      const platConfig = PLATFORMS.find((p) => p.id === platformId);
      const title = `【${platConfig?.name || platformId}】${draft.text.slice(0, 28).replace(/\n/g, ' ')}…`;
      const tracking = draft.trackingLink || buildTrackingUrl(platformId, 'draft');
      const notes = [
        `【プラットフォーム】: ${platConfig?.name || platformId}`,
        tracking ? `【誘導リンク】: ${tracking}` : '',
        draft.hashtags ? `【ハッシュタグ】: ${draft.hashtags}` : '',
        '',
        draft.text,
      ]
        .filter(Boolean)
        .join('\n');

      const res = await createMarketingAsset({
        title,
        asset_type: 'draft',
        status: 'draft',
        notes,
        strategy_record_id: selectedStrategyId || undefined,
        product_id: selectedProductId || undefined,
        external_url: tracking || OFFICIAL_VERCEL_URLS.media_top,
      });

      if (!res.asset) {
        throw new Error(res.message || '保存に失敗しました。');
      }

      setCandidates((prev) => ({
        ...prev,
        [platformId]: { ...prev[platformId], savedAssetId: res.asset?.id },
      }));
      setFeedback({ type: 'success', message: `「${platConfig?.name}」の投稿案を「資料・成果物保管庫」に保存しました。` });
      setTimeout(() => setFeedback(null), 3500);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '保存に失敗しました。' });
    } finally {
      setSavingId(null);
    }
  };

  // 表示中タブの動画構成データ（未生成時でも手動入力可能）
  const activeVideoDraft: GeneratedVideoDraft = videoDrafts[videoPreviewTab] || {
    format: videoPreviewTab,
    titleHook: '',
    scriptBody: '',
    visualNotes: '',
    ctaLine: '',
    captionText: '',
    imagePrompt: '',
  };

  const updateActiveVideoDraft = (patch: Partial<GeneratedVideoDraft>) => {
    setVideoDrafts((prev) => ({
      ...prev,
      [videoPreviewTab]: {
        ...(prev[videoPreviewTab] || {
          format: videoPreviewTab,
          titleHook: '',
          scriptBody: '',
          visualNotes: '',
          ctaLine: '',
          captionText: '',
          imagePrompt: '',
        }),
        ...patch,
      },
    }));
  };

  // 動画構成のAI手直し
  const handleAiRefineVideo = async (presetInstruction?: string) => {
    const inst = (presetInstruction ?? videoRefineInstruction).trim();
    if (!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim()) {
      setFeedback({ type: 'error', message: '先に構成案・台本を入力するか、左側で動画案を作成してください。' });
      return;
    }
    if (!inst) {
      setFeedback({ type: 'error', message: 'どう直したいか指示を入力してください。' });
      return;
    }

    setAiRefining(true);
    try {
      const fmt = VIDEO_FORMATS.find((f) => f.id === videoPreviewTab);
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [
            {
              role: 'user',
              content: `次の「${fmt?.name || videoPreviewTab}」の内容を、以下の指示どおりにブラッシュアップしてください。
指示: ${inst}
${strategyDirectionText ? `\n参照する集客戦略:\n${strategyDirectionText}` : ''}

【現在のタイトル・フック】
${activeVideoDraft.titleHook}

【現在の構成・台本本文】
${activeVideoDraft.scriptBody}

※書き直した構成・台本本文のみをそのまま返してください（余計な前置きは不要です）。`,
            },
          ],
          workModeId: 'marketing_execution',
          knowledgeContext: selectedKnowledge ? `${selectedKnowledge.title}\n${selectedKnowledge.content}` : undefined,
          stream: true,
          thinkingLevel: 'low',
        }),
      });
      const refinedText = await readAiChatResponseText(res);
      updateActiveVideoDraft({ scriptBody: refinedText.trim() });
      if (!presetInstruction) setVideoRefineInstruction('');
      setFeedback({ type: 'success', message: `${fmt?.name} の内容をブラッシュアップしました。` });
      setTimeout(() => setFeedback(null), 2500);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '調整に失敗しました。' });
    } finally {
      setAiRefining(false);
    }
  };

  const buildVideoFullText = (draft: GeneratedVideoDraft) => {
    const fmt = VIDEO_FORMATS.find((f) => f.id === draft.format);
    return [
      `【動画種別】${fmt?.name || draft.format}（${fmt?.badge || ''}）`,
      draft.titleHook.trim() ? `【タイトル・冒頭フック】\n${draft.titleHook.trim()}` : '',
      draft.videoUrl?.trim() ? `【公開・共有動画URL】\n${draft.videoUrl.trim()}` : '',
      draft.aiVideoPrompt?.trim() ? `【動画生成AI用・一発作成プロンプト】\n${draft.aiVideoPrompt.trim()}` : '',
      draft.scriptBody.trim() ? `【構成案・台本・アイデア】\n${draft.scriptBody.trim()}` : '',
      draft.visualNotes.trim() ? `【映像・テロップ・サムネイルメモ】\n${draft.visualNotes.trim()}` : '',
      draft.ctaLine.trim() ? `【締めの誘導CTA】\n${draft.ctaLine.trim()}` : '',
      draft.captionText?.trim() ? `【SNS投稿キャプション】\n${draft.captionText.trim()}` : '',
      draft.imagePrompt?.trim() ? `【サムネイル画像AI指示文】\n${draft.imagePrompt.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleCopyVideoDraft = () => {
    const full = buildVideoFullText(activeVideoDraft);
    if (!full.trim()) return;
    navigator.clipboard.writeText(full);
    setCopiedKey(`video_${videoPreviewTab}`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSaveVideoToLibrary = async () => {
    if (!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim()) return;
    setSavingVideoFormat(videoPreviewTab);
    try {
      const fmt = VIDEO_FORMATS.find((f) => f.id === videoPreviewTab);
      const rawTitle = activeVideoDraft.titleHook.trim() || activeVideoDraft.scriptBody.slice(0, 28).replace(/\n/g, ' ');
      const title = `【動画案:${fmt?.name || videoPreviewTab}】${rawTitle}`;
      const notes = buildVideoFullText(activeVideoDraft);
      const videoUrl = activeVideoDraft.videoUrl?.trim() || '';

      const res = await createMarketingAsset({
        title,
        asset_type: videoUrl ? 'video' : 'draft',
        status: 'draft',
        notes,
        strategy_record_id: selectedStrategyId || undefined,
        product_id: selectedProductId || undefined,
        external_url: videoUrl || destinationUrl.trim() || OFFICIAL_VERCEL_URLS.media_top,
      });

      if (!res.asset) {
        throw new Error(res.message || '保存に失敗しました。');
      }

      updateActiveVideoDraft({ savedAssetId: res.asset.id });
      setAssetRecords((prev) => [res.asset!, ...prev.filter((item) => item.id !== res.asset!.id)]);
      setFeedback({ type: 'success', message: `「${fmt?.name}」の構成案を「資料・成果物保管庫」に保存しました。` });
      setTimeout(() => setFeedback(null), 3500);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '保存に失敗しました。' });
    } finally {
      setSavingVideoFormat(null);
    }
  };

  // ⚡ 1分縦型動画ルーティン：ネタ出し ＋ AI動画一発台本 ＋ 連動SNS投稿テキストを一括作成
  const handleRunVerticalShortRoutine = async (specificIdea?: VideoIdeaItem) => {
    if (aiGenerating) return;
    setAiGenerating(true);
    setFeedback({
      type: 'info',
      message: specificIdea
        ? `「${specificIdea.title}」の1分縦型AI動画台本と連動SNS投稿テキストを一括作成中…`
        : '1分縦型動画ルーティン：AI動画一発台本・ネタ出し・連動SNS投稿をまとめて作成中…',
    });

    try {
      let inputContext = '';
      let knowledgeContextStr = '';

      if (specificIdea) {
        const auto = buildAutoContentContext({
          theme: specificIdea.title,
          angle: [specificIdea.hook, specificIdea.pain, specificIdea.flow].filter(Boolean).join(' / '),
          knowledgeItems,
          articles: articleRecords,
          assets: assetRecords,
          products,
          snsAccounts,
        });
        inputContext = [
          `【選定した動画ネタ】`,
          `企画タイトル: ${specificIdea.title}`,
          specificIdea.hook ? `冒頭フック・サムネ: ${specificIdea.hook}` : '',
          specificIdea.pain ? `狙う悩み: ${specificIdea.pain}` : '',
          specificIdea.flow ? `展開の流れ: ${specificIdea.flow}` : '',
          auto.inputContext,
        ]
          .filter(Boolean)
          .join('\n');
        knowledgeContextStr = auto.knowledgeContext;
      } else if (inputSourceType === 'auto' && !autoTheme.trim()) {
        const auto = buildAutoContentContext({
          theme: activeStrategyPolicy?.title || '中小企業の仕組み化・経営改善・業務DX',
          angle: activeStrategyPolicy?.payload?.contentPillars || activeStrategyPolicy?.payload?.strengths || '2〜3日に1本投稿する1分縦型ショート動画向けの実務ノウハウ',
          knowledgeItems,
          articles: articleRecords,
          assets: assetRecords,
          products,
          snsAccounts,
        });
        setReferencedSources(auto.references);
        inputContext = `【テーマおまかせ自動選定（1分縦型動画ルーティン）】\n${auto.inputContext}`;
        knowledgeContextStr = auto.knowledgeContext;
      } else {
        const resolved = await resolveInputContext();
        inputContext = resolved.inputContext;
        knowledgeContextStr = resolved.knowledgeContextStr;
      }

      const selectedProd = products.find((p) => p.id === selectedProductId);
      const basePlatforms = selectedPlatforms.length > 0 ? selectedPlatforms : (['threads', 'x', 'instagram'] as const);
      const targetPlatforms = resolvePlatformsForLinkedVideo([...basePlatforms], {
        formatKey: 'short_video',
        videoUrl: 'https://youtube.com/shorts/routine',
      });
      if (!targetPlatforms.includes('youtube')) targetPlatforms.push('youtube');
      setSelectedPlatforms(targetPlatforms);

      const prompt = `あなたはBtoBショート動画の自動制作ディレクター兼SNS運用担当です。
以下の入力情報と集客戦略をもとに、「2〜3日に1本、手間なく1分縦型動画（9:16・60秒）を作ってSNS・HPへ展開するルーティン」の1回分セットを一括作成してください。

${inputContext}
${strategyDirectionText ? `\n【集客戦略・施策方針】\n${strategyDirectionText}` : ''}

【制作条件】
・対象商品・切り口: ${selectedProd ? selectedProd.product_name : '指定なし（業務の仕組み化・経営改善全般）'}
・ターゲット層: ${targetAudience || activeStrategyPolicy?.payload?.target || '中小企業経営者・事業責任者'}
・話し方トーン: ${videoTone}
・作成スタイル: ${videoSpeakerStyle}
・誘導先（CTA）: ${destinationUrl || '無料経営診断・LINE案内'}
・SNS投稿を作成する媒体: ${targetPlatforms.join(', ')}
・MSTの一貫した魅せ方（価値観の軸）: 「仕組み化や改善を続けるゴールは、社長がいなくても勝手に回る会社をつくり、将来の後継者への承継やM&Aも選べる強い企業にすること」というストーリーをテーマに応じて自然に反映する。

【出力要件】
1. shortVideo.aiVideoPrompt は「Vrew / NoLang / HeyGen / Sora / CapCut AI 等の動画生成AIへそのまま貼り付けて1発で60秒縦型動画(9:16)を作れる指示プロンプト」にすること。
   必ず冒頭に【仕様】縦型9:16・尺60秒・テンポ良め・BGM指定 を入れ、[00:00-00:03] 冒頭フック、[00:03-00:15] 課題共感、[00:15-00:45] 解決策3ポイント、[00:45-01:00] 締め・CTA の各パートに「🎙 ナレーション（そのまま読める口語）」「🔤 画面テロップ（12字以内）」「🎥 映像・演出指示」を具体的に含めること。
2. shortVideo.scriptBody には人間が確認しやすいシンプルな読み上げ台本（約270〜320字・話し言葉）を書くこと。
3. ${specificIdea ? 'ideas は省略可（既存ストック維持）。' : 'ideas には今回とは別切り口で次回以降（2〜3日後）にすぐ使える1分縦型動画ネタを5本配列で出すこと。'}
4. snsPosts には指定された全媒体（${targetPlatforms.join(', ')}）について、このショート動画と連動した投稿文を作成すること（YouTubeはShorts概要欄・Xは140字厳守・Instagramは保存促進・Threadsは1行目フック重視）。

必ず以下のJSON形式（\`\`\`json ... \`\`\`）のみで返してください。
{
  "shortVideo": {
    "titleHook": "冒頭3秒で止まる動画タイトル兼フック",
    "aiVideoPrompt": "動画生成AIにそのままコピペする完全指示プロンプト",
    "scriptBody": "読み上げ台本（60秒相当）",
    "visualNotes": "映像・サムネイルの要点メモ",
    "ctaLine": "最後の誘導一言",
    "captionText": "動画投稿用ショートキャプション",
    "imagePrompt": "サムネイル画像AIプロンプト"
  },
  "ideas": [
    { "title": "次回ネタ1タイトル", "hook": "冒頭フック", "pain": "狙う悩み", "flow": "冒頭→本編→締め" }
  ],
  "snsPosts": [
    { "platform": "threads", "text": "投稿本文", "hashtags": "#業務改善 #仕組み化" }
  ]
}`;

      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          messages: [{ role: 'user', content: prompt }],
          workModeId: 'marketing_execution',
          knowledgeContext: knowledgeContextStr || undefined,
          character: {
            name: 'ショート動画量産ディレクター',
            role: '1分縦型動画AIプロンプト・ネタ出し・連動SNS投稿の一括作成',
            personality: '動画生成AIが一発で高品質な60秒縦型動画を出力できる構造化指示と、即投稿できるSNS文を同時に作る',
            tone: '簡潔で実践的',
          },
          stream: true,
          thinkingLevel: 'low',
        }),
      });

      const responseText = await readAiChatResponseText(res);
      const cleaned = responseText.trim().replace(/^`{3}(?:json)?\s*/i, '').replace(/\s*`{3}$/i, '');
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);

      const sv = parsed.shortVideo || {};
      const nextVideoDrafts: Partial<Record<VideoFormatId, GeneratedVideoDraft>> = {
        ...videoDrafts,
        short_video: {
          format: 'short_video',
          titleHook: sv.titleHook || specificIdea?.title || '1分縦型ショート動画',
          aiVideoPrompt: sv.aiVideoPrompt || '',
          scriptBody: sv.scriptBody || '',
          visualNotes: sv.visualNotes || '',
          ctaLine: sv.ctaLine || '',
          captionText: sv.captionText || '',
          imagePrompt: sv.imagePrompt || '',
          videoUrl: videoDrafts.short_video?.videoUrl || '',
        },
      };

      const rawIdeas = Array.isArray(parsed.ideas) ? parsed.ideas : [];
      if (rawIdeas.length > 0) {
        const formattedIdeaText = rawIdeas
          .map(
            (idea: any, idx: number) =>
              `【案${idx + 1}】${idea.title || ''}\n・フック: ${idea.hook || ''}\n・狙う悩み: ${idea.pain || ''}\n・流れ: ${idea.flow || ''}`
          )
          .join('\n\n');
        nextVideoDrafts.idea_list = {
          format: 'idea_list',
          titleHook: '次回以降の1分縦型動画ネタ5本ストック',
          scriptBody: formattedIdeaText,
          visualNotes: '各ネタカードのボタンから1クリックで次の台本を作成できます',
          ctaLine: '',
          captionText: '',
          imagePrompt: '',
          ideas: rawIdeas.map((idea: any) => ({
            title: String(idea.title || '').trim(),
            hook: idea.hook ? String(idea.hook).trim() : undefined,
            pain: idea.pain ? String(idea.pain).trim() : undefined,
            flow: idea.flow ? String(idea.flow).trim() : undefined,
          })),
        };
      }

      setVideoDrafts(nextVideoDrafts);
      setVideoPreviewTab('short_video');
      setCreationKind('video');

      const rawPosts = Array.isArray(parsed.snsPosts) ? parsed.snsPosts : [];
      const nextCandidates: Record<string, GeneratedPostCandidate> = { ...candidates };
      let generatedPostCount = 0;
      for (const item of rawPosts) {
        if (item.platform && targetPlatforms.includes(item.platform)) {
          nextCandidates[item.platform] = {
            platform: item.platform,
            text: item.text || '',
            hashtags: item.hashtags || '',
            imagePrompt: sv.imagePrompt || '',
            trackingLink: buildTrackingUrl(item.platform, 'video_short_video'),
          };
          generatedPostCount += 1;
        }
      }
      if (generatedPostCount > 0) {
        setCandidates(nextCandidates);
        if (!targetPlatforms.includes(previewTab)) setPreviewTab(targetPlatforms[0]);
      }

      setInputSourceType('video_link');
      setSelectedVideoSourceKey('draft:short_video');
      setFeedback({
        type: 'success',
        message: `1分縦型AI動画プロンプト・台本と連動SNS投稿（${generatedPostCount}媒体）${rawIdeas.length > 0 ? `＋次回ネタ${rawIdeas.length}本` : ''}を一括作成しました！上の「動画生成AI用プロンプト」をコピーしてご利用ください。`,
      });
      setTimeout(() => setFeedback(null), 6000);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || '一括作成に失敗しました。' });
    } finally {
      setAiGenerating(false);
    }
  };

  // 自社メディア記事から渡されたデータをもとに、簡潔なSNS投稿を一括作成
  useEffect(() => {
    if (!initialArticleForSns) return;
    setStudioMode('content_creation');
    setCreationKind('sns');
    setInputSourceType('article_asset');

    const articleKey = `article:${initialArticleForSns.articleId}`;
    setArticleRecords((prev) => {
      const syntheticRecord = {
        id: initialArticleForSns.articleId,
        title: initialArticleForSns.title,
        payload: {
          slug: initialArticleForSns.slug || '',
          outline: initialArticleForSns.outline || '',
          body: initialArticleForSns.body || '',
          keyword: initialArticleForSns.keyword || '',
          metaDescription: initialArticleForSns.metaDescription || '',
          publishedUrl: initialArticleForSns.publishedUrl || '',
        },
      };
      return [syntheticRecord, ...prev.filter((a) => a.id !== initialArticleForSns.articleId)];
    });
    setSelectedArticleOrAssetKey(articleKey);
    if (initialArticleForSns.productId) {
      setSelectedProductId(initialArticleForSns.productId);
    }

    const linkedCtx = buildArticleLinkedSnsContext(initialArticleForSns);
    if (linkedCtx.destinationUrl) {
      setDestinationUrl(linkedCtx.destinationUrl);
    }
    onConsumeInitialArticleForSns?.();

    void handleGeneratePostDrafts({
      inputContext: linkedCtx.inputContext,
      campaignSlug: linkedCtx.campaignSlug,
      destinationUrlOverride: linkedCtx.destinationUrl || undefined,
      noticeMessage: `📄 記事「${initialArticleForSns.title}」の要点を抜き出して、各SNS向けの簡潔な投稿案を作成中…`,
    });
  }, [initialArticleForSns]);

  // 作成したSNS投稿を「核」にして、自社メディア（HP）のボリューム記事へ展開する
  const handleSendSnsToHpArticle = () => {
    if (!activeDraft.text.trim()) {
      setFeedback({ type: 'error', message: '先にSNS投稿の本文を入力または作成してください。' });
      return;
    }
    const platConfig = PLATFORMS.find((p) => p.id === previewTab);
    const draft = buildArticleDraftFromSns({
      platformLabel: platConfig?.name || previewTab,
      postText: activeDraft.text,
      hashtags: activeDraft.hashtags,
      theme: inputSourceType === 'auto' ? autoTheme : undefined,
      angle: inputSourceType === 'auto' ? autoAngle : undefined,
      productId: selectedProductId,
      knowledgeTitle: inputSourceType === 'knowledge' ? selectedKnowledge?.title : undefined,
    });
    if (onCreateHpArticleFromSns) {
      onCreateHpArticleFromSns(draft);
      return;
    }
    onNavigateTab?.('acquisition', { subTab: 'media' });
  };

  const handleUseAccountForSnsPost = (account: SnsAccountProfile, selectedPost?: SnsRecentPostItem) => {
    const ctx = buildSnsPostDraftContextFromAccount(account, selectedPost);
    type StudioPlatform = 'facebook' | 'instagram' | 'linkedin' | 'threads' | 'x' | 'youtube';
    const SUPPORTED_PLATFORMS: StudioPlatform[] = ['facebook', 'instagram', 'linkedin', 'threads', 'x', 'youtube'];
    const validTarget = SUPPORTED_PLATFORMS.includes(ctx.targetPlatform as StudioPlatform)
      ? (ctx.targetPlatform as StudioPlatform)
      : undefined;
    const targetPlatforms: StudioPlatform[] = validTarget
      ? Array.from(new Set<StudioPlatform>([validTarget, ...selectedPlatforms]))
      : selectedPlatforms;

    setStudioMode('content_creation');
    setCreationKind('sns');
    setInputSourceType('freeform');
    setFreeformType('insight');
    setFreeformNotes(ctx.inputContext);
    if (validTarget) {
      setSelectedPlatforms(targetPlatforms);
      setPreviewTab(validTarget);
    }

    void handleGeneratePostDrafts({
      inputContext: ctx.inputContext,
      campaignSlug: ctx.campaignSlug,
      platforms: targetPlatforms,
      noticeMessage: selectedPost
        ? `「${account.label}」の直近投稿「${selectedPost.title.slice(0, 28)}」を材料にして投稿案を作成中…`
        : `「${account.label}」の登録情報・最新投稿を材料にして投稿案を作成中…`,
    });
  };

  useEffect(() => {
    if (!initialSnsMaterial) return;
    handleUseAccountForSnsPost(initialSnsMaterial.account, initialSnsMaterial.selectedPost);
    onConsumeInitialSnsMaterial?.();
  }, [initialSnsMaterial]);

  const handleRegisterDestinationToOfficialHub = async () => {
    const normalized = normalizeSnsUrl(destinationUrl);
    if (!normalized) {
      setFeedback({ type: 'error', message: '有効なURL（https://...）を入力してから登録してください。' });
      return;
    }
    const alreadyExists = officialHubLinks.some((l) => normalizeSnsUrl(l.url) === normalized);
    if (alreadyExists) {
      setFeedback({ type: 'info', message: 'このURLはすでに「集客導線・公式URL」に登録されています。' });
      setTimeout(() => setFeedback(null), 2500);
      return;
    }
    let hostLabel = '登録公式URL';
    try {
      const parsed = new URL(normalized);
      const detected = detectSnsPlatformFromUrl(normalized);
      hostLabel = detected
        ? (() => {
            const seg = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
            const platName = SNS_PLATFORM_LABELS[detected] || detected.toUpperCase();
            return seg && !['channel', 'user', 'profile.php'].includes(seg)
              ? `${platName} (${seg.startsWith('@') ? seg : `@${seg}`})`
              : `${platName}公式アカウント`;
          })()
        : `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname !== '/' ? parsed.pathname.slice(0, 18) : ''}`;
    } catch {}
    const newItem: OfficialLinkItem = {
      id: `custom_link_${Date.now()}`,
      title: hostLabel,
      description: 'SNS運用画面から追加したURL',
      url: normalized,
      badge: detectSnsPlatformFromUrl(normalized) ? 'SNS' : '連携URL',
      badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
      iconName: 'link',
      isCustom: true,
      updatedAt: new Date().toISOString(),
    };
    const nextLinks = dedupeOfficialLinks([...officialHubLinks, newItem]);
    setOfficialHubLinks(nextLinks);
    const res = await saveOfficialLinksAndSyncSns(nextLinks, dedupeSnsAccounts(snsAccounts));
    setSnsAccounts(dedupeSnsAccounts(res.accounts));
    setDestinationUrl(normalized);
    setFeedback({ type: 'success', message: '「集客導線・公式URL」にも反映しました。' });
    setTimeout(() => setFeedback(null), 3000);
  };

  // 作成した動画（台本・URL）を自社メディア（HP記事）の作成画面へそのまま投げる
  const handleSendVideoToHpArticle = (fromSource?: LinkedVideoSource | null) => {
    const selectedProduct = products.find((p) => p.id === selectedProductId);
    const draft = fromSource
      ? buildArticleDraftFromVideo({
          titleHook: fromSource.title,
          scriptBody: fromSource.scriptOrOutline,
          visualNotes: fromSource.visualNotes,
          ctaLine: fromSource.ctaLine,
          captionText: fromSource.captionHint,
          videoUrl: manualVideoUrl.trim() || fromSource.videoUrl,
          keyword: selectedProduct?.product_name || autoTheme.trim(),
          productId: selectedProductId,
        })
      : buildArticleDraftFromVideo({
          titleHook: activeVideoDraft.titleHook,
          scriptBody: activeVideoDraft.scriptBody,
          visualNotes: activeVideoDraft.visualNotes,
          ctaLine: activeVideoDraft.ctaLine,
          captionText: activeVideoDraft.captionText,
          videoUrl: activeVideoDraft.videoUrl,
          keyword: selectedProduct?.product_name || autoTheme.trim(),
          productId: selectedProductId,
        });

    if (onCreateHpArticleFromVideo) {
      onCreateHpArticleFromVideo(draft);
      return;
    }
    onNavigateTab?.('acquisition', { subTab: 'media' });
  };

  // 作成した動画から連動SNSテキストを直接作成する
  const handleCreateSnsFromActiveVideo = () => {
    const fmtLabel = VIDEO_FORMATS.find((f) => f.id === videoPreviewTab)?.name || videoPreviewTab;
    const draftSource = {
      key: `draft:${videoPreviewTab}`,
      sourceKind: 'current_draft' as const,
      label: `🎬 [作成中] ${fmtLabel}`,
      title: activeVideoDraft.titleHook.trim() || `${fmtLabel}案`,
      formatLabel: fmtLabel,
      formatKey: videoPreviewTab,
      scriptOrOutline: activeVideoDraft.scriptBody.trim(),
      visualNotes: activeVideoDraft.visualNotes.trim() || undefined,
      ctaLine: activeVideoDraft.ctaLine.trim() || undefined,
      captionHint: activeVideoDraft.captionText?.trim() || undefined,
      videoUrl: activeVideoDraft.videoUrl?.trim() || undefined,
      campaignSlug: `video_${videoPreviewTab}`,
    };

    const linkedCtx = buildVideoLinkedSnsContext({
      selectedSource: draftSource,
      manualVideoUrl: activeVideoDraft.videoUrl,
    });

    if (!linkedCtx.hasContent) {
      setFeedback({ type: 'error', message: '先に動画のタイトル・構成案・動画URLのいずれかを入力してください。' });
      return;
    }

    const basePlatforms = selectedPlatforms.length > 0 ? selectedPlatforms : (['threads', 'facebook', 'x'] as const);
    const targetPlatforms = resolvePlatformsForLinkedVideo([...basePlatforms], {
      formatKey: videoPreviewTab,
      videoUrl: activeVideoDraft.videoUrl,
    });

    setSelectedPlatforms(targetPlatforms);
    setInputSourceType('video_link');
    setSelectedVideoSourceKey(`draft:${videoPreviewTab}`);
    setManualVideoUrl(activeVideoDraft.videoUrl?.trim() || '');
    setCreationKind('sns');

    void handleGeneratePostDrafts({
      inputContext: linkedCtx.inputContext,
      campaignSlug: linkedCtx.campaignSlug,
      platforms: targetPlatforms,
    });
  };

  const handleOpenPlatformIntent = () => {
    if (!activeDraft.text.trim()) return;
    const tracking = activeDraft.trackingLink || buildTrackingUrl(previewTab, 'sns');
    const fullText = [activeDraft.text.trim(), activeDraft.hashtags.trim(), tracking].filter(Boolean).join('\n\n');
    const plat = PLATFORMS.find((p) => p.id === previewTab);

    if (previewTab === 'instagram') {
      navigator.clipboard.writeText(fullText);
      setFeedback({
        type: 'info',
        message: 'Instagram用の本文をコピーしました。Instagram画面で画像と一緒に貼り付けて投稿してください。',
      });
      window.open('https://www.instagram.com/', '_blank', 'noopener,noreferrer');
      return;
    }

    if (previewTab === 'youtube') {
      navigator.clipboard.writeText(fullText);
      setFeedback({
        type: 'info',
        message: 'YouTube用の本文をコピーしました。YouTube Studioの動画概要欄やコミュニティ投稿に貼り付けてご使用ください。',
      });
      window.open('https://studio.youtube.com/', '_blank', 'noopener,noreferrer');
      return;
    }

    if (plat?.intentUrl) {
      window.open(plat.intentUrl(fullText, tracking), '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyFullPost = () => {
    if (!activeDraft.text.trim()) return;
    const tracking = activeDraft.trackingLink || buildTrackingUrl(previewTab, 'sns');
    const fullText = [activeDraft.text.trim(), activeDraft.hashtags.trim(), tracking].filter(Boolean).join('\n\n');
    navigator.clipboard.writeText(fullText);
    setCopiedKey(`full_${previewTab}`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const activePlatformConfig = PLATFORMS.find((p) => p.id === previewTab);
  const currentCharCount = activeDraft.text.length;
  const isOverLimit = Boolean(activePlatformConfig?.maxChars && currentCharCount > activePlatformConfig.maxChars);

  const activeVideoConfig = VIDEO_FORMATS.find((f) => f.id === videoPreviewTab);
  const videoCharCount = activeVideoDraft.scriptBody.replace(/\s+/g, '').length;
  const estimatedMinutes = videoCharCount > 0 ? Math.max(0.2, Math.round((videoCharCount / 300) * 10) / 10) : 0;

  return (
    <div className="space-y-4 text-slate-800">
      {/* ── サブタブ（親タブ下の第2階層） ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2.5">
        <div className="inline-flex items-center gap-1 border-b-0">
          <button
            type="button"
            onClick={() => {
              setStudioMode('content_creation');
              try {
                localStorage.setItem('social_studio_mode', 'content_creation');
              } catch {}
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              studioMode === 'content_creation'
                ? 'bg-purple-50 text-purple-800 border border-purple-200'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>SNS投稿・動画作成</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setStudioMode('dm_templates');
              try {
                localStorage.setItem('social_studio_mode', 'dm_templates');
              } catch {}
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              studioMode === 'dm_templates'
                ? 'bg-purple-50 text-purple-800 border border-purple-200'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>営業DMテンプレート</span>
          </button>
        </div>

        {studioMode === 'content_creation' && strategyRecords.length > 0 && (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span className="shrink-0 font-medium">戦略方向性:</span>
            <select
              value={selectedStrategyId}
              onChange={(e) => setSelectedStrategyId(e.target.value)}
              className="max-w-[230px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-purple-500 focus:outline-none"
            >
              <option value="">指定なし（汎用作成）</option>
              {strategyRecords.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* ── フィードバックバナー ── */}
      {feedback && studioMode === 'content_creation' && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs shadow-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-purple-200 bg-purple-50 text-purple-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : feedback.type === 'error' ? (
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <Sparkles className="h-4 w-4 text-purple-600 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 font-medium leading-relaxed">{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* ── モード1: SNS投稿・動画作成（AI × ナレッジ・HP × 手動編集） ── */}
      {studioMode === 'content_creation' && (
        <div className="space-y-4">
          {/* 登録済みSNSアカウントからのネタ取り込み（単一セレクトで整理） */}
          {(() => {
            const activeSns = dedupeSnsAccounts(
              snsAccounts.filter(
                (a) => a.url?.trim() || a.latestPostTitle?.trim() || a.recentInsightsMemo?.trim(),
              ),
            );
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-600">
                    登録SNSからネタを取り込む{activeSns.length > 0 ? ` (${activeSns.length}件)` : ''}:
                  </span>
                  {activeSns.length > 0 ? (
                    <select
                      aria-label="登録SNSからネタを取り込む"
                      value=""
                      onChange={(e) => {
                        const acc = activeSns.find((a) => a.id === e.target.value);
                        if (acc) handleUseAccountForSnsPost(acc);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 focus:border-purple-500 focus:outline-none cursor-pointer"
                    >
                      <option value="">SNSアカウントを選択してネタを取り込む…</option>
                      {activeSns.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[11px] text-slate-400">未登録</span>
                  )}
                </div>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('ai_acquisition', { acquisitionTab: 'funnel' })}
                    className="text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    SNS一覧を管理 →
                  </button>
                )}
              </div>
            );
          })()}

          {/* 作成タイプの切り替えバー（SNSテキスト投稿 vs 動画構成・アイデア） */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-600 mr-1">作成するもの:</span>
              <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setCreationKind('sns')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    creationKind === 'sns'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>SNSテキスト投稿</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreationKind('video')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    creationKind === 'video'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>動画の構成案・台本・アイデア</span>
                </button>
              </div>
            </div>
            <span className="text-[11px] text-slate-500">
              {creationKind === 'video'
                ? '戦略やナレッジ・HPをもとに、ショート動画・YouTube・企画アイデアを作成できます'
                : '同じ情報からSNS各媒体向けの投稿文を作成できます'}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* 左側 (5カラム): 入力元と作成条件 */}
            <div className="lg:col-span-5 space-y-4">
              {/* 1. 元ネタ選択（SNS・動画で共通利用） */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <BookOpen className="h-4 w-4 text-purple-600" />
                    <span>1. 元にする情報（入力元）</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
                  {(
                    [
                      { id: 'auto', label: '🔎 テーマから自動' },
                      { id: 'video_link', label: '🎬 作った動画' },
                      { id: 'knowledge', label: '社内ナレッジ' },
                      { id: 'website', label: 'HP・URL' },
                      { id: 'article_asset', label: '記事・資料' },
                      { id: 'freeform', label: '自由メモ' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setInputSourceType(item.id)}
                      className={`py-1.5 px-2 rounded-lg font-semibold transition text-center cursor-pointer ${
                        inputSourceType === item.id
                          ? 'bg-white text-purple-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* 🎬 作った動画から連動作成 */}
                {inputSourceType === 'video_link' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="rounded-xl bg-purple-50 border border-purple-200 p-2.5 text-[11px] text-purple-900 leading-relaxed flex items-start justify-between gap-2">
                      <span>
                        作成した動画の台本・保存済み動画企画・公開URL（YouTube等）をもとに、内容に連動したSNS投稿やYouTube概要欄を作成します。
                      </span>
                      <button
                        type="button"
                        onClick={() => setCreationKind('video')}
                        className="shrink-0 rounded-lg bg-white border border-purple-200 px-2 py-1 text-[10px] font-bold text-purple-700 hover:bg-purple-100 transition cursor-pointer"
                      >
                        動画作成へ
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        連動する動画を選ぶ（作成中台本・保管庫・記事内動画）
                      </label>
                      <select
                        value={selectedVideoSourceKey}
                        onChange={(e) => {
                          const nextKey = e.target.value;
                          setSelectedVideoSourceKey(nextKey);
                          const matched = linkedVideoSources.find((s) => s.key === nextKey);
                          if (matched?.videoUrl && !manualVideoUrl.trim()) {
                            setManualVideoUrl(matched.videoUrl);
                          }
                        }}
                        className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      >
                        {linkedVideoSources.map((src) => (
                          <option key={src.key} value={src.key}>
                            {src.label}
                          </option>
                        ))}
                        <option value="manual_url">🔗 外部の動画URL・内容を直接指定する</option>
                      </select>
                    </div>

                    {activeLinkedVideoSource && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 space-y-1 max-h-32 overflow-y-auto">
                        <div className="font-bold text-slate-900">{activeLinkedVideoSource.title}</div>
                        {activeLinkedVideoSource.scriptOrOutline && (
                          <div className="whitespace-pre-wrap text-slate-600 leading-relaxed">
                            {activeLinkedVideoSource.scriptOrOutline.slice(0, 260)}
                            {activeLinkedVideoSource.scriptOrOutline.length > 260 ? '…' : ''}
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        公開動画URL（YouTube / Vimeo 等・任意）
                      </label>
                      <input
                        type="url"
                        value={manualVideoUrl}
                        onChange={(e) => setManualVideoUrl(e.target.value)}
                        placeholder={activeLinkedVideoSource?.videoUrl || 'https://www.youtube.com/watch?v=...'}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 font-mono focus:border-purple-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        SNS向けの補足・伝えたい一言（任意）
                      </label>
                      <textarea
                        rows={2}
                        value={manualVideoNotes}
                        onChange={(e) => setManualVideoNotes(e.target.value)}
                        placeholder="例: 本日公開した動画の見どころを2点紹介／来週の無料相談会にもつなげたい"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      />
                    </div>

                    {onCreateHpArticleFromVideo && (activeLinkedVideoSource || manualVideoUrl.trim()) && (
                      <button
                        type="button"
                        onClick={() =>
                          handleSendVideoToHpArticle(
                            activeLinkedVideoSource || {
                              key: 'manual_url',
                              sourceKind: 'current_draft',
                              label: '動画記事',
                              title: manualVideoNotes.trim().slice(0, 40) || '動画解説記事',
                              scriptOrOutline: manualVideoNotes.trim(),
                              videoUrl: manualVideoUrl.trim(),
                              campaignSlug: 'manual_video',
                            }
                          )
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-3 py-2 text-xs font-bold text-emerald-800 transition cursor-pointer"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>この動画をHP記事（自社メディア）に送る →</span>
                      </button>
                    )}
                  </div>
                )}

                {/* ⓪ テーマから自動収集 */}
                {inputSourceType === 'auto' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="rounded-xl bg-purple-50 border border-purple-200 p-2.5 text-[11px] text-purple-900 leading-relaxed">
                      テーマやタイトルを入れるだけで、AIが社内ナレッジ・自社記事・資料保管庫・商品情報から
                      関連する内容を自分で探して使います。元ネタを選ぶ必要はありません。
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        テーマ・タイトル（必須）
                      </label>
                      <input
                        type="text"
                        value={autoTheme}
                        onChange={(e) => setAutoTheme(e.target.value)}
                        placeholder="例: 人手不足の中小企業が最初にやる仕組み化"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        切り口・補足（任意）
                      </label>
                      <input
                        type="text"
                        value={autoAngle}
                        onChange={(e) => setAutoAngle(e.target.value)}
                        placeholder="例: 失敗しがちな点を中心に／導入事例を交えて"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                    {referencedSources.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-700">AIが前回参照した情報</p>
                        <div className="flex flex-wrap gap-1.5">
                          {referencedSources.map((ref) => (
                            <span
                              key={`${ref.kind}:${ref.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                            >
                              <span className="font-semibold text-purple-700">{RESEARCH_KIND_LABELS[ref.kind]}</span>
                              <span className="truncate max-w-[14rem]">{ref.title}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {referenceNote && <p className="text-[11px] text-amber-700 leading-relaxed">{referenceNote}</p>}
                  </div>
                )}

                {/* ① 社内ナレッジ */}
                {inputSourceType === 'knowledge' && (
                  <div className="space-y-2.5 pt-1">
                    {knowledgeItems.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                        <p className="font-semibold">社内ナレッジがまだ登録されていません。</p>
                        <p className="text-[11px]">
                          「管理 ＞ 社内ナレッジ」で登録するとここで選択できます。いまは「HP・URL」や「自由メモ」から作成できます。
                        </p>
                      </div>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            参照する社内ナレッジ（{knowledgeItems.length}件）
                          </label>
                          <select
                            value={selectedKnowledgeId}
                            onChange={(e) => setSelectedKnowledgeId(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          >
                            {knowledgeItems.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.title}
                              </option>
                            ))}
                          </select>
                        </div>
                        {selectedKnowledge && (
                          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600 max-h-28 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                            {selectedKnowledge.content}
                          </div>
                        )}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            どんな切り口で作るか（任意）
                          </label>
                          <input
                            type="text"
                            value={knowledgeAngleNote}
                            onChange={(e) => setKnowledgeAngleNote(e.target.value)}
                            placeholder="例: 経営者の悩み解決の視点で／具体例を交えて分かりやすく"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* ② ホームページ・URL */}
                {inputSourceType === 'website' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap gap-1.5">
                      {hpUrls.map((preset) => (
                        <button
                          key={preset.url}
                          type="button"
                          onClick={() => {
                            setWebsiteUrl(preset.url);
                            void fetchWebsiteContext(preset.url);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                            websiteUrl === preset.url
                              ? 'bg-purple-50 border-purple-300 text-purple-800'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={websiteUrl}
                        onChange={(e) => setWebsiteUrl(e.target.value)}
                        placeholder="https://corp.mstcorp.info/..."
                        className="flex-1 min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 font-mono focus:border-purple-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={fetchingUrl}
                        onClick={() => void fetchWebsiteContext()}
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 px-3 py-2 text-xs font-bold text-purple-800 transition cursor-pointer disabled:opacity-50"
                      >
                        {fetchingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                        <span>内容を取得</span>
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        読み込んだページ内容（そのまま編集・追記もOK）
                      </label>
                      <textarea
                        rows={4}
                        value={websiteExtractedText}
                        onChange={(e) => setWebsiteExtractedText(e.target.value)}
                        placeholder="「内容を取得」を押すとホームページの文章が読み込まれます（手動貼り付けも可）。未取得のまま下の生成ボタンを押しても自動で読み込みます。"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 focus:bg-white focus:border-purple-500 focus:outline-none leading-relaxed"
                      />
                    </div>
                  </div>
                )}

                {/* ③ 記事・登録資料 */}
                {inputSourceType === 'article_asset' && (
                  <div className="space-y-2 pt-1">
                    {articleRecords.length === 0 && assetRecords.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                        登録済みの記事や資料がありません。「社内ナレッジ」や「HP・URL」「自由メモ」をご利用ください。
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          参照する自社記事・保管庫資料
                        </label>
                        <select
                          value={selectedArticleOrAssetKey}
                          onChange={(e) => setSelectedArticleOrAssetKey(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                        >
                          {articleRecords.length > 0 && (
                            <optgroup label="自社メディア記事">
                              {articleRecords.map((art) => (
                                <option key={`article:${art.id}`} value={`article:${art.id}`}>
                                  📄 {art.title}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {assetRecords.length > 0 && (
                            <optgroup label="資料・成果物保管庫">
                              {assetRecords.map((asset) => (
                                <option key={`asset:${asset.id}`} value={`asset:${asset.id}`}>
                                  📁 {asset.title}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {/* ④ 自由メモ */}
                {inputSourceType === 'freeform' && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { key: 'insight', label: '日々の気づき' },
                        { key: 'case_study', label: '事例・実績' },
                        { key: 'faq', label: 'よくある質問' },
                        { key: 'announcement', label: 'お知らせ' },
                      ].map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setFreeformType(item.key as any)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            freeformType === item.key
                              ? 'border border-purple-300 bg-purple-50 text-purple-900'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={4}
                      value={freeformNotes}
                      onChange={(e) => setFreeformNotes(e.target.value)}
                      placeholder="伝えたいテーマ、顧客との会話で出た悩み、動画や投稿にしたい要点をそのまま入力してください…"
                      className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                    />
                  </div>
                )}
              </div>

              {/* 2. 出力設定（SNSモード vs 動画モード） */}
              {creationKind === 'sns' ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
                  <span className="text-xs font-bold text-slate-900 block">2. 出力するSNS・トーン</span>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {PLATFORMS.map((plat) => {
                      const isSelected = selectedPlatforms.includes(plat.id);
                      return (
                        <button
                          key={plat.id}
                          type="button"
                          onClick={() =>
                            setSelectedPlatforms((prev) => {
                              const next = prev.includes(plat.id)
                                ? prev.filter((p) => p !== plat.id)
                                : [...prev, plat.id];
                              if (next.length > 0 && !next.includes(previewTab)) {
                                setPreviewTab(plat.id === previewTab ? next[0] : plat.id);
                              } else if (!prev.includes(plat.id)) {
                                setPreviewTab(plat.id);
                              }
                              return next;
                            })
                          }
                          className={`px-2.5 py-2 rounded-xl border text-left transition cursor-pointer text-xs font-semibold ${
                            isSelected
                              ? 'border-purple-400 bg-purple-50 text-purple-900 ring-1 ring-purple-300'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <div className="truncate">{plat.name}</div>
                          <div className="text-[10px] opacity-75 font-normal">{plat.badge}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">文章のトーン</label>
                      <select
                        value={tone}
                        onChange={(e) => setTone(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      >
                        <option>プロフェッショナル・信頼感</option>
                        <option>共感・親しみやすい</option>
                        <option>実践的・論理的</option>
                        <option>情熱・変革</option>
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[11px] font-semibold text-slate-700">誘導先URL（任意）</label>
                        {officialHubLinks.length > 0 && (
                          <select
                            aria-label="集客導線・公式URLから選ぶ"
                            value=""
                            onChange={(e) => {
                              if (e.target.value) setDestinationUrl(e.target.value);
                            }}
                            className="max-w-[140px] rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600 focus:border-purple-500 focus:outline-none"
                          >
                            <option value="">公式URLから選ぶ…</option>
                            {dedupeOfficialLinks(officialHubLinks)
                              .filter((l) => !isSnsHubLink(l))
                              .map((l) => (
                                <option key={l.id} value={l.url}>
                                  {l.title}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          value={destinationUrl}
                          onChange={(e) => setDestinationUrl(e.target.value)}
                          placeholder="https://corp.mstcorp.info/diagnosis"
                          className="flex-1 min-w-0 rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 font-mono focus:border-purple-500 focus:outline-none"
                        />
                        {canonicalizeSnsUrl(destinationUrl) &&
                          !officialHubLinks.some((l) => canonicalizeSnsUrl(l.url) === canonicalizeSnsUrl(destinationUrl)) && (
                            <button
                              type="button"
                              onClick={() => void handleRegisterDestinationToOfficialHub()}
                              title="集客導線・公式URL一覧にも追加する"
                              className="shrink-0 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2 py-2 text-[10px] font-bold text-purple-800 transition cursor-pointer"
                            >
                              公式URLへ反映
                            </button>
                          )}
                      </div>
                    </div>
                  </div>

                  {/* 任意詳細（対象商品・ターゲット層）は折りたたみ */}
                  <div className="border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowOptionalSettings((v) => !v)}
                      className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer py-1"
                    >
                      <span>
                        任意設定（対象商品：{selectedProductId ? products.find((p) => p.id === selectedProductId)?.product_name : '指定なし'}）
                      </span>
                      {showOptionalSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>

                    {showOptionalSettings && (
                      <div className="mt-2 space-y-2.5 pt-2 border-t border-slate-100">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            対象商品（特定の商品を訴求したい場合のみ選択）
                          </label>
                          <select
                            value={selectedProductId}
                            onChange={(e) => setSelectedProductId(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          >
                            <option value="">指定なし（全社共通・汎用）</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.product_name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">ターゲット層（任意）</label>
                          <input
                            type="text"
                            value={targetAudience}
                            onChange={(e) => setTargetAudience(e.target.value)}
                            placeholder="例: 中小企業経営者、介護事業所の責任者"
                            className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={aiGenerating || selectedPlatforms.length === 0}
                    onClick={() => void handleGeneratePostDrafts()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 px-4 text-xs shadow-xs disabled:opacity-50 transition cursor-pointer"
                  >
                    {aiGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    <span>{aiGenerating ? 'AIが投稿案を作成中…' : '✨ 選んだ情報から投稿案を一括作成'}</span>
                  </button>
                  {selectedPlatforms.length === 0 && (
                    <p className="text-[11px] text-amber-700">※ 出力するSNSを1つ以上選択すると作成できます。</p>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Film className="h-4 w-4 text-purple-600" />
                    <span>2. 動画の形式・制作スタイル</span>
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {VIDEO_FORMATS.map((fmt) => {
                      const isSelected = selectedVideoFormats.includes(fmt.id);
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() =>
                            setSelectedVideoFormats((prev) =>
                              prev.includes(fmt.id) ? prev.filter((id) => id !== fmt.id) : [...prev, fmt.id]
                            )
                          }
                          className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer text-xs font-semibold ${
                            isSelected
                              ? 'border-purple-400 bg-purple-50 text-purple-900 ring-1 ring-purple-300'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <div className="truncate">{fmt.name}</div>
                          <div className="text-[10px] opacity-75 font-normal">{fmt.badge}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">話し方・トーン</label>
                      <select
                        value={videoTone}
                        onChange={(e) => setVideoTone(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      >
                        <option>語りかけ・分かりやすく親しみやすい</option>
                        <option>結論ファースト・論理的</option>
                        <option>課題に鋭く切り込む・フック重視</option>
                        <option>丁寧で落ち着いた信頼感</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">動画の作成方法・出演イメージ</label>
                      <select
                        value={videoSpeakerStyle}
                        onChange={(e) => setVideoSpeakerStyle(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                      >
                        <option>AI動画生成ツールで一発作成（9:16・ナレーション＋テロップ＋映像）</option>
                        <option>アバター解説AI（HeyGen / Synthesia等で顔出し代行）</option>
                        <option>スライド・図解＋AI音声ナレーション（Vrew / NoLang等）</option>
                        <option>社長・担当者が1人でカメラに向かって話す</option>
                        <option>画面収録・デモを見せながら紹介</option>
                      </select>
                    </div>
                  </div>

                  {/* 任意詳細（対象商品・ターゲット層）は折りたたみ */}
                  <div className="border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowOptionalSettings((v) => !v)}
                      className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer py-1"
                    >
                      <span>
                        任意設定（対象商品：{selectedProductId ? products.find((p) => p.id === selectedProductId)?.product_name : '指定なし'}）
                      </span>
                      {showOptionalSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>

                    {showOptionalSettings && (
                      <div className="mt-2 space-y-2.5 pt-2 border-t border-slate-100">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            対象商品（特定の商品を訴求したい場合のみ選択）
                          </label>
                          <select
                            value={selectedProductId}
                            onChange={(e) => setSelectedProductId(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          >
                            <option value="">指定なし（全社共通・汎用）</option>
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.product_name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">ターゲット層（任意）</label>
                          <input
                            type="text"
                            value={targetAudience}
                            onChange={(e) => setTargetAudience(e.target.value)}
                            placeholder="例: 中小企業経営者、介護事業所の責任者"
                            className="w-full rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ⚡ 1分縦型動画ルーティン一括作成 */}
                  <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3 space-y-2">
                    <div className="text-[11px] font-bold text-purple-900 flex items-center gap-1.5">
                      <Zap className="h-3.5 w-3.5 text-purple-600" />
                      <span>2〜3日に1本の1分縦型動画ルーティン（おすすめ）</span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      テーマ未入力のままでも戦略と社内ナレッジから「動画生成AI用の一発プロンプト」「60秒台本」「連動SNS投稿」「次回ネタ5本」を一括作成します。
                    </p>
                    <button
                      type="button"
                      disabled={aiGenerating}
                      onClick={() => void handleRunVerticalShortRoutine()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold py-2.5 px-4 text-xs shadow-xs disabled:opacity-50 transition cursor-pointer"
                    >
                      {aiGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                      <span>{aiGenerating ? '一括作成中…' : '⚡ 1分縦型ルーティン（AI動画台本＋連動SNS投稿）を一括作成'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={aiGenerating || selectedVideoFormats.length === 0}
                    onClick={() => void handleGenerateVideoDrafts()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-bold py-2.5 px-4 text-xs shadow-2xs disabled:opacity-50 transition cursor-pointer"
                  >
                    {aiGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lightbulb className="h-4 w-4" />}
                    <span>{aiGenerating ? 'AIが動画構成・アイデアを作成中…' : '🎬 選んだ形式だけで個別に構成・アイデアを作成'}</span>
                  </button>
                  {selectedVideoFormats.length === 0 && (
                    <p className="text-[11px] text-amber-700">※ 動画の形式を1つ以上選択すると作成できます。</p>
                  )}
                </div>
              )}
            </div>

            {/* 右側 (7カラム): SNSエディタ または 動画構成案・台本エディタ */}
            {creationKind === 'sns' ? (
              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
                    {(() => {
                      const visiblePreviewPlatforms = PLATFORMS.filter(
                        (p) =>
                          selectedPlatforms.includes(p.id) ||
                          Boolean(candidates[p.id]?.text?.trim()) ||
                          (selectedPlatforms.length === 0 && p.id === previewTab),
                      );
                      return visiblePreviewPlatforms.map((p) => {
                        const isActive = previewTab === p.id;
                        const hasText = Boolean(candidates[p.id]?.text?.trim());
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setPreviewTab(p.id)}
                            className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                              isActive
                                ? 'bg-white text-slate-900 shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <span>{p.name}</span>
                            {hasText && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                          </button>
                        );
                      });
                    })()}
                  </div>

                  <span
                    className={`text-xs font-mono font-semibold ${
                      isOverLimit ? 'text-rose-600' : 'text-slate-500'
                    }`}
                  >
                    {currentCharCount}
                    {activePlatformConfig?.maxChars ? ` / ${activePlatformConfig.maxChars}字` : '字'}
                  </span>
                </div>

                {/* 本文手動エディタ（最初から入力可能） */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-900">
                      {activePlatformConfig?.name} 投稿本文（直接編集・手動入力OK）
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(activeDraft.text);
                        setCopiedKey(`body_${previewTab}`);
                        setTimeout(() => setCopiedKey(null), 2000);
                      }}
                      disabled={!activeDraft.text.trim()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition cursor-pointer disabled:opacity-40"
                    >
                      {copiedKey === `body_${previewTab}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      <span>本文のみコピー</span>
                    </button>
                  </div>
                  <textarea
                    rows={10}
                    value={activeDraft.text}
                    onChange={(e) => updateActiveDraft({ text: e.target.value })}
                    placeholder={`ここに ${activePlatformConfig?.name || ''} 向けの投稿文を手入力するか、左側の「✨ 投稿案を一括作成」で下書きを生成してください。`}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3.5 text-sm text-slate-900 leading-relaxed focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">ハッシュタグ</label>
                    <input
                      type="text"
                      value={activeDraft.hashtags}
                      onChange={(e) => updateActiveDraft({ hashtags: e.target.value })}
                      placeholder="#業務改善 #仕組み化 #経営"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 font-mono focus:bg-white focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">誘導リンク（UTM付き）</label>
                    <input
                      type="text"
                      value={activeDraft.trackingLink}
                      onChange={(e) => updateActiveDraft({ trackingLink: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 font-mono focus:bg-white focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </div>

                {activeDraft.imagePrompt && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">添える画像イメージ案: </span>
                    <span>{activeDraft.imagePrompt}</span>
                  </div>
                )}

                {/* AIワンクリックブラッシュアップバー */}
                <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-purple-900 mr-1 flex items-center gap-1">
                      <Wand2 className="h-3.5 w-3.5 text-purple-600" />
                      <span>AI手直し:</span>
                    </span>
                    {['もう少し短くスッキリ', '親しみやすいトーンに', '具体例・数字の視点を足す'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={aiRefining || !activeDraft.text.trim()}
                        onClick={() => void handleAiRefineCurrent(preset)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-purple-200 hover:bg-purple-100 text-[11px] font-semibold text-purple-800 transition cursor-pointer disabled:opacity-40"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={refineInstruction}
                      onChange={(e) => setRefineInstruction(e.target.value)}
                      placeholder="自由指示（例: 冒頭1行目をもっと目を引く問いかけに変えて）"
                      className="flex-1 rounded-lg border border-purple-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={aiRefining || !activeDraft.text.trim() || !refineInstruction.trim()}
                      onClick={() => void handleAiRefineCurrent()}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40"
                    >
                      {aiRefining ? '修正中…' : 'AIで書き直す'}
                    </button>
                  </div>
                </div>

                {/* 出力アクション */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {!activeDraft.text.trim() && (
                    <p className="text-[11px] text-slate-500">
                      ※ 投稿本文を入力またはAI生成すると、コピー・保管庫への保存・HP記事展開・SNS画面起動が使えます。
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeDraft.text.trim()}
                        onClick={handleCopyFullPost}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-800 transition cursor-pointer disabled:opacity-40"
                      >
                        {copiedKey === `full_${previewTab}` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-slate-500" />}
                        <span>{copiedKey === `full_${previewTab}` ? 'コピー済み' : '全文（本文＋タグ＋URL）をコピー'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={!activeDraft.text.trim() || savingId === previewTab}
                        onClick={() => void handleSaveToLibrary(previewTab)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        <span>{savingId === previewTab ? '保存中…' : '保管庫に保存'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeDraft.text.trim()}
                        onClick={handleSendSnsToHpArticle}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                        title="このSNS投稿の要点を核にして、自社メディアのボリューム記事を作成します"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>HP長文記事へ展開</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={!activeDraft.text.trim()}
                        onClick={handleOpenPlatformIntent}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 shadow-2xs transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>
                          {previewTab === 'instagram'
                            ? 'コピーしてInstagramを開く'
                            : previewTab === 'youtube'
                            ? 'コピーしてYouTubeを開く'
                            : `${activePlatformConfig?.name} の投稿画面を開く`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
                    {VIDEO_FORMATS.map((fmt) => {
                      const isActive = videoPreviewTab === fmt.id;
                      const hasContent = Boolean(videoDrafts[fmt.id]?.scriptBody?.trim() || videoDrafts[fmt.id]?.titleHook?.trim());
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setVideoPreviewTab(fmt.id)}
                          className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                            isActive
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>{fmt.name}</span>
                          {hasContent && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                        </button>
                      );
                    })}
                  </div>

                  <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {videoCharCount}字
                      {videoPreviewTab !== 'idea_list' && estimatedMinutes > 0 ? `（話し言葉目安 約${estimatedMinutes}分）` : ''}
                    </span>
                  </span>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-900 mb-1">
                      {videoPreviewTab === 'idea_list' ? '企画テーマ・シリーズ見出し' : '動画タイトル案 ／ 冒頭3秒のフック'}
                    </label>
                    <input
                      type="text"
                      value={activeVideoDraft.titleHook}
                      onChange={(e) => updateActiveVideoDraft({ titleHook: e.target.value })}
                      placeholder={
                        videoPreviewTab === 'idea_list'
                          ? '例: 社長が現場から抜けるための仕組み化ショート動画シリーズ'
                          : '例: 「社長が忙しすぎる会社に共通する3つの落とし穴」'
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none"
                    />
                  </div>

                  {/* 動画生成AI用 一発作成プロンプト（short_video / youtube_explainer / sales_promo） */}
                  {videoPreviewTab !== 'idea_list' && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-bold text-indigo-950 block">
                            🤖 動画作成AIへそのまま投げる一発プロンプト（Vrew / NoLang / HeyGen / Sora 等）
                          </span>
                          <span className="text-[11px] text-indigo-700">
                            これをコピーして動画生成AIに貼り付けるだけで、縦型・テロップ・音声入りの動画を作れます
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(activeVideoDraft.aiVideoPrompt || '');
                            setCopiedKey(`ai_video_prompt_${videoPreviewTab}`);
                            setTimeout(() => setCopiedKey(null), 2000);
                          }}
                          disabled={!activeVideoDraft.aiVideoPrompt?.trim()}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 px-3 py-1.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-40"
                        >
                          {copiedKey === `ai_video_prompt_${videoPreviewTab}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedKey === `ai_video_prompt_${videoPreviewTab}` ? 'コピー済み' : 'AIプロンプトをコピー'}</span>
                        </button>
                      </div>
                      <textarea
                        rows={7}
                        value={activeVideoDraft.aiVideoPrompt || ''}
                        onChange={(e) => updateActiveVideoDraft({ aiVideoPrompt: e.target.value })}
                        placeholder="【仕様】縦型9:16・60秒…（左の「⚡ 1分縦型ルーティン」または「構成・アイデアを作成」を押すと、動画AIが一発で作れるプロンプトがここに出ます）"
                        className="w-full rounded-xl border border-indigo-200 bg-white p-3 text-xs text-slate-900 leading-relaxed focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  )}

                  {/* ネタ一覧から1クリックで1分縦型AI台本＋SNS投稿を作成するカード群 */}
                  {videoPreviewTab === 'idea_list' && (() => {
                    const ideaCards =
                      activeVideoDraft.ideas && activeVideoDraft.ideas.length > 0
                        ? activeVideoDraft.ideas
                        : parseVideoIdeasFromText(activeVideoDraft.scriptBody);
                    if (ideaCards.length === 0) return null;
                    return (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                        <div className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                          <Zap className="h-3.5 w-3.5 text-emerald-600" />
                          <span>気になったネタから1クリックで1分縦型AI台本＋SNS投稿を作成</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {ideaCards.map((idea, idx) => (
                            <div
                              key={`${idea.title}-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white p-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold text-slate-900">
                                  案{idx + 1}. {idea.title}
                                </div>
                                {(idea.hook || idea.pain) && (
                                  <div className="text-[11px] text-slate-600 truncate">
                                    {[idea.hook, idea.pain].filter(Boolean).join(' / ')}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={aiGenerating}
                                onClick={() => void handleRunVerticalShortRoutine(idea)}
                                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 px-2.5 py-1.5 text-[11px] font-bold transition cursor-pointer disabled:opacity-40"
                              >
                                <Zap className="h-3 w-3" />
                                <span>このネタで1分動画＋SNS作成</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-900">
                        {activeVideoConfig?.name} 本文（直接入力・手動調整OK）
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(activeVideoDraft.scriptBody);
                          setCopiedKey(`video_body_${videoPreviewTab}`);
                          setTimeout(() => setCopiedKey(null), 2000);
                        }}
                        disabled={!activeVideoDraft.scriptBody.trim()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition cursor-pointer disabled:opacity-40"
                      >
                        {copiedKey === `video_body_${videoPreviewTab}` ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>構成・台本のみコピー</span>
                      </button>
                    </div>
                    <textarea
                      rows={9}
                      value={activeVideoDraft.scriptBody}
                      onChange={(e) => updateActiveVideoDraft({ scriptBody: e.target.value })}
                      placeholder={`ここに${activeVideoConfig?.name || '動画構成案'}を直接入力するか、左側の「⚡ 1分縦型ルーティン」または「🎬 構成・アイデアを作成」を押してください。`}
                      className="w-full rounded-xl border border-slate-300 bg-white p-3.5 text-sm text-slate-900 leading-relaxed focus:border-purple-500 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        映像・テロップ・サムネイル案メモ
                      </label>
                      <textarea
                        rows={2}
                        value={activeVideoDraft.visualNotes}
                        onChange={(e) => updateActiveVideoDraft({ visualNotes: e.target.value })}
                        placeholder="例: 白板で図解しながら撮影／冒頭に大きく赤文字でテロップ表示"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        締めの誘導セリフ（CTA）
                      </label>
                      <textarea
                        rows={2}
                        value={activeVideoDraft.ctaLine}
                        onChange={(e) => updateActiveVideoDraft({ ctaLine: e.target.value })}
                        placeholder="例: 「3分で会社の課題がわかる無料診断は概要欄のリンクからどうぞ！」"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* SNS投稿キャプション & サムネイル画像AI指示文 */}
                <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3 space-y-3">
                  <p className="text-[11px] font-bold text-blue-800">投稿・画像・HP連携セット</p>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-600">SNS投稿キャプション（動画に添えるテキスト）</label>
                      <button
                        type="button"
                        onClick={() => { navigator.clipboard.writeText(activeVideoDraft.captionText || ''); setCopiedKey('video_caption'); setTimeout(() => setCopiedKey(null), 2000); }}
                        disabled={!activeVideoDraft.captionText?.trim()}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-[11px] text-slate-600 font-semibold transition disabled:opacity-40"
                      >
                        {copiedKey === 'video_caption' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        コピー
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={activeVideoDraft.captionText || ''}
                      onChange={(e) => updateActiveVideoDraft({ captionText: e.target.value })}
                      placeholder="例: 社長が全部やる会社に共通する落とし穴3つ📌 仕組み化で残業ゼロになった事例を公開中。#業務改善 #中小企業経営"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-600">サムネイル画像AI指示文（ChatGPT / Midjourneyへ貼り付け）</label>
                      <button
                        type="button"
                        onClick={() => { navigator.clipboard.writeText(activeVideoDraft.imagePrompt || ''); setCopiedKey('video_imgprompt'); setTimeout(() => setCopiedKey(null), 2000); }}
                        disabled={!activeVideoDraft.imagePrompt?.trim()}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-[11px] text-slate-600 font-semibold transition disabled:opacity-40"
                      >
                        {copiedKey === 'video_imgprompt' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        コピー
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={activeVideoDraft.imagePrompt || ''}
                      onChange={(e) => updateActiveVideoDraft({ imagePrompt: e.target.value })}
                      placeholder="例: A clean professional thumbnail with bold red text saying '社長が知らない落とし穴3つ', blue gradient background, Japanese business style"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      完成・公開した動画のURL（YouTube / Vimeo / MP4・任意）
                    </label>
                    <input
                      type="url"
                      value={activeVideoDraft.videoUrl || ''}
                      onChange={(e) => updateActiveVideoDraft({ videoUrl: e.target.value })}
                      placeholder="https://www.youtube.com/watch?v=...（生成した動画をアップロード後に貼ると、SNS投稿やHP記事へそのまま埋め込めます）"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 font-mono focus:border-blue-400 focus:outline-none"
                    />
                  </div>
                </div>

                {/* 動画向けAIブラッシュアップバー */}
                <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-purple-900 mr-1 flex items-center gap-1">
                      <Wand2 className="h-3.5 w-3.5 text-purple-600" />
                      <span>AI手直し:</span>
                    </span>
                    {[
                      '冒頭3秒のフックを強く',
                      'もっと短く（30秒版）',
                      'そのまま読める話し言葉・セリフ調に',
                      '別切り口で企画を5本追加',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={aiRefining || (!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim())}
                        onClick={() => void handleAiRefineVideo(preset)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-purple-200 hover:bg-purple-100 text-[11px] font-semibold text-purple-800 transition cursor-pointer disabled:opacity-40"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={videoRefineInstruction}
                      onChange={(e) => setVideoRefineInstruction(e.target.value)}
                      placeholder="自由指示（例: 介護事業所の施設長向けに具体例を書き換えて）"
                      className="flex-1 rounded-lg border border-purple-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        aiRefining ||
                        (!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim()) ||
                        !videoRefineInstruction.trim()
                      }
                      onClick={() => void handleAiRefineVideo()}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40"
                    >
                      {aiRefining ? '修正中…' : 'AIで書き直す'}
                    </button>
                  </div>
                </div>

                {/* 動画構成アクション */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim() && (
                    <p className="text-[11px] text-slate-500">
                      ※ タイトル・台本を入力またはAI生成すると、台本コピー・保存・HP記事や連動SNS投稿への展開が使えます。
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim()}
                        onClick={handleCopyVideoDraft}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 transition cursor-pointer disabled:opacity-40"
                      >
                        {copiedKey === `video_${videoPreviewTab}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-slate-500" />
                        )}
                        <span>{copiedKey === `video_${videoPreviewTab}` ? 'コピー済み' : '台本一括コピー'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={
                          (!activeVideoDraft.scriptBody.trim() && !activeVideoDraft.titleHook.trim()) ||
                          savingVideoFormat === videoPreviewTab
                        }
                        onClick={() => void handleSaveVideoToLibrary()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        <span>{savingVideoFormat === videoPreviewTab ? '保存中…' : '保管庫に保存'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          aiGenerating ||
                          (!activeVideoDraft.scriptBody.trim() &&
                            !activeVideoDraft.titleHook.trim() &&
                            !activeVideoDraft.videoUrl?.trim())
                        }
                        onClick={() => handleSendVideoToHpArticle()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-40"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>この動画でHP記事を作成 →</span>
                      </button>

                      <button
                        type="button"
                        disabled={
                          aiGenerating ||
                          (!activeVideoDraft.scriptBody.trim() &&
                            !activeVideoDraft.titleHook.trim() &&
                            !activeVideoDraft.videoUrl?.trim())
                        }
                        onClick={handleCreateSnsFromActiveVideo}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 shadow-2xs transition cursor-pointer disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{Object.keys(candidates).length > 0 ? '連動SNS投稿を再作成' : '連動SNS投稿を作成'}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── モード2: 営業DMテンプレート（作成・AI調整・保管） ── */}
      {studioMode === 'dm_templates' && (
        <SocialDmSalesStudio mode="all" onNavigateTab={onNavigateTab} />
      )}
    </div>
  );
};
