import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildVideoLinkedSnsContext,
  collectLinkedVideoSources,
  extractFirstVideoUrlFromText,
  resolvePlatformsForLinkedVideo,
} from '../src/utils/videoSocialLink.js';

describe('Video-to-SNS Linkage Tests', () => {
  it('collects current video drafts, video records, saved video assets, and article embedded videos', () => {
    const sources = collectLinkedVideoSources({
      videoDrafts: {
        short_video: {
          format: 'short_video',
          titleHook: '社長が現場を抜ける仕組み化3ステップ',
          scriptBody: '冒頭フック→課題共感→解決策→無料診断案内',
          visualNotes: '冒頭に赤テロップ',
          ctaLine: 'プロフの診断リンクへ',
          videoUrl: 'https://youtube.com/shorts/abc123XYZ_0',
        },
      },
      videoRecords: [
        {
          id: 'vid-1',
          title: '採用定着セミナー解説動画',
          payload: { theme: '定着率向上', script: '定着のための1on1運用', publishedUrl: 'https://youtu.be/xyz789ABC_1' },
        },
      ],
      assetRecords: [
        {
          id: 'asset-vid-1',
          title: '【動画案:YouTube解説構成】利益改善の基本',
          asset_type: 'draft',
          notes: '構成メモ https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          external_url: 'https://corp.mstcorp.info',
        },
        {
          id: 'asset-pdf-1',
          title: '通常PDF資料',
          asset_type: 'document',
          notes: 'ただの資料',
          external_url: 'https://corp.mstcorp.info/materials/',
        },
      ],
      articleRecords: [
        {
          id: 'art-1',
          title: '業務DX入門記事',
          payload: { slug: 'dx-intro', outline: 'DXの手順', body: '本文', videoUrl: 'https://vimeo.com/123456789' },
        },
      ],
    });

    assert.equal(sources.length, 4);
    assert.deepEqual(
      sources.map((s) => s.key),
      ['draft:short_video', 'video_rec:vid-1', 'asset:asset-vid-1', 'article_video:art-1'],
    );
    assert.equal(sources[2].videoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('builds coherent video-linked SNS prompt context with video hook, script, CTA, and URL', () => {
    const [source] = collectLinkedVideoSources({
      videoDrafts: {
        youtube_explainer: {
          format: 'youtube_explainer',
          titleHook: '赤字を防ぐ粗利管理のやり方',
          scriptBody: 'チャプター1: 粗利率の把握\nチャプター2: 固定費見直し',
          ctaLine: '概要欄から無料経営診断へ',
          videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        },
      },
    });

    const ctx = buildVideoLinkedSnsContext({
      selectedSource: source,
      manualVideoNotes: '来週の勉強会告知も添えたい',
    });

    assert.equal(ctx.hasContent, true);
    assert.equal(ctx.campaignSlug, 'video_youtube_explainer');
    assert.equal(ctx.resolvedVideoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.match(ctx.inputContext, /赤字を防ぐ粗利管理のやり方/);
    assert.match(ctx.inputContext, /チャプター1: 粗利率の把握/);
    assert.match(ctx.inputContext, /来週の勉強会告知も添えたい/);
    assert.match(ctx.inputContext, /YouTube（概要欄・投稿）/);
  });

  it('automatically adds YouTube platform when linking from a YouTube explainer or YouTube URL', () => {
    assert.deepEqual(
      resolvePlatformsForLinkedVideo(['threads', 'x'], {
        formatKey: 'youtube_explainer',
      }),
      ['threads', 'x', 'youtube'],
    );
    assert.deepEqual(
      resolvePlatformsForLinkedVideo(['threads', 'youtube'], {
        formatKey: 'short_video',
        videoUrl: 'https://youtu.be/abc123XYZ_0',
      }),
      ['threads', 'youtube'],
    );
    assert.deepEqual(
      resolvePlatformsForLinkedVideo(['threads', 'x'], {
        formatKey: 'short_video',
      }),
      ['threads', 'x'],
    );
  });

  it('extracts valid video URLs from notes safely and SocialMediaBroadcastStudio integrates video linkage', () => {
    assert.equal(
      extractFirstVideoUrlFromText('参考URL: https://example.com/blog と動画 https://youtu.be/abc123XYZ_0 です'),
      'https://youtu.be/abc123XYZ_0',
    );
    assert.equal(extractFirstVideoUrlFromText('動画なし https://example.com'), '');

    const studioSource = readFileSync(
      new URL('../src/components/marketing/SocialMediaBroadcastStudio.tsx', import.meta.url),
      'utf-8',
    );
    assert.ok(studioSource.includes("id: 'video_link'"));
    assert.ok(studioSource.includes('handleCreateSnsFromActiveVideo'));
    assert.ok(studioSource.includes('この動画に連動したSNS投稿を作成'));
  });
});
