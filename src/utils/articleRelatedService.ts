export interface HpRelatedServiceOption {
  label: string;
  href: string;
  name: string;
}

export const HP_RELATED_SERVICE_OPTIONS: HpRelatedServiceOption[] = [
  { label: '規定: 経営戦略・利益改善顧問 (/services/strategy)', href: '/services/strategy', name: '経営戦略・利益改善顧問' },
  { label: 'IT・DX・業務効率化支援 (/services/it-dx)', href: '/services/it-dx', name: 'IT・DX・業務効率化支援' },
  { label: 'システム構築・AI導入 (/services/system)', href: '/services/system', name: 'システム構築・AI導入' },
  { label: '集客・Webマーケティング支援 (/services/marketing)', href: '/services/marketing', name: '集客・Webマーケティング支援' },
  { label: '新規事業開発・企画伴走 (/services/new-business)', href: '/services/new-business', name: '新規事業開発・企画伴走' },
  { label: '介護事業・保険外サービス開発 (/services/care-package)', href: '/services/care-package', name: '介護保険外ビジネス開発パック' },
  { label: 'サービス一覧トップ (/services)', href: '/services', name: 'MST提供サービス一覧' },
];

function inferServiceFromCategoryOrTitle(text?: string | null): { name: string; href: string } {
  const s = String(text || '').toLowerCase();
  if (s.includes('介護') || s.includes('福祉') || s.includes('ケア') || s.includes('保険外')) {
    return { name: '介護保険外ビジネス開発パック', href: '/services/care-package' };
  }
  if (s.includes('システム') || s.includes('ai') || s.includes('開発') || s.includes('自動化')) {
    return { name: 'システム構築・AI導入', href: '/services/system' };
  }
  if (s.includes('it') || s.includes('dx') || s.includes('業務改善') || s.includes('効率化')) {
    return { name: 'IT・DX・業務効率化支援', href: '/services/it-dx' };
  }
  if (s.includes('マーケ') || s.includes('集客') || s.includes('sns') || s.includes('seo')) {
    return { name: '集客・Webマーケティング支援', href: '/services/marketing' };
  }
  if (s.includes('新規事業') || s.includes('立ち上げ')) {
    return { name: '新規事業開発・企画伴走', href: '/services/new-business' };
  }
  return { name: '経営戦略・利益改善顧問', href: '/services/strategy' };
}

export function resolveRelatedServiceForProduct(input: {
  product?: { id?: string; product_name?: string; product_type?: string | null } | null;
  hpProducts?: Array<{ id?: string; title?: string; payload?: Record<string, any> }>;
  category?: string | null;
}): { name: string; href: string } {
  const prodName = String(input.product?.product_name || '').trim();
  const matchedHp = (input.hpProducts || []).find(
    (hp) => hp.payload?.productId === input.product?.id || (prodName && hp.title?.includes(prodName)),
  );
  if (matchedHp?.payload?.href) {
    return {
      name: prodName || matchedHp.title || 'MST提供サービス',
      href: String(matchedHp.payload.href),
    };
  }
  const inferred = inferServiceFromCategoryOrTitle(`${prodName} ${input.product?.product_type || ''} ${input.category || ''}`);
  return {
    name: prodName || inferred.name,
    href: inferred.href,
  };
}

export function resolveArticleRelatedServicePayload(input: {
  productId?: string | null;
  products?: Array<{ id: string; product_name: string; product_type?: string | null }>;
  hpProducts?: Array<{ id?: string; title?: string; payload?: Record<string, any> }>;
  category?: string | null;
  currentRelatedServiceName?: string | null;
  currentRelatedServiceHref?: string | null;
}): { relatedServiceName: string; relatedServiceHref: string } {
  const currentName = String(input.currentRelatedServiceName || '').trim();
  const currentHref = String(input.currentRelatedServiceHref || '').trim();
  if (currentName && currentHref) {
    return { relatedServiceName: currentName, relatedServiceHref: currentHref };
  }

  const product = input.productId
    ? (input.products || []).find((p) => p.id === input.productId) || null
    : null;
  if (product) {
    const resolved = resolveRelatedServiceForProduct({
      product,
      hpProducts: input.hpProducts,
      category: input.category,
    });
    return {
      relatedServiceName: currentName || resolved.name,
      relatedServiceHref: currentHref || resolved.href,
    };
  }

  const inferred = inferServiceFromCategoryOrTitle(input.category);
  return {
    relatedServiceName: currentName || inferred.name,
    relatedServiceHref: currentHref || inferred.href,
  };
}
