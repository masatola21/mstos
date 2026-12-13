import React from 'react';
import { Package, ArrowRight } from 'lucide-react';
import { ProductHubView } from './ProductHubView';
import { ManagedProduct, ManagedContract, ManagedInvoice, ManagedToolAsset } from '../../types/matrix';
import { Project, TaskItem, CharacterConfig, UserProfile, ApiUsageData } from '../../types/ai-president';

interface ProductProjectHubProps {
  activeTab: 'product_hub' | 'ai_projects';
  onTabChange: (tab: 'product_hub' | 'ai_projects') => void;
  // ProductHubView props
  products: ManagedProduct[];
  contracts: ManagedContract[];
  invoices: ManagedInvoice[];
  tools: ManagedToolAsset[];
  tasks: TaskItem[];
  projects: Project[];
  onAddProduct: (product: Omit<ManagedProduct, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => void;
  onUpdateProduct: (id: string, updates: Partial<ManagedProduct>) => void;
  onReorderProducts?: (reorderedProducts: ManagedProduct[]) => void;
  onDeleteProduct?: (id: string, archive: boolean, force?: boolean) => Promise<{ success: boolean; message?: string }> | { success: boolean; message?: string };
  onRestoreProduct?: (id: string) => Promise<{ success: boolean; message?: string }> | { success: boolean; message?: string };
  onPublishProduct: (product: ManagedProduct, fees: { initialFee: number; monthlyFee: number }) => Promise<void>;
  onAddProjectWithTasks?: (project: Project, tasks: TaskItem[]) => void;
  onRecordUsage?: (params: { endpoint: 'chat'; endpointName: string; model?: string; usage: ApiUsageData }) => void;
  character?: CharacterConfig;
  userProfile?: UserProfile;
  // Legacy compatibility props (unified into TasksView)
  onCreateProject?: (project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateProject?: (project: Project) => void;
  onDeleteProject?: (id: string) => void | Promise<void>;
  onNavigateToTasksWithFilter?: (projectId: string) => void;
  onNavigateTab?: (tab: string) => void;
}

export const ProductProjectHub: React.FC<ProductProjectHubProps> = ({
  products,
  contracts,
  invoices,
  tools,
  tasks,
  projects,
  onAddProduct,
  onUpdateProduct,
  onReorderProducts,
  onDeleteProduct,
  onRestoreProduct,
  onPublishProduct,
  onAddProjectWithTasks,
  onRecordUsage,
  character,
  userProfile,
  onNavigateTab,
}) => {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-purple-50 border border-purple-200 text-purple-700 shrink-0">
            <Package className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs sm:text-sm font-bold text-slate-900">新規商品企画メモ</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 font-semibold">
                軽量メモ・価格試算
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              商品の正式マスタは「会社・商品台帳（商品マスタ）」に統一されています。進行管理は「全社タスク・承認」で行います。
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {onNavigateTab && (
            <>
              <button
                type="button"
                onClick={() => onNavigateTab('products')}
                className="text-[11px] font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg px-2.5 py-1.5 cursor-pointer flex items-center gap-1 transition-colors"
              >
                <span>会社・商品台帳（正マスタ）</span>
                <ArrowRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('ai_tasks')}
                className="text-[11px] font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer flex items-center gap-1 transition-colors"
              >
                <span>タスク管理・承認へ</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>

      <ProductHubView
        products={products}
        contracts={contracts}
        invoices={invoices}
        tools={tools}
        tasks={tasks}
        projects={projects}
        character={character}
        userProfile={userProfile}
        onAddProduct={onAddProduct}
        onUpdateProduct={onUpdateProduct}
        onReorderProducts={onReorderProducts}
        onDeleteProduct={onDeleteProduct}
        onRestoreProduct={onRestoreProduct}
        onPublishProduct={onPublishProduct}
        onRecordUsage={onRecordUsage}
        onOpenSalesLedger={onNavigateTab ? () => onNavigateTab('products') : undefined}
        onAddProjectWithTasks={onAddProjectWithTasks}
      />
    </div>
  );
};

