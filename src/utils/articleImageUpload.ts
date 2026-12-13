export const OWN_MEDIA_IMAGES_BUCKET = 'mst-own-media-images';
export const MAX_ARTICLE_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_ARTICLE_IMAGE_SERVER_BYTES = 10 * 1024 * 1024;

export const ALLOWED_ARTICLE_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export type ArticleImageMimeType = (typeof ALLOWED_ARTICLE_IMAGE_MIME_TYPES)[number];

export function normalizeArticleImageMimeType(raw?: string | null): ArticleImageMimeType | null {
  const lower = String(raw || '').trim().toLowerCase().split(';')[0];
  if (lower === 'image/jpg' || lower === 'image/jpeg') return 'image/jpeg';
  if (lower === 'image/png') return 'image/png';
  if (lower === 'image/webp') return 'image/webp';
  if (lower === 'image/gif') return 'image/gif';
  return null;
}

export function extensionForArticleImageMime(mime: ArticleImageMimeType): 'jpg' | 'png' | 'webp' | 'gif' {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return 'jpg';
  }
}

export function buildArticleImageStoragePath(userId: string, uuid: string, ext: string): string {
  const safeUser = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeId = String(uuid || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = String(ext || 'jpg').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'jpg';
  return `${safeUser}/${safeId}.${safeExt}`;
}

export function parseArticleImageDataUrl(
  dataUrl: unknown,
  maxBytes = MAX_ARTICLE_IMAGE_SERVER_BYTES,
): { ok: true; mimeType: ArticleImageMimeType; ext: string; bytes: Uint8Array } | { ok: false; error: string } {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
    return { ok: false, error: '画像データが指定されていません。' };
  }
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(dataUrl.trim());
  if (!match) {
    return { ok: false, error: 'Base64データURL形式の画像を指定してください。' };
  }
  const mimeType = normalizeArticleImageMimeType(match[1]);
  if (!mimeType) {
    return { ok: false, error: '対応している画像形式は JPG / PNG / WebP / GIF です。' };
  }
  const base64Body = match[2].replace(/\s+/g, '');
  const binaryString =
    typeof Buffer !== 'undefined'
      ? Buffer.from(base64Body, 'base64')
      : Uint8Array.from(atob(base64Body), (c) => c.charCodeAt(0));
  const bytes = binaryString instanceof Uint8Array ? binaryString : new Uint8Array(binaryString);
  if (bytes.byteLength === 0) {
    return { ok: false, error: '画像データが空です。' };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, error: `画像サイズが上限（${Math.round(maxBytes / (1024 * 1024))}MB）を超えています。` };
  }
  return {
    ok: true,
    mimeType,
    ext: extensionForArticleImageMime(mimeType),
    bytes,
  };
}
