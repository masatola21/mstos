import { getSupabase, getSessionUserFast } from '../lib/supabaseClient';
import type { VideoToArticleDraftPayload } from './videoSocialLink';

export type SnsPlatformId =
  | 'instagram'
  | 'threads'
  | 'facebook'
  | 'linkedin'
  | 'x'
  | 'youtube'
  | 'tiktok'
  | 'note'
  | 'line';

export interface SnsRecentPostItem {
  id: string;
  title: string;
  url?: string;
  publishedAt?: string;
  excerpt?: string;
}

export type SnsFetchStatus = 'success' | 'partial' | 'manual_only' | 'error';

export interface SnsAccountProfile {
  id: string;
  platform: SnsPlatformId;
  label: string;
  url: string;
  accountName?: string;
  handle?: string;
  status?: 'active' | 'paused' | 'planning' | string;
  themeDirection?: string;
  recentInsightsMemo?: string;
  latestPostTitle?: string;
  latestPostUrl?: string;
  latestPostDate?: string;
  latestPostExcerpt?: string;
  fetchedTitle?: string;
  fetchedSummary?: string;
  fetchedAt?: string;
  lastFetchedAt?: string;
  lastFetchStatus?: SnsFetchStatus;
  lastFetchMessage?: string;
  lastPostedAt?: string;
  recentPosts?: SnsRecentPostItem[];
  updatedAt?: string;
}

export const SNS_ACCOUNTS_STORAGE_KEY = 'mst_sns_accounts_registry_v1';
export const SNS_ACCOUNTS_UPDATED_EVENT = 'mst_sns_accounts_updated';

export const SNS_PLATFORM_LABELS: Record<SnsPlatformId, string> = {
  instagram: 'Instagram',
  threads: 'Threads',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  x: 'X (旧Twitter)',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  note: 'note',
  line: 'LINE公式',
};

const LOGIN_WALL_PATTERN =
  /(log\s*in\s*(or\s*sign\s*up)?|sign\s*up|create an account|instagramにログイン|ログイン|アカウントを作成|join instagram|see instagram photos|from @|watch reels)/i;

export function sanitizeSnsPostText(raw?: string | null): string {
  const cleaned = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (LOGIN_WALL_PATTERN.test(cleaned) && cleaned.length < 180) {
    return '';
  }
  if (/create an account or log in to instagram/i.test(cleaned) || /instagramにログイン/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function safeDecodeDisplayUrl(rawUrl?: string | null): string {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function normalizeSnsUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`;
  return '';
}

const TRACKING_QUERY_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'si',
  'igsh',
  'igshid',
  'trk',
  'ref',
  'fbclid',
  's',
  'feature',
];

export function detectSnsPlatformHintFromUrl(rawUrl?: string | null): SnsPlatformId | null {
  const url = String(rawUrl || '').trim().toLowerCase();
  if (!url) return null;
  if (url.includes('instagram.com')) return 'instagram';
  if (url.includes('threads.net') || url.includes('threads.com')) return 'threads';
  if (url.includes('facebook.com') || url.includes('fb.com')) return 'facebook';
  if (url.includes('linkedin.com')) return 'linkedin';
  if (url.includes('twitter.com') || url.includes('x.com')) return 'x';
  if (url.includes('youtube.com') || url.includes('youtu.be')) return 'youtube';
  if (url.includes('tiktok.com')) return 'tiktok';
  if (url.includes('note.com')) return 'note';
  if (url.includes('line.me') || url.includes('lin.ee')) return 'line';
  return null;
}

export function canonicalizeSnsUrl(rawUrl?: string | null): string {
  const normalized = normalizeSnsUrl(rawUrl);
  if (!normalized) return '';
  try {
    const u = new URL(normalized);
    u.hash = '';
    let host = u.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
    if (host === 'twitter.com' || host === 'x.com') {
      host = 'x.com';
    } else if (host === 'youtube.com') {
      host = 'youtube.com';
    } else if (host === 'youtu.be') {
      const videoId = safeDecodeDisplayUrl(u.pathname).replace(/^\/+|\/+$/g, '');
      return videoId ? `https://youtube.com/watch?v=${videoId}` : 'https://youtube.com';
    } else if (host === 'fb.com' || host === 'facebook.com') {
      host = 'facebook.com';
    } else if (/^[a-z]{2,3}\.linkedin\.com$/.test(host) || host === 'linkedin.com') {
      host = 'linkedin.com';
    } else if (host === 'threads.net' || host === 'threads.com') {
      host = 'threads.net';
    }
    for (const key of TRACKING_QUERY_PARAMS) {
      u.searchParams.delete(key);
    }
    u.searchParams.sort();
    const cleanPath = safeDecodeDisplayUrl(u.pathname).replace(/\/+$/, '').toLowerCase();
    const qs = u.searchParams.toString();
    return `https://${host}${cleanPath}${qs ? `?${qs}` : ''}`;
  } catch {
    return safeDecodeDisplayUrl(normalized).replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  }
}

