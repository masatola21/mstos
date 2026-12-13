import { buildAutoContentContext, type ResearchProduct } from './contentResearchContext';
import type { KnowledgeItem } from '../types/ai-president';
import type { MarketingAsset } from '../services/marketingAssetService';
import type { VideoToArticleDraftPayload } from './videoSocialLink';

export type ArticleLengthMode = 'standard' | 'deep';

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

export interface LocalSeoPreset {
  id: string;
  label: string;
  keyword: string;
  keywords: string[];
  category: string;
  suggestedTitle: string;
  suggestedSlug: string;
  relatedServiceName: string;
  relatedServiceHref: string;
}

export const LOCAL_SEO_PRESETS: LocalSeoPreset[] = [
  {
    id: 'ogaki_dx',
    label: '大垣・西濃 DX支援',
    keyword: '大垣 DX支援, 西濃 業務改善, 岐阜 中小企業AI',
    keywords: ['大垣 DX支援', '西濃 業務改善', '岐阜 中小企業'],
    category: 'IT・DX・AI活用',
    suggestedTitle: '大垣・西濃の中小企業が無理なく進めるDX・業務改善の実践ステップ',
    suggestedSlug: 'ogaki-seino-small-company-dx',
    relatedServiceName: 'IT・DX・業務効率化支援',
    relatedServiceHref: '/services/it-dx',
  },
  {
    id: 'gifu_profit',
    label: '岐阜・西濃 経営相談',
    keyword: '大垣 経営相談, 岐阜 中小企業 利益改善, 西濃 コンサル',
    keywords: ['大垣 経営相談', '岐阜 利益改善', '中小企業コンサル'],
    category: '経営改善・利益改善',
    suggestedTitle: '岐阜・西濃の中小企業のための利益改善と仕組み化経営ガイド',
    suggestedSlug: 'gifu-seino-management-profit-guide',
    relatedServiceName: '経営戦略・利益改善顧問',
    relatedServiceHref: '/services/strategy',
  },
  {
    id: 'care_non_insurance',
    label: '介護保険外ビジネス',
    keyword: '介護保険外ビジネス, 介護 自費サービス, 大垣 介護 新規事業',
    keywords: ['介護保険外ビジネス', '介護 自費サービス', '新規事業開発'],
    category: '新規事業・事業づくり',
    suggestedTitle: '小さな介護事業所でも始められる保険外ビジネスの設計と収益化モデル',
    suggestedSlug: 'care-non-insurance-business-model',
    relatedServiceName: '介護保険外ビジネス開発パック',
    relatedServiceHref: '/services/care-package',
  },
];

