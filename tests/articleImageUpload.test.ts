import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArticleImageStoragePath,
  detectArticleImageMimeFromBytes,
  normalizeArticleImageMimeType,
  parseArticleImageDataUrl,
} from '../src/utils/articleImageUpload.js';

describe('Article eyecatch image upload validation', () => {
  it('normalizes supported image MIME types and rejects unsafe SVG/HTML types', () => {
    assert.equal(normalizeArticleImageMimeType('image/jpg'), 'image/jpeg');
    assert.equal(normalizeArticleImageMimeType('IMAGE/PNG; charset=utf-8'), 'image/png');
    assert.equal(normalizeArticleImageMimeType('image/webp'), 'image/webp');
    assert.equal(normalizeArticleImageMimeType('image/gif'), 'image/gif');
    assert.equal(normalizeArticleImageMimeType('image/svg+xml'), null);
    assert.equal(normalizeArticleImageMimeType('text/html'), null);
  });

  it('detects real JPEG, PNG, GIF, and WebP magic headers and rejects spoofed text', () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpgHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const gifHeader = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]);
    const webpHeader = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const htmlBytes = Buffer.from('<script>alert(1)</script>123456', 'utf8');

    assert.equal(detectArticleImageMimeFromBytes(pngHeader), 'image/png');
    assert.equal(detectArticleImageMimeFromBytes(jpgHeader), 'image/jpeg');
    assert.equal(detectArticleImageMimeFromBytes(gifHeader), 'image/gif');
    assert.equal(detectArticleImageMimeFromBytes(webpHeader), 'image/webp');
    assert.equal(detectArticleImageMimeFromBytes(htmlBytes), null);
  });

  it('parses valid base64 image data URLs and rejects SVG or spoofed payloads', () => {
    const validPngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const validRes = parseArticleImageDataUrl(`data:image/png;base64,${validPngBytes.toString('base64')}`);
    assert.equal(validRes.ok, true);
    if (validRes.ok) {
      assert.equal(validRes.mimeType, 'image/png');
      assert.equal(validRes.ext, 'png');
      assert.equal(validRes.bytes.length, validPngBytes.length);
    }

    const svgRes = parseArticleImageDataUrl(
      `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`,
    );
    assert.equal(svgRes.ok, false);

    const spoofedPng = parseArticleImageDataUrl(
      `data:image/png;base64,${Buffer.from('<html>not really a png</html>').toString('base64')}`,
    );
    assert.equal(spoofedPng.ok, false);

    const oversized = parseArticleImageDataUrl(`data:image/png;base64,${validPngBytes.toString('base64')}`, 4);
    assert.equal(oversized.ok, false);
  });

  it('builds sanitized user-scoped storage paths without user filename traversal', () => {
    const path = buildArticleImageStoragePath('user-123/../admin', 'abc-999', 'webp', 1700000000000);
    assert.equal(path, 'user-123admin/1700000000000_abc-999.webp');
    assert.equal(path.includes('..'), false);
  });
});
