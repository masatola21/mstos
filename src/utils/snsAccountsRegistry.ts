import { getSupabase, getSessionUserFast } from '../lib/supabaseClient';
import type { MarketingAsset } from '../services/marketingAssetService';
import type { VideoToArticleDraftPayload } from './videoSocialLink';
import { decodeHtmlEntities } from './htmlEntityDecoder';
import { isAutoBioSavedAsLatestPost, isGenericSnsLoginText } from './snsFeedExtractor';

export type SnsPlatformId =
  | 'threads'
  | 'instagram'
  | 'x'
  | 'facebook'
  | 'linkedin'
  | 'youtube'
  | 'note'
  | 'tiktok'
  | 'other';

export type SnsAccountStatus = 'active' | 'preparing' | 'paused';

export interface SnsRecentPostItem {
  title: string;
  url: string;
  publishedAt?: string;
  excerpt?: string;
}

export interface SnsAccountProfile {
  id: string;
  platform: SnsPlatformId;
  label: string;
  accountName: string;
  url: string;
  status: SnsAccountStatus;
  followerCount: string;
  postingCadence: string;
  lastPostedAt: string;
  latestPostUrl: string;
  /** 取得または記録された一番最近の投稿タイトル */
  latestPostTitle?: string;
  /** 取得または記録された一番最近の投稿本文・抜粋 */
  latestPostExcerpt?: string;
  /** 取得または記録された一番最近の投稿日時 */
  latestPostDate?: string;
  /** 直近の投稿リスト（最大5件） */
  recentPosts?: SnsRecentPostItem[];
  /** このSNSでの発信テーマ・トーン・キャラ方針（AI作成時の材料） */
  themeDirection: string;
  /** 最近の投稿内容・反応メモ・一次情報（AI作成時の材料） */
  recentInsightsMemo: string;
  /** 公開URLから取得したタイトル・チャンネル名 */
  fetchedTitle?: string;
  /** 公開URLから取得した最新投稿・概要 */
  fetchedSummary?: string;
  /** 公開URL取得日時 (ISO) */
  fetchedAt?: string;
  /** 集客導線・公式URLハブ側の対応リンクID */
  linkedOfficialLinkId?: string;
  updatedAt: string;
}

export const SNS_REGISTRY_RECORD_ID = 'mst_sns_accounts_registry';
export const SNS_REGISTRY_RECORD_TYPE = 'social_account_hub';
export const SNS_REGISTRY_STORAGE_KEY = 'mst_sns_accounts_registry';
export const SNS_ACCOUNTS_UPDATED_EVENT = 'mst:sns-accounts-updated';

export const SNS_PLATFORM_LABELS: Record<SnsPlatformId, string> = {
  threads: 'Threads',
  instagram: 'Instagram',
  x: 'X (旧Twitter)',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  note: 'note',
  tiktok: 'TikTok',
  other: 'その他SNS・メディア',
};

export const SNS_STATUS_LABELS: Record<SnsAccountStatus, string> = {
  active: '運用中',
  preparing: '準備中',
  paused: '休止中',
};

export const STUDIO_PLATFORMS_SET = new Set([
  'threads',
  'facebook',
  'linkedin',
  'instagram',
  'x',
  'youtube',
]);

export const DEFAULT_SNS_ACCOUNTS: SnsAccountProfile[] = [
  {
    id: 'sns_threads',
    platform: 'threads',
    label: 'Threads',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '週2〜3回',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_instagram',
    platform: 'instagram',
    label: 'Instagram',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '週2〜3回',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_x',
    platform: 'x',
    label: 'X (旧Twitter)',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '平日毎日',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_facebook',
    platform: 'facebook',
    label: 'Facebook',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '週1〜2回',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_linkedin',
    platform: 'linkedin',
    label: 'LinkedIn',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '週1〜2回',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_youtube',
    platform: 'youtube',
    label: 'YouTube',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '週1本',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
  {
    id: 'sns_note',
    platform: 'note',
    label: 'note',
    accountName: '',
    url: '',
    status: 'preparing',
    followerCount: '',
    postingCadence: '月2〜4本',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: '',
  },
];

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeSnsUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^javascript:|^data:|^vbscript:/i.test(trimmed)) return '';
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return isSafeExternalHttpUrl(candidate) ? candidate : '';
}

