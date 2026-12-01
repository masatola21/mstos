import { MarketingScenario, OfficialLinkItem } from '../types/marketing';
import { getSupabase, getSessionUserFast } from '../lib/supabaseClient';

const STORAGE_KEY = 'mst_marketing_scenarios_v1';
const OFFICIAL_LINKS_KEY = 'mst_marketing_official_links_v2';
export const OFFICIAL_HUB_LINKS_RECORD_ID = 'mst_official_hub_links';
export const OFFICIAL_HUB_LINKS_RECORD_TYPE = 'funnel_hub_config';
export const OFFICIAL_LINKS_UPDATED_EVENT = 'mst:official-links-updated';

const OFFICIAL_STORY_EPISODE_NAMES: Record<number, string> = {
  1: '【第1話】大橋の原体験：FC本部突然倒産の危機',
  2: '【第2話】最初に仕組み化した2大業務（管理＆集客）',
  3: '【第3話】何から手をつければいいか？3つのステップ',
  4: '【第4話】よくある失敗と4段階ロードマップ',
  5: '【第5話】人を増やさず回る会社へ（仕組み化は始まり）',
  6: '【第6話】システム屋でもコンサル屋でもない「経営の右腕」',
  7: '【第7話・最終話】「自分がいなくても回る会社」への最初の一歩',
};

export function extractEducationEpisodeNumber(scenario: Pick<MarketingScenario, 'name' | 'trigger'>): number | null {
  if (scenario.trigger !== 'line_registered') return null;
  const trimmed = (scenario.name || '').trim();
  const m = /^【第([1-7])話(?:[・\s]*最終話)?】/.exec(trimmed);
  return m ? parseInt(m[1], 10) : null;
}

export function getScenarioDedupKey(scenario: Pick<MarketingScenario, 'name' | 'trigger'>): string {
  const ep = extractEducationEpisodeNumber(scenario);
  if (ep !== null) return `story_episode:${ep}`;
  return `name:${(scenario.name || '').trim()}`;
}

function shouldPreferIncomingScenario(existing: MarketingScenario, incoming: MarketingScenario, ep: number | null): boolean {
  if (ep !== null) {
    const officialName = OFFICIAL_STORY_EPISODE_NAMES[ep];
    const existingIsOfficial = (existing.name || '').trim() === officialName;
    const incomingIsOfficial = (incoming.name || '').trim() === officialName;
    if (incomingIsOfficial !== existingIsOfficial) return incomingIsOfficial;
  }
  const existingTime = existing.updatedAt || 0;
  const incomingTime = incoming.updatedAt || 0;
  if (incomingTime !== existingTime) {
    return incomingTime > existingTime;
  }
  if (ep !== null && Boolean(incoming.automationEnabled) !== Boolean(existing.automationEnabled)) {
    return Boolean(incoming.automationEnabled);
  }
  return incomingTime >= existingTime;
}

export function deduplicateMarketingScenarios(scenarios: MarketingScenario[]): MarketingScenario[] {
  const map = new Map<string, MarketingScenario>();
  for (const s of scenarios) {
    const trimmedName = (s.name || '').trim();
    if (!trimmedName) continue;
    const ep = extractEducationEpisodeNumber(s);
    const key = ep !== null ? `story_episode:${ep}` : `name:${trimmedName}`;
    const existing = map.get(key);
    if (!existing || shouldPreferIncomingScenario(existing, s, ep)) {
      map.set(key, s);
    }
  }
  return Array.from(map.values());
}

export function hasLocalMarketingScenariosCache(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadMarketingScenarios(): MarketingScenario[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? (parsed as MarketingScenario[]) : [];
    return deduplicateMarketingScenarios(list);
  } catch {
    return [];
  }
}

export function saveMarketingScenarios(scenarios: MarketingScenario[]): void {
  try {
    const deduped = deduplicateMarketingScenarios(scenarios);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(deduped));
  } catch (error) {
    console.warn('Could not save marketing scenarios locally:', error);
  }
}

export const OFFICIAL_VERCEL_URLS = {
  diagnosis: 'https://corp.mstcorp.info/diagnosis',
  care_consult: 'https://business.mstcorp.info/',
  material_download: 'https://corp.mstcorp.info/materials',
  media_top: 'https://corp.mstcorp.info/',
} as const;

