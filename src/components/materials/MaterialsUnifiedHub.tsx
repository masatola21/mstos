import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  FolderOpen,
  MessageSquareQuote,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import { MarketingAssetLibrary } from '../marketing/MarketingAssetLibrary';
import { DiagnosisFormsWorkspace } from '../DiagnosisFormsWorkspace';
import { KnowledgeHubView } from '../ai-president/KnowledgeHubView';
import { SalesOperationsWorkspace } from '../SalesOperationsWorkspace';
import { CommunicationTemplateLibraryView } from '../marketing/CommunicationTemplateLibraryView';
import type { KnowledgeAttachment, KnowledgeItem } from '../../types';
import type { ManagedProduct } from '../../types/matrix';

export type MaterialsHubSection = 'assets' | 'public_pdf' | 'knowledge' | 'templates' | 'snippets';

interface MaterialsUnifiedHubProps {
  initialSection?: MaterialsHubSection;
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
  onNavigateTab: (tab: string, options?: any) => void;
  onEditDocument: (doc: Record<string, any>) => void;
  onCreateNewDocument: () => void;
  onOpenSendDocument: (companyId: string, documentId?: string) => void;
}

const TAB_ITEMS: Array<{
  id: MaterialsHubSection;
  label: string;
  sublabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'assets',
    label: '成果物保管庫',
    sublabel: '資料・記事・Muse納品物',
    icon: Archive,
  },
  {
    id: 'public_pdf',
    label: '配布PDF（リード獲得用）',
    sublabel: 'HP・LINE配布マスタ',
    icon: FileSpreadsheet,
  },
  {
    id: 'knowledge',
    label: '社内ナレッジ',
    sublabel: 'AI・Muse参照情報',
    icon: BookOpen,
  },
  {
    id: 'templates',
    label: '重要書類・テンプレート',
    sublabel: '提案・見積・契約・請求',
    icon: FileCheck2,
  },
  {
    id: 'snippets',
    label: '文例ストック',
    sublabel: 'メール・LINE定型文',
    icon: MessageSquareQuote,
  },
];

export const MaterialsUnifiedHub: React.FC<MaterialsUnifiedHubProps> = ({
  initialSection = 'assets',
  products,
  userId,
  knowledgeItems,
  selectedKnowledgeItemId,
  onSaveKnowledge,
  onDeleteKnowledge,
  onSyncOfficialKnowledge,
  onUploadKnowledgeAttachment,
  onDownloadKnowledgeAttachment,
  onDeleteKnowledgeAttachment,
  onNavigateTab,
  onEditDocument,
  onCreateNewDocument,
  onOpenSendDocument,
}) => {
  const [section, setSection] = useState<MaterialsHubSection>(initialSection);

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection]);

  const assetProducts = useMemo(
    () =>
      (Array.isArray(products) ? products : []).map((product) => ({
        id: product.id,
        product_name: (product as any).product_name || product.name || '名称未設定',
      })),
    [products],
  );

  return (
    <div className="space-y-4">
      {/* Unified Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white shrink-0">
              <FolderOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900">資料・成果物ハブ（統合管理）</h1>
              <p className="text-xs text-slate-500">
                成果物保管庫・配布PDF・社内ナレッジ・重要書類テンプレート・文例ストックの入口を一本化しています（各専用画面からも引き続き操作可能）。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('ai_acquisition')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer"
            >
              <span>集客・コンテンツ制作へ</span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('muse_integration')}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100/70 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              <span>Muse連携API・承認キュー</span>
            </button>
          </div>
        </div>

        {/* 5-Way Sub-Tab Navigation */}
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-1"
          role="tablist"
          aria-label="資料・成果物ハブ 切替タブ"
        >
          {TAB_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSection(item.id)}
                className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                  isActive
                    ? 'border-purple-300 bg-purple-50/80 text-purple-950 shadow-2xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon
                  className={`h-4 w-4 mt-0.5 shrink-0 ${
                    isActive ? 'text-purple-600' : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{item.label}</div>
                  <div className="text-[11px] text-slate-500 truncate">{item.sublabel}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section Content */}
      {section === 'assets' && (
        <MarketingAssetLibrary products={assetProducts} userId={userId} />
      )}

      {section === 'public_pdf' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              WebフォームやLINE友だち追加時に自動送信される配布資料（PDF・公開リンク）を管理します。
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('mst_diagnoses')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 cursor-pointer"
            >
              <span>フォーム作成・診断管理画面を開く</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <DiagnosisFormsWorkspace
            activeSection="materials"
            showHeader={false}
            onNavigateTab={onNavigateTab}
          />
        </div>
      )}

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

      {section === 'templates' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">
                重要書類・テンプレート管理（提案書・見積書・契約書・請求書・月次報告）
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                商談ステージ前進で自動作成された下書きの確認や、STEPテンプレートを使った新規作成・編集画面へ直接移動できます。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onCreateNewDocument}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                <span>新規書類を作成（テンプレート編集）</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('document_templates', { context: { docView: 'list' } })}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                <span>専用書類画面を開く</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <SalesOperationsWorkspace
            tab="documents"
            onEditDocument={onEditDocument}
            onCreateNewDocument={onCreateNewDocument}
            onOpenInvoiceDocuments={onOpenSendDocument}
            onNavigateTab={onNavigateTab}
          />
        </div>
      )}

      {section === 'snippets' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              商談・案内・重要書類送付・営業メールで再利用できる文例ストックとテンプレートを管理します。
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('communication_send')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 cursor-pointer"
            >
              <span>メール・LINE送信管理へ</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <CommunicationTemplateLibraryView />
        </div>
      )}
    </div>
  );
};
