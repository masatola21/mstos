import type { SupabaseClient } from '@supabase/supabase-js';

export const EMAIL_ATTACHMENTS_BUCKET = 'mst-email-attachments';
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024; // 15MB per attachment
const MAX_INLINE_DATA_URI_BYTES = 4 * 1024 * 1024; // 4MB per image data URI fallback
const RESEND_LIST_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESEND_LIST_CACHE_MAX = 500;
const RESEND_FETCH_TIMEOUT_MS = 3500;

const resendAttachmentsCache = new Map<string, { items: any[]; expiresAt: number }>();

function getCachedResendList(emailId: string): any[] | null {
  const entry = resendAttachmentsCache.get(emailId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    resendAttachmentsCache.delete(emailId);
    return null;
  }
  return entry.items;
}

function setCachedResendList(emailId: string, items: any[]) {
  if (resendAttachmentsCache.size >= RESEND_LIST_CACHE_MAX) {
    const oldestKey = resendAttachmentsCache.keys().next().value;
    if (oldestKey) resendAttachmentsCache.delete(oldestKey);
  }
  resendAttachmentsCache.set(emailId, {
    items,
    expiresAt: Date.now() + RESEND_LIST_CACHE_TTL_MS,
  });
}

export interface InboundEmailAttachmentMeta {
  id: string;
  filename: string;
  content_type: string;
  content_disposition?: string;
  content_id?: string | null;
  size?: number;
  storage_path?: string | null;
  download_url?: string | null;
  preview_url?: string | null;
  is_image?: boolean;
  is_inline?: boolean;
}

export interface DownloadedInboundAttachment extends InboundEmailAttachmentMeta {
  buffer?: Buffer;
  content?: string;
}

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'avif',
  'heic',
  'heif',
  'ico',
  'tif',
  'tiff',
]);

export function normalizeContentId(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  let unquoted = s;
  if (unquoted.startsWith('<') && unquoted.endsWith('>') && unquoted.length >= 2) {
    unquoted = unquoted.slice(1, -1).trim();
  }
  return unquoted.replace(/^cid:/i, '').trim();
}

export function sanitizeAttachmentFilename(filename?: string | null, contentType?: string | null): string {
  const raw = String(filename || '').trim();
  const base = raw.split(/[\\/]/).pop() || '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 140);
  if (cleaned) return cleaned;

  const mime = String(contentType || '').toLowerCase();
  const ext = mime.includes('png')
    ? 'png'
    : mime.includes('jpeg') || mime.includes('jpg')
    ? 'jpg'
    : mime.includes('gif')
    ? 'gif'
    : mime.includes('webp')
    ? 'webp'
    : mime.includes('pdf')
    ? 'pdf'
    : 'bin';
  return `attachment.${ext}`;
}

export function isImageAttachment(contentType?: string | null, filename?: string | null): boolean {
  const mime = String(contentType || '').trim().toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = String(filename || '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot >= 0) {
    const ext = name.slice(dot + 1);
    if (IMAGE_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function inferMimeType(contentType?: string | null, filename?: string | null): string {
  const raw = String(contentType || '').trim().toLowerCase().split(';')[0].trim();
  if (raw && raw !== 'application/octet-stream') return raw;
  const name = String(filename || '').trim().toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.svg')) return 'image/svg+xml';
  if (name.endsWith('.bmp')) return 'image/bmp';
  if (name.endsWith('.avif')) return 'image/avif';
  if (name.endsWith('.pdf')) return 'application/pdf';
  return raw || 'application/octet-stream';
}

export function extractCidReferences(html: string): string[] {
  if (!html) return [];
  const found = new Set<string>();
  const regex = /(?:src\s*=\s*(?:"cid:([^"]+)"|'cid:([^']+)'|cid:([^\s"'<>`]+))|url\(\s*["']?cid:([^"')\s]+)["']?\s*\))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const rawCid = match[1] || match[2] || match[3] || match[4] || '';
    const norm = normalizeContentId(rawCid);
    if (norm) found.add(norm);
  }
  return Array.from(found);
}

function isSafeResolvedUrl(url?: string | null): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) || /^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed);
}

