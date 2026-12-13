import type { OfficialLinkItem } from '../types/marketing';
import { saveStoredOfficialLinks } from './marketingStorage';
import {
  SNS_PLATFORM_LABELS,
  normalizeSnsUrl,
  persistSnsAccountsRegistry,
  safeDecodeDisplayUrl,
  type SnsAccountProfile,
  type SnsPlatformId,
} from './snsAccountsRegistry';

export function detectSnsPlatformFromUrl(rawUrl?: string | null): SnsPlatformId | null {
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

export function isSnsHubLink(link: Pick<OfficialLinkItem, 'id' | 'url' | 'badge'>): boolean {
  if (link.badge === 'SNS' || link.id.startsWith('sns_')) return true;
  const platform = detectSnsPlatformFromUrl(link.url);
  return Boolean(platform && platform !== 'line');
}

export function syncSnsAccountsWithOfficialLinks(
  accounts: SnsAccountProfile[],
  links: OfficialLinkItem[],
): { accounts: SnsAccountProfile[]; changed: boolean } {
  const next = [...accounts];
  let changed = false;

  for (const link of links) {
    if (!isSnsHubLink(link)) continue;
    const platform = detectSnsPlatformFromUrl(link.url);
    if (!platform || platform === 'line') continue;
    const normUrl = normalizeSnsUrl(link.url);
    if (!normUrl) continue;

    const exists = next.some(
      (acc) => normalizeSnsUrl(acc.url) === normUrl || (acc.platform === platform && !acc.url.trim()),
    );
    if (!exists) {
      next.push({
        id: `sns_${platform}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        platform,
        label: link.title || SNS_PLATFORM_LABELS[platform],
        url: safeDecodeDisplayUrl(normUrl),
        status: 'active',
        updatedAt: new Date().toISOString(),
      });
      changed = true;
    }
  }

  return { accounts: next, changed };
}

export function syncOfficialLinksWithSnsAccounts(
  links: OfficialLinkItem[],
  accounts: SnsAccountProfile[],
): { links: OfficialLinkItem[]; changed: boolean } {
  const next = [...links];
  let changed = false;

  for (const acc of accounts) {
    const normUrl = normalizeSnsUrl(acc.url);
    if (!normUrl || acc.platform === 'line') continue;
    const exists = next.some((l) => normalizeSnsUrl(l.url) === normUrl);
    if (!exists) {
      next.push({
        id: `sns_link_${acc.id}`,
        title: acc.label || SNS_PLATFORM_LABELS[acc.platform],
        description: acc.themeDirection || `${SNS_PLATFORM_LABELS[acc.platform]} 公式アカウント`,
        url: normUrl,
        badge: 'SNS',
        badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
        iconName: 'link',
        isCustom: true,
        updatedAt: new Date().toISOString(),
      });
      changed = true;
    }
  }

  return { links: next, changed };
}

export async function saveOfficialLinksAndSyncSns(
  links: OfficialLinkItem[],
  accounts: SnsAccountProfile[],
  _options?: { deletedLinkIds?: string[] },
): Promise<{ links: OfficialLinkItem[]; accounts: SnsAccountProfile[]; ok: boolean; error?: string }> {
  saveStoredOfficialLinks(links);
  const { accounts: syncedAccounts, changed } = syncSnsAccountsWithOfficialLinks(accounts, links);
  let ok = true;
  let error: string | undefined;
  if (changed) {
    const res = await persistSnsAccountsRegistry(syncedAccounts);
    ok = res.ok;
    error = res.error;
  }
  return { links, accounts: syncedAccounts, ok, error };
}

export async function saveSnsAccountsAndSyncLinks(
  accounts: SnsAccountProfile[],
  links: OfficialLinkItem[],
): Promise<{ links: OfficialLinkItem[]; accounts: SnsAccountProfile[]; ok: boolean; error?: string }> {
  const res = await persistSnsAccountsRegistry(accounts);
  const { links: syncedLinks, changed } = syncOfficialLinksWithSnsAccounts(links, accounts);
  if (changed) {
    saveStoredOfficialLinks(syncedLinks);
  }
  return { links: syncedLinks, accounts, ok: res.ok, error: res.error };
}