export function createEmptySnsAccount(platform: SnsPlatformId = 'other'): SnsAccountProfile {
  return {
    id: `sns_${platform}_${Date.now().toString(36)}`,
    platform,
    label: SNS_PLATFORM_LABELS[platform] || 'SNS',
    accountName: '',
    url: '',
    status: 'active',
    followerCount: '',
    postingCadence: '',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: new Date().toISOString(),
  };
}

export function safeDecodeDisplayUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

export function countAccountDirectStocks(account: SnsAccountProfile): number {
  const recentCount = Array.isArray(account.recentPosts) ? account.recentPosts.length : 0;
  if (recentCount > 0) return recentCount;
  if (account.latestPostTitle?.trim() || account.latestPostExcerpt?.trim()) return 1;
  if (account.recentInsightsMemo.trim()) return 1;
  return 0;
}

function sanitizeAccount(raw: any): SnsAccountProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const platform: SnsPlatformId =
    raw.platform && raw.platform in SNS_PLATFORM_LABELS ? raw.platform : 'other';
  const status: SnsAccountStatus =
    raw.status === 'active' || raw.status === 'preparing' || raw.status === 'paused'
      ? raw.status
      : 'preparing';

  const dropMistakenBioPost = isAutoBioSavedAsLatestPost(raw);
  const rawFetchedTitle = raw.fetchedTitle ? decodeHtmlEntities(String(raw.fetchedTitle)) : undefined;
  const rawFetchedSummary = raw.fetchedSummary ? decodeHtmlEntities(String(raw.fetchedSummary)) : undefined;
  const cleanFetchedTitle = rawFetchedTitle && !isGenericSnsLoginText(rawFetchedTitle) ? rawFetchedTitle : undefined;
  const cleanFetchedSummary = rawFetchedSummary && !isGenericSnsLoginText(rawFetchedSummary) ? rawFetchedSummary : undefined;

  const recentPosts: SnsRecentPostItem[] | undefined =
    !dropMistakenBioPost && Array.isArray(raw.recentPosts)
      ? raw.recentPosts
          .filter(
            (p: any) =>
              p &&
              typeof p === 'object' &&
              (p.title || p.excerpt || p.url) &&
              !isGenericSnsLoginText(p.title) &&
              !isGenericSnsLoginText(p.excerpt)
          )
          .slice(0, 5)
          .map((p: any) => ({
            title: decodeHtmlEntities(String(p.title || '')).trim(),
            url: normalizeSnsUrl(String(p.url || '')),
            publishedAt: p.publishedAt ? String(p.publishedAt).trim() : undefined,
            excerpt: p.excerpt ? decodeHtmlEntities(String(p.excerpt)).trim() : undefined,
          }))
      : undefined;

  return {
    id: String(raw.id || `sns_${platform}_${Math.random().toString(36).slice(2, 7)}`),
    platform,
    label: decodeHtmlEntities(String(raw.label || SNS_PLATFORM_LABELS[platform] || 'SNS')),
    accountName: decodeHtmlEntities(String(raw.accountName || '')),
    url: normalizeSnsUrl(String(raw.url || '')),
    status,
    followerCount: String(raw.followerCount || ''),
    postingCadence: String(raw.postingCadence || ''),
    lastPostedAt: String(raw.lastPostedAt || ''),
    latestPostUrl: dropMistakenBioPost ? '' : normalizeSnsUrl(String(raw.latestPostUrl || '')),
    latestPostTitle:
      !dropMistakenBioPost && raw.latestPostTitle
        ? decodeHtmlEntities(String(raw.latestPostTitle))
        : undefined,
    latestPostExcerpt:
      !dropMistakenBioPost && raw.latestPostExcerpt
        ? decodeHtmlEntities(String(raw.latestPostExcerpt))
        : undefined,
    latestPostDate:
      !dropMistakenBioPost && raw.latestPostDate ? String(raw.latestPostDate) : undefined,
    recentPosts: recentPosts && recentPosts.length > 0 ? recentPosts : undefined,
    themeDirection: String(raw.themeDirection || ''),
    recentInsightsMemo: String(raw.recentInsightsMemo || ''),
    fetchedTitle: cleanFetchedTitle,
    fetchedSummary: cleanFetchedSummary,
    fetchedAt: raw.fetchedAt ? String(raw.fetchedAt) : undefined,
    linkedOfficialLinkId: raw.linkedOfficialLinkId ? String(raw.linkedOfficialLinkId) : undefined,
    updatedAt: String(raw.updatedAt || ''),
  };
}