export function buildDeterministicSnsAccountId(platform: SnsPlatformId, canonicalUrl: string): string {
  const seed = `${platform}:${canonicalUrl}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sns_${platform}_${(hash >>> 0).toString(36)}`;
}

export function getSnsAccountDedupeKey(account: Pick<SnsAccountProfile, 'id' | 'platform' | 'url' | 'handle' | 'accountName' | 'label'>): string {
  const resolvedPlatform = detectSnsPlatformHintFromUrl(account.url) || account.platform;
  const canonicalUrl = canonicalizeSnsUrl(account.url);
  if (canonicalUrl) {
    return `platform:${resolvedPlatform}:url:${canonicalUrl}`;
  }
  const handleOrName = String(account.handle || account.accountName || account.label || '')
    .trim()
    .toLowerCase();
  if (handleOrName) {
    return `platform:${resolvedPlatform}:meta:${handleOrName}`;
  }
  return `platform:${resolvedPlatform}:id:${account.id}`;
}

function isGenericPlatformLabel(label: string | undefined, platform: SnsPlatformId): boolean {
  const trimmed = String(label || '').trim();
  if (!trimmed) return true;
  const defaultLabel = SNS_PLATFORM_LABELS[platform] || '';
  return trimmed === defaultLabel || trimmed.toLowerCase() === platform.toLowerCase();
}

function pickLatestIsoDate(...values: Array<string | undefined>): string | undefined {
  let bestIso: string | undefined;
  let bestMs = -1;
  for (const val of values) {
    if (!val) continue;
    const ms = Date.parse(val);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      bestIso = val;
    }
  }
  return bestIso;
}

