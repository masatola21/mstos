import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractVideoFromParagraph, parseVideoEmbed } from '../src/utils/mediaVideoEmbed.js';
import {
  extractVideoFromParagraph as hpExtractVideoFromParagraph,
  parseVideoEmbed as hpParseVideoEmbed,
} from '../hp/src/lib/videoEmbed.js';
import {
  isHorizontalRuleLine,
  matchChecklistLine,
  parseArticleBlocks,
  parseInlineSegments,
} from '../hp/src/lib/articleBody.js';

describe('Own Media Article Video Embed Tests', () => {
  it('parses YouTube watch, youtu.be, shorts, and live URLs into youtube-nocookie embed URLs', () => {
    const watch = parseVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s');
    assert.deepEqual(watch, {
      kind: 'iframe',
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s',
      isVertical: false,
    });

    const shortLink = parseVideoEmbed('https://youtu.be/abc123XYZ_0?si=test');
    assert.equal(shortLink?.kind, 'iframe');
    assert.equal(shortLink?.kind === 'iframe' ? shortLink.embedUrl : '', 'https://www.youtube-nocookie.com/embed/abc123XYZ_0');

    const shorts = parseVideoEmbed('https://www.youtube.com/shorts/shortId1234');
    assert.equal(shorts?.kind, 'iframe');
    assert.equal(shorts?.kind === 'iframe' ? shorts.isVertical : false, true);
  });

  it('parses Vimeo and HTTPS direct video URLs and rejects unsafe/invalid URLs', () => {
    const vimeo = parseVideoEmbed('https://vimeo.com/123456789');
    assert.deepEqual(vimeo, {
      kind: 'iframe',
      provider: 'vimeo',
      embedUrl: 'https://player.vimeo.com/video/123456789',
      sourceUrl: 'https://vimeo.com/123456789',
    });

    const mp4 = parseVideoEmbed('https://cdn.example.com/videos/demo.mp4?v=1');
    assert.deepEqual(mp4, {
      kind: 'video',
      provider: 'direct',
      videoUrl: 'https://cdn.example.com/videos/demo.mp4?v=1',
      sourceUrl: 'https://cdn.example.com/videos/demo.mp4?v=1',
    });

    assert.equal(parseVideoEmbed('javascript:alert(1)'), null);
    assert.equal(parseVideoEmbed('http://cdn.example.com/insecure.mp4'), null);
    assert.equal(parseVideoEmbed('https://example.com/blog/post'), null);
  });

  it('extracts standalone URL paragraphs and explicit video markers without false positives on normal text', () => {
    assert.equal(
      extractVideoFromParagraph('https://youtu.be/abc123XYZ_0')?.kind,
      'iframe',
    );
    assert.equal(
      extractVideoFromParagraph('{{video:https://www.youtube.com/watch?v=abc123XYZ_0}}')?.kind,
      'iframe',
    );
    assert.equal(
      extractVideoFromParagraph('[video](https://vimeo.com/987654321)')?.kind,
      'iframe',
    );
    assert.equal(
      extractVideoFromParagraph('詳しくはこちら https://youtu.be/abc123XYZ_0 をご覧ください。'),
      null,
    );

    // HP copy matches OS helper behavior
    assert.deepEqual(
      hpParseVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
      parseVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    );
    assert.deepEqual(
      hpExtractVideoFromParagraph('https://youtu.be/abc123XYZ_0'),
      extractVideoFromParagraph('https://youtu.be/abc123XYZ_0'),
    );
  });

  it('autolinks bare URLs while preserving markdown links and stripping trailing punctuation', () => {
    const bareSegments = parseInlineSegments(
      '無料診断はこちら：https://corp.mstcorp.info/diagnosis?utm_source=blog&utm_medium=social。',
    );
    assert.deepEqual(bareSegments, [
      { kind: 'text', text: '無料診断はこちら：' },
      {
        kind: 'link',
        label: 'https://corp.mstcorp.info/diagnosis?utm_source=blog&utm_medium=social',
        href: 'https://corp.mstcorp.info/diagnosis?utm_source=blog&utm_medium=social',
        isAutoLink: true,
      },
      { kind: 'text', text: '。' },
    ]);

    const mixedSegments = parseInlineSegments(
      '[診断ページ](https://corp.mstcorp.info/diagnosis/) と https://corp.mstcorp.info/materials/ をご確認ください。',
    );
    assert.deepEqual(mixedSegments, [
      { kind: 'link', label: '診断ページ', href: 'https://corp.mstcorp.info/diagnosis/' },
      { kind: 'text', text: ' と ' },
      {
        kind: 'link',
        label: 'https://corp.mstcorp.info/materials/',
        href: 'https://corp.mstcorp.info/materials/',
        isAutoLink: true,
      },
      { kind: 'text', text: ' をご確認ください。' },
    ]);
  });

  it('parses markdown checklists (- [ ] / - [x] / • [ ]) and horizontal rules (---)', () => {
    assert.equal(isHorizontalRuleLine('---'), true);
    assert.equal(isHorizontalRuleLine('***'), true);
    assert.equal(isHorizontalRuleLine('--- 見出しではない'), false);

    assert.deepEqual(matchChecklistLine('- [ ] 業務棚卸し'), { checked: false, content: '業務棚卸し' });
    assert.deepEqual(matchChecklistLine('• [x] 引き継ぎ資料 https://corp.mstcorp.info/media/'), {
      checked: true,
      content: '引き継ぎ資料 https://corp.mstcorp.info/media/',
    });

    const blocks = parseArticleBlocks([
      '## 承継チェックリスト\n- [ ] 資金繰りの可視化\n• [x] マニュアル化 https://corp.mstcorp.info/diagnosis?utm_source=blog\n---\n- 通常の箇条書き\n---\n最後の段落 https://corp.mstcorp.info/contact/',
    ]);

    assert.equal(blocks[0]?.kind, 'h2');
    assert.equal(blocks[1]?.kind, 'checklist');
    if (blocks[1]?.kind === 'checklist') {
      assert.equal(blocks[1].items.length, 2);
      assert.equal(blocks[1].items[0].checked, false);
      assert.equal(blocks[1].items[1].checked, true);
      assert.ok(blocks[1].items[1].segments.some((s) => s.kind === 'link' && s.isAutoLink));
    }
    assert.equal(blocks[2]?.kind, 'hr');
    assert.equal(blocks[3]?.kind, 'ul');
    assert.equal(blocks[4]?.kind, 'hr');
    assert.equal(blocks[5]?.kind, 'paragraph');
    if (blocks[5]?.kind === 'paragraph') {
      assert.ok(blocks[5].segments.some((s) => s.kind === 'link' && s.href === 'https://corp.mstcorp.info/contact/'));
    }
  });

  it('OwnMediaWorkspace, LiveArticleView, and hp media slug template integrate videoUrl, checklist, hr, and autolink rendering', () => {
    const workspaceSource = readFileSync(new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url), 'utf-8');
    assert.ok(workspaceSource.includes('payload.videoUrl'));
    assert.ok(workspaceSource.includes('parseVideoEmbed'));
    assert.ok(workspaceSource.includes('getArticleBodyText'));

    const slugAstroSource = readFileSync(new URL('../hp/src/pages/media/[slug].astro', import.meta.url), 'utf-8');
    const liveViewSource = readFileSync(new URL('../hp/src/components/LiveArticleView.tsx', import.meta.url), 'utf-8');
    const articleBodySource = readFileSync(new URL('../hp/src/lib/articleBody.ts', import.meta.url), 'utf-8');
    assert.ok(slugAstroSource.includes('leadVideo'));
    assert.ok(slugAstroSource.includes('parseArticleBlocks'));
    assert.ok(slugAstroSource.includes("block.kind === 'hr'"));
    assert.ok(slugAstroSource.includes("block.kind === 'checklist'"));
    assert.ok(liveViewSource.includes("block.kind === 'hr'"));
    assert.ok(liveViewSource.includes("block.kind === 'checklist'"));
    assert.ok(articleBodySource.includes('extractVideoFromParagraph'));
  });
});

