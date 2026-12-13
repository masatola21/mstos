import React, { useRef, useState } from 'react';
import { Paperclip, FileText, X, Loader2 } from 'lucide-react';
import { getSupabase, getSessionUserFast } from '../../lib/supabaseClient';
import {
  BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS,
  MAX_OUTBOUND_ATTACHMENT_BYTES,
  OUTBOUND_EMAIL_ATTACHMENTS_BUCKET,
  buildAsciiStorageObjectKey,
  extractFileExtension,
  formatAttachmentSize,
  inferOutboundMimeType,
  sanitizeOutboundFilename,
  type OutboundEmailAttachmentMeta,
} from '../../utils/outboundEmailAttachments';

interface CustomerDocumentLike {
  id: string;
  title?: string | null;
  document_type?: string | null;
}

interface EmailAttachmentsPickerProps {
  attachments: OutboundEmailAttachmentMeta[];
  onChange: (next: OutboundEmailAttachmentMeta[]) => void;
  onUploadingChange?: (uploading: boolean) => void;
  availableCustomerDocs?: CustomerDocumentLike[];
  excludedDocId?: string | null;
  compact?: boolean;
  isEmailAndLineBoth?: boolean;
}

export const EmailAttachmentsPicker: React.FC<EmailAttachmentsPickerProps> = ({
  attachments,
  onChange,
  onUploadingChange,
  availableCustomerDocs = [],
  excludedDocId = null,
  compact = false,
  isEmailAndLineBoth = false,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const selectableDocs = availableCustomerDocs.filter(
    (doc) => doc.id !== excludedDocId && !attachments.some((a) => a.document_id === doc.id),
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError('');
    setUploading(true);
    onUploadingChange?.(true);

    try {
      const db = getSupabase();
      const user = db ? await getSessionUserFast(db) : null;
      const next = [...attachments];

      for (const file of files) {
        const ext = extractFileExtension(file.name);
        if (ext && BLOCKED_EMAIL_ATTACHMENT_EXTENSIONS.has(ext)) {
          setError(`セキュリティ上の理由で「.${ext}」ファイルは添付できません。`);
          continue;
        }
        if (file.size > MAX_OUTBOUND_ATTACHMENT_BYTES) {
          setError(`「${file.name}」は15MBを超えているため添付できません。`);
          continue;
        }

        const safeName = sanitizeOutboundFilename(file.name);
        const contentType = inferOutboundMimeType(file.type, safeName);
        const attId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let storagePath: string | undefined;

        if (db && user) {
          const objectKey = buildAsciiStorageObjectKey(user.id, attId, safeName);
          const { error: upErr } = await db.storage
            .from(OUTBOUND_EMAIL_ATTACHMENTS_BUCKET)
            .upload(objectKey, file, { contentType, upsert: false });
          if (!upErr) {
            storagePath = objectKey;
          }
        }

        next.push({
          id: attId,
          filename: safeName,
          content_type: contentType,
          size: file.size,
          ...(storagePath
            ? { storage_path: storagePath, bucket: OUTBOUND_EMAIL_ATTACHMENTS_BUCKET }
            : {}),
          source: 'pc',
        });
      }

      onChange(next);
    } catch (err: any) {
      setError(err?.message || '添付ファイルの追加に失敗しました。');
    } finally {
      setUploading(false);
      onUploadingChange?.(false);
    }
  };

  const handleAddCustomerDoc = (docId: string) => {
    if (!docId) return;
    const doc = availableCustomerDocs.find((d) => d.id === docId);
    if (!doc) return;
    const filename = sanitizeOutboundFilename(`${doc.title || '書類'}.pdf`);
    onChange([
      ...attachments,
      {
        id: `doc-${doc.id}`,
        filename,
        content_type: 'application/pdf',
        size: 0,
        document_id: doc.id,
        source: 'document',
      },
    ]);
  };

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50/70 ${
        compact ? 'p-3 space-y-2' : 'p-4 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          <Paperclip className="w-3.5 h-3.5 text-purple-600" />
          <span>メール添付ファイル（任意）</span>
          {isEmailAndLineBoth && (
            <span className="text-[10px] font-medium text-slate-500">※メール送信のみ添付</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectableDocs.length > 0 && (
            <select
              value=""
              onChange={(e) => handleAddCustomerDoc(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
            >
              <option value="">＋ 顧客書類から添付</option>
              {selectableDocs.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.title || '無題の書類'}
                </option>
              ))}
            </select>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-50 cursor-pointer disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Paperclip className="w-3 h-3" />}
            <span>{uploading ? '処理中…' : 'ファイルを追加'}</span>
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
          {error}
        </p>
      )}

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-white px-2 py-1 text-[11px] text-slate-800"
            >
              <FileText className="w-3 h-3 text-purple-600 shrink-0" />
              <span className="truncate max-w-[180px] font-medium">{att.filename}</span>
              {att.size > 0 && (
                <span className="text-[10px] text-slate-400">{formatAttachmentSize(att.size)}</span>
              )}
              <button
                type="button"
                onClick={() => onChange(attachments.filter((item) => item.id !== att.id))}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                aria-label={`${att.filename}を削除`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
