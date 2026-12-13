/**
 * Google Search Console および GA4 のエクスポートCSVパーサー・SEO URL正規化・重複統合ユーティリティ
 */

export interface ParsedSeoRow {
  target: string;        // ページURL または 検索クエリ
  targetType: 'page' | 'query' | 'other';
  impressions: number;
  clicks: number;
  avgPosition: number;
  ctr: number;           // パーセント（例: 5.2）
  matchedArticleId?: string;
  matchedArticleTitle?: string;
  resolvedTitle?: string; // 人間が読みやすいページ名（例: 🏠 トップページ、記事タイトル）
  cleanPath?: string;     // 正規化されたパス（例: /media/dx-support）
}

export interface ResolvedPageInfo {
  displayName: string;
  cleanPath: string;
  pageType: 'article' | 'home' | 'media_index' | 'service' | 'product' | 'contact' | 'query' | 'other';
  typeLabel: string;
  matchedArticleId?: string;
  matchedArticleTitle?: string;
  fullUrl?: string;
}

const SERVICE_NAME_MAP: Record<string, string> = {
  strategy: '経営戦略・利益改善顧問',
  'it-dx': '業務改善・IT・DX・AI顧問',
  system: 'システム構築・業務自動化',
  marketing: 'マーケティング戦略・集客導線',
  'new-business': '新規事業・事業づくり支援',
  'care-package': '介護保険外サービス開業支援',
};

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'yclid',
  '_gl',
  'ref',
  'mc_cid',
  'mc_eid',
  's',
]);

function stripTrackingParams(url: URL): void {
  const keys = Array.from(url.searchParams.keys());
  for (const k of keys) {
    if (k.toLowerCase().startsWith('utm_') || TRACKING_QUERY_PARAMS.has(k.toLowerCase())) {
      url.searchParams.delete(k);
    }
  }
  url.hash = '';
}

function canonicalizePathname(rawPath: string): string {
  let pathname = rawPath || '/';
  try {
    pathname = decodeURIComponent(pathname);
  } catch {}
  pathname = pathname.split('#')[0].split('?')[0].trim();
  if (!pathname.startsWith('/')) {
    pathname = '/' + pathname;
  }
  pathname = pathname.replace(/\/+/g, '/');
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const lower = pathname.toLowerCase();
  if (lower === '' || lower === '/' || lower === '/index' || lower === '/index.html') {
    return '/';
  }
  if (lower === '/care-package') {
    return '/services/care-package';
  }
  return pathname;
}

export function buildCanonicalHpUrl(rawOrPath: string, baseOrigin = 'https://corp.mstcorp.info'): string | undefined {
  const trimmed = (rawOrPath || '').trim();
  if (!trimmed) return undefined;
  let origin = baseOrigin.replace(/\/+$/, '');
  let pathname = trimmed;

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      stripTrackingParams(parsed);
      origin = parsed.origin;
      pathname = parsed.pathname;
    } catch {
      return trimmed;
    }
  }

  const canonicalPath = canonicalizePathname(pathname);
  if (canonicalPath === '/') {
    return `${origin}/`;
  }
  if (/\.[a-z0-9]+$/i.test(canonicalPath)) {
    return `${origin}${canonicalPath}`;
  }
  return `${origin}${canonicalPath}/`;
}

/**
 * ページURL または 検索クエリから、人間が直感的に理解できるページ名・種別を解決する
 */
