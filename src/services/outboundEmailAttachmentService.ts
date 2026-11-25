import { getSupabase } from '../lib/supabaseClient';
import {
  MAX_OUTBOUND_JSON_FALLBACK_BYTES,
  OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
  buildAsciiStorageObjectKey,
  formatAttachmentSize,
  inferOutboundMimeType,
  sanitizeOutboundFilename,
  stripInlineBase64FromMetadata,
  validateOutboundAttachmentCandidate,
  type OutboundEmailAttachmentMeta,
} from '../utils/outboundEmailAttachments';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('ファイルの読み込みに失敗しました。'));
    reader.readAsDataURL(file);
  });
}

export async function uploadOutboundEmailFile(
  file: File,
  existingAttachments: OutboundEmailAttachmentMeta[],
): Promise<OutboundEmailAttachmentMeta> {
  const check = validateOutboundAttachmentCandidate(
    { name: file.name, size: file.size, type: file.type },
    existingAttachments,
  );
  if (!check.ok) {
    throw new Error(check.error || 'ファイルを添付できません。');
  }

  const db = getSupabase();
  if (!db) {
    throw new Error('データベース接続が初期化されていません。');
  }

  const { data: sessionData, error: sessionErr } = await db.auth.getSession();
  const userId = sessionData.session?.user?.id;
  const accessToken = sessionData.session?.access_token;
  if (sessionErr || !userId || !accessToken) {
    throw new Error('ログイン状態を確認できません。再度ログインしてください。');
  }

  const attachmentId = crypto.randomUUID();
  const safeDisplayName = sanitizeOutboundFilename(file.name, 'attachment');
  const contentType = inferOutboundMimeType(file.type, safeDisplayName);
  const storagePath = buildAsciiStorageObjectKey(userId, attachmentId, safeDisplayName);

  // Tier 1: 直接 Supabase Storage へアップロード（15MBまで・Vercelの4.5MB制限を回避）
  try {
    const { error: uploadError } = await db.storage
      .from(OUTBOUND_EMAIL_ATTACHMENTS_BUCKET)
      .upload(storagePath, file, {
        contentType,
        upsert: false,
      });
    if (!uploadError) {
      return {
        id: attachmentId,
        filename: safeDisplayName,
        content_type: contentType,
        size: file.size,
        storage_path: storagePath,
        bucket: OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
      };
    }
  } catch {
    // Fallback below
  }

  // Tier 2 & 3: 3MB以下の場合はサーバー経由アップロード（service_role）→ さらに不可ならメモリ内base64添付
  if (file.size > MAX_OUTBOUND_JSON_FALLBACK_BYTES) {
    throw new Error(
      `「${safeDisplayName}」（${formatAttachmentSize(file.size)}）のStorage保存に失敗しました。Storage権限のマイグレーション適用をご確認いただくか、${formatAttachmentSize(MAX_OUTBOUND_JSON_FALLBACK_BYTES)}以下のファイルでお試しください。`,
    );
  }

  const contentBase64 = await readFileAsBase64(file);
  try {
    const res = await fetch('/api/email/attachments/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        filename: safeDisplayName,
        contentType,
        contentBase64,
      }),
    });
    if (res.ok) {
      const uploaded = await res.json();
      if (uploaded?.storage_path) {
        return {
          id: uploaded.id || attachmentId,
          filename: uploaded.filename || safeDisplayName,
          content_type: uploaded.content_type || contentType,
          size: Number(uploaded.size || file.size),
          storage_path: uploaded.storage_path,
          bucket: uploaded.bucket || OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
        };
      }
    }
  } catch {
    // Fallback to inline base64
  }

  return {
    id: attachmentId,
    filename: safeDisplayName,
    content_type: contentType,
    size: file.size,
    content_base64: contentBase64,
  };
}

export async function removeUploadedOutboundAttachment(attachment: OutboundEmailAttachmentMeta): Promise<void> {
  if (!attachment.storage_path || attachment.bucket !== OUTBOUND_EMAIL_ATTACHMENTS_BUCKET) return;
  const db = getSupabase();
  if (!db) return;
  try {
    await db.storage.from(OUTBOUND_EMAIL_ATTACHMENTS_BUCKET).remove([attachment.storage_path]);
  } catch {
    // non-fatal cleanup
  }
}

export async function insertOutboxRowsWithAttachmentFallback(
  rows: Array<Record<string, any>>,
  attachments: OutboundEmailAttachmentMeta[],
  selectColumns: string,
): Promise<{ data: any[] | null; error: any }> {
  const db = getSupabase();
  if (!db) {
    return { data: null, error: new Error('Supabase接続がありません。') };
  }

  const metaOnly = stripInlineBase64FromMetadata(attachments);
  if (metaOnly.length === 0) {
    return await db.from('communication_outbox').insert(rows).select(selectColumns);
  }

  const rowsWithAttachments = rows.map((row) =>
    row.channel === 'email' ? { ...row, attachments: metaOnly } : row,
  );
  const firstAttempt = await db.from('communication_outbox').insert(rowsWithAttachments).select(selectColumns);
  if (
    firstAttempt.error &&
    (firstAttempt.error.code === 'PGRST204' ||
      String(firstAttempt.error.message || '').includes('attachments') ||
      String(firstAttempt.error.message || '').includes('schema cache'))
  ) {
    return await db.from('communication_outbox').insert(rows).select(selectColumns);
  }
  return firstAttempt;
}
