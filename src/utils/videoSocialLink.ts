import type { MarketingAsset } from '../services/marketingAssetService';

export interface VideoIdeaItem {
  title: string;
  hook?: string;
  pain?: string;
  flow?: string;
}

export interface VideoToArticleDraftPayload {
  title: string;
  outline?: string;
  bodyDraft?: string;
  keyword?: string;
  keywords?: string[];
  metaDescription?: string;
  cta?: string;
  videoUrl?: string;
  sourceMemo?: string;
  sourceLabel?: string;
  productId?: string;
  articleLength?: 'standard' | 'deep';
}

export interface LinkedVideoSource {
  key: string;
  sourceKind: 'current_draft' | 'record' | 'asset' | 'article';
  label: string;
  title: string;
  formatLabel?: string;
  formatKey?: string;
  scriptOrOutline: string;
  visualNotes?: string;
  ctaLine?: string;
  captionHint?: string;
  videoUrl?: string;
  campaignSlug: string;
}

export function collectLinkedVideoSources(input: {
  videoDrafts?: Record<string, any>;
  videoRecords?: Array<{ id: string; title: string; payload?: Record<string, any> }>;
  assetRecords?: MarketingAsset[];
  articleRecords?: Array<{ id: string; title: string; payload?: Record<string, any> }>;
}): LinkedVideoSource[] {
  const sources: LinkedVideoSource[] = [];

  Object.entries(input.videoDrafts || {}).forEach(([fmt, draft]) => {
    if (!draft) return;
    const text = String(draft.scriptBody || draft.titleHook || '').trim();
    if (!text) return;
    sources.push({
      key: `draft:${fmt}`,
      sourceKind: 'current_draft',
      label: `🎬 [作成中] ${draft.titleHook || fmt}`,
      title: String(draft.titleHook || fmt),
      formatKey: fmt,
      scriptOrOutline: String(draft.scriptBody || ''),
      visualNotes: draft.visualNotes,
      ctaLine: draft.ctaLine,
      captionHint: draft.captionText,
      videoUrl: draft.videoUrl,
      campaignSlug: `video_${fmt}`,
    });
  });

  (input.videoRecords || []).forEach((rec) => {
    sources.push({
      key: `record:${rec.id}`,
      sourceKind: 'record',
      label: `🎥 ${rec.title}`,
      title: rec.title,
      scriptOrOutline: String(rec.payload?.script || rec.payload?.outline || rec.payload?.memo || ''),
      videoUrl: rec.payload?.videoUrl || rec.payload?.url,
      campaignSlug: `video_${rec.id.slice(0, 8)}`,
    });
  });

  (input.assetRecords || [])
    .filter((a) => a.asset_type === 'video' || Boolean(a.external_url && /youtu|vimeo|\.mp4/i.test(a.external_url)))
    .forEach((asset) => {
      sources.push({
        key: `asset:${asset.id}`,
        sourceKind: 'asset',
        label: `📁 ${asset.title}`,
        title: asset.title,
        scriptOrOutline: String(asset.notes || asset.content_text || ''),
        videoUrl: asset.external_url || undefined,
        campaignSlug: 'video_asset',
      });
    });

  (input.articleRecords || [])
    .filter((art) => Boolean(art.payload?.videoUrl))
    .forEach((art) => {
      sources.push({
        key: `article:${art.id}`,
        sourceKind: 'article',
        label: `📄 記事動画: ${art.title}`,
        title: art.title,
        scriptOrOutline: String(art.payload?.outline || art.payload?.metaDescription || ''),
        videoUrl: String(art.payload?.videoUrl || ''),
        campaignSlug: art.payload?.slug || 'article_video',
      });
    });

  return sources;
}

export function buildVideoLinkedSnsContext(input: {
  selectedSource?: LinkedVideoSource | null;
  manualVideoUrl?: string;
  manualVideoNotes?: string;
  fetchedUrlSummary?: string;
}): {
  hasContent: boolean;
  inputContext: string;
  campaignSlug: string;
} {
  const src = input.selectedSource;
  const url = String(input.manualVideoUrl || src?.videoUrl || '').trim();
  const notes = String(input.manualVideoNotes || '').trim();
  const fetched = String(input.fetchedUrlSummary || '').trim();

  const parts = [
    src?.title ? `動画タイトル: ${src.title}` : '',
    url ? `動画URL: ${url}` : '',
    src?.scriptOrOutline ? `台本・構成:\n${src.scriptOrOutline}` : '',
    src?.visualNotes ? `映像メモ: ${src.visualNotes}` : '',
    src?.ctaLine ? `CTA: ${src.ctaLine}` : '',
    notes ? `補足メモ:\n${notes}` : '',
    fetched ? `URL取得要約:\n${fetched}` : '',
  ].filter(Boolean);

  return {
    hasContent: parts.length > 0,
    inputContext: parts.join('\n\n'),
    campaignSlug: src?.campaignSlug || 'video_sns',
  };
}

export function resolvePlatformsForLinkedVideo<T extends string>(
  basePlatforms: T[],
  options: { formatKey?: string; videoUrl?: string },
): T[] {
  const set = new Set<string>(basePlatforms);
  if (options.videoUrl && /youtu/i.test(options.videoUrl)) {
    set.add('youtube');
  }
  if (options.formatKey === 'short_video') {
    set.add('threads');
    set.add('instagram');
  }
  return Array.from(set) as T[];
}

export function parseVideoIdeasFromText(text: string): VideoIdeaItem[] {
  const blocks = String(text || '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  const ideas: VideoIdeaItem[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const title = lines[0].replace(/^【案\d+】/, '').trim();
    const hook = lines.find((l) => l.startsWith('・フック:') || l.startsWith('フック:'))?.replace(/^・?フック:/, '').trim();
    const pain = lines.find((l) => l.startsWith('・狙う悩み:') || l.startsWith('狙う悩み:'))?.replace(/^・?狙う悩み:/, '').trim();
    const flow = lines.find((l) => l.startsWith('・流れ:') || l.startsWith('流れ:'))?.replace(/^・?流れ:/, '').trim();
    ideas.push({ title, hook, pain, flow });
  }
  return ideas;
}

export function buildArticleDraftFromVideo(input: {
  titleHook: string;
  scriptBody?: string;
  visualNotes?: string;
  ctaLine?: string;
  captionText?: string;
  videoUrl?: string;
  keyword?: string;
  productId?: string;
}): VideoToArticleDraftPayload {
  return {
    title: input.titleHook.trim() || '解説動画まとめ',
    keyword: input.keyword || '',
    outline: `## ${input.titleHook || 'テーマ解説'}\n### なぜ多くの会社で起こるのか\n### 現場でできる改善ステップ\n### まとめ`,
    bodyDraft: [input.scriptBody, input.visualNotes, input.captionText].filter(Boolean).join('\n\n'),
    sourceMemo: [input.scriptBody, input.visualNotes, input.ctaLine].filter(Boolean).join('\n\n'),
    videoUrl: input.videoUrl || '',
    cta: input.ctaLine || '',
    productId: input.productId || '',
    sourceLabel: '動画コンテンツ',
    articleLength: 'deep',
  };
}