export function resolvePageInfo(
  targetOrUrl: string,
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = []
): ResolvedPageInfo {
  const raw = (targetOrUrl || '').trim();
  if (!raw) {
    return { displayName: '未指定', cleanPath: '', pageType: 'other', typeLabel: '不明' };
  }

  // 1. 検索クエリ判定（URL形式でない一般的な文字列）
  const isUrlLike = raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('/') || raw.includes('.html');
  if (!isUrlLike && !raw.includes('/')) {
    return {
      displayName: `🔍 ${raw}`,
      cleanPath: raw,
      pageType: 'query',
      typeLabel: '検索クエリ',
    };
  }

  // 2. URLの解析とパス抽出
  let pathname = raw;
  let fullUrl: string | undefined;

  try {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const parsed = new URL(raw);
      stripTrackingParams(parsed);
      pathname = parsed.pathname;
      fullUrl = buildCanonicalHpUrl(parsed.toString(), parsed.origin);
    }
  } catch {
    pathname = raw;
  }

  const cleanPath = canonicalizePathname(pathname);
  const lowerPath = cleanPath.toLowerCase();
  if (!fullUrl && cleanPath.startsWith('/')) {
    fullUrl = buildCanonicalHpUrl(cleanPath);
  }

  // 3. トップページ判定
  if (lowerPath === '/') {
    return {
      displayName: '🏠 トップページ（ホーム）',
      cleanPath: '/',
      pageType: 'home',
      typeLabel: 'トップページ',
      fullUrl,
    };
  }

  // 4. メディア・お役立ち情報一覧 & システム用フォールバック
  if (lowerPath === '/media' || lowerPath === '/blog' || lowerPath === '/media/index' || lowerPath === '/news') {
    return {
      displayName: '📚 お役立ち情報・記事一覧',
      cleanPath: '/media',
      pageType: 'media_index',
      typeLabel: 'メディア一覧',
      fullUrl,
    };
  }
  if (lowerPath === '/media/view') {
    return {
      displayName: '⚙️ 記事フォールバック表示（検索除外ページ）',
      cleanPath: '/media/view',
      pageType: 'other',
      typeLabel: 'システムページ',
      fullUrl,
    };
  }

  // 5. 商品・ツール一覧ページ
  if (lowerPath === '/products' || lowerPath.startsWith('/products/')) {
    return {
      displayName: '🛠️ 業務改善ツール・自社商品一覧',
      cleanPath,
      pageType: 'product',
      typeLabel: '商品・ツール',
      fullUrl,
    };
  }

  // 6. サービス紹介ページ
  if (lowerPath === '/service' || lowerPath === '/services' || lowerPath.startsWith('/services/') || lowerPath.startsWith('/service/')) {
    const sub = cleanPath.split('/').filter(Boolean).slice(1).join('/');
    const mappedName = SERVICE_NAME_MAP[sub];
    const displayName = mappedName
      ? `💼 サービス: ${mappedName}`
      : `💼 サービス紹介${sub ? ` (${sub})` : ''}`;
    return {
      displayName,
      cleanPath,
      pageType: 'service',
      typeLabel: 'サービス',
      fullUrl,
    };
  }

  // 7. 診断・資料請求・地域LP・お問い合わせ・会社概要・規約
  if (lowerPath === '/diagnosis' || lowerPath.startsWith('/diagnosis/')) {
    return {
      displayName: '🩺 3分無料・経営ボトルネック診断',
      cleanPath,
      pageType: 'other',
      typeLabel: '診断フォーム',
      fullUrl,
    };
  }
  if (lowerPath === '/materials' || lowerPath.startsWith('/materials/')) {
    return {
      displayName: '📥 資料請求（経営改善実務ガイド）',
      cleanPath,
      pageType: 'other',
      typeLabel: '資料請求',
      fullUrl,
    };
  }
  if (lowerPath === '/ogaki' || lowerPath.startsWith('/ogaki/')) {
    return {
      displayName: '📍 岐阜県大垣市・西濃エリア向け案内',
      cleanPath,
      pageType: 'other',
      typeLabel: '地域LP',
      fullUrl,
    };
  }
  if (lowerPath === '/contact' || lowerPath.startsWith('/contact')) {
    return {
      displayName: '✉️ お問い合わせ',
      cleanPath,
      pageType: 'contact',
      typeLabel: 'お問い合わせ',
      fullUrl,
    };
  }
  if (lowerPath === '/company' || lowerPath === '/about' || lowerPath.startsWith('/company')) {
    return {
      displayName: '🏢 会社概要',
      cleanPath,
      pageType: 'other',
      typeLabel: '会社情報',
      fullUrl,
    };
  }
  if (lowerPath === '/privacy' || lowerPath.includes('privacy')) {
    return {
      displayName: '📜 プライバシーポリシー',
      cleanPath,
      pageType: 'other',
      typeLabel: '規約',
      fullUrl,
    };
  }

  // 8. 自社記事とのマッチング（スラッグ、自動ID、タイトルに対応）
  const segments = cleanPath.split('/').filter(Boolean);
  const slugFromUrl = segments[segments.length - 1] || '';
  const lowerSlugFromUrl = slugFromUrl.toLowerCase();

  const matched = articles.find((a) => {
    const candidates = new Set<string>();
    const rawSlug = (a.payload?.slug || '').trim();
    if (rawSlug) {
      candidates.add(rawSlug);
      try {
        candidates.add(decodeURIComponent(rawSlug));
      } catch {}
    }
    if (a.id) {
      candidates.add(a.id);
      candidates.add(a.id.replace(/^article-/, ''));
    }

    for (const candidate of candidates) {
      const lowerCand = candidate.toLowerCase();
      if (!lowerCand) continue;
      if (lowerSlugFromUrl === lowerCand) return true;
      if (cleanPath.toLowerCase().endsWith(`/${lowerCand}`)) return true;
    }
    if (a.title && (cleanPath.includes(a.title) || raw.includes(encodeURIComponent(a.title)))) return true;
    return false;
  });

  if (matched) {
    return {
      displayName: `📄 ${matched.title}`,
      cleanPath,
      pageType: 'article',
      typeLabel: '自社記事',
      matchedArticleId: matched.id,
      matchedArticleTitle: matched.title,
      fullUrl,
    };
  }

  // 9. 記事にはマッチしなかった一般ページ
  const prettyName = slugFromUrl ? `📄 /${slugFromUrl}` : cleanPath;
  return {
    displayName: prettyName,
    cleanPath,
    pageType: 'other',
    typeLabel: '一般ページ',
    fullUrl,
  };
}

