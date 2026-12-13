import type { ChatAttachmentKind, ChatAttachmentMeta, ChatAttachmentPayload } from '../types';

export const DEFAULT_ATTACHMENT_ONLY_PROMPT = '添付ファイルの内容を確認して、要点と対応案を整理してください。';
export const MAX_CHAT_ATTACHMENTS = 5;
export const MAX_CHAT_ATTACHMENT_BYTES = 12 * 1024 * 1024;
export const CHAT_ATTACHMENT_ACCEPT = '.pdf,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp,.gif';

export function formatChatAttachmentSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export async function prepareChatAttachmentFile(
  file: File,
  _existing?: ChatAttachmentPayload[],
): Promise<ChatAttachmentPayload> {
  if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(`「${file.name}」は上限（12MB）を超えています。`);
  }
  const mimeType = file.type || 'application/octet-stream';
  const isImage = mimeType.startsWith('image/');
  const isPdf = mimeType === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isText =
    !isPdf &&
    (mimeType.startsWith('text/') ||
      /\.(txt|md|csv|json|log)$/i.test(file.name));

  if (isText && file.size <= 512 * 1024) {
    const text = await file.text();
    return {
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fileName: file.name,
      mimeType,
      size: file.size,
      kind: 'text',
      extractedText: text.slice(0, 60000),
    };
  }

  const base64AndUrl = await new Promise<{ base64: string; dataUrl: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve({
        base64: comma >= 0 ? result.slice(comma + 1) : result,
        dataUrl: result,
      });
    };
    reader.onerror = () => reject(new Error(`「${file.name}」の読み込みに失敗しました。`));
    reader.readAsDataURL(file);
  });

  const kind: ChatAttachmentKind = isImage ? 'image' : isPdf ? 'pdf' : 'text';

  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name,
    mimeType,
    size: file.size,
    kind,
    dataBase64: base64AndUrl.base64,
    ...(isImage ? { previewDataUrl: base64AndUrl.dataUrl } : {}),
  };
}

export function stripChatAttachmentPayloadsForStorage(
  attachments?: ChatAttachmentPayload[],
): ChatAttachmentMeta[] | undefined {
  if (!Array.isArray(attachments) || attachments.length === 0) return undefined;
  return attachments.map(({ id, fileName, mimeType, size, kind }) => ({
    id,
    fileName,
    mimeType,
    size,
    kind,
  }));
}

export function stripChatAttachmentPayloadsForRequest(
  attachments?: ChatAttachmentPayload[],
): ChatAttachmentPayload[] | undefined {
  if (!Array.isArray(attachments) || attachments.length === 0) return undefined;
  return attachments.slice(0, MAX_CHAT_ATTACHMENTS);
}

export function sanitizeServerChatAttachments(
  attachments: unknown,
): { ok: boolean; valid: boolean; attachments: ChatAttachmentPayload[]; error?: string } {
  if (!Array.isArray(attachments)) return { ok: true, valid: true, attachments: [] };
  const cleaned: ChatAttachmentPayload[] = [];
  for (const item of attachments.slice(0, MAX_CHAT_ATTACHMENTS)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, any>;
    const rawKind = String(obj.kind || '').toLowerCase();
    const kind: ChatAttachmentKind =
      rawKind === 'image' ? 'image' : rawKind === 'pdf' ? 'pdf' : 'text';
    cleaned.push({
      id: String(obj.id || `att-${cleaned.length}`),
      fileName: String(obj.fileName || obj.name || 'file').slice(0, 160),
      mimeType: String(obj.mimeType || 'application/octet-stream'),
      size: Number(obj.size || 0),
      kind,
      ...(typeof obj.dataBase64 === 'string'
        ? { dataBase64: obj.dataBase64 }
        : typeof obj.base64Data === 'string'
        ? { dataBase64: obj.base64Data }
        : {}),
      ...(typeof obj.extractedText === 'string'
        ? { extractedText: obj.extractedText.slice(0, 60000) }
        : typeof obj.textContent === 'string'
        ? { extractedText: obj.textContent.slice(0, 60000) }
        : {}),
    });
  }
  return { ok: true, valid: true, attachments: cleaned };
}

export function buildAttachmentContextText(
  attachments?: Array<{
    fileName?: string;
    name?: string;
    mimeType?: string;
    size?: number;
    kind?: string;
    extractedText?: string;
    textContent?: string;
  }> | null,
): string {
  if (!Array.isArray(attachments) || attachments.length === 0) return '';
  return attachments
    .map((att) => {
      const label = att.fileName || att.name || 'file';
      const txt = att.extractedText || att.textContent;
      if (txt) {
        return `【添付ファイル: ${label} (${att.mimeType || 'text/plain'})】\n${txt}`;
      }
      return `【添付ファイル: ${label} (${att.mimeType || 'application/octet-stream'}, ${formatChatAttachmentSize(att.size)})】`;
    })
    .join('\n\n');
}
