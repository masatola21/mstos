export const SMALL_COMPANY_SEO_KEYWORDS = [
  '小さな会社のDX',
  '小さな会社の仕組み化',
  '小さな会社のAI活用',
  '小さな会社の業務改善',
  '小さな会社の経営改善',
  '小さな会社の利益改善',
] as const;

export type SmallCompanySeoKeyword = (typeof SMALL_COMPANY_SEO_KEYWORDS)[number];

export const LOCAL_SEO_REGIONS = ['大垣', '西濃', '岐阜'] as const;

export interface SmallCompanySeoPreset {
  keyword: SmallCompanySeoKeyword;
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
    suggestedTitle: '【大垣・西濃】小さな会社のDXを無理なく進める実践ステップ｜岐阜の中小事業者向けガイド',
    suggestedSlug: 'ogaki-small-company-dx-guide',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
  {
    keyword: '小さな会社の仕組み化',
    category: '経営改善・利益改善',
    suggestedTitle: '【大垣・岐阜】小さな会社の仕組み化で現場が自走する組織へ｜属人化解消と事業承継対策',
    suggestedSlug: 'ogaki-small-company-systematization',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy/',
  },
  {
    keyword: '小さな会社のAI活用',
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・西濃】小さな会社のAI活用を実務に定着させる導入手順と現場での使い方',
    suggestedSlug: 'ogaki-small-company-ai-guide',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    keyword: '小さな会社の業務改善',
    category: '業務改善・業務効率化',
    suggestedTitle: '【大垣・岐阜】小さな会社の業務改善はどこから始める？二重入力と手作業を減らす手順',
    suggestedSlug: 'ogaki-small-company-process-improvement',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    keyword: '小さな会社の経営改善',
    category: '経営改善・利益改善',
    suggestedTitle: '【大垣・西濃】小さな会社の経営改善で見直すべき優先順位と自走体制の作り方',
    suggestedSlug: 'ogaki-small-company-management-improvement',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy/',
  },
  {
    keyword: '小さな会社の利益改善',
    category: '経営改善・利益改善',
    suggestedTitle: '【岐阜・大垣】小さな会社の利益改善に直結する粗利・採算・固定費の見直しポイント',
    suggestedSlug: 'ogaki-small-company-profit-improvement',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy/',
  },
];

const KEYWORD_MATCH_RULES: Array<{
  keyword: SmallCompanySeoKeyword;
  pattern: RegExp;
  categories: string[];
}> = [
  {
    keyword: '小さな会社のDX',
    pattern: /(?:DX|デジタルトランスフォーメーション|デジタル化|ITツール|業務システム|業務アプリ|クラウド化|ペーパーレス|自動化|GAS|ノーコード)/i,
    categories: ['IT・DX・AI活用'],
  },
  {
    keyword: '小さな会社の仕組み化',
    pattern: /(?:仕組み化|仕組化|マニュアル|標準化|属人化|自走|引き継ぎ|事業承継|M&A|回る会社)/i,
    categories: ['業務改善・業務効率化', '経営改善・利益改善', 'マーケティング・集客', '新規事業・事業づくり'],
  },
  {
    keyword: '小さな会社のAI活用',
    pattern: /(?:AI活用|生成AI|ChatGPT|Claude|Gemini|LLM|プロンプト|(?:^|[^a-zA-Z])AI(?:$|[^a-zA-Z]))/i,
    categories: ['IT・DX・AI活用'],
  },
  {
    keyword: '小さな会社の業務改善',
    pattern: /(?:業務改善|業務効率化|効率化|手作業|二重入力|作業時間|残業削減|生産性|オペレーション|現場改善)/i,
    categories: ['業務改善・業務効率化'],
  },
  {
    keyword: '小さな会社の経営改善',
    pattern: /(?:経営改善|経営戦略|経営計画|新規事業|開業支援|資金繰り|組織づくり|マネジメント|顧問|事業づくり|中小企業経営)/i,
    categories: ['経営改善・利益改善', '新規事業・事業づくり'],
  },
  {
    keyword: '小さな会社の利益改善',
    pattern: /(?:利益改善|粗利|収益性|採算|原価|値決め|価格設定|固定費|黒字|キャッシュフロー|利益率|収益の柱)/i,
    categories: ['経営改善・利益改善', 'マーケティング・集客', '新規事業・事業づくり'],
  },
];

const CATEGORY_FALLBACK_KEYWORDS: Record<string, SmallCompanySeoKeyword[]> = {
  'IT・DX・AI活用': ['小さな会社のDX', '小さな会社のAI活用'],
  '業務改善・業務効率化': ['小さな会社の業務改善', '小さな会社の仕組み化'],
  '経営改善・利益改善': ['小さな会社の経営改善', '小さな会社の利益改善'],
  'マーケティング・集客': ['小さな会社の仕組み化', '小さな会社の利益改善'],
  '新規事業・事業づくり': ['小さな会社の経営改善', '小さな会社の利益改善'],
};

export function splitKeywordList(input?: string[] | string | null): string[] {
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v || '').trim())
    : typeof input === 'string'
      ? input.split(/[,、\n]+/).map((v) => v.trim())
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function isSmallCompanySeoKeyword(value: string): value is SmallCompanySeoKeyword {
  return (SMALL_COMPANY_SEO_KEYWORDS as readonly string[]).includes(value.trim());
}

