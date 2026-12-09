import type { ResearchProduct } from './contentResearchContext';

export interface HpProductCandidate {
  title: string;
  status?: string | null;
  payload?: Record<string, string>;
}

export interface HpRelatedServiceOption {
  label: string;
  href: string;
}

export const HP_RELATED_SERVICE_OPTIONS: HpRelatedServiceOption[] = [
  { label: '指定なし（自動判定・既定）', href: '' },
  { label: '経営戦略・利益改善顧問 (/services/strategy/)', href: '/services/strategy/' },
  { label: '業務改善・IT・DX・AI顧問 (/services/it-dx/)', href: '/services/it-dx/' },
  { label: 'システム構築・業務自動化 (/services/system/)', href: '/services/system/' },
  { label: 'マーケティング戦略・集客導線構築 (/services/marketing/)', href: '/services/marketing/' },
  { label: '新規事業の企画・立ち上げ支援 (/services/new-business/)', href: '/services/new-business/' },
  { label: '介護保険外サービス開業パッケージ (/services/care-package/)', href: '/services/care-package/' },
  { label: '商品・ツール一覧 (/products/)', href: '/products/' },
  { label: '支援サービス一覧 (/services/)', href: '/services/' },
];

const CATEGORY_FALLBACK_HREF: Record<string, string> = {
  '経営改善・利益改善': '/services/strategy/',
  '業務改善・業務効率化': '/services/it-dx/',
  'マーケティング・集客': '/services/marketing/',
  'IT・DX・AI活用': '/services/system/',
  '新規事業・事業づくり': '/services/new-business/',
};

function normalizeTitleKey(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s　・／/（）()【】\[\]「」『』\-ー_]+/g, '');
}

export function normalizeRelatedServiceHref(href?: string | null): string {
  const clean = String(href || '').trim();
  if (!clean) return '';
  if (!clean.startsWith('/')) return clean;
  const [pathAndQuery, hash = ''] = clean.split('#');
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

export function inferRelatedServiceHrefFromText(text?: string | null, category?: string | null): string {
  const normalized = String(text || '').trim().toLowerCase();

  if (/(介護|保険外|シニア|生活支援|開業パッケージ|アシスタ)/.test(normalized)) {
    return '/services/care-package/';
  }
  if (/(新規事業|立ち上げ|事業開発|ターンキー)/.test(normalized)) {
    return '/services/new-business/';
  }
  if (/(システム|自動化|gas|api|アプリ|ツール|開発|スプレッドシート|プログラム)/.test(normalized)) {
    return '/services/system/';
  }
  if (/(マーケ|集客|sns|line|導線|広告|ホームページ|web集客|lp)/.test(normalized)) {
    return '/services/marketing/';
  }
  if (/(it|dx|ai|生成ai|chatgpt|業務改善|効率化|属人化|マニュアル|標準化)/.test(normalized)) {
    return '/services/it-dx/';
  }
  if (/(経営|利益|戦略|財務|粗利|採算|顧問)/.test(normalized)) {
    return '/services/strategy/';
  }

  return CATEGORY_FALLBACK_HREF[String(category || '').trim()] || '/services/strategy/';
}

export function resolveRelatedServiceForProduct(params: {
  product: ResearchProduct;
  hpProducts?: HpProductCandidate[];
  category?: string | null;
}): { name: string; href: string } {
  const productName = String(params.product.product_name || '').trim();
  const productKey = normalizeTitleKey(productName);
  const hpCandidates = Array.isArray(params.hpProducts) ? params.hpProducts : [];

  const isPublishedHp = (item: HpProductCandidate) =>
    ['公開', 'published', '公開済み'].includes(String(item.status || item.payload?.publishStatus || ''));

  const sortedCandidates = [...hpCandidates].sort((a, b) => Number(isPublishedHp(b)) - Number(isPublishedHp(a)));

  const matchedHpProduct = sortedCandidates.find((item) => {
    const candidateKey = normalizeTitleKey(item.title);
    if (!candidateKey || !productKey) return false;
    if (candidateKey === productKey) return true;
    if (productKey.length >= 4 && candidateKey.length >= 4) {
      return candidateKey.includes(productKey) || productKey.includes(candidateKey);
    }
    return false;
  });

  if (matchedHpProduct) {
    const rawHref = normalizeRelatedServiceHref(matchedHpProduct.payload?.href);
    if (rawHref) {
      return { name: productName, href: rawHref };
    }
    if (isPublishedHp(matchedHpProduct)) {
      return { name: productName, href: '/products/' };
    }
  }

  const combinedText = [
    productName,
    params.product.description,
    params.product.summary,
    params.product.features,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    name: productName,
    href: inferRelatedServiceHrefFromText(combinedText, params.category),
  };
}

export function resolveArticleRelatedServicePayload(params: {
  productId?: string | null;
  products: ResearchProduct[];
  hpProducts?: HpProductCandidate[];
  category?: string | null;
  currentRelatedServiceName?: string | null;
  currentRelatedServiceHref?: string | null;
}): { relatedServiceName: string; relatedServiceHref: string } {
  const cleanName = String(params.currentRelatedServiceName || '').trim();
  const cleanHref = normalizeRelatedServiceHref(params.currentRelatedServiceHref);
  const selectedProduct = params.productId
    ? params.products.find((p) => p.id === params.productId)
    : undefined;

  if (cleanName) {
    if (cleanHref) {
      return { relatedServiceName: cleanName, relatedServiceHref: cleanHref };
    }
    if (selectedProduct) {
      const resolved = resolveRelatedServiceForProduct({
        product: selectedProduct,
        hpProducts: params.hpProducts,
        category: params.category,
      });
      return { relatedServiceName: cleanName, relatedServiceHref: resolved.href };
    }
    return {
      relatedServiceName: cleanName,
      relatedServiceHref: inferRelatedServiceHrefFromText(cleanName, params.category),
    };
  }

  if (selectedProduct) {
    const resolved = resolveRelatedServiceForProduct({
      product: selectedProduct,
      hpProducts: params.hpProducts,
      category: params.category,
    });
    return {
      relatedServiceName: resolved.name,
      relatedServiceHref: resolved.href,
    };
  }

  return {
    relatedServiceName: '',
    relatedServiceHref: cleanHref,
  };
}
