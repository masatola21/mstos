import type { SupabaseClient } from '@supabase/supabase-js';

export const EMAIL_ATTACHMENTS_BUCKET = 'mst-inbound-email-attachments';

export interface DownloadedInboundAttachment {
  id: string;
  filename: string;
  content_type: string;
  content_id: string | null;
  size?: number;
  buffer: Buffer;
}

export interface StoredInboundAttachmentMeta {
  id: string;
  filename: string;
  content_type: string;
  content_id: string | null;
  size: number;
  storage_path?: string;
  download_url?: string | null;
}

export function normalizeContentId(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^<+|>+$/g, '').trim();
  return cleaned || null;
}

export function sanitizeAttachmentFilename(filename?: string | null, contentType?: string | null): string {
  const raw = String(filename || '').trim();
  const base = raw
    .replace(/[\r\n/\\:*?"<>|]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/_+/g, '_')
    .trim();
  if (base && base !== '_') return base.slice(0, 120);
  const extMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'text/plain': 'txt',
    'text/csv': 'csv',
  };
  const ext = (contentType && extMap[contentType.toLowerCase().split(';')[0].trim()]) || 'bin';
  return `attachment.${ext}`;
}

export async function fetchResendReceivingAttachments(
  providerEmailId: string,
  apiKey: string,
): Promise<Array<{ id: string; filename: string; content_type: string; content_id: string | null; download_url: string | null; size?: number }>> {
  if (!providerEmailId || !apiKey) return [];
  try {
    const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(providerEmailId)}/attachments`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({})) as any;
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    return list.map((item: any, idx: number) => ({
      id: String(item.id || `att-${idx}`),
      filename: String(item.filename || item.name || `attachment-${idx}`),
      content_type: String(item.content_type || 'application/octet-stream'),
      content_id: normalizeContentId(item.content_id),
      download_url: typeof item.download_url === 'string' ? item.download_url : null,
      size: typeof item.size === 'number' ? item.size : undefined,
    }));
  } catch {
    return [];
  }
}

export async function downloadResendAttachmentBytes(
  providerEmailId: string,
  att: { id?: string; filename?: string; content_type?: string; content_id?: string | null; download_url?: string | null },
  apiKey: string,
  maxBytes = 15 * 1024 * 1024,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    let downloadUrl = att.download_url || null;
    if (!downloadUrl && providerEmailId && att.id && apiKey) {
      const res = await fetch(
        `https://api.resend.com/emails/receiving/${encodeURIComponent(providerEmailId)}/attachments/${encodeURIComponent(att.id)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      if (res.ok) {
        const json = await res.json().catch(() => ({})) as any;
        downloadUrl = json?.download_url || null;
      }
    }
    if (!downloadUrl) return null;
    const fileRes = await fetch(downloadUrl);
    if (!fileRes.ok) return null;
    const arr = await fileRes.arrayBuffer();
    if (arr.byteLength > maxBytes) return null;
    return {
      buffer: Buffer.from(arr),
      contentType: fileRes.headers.get('content-type') || att.content_type || 'application/octet-stream',
    };
  } catch {
    return null;
  }
}

export async function ingestAndStoreInboundAttachments(params: {
  supabase: SupabaseClient;
  ownerId: string;
  providerEmailId: string;
  apiKey: string;
  inlineAttachments?: any[];
}): Promise<{ storedMeta: StoredInboundAttachmentMeta[]; downloaded: DownloadedInboundAttachment[] }> {
  const inline = Array.isArray(params.inlineAttachments) ? params.inlineAttachments : [];
  const listed = params.apiKey && params.providerEmailId && !params.providerEmailId.startsWith('sim-')
    ? await fetchResendReceivingAttachments(params.providerEmailId, params.apiKey)
    : [];
  const sourceList = listed.length > 0 ? listed : inline;
  const storedMeta: StoredInboundAttachmentMeta[] = [];
  const downloaded: DownloadedInboundAttachment[] = [];

  for (let idx = 0; idx < sourceList.length; idx += 1) {
    const raw = sourceList[idx] || {};
    const id = String(raw.id || `att-${idx}`);
    const filename = String(raw.filename || raw.name || `attachment-${idx}`);
    const contentType = String(raw.content_type || 'application/octet-stream');
    const contentId = normalizeContentId(raw.content_id);
    let buffer: Buffer | null = null;

    if (typeof raw.content === 'string' && raw.content.trim()) {
      try {
        buffer = Buffer.from(raw.content, 'base64');
      } catch {
        buffer = null;
      }
    }
    if (!buffer) {
      const dl = await downloadResendAttachmentBytes(params.providerEmailId, raw, params.apiKey);
      if (dl) buffer = dl.buffer;
    }

    let storagePath: string | undefined;
    if (buffer && params.supabase) {
      const safeName = sanitizeAttachmentFilename(filename, contentType);
      const candidatePath = `${params.ownerId}/${params.providerEmailId}/${id}_${safeName}`;
      try {
        const up = await params.supabase.storage
          .from(EMAIL_ATTACHMENTS_BUCKET)
          .upload(candidatePath, buffer, { contentType, upsert: true });
        if (!up.error) storagePath = candidatePath;
      } catch {
        // Non-fatal
      }
      downloaded.push({
        id,
        filename,
        content_type: contentType,
        content_id: contentId,
        size: buffer.length,
        buffer,
      });
    }

    storedMeta.push({
      id,
      filename,
      content_type: contentType,
      content_id: contentId,
      size: buffer?.length ?? Number(raw.size || 0),
      ...(storagePath ? { storage_path: storagePath } : {}),
      ...(raw.download_url ? { download_url: raw.download_url } : {}),
    });
  }

  return { storedMeta, downloaded };
}

export async function resolveInboundEmailViewData(params: {
  supabase: SupabaseClient;
  row: {
    id: string;
    owner_id?: string | null;
    provider_email_id?: string | null;
    html_body?: string | null;
    attachments?: any[] | null;
  };
  apiKey: string;
}): Promise<{ resolved_html_body: string; attachments: StoredInboundAttachmentMeta[] }> {
  const storedList: StoredInboundAttachmentMeta[] = Array.isArray(params.row.attachments)
    ? params.row.attachments
    : [];
  const providerEmailId = String(params.row.provider_email_id || '').trim();
  const list =
    storedList.length > 0
      ? storedList
      : providerEmailId && !providerEmailId.startsWith('sim-') && params.apiKey
      ? await fetchResendReceivingAttachments(providerEmailId, params.apiKey).then((items) =>
          items.map((a) => ({
            id: a.id,
            filename: a.filename,
            content_type: a.content_type,
            content_id: a.content_id,
            size: Number(a.size || 0),
            download_url: a.download_url,
          })),
        )
      : [];

  let resolvedHtml = String(params.row.html_body || '');
  for (const att of list) {
    const cid = normalizeContentId(att.content_id);
    if (cid && resolvedHtml) {
      const apiUrl = `/api/inbox/email/messages/${encodeURIComponent(params.row.id)}/attachments/${encodeURIComponent(att.id)}?inline=1`;
      const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      resolvedHtml = resolvedHtml.replace(new RegExp(`cid:${escapedCid}`, 'gi'), apiUrl);
    }
  }

  return {
    resolved_html_body: resolvedHtml,
    attachments: list,
  };
}
