const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&yen;': '¥',
};

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp|yen);/gi, (m) => NAMED_ENTITIES[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

export function stripHtmlTagsAndDecode(html: string): string {
  if (!html) return '';
  return decodeHtmlEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
  );
}

export function decodeHttpResponseBuffer(
  buffer: ArrayBuffer | Uint8Array,
  contentType?: string | null,
): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const ct = String(contentType || '');
  const charsetMatch = /charset=([^\s;]+)/i.exec(ct);
  let charset = charsetMatch ? charsetMatch[1].replace(/['"]/g, '').trim() : '';

  if (!charset) {
    const asciiHead = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 2048));
    const metaCharset =
      /<meta[^>]+charset=["']?\s*([a-zA-Z0-9_-]+)/i.exec(asciiHead) ||
      /encoding=["']([a-zA-Z0-9_-]+)["']/i.exec(asciiHead);
    if (metaCharset?.[1]) charset = metaCharset[1].trim();
  }

  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