/**
 * HTML内の `cid:...` 画像参照を、署名付きURLまたは data: URI に安全に置換する
 */
export function replaceCidImagesInHtml(
  html: string,
  attachments: Array<{
    id?: string;
    filename?: string;
    content_id?: string | null;
    resolvedUrl?: string | null;
    preview_url?: string | null;
  }>,
): string {
  if (!html || !Array.isArray(attachments) || attachments.length === 0) return html || '';

  const cidMap = new Map<string, string>();
  for (const att of attachments) {
    const targetUrl = isSafeResolvedUrl(att.resolvedUrl)
      ? att.resolvedUrl
      : isSafeResolvedUrl(att.preview_url)
      ? att.preview_url
      : null;
    if (!targetUrl) continue;

    const normCid = normalizeContentId(att.content_id);
    if (normCid) {
      cidMap.set(normCid.toLowerCase(), targetUrl);
      try {
        cidMap.set(decodeURIComponent(normCid).toLowerCase(), targetUrl);
      } catch {}
    }
    if (att.filename) {
      const cleanName = att.filename.trim().toLowerCase();
      if (cleanName && !cidMap.has(cleanName)) {
        cidMap.set(cleanName, targetUrl);
      }
    }
  }

  if (cidMap.size === 0) return html;

  const lookupCid = (rawToken: string): string | null => {
    const norm = normalizeContentId(rawToken).toLowerCase();
    if (!norm) return null;
    if (cidMap.has(norm)) return cidMap.get(norm)!;
    try {
      const decoded = decodeURIComponent(norm).toLowerCase();
      if (cidMap.has(decoded)) return cidMap.get(decoded)!;
    } catch {}
    // Fallback: part before @ if mailer added domain suffix or vice versa
    const prefix = norm.split('@')[0];
    if (prefix) {
      for (const [key, val] of cidMap.entries()) {
        if (key === prefix || key.split('@')[0] === prefix) {
          return val;
        }
      }
    }
    return null;
  };

  let out = html.replace(
    /src\s*=\s*(?:"cid:([^"]+)"|'cid:([^']+)'|cid:([^\s"'<>`]+))/gi,
    (full, q1, q2, q3) => {
      const rawCid = q1 ?? q2 ?? q3 ?? '';
      const resolved = lookupCid(rawCid);
      return resolved ? `src="${resolved}"` : full;
    },
  );

  out = out.replace(
    /url\(\s*["']?cid:([^"')\s]+)["']?\s*\)/gi,
    (full, rawCid) => {
      const resolved = lookupCid(rawCid);
      return resolved ? `url("${resolved}")` : full;
    },
  );

  return out;
}

