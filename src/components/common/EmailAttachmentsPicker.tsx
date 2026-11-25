import React, { useRef, useState } from 'react';
import {
  Paperclip,
  Upload,
  FileText,
  Image as ImageIcon,
  X,
  Loader2,
  AlertCircle,
  Plus,
} from 'lucide-react';
import {
  MAX_OUTBOUND_ATTACHMENTS,
  MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES,
  MAX_OUTBOUND_ATTACHMENT_FILE_BYTES,
  formatAttachmentSize,
  sanitizeOutboundFilename,
  type OutboundEmailAttachmentMeta,
} from '../../utils/outboundEmailAttachments';
import {
  removeUploadedOutboundAttachment,
  uploadOutboundEmailFile,
} from '../../services/outboundEmailAttachmentService';

export interface CustomerDocQuickOption {
  id: string;
  title: string;
  document_type?: string | null;
}

interface EmailAttachmentsPickerProps {
  attachments: OutboundEmailAttachmentMeta[];
  onChange: React.Dispatch<React.SetStateAction<OutboundEmailAttachmentMeta[]>>;
  onUploadingChange?: (uploading: boolean) => void;
  availableCustomerDocs?: CustomerDocQuickOption[];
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [attachError, setAttachError] = useState('');
  const [selectedQuickDocId, setSelectedQuickDocId] = useState('');

  const totalBytes = attachments.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  const remainingSlots = Math.max(0, MAX_OUTBOUND_ATTACHMENTS - attachments.length);

  const selectableDocs = availableCustomerDocs.filter(
    (doc) =>
      doc.id &&
      doc.id !== excludedDocId &&
      !attachments.some((att) => att.document_id === doc.id),
  );

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setAttachError('');
    const files = Array.from(fileList);

    setUploadingCount((c) => {
      const next = c + files.length;
      onUploadingChange?.(next > 0);
      return next;
    });

    // Sequential upload against a live snapshot so total count/size checks stay exact
    let currentList = [...attachments];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const uploaded = await uploadOutboundEmailFile(file, currentList);
        currentList = [...currentList, uploaded];
        onChange((prev) => {
          if (prev.some((x) => x.id === uploaded.id)) return prev;
          return [...prev, uploaded];
        });
      } catch (err: any) {
        errors.push(err?.message || `「${file.name}」の添付に失敗しました。`);
      } finally {
        setUploadingCount((c) => {
          const next = Math.max(0, c - 1);
          onUploadingChange?.(next > 0);
          return next;
        });
      }
    }

    if (errors.length > 0) {
      setAttachError(errors[0]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAddQuickDoc = () => {
    setAttachError('');
    if (!selectedQuickDocId) return;
    if (attachments.length >= MAX_OUTBOUND_ATTACHMENTS) {
      setAttachError(`添付ファイルは1通あたり最大${MAX_OUTBOUND_ATTACHMENTS}件までです。`);
      return;
    }
    const target = selectableDocs.find((d) => d.id === selectedQuickDocId);
    if (!target) return;
    const safeTitle = sanitizeOutboundFilename(target.title || 'document', 'document');
    const filename = safeTitle.toLowerCase().endsWith('.pdf') ? safeTitle : `${safeTitle}.pdf`;
    const newItem: OutboundEmailAttachmentMeta = {
      id: `doc-${target.id}`,
      filename,
      content_type: 'application/pdf',
      size: 0,
      document_id: target.id,
    };
    onChange((prev) => {
      if (prev.some((x) => x.document_id === target.id)) return prev;
      return [...prev, newItem];
    });
    setSelectedQuickDocId('');
  };

  const handleRemove = (item: OutboundEmailAttachmentMeta) => {
    setAttachError('');
    onChange((prev) => prev.filter((x) => x.id !== item.id));
    void removeUploadedOutboundAttachment(item);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <Paperclip className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          <span>添付ファイル（任意）</span>
          {attachments.length > 0 && (
            <span className="rounded-full bg-purple-100 text-purple-800 px-2 py-0.5 text-[10px] font-bold">
              {attachments.length}件{totalBytes > 0 ? ` · ${formatAttachmentSize(totalBytes)}` : ''}
            </span>
          )}
        </div>
        <span className="text-[10px] text-slate-500">
          最大{MAX_OUTBOUND_ATTACHMENTS}件・1ファイル{formatAttachmentSize(MAX_OUTBOUND_ATTACHMENT_FILE_BYTES)}（合計{formatAttachmentSize(MAX_OUTBOUND_ATTACHMENTS_TOTAL_BYTES)}）まで
        </span>
      </div>

      {/* Dropzone & file selector */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (remainingSlots > 0) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(false);
          if (remainingSlots > 0) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border-2 border-dashed transition-colors ${
          compact ? 'px-3 py-2.5' : 'px-4 py-3'
        } ${
          isDragging
            ? 'border-purple-500 bg-purple-50/80'
            : 'border-slate-300 bg-white hover:border-purple-400'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-600 min-w-0">
            {uploadingCount > 0 ? (
              <Loader2 className="w-4 h-4 text-purple-600 animate-spin shrink-0" />
            ) : (
              <Upload className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <span className="truncate">
              {uploadingCount > 0
                ? `ファイルをアップロード中…（残り${uploadingCount}件）`
                : 'ファイルをここにドラッグ＆ドロップ、または選択してください（PDF・Excel・Word・画像・ZIPなど）'}
            </span>
          </div>
          <button
            type="button"
            disabled={remainingSlots === 0 || uploadingCount > 0}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-bold text-purple-800 transition cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ファイルを選択</span>
          </button>
        </div>
      </div>

      {/* Optional quick-attach from customer_documents */}
      {selectableDocs.length > 0 && remainingSlots > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <select
            value={selectedQuickDocId}
            onChange={(e) => setSelectedQuickDocId(e.target.value)}
            aria-label="作成済み書類をPDFで添付"
            className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700 focus:border-purple-500 focus:outline-none"
          >
            <option value="">＋ 作成済み書類（提案書・見積・請求・契約）をPDFで追加…</option>
            {selectableDocs.slice(0, 60).map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}（PDF添付）
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedQuickDocId}
            onClick={handleAddQuickDoc}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer disabled:opacity-40 shrink-0"
          >
            <FileText className="w-3 h-3 text-purple-600" />
            <span>書類PDFを追加</span>
          </button>
        </div>
      )}

      {/* Error message */}
      {attachError && (
        <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{attachError}</span>
        </div>
      )}

      {/* Attached file list */}
      {attachments.length > 0 && (
        <div className="space-y-1.5">
          {attachments.map((item) => {
            const isImage = item.content_type?.startsWith('image/');
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 text-xs shadow-2xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isImage ? (
                    <ImageIcon className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                  )}
                  <span className="font-semibold text-slate-800 truncate" title={item.filename}>
                    {item.filename}
                  </span>
                  <span className="text-[10px] text-slate-500 shrink-0">
                    {item.document_id ? '作成済み書類PDF（送信時生成）' : formatAttachmentSize(item.size)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemove(item)}
                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0"
                  title="添付を外す"
                  aria-label={`${item.filename}を削除`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {isEmailAndLineBoth && attachments.length > 0 && (
        <p className="text-[11px] text-slate-500">
          ※ 添付ファイルは「メール」にのみ添付されます（LINE側には添付されません）。
        </p>
      )}
    </div>
  );
};