function mergeSnsAccountProfiles(base: SnsAccountProfile, incoming: SnsAccountProfile): SnsAccountProfile {
  const baseUpdated = Date.parse(String(base.updatedAt || '')) || 0;
  const incomingUpdated = Date.parse(String(incoming.updatedAt || '')) || 0;
  const primary = incomingUpdated > baseUpdated ? incoming : base;
  const secondary = incomingUpdated > baseUpdated ? base : incoming;
  const resolvedPlatform =
    detectSnsPlatformHintFromUrl(primary.url || secondary.url) || primary.platform || secondary.platform;

  const preferredLabel =
    !isGenericPlatformLabel(primary.label, resolvedPlatform)
      ? primary.label
      : !isGenericPlatformLabel(secondary.label, resolvedPlatform)
      ? secondary.label
      : primary.label || secondary.label || SNS_PLATFORM_LABELS[resolvedPlatform];

  const recentMap = new Map<string, SnsRecentPostItem>();
  for (const item of [...(primary.recentPosts || []), ...(secondary.recentPosts || [])]) {
    if (!item?.title) continue;
    const key = canonicalizeSnsUrl(item.url) || item.title.trim().toLowerCase();
    if (!recentMap.has(key)) recentMap.set(key, item);
  }
  const mergedRecentPosts = Array.from(recentMap.values()).slice(0, 10);

  const canonicalUrl = canonicalizeSnsUrl(primary.url || secondary.url);
  const stableId =
    canonicalUrl && (base.id.startsWith(`sns_${resolvedPlatform}_`) || incoming.id.startsWith(`sns_${resolvedPlatform}_`))
      ? buildDeterministicSnsAccountId(resolvedPlatform, canonicalUrl)
      : base.id || incoming.id || (canonicalUrl ? buildDeterministicSnsAccountId(resolvedPlatform, canonicalUrl) : '');

  const primaryFetchMs = Date.parse(String(primary.lastFetchedAt || primary.fetchedAt || '')) || 0;
  const secondaryFetchMs = Date.parse(String(secondary.lastFetchedAt || secondary.fetchedAt || '')) || 0;
  const latestFetchSource = primaryFetchMs >= secondaryFetchMs ? primary : secondary;

  return {
    ...secondary,
    ...primary,
    id: stableId || base.id || incoming.id,
    platform: resolvedPlatform,
    label: preferredLabel,
    url: safeDecodeDisplayUrl(primary.url || secondary.url),
    accountName: primary.accountName || secondary.accountName,
    handle: primary.handle || secondary.handle,
    themeDirection: primary.themeDirection || secondary.themeDirection,
    recentInsightsMemo: primary.recentInsightsMemo || secondary.recentInsightsMemo,
    latestPostTitle: sanitizeSnsPostText(primary.latestPostTitle) || sanitizeSnsPostText(secondary.latestPostTitle),
    latestPostUrl: safeDecodeDisplayUrl(primary.latestPostUrl || secondary.latestPostUrl) || undefined,
    latestPostDate: primary.latestPostDate || secondary.latestPostDate,
    latestPostExcerpt: sanitizeSnsPostText(primary.latestPostExcerpt) || sanitizeSnsPostText(secondary.latestPostExcerpt),
    fetchedTitle: sanitizeSnsPostText(primary.fetchedTitle) || sanitizeSnsPostText(secondary.fetchedTitle),
    fetchedSummary: sanitizeSnsPostText(primary.fetchedSummary) || sanitizeSnsPostText(secondary.fetchedSummary),
    fetchedAt: pickLatestIsoDate(primary.fetchedAt, secondary.fetchedAt),
    lastFetchedAt: pickLatestIsoDate(primary.lastFetchedAt, secondary.lastFetchedAt, primary.fetchedAt, secondary.fetchedAt),
    lastFetchStatus: latestFetchSource.lastFetchStatus || primary.lastFetchStatus || secondary.lastFetchStatus,
    lastFetchMessage: latestFetchSource.lastFetchMessage || primary.lastFetchMessage || secondary.lastFetchMessage,
    lastPostedAt: pickLatestIsoDate(primary.lastPostedAt, secondary.lastPostedAt),
    recentPosts: mergedRecentPosts.length > 0 ? mergedRecentPosts : undefined,
    updatedAt: new Date(Math.max(baseUpdated, incomingUpdated) || Date.now()).toISOString(),
  };
}

export function dedupeSnsAccounts(accounts: SnsAccountProfile[]): SnsAccountProfile[] {
  if (!Array.isArray(accounts) || accounts.length === 0) return [];
  const map = new Map<string, SnsAccountProfile>();
  for (const raw of accounts) {
    if (!raw || typeof raw !== 'object') continue;
    const platform = detectSnsPlatformHintFromUrl(raw.url) || raw.platform;
    const canonicalUrl = canonicalizeSnsUrl(raw.url);
    const sanitized: SnsAccountProfile = {
      ...raw,
      platform,
      id: raw.id || (canonicalUrl ? buildDeterministicSnsAccountId(platform, canonicalUrl) : `sns_${platform}_${Date.now()}`),
      url: safeDecodeDisplayUrl(raw.url),
      latestPostTitle: sanitizeSnsPostText(raw.latestPostTitle),
      latestPostExcerpt: sanitizeSnsPostText(raw.latestPostExcerpt),
      fetchedTitle: sanitizeSnsPostText(raw.fetchedTitle),
      fetchedSummary: sanitizeSnsPostText(raw.fetchedSummary),
    };
    const key = getSnsAccountDedupeKey(sanitized);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, sanitized);
    } else {
      map.set(key, mergeSnsAccountProfiles(existing, sanitized));
    }
  }
  return Array.from(map.values());
}