export function buildSeoTargetKey(
  targetOrUrl: string,
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = [],
  explicitType?: 'page' | 'query' | 'other',
): string {
  const cleaned = (targetOrUrl || '').trim().replace(/^\d{4}-\d{2}-\d{2}\s+/, '');
  if (!cleaned) return '';
  if (explicitType === 'query') {
    return `query:${cleaned.replace(/^🔍\s*/, '').trim().toLowerCase()}`;
  }
  const resolved = resolvePageInfo(cleaned, articles);
  if (resolved.pageType === 'query') {
    return `query:${resolved.cleanPath.replace(/^🔍\s*/, '').trim().toLowerCase()}`;
  }
  if (resolved.cleanPath) {
    return `page:${resolved.cleanPath.toLowerCase()}`;
  }
  return `other:${cleaned.toLowerCase()}`;
}

export function buildDeterministicSeoRecordId(targetKey: string): string {
  // FNV-1a 32bit hash + readable ASCII suffix
  let hash = 0x811c9dc5;
  for (let i = 0; i < targetKey.length; i++) {
    hash ^= targetKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const slug = targetKey
    .replace(/^(page|query|other):/, '$1-')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `seo-key-${slug || 'item'}-${hex}`;
}

export interface MergeableSeoItem {
  target: string;
  targetType: 'page' | 'query' | 'other';
  impressions: number;
  clicks: number;
  avgPosition: number;
  ctr: number;
  matchedArticleId?: string;
  matchedArticleTitle?: string;
  resolvedTitle?: string;
  cleanPath?: string;
}

/**
 * 同一パス（末尾スラッシュ有無・UTMパラメータ有無・旧URLなど）の受信SEO行を1件に正規化統合する
 */
export function mergeIncomingSeoRows(
  rows: MergeableSeoItem[],
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = [],
): Array<MergeableSeoItem & { targetKey: string; canonicalUrl?: string }> {
  const grouped = new Map<
    string,
    {
      item: MergeableSeoItem & { targetKey: string; canonicalUrl?: string };
      weightedPosSum: number;
      posWeightSum: number;
      fallbackPosSum: number;
      fallbackCount: number;
    }
  >();

  for (const row of rows) {
    const resolved = resolvePageInfo(row.target, articles);
    const targetType = resolved.pageType === 'query' ? 'query' : row.targetType;
    const targetKey = buildSeoTargetKey(row.target, articles, targetType);
    if (!targetKey) continue;

    const imp = Math.max(0, Number(row.impressions) || 0);
    const clicks = Math.max(0, Number(row.clicks) || 0);
    const pos = Number(row.avgPosition) || 0;
    const canonicalUrl = targetType === 'query' ? undefined : resolved.fullUrl || buildCanonicalHpUrl(row.target);

    const existing = grouped.get(targetKey);
    if (!existing) {
      grouped.set(targetKey, {
        item: {
          ...row,
          target: canonicalUrl || row.target,
          targetType,
          impressions: imp,
          clicks,
          avgPosition: Math.round(pos * 10) / 10,
          ctr: imp > 0 ? Math.round((clicks / imp) * 1000) / 10 : Math.round((Number(row.ctr) || 0) * 10) / 10,
          matchedArticleId: row.matchedArticleId || resolved.matchedArticleId,
          matchedArticleTitle: row.matchedArticleTitle || resolved.matchedArticleTitle,
          resolvedTitle: resolved.displayName || row.resolvedTitle,
          cleanPath: resolved.cleanPath || row.cleanPath,
          targetKey,
          canonicalUrl,
        },
        weightedPosSum: pos > 0 && imp > 0 ? pos * imp : 0,
        posWeightSum: pos > 0 && imp > 0 ? imp : 0,
        fallbackPosSum: pos > 0 ? pos : 0,
        fallbackCount: pos > 0 ? 1 : 0,
      });
      continue;
    }

    existing.item.impressions += imp;
    existing.item.clicks += clicks;
    if (pos > 0 && imp > 0) {
      existing.weightedPosSum += pos * imp;
      existing.posWeightSum += imp;
    }
    if (pos > 0) {
      existing.fallbackPosSum += pos;
      existing.fallbackCount += 1;
    }
    if (!existing.item.matchedArticleId && (row.matchedArticleId || resolved.matchedArticleId)) {
      existing.item.matchedArticleId = row.matchedArticleId || resolved.matchedArticleId;
      existing.item.matchedArticleTitle = row.matchedArticleTitle || resolved.matchedArticleTitle;
    }
    const mergedImp = existing.item.impressions;
    const mergedClicks = existing.item.clicks;
    const avgPos =
      existing.posWeightSum > 0
        ? existing.weightedPosSum / existing.posWeightSum
        : existing.fallbackCount > 0
        ? existing.fallbackPosSum / existing.fallbackCount
        : 0;
    existing.item.avgPosition = Math.round(avgPos * 10) / 10;
    existing.item.ctr = mergedImp > 0 ? Math.round((mergedClicks / mergedImp) * 1000) / 10 : 0;
  }

  return Array.from(grouped.values()).map((entry) => entry.item);
}

export interface StoredSeoRecordLike {
  id: string;
  title: string;
  payload: Record<string, string>;
  updated_at: string;
}

export function getSeoRecordDedupKey(
  record: StoredSeoRecordLike,
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = [],
): string {
  const pageUrl = (record.payload?.pageUrl || '').trim();
  const cleanPath = (record.payload?.cleanPath || '').trim();
  const query = (record.payload?.query || '').trim();
  const source = (record.payload?.source || '').trim();

  if (query) {
    return buildSeoTargetKey(query, articles, 'query');
  }
  if (pageUrl || cleanPath) {
    return buildSeoTargetKey(pageUrl || cleanPath, articles, 'page');
  }
  if (source === 'gsc_api' || source === 'csv') {
    const inferred = record.title.replace(/^\d{4}-\d{2}-\d{2}\s+/, '').trim();
    if (inferred) return buildSeoTargetKey(inferred, articles);
  }
  // 手動記録は記事ID+タイトルが同じ場合でも意図的な月次メモを消さないためID単位で保持
  return `manual:${record.id}`;
}

/**
 * DBに保存済みのSEOレコード配列から同一ページ・同一クエリの重複を取り除く
 */
export function deduplicateStoredSeoRecords<T extends StoredSeoRecordLike>(
  records: T[],
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = [],
): { unique: T[]; duplicateIds: string[]; keyToRecord: Map<string, T> } {
  const keyToRecord = new Map<string, T>();
  const duplicateIds: string[] = [];

  // updated_at 降順（新しいものを優先保持）で走査
  const sorted = [...records].sort((a, b) =>
    String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
  );

  for (const record of sorted) {
    const key = getSeoRecordDedupKey(record, articles);
    if (!keyToRecord.has(key)) {
      keyToRecord.set(key, record);
    } else {
      duplicateIds.push(record.id);
    }
  }

  return {
    unique: Array.from(keyToRecord.values()),
    duplicateIds,
    keyToRecord,
  };
}

export interface ParseCsvResult {
  sourceType: 'gsc_pages' | 'gsc_queries' | 'ga4_pages' | 'generic';
  rows: ParsedSeoRow[];
  totalImpressions: number;
  totalClicks: number;
  errors: string[];
}

/**
 * CSVの1行をパース（ダブルクォート対応）
 */
export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Search Console / GA4 のCSVテキストを解析（同一ページの表記ゆれ重複も統合）
 */
export function parseSeoCsv(
  csvText: string,
  articles: Array<{ id: string; title: string; payload?: { slug?: string } }> = []
): ParseCsvResult {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return { sourceType: 'generic', rows: [], totalImpressions: 0, totalClicks: 0, errors: ['CSVデータが空またはヘッダー行がありません。'] };
  }

  const headerLine = lines[0];
  const headers = parseCsvLine(headerLine).map((h) => h.toLowerCase());

  // 列インデックスの特定
  let targetIdx = -1;
  let targetType: 'page' | 'query' | 'other' = 'page';
  let clicksIdx = -1;
  let impIdx = -1;
  let ctrIdx = -1;
  let posIdx = -1;

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    if (/top pages|上位のページ|ページ|page path|page|url/.test(h)) {
      targetIdx = i;
      targetType = 'page';
    } else if (/top queries|上位のクエリ|クエリ|query|search query|検索キーワード/.test(h)) {
      targetIdx = i;
      targetType = 'query';
    } else if (/clicks|クリック数|クリック/.test(h)) {
      clicksIdx = i;
    } else if (/impressions|表示回数|インプレッション|views|表示/.test(h)) {
      impIdx = i;
    } else if (/ctr|クリック率/.test(h)) {
      ctrIdx = i;
    } else if (/position|掲載順位|平均掲載順位|順位/.test(h)) {
      posIdx = i;
    }
  }

  if (targetIdx === -1 && (clicksIdx !== -1 || impIdx !== -1)) {
    targetIdx = 0;
  }

  if (targetIdx === -1) {
    return {
      sourceType: 'generic',
      rows: [],
      totalImpressions: 0,
      totalClicks: 0,
      errors: ['ページURLまたはクエリ列が見つかりませんでした。Search ConsoleのエクスポートCSVをご確認ください。'],
    };
  }

  const sourceType = targetType === 'query' ? 'gsc_queries' : 'gsc_pages';
  const rawRows: MergeableSeoItem[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length <= targetIdx) continue;

    const rawTarget = cols[targetIdx] || '';
    if (!rawTarget) continue;

    const clicks = clicksIdx !== -1 ? parseInt(cols[clicksIdx]?.replace(/,/g, '') || '0', 10) || 0 : 0;
    const impressions = impIdx !== -1 ? parseInt(cols[impIdx]?.replace(/,/g, '') || '0', 10) || 0 : 0;
    let ctr = ctrIdx !== -1 ? parseFloat(cols[ctrIdx]?.replace(/[%,\s]/g, '') || '0') || 0 : 0;
    if (!ctr && impressions > 0) {
      ctr = Math.round((clicks / impressions) * 1000) / 10;
    }
    const avgPosition = posIdx !== -1 ? parseFloat(cols[posIdx]?.replace(/,/g, '') || '0') || 0 : 0;

    const resolved = resolvePageInfo(rawTarget, articles);
    rawRows.push({
      target: rawTarget,
      targetType: resolved.pageType === 'query' ? 'query' : targetType,
      impressions,
      clicks,
      avgPosition: Math.round(avgPosition * 10) / 10,
      ctr: Math.round(ctr * 10) / 10,
      matchedArticleId: resolved.matchedArticleId,
      matchedArticleTitle: resolved.matchedArticleTitle,
      resolvedTitle: resolved.displayName,
      cleanPath: resolved.cleanPath,
    });
  }

  const mergedRows: ParsedSeoRow[] = mergeIncomingSeoRows(rawRows, articles).map((item) => ({
    target: item.target,
    targetType: item.targetType,
    impressions: item.impressions,
    clicks: item.clicks,
    avgPosition: item.avgPosition,
    ctr: item.ctr,
    matchedArticleId: item.matchedArticleId,
    matchedArticleTitle: item.matchedArticleTitle,
    resolvedTitle: item.resolvedTitle,
    cleanPath: item.cleanPath,
  }));

  const totalImpressions = mergedRows.reduce((sum, r) => sum + r.impressions, 0);
  const totalClicks = mergedRows.reduce((sum, r) => sum + r.clicks, 0);

  return {
    sourceType,
    rows: mergedRows,
    totalImpressions,
    totalClicks,
    errors: [],
  };
}