export function mergeSnsAccountsWithDefaults(saved: unknown): SnsAccountProfile[] {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_SNS_ACCOUNTS.map((item) => ({ ...item }));
  }

  const parsedList = saved
    .map(sanitizeAccount)
    .filter((item): item is SnsAccountProfile => item !== null);

  if (parsedList.length === 0) {
    return DEFAULT_SNS_ACCOUNTS.map((item) => ({ ...item }));
  }

  const existingIds = new Set(parsedList.map((a) => a.id));
  const missingDefaults = DEFAULT_SNS_ACCOUNTS.filter((def) => !existingIds.has(def.id)).map((d) => ({ ...d }));
  return [...parsedList, ...missingDefaults];
}

export function isSnsAccountConfigured(account: SnsAccountProfile): boolean {
  return Boolean(
    account.url.trim() ||
      account.accountName.trim() ||
      account.themeDirection.trim() ||
      account.recentInsightsMemo.trim() ||
      account.latestPostTitle?.trim() ||
      account.latestPostExcerpt?.trim() ||
      account.fetchedSummary?.trim()
  );
}

/**
 * OS内（資料・成果物保管庫）に保存された媒体別の投稿・素材件数を集計する
 */
export function countSavedAssetsByPlatform(
  assets: MarketingAsset[]
): Record<SnsPlatformId, { count: number; latestUpdatedAt: string | null }> {
  const result: Record<SnsPlatformId, { count: number; latestUpdatedAt: string | null }> = {
    threads: { count: 0, latestUpdatedAt: null },
    instagram: { count: 0, latestUpdatedAt: null },
    x: { count: 0, latestUpdatedAt: null },
    facebook: { count: 0, latestUpdatedAt: null },
    linkedin: { count: 0, latestUpdatedAt: null },
    youtube: { count: 0, latestUpdatedAt: null },
    note: { count: 0, latestUpdatedAt: null },
    tiktok: { count: 0, latestUpdatedAt: null },
    other: { count: 0, latestUpdatedAt: null },
  };

  const matchers: Array<{ id: SnsPlatformId; patterns: RegExp[] }> = [
    { id: 'threads', patterns: [/【threads】/i, /プラットフォーム】:\s*threads/i, /threads/i] },
    { id: 'instagram', patterns: [/【instagram】/i, /プラットフォーム】:\s*instagram/i, /instagram/i] },
    { id: 'x', patterns: [/【x\s*(\(旧twitter\))?】/i, /プラットフォーム】:\s*x/i, /twitter/i] },
    { id: 'facebook', patterns: [/【facebook】/i, /プラットフォーム】:\s*facebook/i, /facebook/i] },
    { id: 'linkedin', patterns: [/【linkedin】/i, /プラットフォーム】:\s*linkedin/i, /linkedin/i] },
    { id: 'youtube', patterns: [/【youtube】/i, /プラットフォーム】:\s*youtube/i, /youtube/i] },
    { id: 'note', patterns: [/【note】/i, /note\.com/i] },
    { id: 'tiktok', patterns: [/【tiktok】/i, /tiktok/i] },
  ];

  for (const asset of assets) {
    const haystack = `${asset.title || ''}\n${asset.notes || ''}\n${asset.external_url || ''}`;
    for (const m of matchers) {
      if (m.patterns.some((re) => re.test(haystack))) {
        const entry = result[m.id];
        entry.count += 1;
        if (!entry.latestUpdatedAt || String(asset.updated_at) > entry.latestUpdatedAt) {
          entry.latestUpdatedAt = asset.updated_at;
        }
      }
    }
  }

  return result;
}