export function isAutoFetchableSnsPlatform(platform: string): boolean {
  return platform === 'youtube' || platform === 'note';
}

export function resolveLatestPostDisplay(
  account: SnsAccountProfile,
): { title: string; url?: string; date?: string; excerpt?: string } | null {
  const firstRecent = Array.isArray(account.recentPosts) ? account.recentPosts[0] : undefined;
  const rawTitle = account.latestPostTitle || firstRecent?.title || account.fetchedTitle || '';
  const cleanTitle = sanitizeSnsPostText(rawTitle);
  const cleanExcerpt = sanitizeSnsPostText(account.latestPostExcerpt || firstRecent?.excerpt || account.fetchedSummary || '');
  const url = safeDecodeDisplayUrl(account.latestPostUrl || firstRecent?.url || '');
  const date = account.latestPostDate || firstRecent?.publishedAt || '';

  if (!cleanTitle && !cleanExcerpt) {
    return null;
  }
  return {
    title: cleanTitle || cleanExcerpt.slice(0, 48),
    url: url || undefined,
    date: date || undefined,
    excerpt: cleanExcerpt || undefined,
  };
}

export function hasUsableSnsMaterial(account: SnsAccountProfile): boolean {
  if (resolveLatestPostDisplay(account)) return true;
  if (sanitizeSnsPostText(account.recentInsightsMemo)) return true;
  if (sanitizeSnsPostText(account.themeDirection)) return true;
  return false;
}

export function isEligibleForArticleMaterialSelect(account: SnsAccountProfile): boolean {
  return (
    isAutoFetchableSnsPlatform(account.platform) ||
    hasUsableSnsMaterial(account) ||
    Boolean(account.url.trim())
  );
}

export function formatSnsAccountAsMaterialText(account: SnsAccountProfile): string {
  const latest = resolveLatestPostDisplay(account);
  return [
    `【${account.label}${account.accountName ? ` (${account.accountName})` : ''}】`,
    account.url ? `URL: ${safeDecodeDisplayUrl(account.url)}` : '',
    latest?.title ? `最新投稿: ${latest.title}` : '',
    latest?.excerpt ? `要約: ${latest.excerpt}` : '',
    account.recentInsightsMemo ? `メモ: ${account.recentInsightsMemo}` : '',
    account.themeDirection ? `発信軸: ${account.themeDirection}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildSnsPostDraftContextFromAccount(
  account: SnsAccountProfile,
  selectedPost?: SnsRecentPostItem,
): { inputContext: string; campaignSlug: string; targetPlatform?: SnsPlatformId } {
  const cleanTitle = sanitizeSnsPostText(selectedPost?.title || account.latestPostTitle || '');
  const cleanExcerpt = sanitizeSnsPostText(selectedPost?.excerpt || account.latestPostExcerpt || '');
  const lines = [
    `参照SNSアカウント: ${account.label}${account.accountName ? ` (${account.accountName})` : ''}`,
    cleanTitle ? `テーマ/直近投稿: ${cleanTitle}` : '',
    cleanExcerpt ? `内容要約: ${cleanExcerpt}` : '',
    account.recentInsightsMemo ? `運用メモ: ${account.recentInsightsMemo}` : '',
    account.themeDirection ? `発信テーマ: ${account.themeDirection}` : '',
  ].filter(Boolean);

  return {
    inputContext: lines.join('\n'),
    campaignSlug: `sns_${account.platform}`,
    targetPlatform: account.platform,
  };
}

export function buildArticleDraftFromSnsAccount(
  account: SnsAccountProfile,
  selectedPost?: SnsRecentPostItem,
): VideoToArticleDraftPayload {
  const latest = resolveLatestPostDisplay(account);
  const title = sanitizeSnsPostText(selectedPost?.title || latest?.title || '') || `${account.label}の発信テーマ解説`;
  const excerpt = sanitizeSnsPostText(selectedPost?.excerpt || latest?.excerpt || account.recentInsightsMemo || '');
  return {
    title,
    outline: `## ${title}\n### 現場でよくある悩み\n### 解決アプローチと具体策\n### まとめ`,
    bodyDraft: excerpt,
    sourceMemo: formatSnsAccountAsMaterialText(account),
    sourceLabel: account.label,
    articleLength: 'deep',
  };
}

