import { parseVideoEmbed } from './mediaVideoEmbed';
import { syncArticleKeywordsPayload } from './articleSeoPolicy.js';

export type VideoFormatKey = 'short_video' | 'youtube_explainer' | 'sales_promo' | 'idea_list';

export const VIDEO_FORMAT_LABELS: Record<VideoFormatKey, string> = {
  short_video: 'ショート動画台本',
  youtube_explainer: 'YouTube解説構成',
  sales_promo: 'サービス紹介・営業動画',
  idea_list: '動画アイデア5本出し',
};

export interface VideoDraftForLink {
  format: VideoFormatKey;
  titleHook: string;
  scriptBody: string;
  visualNotes?: string;
  ctaLine?: string;
  captionText?: string;
  imagePrompt?: string;
  videoUrl?: string;
  savedAssetId?: string;
}

export interface VideoRecordInput {
  id: string;
  title: string;
  payload?: Record<string, any> | null;
}

export interface VideoAssetInput {
  id: string;
  title: string;
  asset_type: string;
  notes?: string | null;
  external_url?: string | null;
}

export interface ArticleWithVideoInput {
  id: string;
  title: string;
  payload?: {
    slug?: string;
    outline?: string;
    body?: string;
    videoUrl?: string;
  } | null;
}

export interface LinkedVideoSource {
  key: string;
  sourceKind: 'current_draft' | 'video_record' | 'asset' | 'article_video';
  label: string;
  title: string;
  formatLabel?: string;
  formatKey?: VideoFormatKey;
  scriptOrOutline: string;
  visualNotes?: string;
  ctaLine?: string;
  captionHint?: string;
  videoUrl?: string;
  campaignSlug: string;
}

function hasAnyDraftContent(draft?: VideoDraftForLink | null): draft is VideoDraftForLink {
  if (!draft) return false;
  return Boolean(
    draft.titleHook?.trim() ||
      draft.scriptBody?.trim() ||
      draft.captionText?.trim() ||
      draft.videoUrl?.trim()
  );
}

