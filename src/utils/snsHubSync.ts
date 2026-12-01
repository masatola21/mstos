import type { OfficialLinkItem } from '../types/marketing';
import {
  DEFAULT_OFFICIAL_LINKS,
  loadStoredOfficialLinks,
  persistOfficialHubLinks,
} from './marketingStorage';
import {
  DEFAULT_SNS_ACCOUNTS,
  isSafeExternalHttpUrl,
  loadLocalSnsAccounts,
  normalizeSnsUrl,
  persistSnsAccountsRegistry,
  SNS_PLATFORM_LABELS,
  SNS_STATUS_LABELS,
  type SnsAccountProfile,
  type SnsPlatformId,
} from './snsAccountsRegistry';
import { decodeHtmlEntities } from './htmlEntityDecoder';

export const SNS_LINK_ID_PREFIX = 'sns_link_';
export const SNS_FROM_LINK_ID_PREFIX = 'sns_from_link_';

export function detectSnsPlatformFromUrl(rawUrl: string): SnsPlatformId | null {
  const normalized = normalizeSnsUrl(rawUrl);
  if (!normalized) return null;

  let hostname = '';
  try {
    hostname = new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }

  const hostMatches = (domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

  if (hostMatches('threads.net') || hostMatches('threads.com')) return 'threads';
  if (hostMatches('instagram.com') || hostMatches('instagr.am')) return 'instagram';
  if (hostMatches('x.com') || hostMatches('twitter.com')) return 'x';
  if (hostMatches('facebook.com') || hostMatches('fb.com')) return 'facebook';
  if (hostMatches('linkedin.com')) return 'linkedin';
  if (hostMatches('youtube.com') || hostMatches('youtu.be')) return 'youtube';
  if (hostMatches('note.com')) return 'note';
  if (hostMatches('tiktok.com')) return 'tiktok';
  return null;
}

export function isSnsHubLink(link: OfficialLinkItem): boolean {
  return link.id.startsWith(SNS_LINK_ID_PREFIX) || detectSnsPlatformFromUrl(link.url) !== null;
}

function buildOfficialLinkFromSnsAccount(
  acc: SnsAccountProfile,
  existing?: OfficialLinkItem
): OfficialLinkItem {
  const cleanFetchedTitle = acc.fetchedTitle ? decodeHtmlEntities(acc.fetchedTitle).trim() : '';
  const cleanLatestTitle = acc.latestPostTitle ? decodeHtmlEntities(acc.latestPostTitle).trim() : '';
  const defaultTitle = acc.accountName.trim()
    ? `${acc.label}（${acc.accountName.trim()}）`
    : cleanFetchedTitle && cleanFetchedTitle.length <= 40
    ? `${acc.label}（${cleanFetchedTitle}）`
    : `${acc.label}（SNS公式）`;

  const descParts = [
    cleanLatestTitle ? `最新: ${cleanLatestTitle}` : '',
    acc.themeDirection.trim() ? acc.themeDirection.trim().slice(0, 45) : '',
  ].filter(Boolean);

  return {
    id: existing?.id || `${SNS_LINK_ID_PREFIX}${acc.id}`,
    title: existing && !existing.id.startsWith(SNS_LINK_ID_PREFIX) ? existing.title : defaultTitle,
    description:
      descParts.join(' / ') ||
      existing?.description ||
      `${acc.label}（${SNS_STATUS_LABELS[acc.status]}）`,
    url: acc.url,
    badge: existing && !existing.id.startsWith(SNS_LINK_ID_PREFIX) ? existing.badge : 'SNS',
    badgeColor:
      existing && !existing.id.startsWith(SNS_LINK_ID_PREFIX)
        ? existing.badgeColor
        : 'bg-sky-50 text-sky-700 border-sky-200',
    iconName: existing?.iconName || 'link',
    isCustom: existing?.isCustom ?? true,
    updatedAt: acc.updatedAt || new Date().toISOString(),
  };
}

/**
 * 登録済みSNSアカウント一覧の内容を「集客導線・公式URLハブ（links）」へ反映する
 */
export function syncOfficialLinksWithSnsAccounts(
  currentLinks: OfficialLinkItem[],
  accounts: SnsAccountProfile[]
): { links: OfficialLinkItem[]; changed: boolean } {
  const baseLinks = Array.isArray(currentLinks) ? currentLinks : [];
  const activeAccountsWithUrl = accounts.filter((acc) => isSafeExternalHttpUrl(acc.url));
  const accountById = new Map(activeAccountsWithUrl.map((acc) => [acc.id, acc]));
  const accountByLinkedLinkId = new Map<string, SnsAccountProfile>();
  for (const acc of activeAccountsWithUrl) {
    if (acc.linkedOfficialLinkId) {
      accountByLinkedLinkId.set(acc.linkedOfficialLinkId, acc);
    }
  }

  const matchedAccountIds = new Set<string>();
  let changed = false;
  const nextLinks: OfficialLinkItem[] = [];

  for (const link of baseLinks) {
    if (link.id.startsWith(SNS_LINK_ID_PREFIX)) {
      const targetAccId = link.id.slice(SNS_LINK_ID_PREFIX.length);
      const matchedAcc = accountById.get(targetAccId);
      if (!matchedAcc) {
        changed = true;
        continue;
      }
      matchedAccountIds.add(matchedAcc.id);
      const updatedLink = buildOfficialLinkFromSnsAccount(matchedAcc, link);
      if (
        updatedLink.url !== link.url ||
        updatedLink.title !== link.title ||
        updatedLink.description !== link.description
      ) {
        changed = true;
      }
      nextLinks.push(updatedLink);
      continue;
    }

    const linkedAcc = accountByLinkedLinkId.get(link.id);
    if (linkedAcc) {
      matchedAccountIds.add(linkedAcc.id);
      const updatedLink = buildOfficialLinkFromSnsAccount(linkedAcc, link);
      if (
        updatedLink.url !== link.url ||
        updatedLink.description !== link.description
      ) {
        changed = true;
      }
      nextLinks.push(updatedLink);
      continue;
    }

    const normalizedLinkUrl = normalizeSnsUrl(link.url);
    const sameUrlAcc = activeAccountsWithUrl.find(
      (acc) => !matchedAccountIds.has(acc.id) && normalizeSnsUrl(acc.url) === normalizedLinkUrl
    );
    if (sameUrlAcc) {
      matchedAccountIds.add(sameUrlAcc.id);
    }

    nextLinks.push(link);
  }

  for (const acc of activeAccountsWithUrl) {
    if (matchedAccountIds.has(acc.id)) continue;
    const newLink = buildOfficialLinkFromSnsAccount(acc);
    nextLinks.push(newLink);
    changed = true;
  }

  return { links: nextLinks, changed };
}

/**
 * 「集客導線・公式URLハブ（links）」での登録・編集・削除をSNSアカウント一覧へ反映する
 */
export function syncSnsAccountsWithOfficialLinks(
  currentAccounts: SnsAccountProfile[],
  updatedLinks: OfficialLinkItem[],
  options?: { deletedLinkIds?: string[] }
): { accounts: SnsAccountProfile[]; changed: boolean } {
  const deletedSet = new Set(options?.deletedLinkIds || []);
  const defaultIds = new Set(DEFAULT_SNS_ACCOUNTS.map((d) => d.id));
  let changed = false;
  let nextAccounts = currentAccounts.map((a) => ({ ...a }));

  // 1. 削除された公式リンクに紐づくSNS URLを解除
  if (deletedSet.size > 0) {
    nextAccounts = nextAccounts
      .map((acc) => {
        const linkedId = `${SNS_LINK_ID_PREFIX}${acc.id}`;
        const wasDeleted =
          deletedSet.has(linkedId) ||
          (acc.linkedOfficialLinkId && deletedSet.has(acc.linkedOfficialLinkId));
        if (!wasDeleted) return acc;

        changed = true;
        const hasMemo = Boolean(acc.themeDirection.trim() || acc.recentInsightsMemo.trim());
        if (!defaultIds.has(acc.id) && !hasMemo) {
          return null;
        }
        return {
          ...acc,
          url: '',
          linkedOfficialLinkId: undefined,
          status: acc.status === 'active' && !hasMemo ? 'preparing' : acc.status,
          updatedAt: new Date().toISOString(),
        } as SnsAccountProfile;
      })
      .filter((a): a is SnsAccountProfile => a !== null);
  }

  // 2. 公式リンク内のSNS URLをSNSアカウント一覧へ反映
  for (const link of updatedLinks) {
    const normalizedUrl = normalizeSnsUrl(link.url);
    if (!normalizedUrl) continue;

    if (link.id.startsWith(SNS_LINK_ID_PREFIX)) {
      const targetAccId = link.id.slice(SNS_LINK_ID_PREFIX.length);
      const idx = nextAccounts.findIndex((a) => a.id === targetAccId);
      if (idx >= 0) {
        const current = nextAccounts[idx];
        if (current.url !== normalizedUrl) {
          nextAccounts[idx] = {
            ...current,
            url: normalizedUrl,
            status: current.status === 'preparing' ? 'active' : current.status,
            updatedAt: new Date().toISOString(),
          };
          changed = true;
        }
      }
      continue;
    }

    // すでに linkedOfficialLinkId で紐づいているアカウントを探す
    const linkedIdx = nextAccounts.findIndex((a) => a.linkedOfficialLinkId === link.id);
    if (linkedIdx >= 0) {
      const current = nextAccounts[linkedIdx];
      const detectedPlatform = detectSnsPlatformFromUrl(normalizedUrl);
      if (current.url !== normalizedUrl || (detectedPlatform && current.platform !== detectedPlatform)) {
        nextAccounts[linkedIdx] = {
          ...current,
          platform: detectedPlatform || current.platform,
          url: normalizedUrl,
          status: current.status === 'preparing' ? 'active' : current.status,
          updatedAt: new Date().toISOString(),
        };
        changed = true;
      }
      continue;
    }

    const detectedPlatform = detectSnsPlatformFromUrl(normalizedUrl);
    if (!detectedPlatform) continue;

    // すでに同じURLを持つアカウントがあれば紐づけだけ確認
    const sameUrlIdx = nextAccounts.findIndex((a) => normalizeSnsUrl(a.url) === normalizedUrl);
    if (sameUrlIdx >= 0) {
      if (!nextAccounts[sameUrlIdx].linkedOfficialLinkId) {
        nextAccounts[sameUrlIdx] = {
          ...nextAccounts[sameUrlIdx],
          linkedOfficialLinkId: link.id,
        };
      }
      continue;
    }

    // 同じ媒体のURL未設定デフォルト枠があればそこへ自動登録
    const emptyPlatformIdx = nextAccounts.findIndex(
      (a) => a.platform === detectedPlatform && !a.url.trim()
    );
    if (emptyPlatformIdx >= 0) {
      const current = nextAccounts[emptyPlatformIdx];
      nextAccounts[emptyPlatformIdx] = {
        ...current,
        url: normalizedUrl,
        status: 'active',
        themeDirection: current.themeDirection || (link.description || '').trim(),
        linkedOfficialLinkId: link.id,
        updatedAt: new Date().toISOString(),
      };
      changed = true;
      continue;
    }

    // 同媒体の別アカウントとして新規追加（決定論的ID）
    const newId = `${SNS_FROM_LINK_ID_PREFIX}${link.id}`;
    const existingNewIdx = nextAccounts.findIndex((a) => a.id === newId);
    if (existingNewIdx >= 0) {
      if (nextAccounts[existingNewIdx].url !== normalizedUrl) {
        nextAccounts[existingNewIdx] = {
          ...nextAccounts[existingNewIdx],
          url: normalizedUrl,
          label: link.title || SNS_PLATFORM_LABELS[detectedPlatform],
          updatedAt: new Date().toISOString(),
        };
        changed = true;
      }
    } else {
      nextAccounts.push({
        id: newId,
        platform: detectedPlatform,
        label: link.title || SNS_PLATFORM_LABELS[detectedPlatform],
        accountName: '',
        url: normalizedUrl,
        status: 'active',
        followerCount: '',
        postingCadence: '',
        lastPostedAt: '',
        latestPostUrl: '',
        themeDirection: (link.description || '').trim(),
        recentInsightsMemo: '',
        linkedOfficialLinkId: link.id,
        updatedAt: new Date().toISOString(),
      });
      changed = true;
    }
  }

  return { accounts: nextAccounts, changed };
}

/**
 * URLだけ入力してSNSを素早く登録/更新するヘルパー
 */
export function upsertQuickSnsUrl(
  currentAccounts: SnsAccountProfile[],
  rawUrl: string,
  preferredAccountId?: string
): {
  accounts: SnsAccountProfile[];
  targetAccount: SnsAccountProfile | null;
  error?: string;
} {
  const normalizedUrl = normalizeSnsUrl(rawUrl);
  if (!normalizedUrl) {
    return {
      accounts: currentAccounts,
      targetAccount: null,
      error: '有効なURL（https://...）を入力してください。',
    };
  }

  const detectedPlatform = detectSnsPlatformFromUrl(normalizedUrl);
  const now = new Date().toISOString();

  // 1. 明示的に対象アカウントが指定された場合
  if (preferredAccountId) {
    const idx = currentAccounts.findIndex((a) => a.id === preferredAccountId);
    if (idx >= 0) {
      const prev = currentAccounts[idx];
      const nextPlatform =
        prev.platform === 'other' && detectedPlatform ? detectedPlatform : prev.platform;
      const nextLabel =
        prev.platform === 'other' && detectedPlatform && prev.label === SNS_PLATFORM_LABELS.other
          ? SNS_PLATFORM_LABELS[detectedPlatform]
          : prev.label;
      const updatedItem: SnsAccountProfile = {
        ...prev,
        platform: nextPlatform,
        label: nextLabel,
        url: normalizedUrl,
        status: prev.status === 'preparing' ? 'active' : prev.status,
        updatedAt: now,
      };
      const nextList = currentAccounts.map((a, i) => (i === idx ? updatedItem : a));
      return { accounts: nextList, targetAccount: updatedItem };
    }
  }

  // 2. 同じURLがすでに登録されていればそれを返す
  const sameUrlIdx = currentAccounts.findIndex((a) => normalizeSnsUrl(a.url) === normalizedUrl);
  if (sameUrlIdx >= 0) {
    const updatedItem: SnsAccountProfile = {
      ...currentAccounts[sameUrlIdx],
      status: currentAccounts[sameUrlIdx].status === 'preparing' ? 'active' : currentAccounts[sameUrlIdx].status,
      updatedAt: now,
    };
    const nextList = currentAccounts.map((a, i) => (i === sameUrlIdx ? updatedItem : a));
    return { accounts: nextList, targetAccount: updatedItem };
  }

  // 3. 判定された媒体のURL未設定デフォルト枠に入れる
  const targetPlatform: SnsPlatformId = detectedPlatform || 'other';
  if (detectedPlatform) {
    const emptyIdx = currentAccounts.findIndex(
      (a) => a.platform === detectedPlatform && !a.url.trim()
    );
    if (emptyIdx >= 0) {
      const updatedItem: SnsAccountProfile = {
        ...currentAccounts[emptyIdx],
        url: normalizedUrl,
        status: 'active',
        updatedAt: now,
      };
      const nextList = currentAccounts.map((a, i) => (i === emptyIdx ? updatedItem : a));
      return { accounts: nextList, targetAccount: updatedItem };
    }
  }

  // 4. 新しいアカウントとして追加
  let hostnameLabel = SNS_PLATFORM_LABELS[targetPlatform];
  if (!detectedPlatform) {
    try {
      hostnameLabel = new URL(normalizedUrl).hostname.replace(/^www\./, '');
    } catch {}
  }
  const newItem: SnsAccountProfile = {
    id: `sns_${targetPlatform}_${Date.now().toString(36)}`,
    platform: targetPlatform,
    label: hostnameLabel,
    accountName: '',
    url: normalizedUrl,
    status: 'active',
    followerCount: '',
    postingCadence: '',
    lastPostedAt: '',
    latestPostUrl: '',
    themeDirection: '',
    recentInsightsMemo: '',
    updatedAt: now,
  };
  return { accounts: [...currentAccounts, newItem], targetAccount: newItem };
}

/**
 * SNSアカウント保存 + 集客導線・公式URLハブへ自動反映
 */
export async function saveSnsAccountsAndSyncLinks(
  accounts: SnsAccountProfile[],
  currentLinks?: OfficialLinkItem[]
): Promise<{ ok: boolean; error?: string; links: OfficialLinkItem[] }> {
  const snsRes = await persistSnsAccountsRegistry(accounts);

  const baseLinks =
    currentLinks && currentLinks.length > 0
      ? currentLinks
      : loadStoredOfficialLinks() || DEFAULT_OFFICIAL_LINKS.map((d) => ({ ...d }));

  const { links: syncedLinks, changed } = syncOfficialLinksWithSnsAccounts(baseLinks, accounts);
  if (changed || !loadStoredOfficialLinks()) {
    await persistOfficialHubLinks(syncedLinks);
  }

  return {
    ok: snsRes.ok,
    error: snsRes.error,
    links: syncedLinks,
  };
}

/**
 * 集客導線・公式URL保存 + SNSアカウント一覧へ自動反映
 */
export async function saveOfficialLinksAndSyncSns(
  links: OfficialLinkItem[],
  currentAccounts?: SnsAccountProfile[],
  options?: { deletedLinkIds?: string[] }
): Promise<{ ok: boolean; error?: string; accounts: SnsAccountProfile[] }> {
  const linkRes = await persistOfficialHubLinks(links);

  const baseAccounts =
    currentAccounts && currentAccounts.length > 0
      ? currentAccounts
      : loadLocalSnsAccounts();

  const { accounts: syncedAccounts, changed } = syncSnsAccountsWithOfficialLinks(
    baseAccounts,
    links,
    options
  );

  if (changed) {
    await persistSnsAccountsRegistry(syncedAccounts);
  }

  return {
    ok: linkRes.ok,
    error: linkRes.error,
    accounts: syncedAccounts,
  };
}
