import React from 'react';
import { FileSpreadsheet, FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import type { ChatAttachmentMeta, ChatAttachmentPayload } from '../../types/ai-president';
import { formatAttachmentSize } from '../../utils/outboundEmailAttachments';

function getFileIcon(att: ChatAttachmentMeta) {
  if (att.kind === 'image') return <ImageIcon className="w-3.5 h-3.5 shrink-0" />;
  const lower = att.fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    return <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 shrink-0" />;
}

function getKindLabel(att: ChatAttachmentMeta): string {
  if (att.kind === 'image') return '画像';
  if (att.kind === 'pdf') return 'PDF';
  const ext = att.fileName.split('.').pop()?.toUpperCase();
  return ext && ext.length <= 5 ? ext : '資料';
}

interface PendingAttachmentsBarProps {
  attachments: ChatAttachmentPayload[];
  onRemove: (id: string) => void;
  compact?: boolean;
  disabled?: boolean;
}

export const PendingAttachmentsBar: React.FC<PendingAttachmentsBarProps> = ({
  attachments,
  onRemove,
  compact = false,
  disabled = false,
}) => {
  if (attachments.length === 0) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? 'mb-1.5' : 'mb-2'}`}>
      {attachments.map((att) => (
        <div
          key={att.id}
          className={`group flex items-center gap-2 rounded-xl border border-purple-200 bg-purple-50/70 text-slate-800 shadow-2xs ${
            compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
          }`}
        >
          {att.kind === 'image' && att.previewDataUrl ? (
            <img
              src={att.previewDataUrl}
              alt={att.fileName}
              className={`${compact ? 'w-6 h-6' : 'w-8 h-8'} rounded-lg object-cover border border-purple-200 shrink-0`}
            />
          ) : (
            <div
              className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} rounded-lg bg-white border border-purple-200 flex items-center justify-center text-purple-600 shrink-0`}
            >
              {getFileIcon(att)}
            </div>
          )}
          <div className="min-w-0 max-w-[170px] sm:max-w-[220px]">
            <div className="font-semibold truncate text-slate-900">{att.fileName}</div>
            <div className="text-[10px] text-slate-500 flex items-center gap-1">
              <span className="font-medium text-purple-700">{getKindLabel(att)}</span>
              <span>•</span>
              <span>{formatAttachmentSize(att.size)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onRemove(att.id)}
            disabled={disabled}
            aria-label={`${att.fileName} を削除`}
            title="添付を外す"
            className="p-0.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-white transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

interface MessageAttachmentsListProps {
  attachments?: ChatAttachmentMeta[];
  compact?: boolean;
}

export const MessageAttachmentsList: React.FC<MessageAttachmentsListProps> = ({
  attachments,
  compact = false,
}) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? 'mb-1.5' : 'mb-2'}`}>
      {attachments.map((att) => (
        <div
          key={att.id}
          className={`inline-flex items-center gap-1.5 rounded-lg bg-white/15 border border-white/25 text-white ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
          }`}
        >
          <Paperclip className="w-3 h-3 shrink-0 opacity-90" />
          <span className="font-medium truncate max-w-[180px]">{att.fileName}</span>
          <span className="opacity-75 shrink-0">({formatAttachmentSize(att.size)})</span>
        </div>
      ))}
    </div>
  );
};
