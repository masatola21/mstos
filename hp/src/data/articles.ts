import { supabase } from '../lib/supabase';
import { LEGACY_TEMPLATE_FULL_BODY_MAP } from './legacyTemplateBodies';

export interface Article {
  id?: string;
  slug: string;
  title: string;
  metaTitle?: string;
  category: '経営改善・利益改善' | '業務改善・業務効率化' | 'マーケティング・集客' | 'IT・DX・AI活用' | '新規事業・事業づくり' | string;
  categorySlug: 'management' | 'operations' | 'marketing' | 'it-dx' | 'new-business' | string;
  publishedAt: string;
  updatedAt?: string;
  date?: string;
  summary: string;
  description?: string;
  content: string[];
  heroImage: string;
  videoUrl?: string;
  keyword?: string;
  thumbnailTheme?: {
    bgGradient: string;
    icon: string;
    accentColor: string;
  };
  relatedService?: {
    name: string;
    href: string;
  };
}

export const CATEGORY_IMAGE_MAP: Record<string, string> = {
  management: '/images/service-strategy.jpg',
  operations: '/images/service-it-dx.jpg',
  marketing: '/images/service-marketing.jpg',
  'it-dx': '/images/service-system.jpg',
  'new-business': '/images/service-care-package.jpg',
};
export const DEFAULT_HERO_IMAGE = '/images/hero-consulting.jpg';

// 記事テーマに合致する専用サムネイル指定（DB側で個別画像が未設定の場合に適用）
export const SLUG_IMAGE_MAP: Record<string, string> = {
  'senior-support-turnkey-business': '/images/media-senior-support.jpg',
  'ogaki-profit-management-improvement': '/images/media-company-car.jpg',
  'profit-improvement-bottleneck': '/images/service-strategy.jpg',
  '1796140404063-diwcuy': '/images/dashboard_sample.png',
};

const CATEGORY_IMAGE_POOL: Record<string, string[]> = {
  management: [
    '/images/media-succession.jpg',
    '/images/consulting-meeting.jpg',
    '/images/service-strategy.jpg',
    '/images/hero-consulting.jpg',
  ],
  operations: [
    '/images/service-it-dx.jpg',
    '/images/service-care-package.jpg',
    '/images/system-blueprint.jpg',
    '/images/hp-banner-lab-v3.png',
  ],
  marketing: [
    '/images/service-marketing.jpg',
    '/images/hp-banner-lab-v3.png',
    '/images/consulting-meeting.jpg',
  ],
  'it-dx': [
    '/images/service-system.jpg',
    '/images/hero-automated-os.jpg',
    '/images/dashboard_sample.png',
  ],
  'new-business': [
    '/images/media-senior-support.jpg',
    '/images/service-care-package.jpg',
    '/images/consulting-meeting.jpg',
    '/images/hero-consulting.jpg',
  ],
};

const GLOBAL_IMAGE_POOL: string[] = [
  '/images/media-succession.jpg',
  '/images/media-company-car.jpg',
  '/images/media-senior-support.jpg',
  '/images/service-strategy.jpg',
  '/images/consulting-meeting.jpg',
  '/images/hero-consulting.jpg',
  '/images/hero-automated-os.jpg',
  '/images/service-it-dx.jpg',
  '/images/service-system.jpg',
  '/images/system-blueprint.jpg',
  '/images/service-marketing.jpg',
  '/images/service-care-package.jpg',
  '/images/dashboard_sample.png',
  '/images/hp-banner-lab-v3.png',
];

