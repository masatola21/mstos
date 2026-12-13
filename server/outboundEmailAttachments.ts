import type { SupabaseClient } from '@supabase/supabase-js';
import {
  OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
  inferOutboundMimeType,
  sanitizeOutboundFilename,
} from '../src/utils/outboundEmailAttachments.js';

export function isValidUuidString(val: unknown): val is string {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val.trim());
}

export function isOwnedStoragePath(storagePath: string, userId: string): boolean {
  if (!storagePath || !userId) return false;
  const normalized = storagePath.replace(/^\/+/, '');
  if (normalized.includes('..')) return false;
  return normalized.startsWith(`${userId}/`) || normalized.includes(`/${userId}/`);
}

export function decodeValidatedBase64(rawBase64: unknown, maxBytes: number): Buffer {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    throw new Error('ファイルデータが空です。');
  }
  const stripped = rawBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const buf = Buffer.from(stripped, 'base64');
  if (buf.length === 0) {
    throw new Error('有効なBase64ファイルデータではありません。');
  }
  if (buf.length > maxBytes) {
    throw new Error(`添付ファイルサイズが上限（${Math.round(maxBytes / (1024 * 1024))}MB）を超えています。`);
  }
  return buf;
}

export async function resolveOutboundEmailAttachments(params: {
  attachments: any[];
  ownerId: string;
  supabase: SupabaseClient;
  generateDocumentPdf: (docData: any, companyName: string) => Promise<Buffer>;
  alreadyIncludedDocId?: string | null;
}): Promise<Array<{ filename: string; content: string; content_type?: string }>> {
  const result: Array<{ filename: string; content: string; content_type?: string }> = [];
  const items = Array.isArray(params.attachments) ? params.attachments : [];

  for (const att of items) {
    if (!att || typeof att !== 'object') continue;
    const filename = sanitizeOutboundFilename(att.filename || att.name, 'attachment');
    const contentType = inferOutboundMimeType(att.content_type, filename);

    if (att.document_id && isValidUuidString(att.document_id)) {
      if (params.alreadyIncludedDocId && att.document_id === params.alreadyIncludedDocId) {
        continue;
      }
      const { data: docData } = await params.supabase
        .from('customer_documents')
        .select('id,owner_id,title,document_type,body_html,company_id,created_at')
        .eq('id', att.document_id)
        .eq('owner_id', params.ownerId)
        .maybeSingle();
      if (docData) {
        let docCompanyName = '';
        if (docData.company_id) {
          const { data: comp } = await params.supabase
            .from('companies')
            .select('company_name')
            .eq('id', docData.company_id)
            .maybeSingle();
          docCompanyName = comp?.company_name || '';
        }
        const pdfBuf = await params.generateDocumentPdf(docData, docCompanyName);
        result.push({
          filename: filename.toLowerCase().endsWith('.pdf') ? filename : `${docData.title || filename}.pdf`,
          content: pdfBuf.toString('base64'),
          content_type: 'application/pdf',
        });
      }
      continue;
    }

    if (typeof att.storage_path === 'string' && att.storage_path.trim()) {
      if (!isOwnedStoragePath(att.storage_path, params.ownerId)) continue;
      const bucket =
        att.bucket === 'mst-marketing-assets' ? 'mst-marketing-assets' : OUTBOUND_EMAIL_ATTACHMENTS_BUCKET;
      const { data: blob } = await params.supabase.storage.from(bucket).download(att.storage_path);
      if (blob) {
        const buf = Buffer.from(await blob.arrayBuffer());
        result.push({
          filename,
          content: buf.toString('base64'),
          content_type: contentType,
        });
      }
      continue;
    }

    if (typeof att.content === 'string' && att.content.trim()) {
      result.push({
        filename,
        content: att.content.replace(/^data:[^;]+;base64,/, ''),
        content_type: contentType,
      });
    }
  }

  return result;
}