export function resolveLatestPostDisplay(account: SnsAccountProfile): SnsRecentPostItem | null {
  if (account.latestPostTitle?.trim() || account.latestPostExcerpt?.trim() || account.latestPostUrl.trim()) {
    return {
      title: account.latestPostTitle?.trim() || account.fetchedTitle?.trim() || `${account.label}の直近投稿`,
      url: account.latestPostUrl.trim() || account.url.trim(),
      publishedAt: account.latestPostDate?.trim() || account.lastPostedAt.trim() || undefined,
      excerpt: account.latestPostExcerpt?.trim() || undefined,
    };
  }
  if (account.recentPosts && account.recentPosts.length > 0) {
    return account.recentPosts[0];
  }
  return null;
}

export function isAutoFetchableSnsPlatform(platform: SnsPlatformId): boolean {
  return platform === 'youtube' || platform === 'note';
}

export function hasUsableSnsMaterial(account: SnsAccountProfile): boolean {
  const hasPost = Boolean(
    account.latestPostTitle?.trim() ||
      account.latestPostExcerpt?.trim() ||
      (account.recentPosts && account.recentPosts.some((p) => Boolean(p.title?.trim() || p.excerpt?.trim())))
  );
  const hasMemo = Boolean(account.recentInsightsMemo.trim() || account.themeDirection.trim());
  const hasSummary = Boolean(
    account.fetchedSummary?.trim() &&
      !/^アカウント:\s*$/m.test(account.fetchedSummary.trim())
  );
  return hasPost || hasMemo || hasSummary;
}

export function isEligibleForArticleMaterialSelect(account: SnsAccountProfile): boolean {
  if (hasUsableSnsMaterial(account)) return true;
  // YouTube・note は公式RSSで確実に最新投稿を自動取得できるため、URL登録済みであれば候補に残す
  return isAutoFetchableSnsPlatform(account.platform) && isSafeExternalHttpUrl(account.url);
}

/**
 * 登録済みSNSアカウントの状況を「記事作成・SNS投稿作成の材料」テキストへ整形する
 */