export function mergeResendAttachmentLists(
  inlineMeta: unknown,
  apiMeta: unknown,
): DownloadedInboundAttachment[] {
  const inlineList = Array.isArray(inlineMeta) ? inlineMeta : [];
  const apiList = Array.isArray(apiMeta) ? apiMeta : [];
  const merged = new Map<string, DownloadedInboundAttachment>();

  const toRecord = (item: any, idx: number): (DownloadedInboundAttachment & { _hasExplicitDisposition?: boolean }) | null => {
    if (!item || typeof item !== 'object') return null;
    const filename = String(item.filename || item.name || '').trim() || `attachment_${idx + 1}`;
    const contentType = inferMimeType(item.content_type || item.contentType, filename);
    const contentId = normalizeContentId(item.content_id || item.contentId) || null;
    const id = String(item.id || contentId || `${filename}_${idx}`).trim();
    const rawDisposition = item.content_disposition ?? item.contentDisposition;
    const hasExplicitDisposition = typeof rawDisposition === 'string' && rawDisposition.trim().length > 0;
    const disposition = hasExplicitDisposition ? String(rawDisposition).trim() : (contentId ? 'inline' : 'attachment');
    const isImage = isImageAttachment(contentType, filename);
    return {
      id,
      filename,
      content_type: contentType,
      content_disposition: disposition,
      content_id: contentId,
      size: typeof item.size === 'number' ? item.size : undefined,
      storage_path: typeof item.storage_path === 'string' ? item.storage_path : null,
      download_url: typeof item.download_url === 'string' ? item.download_url : null,
      content: typeof item.content === 'string' ? item.content : undefined,
      is_image: isImage,
      is_inline: disposition.toLowerCase() === 'inline' || Boolean(contentId),
      _hasExplicitDisposition: hasExplicitDisposition,
    };
  };

  inlineList.forEach((item, idx) => {
    const rec = toRecord(item, idx);
    if (!rec) return;
    const { _hasExplicitDisposition: _, ...clean } = rec;
    merged.set(rec.id, clean);
  });

  apiList.forEach((item, idx) => {
    const rec = toRecord(item, idx);
    if (!rec) return;
    const { _hasExplicitDisposition, ...cleanRec } = rec;
    const existing = merged.get(cleanRec.id);
    if (existing) {
      const mergedContentId = cleanRec.content_id || existing.content_id || null;
      const mergedDisposition = _hasExplicitDisposition
        ? cleanRec.content_disposition
        : existing.content_disposition;
      merged.set(cleanRec.id, {
        ...existing,
        ...cleanRec,
        filename: cleanRec.filename || existing.filename,
        content_type: cleanRec.content_type || existing.content_type,
        content_disposition: mergedDisposition,
        content_id: mergedContentId,
        download_url: cleanRec.download_url || existing.download_url,
        storage_path: existing.storage_path || cleanRec.storage_path || null,
        content: cleanRec.content || existing.content,
        is_image: Boolean(existing.is_image || cleanRec.is_image),
        is_inline: Boolean(existing.is_inline || cleanRec.is_inline || mergedContentId),
      });
    } else {
      merged.set(cleanRec.id, cleanRec);
    }
  });

  return Array.from(merged.values());
}

