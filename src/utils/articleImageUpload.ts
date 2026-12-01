export const OWN_MEDIA_IMAGES_BUCKET = 'mst-own-media-images';
export const MAX_ARTICLE_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB direct storage limit
export const MAX_ARTICLE_IMAGE_SERVER_BYTES = 3 * 1024 * 1024; // 3MB raw (~4MB base64, safe under serverless limits)

export const ALLOWED_ARTICLE_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export type AllowedArticleImageMimeType = (typeof ALLOWED_ARTICLE_IMAGE_MIME_TYPES)[number];

export function normalizeArticleImageMimeType(raw?: string | null): AllowedArticleImageMimeType | null {
  const mime = String(raw || '').trim().toLowerCase().split(';')[0].trim();
  if (mime === 'image/jpg' || mime === 'image/jpeg') return 'image/jpeg';
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/webp') return 'image/webp';
  if (mime === 'image/gif') return 'image/gif';
  return null;
}

export function extensionForArticleImageMime(mime: AllowedArticleImageMimeType): 'jpg' | 'png' | 'webp' | 'gif' {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/jpeg':
    default:
      return 'jpg';
  }
}

export function detectArticleImageMimeFromBytes(bytes: Uint8Array): AllowedArticleImageMimeType | null {
  if (!bytes || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function buildArticleImageStoragePath(
  userId: string,
  uniqueId: string,
  ext: 'jpg' | 'png' | 'webp' | 'gif',
  timestamp = Date.now(),
): string {
  const cleanUserId = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'user';
  const cleanId = String(uniqueId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';
  return `${cleanUserId}/${timestamp}_${cleanId}.${ext}`;
}

export type ParsedArticleImageDataUrl =
  | {
      ok: true;
      mimeType: AllowedArticleImageMimeType;
      ext: 'jpg' | 'png' | 'webp' | 'gif';
      bytes: Uint8Array;
    }
  | {
      ok: false;
      error: string;
    };

export function parseArticleImageDataUrl(
  dataUrl: string,
  maxBytes = MAX_ARTICLE_IMAGE_SERVER_BYTES,
): ParsedArticleImageDataUrl {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
    return { ok: false, error: '画像データが送信されていません。' };
  }

  const match = dataUrl.trim().match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return { ok: false, error: 'JPG / PNG / WebP / GIF 形式の画像を選択してください。' };
  }

  const declaredMime = normalizeArticleImageMimeType(match[1]);
  if (!declaredMime) {
    return { ok: false, error: '対応している画像形式は JPG / PNG / WebP / GIF のみです（SVG等は利用できません）。' };
  }

  const cleanBase64 = match[2].replace(/\s+/g, '');
  if (!cleanBase64) {
    return { ok: false, error: '画像データが空です。' };
  }

  const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
  if (estimatedBytes > maxBytes + 16) {
    return {
      ok: false,
      error: `画像サイズが大きすぎます（上限 ${(maxBytes / (1024 * 1024)).toFixed(0)}MB）。`,
    };
  }

  let bytes: Uint8Array;
  if (typeof Buffer !== 'undefined') {
    bytes = new Uint8Array(Buffer.from(cleanBase64, 'base64'));
  } else {
    const binary = atob(cleanBase64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  }

  if (bytes.length === 0 || bytes.length > maxBytes) {
    return {
      ok: false,
      error: bytes.length === 0
        ? '画像データが空です。'
        : `画像サイズが大きすぎます（上限 ${(maxBytes / (1024 * 1024)).toFixed(0)}MB）。`,
    };
  }

  const detectedMime = detectArticleImageMimeFromBytes(bytes);
  if (!detectedMime) {
    return { ok: false, error: '画像ファイルの中身を認識できませんでした。JPG / PNG / WebP / GIF をお試しください。' };
  }

  return {
    ok: true,
    mimeType: detectedMime,
    ext: extensionForArticleImageMime(detectedMime),
    bytes,
  };
}
