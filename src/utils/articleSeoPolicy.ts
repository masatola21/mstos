export interface SmallCompanySeoPreset {
  keyword: string;
  category: string;
  suggestedTitle: string;
  suggestedSlug: string;
  relatedServiceName: string;
  relatedServiceHref: string;
}

export const SMALL_COMPANY_SEO_PRESETS: SmallCompanySeoPreset[] = [
  {
    keyword: '小さな会社のDX',
    category: 'IT・DX・AI活用',
    suggestedTitle: '小さな会社のDXを失敗せずに進める最初の3ステップ【大垣・西濃の中小企業向け】',
    suggestedSlug: 'small-company-dx-guide',
    relatedServiceName: 'IT・DX・業務効率化支援',
    relatedServiceHref: '/services/it-dx',
  },
  {
    keyword: '小さな会社の業務改善',
    category: '業務改善・業務効率化',
    suggestedTitle: '小さな会社の業務改善はどこから始める？属人化を解消する現場実務ガイド',
    suggestedSlug: 'small-company-workflow-improvement',
    relatedServiceName: 'IT・DX・業務効率化支援',
    relatedServiceHref: '/services/it-dx',
  },
  {
    keyword: '小さな会社の利益改善',
    category: '経営改善・利益改善',
    suggestedTitle: '小さな会社の利益改善を実現する粗利管理と固定費見直しの実践手順',
    suggestedSlug: 'small-company-profit-improvement',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy',
  },
  {
    keyword: '小さな会社のAI活用',
    category: 'IT・DX・AI活用',
    suggestedTitle: '小さな会社のAI活用で日常業務を半減させる実務テンプレート集',
    suggestedSlug: 'small-company-ai-utilization',
    relatedServiceName: 'システム構築・AI導入',
    relatedServiceHref: '/services/system',
  },
  {
    keyword: '小さな会社の集客',
    category: 'マーケティング・集客',
    suggestedTitle: '小さな会社の集客はSNSと公式HPの動線設計で決まる',
    suggestedSlug: 'small-company-lead-generation',
    relatedServiceName: '集客・Webマーケティング支援',
    relatedServiceHref: '/services/marketing',
  },
];

export function splitKeywordList(raw?: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(raw.map((item) => String(item || '').trim()).filter(Boolean)),
    );
  }
  if (typeof raw === 'string') {
    return Array.from(
      new Set(
        raw
          .split(/[,、\n]/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    );
  }
  return [];
}

export function matchSmallCompanySeoKeywords(input: {
  title?: string;
  keyword?: string;
  category?: string;
  outline?: string;
  body?: string;
  sourceMemo?: string;
}): string[] {
  const fromExplicit = splitKeywordList(input.keyword);
  const haystack = `${input.title || ''} ${input.keyword || ''} ${input.category || ''} ${input.outline || ''} ${input.body || ''} ${input.sourceMemo || ''}`;
  const matched = [...fromExplicit];

  for (const preset of SMALL_COMPANY_SEO_PRESETS) {
    if (haystack.includes(preset.keyword) && !matched.includes(preset.keyword)) {
      matched.push(preset.keyword);
    }
  }

  if (matched.length === 0) {
    const cat = String(input.category || '');
    if (cat.includes('DX') || cat.includes('AI')) matched.push('小さな会社のDX', '中小企業AI活用');
    else if (cat.includes('業務')) matched.push('小さな会社の業務改善', '業務標準化');
    else if (cat.includes('マーケ') || cat.includes('集客')) matched.push('小さな会社の集客', 'SNS集客動線');
    else if (cat.includes('新規事業')) matched.push('新規事業開発', '介護保険外ビジネス');
    else matched.push('小さな会社の経営改善', '利益改善');
  }

  return Array.from(new Set(matched)).slice(0, 6);
}

export function syncArticleKeywordsPayload(input: {
  title?: string;
  keyword?: string;
  keywords?: unknown;
  category?: string;
  outline?: string;
  body?: string;
  sourceMemo?: string;
}): { keyword: string; keywords: string[] } {
  const existingList = splitKeywordList(input.keywords);
  const matched = matchSmallCompanySeoKeywords({
    title: input.title,
    keyword: input.keyword,
    category: input.category,
    outline: input.outline,
    body: input.body,
    sourceMemo: input.sourceMemo,
  });
  const merged = Array.from(new Set([...splitKeywordList(input.keyword), ...existingList, ...matched])).slice(0, 8);
  const keywordString = String(input.keyword || '').trim() || merged.join(', ');
  return {
    keyword: keywordString,
    keywords: merged,
  };
}