function normalizeSortableDate(raw?: string): string {
  const target = (raw || '').trim();
  const m = target.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (!m) return '0000-00-00';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

export const CATEGORY_MAP: Record<string, { name: Article['category']; slug: Article['categorySlug'] }> = {
  management: { name: '経営改善・利益改善', slug: 'management' },
  operations: { name: '業務改善・業務効率化', slug: 'operations' },
  marketing: { name: 'マーケティング・集客', slug: 'marketing' },
  'it-dx': { name: 'IT・DX・AI活用', slug: 'it-dx' },
  'new-business': { name: '新規事業・事業づくり', slug: 'new-business' },
};

// カテゴリごとのサムネイル配色。
// Tailwindは「コード内にそのまま書かれたクラス名」しか出力しないため、
// DBに保存された色指定は使わず、ここにリテラルで定義する（白抜けの防止）。
export const CATEGORY_THEME: Record<string, { bgGradient: string; accentColor: string }> = {
  management: { bgGradient: 'from-blue-900 to-slate-900', accentColor: 'text-brand-300' },
  operations: { bgGradient: 'from-slate-800 to-slate-950', accentColor: 'text-slate-300' },
  marketing: { bgGradient: 'from-emerald-950 to-slate-900', accentColor: 'text-emerald-300' },
  'it-dx': { bgGradient: 'from-brand-900 to-slate-900', accentColor: 'text-brand-300' },
  'new-business': { bgGradient: 'from-amber-950 to-slate-900', accentColor: 'text-amber-300' },
};
const DEFAULT_THEME = { bgGradient: 'from-brand-900 to-slate-900', accentColor: 'text-brand-300' };

// 直書き記事（空配列。Supabase直接連携）
export const ARTICLES: Article[] = [];

const LIGHTWEIGHT_ARTICLE_SELECT = [
  'id',
  'title',
  'status',
  'created_at',
  'updated_at',
  'slug:payload->>slug',
  'category:payload->>category',
  'publishedDate:payload->>publishedDate',
  'metaTitle:payload->>metaTitle',
  'metaDescription:payload->>metaDescription',
  'excerpt:payload->>excerpt',
  'summary:payload->>summary',
  'heroImage:payload->>heroImage',
  'thumbnailUrl:payload->>thumbnailUrl',
  'thumbnail:payload->>thumbnail',
  'image:payload->>image',
  'videoUrl:payload->>videoUrl',
  'keyword:payload->>keyword',
  'icon:payload->>icon',
  'publishStatus:payload->>publishStatus',
  'relatedServiceName:payload->>relatedServiceName',
  'relatedServiceHref:payload->>relatedServiceHref',
].join(',');

/**
 * Supabase（mstosのAI集客運用）から公開中の最新記事を取得する
 * !supabase、取得エラー、catch ではフォールバックせず例外を投げてビルドを失敗させる（空のHPを公開しないため）
 * 0件は正常として [] を返す
 */
export async function getLiveArticles(options?: { includeBody?: boolean }): Promise<Article[]> {
  if (!supabase) {
    throw new Error('Supabase client is not initialized. Please ensure PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY are configured.');
  }

  const includeBody = options?.includeBody !== false;
  const selectColumns = includeBody ? '*' : LIGHTWEIGHT_ARTICLE_SELECT;

  const { data, error } = await supabase
    .from('mst_ai_acquisition_records')
    .select(selectColumns)
    .eq('record_type', 'article')
    .order('updated_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to load articles from Supabase: ${error.message} (code: ${error.code})`);
  }

  if (!data || data.length === 0) {
    return [];
  }

  // Supabaseから取得した記事を Article 型に変換
  const mapped: Array<Article & { _hasExplicitImage: boolean }> = data
    .filter((row: any) => {
      const payload = row.payload || row;
      const status = row.status || payload.publishStatus || '';
      return ['公開', 'published', '公開済み'].includes(status);
    })
    .map((row: any) => {
      const p = row.payload || row;
      const slug = p.slug || row.id || `article-${row.created_at?.slice(0, 10)}`;
      const category = p.category || '経営改善・利益改善';
      const categorySlug =
        Object.values(CATEGORY_MAP).find((c) => c.name === category)?.slug || 'management';

      // 本文を行単位の配列に変換（初期テンプレート要約版のみの場合は完全版本文で補完）
      let contentLines: string[] = [];
      let rawBody = '';
      if (includeBody) {
        const dbBody = String(p.body || p.content || '').trim();
        const legacyFullBody = LEGACY_TEMPLATE_FULL_BODY_MAP[slug];
        rawBody = legacyFullBody && dbBody.length < 600 ? legacyFullBody : dbBody;
        contentLines = rawBody
          .split(/\n\n+|\r\n\r\n+/)
          .map((s: string) => s.trim())
          .filter(Boolean);
      }

      const publishedAt = p.publishedDate || row.created_at?.slice(0, 10)?.replace(/-/g, '.') || '2026.10.29';
      const summary = p.metaDescription || p.excerpt || p.summary || '';
      const explicitHeroImage = String(p.heroImage || p.thumbnailUrl || p.thumbnail || p.image || '').trim();
      const slugMappedImage = SLUG_IMAGE_MAP[slug] || '';
      const resolvedExplicitOrSlugImage = explicitHeroImage || slugMappedImage;
      const heroImage = resolvedExplicitOrSlugImage || CATEGORY_IMAGE_MAP[categorySlug] || DEFAULT_HERO_IMAGE;

      const keywordText =
        typeof p.keyword === 'string' && p.keyword.trim()
          ? p.keyword.trim()
          : Array.isArray(p.keywords)
            ? p.keywords.map((k: any) => String(k || '').trim()).filter(Boolean).join(', ')
            : typeof p.keywords === 'string' && p.keywords.trim()
              ? p.keywords.trim()
              : undefined;

      return {
        id: row.id,
        slug,
        title: row.title || p.metaTitle || '無題の記事',
        metaTitle: typeof p.metaTitle === 'string' && p.metaTitle.trim() ? p.metaTitle.trim() : undefined,
        category,
        categorySlug,
        publishedAt,
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : typeof row.created_at === 'string' ? row.created_at : undefined,
        date: publishedAt,
        summary,
        description: summary,
        heroImage,
        _hasExplicitImage: Boolean(resolvedExplicitOrSlugImage),
        videoUrl: typeof p.videoUrl === 'string' && p.videoUrl.trim() ? p.videoUrl.trim() : undefined,
        keyword: keywordText,
        content: includeBody ? (contentLines.length > 0 ? contentLines : [rawBody]) : [],
        thumbnailTheme: {
          bgGradient: (CATEGORY_THEME[categorySlug] || DEFAULT_THEME).bgGradient,
          icon: p.icon || 'file-text',
          accentColor: (CATEGORY_THEME[categorySlug] || DEFAULT_THEME).accentColor,
        },
        relatedService: p.relatedServiceName
          ? {
              name: p.relatedServiceName,
              href: normalizeInternalHref(p.relatedServiceHref || '/services/'),
            }
          : {
              name: '経営戦略・利益改善顧問',
              href: '/services/strategy/',
            },
      };
    });

  // 公開日の新しい順（同日の場合は更新日時の新しい順）にソート
  mapped.sort((a, b) => {
    const dateCmp = normalizeSortableDate(b.publishedAt).localeCompare(normalizeSortableDate(a.publishedAt));
    if (dateCmp !== 0) return dateCmp;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  // サムネイル重複を解消（明示設定・記事別専用画像がある記事を優先し、未設定記事にはカテゴリ別プールから未使用画像を割り当て）
  const usedImages = new Set<string>();
  for (const item of mapped) {
    if (item._hasExplicitImage && item.heroImage) {
      usedImages.add(item.heroImage);
    }
  }

  let globalFallbackCursor = 0;
  const remoteArticles: Article[] = mapped.map(({ _hasExplicitImage, ...article }) => {
    if (_hasExplicitImage) {
      return article;
    }
    const candidates = [
      ...(CATEGORY_IMAGE_POOL[article.categorySlug] || []),
      ...GLOBAL_IMAGE_POOL,
    ];
    const picked = candidates.find((img) => !usedImages.has(img));
    const resolvedImage =
      picked ||
      GLOBAL_IMAGE_POOL[globalFallbackCursor++ % GLOBAL_IMAGE_POOL.length] ||
      DEFAULT_HERO_IMAGE;
    usedImages.add(resolvedImage);
    return {
      ...article,
      heroImage: resolvedImage,
    };
  });

  return remoteArticles;
}

export async function getLiveRelatedServiceBySlug(
  slug: string
): Promise<{ name: string; href: string } | null> {
  if (!supabase) return null;
  const clean = (slug || '').trim().replace(/^\/+|\/+$/g, '');
  if (!clean || !/^[a-zA-Z0-9_-]+$/.test(clean)) return null;

  const { data, error } = await supabase
    .from('mst_ai_acquisition_records')
    .select('id,relatedServiceName:payload->>relatedServiceName,relatedServiceHref:payload->>relatedServiceHref')
    .eq('record_type', 'article')
    .or(`id.eq.${clean},payload->>slug.eq.${clean}`)
    .limit(1);

  if (error || !data || data.length === 0) return null;
  const row: any = data[0];
  if (!row.relatedServiceName) return null;
  return {
    name: String(row.relatedServiceName),
    href: normalizeInternalHref(String(row.relatedServiceHref || '/services/')),
  };
}

export async function getLiveArticleBySlug(slug: string): Promise<Article | null> {
  const clean = (slug || '').trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return null;
  const articles = await getLiveArticles();
  const normalized = clean.toLowerCase();
  return (
    articles.find((a) => a.slug === clean || a.slug.toLowerCase() === normalized) ||
    articles.find((a) => a.id === clean) ||
    null
  );
}

function normalizeInternalHref(href: string): string {
  if (!href.startsWith('/')) return href;
  const [pathAndQuery, hash = ''] = href.split('#');
  const [pathname, query = ''] = pathAndQuery.split('?');
  const resolvedPath =
    pathname === '/care-package' || pathname === '/care-package/'
      ? '/services/care-package/'
      : pathname;
  if (!resolvedPath || resolvedPath === '/' || resolvedPath.endsWith('/') || /\.[a-z0-9]+$/i.test(resolvedPath)) {
    return `${resolvedPath}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;
  }
  return `${resolvedPath}/${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;
}
