import React, { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, FileText, FolderOpen, MessageSquareText, Sparkles } from 'lucide-react';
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
  initialSection = 'assets',
  products,
  knowledgeItems,
  onNavigateTab,
  onCreateNewDocument,
}) => {
  const [section, setSection] = useState<MaterialsSection>(initialSection);

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  const mappedProducts = (products || []).map((p) => ({ id: p.id, product_name: p.name }));

  const tabs: Array<{ id: MaterialsSection; label: string; icon: React.ReactNode }> = [
    { id: 'assets', label: '資料・成果物', icon: <FolderOpen className="h-3.5 w-3.5" /> },
    { id: 'public_pdf', label: '配布資料・書類', icon: <FileText className="h-3.5 w-3.5" /> },
  ];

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
          <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  section === t.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          {onNavigateTab && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => onNavigateTab('ai_knowledge')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5 text-slate-500" />
                <span>社内ナレッジ ({knowledgeItems.length})</span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('communication_send', { context: { sendMode: 'templates' } })}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 cursor-pointer"
              >
                <MessageSquareText className="h-3.5 w-3.5 text-slate-500" />
                <span>文例テンプレート</span>
                <ArrowRight className="h-3 w-3 text-slate-400" />
              </button>
            </div>
          )}
        </div>
      </div>

      {section === 'assets' && <MarketingAssetLibrary products={mappedProducts} />}

      {section === 'knowledge' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-3">
          <div className="flex items-start gap-3">
            <BookOpen className="h-5 w-5 text-purple-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">社内ナレッジ（正の管理画面へ移動）</h2>
              <p className="mt-1 text-xs text-slate-600">
                事業方針・商品情報・社内資料の閲覧と編集は「社内ナレッジ」画面に一本化されています（現在 {knowledgeItems.length} 件）。
              </p>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('ai_knowledge')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-700 cursor-pointer"
            >
              <span>社内ナレッジを開く</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {(section === 'templates' || section === 'snippets') && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-3">
          <div className="flex items-start gap-3">
            <MessageSquareText className="h-5 w-5 text-purple-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">文例・定型文（正の管理画面へ移動）</h2>
              <p className="mt-1 text-xs text-slate-600">
                メール・LINEの文例ストックと送信履歴は「送信管理・履歴」画面に一本化されています。
              </p>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('communication_send', { context: { sendMode: 'templates' } })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-700 cursor-pointer"
            >
              <span>送信管理・履歴（文例）を開く</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {section === 'public_pdf' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-purple-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">配布資料・公開PDF・書類エディタ</h2>
              <p className="mt-1 text-xs text-slate-600">
                提案書・見積書・契約書作成や、公開資料フォームのダウンロード設定へ移動できます。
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
                  見積・契約・書類へ
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('mst_diagnoses')}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  フォーム・診断資料へ
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