export function loadLocalSnsAccounts(): SnsAccountProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SNS_ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped = dedupeSnsAccounts(parsed as SnsAccountProfile[]);
    if (deduped.length !== parsed.length) {
      window.localStorage.setItem(SNS_ACCOUNTS_STORAGE_KEY, JSON.stringify(deduped));
    }
    return deduped;
  } catch {
    return [];
  }
}

export async function fetchSnsAccountsRegistry(): Promise<SnsAccountProfile[]> {
  const local = loadLocalSnsAccounts();
  const db = getSupabase();
  if (!db) return local;
  try {
    const user = await getSessionUserFast(db);
    if (!user) return local;
    const { data, error } = await db
      .from('mst_ai_acquisition_records')
      .select('payload')
      .eq('user_id', user.id)
      .eq('id', 'mst_sns_accounts_registry')
      .eq('record_type', 'funnel_hub_config')
      .maybeSingle();

    if (!error && Array.isArray(data?.payload?.accounts)) {
      const rawAccounts = data.payload.accounts as SnsAccountProfile[];
      const sanitized = dedupeSnsAccounts(rawAccounts);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(SNS_ACCOUNTS_STORAGE_KEY, JSON.stringify(sanitized));
        window.dispatchEvent(new CustomEvent(SNS_ACCOUNTS_UPDATED_EVENT, { detail: sanitized }));
      }
      if (sanitized.length !== rawAccounts.length) {
        await db.from('mst_ai_acquisition_records').upsert(
          {
            user_id: user.id,
            id: 'mst_sns_accounts_registry',
            record_type: 'funnel_hub_config',
            title: 'SNSアカウント登録台帳',
            status: 'active',
            payload: { accounts: sanitized },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,id' },
        );
      }
      return sanitized;
    }
  } catch {
    // fallback to local
  }
  return local;
}

export async function persistSnsAccountsRegistry(
  accounts: SnsAccountProfile[],
): Promise<{ ok: boolean; accounts: SnsAccountProfile[]; error?: string }> {
  const sanitized = dedupeSnsAccounts(accounts).map((acc) => ({
    ...acc,
    updatedAt: acc.updatedAt || new Date().toISOString(),
  }));

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SNS_ACCOUNTS_STORAGE_KEY, JSON.stringify(sanitized));
      window.dispatchEvent(new CustomEvent(SNS_ACCOUNTS_UPDATED_EVENT, { detail: sanitized }));
    } catch {
      // ignore storage errors
    }
  }

  const db = getSupabase();
  if (!db) return { ok: true, accounts: sanitized };
  try {
    const user = await getSessionUserFast(db);
    if (!user) return { ok: true, accounts: sanitized };
    const { error } = await db.from('mst_ai_acquisition_records').upsert(
      {
        user_id: user.id,
        id: 'mst_sns_accounts_registry',
        record_type: 'funnel_hub_config',
        title: 'SNSアカウント登録台帳',
        status: 'active',
        payload: { accounts: sanitized },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,id' },
    );
    if (error) return { ok: false, accounts: sanitized, error: error.message };
    return { ok: true, accounts: sanitized };
  } catch (err: any) {
    return { ok: false, accounts: sanitized, error: err?.message || 'SNSアカウントの保存に失敗しました。' };
  }
}
