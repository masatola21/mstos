import React, { useEffect, useState } from 'react';
import { BookOpen, FileText, FolderOpen, MessageSquareText, Sparkles } from 'lucide-react';
import type { KnowledgeAttachment, KnowledgeItem, ManagedProduct } from '../../types';
import { MarketingAssetLibrary } from './MarketingAssetLibrary';
import { CommunicationTemplateLibraryView } from './CommunicationTemplateLibraryView';
import { KnowledgeHubView } from '../ai-president/KnowledgeHubView';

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
  initialSection = 'assets',
  products,
  userId: _userId,
  knowledgeItems,
  selectedKnowledgeItemId,
  onSaveKnowledge,
  onDeleteKnowledge,
  onSyncOfficialKnowledge,
  onUploadKnowledgeAttachment,
  onDownloadKnowledgeAttachment,
  onDeleteKnowledgeAttachment,
  onNavigateTab,
  onCreateNewDocument,
}) => {
  const [section, setSection] = useState<MaterialsSection>(initialSection);

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  const mappedProducts = (products || []).map((p) => ({ id: p.id, product_name: p.name }));

  const tabs: Array<{ id: MaterialsSection; label: string; icon: React.ReactNode }> = [
    { id: 'assets', label: '資料・マーケティング資産', icon: <FolderOpen className="h-3.5 w-3.5" /> },
    { id: 'knowledge', label: '社内ナレッジ', icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'templates', label: '文例・定型文ストック', icon: <MessageSquareText className="h-3.5 w-3.5" /> },
    { id: 'public_pdf', label: '配布資料・書類テンプレート', icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div>
          <h1 className="text-lg font-bold text-slate-900">資料・成果物ハブ</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            配布資料・PDF・社内ナレッジ・メール/LINE定型文を一か所で管理します。
          </p>
        </div>
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                section === t.id || (t.id === 'templates' && section === 'snippets')
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {section === 'assets' && <MarketingAssetLibrary products={mappedProducts} />}

      {section === 'knowledge' && (
        <KnowledgeHubView
          items={knowledgeItems}
          onSave={onSaveKnowledge}
          onDelete={onDeleteKnowledge}
          onSyncOfficialKnowledge={onSyncOfficialKnowledge}
          selectedItemId={selectedKnowledgeItemId}
          onUploadAttachment={onUploadKnowledgeAttachment}
          onDownloadAttachment={onDownloadKnowledgeAttachment}
          onDeleteAttachment={onDeleteKnowledgeAttachment}
        />
      )}

      {(section === 'templates' || section === 'snippets') && <CommunicationTemplateLibraryView />}

      {section === 'public_pdf' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-purple-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">配布資料・公開PDF・書類エディタ</h2>
              <p className="mt-1 text-xs text-slate-600">
                診断結果からの提案書・見積書・契約書作成や、公開資料フォームのダウンロード設定へ移動できます。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {onCreateNewDocument && (
              <button
                type="button"
                onClick={onCreateNewDocument}
                className="rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-700 cursor-pointer"
              >
                新しい提案書・書類を作成
              </button>
            )}
            {onNavigateTab && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab('document_templates')}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  見積・契約・請求書一覧へ
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('mst_diagnoses')}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  診断フォーム・配布資料URL設定へ
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
