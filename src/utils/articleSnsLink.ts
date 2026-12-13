import type { KnowledgeItem } from '../types/ai-president';
import {
  buildAutoContentContext,
  type AutoContentContextResult,
  type ResearchArticle,
  type ResearchAsset,
  type ResearchProduct,
} from './contentResearchContext';
import type { VideoToArticleDraftPayload } from './videoSocialLink';
import { formatSnsAccountAsMaterialText, type SnsAccountProfile } from './snsAccountsRegistry';
import {
  buildBlogArticleSeoPolicySection,
  matchSmallCompanySeoKeywords,
  syncArticleKeywordsPayload,
  type SmallCompanySeoKeyword,
} from './articleSeoPolicy.js';

export type ArticleLengthMode = 'standard' | 'deep';

export interface LocalSeoPreset {
  id: string;
  label: string;
  keyword: string;
  keywords: SmallCompanySeoKeyword[];
  category: string;
  suggestedTitle: string;
  suggestedSlug: string;
  relatedServiceName: string;
  relatedServiceHref: string;
}

export const LOCAL_SEO_PRESETS: LocalSeoPreset[] = [
  {
    id: 'ogaki-efficiency',
    label: '業務効率化 大垣',
    keyword: '業務効率化 大垣, 業務改善 大垣, 仕組み化 大垣, 小さな会社の業務改善',
    keywords: ['小さな会社の業務改善', '小さな会社の仕組み化'],
    category: '業務改善・業務効率化',
    suggestedTitle: '【大垣・西濃】手作業と二重入力を減らす小さな会社の業務改善・効率化の進め方',
    suggestedSlug: 'ogaki-business-efficiency-guide',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    id: 'ogaki-improvement',
    label: '業務改善 大垣',
    keyword: '業務改善 大垣, 業務標準化 大垣, 属人化解消 岐阜, 小さな会社の業務改善',
    keywords: ['小さな会社の業務改善', '小さな会社の仕組み化'],
    category: '業務改善・業務効率化',
    suggestedTitle: '【岐阜県大垣市】「あの人しか分からない」を解消する小さな会社の業務改善と標準化の手順',
    suggestedSlug: 'ogaki-process-improvement-steps',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    id: 'ogaki-dx',
    label: 'DX 大垣',
    keyword: 'DX 大垣, 小さな会社のDX, 業務自動化 大垣, 岐阜 DX',
    keywords: ['小さな会社のDX'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・岐阜】高額システムに頼らず小さく始める小さな会社のDX実践ガイド',
    suggestedSlug: 'ogaki-sme-dx-guide',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
  {
    id: 'ogaki-systematize',
    label: '仕組み化 大垣',
    keyword: '仕組化 大垣, 仕組み化 大垣, 小さな会社の仕組み化, 事業承継 仕組み化 岐阜',
    keywords: ['小さな会社の仕組み化', '小さな会社の経営改善'],
    category: '経営改善・利益改善',
    suggestedTitle: '【大垣・西濃】小さな会社の仕組み化を続けて自走組織へ｜事業承継・M&Aも見据えた経営改善',
    suggestedSlug: 'ogaki-business-systematization',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy/',
  },
  {
    id: 'ogaki-management',
    label: '経営改善 大垣',
    keyword: '経営改善 大垣, 利益改善 岐阜, 小さな会社の経営改善, 小さな会社の利益改善',
    keywords: ['小さな会社の経営改善', '小さな会社の利益改善'],
    category: '経営改善・利益改善',
    suggestedTitle: '【大垣・西濃】売上はあるのに利益が残らない時に見直す小さな会社の経営改善の急所',
    suggestedSlug: 'ogaki-profit-management-improvement',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy/',
  },
  {
    id: 'ogaki-ai',
    label: 'AI 大垣',
    keyword: 'AI 大垣, 生成AI 業務活用 大垣, ChatGPT 導入 岐阜, 小さな会社のAI活用',
    keywords: ['小さな会社のAI活用'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・岐阜】生成AIを現場の実務に定着させる小さな会社のAI活用ステップ',
    suggestedSlug: 'ogaki-generative-ai-adoption',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    id: 'ogaki-startup',
    label: '開業支援 大垣',
    keyword: '開業支援 大垣, 独立開業 岐阜, 介護保険外サービス 開業 大垣, 小さな会社の経営改善',
    keywords: ['小さな会社の経営改善'],
    category: '新規事業・事業づくり',
    suggestedTitle: '【岐阜県大垣市】リスクを抑えて軌道に乗せる小さな会社の経営改善・開業立ち上げチェックリスト',
    suggestedSlug: 'ogaki-startup-support-checklist',
    relatedServiceName: '介護保険外サービス開業パッケージ',
    relatedServiceHref: '/services/care-package/',
  },
  {
    id: 'ogaki-newbiz',
    label: '新規事業の企画 大垣',
    keyword: '新規事業の企画 大垣, 新規事業 立ち上げ 岐阜, 収益の柱 大垣, 小さな会社の利益改善',
    keywords: ['小さな会社の利益改善', '小さな会社の経営改善'],
    category: '新規事業・事業づくり',
    suggestedTitle: '【大垣・西濃】第2の収益の柱をつくる小さな会社の利益改善・新規事業立ち上げ実践ガイド',
    suggestedSlug: 'ogaki-new-business-planning',
    relatedServiceName: '新規事業の企画・立ち上げ支援',
    relatedServiceHref: '/services/new-business/',
  },
  {
    id: 'ogaki-it-tools',
    label: 'ITツール 大垣',
    keyword: 'ITツール 大垣, ITツール 導入支援 大垣, ITツール 定着しない, 小さな会社のDX 岐阜',
    keywords: ['小さな会社のDX'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・岐阜】ITツールが定着しない理由と失敗しない小さな会社のDX導入支援',
    suggestedSlug: 'ogaki-sme-it-tools-guide',
    relatedServiceName: '業務改善・IT・DX・AI顧問',
    relatedServiceHref: '/services/it-dx/',
  },
  {
    id: 'ogaki-efficiency-tools',
    label: '業務効率化ツール 大垣',
    keyword: '業務効率化ツール 大垣, 中小企業 業務効率化ツール 選び方, 中小企業 効率化ツール 選び方, 小さな会社の業務改善 岐阜',
    keywords: ['小さな会社の業務改善', '小さな会社のDX'],
    category: '業務改善・業務効率化',
    suggestedTitle: '【大垣・西濃】小さな会社の業務改善ツール選び方と現場定着のポイント',
    suggestedSlug: 'ogaki-efficiency-tools-guide',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
  {
    id: 'ogaki-business-system',
    label: '業務システム開発 大垣',
    keyword: '業務システム開発 大垣, 業務システム開発 岐阜, 小規模 業務システム開発, 小さな会社のDX',
    keywords: ['小さな会社のDX'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・岐阜】高額外注に頼らない小さな会社のDX・業務システム開発とGAS活用',
    suggestedSlug: 'ogaki-business-system-development',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
  {
    id: 'ogaki-business-app',
    label: '業務アプリ 大垣',
    keyword: '業務アプリ 大垣, 業務アプリ 開発 岐阜, 小さな会社のDX, 業務アプリ',
    keywords: ['小さな会社のDX', '小さな会社の業務改善'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '【大垣・西濃】スマホ1つで現場と本社がつながる小さな会社のDX・業務アプリ活用術',
    suggestedSlug: 'ogaki-custom-business-app-guide',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
  {
    id: 'ogaki-systematization-impl',
    label: '仕組化実装 大垣',
    keyword: '仕組化実装 大垣, 仕組み化実装 大垣, 仕組み化 実装 岐阜, 小さな会社の仕組み化',
    keywords: ['小さな会社の仕組み化', '小さな会社の業務改善'],
    category: '業務改善・業務効率化',
    suggestedTitle: '【大垣・岐阜】計画だけで終わらせない小さな会社の仕組み化実装と現場定着の進め方',
    suggestedSlug: 'ogaki-systematization-implementation',
    relatedServiceName: 'システム構築・業務自動化',
    relatedServiceHref: '/services/system/',
  },
];

export interface ArticleToSnsDraftPayload {
  articleId: string;
  title: string;
  outline?: string;
  body?: string;
  keyword?: string;
  metaDescription?: string;
  publishedUrl?: string;
  slug?: string;
  videoUrl?: string;
  productId?: string;
}

export function formatStrategyContextForArticle(rawContext?: string | null): string {
  const raw = String(rawContext || '').trim();
  if (!raw) return '';
  if (!raw.startsWith('{')) return raw;

  try {
    const parsed = JSON.parse(raw) as { title?: string; payload?: Record<string, string> };
    const p = parsed?.payload || {};
    const lines = [
      parsed?.title ? `戦略名: ${parsed.title}` : '',
      p.target ? `ターゲット顧客: ${p.target}` : '',
      p.needs ? `顧客の課題・ニーズ: ${p.needs}` : '',
      p.strengths ? `自社の強み・訴求ポイント: ${p.strengths}` : '',
      p.goal ? `集客目標・ゴール: ${p.goal}` : '',
      p.contentPolicy ? `コンテンツ方針: ${p.contentPolicy}` : '',
      p.contentPillars ? `発信の柱: ${p.contentPillars}` : '',
      p.destination ? `誘導先（CTA）: ${p.destination}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  } catch {
    return raw;
  }
}

export function buildArticleDraftFromSns(params: {
  platformLabel?: string;
  postText: string;
  hashtags?: string;
  theme?: string;
  angle?: string;
  productId?: string;
  knowledgeTitle?: string;
}): VideoToArticleDraftPayload {
  const rawPost = String(params.postText || '').trim();
  const cleanLines = rawPost
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^https?:\/\//i.test(line) && !line.startsWith('#'));

  const firstHook = (cleanLines[0] || '')
    .replace(/^[【\[「『]|[】\]」』]$/g, '')
    .replace(/[#*_`]/g, '')
    .trim();

  const resolvedTitle =
    (params.theme || '').trim() ||
    (firstHook ? firstHook.slice(0, 60) : 'SNS発信テーマの深掘り解説記事');

  const hashtagKeywords = String(params.hashtags || '')
    .split(/[\s,、]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 4)
    .join(', ');

  const resolvedKeyword = hashtagKeywords || (params.theme || '').trim() || undefined;

  const outline = [
    `## ${resolvedTitle}`,
    '### 1. 多くの現場で起きている課題と背景（SNSで伝えた要点の深掘り）',
    '### 2. なぜうまくいかないのか？見落とされがちな原因',
    '### 3. 具体的な解決ステップと実践のポイント',
    '### 4. よくある疑問・つまずきへの対策とまとめ',
  ].join('\n');

  const memoParts = [
    params.platformLabel ? `【元となったSNS投稿（${params.platformLabel}）】` : '【元となったSNS投稿】',
    rawPost,
    params.angle?.trim() ? `\n【切り口・補足】\n${params.angle.trim()}` : '',
    params.knowledgeTitle?.trim() ? `\n【参照していた社内ナレッジ】\n${params.knowledgeTitle.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const keywordSync = syncArticleKeywordsPayload({
    title: resolvedTitle,
    keyword: resolvedKeyword,
    outline,
    sourceMemo: memoParts,
  });

  return {
    title: resolvedTitle,
    videoUrl: '',
    outline,
    bodyDraft: '',
    keyword: resolvedKeyword || keywordSync.keyword || undefined,
    keywords: keywordSync.keywords,
    metaDescription: firstHook ? firstHook.slice(0, 120) : undefined,
    productId: params.productId || undefined,
    sourceMemo: memoParts,
    sourceLabel: params.platformLabel ? `${params.platformLabel}の投稿` : 'SNS投稿',
    articleLength: 'deep',
  };
}

export function buildArticleLinkedSnsContext(article: ArticleToSnsDraftPayload): {
  inputContext: string;
  campaignSlug: string;
  destinationUrl: string;
} {
  const cleanTitle = String(article.title || '').trim();
  const cleanOutline = String(article.outline || '').trim();
  const cleanBody = String(article.body || '').trim();
  const cleanKeyword = String(article.keyword || '').trim();
  const cleanMeta = String(article.metaDescription || '').trim();
  const cleanUrl = String(article.publishedUrl || '').trim();
  const campaignSlug = (article.slug || article.articleId || 'article')
    .replace(/^article-/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40) || 'article';

  const lines = [
    '【入力元: 自社メディア（HP）記事に連動した簡潔なSNS投稿作成】',
    `記事タイトル: ${cleanTitle}`,
    cleanKeyword ? `記事の狙うキーワード: ${cleanKeyword}` : '',
    cleanUrl ? `公開記事URL: ${cleanUrl}` : '公開ステータス: 執筆中・公開準備中',
    cleanMeta ? `記事の要約: ${cleanMeta}` : '',
    cleanOutline ? `\n【記事の見出し構成】\n${cleanOutline.slice(0, 800)}` : '',
    cleanBody ? `\n【記事本文（抜粋）】\n${cleanBody.slice(0, 2400)}` : '',
    [
      '\n【記事↔SNS連動ルール】',
      '1. 長文記事のすべてを詰め込まず、「読者が一番ハッとする核心・課題・1〜3個の要点」だけを簡潔に抜き出してください。',
      '2. 記事とSNSで主張の軸・トーンを揃え、矛盾がないようにしてください。',
      cleanUrl
        ? `3. 詳しい背景や手順・チェックリストは記事本編（${cleanUrl}）で読める流れにし、興味を持った読者が自然にリンクをクリックしたくなる締め方にしてください。`
        : '3. 詳しい解説は自社メディア記事で読める前提で、まずはSNS単体でも学びがあり「続きが気になる」構成にしてください。',
    ].join('\n'),
  ].filter(Boolean);

  return {
    inputContext: lines.join('\n'),
    campaignSlug,
    destinationUrl: cleanUrl,
  };
}

export function buildOwnMediaArticlePrompt(params: {
  title: string;
  keyword?: string;
  category?: string;
  articleLength: ArticleLengthMode;
  selectedProduct?: ResearchProduct | null;
  mediaTitle?: string;
  mediaTarget?: string;
  mediaPurpose?: string;
  strategyContext?: string;
  sourceMemo?: string;
  selectedAsset?: ResearchAsset | null;
  selectedKnowledge?: KnowledgeItem | null;
  selectedSnsAccount?: SnsAccountProfile | null;
  videoUrl?: string;
  outline?: string;
  bodyDraft?: string;
  knowledgeItems: KnowledgeItem[];
  articles: ResearchArticle[];
  assets: ResearchAsset[];
  products: ResearchProduct[];
  snsAccounts?: SnsAccountProfile[];
}): {
  promptText: string;
  knowledgeContext: string;
  autoContext: AutoContentContextResult;
} {
  const themeQuery = [params.title, params.keyword].filter(Boolean).join(' ').trim();
  const angleQuery = [
    params.sourceMemo,
    params.selectedAsset?.title,
    params.selectedSnsAccount?.themeDirection,
    params.selectedSnsAccount?.recentInsightsMemo,
    params.outline,
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 400);

  const matchedSeoKeywords = matchSmallCompanySeoKeywords({
    title: params.title,
    keyword: params.keyword,
    category: params.category,
    outline: params.outline,
    body: params.bodyDraft,
    sourceMemo: params.sourceMemo,
  });
  const primarySeoKeyword = matchedSeoKeywords[0];

  const autoContext = buildAutoContentContext({
    theme: themeQuery || '小さな会社の経営改善・仕組み化',
    angle: angleQuery,
    knowledgeItems: params.knowledgeItems,
    articles: params.articles,
    assets: params.assets,
    products: params.products,
    snsAccounts: params.snsAccounts,
    workModeId: 'marketing_execution',
    maxKnowledge: 5,
    maxArticles: 3,
    maxAssets: 3,
    maxProducts: 2,
    maxSnsAccounts: 2,
    includeProductPricing: false,
  });

  // Explicit knowledge item chosen by user (deduplicated against autoContext)
  const extraKnowledgeBlock =
    params.selectedKnowledge &&
    !autoContext.references.some((r) => r.kind === 'knowledge' && r.id === params.selectedKnowledge?.id)
      ? `【優先指定された社内ナレッジ: ${params.selectedKnowledge.title}（${params.selectedKnowledge.category}）】\n${(params.selectedKnowledge.content || '').slice(0, 1800)}`
      : '';

  const combinedKnowledgeContext = [extraKnowledgeBlock, autoContext.knowledgeContext]
    .filter(Boolean)
    .join('\n\n');

  const formattedStrategy = formatStrategyContextForArticle(params.strategyContext);

  const productDetails = params.selectedProduct
    ? [
        `商品名: ${params.selectedProduct.product_name}`,
        params.selectedProduct.description || params.selectedProduct.summary
          ? `概要: ${String(params.selectedProduct.description || params.selectedProduct.summary).slice(0, 600)}`
          : '',
        params.selectedProduct.features
          ? `特徴・強み: ${String(params.selectedProduct.features).slice(0, 500)}`
          : '',
        params.selectedProduct.target_customer
          ? `想定顧客: ${String(params.selectedProduct.target_customer).slice(0, 300)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '指定なし（小さな会社の経営・業務改善ノウハウ全般の文脈で執筆）';

  const lengthRule =
    params.articleLength === 'deep'
      ? '3,500〜5,000文字の読み応えと実用性が高い長文SEO記事（導入の共感＋結論先出し→H2見出し4〜6章＋各章にH3・具体例・失敗パターンと対策・実践チェックリスト→よくある質問FAQ→まとめ・自然なCTA）'
      : '1,800〜2,500文字の要点を押さえた読みやすいSEO記事（導入→H2見出し3〜4章＋H3・具体例→まとめ・CTA）';

  const isLocalSeoIntent = /(大垣|西濃|岐阜|東海)/.test(themeQuery);
  const localSeoRules = isLocalSeoIntent
    ? [
        '',
        '【地域SEO（大垣市・西濃・岐阜）執筆ルール】',
        '- 導入文・主要なH2見出し・まとめ・FAQの中で「岐阜県大垣市」「西濃地域」や狙う地域キーワードを自然な文脈で織り込んでください（不自然なキーワード羅列は禁止）。',
        '- 有限会社MSTが「岐阜県大垣市桧町に拠点を置き、大垣市・西濃・岐阜エリアでの対面訪問相談とオンライン伴走の両方に対応していること」および「自社事業（アシスタ大垣等）での実践知見があること」を自然に紹介してください。',
        '- 末尾のFAQに「大垣市内で対面相談や現場確認に来てもらえますか？」などの地域検索意図に沿うQ&Aを1〜2問含めてください。',
      ]
    : [];
  const blogSeoPolicyRules = buildBlogArticleSeoPolicySection(primarySeoKeyword);

  const promptText = [
    'あなたはオウンドメディア・ブログのプロの編集長兼BtoB Webライターです。',
    '以下の自社データ（ナレッジ・戦略・商品情報・SNS投稿や保管庫素材・一次情報メモ）をフル活用し、小さな会社の実務課題を深く解決する記事を一括生成してください。',
    '出力は必ずJSON形式のみで返してください。コードブロック (```json ... ```) 形式で返してください。',
    '',
    '【記事条件】',
    `- テーマ/仮タイトル: ${params.title || params.keyword}`,
    `- 狙うキーワード: ${params.keyword || primarySeoKeyword}（主軸SEOキーワード: ${primarySeoKeyword}）`,
    params.category ? `- カテゴリ: ${params.category}` : '',
    `- 想定ボリューム・構成レベル: ${lengthRule}`,
    `- メディア情報: ${params.mediaTitle || '自社オウンドメディア'}（対象読者: ${params.mediaTarget || '小さな会社の経営者・事業責任者'}${params.mediaPurpose ? ` / 目的: ${params.mediaPurpose}` : ''}）`,
    '',
    '【対象商品・サービス詳細】',
    productDetails,
    ...(formattedStrategy ? ['', '【集客戦略・発信方針】', formattedStrategy] : []),
    ...(params.sourceMemo?.trim()
      ? [
          '',
          '【SNS投稿・一次情報メモ（重要：この簡潔な主張・現場の視点を記事の核として、背景・根拠・具体手順・Q&Aを加えて読み応えのある記事へ深掘りしてください）】',
          params.sourceMemo.trim().slice(0, 2500),
        ]
      : []),
    ...(params.selectedAsset
      ? [
          '',
          `【指定された参考素材・SNS/動画保管庫データ: ${params.selectedAsset.title}】`,
          (params.selectedAsset.notes || '').slice(0, 2000),
          params.selectedAsset.external_url ? `参考URL: ${params.selectedAsset.external_url}` : '',
        ]
      : []),
    ...(params.selectedSnsAccount
      ? [
          '',
          formatSnsAccountAsMaterialText(params.selectedSnsAccount).slice(0, 2500),
        ]
      : []),
    ...(autoContext.inputContext ? ['', autoContext.inputContext] : []),
    ...(params.videoUrl?.trim()
      ? [
          '',
          `- 記事内の解説動画URL: ${params.videoUrl.trim()}（本文の適切な箇所で「あわせて解説動画もご覧ください」等と自然に案内してください）`,
        ]
      : []),
    ...(params.outline?.trim()
      ? ['', `【参考構成・見出しメモ】\n${params.outline.trim().slice(0, 1000)}`]
      : []),
    ...(params.bodyDraft?.trim()
      ? [
          '',
          `【元となる下書き・動画台本（この主張・流れをベースに読み応えのある記事へ発展させてください）】\n${params.bodyDraft.trim().slice(0, 2000)}`,
        ]
      : []),
    '',
    '【執筆品質ガード】',
    '- 提供された社内ナレッジ・商品情報・メモ・集客戦略にある事実や視点を積極的に織り込み、一般論だけで終わらせないこと。',
    '- 【原則：価格・料金には触れない】記事本文・Q&A（FAQ）・まとめ等では、原則としてサービスの具体的な価格・初期費用・月額費用・見積金額には触れないでください。社内ナレッジや商品資料に金額が記載されていても記事内には書かず、「企業規模や課題・支援範囲に応じて個別にご提案します（初回無料相談にてご案内）」といった自然な表現に留めてください。',
    '- 資料やナレッジに記載されていない具体的な顧客社名・架空の導入数値・未確認の統計データは創作せず、実践例や思考手順・チェックリストとして丁寧に表現すること。',
    '- 見出しはMarkdown形式（## H2、### H3）と箇条書き・太字を活用し、Webで流し読みしても要点が頭に入る構成にすること。',
    '- MSTの一貫した魅せ方（価値観の軸）：目の前の業務改善や仕組み化を「単なる時短・コスト削減」で終わらせず、「小さな会社の仕組み化や改善を続けるゴールは、経営者が現場に張り付かなくても勝手に回る会社（自走化）をつくり、将来の後継者への事業承継や高い企業価値でのM&Aを選べる状態をつくること」という前向きなゴール像をテーマに応じて自然に織り込んでください（※「小さな会社」で統一し、「社長」表記は使わないこと）。',
    ...blogSeoPolicyRules,
    ...localSeoRules,
    '',
    '【出力JSONフォーマット】',
    '{',
    `  "title": "「${primarySeoKeyword}」等の対象キーワードを1つ自然に含め、地域要素（大垣・西濃・岐阜）も意識した記事タイトル（32〜45文字前後）",`,
    `  "keywords": ${JSON.stringify(matchedSeoKeywords)},`,
    '  "outline": "## 見出し構成\\n### H2 見出し1...\\n### H2 見出し2...",',
    `  "body": "記事本文（Markdown形式。${params.articleLength === 'deep' ? '3500〜5000文字' : '1800〜2500文字'}の読み応えのある完全な記事本文。「小さな会社」表記で統一し、地域名と対象キーワードを自然に含めること）",`,
    '  "metaTitle": "SEO検索結果用メタタイトル（32〜40文字前後・対象キーワードを含む）",',
    '  "metaDescription": "クリック率を高めるメタディスクリプション（120文字前後）",',
    '  "excerpt": "記事の抜粋・要約（80〜120文字）",',
    '  "cta": "記事末尾に置く自然なアクション喚起（例: 無料経営診断・資料請求・個別相談）"',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    promptText,
    knowledgeContext: combinedKnowledgeContext,
    autoContext,
  };
}