export const DEFAULT_OFFICIAL_LINKS: OfficialLinkItem[] = [
  {
    id: 'diagnosis',
    title: '3分無料ボトルネック診断',
    description: '公式HP上の自動診断フォーム（経営・業務の急所と改善処方箋を特定）',
    url: OFFICIAL_VERCEL_URLS.diagnosis,
    badge: '高成約率',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    iconName: 'sparkles',
  },
  {
    id: 'care_consult',
    title: '介護保険外サービス開業・個別相談',
    description: '介護保険外開業パッケージ専用LP・お申し込みページ',
    url: OFFICIAL_VERCEL_URLS.care_consult,
    badge: '高額パッケージ直結',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconName: 'file-text',
  },
  {
    id: 'booking',
    title: '30分無料作戦会議（面談日程予約）',
    description: '対面営業や相談後に案内するオンライン面談カレンダー',
    url: 'https://timerex.net/s/mstcorp/c3dd3eea',
    badge: '商談直行',
    badgeColor: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    iconName: 'calendar',
  },
  {
    id: 'material_download',
    title: '経営改善実務ガイド 資料請求',
    description: '公式HPの資料ダウンロード・会社概要請求ページ',
    url: OFFICIAL_VERCEL_URLS.material_download,
    badge: '資料請求',
    badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
    iconName: 'file-text',
  },
  {
    id: 'line_add',
    title: '公式LINE 友だち追加リンク',
    description: 'LINE公式アカウント友だち追加（※流入元計測不可）',
    url: 'https://line.me/R/ti/p/@mst_management',
    badge: '友だち追加',
    badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconName: 'message-circle',
  },
  {
    id: 'media_top',
    title: '自社オウンドメディア / コーポレートHP',
    description: '会社概要・専門コラム・デジタル商品の本拠地',
    url: OFFICIAL_VERCEL_URLS.media_top,
    badge: 'HP直接',
    badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
    iconName: 'globe',
  },
];

export function upgradeLegacyMstUrl(rawUrl: string, linkId?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return trimmed;

  const isLegacyInternalHost =
    /\.run\.app\b/i.test(trimmed) ||
    /mstos\.app\b/i.test(trimmed) ||
    /^https?:\/\/localhost(?::\d+)?\//i.test(trimmed) ||
    trimmed.startsWith('/');

  // Preserve query parameters (such as utm_* or cid) when upgrading path-known legacy URLs
  const extractQuery = (u: string): string => {
    const qIndex = u.indexOf('?');
    return qIndex >= 0 ? u.slice(qIndex) : '';
  };

  if (/\/(?:f|forms)\/business-diagnosis(?:\/|$|\?)/i.test(trimmed) || (linkId === 'diagnosis' && isLegacyInternalHost)) {
    return `${OFFICIAL_VERCEL_URLS.diagnosis}${extractQuery(trimmed)}`;
  }
  if (/\/(?:f|forms)\/care-package-inquiry(?:\/|$|\?)/i.test(trimmed) || (linkId === 'care_consult' && isLegacyInternalHost)) {
    return `${OFFICIAL_VERCEL_URLS.care_consult}${extractQuery(trimmed)}`;
  }
  if (/\/(?:f|forms)\/material-download(?:\/|$|\?)/i.test(trimmed) || (linkId === 'material_download' && isLegacyInternalHost)) {
    return `${OFFICIAL_VERCEL_URLS.material_download}${extractQuery(trimmed)}`;
  }
  if (linkId === 'media_top' && isLegacyInternalHost) {
    return `${OFFICIAL_VERCEL_URLS.media_top}${extractQuery(trimmed)}`;
  }
  return trimmed;
}

export function migrateOfficialLinks(links: OfficialLinkItem[]): { links: OfficialLinkItem[]; changed: boolean } {
  if (!Array.isArray(links) || links.length === 0) {
    return { links: [], changed: false };
  }
  let changed = false;
  const migrated = links.map((item) => {
    const upgradedUrl = upgradeLegacyMstUrl(item.url, item.id);
    if (upgradedUrl && upgradedUrl !== item.url) {
      changed = true;
      return { ...item, url: upgradedUrl };
    }
    return item;
  });
  return { links: migrated, changed };
}

