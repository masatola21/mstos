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
    return parsed.map((item: any) => ({
      ...item,
      url: safeDecodeDisplayUrl(item.url),
      latestPostTitle: sanitizeSnsPostText(item.latestPostTitle),
      latestPostExcerpt: sanitizeSnsPostText(item.latestPostExcerpt),
      fetchedTitle: sanitizeSnsPostText(item.fetchedTitle),
      fetchedSummary: sanitizeSnsPostText(item.fetchedSummary),
    }));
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
      const sanitized = data.payload.accounts.map((item: any) => ({
        ...item,
        url: safeDecodeDisplayUrl(item.url),
        latestPostTitle: sanitizeSnsPostText(item.latestPostTitle),
        latestPostExcerpt: sanitizeSnsPostText(item.latestPostExcerpt),
        fetchedTitle: sanitizeSnsPostText(item.fetchedTitle),
        fetchedSummary: sanitizeSnsPostText(item.fetchedSummary),
      }));
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(SNS_ACCOUNTS_STORAGE_KEY, JSON.stringify(sanitized));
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
): Promise<{ ok: boolean; error?: string }> {
  const sanitized = accounts.map((acc) => ({
    ...acc,
    latestPostTitle: sanitizeSnsPostText(acc.latestPostTitle),
    latestPostExcerpt: sanitizeSnsPostText(acc.latestPostExcerpt),
    fetchedTitle: sanitizeSnsPostText(acc.fetchedTitle),
    fetchedSummary: sanitizeSnsPostText(acc.fetchedSummary),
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
  if (!db) return { ok: true };
  try {
    const user = await getSessionUserFast(db);
    if (!user) return { ok: true };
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
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'SNSアカウントの保存に失敗しました。' };
  }
}