export function extractFirstVideoUrlFromText(text?: string | null): string {
  const raw = String(text || '');
  const matches = raw.match(/https?:\/\/[^\s)>"'】」]+/g) || [];
  for (const candidate of matches) {
    if (parseVideoEmbed(candidate)) return candidate;
  }
  return '';
}

export function collectLinkedVideoSources(params: {
  videoDrafts?: Partial<Record<VideoFormatKey, VideoDraftForLink>>;
  videoRecords?: VideoRecordInput[];
  assetRecords?: VideoAssetInput[];
  articleRecords?: ArticleWithVideoInput[];
}): LinkedVideoSource[] {
  const sources: LinkedVideoSource[] = [];
  const drafts = params.videoDrafts || {};

  (Object.keys(VIDEO_FORMAT_LABELS) as VideoFormatKey[]).forEach((fmt) => {
    const draft = drafts[fmt];
    if (!hasAnyDraftContent(draft)) return;
    const fmtLabel = VIDEO_FORMAT_LABELS[fmt];
    const displayTitle = draft.titleHook?.trim() || `${fmtLabel}（作成中）`;
    sources.push({
      key: `draft:${fmt}`,
      sourceKind: 'current_draft',
      label: `🎬 [作成中] ${fmtLabel}: ${displayTitle.slice(0, 32)}`,
      title: displayTitle,
      formatLabel: fmtLabel,
      formatKey: fmt,
      scriptOrOutline: draft.scriptBody?.trim() || '',
      visualNotes: draft.visualNotes?.trim() || undefined,
      ctaLine: draft.ctaLine?.trim() || undefined,
      captionHint: draft.captionText?.trim() || undefined,
      videoUrl: draft.videoUrl?.trim() || undefined,
      campaignSlug: `video_${fmt}`,
    });
  });

  (params.videoRecords || []).forEach((rec) => {
    const p = rec.payload || {};
    const videoUrl = String(p.publishedUrl || p.assetUrl || '').trim();
    const scriptOrOutline = [
      p.theme ? `テーマ: ${p.theme}` : '',
      p.script ? `台本:\n${p.script}` : '',
      p.instruction ? `制作メモ:\n${p.instruction}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    if (!rec.title && !scriptOrOutline && !videoUrl) return;
    sources.push({
      key: `video_rec:${rec.id}`,
      sourceKind: 'video_record',
      label: `🎥 [動画運用] ${rec.title || p.theme || '無題の動画'}`,
      title: rec.title || String(p.theme || '動画企画'),
      formatLabel: p.format ? String(p.format) : '動画運用データ',
      scriptOrOutline,
      videoUrl: videoUrl || undefined,
      campaignSlug: 'video_ops',
    });
  });

  (params.assetRecords || []).forEach((asset) => {
    const isVideoAsset =
      asset.asset_type === 'video' ||
      asset.title.startsWith('【動画案:') ||
      Boolean(parseVideoEmbed(asset.external_url));
    if (!isVideoAsset) return;
    const detectedUrl =
      (asset.external_url && parseVideoEmbed(asset.external_url) ? asset.external_url.trim() : '') ||
      extractFirstVideoUrlFromText(asset.notes);
    sources.push({
      key: `asset:${asset.id}`,
      sourceKind: 'asset',
      label: `📁 [保管庫] ${asset.title.slice(0, 38)}`,
      title: asset.title,
      formatLabel: asset.asset_type === 'video' ? '登録動画素材' : '保存済み動画構成',
      scriptOrOutline: (asset.notes || '').trim(),
      videoUrl: detectedUrl || undefined,
      campaignSlug: 'video_asset',
    });
  });

  (params.articleRecords || []).forEach((art) => {
    const videoUrl = String(art.payload?.videoUrl || '').trim();
    if (!videoUrl) return;
    sources.push({
      key: `article_video:${art.id}`,
      sourceKind: 'article_video',
      label: `📺 [自社記事の動画] ${art.title.slice(0, 34)}`,
      title: art.title,
      formatLabel: '自社メディア記事埋め込み動画',
      scriptOrOutline: [
        art.payload?.outline ? `記事概要: ${art.payload.outline}` : '',
        art.payload?.body ? `記事抜粋:\n${art.payload.body.slice(0, 1200)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      videoUrl,
      campaignSlug: art.payload?.slug ? `video_${art.payload.slug}` : 'article_video',
    });
  });

  return sources;
}

export function buildVideoLinkedSnsContext(params: {
  selectedSource?: LinkedVideoSource | null;
  manualVideoUrl?: string;
  manualVideoNotes?: string;
  fetchedUrlSummary?: string;
}): {
  inputContext: string;
  campaignSlug: string;
  resolvedVideoUrl: string;
  hasContent: boolean;
} {
  const { selectedSource } = params;
  const resolvedVideoUrl = (params.manualVideoUrl?.trim() || selectedSource?.videoUrl?.trim() || '');
  const title = selectedSource?.title?.trim() || '';
  const body = selectedSource?.scriptOrOutline?.trim() || '';
  const manualNotes = params.manualVideoNotes?.trim() || '';
  const fetchedSummary = params.fetchedUrlSummary?.trim() || '';

  const hasContent = Boolean(title || body || manualNotes || resolvedVideoUrl || fetchedSummary);
  if (!hasContent) {
    return {
      inputContext: '',
      campaignSlug: 'video_sns',
      resolvedVideoUrl: '',
      hasContent: false,
    };
  }

  const lines = [
    '【入力元: 作成した動画に連動したSNSテキスト作成】',
    selectedSource?.formatLabel ? `動画の種類: ${selectedSource.formatLabel}` : '',
    title ? `動画タイトル・冒頭フック: ${title}` : '',
    resolvedVideoUrl ? `公開・共有動画URL: ${resolvedVideoUrl}` : '',
    body ? `\n【動画の構成・台本・要旨】\n${body.slice(0, 2500)}` : '',
    selectedSource?.visualNotes ? `\n【映像・テロップ・演出ポイント】\n${selectedSource.visualNotes}` : '',
    selectedSource?.ctaLine ? `\n【動画内の誘導CTA】\n${selectedSource.ctaLine}` : '',
    selectedSource?.captionHint ? `\n【動画側の参考キャプション】\n${selectedSource.captionHint}` : '',
    manualNotes ? `\n【SNS投稿時の補足・伝えたいポイント】\n${manualNotes}` : '',
    fetchedSummary ? `\n【動画ページから取得した補足情報】\n${fetchedSummary.slice(0, 1200)}` : '',
    [
      '\n【動画連動SNSテキスト作成ルール】',
      '1. 上記の動画で話しているフック・主張・結論とズレがないよう内容を連動させてください。',
      '2. YouTube（概要欄・投稿）向けを作る場合は、動画を見ている人向けの要点整理・チャプター風の目次・動画内で触れた次の案内（診断/相談/記事リンク）を書いてください。',
      resolvedVideoUrl
        ? `3. Threads・X・Facebook・LinkedIn・Instagram 向けでは、「動画で解説したポイント」を短く伝えて興味を引き、動画視聴や関連リンクへ自然に誘導してください（公開動画URL: ${resolvedVideoUrl} を案内文に自然に活かせます）。`
        : '3. Threads・X・Facebook・LinkedIn・Instagram 向けでは、動画の冒頭フックと要点をテキスト単体でも読める形にまとめ、「動画の本編・解説へ」つながる流れにしてください。',
    ].join('\n'),
  ].filter(Boolean);

  return {
    inputContext: lines.join('\n'),
    campaignSlug: selectedSource?.campaignSlug || 'video_sns',
    resolvedVideoUrl,
    hasContent: true,
  };
}

export function resolvePlatformsForLinkedVideo<T extends string>(
  currentPlatforms: T[],
  options: { formatKey?: VideoFormatKey; videoUrl?: string; allYoutubeId?: T }
): T[] {
  const youtubeId = (options.allYoutubeId ?? ('youtube' as T));
  const isYoutubeFocused =
    options.formatKey === 'youtube_explainer' ||
    Boolean(options.videoUrl && /youtu\.be|youtube\.com/i.test(options.videoUrl));

  if (isYoutubeFocused && !currentPlatforms.includes(youtubeId)) {
    return [...currentPlatforms, youtubeId];
  }
  return currentPlatforms;
}

export interface VideoIdeaItem {
  title: string;
  hook?: string;
  pain?: string;
  flow?: string;
}

export function parseVideoIdeasFromText(rawText?: string | null): VideoIdeaItem[] {
  const text = String(rawText || '').trim();
  if (!text) return [];

  // Split blocks starting with 案1 / 【案1】 / 1. / 1) etc.
  const blocks = text
    .split(/\n(?=(?:【?\s*案\s*\d+|#+\s*案\s*\d+|\d+\s*[.．)）]\s*))/g)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length <= 1) return [];

  const items: VideoIdeaItem[] = [];
  for (const block of blocks.slice(0, 6)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const rawFirst = lines[0]
      .replace(/^【?\s*案\s*\d+\s*[:：】]?\s*/, '')
      .replace(/^\d+\s*[.．)）]\s*/, '')
      .replace(/^(?:企画タイトル|タイトル)\s*[:：]\s*/, '')
      .trim();

    let title = rawFirst;
    let hook = '';
    let pain = '';
    let flow = '';

    for (const line of lines.slice(1)) {
      const cleaned = line.replace(/^[-・*]\s*/, '').trim();
      if (!title || /^(?:企画タイトル|タイトル)\s*[:：]/.test(cleaned)) {
        const m = cleaned.match(/^(?:企画タイトル|タイトル)\s*[:：]\s*(.+)$/);
        if (m) {
          title = m[1].trim();
          continue;
        }
      }
      const hookMatch = cleaned.match(/^(?:サムネ文言|フック|冒頭フック)\s*[:：]\s*(.+)$/);
      if (hookMatch) {
        hook = hookMatch[1].trim();
        continue;
      }
      const painMatch = cleaned.match(/^(?:狙う悩み|ターゲット悩み|課題)\s*[:：]\s*(.+)$/);
      if (painMatch) {
        pain = painMatch[1].trim();
        continue;
      }
      const flowMatch = cleaned.match(/^(?:流れ|構成|概要)\s*[:：]\s*(.+)$/);
      if (flowMatch) {
        flow = flowMatch[1].trim();
      }
    }

    if (title) {
      items.push({
        title: title.slice(0, 80),
        hook: hook || undefined,
        pain: pain || undefined,
        flow: flow || lines.slice(1).join(' / ').slice(0, 180) || undefined,
      });
    }
  }

  return items;
}

export interface VideoToArticleDraftPayload {
  title: string;
  videoUrl: string;
  outline: string;
  bodyDraft: string;
  keyword?: string;
  keywords?: string[];
  metaDescription?: string;
  cta?: string;
  productId?: string;
  sourceMemo?: string;
  sourceLabel?: string;
  articleLength?: 'standard' | 'deep';
}

export function buildArticleDraftFromVideo(params: {
  titleHook?: string;
  scriptBody?: string;
  visualNotes?: string;
  ctaLine?: string;
  captionText?: string;
  videoUrl?: string;
  keyword?: string;
  productId?: string;
}): VideoToArticleDraftPayload {
  const cleanTitle = (params.titleHook || '').trim().replace(/^[「『]|[」』]$/g, '') || '動画解説記事（下書き）';
  const cleanUrl = (params.videoUrl || '').trim();
  const cleanScript = (params.scriptBody || '').trim();
  const cleanCta = (params.ctaLine || '').trim();
  const cleanCaption = (params.captionText || '').trim();

  const outlineLines = [
    `## 動画テーマ：${cleanTitle}`,
    '### 1. 多くの小さな会社がつまずきやすいポイント（課題の背景）',
    '### 2. 動画でお伝えしている解決アプローチと要点',
    '### 3. 明日から実践できるチェックリスト・まとめ',
  ];

  const bodyParts = [
    cleanCaption || `${cleanTitle}について、動画のポイントを記事でも分かりやすくまとめました。`,
    cleanScript
      ? `【動画の解説内容・要点】\n${cleanScript}`
      : '【解説ポイント】\nここに動画の要点を補足する解説文を記載してください（上の「AIで記事構成・本文を一括生成」を押すと自動でSEO記事化できます）。',
    cleanCta || '詳しい改善の進め方は、無料経営診断や公式LINEからお気軽にご相談ください。',
  ].filter(Boolean);

  const outlineText = outlineLines.join('\n');
  const bodyDraftText = bodyParts.join('\n\n');
  const explicitKeyword = (params.keyword || '').trim();
  const keywordSync = syncArticleKeywordsPayload({
    title: cleanTitle,
    keyword: explicitKeyword || undefined,
    outline: outlineText,
    body: bodyDraftText,
  });

  return {
    title: cleanTitle.slice(0, 80),
    videoUrl: cleanUrl,
    outline: outlineText,
    bodyDraft: bodyDraftText,
    keyword: explicitKeyword || keywordSync.keyword || undefined,
    keywords: keywordSync.keywords,
    metaDescription: cleanCaption ? cleanCaption.replace(/#\S+/g, '').trim().slice(0, 120) : undefined,
    cta: cleanCta || undefined,
    productId: params.productId || undefined,
  };
}