export interface ArticleSeoKeywordMatchInput {
  title?: string;
  keyword?: string;
  keywords?: string[] | string;
  category?: string;
  outline?: string;
  body?: string;
  sourceMemo?: string;
  maxKeywords?: number;
}

export function matchSmallCompanySeoKeywords(
  input: ArticleSeoKeywordMatchInput,
): SmallCompanySeoKeyword[] {
  const maxKeywords = Math.max(1, input.maxKeywords ?? 3);
  const titleText = String(input.title || '');
  const keywordFieldText = [
    String(input.keyword || ''),
    splitKeywordList(input.keywords).join(', '),
  ]
    .filter(Boolean)
    .join(' ');
  const primaryText = `${titleText} ${keywordFieldText}`.trim();
  const secondaryText = [input.outline, input.body, input.sourceMemo]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');
  const fullText = `${primaryText} ${secondaryText}`.trim();
  const category = String(input.category || '').trim();

  const scored: Array<{ keyword: SmallCompanySeoKeyword; score: number; exact: boolean; order: number }> = [];

  KEYWORD_MATCH_RULES.forEach((rule, index) => {
    const exactInTitle = titleText.includes(rule.keyword);
    const exactInKeywordField = keywordFieldText.includes(rule.keyword);
    const exactInSecondary = secondaryText.includes(rule.keyword);
    const semanticInPrimary = rule.pattern.test(primaryText);
    const semanticInSecondary = rule.pattern.test(secondaryText);
    const matchesCategory = Boolean(category && rule.categories.includes(category));

    let score = 0;
    if (exactInTitle) score += 120;
    if (exactInKeywordField) score += 100;
    if (exactInSecondary) score += 45;
    if (semanticInPrimary) score += 30;
    if (semanticInSecondary) score += 12;

    if (score > 0 && matchesCategory) {
      score += 3;
    }

    if (score > 0 || (fullText.length === 0 && matchesCategory)) {
      scored.push({
        keyword: rule.keyword,
        score,
        exact: exactInTitle || exactInKeywordField || exactInSecondary,
        order: index,
      });
    }
  });

  if (scored.length === 0) {
    const fallback = CATEGORY_FALLBACK_KEYWORDS[category] || ['小さな会社の経営改善'];
    return fallback.slice(0, maxKeywords);
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.order - b.order;
  });

  const exactMatches = scored.filter((item) => item.exact).map((item) => item.keyword);
  const topMatches = scored.slice(0, maxKeywords).map((item) => item.keyword);

  const combined: SmallCompanySeoKeyword[] = [];
  for (const kw of [...exactMatches, ...topMatches]) {
    if (!combined.includes(kw)) combined.push(kw);
  }

  return combined.slice(0, Math.max(maxKeywords, exactMatches.length));
}

export function syncArticleKeywordsPayload(input: ArticleSeoKeywordMatchInput): {
  keywords: SmallCompanySeoKeyword[];
  keyword: string;
} {
  const matched = matchSmallCompanySeoKeywords(input);
  const existing = splitKeywordList([
    ...splitKeywordList(input.keyword),
    ...splitKeywordList(input.keywords),
  ]);

  const mergedForText: string[] = [];
  for (const item of existing) {
    if (isSmallCompanySeoKeyword(item) && !matched.includes(item)) {
      // Drop stale 小さな会社の〜 keywords only if replaced? Keep matched ones fresh; preserve custom/local terms.
      continue;
    }
    if (!mergedForText.includes(item)) {
      mergedForText.push(item);
    }
  }
  for (const kw of matched) {
    if (!mergedForText.includes(kw)) {
      mergedForText.push(kw);
    }
  }

  return {
    keywords: matched,
    keyword: mergedForText.join(', '),
  };
}

export function buildBlogArticleSeoPolicySection(primaryKeyword: SmallCompanySeoKeyword): string[] {
  return [
    '',
    '【ブログ記事生成SEO方針（地域SEO・特定キーワード・表記統一）】',
    '- 特定キーワードSEO：以下の6つの「小さな会社の〜」形式のキーワードから、本記事のテーマに最も合うものを主軸として1つ選ぶこと（本記事の推奨主軸キーワード: 「' +
      primaryKeyword +
      '」）。',
    `  対象キーワード一覧: ${SMALL_COMPANY_SEO_KEYWORDS.join(' / ')}`,
    '- タイトル・本文への配置ルール：記事タイトル（title）およびメタタイトル（metaTitle）に上記の「小さな会社の〜」キーワードを必ず1つ自然に入れ、本文（body）の冒頭・見出し・まとめにも自然に含めること。',
    `- 地域SEO（${LOCAL_SEO_REGIONS.join('・')}）：タイトルまたは本文（導入・現場事例・相談対応エリアの案内等）の中に「大垣」「西濃」「岐阜」のいずれか（または複数）を不自然にならない形で自然に入れること。`,
    '- 表記統一ルール：企業・読者を指す表記は「小さな会社」で統一すること。「社長」という表記はタイトル・見出し・本文・メタ情報のいずれでも避けること（人物を指す必要がある場合は「小さな会社の経営者」「代表者」「経営陣」等へ言い換えること）。',
    '- 記事下書きのキーワード出力：出力JSONの "keywords" 配列には、上記6つの「小さな会社の〜」キーワードから本記事に該当するものを自動で1〜3個入れてください。',
  ];
}