export function loadStoredOfficialLinks(): OfficialLinkItem[] | null {
  try {
    const raw = localStorage.getItem(OFFICIAL_LINKS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const { links, changed } = migrateOfficialLinks(parsed as OfficialLinkItem[]);
    if (changed) {
      saveStoredOfficialLinks(links);
    }
    return links;
  } catch {
    return null;
  }
}

export function saveStoredOfficialLinks(links: OfficialLinkItem[]): void {
  try {
    localStorage.setItem(OFFICIAL_LINKS_KEY, JSON.stringify(links));
  } catch (error) {
    console.warn('Could not save official links locally:', error);
  }
}

export function clearStoredOfficialLinks(): void {
  try {
    localStorage.removeItem(OFFICIAL_LINKS_KEY);
  } catch (error) {
    console.warn('Could not clear official links locally:', error);
  }
}

export function dispatchOfficialLinksUpdated(links: OfficialLinkItem[]): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFICIAL_LINKS_UPDATED_EVENT, { detail: links }));
  }
}

export async function fetchOfficialHubLinks(): Promise<OfficialLinkItem[]> {
  const localStored = loadStoredOfficialLinks();
  const baseLinks = localStored && localStored.length > 0 ? localStored : DEFAULT_OFFICIAL_LINKS.map((d) => ({ ...d }));

  const supabase = getSupabase();
  if (!supabase) return baseLinks;

  try {
    const user = await getSessionUserFast(supabase);
    if (!user) return baseLinks;

    const { data, error } = await supabase
      .from('mst_ai_acquisition_records')
      .select('payload, updated_at')
      .eq('user_id', user.id)
      .eq('id', OFFICIAL_HUB_LINKS_RECORD_ID)
      .eq('record_type', OFFICIAL_HUB_LINKS_RECORD_TYPE)
      .maybeSingle();

    if (!error && data?.payload?.links && Array.isArray(data.payload.links)) {
      const { links: migratedLinks, changed } = migrateOfficialLinks(data.payload.links as OfficialLinkItem[]);
      const remoteUpdatedAt = data.updated_at ? Date.parse(data.updated_at) : 0;
      const localMaxUpdatedAt = (localStored || []).reduce((max, item) => {
        const ts = item.updatedAt ? Date.parse(item.updatedAt) : 0;
        return Number.isFinite(ts) && ts > max ? ts : max;
      }, 0);

      if (localStored && localMaxUpdatedAt > remoteUpdatedAt + 2000) {
        return localStored;
      }

      saveStoredOfficialLinks(migratedLinks);
      if (changed) {
        await supabase.from('mst_ai_acquisition_records').upsert(
          {
            user_id: user.id,
            id: OFFICIAL_HUB_LINKS_RECORD_ID,
            record_type: OFFICIAL_HUB_LINKS_RECORD_TYPE,
            title: '集客動線公式URLハブ設定',
            payload: { links: migratedLinks },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,id' }
        );
      }
      return migratedLinks;
    }
  } catch (err) {
    console.warn('Failed to load official hub links from remote DB:', err);
  }

  return baseLinks;
}

export async function persistOfficialHubLinks(
  links: OfficialLinkItem[]
): Promise<{ ok: boolean; error?: string }> {
  saveStoredOfficialLinks(links);
  dispatchOfficialLinksUpdated(links);

  const supabase = getSupabase();
  if (!supabase) return { ok: true };

  try {
    const user = await getSessionUserFast(supabase);
    if (!user) return { ok: true };

    const { error } = await supabase.from('mst_ai_acquisition_records').upsert(
      {
        user_id: user.id,
        id: OFFICIAL_HUB_LINKS_RECORD_ID,
        record_type: OFFICIAL_HUB_LINKS_RECORD_TYPE,
        title: '集客動線公式URLハブ設定',
        payload: { links },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,id' }
    );

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || '公式URL保存エラー' };
  }
}

const TRACKING_MEDIA_KEY_V1 = 'mst_marketing_tracking_media_v1';
const TRACKING_MEDIA_KEY_V2 = 'mst_marketing_tracking_media_v2';
const TRACKING_MEDIA_KEY_V3 = 'mst_marketing_tracking_media_v3';

export const ROUND6_DEFAULT_PRESET_IDS = ['hp_blog', 'sns', 'line', 'email', 'material'];
const OLD_DEFAULT_PRESET_IDS = [
  'note',
  'x_twitter',
  'instagram',
  'line_broadcast',
  'flyer_qr',
  'meta_ads',
  'google_ads',
  'youtube',
  'newsletter',
  'partner',
];

export function migrateTrackingMediaList<T extends { id: string; utmSource?: string; name?: string; isCustom?: boolean }>(
  items: T[],
  defaultPresets?: T[]
): T[] {
  if (!Array.isArray(items) || items.length === 0) {
    return defaultPresets ? [...defaultPresets] : [];
  }

  // 1. 旧10媒体プリセット（note, x_twitter, line_broadcast 等）が含まれており、新コア媒体（hp_blog, sns等）が無い場合の自動移行
  const hasOldDefaults = items.some((item) => OLD_DEFAULT_PRESET_IDS.includes(item.id) && !item.isCustom);
  const hasNewCorePresets = items.some((item) => (item.id === 'hp_blog' || item.id === 'sns') && !item.isCustom);

  if (hasOldDefaults && !hasNewCorePresets && defaultPresets) {
    const customItems = items
      .filter((item) => item.isCustom === true)
      .map((item) => {
        if (item.id === 'line_broadcast' || item.utmSource === 'line_broadcast') {
          return { ...item, id: 'line', utmSource: 'line' };
        }
        return item;
      });
    return [...defaultPresets, ...customItems];
  }

  // 2. line_broadcast を line に正規化
  let normalized = items.map((item) => {
    if (item.id === 'line_broadcast' || item.utmSource === 'line_broadcast') {
      return {
        ...item,
        id: 'line',
        utmSource: 'line',
        name: item.name?.includes('LINE') ? item.name : 'LINE（配信・リッチメニュー）',
      };
    }
    return item;
  });

  // 3. 重複IDの排除
  const seenIds = new Set<string>();
  return normalized.filter((item) => {
    if (seenIds.has(item.id)) return false;
    seenIds.add(item.id);
    return true;
  });
}

export function loadStoredTrackingMedia<T extends { id: string; utmSource?: string; name?: string; isCustom?: boolean }>(
  defaultPresets?: T[]
): T[] | null {
  try {
    const rawV3 = localStorage.getItem(TRACKING_MEDIA_KEY_V3);
    if (rawV3) {
      const parsed = JSON.parse(rawV3);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return migrateTrackingMediaList(parsed as T[], defaultPresets);
      }
    }

    // v2 / v1 からの自動マイグレーション
    const rawV2 = localStorage.getItem(TRACKING_MEDIA_KEY_V2) || localStorage.getItem(TRACKING_MEDIA_KEY_V1);
    if (rawV2) {
      try {
        const parsedOld = JSON.parse(rawV2);
        if (Array.isArray(parsedOld) && parsedOld.length > 0) {
          const migrated = migrateTrackingMediaList(parsedOld as T[], defaultPresets);
          if (migrated.length > 0) {
            saveStoredTrackingMedia(migrated);
            return migrated;
          }
        }
      } catch {}
    }

    return null;
  } catch {
    return null;
  }
}

export function saveStoredTrackingMedia<T>(media: T[]): void {
  try {
    localStorage.setItem(TRACKING_MEDIA_KEY_V3, JSON.stringify(media));
  } catch (error) {
    console.warn('Could not save tracking media locally:', error);
  }
}

export function clearStoredTrackingMedia(): void {
  try {
    localStorage.removeItem(TRACKING_MEDIA_KEY_V3);
    localStorage.removeItem(TRACKING_MEDIA_KEY_V2);
    localStorage.removeItem(TRACKING_MEDIA_KEY_V1);
  } catch (error) {
    console.warn('Could not clear tracking media locally:', error);
  }
}