export function formatSnsAccountAsMaterialText(
  account: SnsAccountProfile,
  selectedPost?: SnsRecentPostItem | null
): string {
  const displayName = account.accountName.trim()
    ? `${account.label}（${account.accountName.trim()}）`
    : account.label;

  const metaParts = [
    `状況: ${SNS_STATUS_LABELS[account.status]}`,
    account.followerCount.trim() ? `フォロワー・登録者: ${account.followerCount.trim()}` : '',
    account.postingCadence.trim() ? `投稿頻度: ${account.postingCadence.trim()}` : '',
    account.lastPostedAt.trim() ? `最終更新日: ${account.lastPostedAt.trim()}` : '',
  ].filter(Boolean);

  const focusPost = selectedPost || resolveLatestPostDisplay(account);
  const focusPostLines = focusPost
    ? [
        '【一番最近の投稿・注目投稿】',
        focusPost.title ? `タイトル/見出し: ${focusPost.title}` : '',
        focusPost.publishedAt ? `投稿日: ${focusPost.publishedAt}` : '',
        focusPost.url ? `投稿URL: ${focusPost.url}` : '',
        focusPost.excerpt ? `内容・概要:\n${focusPost.excerpt}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const extraRecentPosts = (account.recentPosts || [])
    .filter((p) => !focusPost || (p.title !== focusPost.title && p.url !== focusPost.url))
    .slice(0, 2);
  const extraPostsBlock =
    extraRecentPosts.length > 0
      ? [
          '【その他の直近投稿】',
          ...extraRecentPosts.map((p) =>
            [
              `・${p.title}${p.publishedAt ? ` (${p.publishedAt})` : ''}`,
              p.excerpt ? `  ${p.excerpt.slice(0, 200)}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          ),
        ].join('\n')
      : '';

  return [
    `【SNSアカウント材料: ${displayName}】`,
    account.url.trim() ? `アカウントURL: ${account.url.trim()}` : '',
    metaParts.length > 0 ? metaParts.join(' / ') : '',
    focusPostLines,
    extraPostsBlock,
    account.themeDirection.trim() ? `発信テーマ・切り口・トーン:\n${account.themeDirection.trim()}` : '',
    account.recentInsightsMemo.trim() ? `直近の投稿内容・反応メモ・一次情報:\n${account.recentInsightsMemo.trim()}` : '',
    account.fetchedSummary?.trim() ? `公開ページから取得した最新情報:\n${account.fetchedSummary.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildSnsPostDraftContextFromAccount(
  account: SnsAccountProfile,
  selectedPost?: SnsRecentPostItem | null
): {
  inputContext: string;
  campaignSlug: string;
  targetPlatform?: 'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube';
} {
  const material = formatSnsAccountAsMaterialText(account, selectedPost);
  const targetPlatform = STUDIO_PLATFORMS_SET.has(account.platform)
    ? (account.platform as 'threads' | 'facebook' | 'linkedin' | 'instagram' | 'x' | 'youtube')
    : undefined;

  return {
    inputContext: [
      `【入力元: 登録済みSNSアカウント「${account.label}」の直近投稿・運用状況】`,
      material,
      '\n【生成方針】',
      selectedPost
        ? '上記の直近投稿の内容・切り口を材料として活かし、関連する次の発信や別SNSへの展開投稿案を作成してください。'
        : '上記のアカウント方針・直近の投稿・反応メモと矛盾しない切り口で、次の発信につながる実践的な投稿案を作成してください。',
    ].join('\n'),
    campaignSlug: `sns_${account.platform}`,
    targetPlatform,
  };
}

export function buildArticleDraftFromSnsAccount(
  account: SnsAccountProfile,
  selectedPost?: SnsRecentPostItem | null
): VideoToArticleDraftPayload {
  const focusPost = selectedPost || resolveLatestPostDisplay(account);
  const sourceLabel = account.accountName.trim()
    ? `${account.label}（${account.accountName.trim()}）の最新投稿・運用メモ`
    : `${account.label}の最新投稿・運用メモ`;

  const seedLine =
    focusPost?.title?.trim() ||
    account.themeDirection
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ||
    account.recentInsightsMemo
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ||
    account.fetchedTitle?.trim() ||
    `${account.label}の発信テーマを深掘りする実践ガイド`;

  const resolvedTitle = seedLine.replace(/^[【\[「『]|[】\]」』]$/g, '').slice(0, 55);
  const sourceMemo = formatSnsAccountAsMaterialText(account, focusPost);
  const resolvedVideoUrl =
    account.platform === 'youtube' && (focusPost?.url || account.latestPostUrl)
      ? focusPost?.url || account.latestPostUrl
      : '';

  return {
    title: resolvedTitle,
    videoUrl: resolvedVideoUrl,
    outline: [
      `## ${resolvedTitle}`,
      '### 1. SNSで関心の高かったテーマと現場の課題',
      '### 2. 見落とされがちな原因と本質的な整理',
      '### 3. 具体的な実践ステップ・チェックポイント',
      '### 4. よくある質問と次のアクション',
    ].join('\n'),
    bodyDraft: '',
    keyword: undefined,
    metaDescription: (focusPost?.excerpt || seedLine).slice(0, 120),
    sourceMemo,
    sourceLabel,
    articleLength: 'deep',
  };
}

