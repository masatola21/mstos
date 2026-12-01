/**
 * HTML数値文字参照（&#x3042; / &#12354;）・実体参照（&amp; / &quot; 等）および
 * HTTPレスポンスの文字コード（UTF-8 / Shift_JIS / EUC-JP 等）を安全にデコードするユーティリティ
 */

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  bull: '•',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  yen: '¥',
};

function safeFromCodePoint(codePoint: number): string | null {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return null;
  }
  // UTF-16サロゲート範囲は不正文字として除外
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
    return null;
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return null;
  }
}

export function decodeHtmlEntities(input: string): string {
  if (!input || typeof input !== 'string') return '';

  // CDATA除去 + Meta/LinkedIn等の二重エスケープ（&amp;#39; / &amp;#x3042; 等）を1段戻す
  let decoded = input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;(?=(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]{2,10});)/gi, '&');

  // 16進数値文字参照 (例: &#x30d5; / &#x2022;)
  decoded = decoded.replace(/&#x([0-9a-fA-F]{1,6});/gi, (match, hex) => {
    const cp = parseInt(hex, 16);
    const ch = safeFromCodePoint(cp);
    return ch !== null ? ch : match;
  });

  // 10進数値文字参照 (例: &#064; / &#12354;)
  decoded = decoded.replace(/&#(\d{1,7});/g, (match, dec) => {
    const cp = parseInt(dec, 10);
    const ch = safeFromCodePoint(cp);
    return ch !== null ? ch : match;
  });

  // 主要な名前付き文字参照
  decoded = decoded.replace(/&([a-zA-Z]{2,10});/g, (match, name) => {
    const key = name.toLowerCase();
    return key in NAMED_HTML_ENTITIES ? NAMED_HTML_ENTITIES[key] : match;
  });

  return decoded;
}

export function stripHtmlTagsAndDecode(input: string): string {
  if (!input || typeof input !== 'string') return '';
  const withoutCdata = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const plain = withoutCdata
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|section|article|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(plain)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeCharsetLabel(rawCharset: string): string {
  const cleaned = rawCharset.trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (!cleaned) return 'utf-8';
  if (cleaned === 'utf8' || cleaned === 'utf-8') return 'utf-8';
  if (
    cleaned === 'sjis' ||
    cleaned === 'x-sjis' ||
    cleaned === 'shift-jis' ||
    cleaned === 'shift_jis' ||
    cleaned === 'ms932' ||
    cleaned === 'cp932' ||
    cleaned === 'windows-31j'
  ) {
    return 'shift_jis';
  }
  if (cleaned === 'eucjp' || cleaned === 'euc-jp' || cleaned === 'x-euc-jp') {
    return 'euc-jp';
  }
  if (cleaned === 'iso2022jp' || cleaned === 'iso-2022-jp') {
    return 'iso-2022-jp';
  }
  return cleaned;
}

export function detectCharsetFromBuffer(
  buffer: ArrayBuffer,
  contentTypeHeader?: string | null
): string {
  if (contentTypeHeader) {
    const headerMatch = contentTypeHeader.match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i);
    if (headerMatch?.[1]) {
      return normalizeCharsetLabel(headerMatch[1]);
    }
  }

  const headBytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2048));
  let headAscii = '';
  for (let i = 0; i < headBytes.length; i += 1) {
    headAscii += String.fromCharCode(headBytes[i]);
  }

  const metaCharset =
    headAscii.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i)?.[1] ||
    headAscii.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-zA-Z0-9._-]+)/i)?.[1] ||
    headAscii.match(/<\?xml[^>]+encoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i)?.[1];

  if (metaCharset) {
    return normalizeCharsetLabel(metaCharset);
  }

  return 'utf-8';
}

export function decodeHttpResponseBuffer(
  buffer: ArrayBuffer,
  contentTypeHeader?: string | null
): string {
  const charset = detectCharsetFromBuffer(buffer, contentTypeHeader);
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buffer);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  }
}
