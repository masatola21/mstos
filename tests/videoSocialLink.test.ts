import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildArticleDraftFromVideo,
  buildVideoLinkedSnsContext,
  collectLinkedVideoSources,
  extractFirstVideoUrlFromText,
  parseVideoIdeasFromText,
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
    assert.ok(studioSource.includes('連動SNS投稿を作成'));
  });

  it('parses structured 5-video ideas from 案1〜案5 and numbered text blocks', () => {
    const rawIdeas = [
      '【案1】利益が残らない会社の共通点',
      '- フック: 売上増でも通帳が減る理由',
      '- 狙う悩み: 忙しさの割に手元資金が残らない',
      '- 流れ: 粗利の落とし穴→固定費チェック→改善の第一歩',
      '',
      '【案2】属人化を3日で剥がすマニュアル術',
      '- フック: 社長が休めない会社はここが危ない',
      '- 狙う悩み: 特定の社員が抜けると現場が止まる',
      '- 流れ: 業務棚卸し→動画マニュアル化→チェックリスト運用',
    ].join('\n');

    const parsed = parseVideoIdeasFromText(rawIdeas);
    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed[0], {
      title: '利益が残らない会社の共通点',
      hook: '売上増でも通帳が減る理由',
      pain: '忙しさの割に手元資金が残らない',
      flow: '粗利の落とし穴→固定費チェック→改善の第一歩',
    });
    assert.equal(parsed[1].title, '属人化を3日で剥がすマニュアル術');
    assert.equal(parsed[1].hook, '社長が休めない会社はここが危ない');

    // Ignores single plain paragraphs without list structure
    assert.deepEqual(parseVideoIdeasFromText('ただの1段落メモです。'), []);
  });

  it('builds HP article draft payload from a video draft and verifies routine/HP handoff wiring', () => {
    const draftPayload = buildArticleDraftFromVideo({
      titleHook: '「社長が現場を離れる3つの仕組み」',
      scriptBody: '[00:00-00:03] まだ現場に入り続けていませんか？\n[00:03-00:45] 仕組み化の3ステップ',
      ctaLine: 'プロフィールの無料診断をお試しください',
      captionText: '仕組み化の基本を1分で解説！ #経営改善',
      videoUrl: 'https://youtube.com/shorts/abc123XYZ_0',
      keyword: '業務仕組み化',
      productId: 'prod-123',
    });

    assert.equal(draftPayload.title, '社長が現場を離れる3つの仕組み');
    assert.equal(draftPayload.videoUrl, 'https://youtube.com/shorts/abc123XYZ_0');
    assert.equal(draftPayload.keyword, '業務仕組み化');
    assert.equal(draftPayload.productId, 'prod-123');
    assert.equal(draftPayload.cta, 'プロフィールの無料診断をお試しください');
    assert.equal(draftPayload.metaDescription, '仕組み化の基本を1分で解説！');
    assert.match(draftPayload.outline, /動画テーマ：社長が現場を離れる3つの仕組み/);
    assert.match(draftPayload.bodyDraft, /\[00:03-00:45\] 仕組み化の3ステップ/);

    const studioSource = readFileSync(
      new URL('../src/components/marketing/SocialMediaBroadcastStudio.tsx', import.meta.url),
      'utf-8',
    );
    const ownMediaSource = readFileSync(
      new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url),
      'utf-8',
    );
    const opsSource = readFileSync(
      new URL('../src/components/marketing/AIAcquisitionOperationsView.tsx', import.meta.url),
      'utf-8',
    );

    assert.ok(studioSource.includes('aiVideoPrompt'));
    assert.ok(studioSource.includes('handleRunVerticalShortRoutine'));
    assert.ok(studioSource.includes('handleSendVideoToHpArticle'));
    assert.ok(ownMediaSource.includes('initialArticleDraft'));
    assert.ok(ownMediaSource.includes('onConsumeInitialArticleDraft'));
    assert.ok(opsSource.includes('pendingArticleDraft'));
    assert.ok(opsSource.includes('onCreateHpArticleFromVideo'));
  });
});