export async function fetchResendReceivingAttachments(
  emailId: string,
  apiKey: string,
  inlineMeta?: unknown,
): Promise<DownloadedInboundAttachment[]> {
  let apiItems: any[] = [];
  if (emailId && !emailId.startsWith('sim-') && apiKey) {
    const cached = getCachedResendList(emailId);
    if (cached !== null) {
      apiItems = cached;
    } else {
      try {
        const resp = await fetch(
          `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(RESEND_FETCH_TIMEOUT_MS) : undefined,
          },
        );
        if (resp.ok) {
          const json = (await resp.json().catch(() => ({}))) as any;
          apiItems = Array.isArray(json?.data)
            ? json.data
            : Array.isArray(json)
            ? json
            : [];
          setCachedResendList(emailId, apiItems);
        }
      } catch (err: any) {
        console.warn('[InboundAttachments] Resend attachments list fetch warning:', err?.message);
      }
    }
  }
  return mergeResendAttachmentLists(inlineMeta, apiItems);
}

export async function downloadResendAttachmentBytes(
  emailId: string,
  att: DownloadedInboundAttachment,
  apiKey: string,
  maxBytes = MAX_DOWNLOAD_BYTES,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (att.content) {
    try {
      const buf = Buffer.from(att.content, 'base64');
      if (buf.length > 0 && buf.length <= maxBytes) {
        return { buffer: buf, contentType: inferMimeType(att.content_type, att.filename) };
      }
    } catch {}
  }

  let downloadUrl = att.download_url || null;
  let resolvedType = inferMimeType(att.content_type, att.filename);

  if (!downloadUrl && emailId && !emailId.startsWith('sim-') && att.id && apiKey) {
    try {
      const metaRes = await fetch(
        `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(att.id)}`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(RESEND_FETCH_TIMEOUT_MS) : undefined,
        },
      );
      if (metaRes.ok) {
        const metaJson = (await metaRes.json().catch(() => ({}))) as any;
        const data = metaJson?.data && typeof metaJson.data === 'object' ? metaJson.data : metaJson;
        if (typeof data?.download_url === 'string') {
          downloadUrl = data.download_url;
        }
        if (typeof data?.content_type === 'string') {
          resolvedType = inferMimeType(data.content_type, att.filename);
        }
      }
    } catch (err: any) {
      console.warn('[InboundAttachments] Resend single attachment metadata warning:', err?.message);
    }
  }

  if (!downloadUrl) return null;

  try {
    const fileRes = await fetch(downloadUrl, {
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(RESEND_FETCH_TIMEOUT_MS) : undefined,
    });
    if (!fileRes.ok) return null;
    const contentLengthHeader = Number(fileRes.headers.get('content-length') || 0);
    if (contentLengthHeader > maxBytes) return null;
    const arrayBuf = await fileRes.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0 || buf.length > maxBytes) return null;
    const headerType = fileRes.headers.get('content-type');
    return {
      buffer: buf,
      contentType: inferMimeType(headerType || resolvedType, att.filename),
    };
  } catch (err: any) {
    console.warn('[InboundAttachments] Attachment binary download warning:', err?.message);
    return null;
  }
}

let bucketReadyPromise: Promise<boolean> | null = null;

export async function ensureEmailAttachmentsBucket(supabase: SupabaseClient): Promise<boolean> {
  if (!bucketReadyPromise) {
    bucketReadyPromise = (async () => {
      try {
        const { data: existing } = await supabase.storage.getBucket(EMAIL_ATTACHMENTS_BUCKET);
        if (existing) return true;
        const { error } = await supabase.storage.createBucket(EMAIL_ATTACHMENTS_BUCKET, {
          public: false,
          fileSizeLimit: 20 * 1024 * 1024,
        });
        if (error && !/already exists/i.test(error.message || '')) {
          console.warn('[InboundAttachments] Could not create storage bucket:', error.message);
          return false;
        }
        return true;
      } catch (err: any) {
        console.warn('[InboundAttachments] Storage bucket check failed:', err?.message);
        return false;
      }
    })();
  }
  const ok = await bucketReadyPromise;
  if (!ok) {
    bucketReadyPromise = null;
  }
  return ok;
}

export async function ingestAndStoreInboundAttachments(params: {
  supabase: SupabaseClient;
  ownerId: string;
  providerEmailId: string;
  apiKey: string;
  inlineAttachments?: unknown;
}): Promise<{
  storedMeta: InboundEmailAttachmentMeta[];
  downloaded: DownloadedInboundAttachment[];
}> {
  const listed = await fetchResendReceivingAttachments(
    params.providerEmailId,
    params.apiKey,
    params.inlineAttachments,
  );
  if (listed.length === 0) {
    return { storedMeta: [], downloaded: [] };
  }

  const bucketOk = await ensureEmailAttachmentsBucket(params.supabase);
  const downloaded: DownloadedInboundAttachment[] = [];
  const storedMeta: InboundEmailAttachmentMeta[] = [];

  for (let i = 0; i < listed.length; i++) {
    const att = listed[i];
    const bin = await downloadResendAttachmentBytes(params.providerEmailId, att, params.apiKey);
    let storagePath: string | null = att.storage_path || null;

    if (bin && bucketOk && !storagePath) {
      const safeName = sanitizeAttachmentFilename(att.filename, bin.contentType);
      const safeEmailId = params.providerEmailId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const safeAttId = att.id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
      const candidatePath = `${params.ownerId}/${safeEmailId}/${safeAttId}_${safeName}`;
      try {
        const { error: upErr } = await params.supabase.storage
          .from(EMAIL_ATTACHMENTS_BUCKET)
          .upload(candidatePath, bin.buffer, {
            contentType: bin.contentType,
            upsert: true,
          });
        if (!upErr) {
          storagePath = candidatePath;
        } else {
          console.warn('[InboundAttachments] Storage upload failed:', upErr.message);
        }
      } catch (err: any) {
        console.warn('[InboundAttachments] Storage upload exception:', err?.message);
      }
    }

    const meta: InboundEmailAttachmentMeta = {
      id: att.id,
      filename: att.filename,
      content_type: bin?.contentType || att.content_type,
      content_disposition: att.content_disposition,
      content_id: att.content_id || null,
      size: bin?.buffer.length ?? att.size,
      storage_path: storagePath,
      is_image: isImageAttachment(bin?.contentType || att.content_type, att.filename),
      is_inline: att.is_inline,
    };
    storedMeta.push(meta);

    downloaded.push({
      ...meta,
      download_url: att.download_url,
      buffer: bin?.buffer,
      content: bin?.buffer ? bin.buffer.toString('base64') : att.content,
    });
  }

  return { storedMeta, downloaded };
}

/**
 * 受信メール1件の表示用に、添付ファイルのプレビューURL（署名付きURLまたはdata URI）と
 * `cid:` を解決済みの `resolved_html_body` を構築する。
 * DBに `attachments` カラムが無い環境や、過去の受信メールでも `provider_email_id` から自動補完する。
 */
export async function resolveInboundEmailViewData(params: {
  supabase: SupabaseClient;
  row: {
    id: string;
    owner_id?: string | null;
    provider_email_id?: string | null;
    text_body?: string | null;
    html_body?: string | null;
    attachments?: unknown;
  };
  apiKey: string;
}): Promise<{
  resolved_html_body: string;
  attachments: InboundEmailAttachmentMeta[];
}> {
  const rawHtml = String(params.row.html_body || '');
  const providerEmailId = String(params.row.provider_email_id || '').trim();
  const initialStored = Array.isArray(params.row.attachments)
    ? (params.row.attachments as any[]).filter((x) => x && typeof x === 'object')
    : [];

  let items: DownloadedInboundAttachment[] = mergeResendAttachmentLists(initialStored, []);

  // 過去メールやDBにattachmentsカラムが無い場合でも Resend Receiving API から取得
  const needsLiveFetch =
    Boolean(providerEmailId) &&
    !providerEmailId.startsWith('sim-') &&
    Boolean(params.apiKey) &&
    (items.length === 0 ||
      items.some((a) => !a.storage_path && !a.download_url));

  if (needsLiveFetch) {
    const liveItems = await fetchResendReceivingAttachments(providerEmailId, params.apiKey, items);
    if (liveItems.length > 0) {
      items = liveItems;
    }
  }

  const resolvedAttachments: InboundEmailAttachmentMeta[] = await Promise.all(
    items.map(async (att) => {
      let previewUrl: string | null = null;
      const isImage = isImageAttachment(att.content_type, att.filename);
      const mime = inferMimeType(att.content_type, att.filename);

      // 1. Storage に保存済みの場合は 1時間有効の署名付き URL を発行
      if (att.storage_path) {
        try {
          const { data: signed } = await params.supabase.storage
            .from(EMAIL_ATTACHMENTS_BUCKET)
            .createSignedUrl(att.storage_path, 3600);
          if (signed?.signedUrl) {
            previewUrl = signed.signedUrl;
          }
        } catch {}
      }

      // 2. 画像かつ署名付きURLが取得できない場合は、Resendからバイナリ取得して data: URI 化（即時表示＋過去メール対応）
      if (!previewUrl && isImage) {
        const bin = await downloadResendAttachmentBytes(
          providerEmailId,
          att,
          params.apiKey,
          MAX_INLINE_DATA_URI_BYTES,
        );
        if (bin) {
          const safeMime = inferMimeType(bin.contentType, att.filename);
          if (safeMime.startsWith('image/')) {
            previewUrl = `data:${safeMime};base64,${bin.buffer.toString('base64')}`;
          }
        }
      }

      return {
        id: att.id,
        filename: att.filename,
        content_type: mime,
        content_disposition: att.content_disposition,
        content_id: att.content_id || null,
        size: att.size,
        storage_path: att.storage_path || null,
        preview_url: previewUrl,
        download_url: `/api/inbox/email/messages/${encodeURIComponent(params.row.id)}/attachments/${encodeURIComponent(att.id)}`,
        is_image: isImage,
        is_inline: att.is_inline,
      };
    }),
  );

  const resolvedHtml = replaceCidImagesInHtml(
    rawHtml,
    resolvedAttachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      content_id: a.content_id,
      resolvedUrl: a.preview_url,
    })),
  );

  return {
    resolved_html_body: resolvedHtml,
    attachments: resolvedAttachments,
  };
}