export interface ArticleSeoReadiness {
  score: number;
  titleLength: number;
  hasMetaDescription: boolean;
  hasSlug: boolean;
  hasEyecatch: boolean;
  hasKeyword: boolean;
  issues: string[];
}

export function evaluateArticleSeoReadiness(article: {
  title: string;
  payload?: Record<string, any>;
}): ArticleSeoReadiness {
  const p = article.payload || {};
  const titleLength = (article.title || '').trim().length;
  const hasTitle = titleLength > 0;
  const hasMetaDescription = Boolean(String(p.metaDescription || p.excerpt || '').trim());
  const hasSlug = Boolean(String(p.slug || '').trim());
  const hasEyecatch = Boolean(String(p.heroImage || p.thumbnailUrl || p.thumbnail || p.image || '').trim());
  const hasKeyword = Boolean(
    String(p.keyword || '').trim() ||
      (Array.isArray(p.keywords)
        ? p.keywords.some((k: any) => String(k || '').trim().length > 0)
        : String(p.keywords || '').trim().length > 0),
  );

  const issues: string[] = [];
  if (!hasTitle) issues.push('タイトル未設定');
  if (!hasMetaDescription) issues.push('メタ説明未設定');
  if (!hasSlug) issues.push('スラッグ未設定');
  if (!hasEyecatch) issues.push('OGP画像未指定');
  if (!hasKeyword) issues.push('狙うKW未設定');

  const score =
    (hasTitle ? 25 : 0) +
    (hasMetaDescription ? 25 : 0) +
    (hasSlug ? 15 : 0) +
    (hasEyecatch ? 20 : 0) +
    (hasKeyword ? 15 : 0);

  return {
    score,
    titleLength,
    hasMetaDescription,
    hasSlug,
    hasEyecatch,
    hasKeyword,
    issues,
  };
}

export function findSeoRecordForArticle<T extends StoredSeoRecordLike>(
  seoRecords: T[],
  article: { id: string; title: string; payload?: { slug?: string } },
): T | undefined {
  return seoRecords.find((record) => {
    if (record.payload?.articleId && record.payload.articleId === article.id) {
      return true;
    }
    const target = (record.payload?.pageUrl || record.payload?.cleanPath || '').trim();
    if (!target) return false;
    const resolved = resolvePageInfo(target, [article]);
    return resolved.matchedArticleId === article.id;
  });
}

export function findSeoRecordForPath<T extends StoredSeoRecordLike>(
  seoRecords: T[],
  targetPath: string,
): T | undefined {
  const normalizedTarget = canonicalizePathname(targetPath);
  return seoRecords.find((record) => {
    const raw = (record.payload?.pageUrl || record.payload?.cleanPath || '').trim();
    if (!raw) return false;
    const resolved = resolvePageInfo(raw);
    return resolved.cleanPath.toLowerCase() === normalizedTarget.toLowerCase();
  });
}