export function loadLocalSnsAccounts(): SnsAccountProfile[] {
  if (typeof window === 'undefined') {
    return DEFAULT_SNS_ACCOUNTS.map((item) => ({ ...item }));
  }
  try {
    const raw = localStorage.getItem(SNS_REGISTRY_STORAGE_KEY);
    if (!raw) return DEFAULT_SNS_ACCOUNTS.map((item) => ({ ...item }));
    return mergeSnsAccountsWithDefaults(JSON.parse(raw));
  } catch {
    return DEFAULT_SNS_ACCOUNTS.map((item) => ({ ...item }));
  }
}

export function saveLocalSnsAccounts(accounts: SnsAccountProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SNS_REGISTRY_STORAGE_KEY, JSON.stringify(accounts));
  } catch (err) {
    console.warn('Failed to save SNS accounts registry locally:', err);
  }
}

export function dispatchSnsAccountsUpdated(accounts: SnsAccountProfile[]): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SNS_ACCOUNTS_UPDATED_EVENT, { detail: accounts }));
  }
}

export async function fetchSnsAccountsRegistry(): Promise<SnsAccountProfile[]> {
  const localAccounts = loadLocalSnsAccounts();
  const hasLocalStorage = (() => {
    try {
      return typeof window !== 'undefined' && Boolean(localStorage.getItem(SNS_REGISTRY_STORAGE_KEY));
    } catch {
      return false;
    }
  })();

  const db = getSupabase();
  if (!db) return localAccounts;

  try {
    const user = await getSessionUserFast(db);
    if (!user) return localAccounts;

    const { data, error } = await db
      .from('mst_ai_acquisition_records')
      .select('payload, updated_at')
      .eq('user_id', user.id)
      .eq('id', SNS_REGISTRY_RECORD_ID)
      .eq('record_type', SNS_REGISTRY_RECORD_TYPE)
      .maybeSingle();

    if (!error && data?.payload?.accounts && Array.isArray(data.payload.accounts)) {
      const remoteUpdatedAt = data.updated_at ? Date.parse(data.updated_at) : 0;
      const localMaxUpdatedAt = localAccounts.reduce((max, acc) => {
        const ts = acc.updatedAt ? Date.parse(acc.updatedAt) : 0;
        return Number.isFinite(ts) && ts > max ? ts : max;
      }, 0);

      if (hasLocalStorage && localMaxUpdatedAt > remoteUpdatedAt + 2000) {
        return localAccounts;
      }

      const merged = mergeSnsAccountsWithDefaults(data.payload.accounts);
      saveLocalSnsAccounts(merged);
      return merged;
    }
  } catch (err) {
    console.warn('Failed to load SNS accounts registry from Supabase:', err);
  }

  return localAccounts;
}

export async function persistSnsAccountsRegistry(
  accounts: SnsAccountProfile[]
): Promise<{ ok: boolean; error?: string }> {
  saveLocalSnsAccounts(accounts);
  dispatchSnsAccountsUpdated(accounts);
  const db = getSupabase();
  if (!db) {
    return { ok: true };
  }

  try {
    const user = await getSessionUserFast(db);
    if (!user) {
      return { ok: true };
    }

    const { error } = await db.from('mst_ai_acquisition_records').upsert(
      {
        user_id: user.id,
        id: SNS_REGISTRY_RECORD_ID,
        record_type: SNS_REGISTRY_RECORD_TYPE,
        title: '登録SNSアカウント・運用状況ナレッジ',
        status: '運用中',
        payload: { accounts },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,id' }
    );

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || '保存エラー' };
  }
}
