export const OUTBOUND_EMAIL_ATTACHMENTS_BUCKET = 'mst-outbound-email-attachments';
export const MAX_OUTBOUND_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_OUTBOUND_JSON_FALLBACK_BYTES = 15 * 1024 * 1024;

export const BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'sh', 'dll', 'sys',
]);

export interface OutboundEmailAttachmentMeta {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  storage_path?: string;
  bucket?: string;
  document_id?: string;
  source?: 'pc' | 'document' | 'asset';
}

export function extractFileExtension(filename?: string | null): string {
  const base = String(filename || '').trim();
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function sanitizeOutboundFilename(filename?: string | null, fallback = 'attachment'): string {
  const cleaned = String(filename || '')
    .replace(/[\r\n/\\:*?"<>|]/g, '_')
    .trim();
  return cleaned || fallback;
}

export function buildAsciiStorageObjectKey(
  ownerId: string,
  attachmentId: string,
  filename: string,
): string {
  const ext = extractFileExtension(filename);
  const safeExt = ext && /^[a-z0-9]{1,8}$/i.test(ext) ? `.${ext.toLowerCase()}` : '';
  return `${ownerId}/${attachmentId}${safeExt}`;
}

export function inferOutboundMimeType(contentType?: string | null, filename?: string | null): string {
  if (contentType && contentType.trim() && contentType !== 'application/octet-stream') {
    return contentType.trim();
  }
  const ext = extractFileExtension(filename);
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    csv: 'text/csv',
    txt: 'text/plain',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

export function formatAttachmentSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
