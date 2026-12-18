import type { OfficialLinkItem } from '../types/marketing';
import { fetchOfficialHubLinks, persistOfficialHubLinks, saveStoredOfficialLinks } from './marketingStorage';
import {
  SNS_PLATFORM_LABELS,
  buildDeterministicSnsAccountId,
  canonicalizeSnsUrl,
  dedupeSnsAccounts,
  detectSnsPlatformHintFromUrl,
  fetchSnsAccountsRegistry,
  getSnsAccountDedupeKey,
  normalizeSnsUrl,
  persistSnsAccountsRegistry,
  safeDecodeDisplayUrl,
  type SnsAccountProfile,
  type SnsPlatformId,
} from './snsAccountsRegistry';

export function detectSnsPlatformFromUrl(rawUrl?: string | null): SnsPlatformId | null {
  return detectSnsPlatformHintFromUrl(rawUrl);
}

export function isSnsHubLink(link: Pick<OfficialLinkItem, 'id' | 'url' | 'badge'>): boolean {
  if (link.badge === 'SNS' || link.id.startsWith('sns_')) return true;
  const platform = detectSnsPlatformFromUrl(link.url);
  return Boolean(platform && platform !== 'line');
}

export function dedupeOfficialLinks(links: OfficialLinkItem[]): OfficialLinkItem[] {
  if (!Array.isArray(links) || links.length === 0) return [];
  const map = new Map<string, OfficialLinkItem>();
  for (const link of links) {
    if (!link || typeof link !== 'object') continue;
    const canonical = canonicalizeSnsUrl(link.url);
    const platform = detectSnsPlatformFromUrl(link.url);
    const key = canonical
      ? platform && platform !== 'line'
        ? `sns:${platform}:${canonical}`
        : `url:${canonical}`
      : `id:${link.id}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, link);
    } else {
      const preferIncoming =
        existing.id.startsWith('sns_link_') && !link.id.startsWith('sns_link_');
      if (preferIncoming) {
        map.set(key, link);
      }
    }
  }
  return Array.from(map.values());
}

export function syncSnsAccountsWithOfficialLinks(
  accounts: SnsAccountProfile[],
  links: OfficialLinkItem[],
): { accounts: SnsAccountProfile[]; changed: boolean } {
  const baseDeduped = dedupeSnsAccounts(accounts);
  const next = [...baseDeduped];
  const seenKeys = new Set(baseDeduped.map((acc) => getSnsAccountDedupeKey(acc)));
  let changed = baseDeduped.length !== accounts.length;

  for (const link of dedupeOfficialLinks(links)) {
    if (!isSnsHubLink(link)) continue;
    const platform = detectSnsPlatformFromUrl(link.url);
    if (!platform || platform === 'line') continue;
    const normUrl = normalizeSnsUrl(link.url);
    const canonicalLinkUrl = canonicalizeSnsUrl(link.url);
    if (!normUrl || !canonicalLinkUrl) continue;

    const candidateKey = getSnsAccountDedupeKey({
      id: '',
      platform,
      url: canonicalLinkUrl,
      label: link.title || SNS_PLATFORM_LABELS[platform],
    });
    if (seenKeys.has(candidateKey)) continue;

    const blankPlatformIdx = next.findIndex((acc) => acc.platform === platform && !acc.url.trim());
    if (blankPlatformIdx >= 0) {
      const updated = {
        ...next[blankPlatformIdx],
        url: safeDecodeDisplayUrl(normUrl),
        label: next[blankPlatformIdx].label || link.title || SNS_PLATFORM_LABELS[platform],
        updatedAt: new Date().toISOString(),
      };
      next[blankPlatformIdx] = updated;
      seenKeys.add(getSnsAccountDedupeKey(updated));
      changed = true;
      continue;
    }

    const deterministicId = buildDeterministicSnsAccountId(platform, canonicalLinkUrl);
    const created: SnsAccountProfile = {
      id: deterministicId,
      platform,
      label: link.title || SNS_PLATFORM_LABELS[platform],
      url: safeDecodeDisplayUrl(normUrl),
      status: 'active',
      updatedAt: new Date().toISOString(),
    };
    next.push(created);
    seenKeys.add(candidateKey);
    changed = true;
  }

  const finalDeduped = dedupeSnsAccounts(next);
  if (finalDeduped.length !== accounts.length) {
    changed = true;
  }
  return { accounts: finalDeduped, changed };
}

export function syncOfficialLinksWithSnsAccounts(
  links: OfficialLinkItem[],
  accounts: SnsAccountProfile[],
): { links: OfficialLinkItem[]; changed: boolean } {
  const baseDeduped = dedupeOfficialLinks(links);
  const dedupedAccounts = dedupeSnsAccounts(accounts);
  const activeSnsKeys = new Set(
    dedupedAccounts
      .filter((acc) => acc.platform !== 'line' && canonicalizeSnsUrl(acc.url))
      .map((acc) => `${acc.platform}:${canonicalizeSnsUrl(acc.url)}`),
  );

  // If an auto-generated sns_link_* entry points to an SNS account that was removed, prune it so deletion stays permanent
  const pruned = baseDeduped.filter((link) => {
    if (!link.id.startsWith('sns_link_')) return true;
    const platform = detectSnsPlatformFromUrl(link.url);
    const canonical = canonicalizeSnsUrl(link.url);
    if (!platform || !canonical) return true;
    return activeSnsKeys.has(`${platform}:${canonical}`);
  });

  const next = [...pruned];
  let changed = pruned.length !== baseDeduped.length || baseDeduped.length !== links.length;

  const formatDefaultAccountLabel = (platform: SnsPlatformId, url: string) => {
    const platName = SNS_PLATFORM_LABELS[platform];
    try {
      const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
      const seg = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (seg && !['channel', 'user', 'profile.php'].includes(seg)) {
        return `${platName} (${seg.startsWith('@') ? seg : `@${seg}`})`;
      }
    } catch {}
    return `${platName}公式アカウント`;
  };

  for (const acc of dedupedAccounts) {
    const normUrl = normalizeSnsUrl(acc.url);
    const canonicalAccUrl = canonicalizeSnsUrl(acc.url);
    if (!normUrl || !canonicalAccUrl || acc.platform === 'line') continue;
    const exists = next.some((l) => {
      const lPlatform = detectSnsPlatformFromUrl(l.url);
      return canonicalizeSnsUrl(l.url) === canonicalAccUrl && (!lPlatform || lPlatform === acc.platform);
    });
    if (!exists) {
      const rawLabel = String(acc.label || '').trim();
      const platName = SNS_PLATFORM_LABELS[acc.platform];
      const normalizedTitle =
        !rawLabel || rawLabel === platName || rawLabel === 'SNS公式' || rawLabel === `${platName}（SNS公式）`
          ? formatDefaultAccountLabel(acc.platform, normUrl)
          : rawLabel;
      next.push({
        id: `sns_link_${acc.id}`,
        title: normalizedTitle,
        description: acc.themeDirection || `${platName} 公式アカウント`,
        url: safeDecodeDisplayUrl(normUrl),
        badge: 'SNS',
        badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
        iconName: 'link',
        isCustom: true,
        updatedAt: acc.updatedAt || new Date().toISOString(),
      });
      changed = true;
    }
  }

  return { links: dedupeOfficialLinks(next), changed };
}

let inFlightReconcile: Promise<{ accounts: SnsAccountProfile[]; links: OfficialLinkItem[] }> | null = null;

/**
 * 冪等な読み込み＋双方向整合（複数コンポーネント同時マウント時の競合・重複増殖を防ぐ）
 */
export async function loadAndReconcileSnsAndLinks(): Promise<{
  accounts: SnsAccountProfile[];
  links: OfficialLinkItem[];
}> {
  if (inFlightReconcile) {
    return inFlightReconcile;
  }

  inFlightReconcile = (async () => {
    const [syncedSns, syncedLinks] = await Promise.all([
      fetchSnsAccountsRegistry(),
      fetchOfficialHubLinks(),
    ]);

    const snsFromLinks = syncSnsAccountsWithOfficialLinks(syncedSns, syncedLinks);
    const reconciledSns = dedupeSnsAccounts(snsFromLinks.accounts);
    const linksFromSns = syncOfficialLinksWithSnsAccounts(syncedLinks, reconciledSns);
    const reconciledLinks = dedupeOfficialLinks(linksFromSns.links);

    if (snsFromLinks.changed) {
      await persistSnsAccountsRegistry(reconciledSns);
    }
    if (linksFromSns.changed) {
      await persistOfficialHubLinks(reconciledLinks);
    }

    return { accounts: reconciledSns, links: reconciledLinks };
  })();

  try {
    return await inFlightReconcile;
  } finally {
    inFlightReconcile = null;
  }
}

export async function saveOfficialLinksAndSyncSns(
  links: OfficialLinkItem[],
  accounts: SnsAccountProfile[],
  options?: { deletedLinkIds?: string[] },
): Promise<{ links: OfficialLinkItem[]; accounts: SnsAccountProfile[]; ok: boolean; error?: string }> {
  const cleanLinks = dedupeOfficialLinks(links);
  saveStoredOfficialLinks(cleanLinks);

  const deletedCanonicalSet = new Set(
    (options?.deletedLinkIds || [])
      .map((id) => canonicalizeSnsUrl(id))
      .filter(Boolean),
  );
  const filteredBaseAccounts = deletedCanonicalSet.size > 0
    ? accounts.filter((acc) => !deletedCanonicalSet.has(canonicalizeSnsUrl(acc.url)))
    : accounts;

  const { accounts: syncedAccounts, changed } = syncSnsAccountsWithOfficialLinks(filteredBaseAccounts, cleanLinks);
  let ok = true;
  let error: string | undefined;
  const linkRes = await persistOfficialHubLinks(cleanLinks);
  if (!linkRes.ok) {
    ok = false;
    error = linkRes.error;
  }
  if (changed || deletedCanonicalSet.size > 0) {
    const res = await persistSnsAccountsRegistry(syncedAccounts);
    if (!res.ok) {
      ok = false;
      error = res.error;
    }
  }
  return { links: cleanLinks, accounts: syncedAccounts, ok, error };
}

export async function saveSnsAccountsAndSyncLinks(
  accounts: SnsAccountProfile[],
  links: OfficialLinkItem[],
): Promise<{ links: OfficialLinkItem[]; accounts: SnsAccountProfile[]; ok: boolean; error?: string }> {
  const cleanAccounts = dedupeSnsAccounts(accounts);
  const res = await persistSnsAccountsRegistry(cleanAccounts);
  const { links: syncedLinks, changed } = syncOfficialLinksWithSnsAccounts(links, cleanAccounts);
  if (changed) {
    await persistOfficialHubLinks(syncedLinks);
  }
  return { links: syncedLinks, accounts: res.accounts, ok: res.ok, error: res.error };
}
