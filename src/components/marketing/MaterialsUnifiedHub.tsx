import React from 'react';
import { BookOpen, FolderOpen } from 'lucide-react';
import type { KnowledgeAttachment, KnowledgeItem, ManagedProduct } from '../../types';
import { MarketingAssetLibrary } from './MarketingAssetLibrary';

type MaterialsSection = 'assets' | 'knowledge' | 'public_pdf' | 'snippets' | 'templates';

export interface MaterialsUnifiedHubProps {
  initialSection?: MaterialsSection;
  products: ManagedProduct[];
  userId?: string;
  knowledgeItems: KnowledgeItem[];
  selectedKnowledgeItemId?: string | null;
  onSaveKnowledge: (item: KnowledgeItem) => void;
  onDeleteKnowledge: (id: string) => void;
  onSyncOfficialKnowledge?: () => { addedCount: number; updatedCount: number };
  onUploadKnowledgeAttachment: (itemId: string, file: File) => Promise<KnowledgeAttachment>;
  onDownloadKnowledgeAttachment: (attachment: KnowledgeAttachment) => Promise<Blob>;
  onDeleteKnowledgeAttachment: (attachment: KnowledgeAttachment) => Promise<void>;
  onNavigateTab?: (tab: string, options?: any) => void;
  onEditDocument?: (doc: any) => void;
  onCreateNewDocument?: () => void;
  onOpenSendDocument?: (companyId: any, documentId: any) => void;
}

export const MaterialsUnifiedHub: React.FC<MaterialsUnifiedHubProps> = ({
  products,
  onNavigateTab,
}) => {
  const mappedProducts = (products || []).map((p) => ({ id: p.id, product_name: p.name }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div>
          <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">資料・成果物ハブ</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            配布資料・PDF・動画・LP・AI作成物などのマーケティング資産を一か所で管理します。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
            <FolderOpen className="h-3.5 w-3.5 text-purple-600" />
            <span>資料・成果物</span>
          </span>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('ai_knowledge')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5 text-slate-500" />
              <span>社内ナレッジを開く</span>
            </button>
          )}
        </div>
      </div>

      <MarketingAssetLibrary products={mappedProducts} />
    </div>
  );
};