export function buildOwnMediaArticlePrompt(input: {
  title: string;
  keyword?: string;
  category?: string;
  articleLength?: ArticleLengthMode;
  selectedProduct?: ResearchProduct | null;
  mediaTitle?: string;
  mediaTarget?: string;
  mediaPurpose?: string;
  strategyContext?: string;
  sourceMemo?: string;
  selectedAsset?: MarketingAsset | null;
  selectedKnowledge?: KnowledgeItem | null;
  selectedSnsAccount?: { label?: string; url?: string; latestPostTitle?: string; recentInsightsMemo?: string } | null;
  videoUrl?: string;
  outline?: string;
  bodyDraft?: string;
  knowledgeItems?: KnowledgeItem[];
  articles?: Array<{ id: string; title: string; payload?: Record<string, any> }>;
  assets?: MarketingAsset[];
  products?: ResearchProduct[];
  snsAccounts?: Array<{ id: string; label: string; latestPostTitle?: string }>;
}) {
  const autoContext = buildAutoContentContext({
    theme: `${input.title} ${input.keyword || ''} ${input.category || ''}`,
    angle: input.sourceMemo,
    knowledgeItems: input.knowledgeItems,
    assets: input.assets,
    products: input.products,
    articles: input.articles,
    snsAccounts: input.snsAccounts,
  });

  const targetLengthText =
    input.articleLength === 'standard'
      ? '標準ボリューム（約1,800〜2,500字、H2見出し3〜4個）'
      : '深掘り長文記事（約3,200〜4,500字、H2見出し4〜6個、具体例・チェックリスト付き）';

  const parts: string[] = [
    `あなたは中小企業・地域密着事業者向けに、実務的で信頼感のあるSEOオウンドメディア記事を執筆する編集長です。`,
    `記事タイトル案: ${input.title}`,
    input.keyword ? `狙うSEOキーワード: ${input.keyword}` : '',
    input.category ? `カテゴリ: ${input.category}` : '',
    `ボリューム指定: ${targetLengthText}`,
    input.mediaTitle ? `掲載メディア: ${input.mediaTitle}` : '',
    input.mediaTarget ? `読者ターゲット: ${input.mediaTarget}` : '',
    input.mediaPurpose ? `メディア目的: ${input.mediaPurpose}` : '',
    input.selectedProduct ? `関連商品・サービス: ${input.selectedProduct.product_name} (${input.selectedProduct.description || ''})` : '',
    input.strategyContext ? `【集客戦略コンテキスト】\n${input.strategyContext}` : '',
    input.selectedKnowledge ? `【メイン参照ナレッジ】\n${input.selectedKnowledge.title}\n${input.selectedKnowledge.content}` : '',
    input.selectedAsset ? `【参照資料】\n${input.selectedAsset.title}\n${input.selectedAsset.notes || input.selectedAsset.content_text || ''}` : '',
    input.selectedSnsAccount ? `【SNSアカウント材料】\n${input.selectedSnsAccount.label || ''}: ${input.selectedSnsAccount.latestPostTitle || input.selectedSnsAccount.recentInsightsMemo || ''}` : '',
    input.videoUrl ? `連動動画URL: ${input.videoUrl}` : '',
    input.sourceMemo ? `【一次情報・SNSメモ】\n${input.sourceMemo}` : '',
    input.outline ? `【既存アウトライン】\n${input.outline}` : '',
    input.bodyDraft ? `【下書き草稿】\n${input.bodyDraft.slice(0, 1200)}` : '',
    autoContext.inputContext ? `【自動抽出コンテキスト】\n${autoContext.inputContext}` : '',
    `必ず以下のJSON形式のみで返答してください:\n{\n  "title": "SEOタイトル",\n  "keywords": ["キーワード1", "キーワード2"],\n  "outline": "H2/H3見出し構成",\n  "body": "HTMLまたはMarkdown本文",\n  "metaTitle": "検索結果タイトル",\n  "metaDescription": "120字前後の説明文",\n  "excerpt": "記事の要約",\n  "cta": "無料経営診断や資料請求への誘導文"\n}`,
  ].filter(Boolean);

  return {
    promptText: parts.join('\n\n'),
    knowledgeContext: autoContext.knowledgeContext,
    autoContext,
  };
}

export function buildArticleDraftFromSns(input: {
  platformLabel?: string;
  postText: string;
  hashtags?: string;
  theme?: string;
  angle?: string;
  productId?: string;
  knowledgeTitle?: string;
}): VideoToArticleDraftPayload {
  const firstLine = input.postText.split('\n').map((l) => l.trim()).find(Boolean) || input.theme || 'SNS投稿の深掘り解説';
  return {
    title: firstLine.slice(0, 60),
    keyword: input.hashtags ? input.hashtags.replace(/#/g, '').replace(/\s+/g, ', ') : input.theme || '',
    keywords: input.hashtags ? input.hashtags.replace(/#/g, '').split(/\s+/).filter(Boolean).slice(0, 5) : undefined,
    outline: `## ${firstLine}\n### 背景と現場の課題\n### 実践ステップ\n### まとめ・相談案内`,
    bodyDraft: input.postText,
    sourceMemo: [
      input.platformLabel ? `元投稿 (${input.platformLabel}):` : 'SNS元投稿:',
      input.postText,
      input.hashtags || '',
      input.knowledgeTitle ? `参照ナレッジ: ${input.knowledgeTitle}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    sourceLabel: input.platformLabel || 'SNS投稿',
    productId: input.productId,
    articleLength: 'deep',
  };
}

export function buildArticleLinkedSnsContext(article: ArticleToSnsDraftPayload): {
  inputContext: string;
  campaignSlug: string;
  destinationUrl: string;
} {
  return {
    inputContext: [
      `【自社HP記事のSNS展開】`,
      `タイトル: ${article.title}`,
      article.keyword ? `キーワード: ${article.keyword}` : '',
      article.metaDescription ? `要約: ${article.metaDescription}` : '',
      article.outline ? `構成:\n${article.outline}` : '',
      article.body ? `本文抜粋:\n${article.body.slice(0, 1400)}` : '',
      article.publishedUrl ? `記事URL: ${article.publishedUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    campaignSlug: article.slug || 'hp_article',
    destinationUrl: article.publishedUrl || '',
  };
}
