import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractVideoFromParagraph, parseVideoEmbed } from '../src/utils/mediaVideoEmbed.js';
import {
  extractVideoFromParagraph as hpExtractVideoFromParagraph,
  parseVideoEmbed as hpParseVideoEmbed,
} from '../hp/src/lib/videoEmbed.js';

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

  it('OwnMediaWorkspace and hp media slug template integrate videoUrl rendering', () => {
    const workspaceSource = readFileSync(new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url), 'utf-8');
    assert.ok(workspaceSource.includes('payload.videoUrl'));
    assert.ok(workspaceSource.includes('parseVideoEmbed'));

    const slugAstroSource = readFileSync(new URL('../hp/src/pages/media/[slug].astro', import.meta.url), 'utf-8');
    const articleBodySource = readFileSync(new URL('../hp/src/lib/articleBody.ts', import.meta.url), 'utf-8');
    assert.ok(slugAstroSource.includes('leadVideo'));
    assert.ok(slugAstroSource.includes('parseArticleBlocks'));
    assert.ok(articleBodySource.includes('extractVideoFromParagraph'));
  });
});
