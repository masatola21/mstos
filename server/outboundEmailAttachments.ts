import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS,
  MARKETING_ASSETS_BUCKET,
  MAX_OUTBOUND_ATTACHMENTS,
  MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES,
  MAX_OUTBOUND_ATTACHMENT_FILE_BYTES,
  OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
  extractFileExtension,
  inferOutboundMimeType,
  sanitizeOutboundFilename,
  type OutboundEmailAttachmentMeta,
} from '../src/utils/outboundEmailAttachments.js';

export interface ResolvedResendAttachment {
  filename: string;
  content: string;
  content_type?: string;
}

const ALLOWED_STORAGE_BUCKETS = new Set([OUTBOUND_EMAIL_ATTACHMENTS_BUCKET, MARKETING_ASSETS_BUCKET]);

export function isOwnedStoragePath(storagePath: unknown, ownerId: string): storagePath is string {
  if (typeof storagePath !== 'string') return false;
  const trimmed = storagePath.trim();
  if (!trimmed || !ownerId) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) return false;
  if (trimmed.includes('\0')) return false;
  return trimmed.startsWith(`${ownerId}/`);
}

export function isValidUuidString(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function decodeValidatedBase64(rawBase64: unknown, maxBytes = MAX_OUTBOUND_ATTACHMENT_FILE_BYTES): Buffer | null {
  if (typeof rawBase64 !== 'string') return null;
  let cleaned = rawBase64.trim();
  if (!cleaned) return null;
  const commaIdx = cleaned.indexOf(',');
  if (cleaned.startsWith('data:') && commaIdx !== -1) {
    cleaned = cleaned.slice(commaIdx + 1).trim();
  }
  // Rough pre-check before Buffer allocation
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > maxBytes + 1024) {
    return null;
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length <= 0 || buf.length > maxBytes) {
    return null;
  }
  return buf;
}

export async function resolveOutboundEmailAttachments(params: {
  attachments: unknown;
  ownerId: string;
  supabase: SupabaseClient;
  generateDocumentPdf: (docData: any, companyName: string) => Promise<Buffer>;
  alreadyIncludedDocId?: string | null;
}): Promise<ResolvedResendAttachment[]> {
  const { attachments, ownerId, supabase, generateDocumentPdf, alreadyIncludedDocId } = params;
  if (!Array.isArray(attachments) || attachments.length === 0) return [];

  const resolved: ResolvedResendAttachment[] = [];
  const seenKeys = new Set<string>();
  let totalBytes = 0;

  for (const rawItem of attachments.slice(0, MAX_OUTBOUND_ATTACHMENTS)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<OutboundEmailAttachmentMeta>;
    const safeFilename = sanitizeOutboundFilename(item.filename, 'attachment');
    const ext = extractFileExtension(safeFilename);
    if (ext && BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS.has(ext)) {
      throw new Error(`セキュリティ上の理由により「.${ext}」ファイルは添付できません。`);
    }

    const dedupeKey = item.storage_path
      ? `storage:${item.storage_path}`
      : item.document_id
      ? `doc:${item.document_id}`
      : `name:${item.id || safeFilename}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    let fileBuffer: Buffer | null = null;
    let finalFilename = safeFilename;
    let contentType = inferOutboundMimeType(item.content_type, safeFilename);

    if (item.document_id) {
      if (alreadyIncludedDocId && item.document_id === alreadyIncludedDocId) {
        continue;
      }
      if (!isValidUuidString(item.document_id)) {
        throw new Error('添付書類のIDが不正です。');
      }
      const { data: docData, error: docErr } = await supabase
        .from('customer_documents')
        .select('id, owner_id, title, document_type, body_html, company_id, created_at')
        .eq('id', item.document_id)
        .eq('owner_id', ownerId)
        .maybeSingle();
      if (docErr || !docData) {
        throw new Error('添付指定された書類が見つからないか、アクセス権限がありません。');
      }
      let docCompanyName = '';
      if (docData.company_id) {
        const { data: comp } = await supabase
          .from('companies')
          .select('company_name')
          .eq('id', docData.company_id)
          .maybeSingle();
        docCompanyName = comp?.company_name || '';
      }
      fileBuffer = await generateDocumentPdf(docData, docCompanyName);
      const docTitle = sanitizeOutboundFilename(docData.title || safeFilename, 'document');
      finalFilename = docTitle.toLowerCase().endsWith('.pdf') ? docTitle : `${docTitle}.pdf`;
      contentType = 'application/pdf';
    } else if (item.storage_path) {
      if (!isOwnedStoragePath(item.storage_path, ownerId)) {
        throw new Error('添付ファイルの保存パスにアクセス権限がありません。');
      }
      const bucket = item.bucket && ALLOWED_STORAGE_BUCKETS.has(item.bucket)
        ? item.bucket
        : OUTBOUND_EMAIL_ATTACHMENTS_BUCKET;
      const { data: blobData, error: dlError } = await supabase.storage
        .from(bucket)
        .download(item.storage_path);
      if (dlError || !blobData) {
        throw new Error(`添付ファイル「${safeFilename}」の読み込みに失敗しました。`);
      }
      fileBuffer = Buffer.from(await blobData.arrayBuffer());
      if (blobData.type && blobData.type !== 'application/octet-stream') {
        contentType = inferOutboundMimeType(blobData.type, safeFilename);
      }
    } else if (item.content_base64) {
      fileBuffer = decodeValidatedBase64(item.content_base64, MAX_OUTBOUND_ATTACHMENT_FILE_BYTES);
      if (!fileBuffer) {
        throw new Error(`添付ファイル「${safeFilename}」のデータ形式またはサイズが不正です。`);
      }
    }

    if (!fileBuffer || fileBuffer.length === 0) continue;
    if (fileBuffer.length > MAX_OUTBOUND_ATTACHMENT_FILE_BYTES) {
      throw new Error(`添付ファイル「${finalFilename}」のサイズが上限（15MB）を超えています。`);
    }
    if (totalBytes + fileBuffer.length > MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES) {
      throw new Error('添付ファイルの合計サイズが上限（20MB）を超えています。');
    }
    totalBytes += fileBuffer.length;

    resolved.push({
      filename: finalFilename,
      content: fileBuffer.toString('base64'),
      content_type: contentType,
    });
  }

  return resolved;
}
