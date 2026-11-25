export interface OutboundEmailAttachmentMeta {
  id: string;
  filename: string;
  content_type: string;
  size: number;
  storage_path?: string | null;
  bucket?: string | null;
  document_id?: string | null;
  content_base64?: string | null;
}

export const OUTBOUND_EMAIL_ATTACHMENTS_BUCKET = 'mst-email-attachments';
export const MARKETING_ASSETS_BUCKET = 'mst-marketing-assets';
export const MAX_OUTBOUND_ATTACHMENTS = 10;
export const MAX_OUTBOUND_ATTACHMENT_FILE_BYTES = 15 * 1024 * 1024; // 15MB per file
export const MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES = 20 * 1024 * 1024; // 20MB total
export const MAX_OUTBOUND_JSON_FALLBACK_BYTES = 3 * 1024 * 1024; // 3MB raw (~4MB base64, safe under Vercel 4.5MB body limit)

export const BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'com',
  'cpl',
  'dll',
  'hta',
  'jar',
  'js',
  'jse',
  'lnk',
  'msc',
  'msh',
  'msi',
  'msp',
  'mst',
  'pif',
  'ps1',
  'reg',
  'scf',
  'scr',
  'sct',
  'shb',
  'shs',
  'vb',
  'vbe',
  'vbs',
  'wsc',
  'wsf',
  'wsh',
]);

export function extractFileExtension(filename?: string | null): string {
  const name = String(filename || '').trim().toLowerCase();
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1);
}

export function sanitizeOutboundFilename(filename?: string | null, fallbackName = 'attachment'): string {
  const raw = String(filename || '').trim();
  const base = raw.split(/[\\/]/).pop() || '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  if (cleaned && cleaned !== '.' && cleaned !== '..') {
    return cleaned;
  }
  return fallbackName;
}

export function buildAsciiStorageObjectKey(userId: string, attachmentId: string, filename: string): string {
  const cleanUserId = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanId = String(attachmentId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'att';
  const safeDisplay = sanitizeOutboundFilename(filename, 'file');
  const ext = extractFileExtension(safeDisplay).replace(/[^a-z0-9]/g, '').slice(0, 16);
  const dotIdx = safeDisplay.lastIndexOf('.');
  const stem = (dotIdx > 0 ? safeDisplay.slice(0, dotIdx) : safeDisplay)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  const asciiName = `${stem || 'file'}${ext ? `.${ext}` : ''}`;
  return `${cleanUserId}/outbound/${cleanId}-${asciiName}`;
}

export function inferOutboundMimeType(contentType?: string | null, filename?: string | null): string {
  const raw = String(contentType || '').trim().toLowerCase().split(';')[0].trim();
  if (raw && raw !== 'application/octet-stream') return raw;
  const ext = extractFileExtension(filename);
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    txt: 'text/plain',
    csv: 'text/csv',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
  };
  return map[ext] || raw || 'application/octet-stream';
}

export function formatAttachmentSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateOutboundAttachmentCandidate(
  candidate: { name: string; size: number; type?: string },
  existing: Array<{ size: number }>,
): { ok: boolean; error?: string } {
  const safeName = sanitizeOutboundFilename(candidate.name, '');
  if (!safeName) {
    return { ok: false, error: '有効なファイル名を指定してください。' };
  }
  const ext = extractFileExtension(safeName);
  if (ext && BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `セキュリティ上の理由により「.${ext}」ファイルはメールに添付できません。ZIP圧縮するか別形式をご利用ください。`,
    };
  }
  if (!Number.isFinite(candidate.size) || candidate.size <= 0) {
    return { ok: false, error: `「${safeName}」は空のファイル（0バイト）のため添付できません。` };
  }
  if (candidate.size > MAX_OUTBOUND_ATTACHMENT_FILE_BYTES) {
    return {
      ok: false,
      error: `「${safeName}」のサイズが上限（${formatAttachmentSize(MAX_OUTBOUND_ATTACHMENT_FILE_BYTES)}）を超えています。`,
    };
  }
  if (existing.length >= MAX_OUTBOUND_ATTACHMENTS) {
    return {
      ok: false,
      error: `添付ファイルは1通あたり最大${MAX_OUTBOUND_ATTACHMENTS}件までです。`,
    };
  }
  const currentTotal = existing.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  if (currentTotal + candidate.size > MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES) {
    return {
      ok: false,
      error: `添付ファイルの合計サイズが上限（${formatAttachmentSize(MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES)}）を超えています。`,
    };
  }
  return { ok: true };
}

export function stripInlineBase64FromMetadata(
  items: OutboundEmailAttachmentMeta[],
): Array<Omit<OutboundEmailAttachmentMeta, 'content_base64'>> {
  return items.map((item) => ({
    id: item.id,
    filename: sanitizeOutboundFilename(item.filename),
    content_type: inferOutboundMimeType(item.content_type, item.filename),
    size: Number(item.size) || 0,
    ...(item.storage_path ? { storage_path: item.storage_path } : {}),
    ...(item.bucket ? { bucket: item.bucket } : {}),
    ...(item.document_id ? { document_id: item.document_id } : {}),
  }));
}
