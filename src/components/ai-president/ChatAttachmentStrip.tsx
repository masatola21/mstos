import React from 'react';
import { FileText, Image as ImageIcon, X } from 'lucide-react';
import type { ChatAttachmentMeta, ChatAttachmentPayload } from '../../types';
import { formatChatAttachmentSize } from '../../utils/chatAttachments';

interface PendingAttachmentsBarProps {
  attachments: ChatAttachmentPayload[];
  onRemove: (id: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

export const PendingAttachmentsBar: React.FC<PendingAttachmentsBarProps> = ({
  attachments,
  onRemove,
  disabled = false,
  compact = false,
}) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className={`${compact ? 'mb-1.5' : 'mb-2'} flex flex-wrap gap-1.5`}>
      {attachments.map((att) => (
        <div
          key={att.id}
          className={`inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50/70 ${
            compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
          } text-slate-800 max-w-full`}
        >
          {att.kind === 'image' ? (
            <ImageIcon className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          )}
          <span className="truncate max-w-[180px] font-medium">{att.fileName}</span>
          <span className="text-[10px] text-slate-500 shrink-0">
            {formatChatAttachmentSize(att.size)}
          </span>
          {!disabled && (
            <button
              type="button"
              onClick={() => onRemove(att.id)}
              className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer shrink-0"
              aria-label={`${att.fileName} を削除`}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
};

interface MessageAttachmentsListProps {
  attachments?: Array<ChatAttachmentMeta | ChatAttachmentPayload> | null;
  compact?: boolean;
}

export const MessageAttachmentsList: React.FC<MessageAttachmentsListProps> = ({
  attachments,
  compact = false,
}) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className={`${compact ? 'mb-1.5' : 'mt-2'} flex flex-wrap gap-1.5`}>
      {attachments.map((att) => (
        <div
          key={att.id}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2 py-1 text-[11px] text-slate-700"
        >
          {att.kind === 'image' ? (
            <ImageIcon className="w-3 h-3 text-purple-600 shrink-0" />
          ) : (
            <FileText className="w-3 h-3 text-slate-500 shrink-0" />
          )}
          <span className="truncate max-w-[180px] font-medium">{att.fileName}</span>
          <span className="text-[10px] text-slate-400 shrink-0">
            {formatChatAttachmentSize(att.size)}
          </span>
        </div>
      ))}
    </div>
  );
};
