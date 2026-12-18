import React, { useState } from 'react';
import { 
  Package, 
  Sparkles, 
  Plus, 
  Code2, 
  Award, 
  TrendingUp, 
  FileText, 
  Calendar, 
  CheckCircle2, 
  Clock, 
  ExternalLink, 
  DollarSign,
  ChevronRight,
  Layers,
  FileCheck2,
  Receipt,
  Wrench,
  BarChart3,
  Edit2,
  Link2,
  Trash2,
  Check,
  GripVertical,
} from 'lucide-react';
import { ManagedProduct, PRODUCT_ARCHETYPES, ProductArchetype, PricingModel, ManagedContract, ManagedInvoice, ManagedToolAsset } from '../../types/matrix';
import { ApiUsageData, Project, TaskItem, CharacterConfig, UserProfile } from '../../types/ai-president';
import { ProductCoCreationWizard } from './ProductCoCreationWizard';
import {
  generateNextProductCode,
  formatProductPrice,
  formatProductTaxInclusiveLabel,
  calculateTaxInclusiveAmount,
} from '../../services/productCatalogService';
import { calculateProductKPIs } from '../../services/businessSummaryService';
import { matrixService } from '../../services/matrixService';
import { getSupabase } from '../../lib/supabaseClient';
import { readUrlSubTab, writeUrlSubTab } from '../../utils/workspaceRoutePersistence';
import {
  countProductsByStatus,
  reconcileManagedProductsWithCrm,
  summarizeSalesCatalogProducts,
} from '../../utils/productSyncHelpers';

interface ProductHubViewProps {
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
  onOpenSalesLedger?: () => void;
  character?: CharacterConfig;
  userProfile?: UserProfile;
}

export const ProductHubView: React.FC<ProductHubViewProps> = ({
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
  onOpenSalesLedger,
  character,
  userProfile,
}) => {
  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || '');
  const [productListView, setProductListView] = useState<'active' | 'developing' | 'archived'>(() => readUrlSubTab('productStatus', ['active', 'developing', 'archived'] as const, 'active'));
  const [crmProductIds, setCrmProductIds] = useState<Set<string> | undefined>(undefined);
  const [crmCatalogSummary, setCrmCatalogSummary] = useState<{ total: number; active: number; draft: number; inactive: number } | null>(null);
  const productsRef = React.useRef(products);
  productsRef.current = products;

  const refreshCrmCatalogSync = React.useCallback(async () => {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const { data: crmRows, error } = await supabase
        .from('products')
        .select('*')
        .order('id', { ascending: true });
      if (error || !Array.isArray(crmRows)) return;
      const sampleIds = matrixService.SAMPLE_RECORD_IDS?.products || new Set(['prd-sys-01', 'prd-ret-02', 'prd-med-04', 'prd-dig-03']);
      const filteredCrmRows = crmRows.filter((row: any) => !sampleIds.has(String(row?.id || '')));
      const nextIds = new Set(filteredCrmRows.map((row: any) => String(row.id)));
      setCrmProductIds(nextIds);
      setCrmCatalogSummary(summarizeSalesCatalogProducts(filteredCrmRows));

      const pendingDeletions = matrixService.getPendingDeletions(matrixService.getActiveUserId());
      const reconciled = reconcileManagedProductsWithCrm(
        productsRef.current,
        filteredCrmRows,
        pendingDeletions.products,
        sampleIds,
      );
      if (onReorderProducts && JSON.stringify(reconciled) !== JSON.stringify(productsRef.current)) {
        onReorderProducts(reconciled);
      }
    } catch {
      // ignore non-blocking sync failures
    }
  }, [onReorderProducts]);

  React.useEffect(() => {
    void refreshCrmCatalogSync();
    const handleCrmChanged = () => {
      void refreshCrmCatalogSync();
    };
    window.addEventListener('mst:crm-data-changed', handleCrmChanged);
    return () => window.removeEventListener('mst:crm-data-changed', handleCrmChanged);
  }, [refreshCrmCatalogSync]);

  const productCounts = React.useMemo(
    () => countProductsByStatus(products, crmProductIds),
    [products, crmProductIds],
  );
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');
  const [draggedProductId, setDraggedProductId] = useState<string | null>(null);
  const [dragOverProductId, setDragOverProductId] = useState<string | null>(null);
  const [draggedCategory, setDraggedCategory] = useState<string | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);

  const [categoryOrder, setCategoryOrder] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('mst_product_category_order_v1');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const matchesListView = React.useCallback(
    (product: ManagedProduct) => {
      if (productListView === 'archived') return product.status === 'archived';
      const isLinkedToSalesLedger = crmProductIds
        ? crmProductIds.has(product.id)
        : product.salesCatalogPublishedAt != null;
      if (productListView === 'developing') return product.status !== 'archived' && !isLinkedToSalesLedger;
      return product.status !== 'archived' && isLinkedToSalesLedger;
    },
    [productListView, crmProductIds],
  );

  const distinctCategories = React.useMemo(() => {
    const cats = new Set<string>();
    products
      .filter((p) => matchesListView(p))
      .forEach((p) => {
        if (p.category && p.category.trim()) cats.add(p.category.trim());
      });
    const baseList = Array.from(cats);
    return baseList.sort((a, b) => {
      const idxA = categoryOrder.indexOf(a);
      const idxB = categoryOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [products, categoryOrder, matchesListView]);

  const handleCategoryDrop = (targetCat: string) => {
    if (!draggedCategory || draggedCategory === targetCat) return;
    const current = [...distinctCategories];
    const fromIdx = current.indexOf(draggedCategory);
    const toIdx = current.indexOf(targetCat);
    if (fromIdx === -1 || toIdx === -1) return;
    const [removed] = current.splice(fromIdx, 1);
    current.splice(toIdx, 0, removed);
    setCategoryOrder(current);
    try {
      localStorage.setItem('mst_product_category_order_v1', JSON.stringify(current));
    } catch {}
    setDraggedCategory(null);
    setDragOverCategory(null);
  };

  const handleProductDrop = (targetId: string) => {
    if (!draggedProductId || draggedProductId === targetId) return;
    const currentIndex = products.findIndex((p) => p.id === draggedProductId);
    const targetIndex = products.findIndex((p) => p.id === targetId);
    if (currentIndex === -1 || targetIndex === -1) return;

    const next = [...products];
    const [removed] = next.splice(currentIndex, 1);
    next.splice(targetIndex, 0, removed);

    if (onReorderProducts) {
      onReorderProducts(next);
    }
    setDraggedProductId(null);
    setDragOverProductId(null);
  };

  const [showRemovalConfirmation, setShowRemovalConfirmation] = useState(false);
  const [removalMode, setRemovalMode] = useState<'archive' | 'delete'>('archive');
  const [isProductActionPending, setIsProductActionPending] = useState(false);
  const [productActionMessage, setProductActionMessage] = useState('');
  const [productActionIsError, setProductActionIsError] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'tasks' | 'marketing' | 'finance'>(() => readUrlSubTab('productTab', ['overview', 'tasks', 'marketing', 'finance'] as const, 'overview'));
  React.useEffect(() => {
    writeUrlSubTab('productStatus', productListView);
  }, [productListView]);

  React.useEffect(() => {
    writeUrlSubTab('productTab', activeTab);
  }, [activeTab]);

  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isNewProductModalOpen, setIsNewProductModalOpen] = useState(false);
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [editProductDraft, setEditProductDraft] = useState<ManagedProduct | null>(null);
  const [editProductError, setEditProductError] = useState('');
  const [publishInitialFee, setPublishInitialFee] = useState('');
  const [publishMonthlyFee, setPublishMonthlyFee] = useState('');
  const [publishError, setPublishError] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);

  // New product manual form
  const [manualName, setManualName] = useState('');
  const [manualArchetype, setManualArchetype] = useState<ProductArchetype>('service_project');
  const [manualPricingModel, setManualPricingModel] = useState<PricingModel>('fixed');
  const [manualPrice, setManualPrice] = useState('');
  const [manualPriceRangeMax, setManualPriceRangeMax] = useState('');
  const [manualPriceNote, setManualPriceNote] = useState('');
  const [manualTargetRevenue, setManualTargetRevenue] = useState('');
  const [manualDesc, setManualDesc] = useState('');

  const displayProducts = React.useMemo(() => {
    return products
      .filter((p) => matchesListView(p.status))
      .filter((p) => selectedCategoryFilter === 'ALL' || p.category === selectedCategoryFilter);
  }, [products, matchesListView, selectedCategoryFilter]);

  React.useEffect(() => {
    setSelectedProductId('');
    setShowRemovalConfirmation(false);
    setEditProductDraft(null);
    setIsPublishModalOpen(false);
    setProductActionMessage('');
    setActiveTab('overview');
  }, [productListView, selectedCategoryFilter]);

  const selectedProduct = React.useMemo(
    () => (selectedProductId ? displayProducts.find((p) => p.id === selectedProductId) : null) || displayProducts[0] || null,
    [displayProducts, selectedProductId],
  );

  const productContracts = contracts.filter((c) => c.productId === selectedProduct?.id);
  const productInvoices = invoices.filter((i) => i.productId === selectedProduct?.id);
  const productTools = tools.filter((t) => t.productId === selectedProduct?.id);
  const productProjects = projects.filter((p) => p.productId === selectedProduct?.id);
  const productProjectIds = new Set(productProjects.map((p) => p.id));
  const productTasks = tasks.filter(
    (task) =>
      (task.relatedRecord?.type === 'product' && task.relatedRecord.id === selectedProduct?.id) ||
      (task.projectId && productProjectIds.has(task.projectId))
  );

  const selectedProductKpi = selectedProduct
    ? calculateProductKPIs(selectedProduct, contracts, invoices)
    : null;

  const productHasReferences = Boolean(selectedProduct && (
    productContracts.length || productInvoices.length || productTools.length ||
    productTasks.length || productProjects.length
  ));
  const openProductEditor = () => {
    if (!selectedProduct) return;
    setEditProductDraft(JSON.parse(JSON.stringify(selectedProduct)) as ManagedProduct);
    setEditProductError('');
  };

  const saveProductEditor = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editProductDraft || !editProductDraft.name.trim()) {
      setEditProductError('商品名を入力してください。');
      return;
    }
    const id = editProductDraft.id;
    const isRetainer = editProductDraft.archetype === 'retainer';
    const normalizedPrice = Math.max(
      0,
      Number(
        editProductDraft.price ??
          (isRetainer ? editProductDraft.salesMonthlyFee : editProductDraft.salesInitialFee) ??
          0,
      ) || 0,
    );
    const normalizedInitialFee = Math.max(
      0,
      Number(editProductDraft.salesInitialFee ?? (isRetainer ? 0 : normalizedPrice)) || 0,
    );
    const normalizedMonthlyFee = Math.max(
      0,
      Number(editProductDraft.salesMonthlyFee ?? (isRetainer ? normalizedPrice : 0)) || 0,
    );
    const liveKpi = calculateProductKPIs(editProductDraft, contracts, invoices);
    const updates: Partial<ManagedProduct> = {
      ...editProductDraft,
      price: normalizedPrice,
      salesInitialFee: normalizedInitialFee,
      salesMonthlyFee: normalizedMonthlyFee,
      customFields: editProductDraft.customFields || {},
      kpis: {
        targetRevenue: editProductDraft.kpis?.targetRevenue ?? 0,
        currentRevenue: liveKpi.currentRevenue,
        activeClients: liveKpi.activeClients,
      },
      updatedAt: Date.now(),
    };
    delete updates.id;
    delete updates.createdAt;
    onUpdateProduct(id, updates);
    setEditProductDraft(null);
    setProductActionMessage('商品企画メモを更新しました。');
    setProductActionIsError(false);
  };

  const requestProductRemoval = async (mode: 'archive' | 'delete') => {
    if (!selectedProduct || !onDeleteProduct || isProductActionPending) return;
    setIsProductActionPending(true);
    setShowRemovalConfirmation(false);
    const isArchive = mode === 'archive';
    const isForce = mode === 'delete';
    const result = await onDeleteProduct(selectedProduct.id, isArchive, isForce);
    setProductActionMessage(result.message || (result.success ? '操作が完了しました。' : '操作に失敗しました。'));
    setProductActionIsError(!result.success);
    if (result.success) {
      if (isArchive) setProductListView('archived');
      else setProductListView('active');
      window.setTimeout(() => { void refreshCrmCatalogSync(); }, 200);
    }
    setIsProductActionPending(false);
  };

  const restoreProduct = async () => {
    if (!selectedProduct || !onRestoreProduct || isProductActionPending) return;
    setIsProductActionPending(true);
    const result = await onRestoreProduct(selectedProduct.id);
    setProductActionMessage(result.message || (result.success ? '取扱を再開しました。' : '取扱の再開に失敗しました。'));
    setProductActionIsError(!result.success);
    if (result.success) {
      setProductListView('active');
      window.setTimeout(() => { void refreshCrmCatalogSync(); }, 200);
    }
    setIsProductActionPending(false);
  };

  const getArchetypeIcon = (archetype: ProductArchetype) => {
    switch (archetype) {
      case 'service_project':
        return <Code2 className="w-4 h-4 text-blue-400" />;
      case 'retainer':
        return <Award className="w-4 h-4 text-emerald-400" />;
      case 'digital_asset':
        return <Package className="w-4 h-4 text-amber-400" />;
      case 'media_content':
        return <TrendingUp className="w-4 h-4 text-purple-400" />;
      default:
        return <Layers className="w-4 h-4 text-cyan-400" />;
    }
  };

  const handleManualCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualName.trim()) return;

    const derivedPrice = Number(manualPrice) || 0;
    const initialFee = manualArchetype === 'retainer' ? 0 : derivedPrice;
    const monthlyFee = manualArchetype === 'retainer' ? derivedPrice : 0;
    const generatedCode = generateNextProductCode(products, 'PRD');
    const userTarget = manualTargetRevenue !== '' ? Math.max(0, Number(manualTargetRevenue)) : 0;

    onAddProduct({
      id: generatedCode,
      code: generatedCode,
      name: manualName.trim(),
      archetype: manualArchetype,
      category: PRODUCT_ARCHETYPES[manualArchetype].label,
      price: derivedPrice,
      pricingModel: manualPricingModel,
      priceRangeMax: manualPriceRangeMax ? Math.max(0, Number(manualPriceRangeMax)) : undefined,
      priceNote: manualPriceNote.trim() || undefined,
      salesInitialFee: initialFee,
      salesMonthlyFee: monthlyFee,
      description: manualDesc.trim(),
      status: 'active',
      customFields: {
        phase: '商品設計',
      },
      kpis: {
        targetRevenue: userTarget,
        currentRevenue: 0,
        activeClients: 0,
      },
      salesCatalogPublishedAt: Date.now(),
    });
    window.setTimeout(() => { void refreshCrmCatalogSync(); }, 400);

    setManualName('');
    setManualPrice('');
    setManualPricingModel('fixed');
    setManualPriceRangeMax('');
    setManualPriceNote('');
    setManualTargetRevenue('');
    setManualDesc('');
    setIsNewProductModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
        <div>
          <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">商品企画メモ</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            商品名・想定価格・目標売上メモを書き留める企画ノートです。商品の正式マスタは「販売商品・料金台帳」で管理します。
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setIsWizardOpen(true)}
            className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-600" />
            <span>AIと企画メモ作成</span>
          </button>
          <button
            onClick={() => setIsNewProductModalOpen(true)}
            className="px-3 py-1.5 rounded-md bg-purple-600 hover:bg-purple-700 text-white font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>企画メモを追加</span>
          </button>
        </div>
      </div>

      {/* Product Selection List with Drag & Drop Reordering */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Top Control Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 px-4 py-3 gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200">
              {([
                ['active', `台帳掲載中 (${productCounts.active})`],
                ['developing', `企画・未掲載 (${productCounts.developing})`],
                ['archived', `停止・保管 (${productCounts.archived})`],
              ] as const).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  onClick={() => setProductListView(view)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    productListView === view ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="text-[11px] text-purple-700 font-medium hidden sm:inline-flex items-center gap-1 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
              <GripVertical className="w-3 h-3 text-purple-600" />
              <span>ドラッグで並び替え可能</span>
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap tabular-nums">
            <span>
              企画メモ全 <strong className="text-slate-700">{productCounts.total}</strong> 件
              （台帳掲載 {productCounts.active}・未掲載 {productCounts.developing}・停止 {productCounts.archived}）
              · 販売商品・料金台帳{' '}
              <strong className="text-purple-700">
                {crmCatalogSummary ? `${crmCatalogSummary.total} 件` : '読込中…'}
              </strong>
              {crmCatalogSummary && `（企画メモ未掲載 ${productCounts.developing} 件）`}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2 border-b border-slate-100 bg-purple-50/40 text-[11px] text-slate-600">
          <span>
            商品の正式マスタ・見積単価の正は「販売商品・料金台帳」です。ここで固まった企画のみ販売商品・料金台帳へ反映してください。
          </span>
          {onOpenSalesLedger && (
            <button
              type="button"
              onClick={onOpenSalesLedger}
              className="text-purple-700 hover:text-purple-900 font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              販売商品・料金台帳を開く →
            </button>
          )}
        </div>

        {/* Draggable Category Filter Bar */}
        {distinctCategories.length > 0 && (products.some((p) => matchesListView(p.status)) || selectedCategoryFilter !== 'ALL') && (
          <div className="flex items-center gap-1.5 overflow-x-auto px-4 py-2 border-b border-slate-100 bg-slate-50/70 text-xs no-scrollbar">
            <span className="text-[10px] text-slate-500 shrink-0 font-semibold uppercase tracking-wider">カテゴリ:</span>
            <button
              type="button"
              onClick={() => setSelectedCategoryFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                selectedCategoryFilter === 'ALL'
                  ? 'bg-purple-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              すべて
            </button>
            {distinctCategories.map((cat) => {
              const isCatSelected = selectedCategoryFilter === cat;
              const isBeingDragged = draggedCategory === cat;
              const isDragOver = dragOverCategory === cat;
              return (
                <div
                  key={cat}
                  draggable={true}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', cat);
                    setDraggedCategory(cat);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverCategory !== cat) setDragOverCategory(cat);
                  }}
                  onDragLeave={() => {
                    if (dragOverCategory === cat) setDragOverCategory(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleCategoryDrop(cat);
                  }}
                  onDragEnd={() => {
                    setDraggedCategory(null);
                    setDragOverCategory(null);
                  }}
                  onClick={() => setSelectedCategoryFilter(cat)}
                  title="ドラッグでカテゴリの並び替えができます"
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold shrink-0 cursor-grab active:cursor-grabbing transition-all select-none border ${
                    isCatSelected
                      ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-200 hover:text-slate-900 border-slate-200 bg-white'
                  } ${isBeingDragged ? 'opacity-40 scale-95' : ''} ${isDragOver ? 'border-purple-400 bg-purple-50' : ''}`}
                >
                  <GripVertical className="w-3 h-3 text-slate-400 shrink-0 opacity-60" />
                  <span>{cat}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Column Headers */}
        <div className="grid grid-cols-[28px_minmax(0,1fr)_minmax(100px,0.35fr)_minmax(115px,0.4fr)] gap-3 border-b border-slate-100 px-4 py-2 text-[10px] font-semibold text-slate-400 bg-slate-50/50">
          <span title="並び替えハンドル">順</span>
          <span>商品名</span>
          <span>商品タイプ / 分類</span>
          <span className="text-right">価格</span>
        </div>

        {/* Product Rows */}
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {displayProducts.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-400">
              {productListView === 'archived'
                ? '取扱停止の商品はありません。'
                : productListView === 'developing'
                ? '企画・検討中の商品はありません。'
                : selectedCategoryFilter !== 'ALL'
                ? `「${selectedCategoryFilter}」の商品はありません。`
                : '取扱中の商品はありません。'}
            </p>
          ) : (
            displayProducts.map((p) => {
              const isSelected = p.id === selectedProduct?.id;
              const isBeingDragged = draggedProductId === p.id;
              const isDragOver = dragOverProductId === p.id;
              const priceInfo = formatProductPrice(p);

              return (
                <div
                  key={p.id}
                  draggable={true}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', p.id);
                    setDraggedProductId(p.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverProductId !== p.id) setDragOverProductId(p.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverProductId === p.id) setDragOverProductId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleProductDrop(p.id);
                  }}
                  onDragEnd={() => {
                    setDraggedProductId(null);
                    setDragOverProductId(null);
                  }}
                  onClick={() => setSelectedProductId(p.id)}
                  className={`grid w-full grid-cols-[28px_minmax(0,1fr)_minmax(100px,0.35fr)_minmax(125px,0.45fr)] items-center gap-3 px-4 py-2.5 text-left transition-all cursor-pointer ${
                    isSelected ? 'bg-purple-50/70 text-purple-950 font-medium' : 'text-slate-700 hover:bg-slate-50'
                  } ${isBeingDragged ? 'opacity-40 bg-slate-100' : ''} ${
                    isDragOver ? 'border-t-2 border-purple-500 bg-purple-50' : ''
                  }`}
                >
                  <div
                    title="ドラッグして並び替え"
                    className="flex items-center justify-center cursor-grab active:cursor-grabbing text-slate-400 hover:text-purple-600"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <GripVertical className="w-4 h-4" />
                  </div>
                  <div className="truncate text-xs font-semibold flex items-center gap-1.5 min-w-0">
                    <span className="truncate">{p.name}</span>
                  </div>
                  <span className="truncate text-[11px] text-slate-500">
                    {PRODUCT_ARCHETYPES[p.archetype]?.label || p.category}
                  </span>
                  <div className="text-right text-[11px] font-mono min-w-0">
                    <div className="truncate text-slate-900 font-bold">{priceInfo.label}</div>
                    {priceInfo.isFlexible ? (
                      <span className="inline-block px-1.5 py-0.2 rounded bg-purple-50 text-[10px] text-purple-700 font-sans border border-purple-200">
                        {priceInfo.badge}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 font-sans">
                        {formatProductTaxInclusiveLabel(p)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Selected Product Detail Card & Subtabs */}
      {selectedProduct && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          {/* Product Header */}
          <div className="p-6 border-b border-slate-100 bg-slate-50/50">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                    {getArchetypeIcon(selectedProduct.archetype)}
                    {PRODUCT_ARCHETYPES[selectedProduct.archetype]?.label}
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                    selectedProduct.status === 'archived'
                      ? 'bg-slate-100 text-slate-600 border border-slate-200'
                      : (crmProductIds ? crmProductIds.has(selectedProduct.id) : Boolean(selectedProduct.salesCatalogPublishedAt))
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}>
                    {selectedProduct.status === 'archived'
                      ? '停止・保管'
                      : (crmProductIds ? crmProductIds.has(selectedProduct.id) : Boolean(selectedProduct.salesCatalogPublishedAt))
                        ? '台帳掲載中'
                        : '企画メモ（未掲載）'}
                  </span>
                </div>
                <h3 className="text-2xl font-black text-slate-900">{selectedProduct.name}</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-3xl">
                  {selectedProduct.description || '概要未入力'}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={openProductEditor} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs transition">
                    <Edit2 className="h-3.5 w-3.5" />商品企画メモを編集
                  </button>
                  <button type="button" onClick={() => {
                    const isRetainer = selectedProduct.archetype === 'retainer';
                    setPublishInitialFee(String(selectedProduct.salesInitialFee ?? (isRetainer ? 0 : selectedProduct.price ?? 0)));
                    setPublishMonthlyFee(String(selectedProduct.salesMonthlyFee ?? (isRetainer ? selectedProduct.price ?? 0 : 0)));
                    setPublishError('');
                    setIsPublishModalOpen(true);
                  }} className="inline-flex items-center gap-2 rounded-xl border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-100 shadow-2xs transition">
                    {selectedProduct.salesCatalogPublishedAt ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                    {selectedProduct.salesCatalogPublishedAt ? '販売商品・料金台帳を更新' : '販売商品・料金台帳に反映'}
                  </button>
                  {(crmProductIds ? crmProductIds.has(selectedProduct.id) : Boolean(selectedProduct.salesCatalogPublishedAt)) && (
                    <span className="text-[10px] text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      販売商品・料金台帳と連携済
                    </span>
                  )}
                  {selectedProduct.status === 'archived' ? (
                    <div className="flex items-center gap-2">
                      {onRestoreProduct && (
                        <button type="button" disabled={isProductActionPending} onClick={() => void restoreProduct()} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                          <Check className="h-3.5 w-3.5" />取扱を再開
                        </button>
                      )}
                      {onDeleteProduct && (
                        <button type="button" disabled={isProductActionPending} onClick={() => {
                          setProductActionMessage('');
                          setRemovalMode('delete');
                          setShowRemovalConfirmation(true);
                        }} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100">
                          <Trash2 className="h-3.5 w-3.5" />完全削除
                        </button>
                      )}
                    </div>
                  ) : onDeleteProduct && (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={isProductActionPending} onClick={() => {
                        setProductActionMessage('');
                        setRemovalMode('archive');
                        setShowRemovalConfirmation(true);
                      }} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100" title="過去の契約や商談の記録を残したまま、新規提案を停止します">
                        取扱停止
                      </button>
                      <button type="button" disabled={isProductActionPending} onClick={() => {
                        setProductActionMessage('');
                        setRemovalMode('delete');
                        setShowRemovalConfirmation(true);
                      }} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100" title="販売商品・料金台帳および商品企画メモから完全に削除します">
                        <Trash2 className="h-3.5 w-3.5" />完全削除
                      </button>
                    </div>
                  )}
                </div>
                {showRemovalConfirmation && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="group" aria-label="商品操作の確認">
                    <span className="mr-2">
                      {removalMode === 'archive'
                        ? `「${selectedProduct.name}」の取扱を停止（アーカイブ）します。過去の商談・契約などの関連記録は保持されます。`
                        : `「${selectedProduct.name}」を販売商品・料金台帳および商品企画メモから完全に削除します（関連データがある場合は参照を安全に解除して削除します）。この操作は元に戻せません。`}
                    </span>
                    <button type="button" disabled={isProductActionPending} onClick={() => void requestProductRemoval(removalMode)} className={`rounded ${removalMode === 'archive' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-rose-600 hover:bg-rose-700'} px-3 py-1.5 font-semibold text-white disabled:opacity-50`}>
                      {isProductActionPending ? '処理中…' : removalMode === 'archive' ? '取扱停止を確定' : '完全削除を実行'}
                    </button>
                    <button type="button" disabled={isProductActionPending} onClick={() => setShowRemovalConfirmation(false)} className="rounded border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-50">キャンセル</button>
                  </div>
                )}
                {productActionMessage && (
                  <p role="status" aria-live="polite" className={`mt-2 text-xs font-medium ${productActionIsError ? 'text-rose-700' : 'text-emerald-700'}`}>{productActionMessage}</p>
                )}
              </div>

              {/* KPI Badges (契約書・請求書の実データから自動集計) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-center shadow-2xs">
                  <span className="text-[10px] text-slate-500 block">料金体系 / 単価</span>
                  <span className="text-sm font-bold text-slate-900 block truncate">
                    {formatProductPrice(selectedProduct).label}
                  </span>
                  <span className="text-[11px] font-semibold text-purple-700 block truncate">
                    {selectedProduct.pricingModel && selectedProduct.pricingModel !== 'fixed' ? (
                      <span className="inline-block px-1.5 py-0.2 rounded bg-purple-50 text-[10px] text-purple-700 border border-purple-200">
                        {selectedProduct.pricingModel === 'starting_at' ? '最低価格〜 (商談で本決め)' : selectedProduct.pricingModel === 'range' ? '価格帯 (商談で本決め)' : '個別見積'}
                      </span>
                    ) : (
                      formatProductTaxInclusiveLabel(selectedProduct)
                    )}
                  </span>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-center shadow-2xs">
                  <span className="text-[10px] text-slate-500 block">契約中社数 (自動集計)</span>
                  <span className="text-sm font-bold text-emerald-600">
                    {selectedProductKpi?.activeClients ?? 0} 社
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">締結済契約より</span>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-center shadow-2xs">
                  <span className="text-[10px] text-slate-500 block">確定売上 (税込・自動集計)</span>
                  <span className="text-sm font-bold text-sky-600">
                    ¥{(selectedProductKpi?.currentRevenue ?? 0).toLocaleString()}
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">入金済請求より</span>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-center shadow-2xs">
                  <span className="text-[10px] text-slate-500 block">目標売上メモ / 達成率</span>
                  {(selectedProductKpi?.targetRevenue ?? 0) > 0 ? (
                    <>
                      <span className="text-sm font-bold text-purple-700">
                        ¥{(selectedProductKpi?.targetRevenue ?? 0).toLocaleString()}
                      </span>
                      <span className="text-[10px] text-purple-600 block mt-0.5 font-medium">
                        達成率: {selectedProductKpi?.achievementRate ?? 0}%
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-sm font-bold text-slate-400">
                        未設定
                      </span>
                      <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                        任意メモ
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Sub-navigation Tabs */}
            <div className="flex space-x-2 mt-6 border-t border-slate-100 pt-4">
              {[
                { id: 'overview', label: '① 企画メモ・価格', icon: Layers },
                { id: 'tasks', label: '② 関連タスク確認', icon: Code2 },
                { id: 'marketing', label: '③ 販促ツールメモ', icon: TrendingUp },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as any)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-purple-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Subtab Contents */}
          <div className="p-6">
            {/* 1. OVERVIEW & MEMO */}
            {activeTab === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block mb-1">想定価格（税抜 / 税込）</span>
                    <span className="text-sm font-semibold text-slate-900 block">
                      {formatProductPrice(selectedProduct).label}
                    </span>
                    <span className="text-xs font-semibold text-purple-700 block mt-0.5">
                      {formatProductTaxInclusiveLabel(selectedProduct)}
                    </span>
                    {selectedProduct.priceNote && (
                      <p className="text-[11px] text-slate-500 mt-1">{selectedProduct.priceNote}</p>
                    )}
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block mb-1">目標売上メモ</span>
                    <span className="text-sm font-semibold text-slate-900">
                      {(selectedProductKpi?.targetRevenue ?? selectedProduct.kpis?.targetRevenue ?? 0) > 0
                        ? `¥${(selectedProductKpi?.targetRevenue ?? selectedProduct.kpis?.targetRevenue ?? 0).toLocaleString()}`
                        : '未設定（任意メモ）'}
                    </span>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block mb-1">商品分類</span>
                    <span className="text-sm font-semibold text-slate-900">
                      {selectedProduct.category || PRODUCT_ARCHETYPES[selectedProduct.archetype]?.label || '未設定'}
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs font-medium text-slate-500 block mb-1">企画概要・メモ</span>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {selectedProduct.description || '企画メモは未入力です。「商品企画メモを編集」から商品名・価格・メモを更新できます。'}
                  </p>
                </div>

                <details className="rounded-xl border border-slate-200 bg-white">
                  <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-slate-600 hover:text-purple-700 select-none">
                    補足属性・標準セットメモを開く（任意）
                  </summary>
                  <div className="px-4 pb-4 pt-1 space-y-4 border-t border-slate-100">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                      {PRODUCT_ARCHETYPES[selectedProduct.archetype]?.customFieldTemplates.map((field) => {
                        const val = selectedProduct.customFields?.[field.key];
                        return (
                          <div key={field.key} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                            <span className="text-xs font-medium text-slate-500 block mb-1">
                              {field.label}
                            </span>
                            {field.type === 'url' && val ? (
                              <a
                                href={String(val)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-purple-600 hover:underline flex items-center gap-1 truncate font-medium"
                              >
                                <span>{String(val)}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-xs font-semibold text-slate-900">
                                {val !== undefined && val !== null && String(val) !== '' ? String(val) : '未設定'}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="p-3 rounded-xl bg-purple-50/50 border border-purple-200">
                      <span className="text-xs font-semibold text-purple-950 block mb-2">
                        {PRODUCT_ARCHETYPES[selectedProduct.archetype]?.label} の参考チェック項目:
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {PRODUCT_ARCHETYPES[selectedProduct.archetype]?.typicalItems.map((item, idx) => (
                          <span
                            key={idx}
                            className="text-xs px-2.5 py-1 rounded-lg bg-white text-purple-800 border border-purple-200 shadow-2xs"
                          >
                            ✓ {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            )}

            {/* 2. RELATED TASKS */}
            {activeTab === 'tasks' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Code2 className="w-4 h-4 text-purple-600" />
                    関連タスク一覧 ({selectedProduct?.name})
                  </h4>
                  <span className="text-xs text-slate-500">
                    関連 {productTasks.length} 件 / 全社タスク {tasks.length} 件中（進行管理はタスク画面に統合）
                  </span>
                </div>

                <div className="space-y-2">
                  {productTasks.length > 0 ? (
                    productTasks.map((task) => (
                      <div
                        key={task.id}
                        className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between text-xs shadow-2xs"
                      >
                        <div className="flex items-center gap-3">
                          <span className={`w-2.5 h-2.5 rounded-full ${
                            task.status === 'completed'
                              ? 'bg-emerald-500'
                              : task.status === 'in_progress'
                              ? 'bg-purple-600'
                              : 'bg-slate-300'
                          }`} />
                          <div>
                            <span className="font-semibold text-slate-900">{task.title}</span>
                            <p className="text-[10px] text-slate-500">{task.description}</p>
                            {task.dueDate && (
                              <span className="text-[10px] text-amber-700 font-mono mt-0.5 block">
                                期限: {task.dueDate}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {task.assignee?.name || '担当者'}
                          </span>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                            task.priority === 'high' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-slate-100 text-slate-500'
                          }`}>
                            {task.priority === 'high' ? '高' : '通常'}
                          </span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500 space-y-2">
                      <p>現在「{selectedProduct?.name}」に紐付く個別タスクはありません。</p>
                      <button
                        type="button"
                        onClick={() => setIsWizardOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100 font-semibold shadow-2xs transition"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>AIと企画メモ・タスクを作成</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. MARKETING & TOOLS */}
            {activeTab === 'marketing' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-purple-600" />
                    マーケティング施策・販促ツール
                  </h4>
                  <span className="text-xs text-slate-500">
                    紐づきツール: {productTools.length} 件
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {productTools.length > 0 ? (
                    productTools.map((t) => (
                      <div key={t.id} className="p-4 rounded-xl bg-white border border-slate-200 space-y-2 shadow-2xs">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900">{t.name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                            {t.toolType}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">{t.description}</p>
                        {t.url && (
                          <a
                            href={t.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-purple-600 hover:underline flex items-center gap-1 font-semibold"
                          >
                            <span>リンクを開く</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center col-span-2 text-xs text-slate-500">
                      現在この商品に紐づいたプロモーションツールはありません。「販促ツール一覧」より追加できます。
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {isPublishModalOpen && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <form onSubmit={async (event) => {
            event.preventDefault();
            setIsPublishing(true);
            setPublishError('');
            try {
              await onPublishProduct(selectedProduct, {
                initialFee: Math.max(0, Number(publishInitialFee) || 0),
                monthlyFee: Math.max(0, Number(publishMonthlyFee) || 0),
              });
              setIsPublishModalOpen(false);
              window.setTimeout(() => { void refreshCrmCatalogSync(); }, 250);
            } catch (error) {
              setPublishError(error instanceof Error ? error.message : '販売商品・料金台帳を更新できませんでした。');
            } finally {
              setIsPublishing(false);
            }
          }} className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div>
              <h3 className="text-lg font-bold text-slate-900">販売商品・料金台帳に反映</h3>
              <p className="mt-1 text-xs leading-5 text-slate-500">「{selectedProduct.name}」を販売商品・料金台帳へ登録・更新し、契約・請求・商談と紐づけます。</p>
            </div>
            {selectedProduct.pricingModel && selectedProduct.pricingModel !== 'fixed' && (
              <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 text-xs text-purple-900 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-purple-800">
                  <Sparkles className="w-4 h-4 text-purple-600" />
                  <span>料金タイプ: {selectedProduct.pricingModel === 'starting_at' ? '最低価格〜（商談で本決め）' : selectedProduct.pricingModel === 'range' ? '価格帯（商談で本決め）' : '個別見積'}</span>
                </div>
                {selectedProduct.priceNote && <div className="text-[11px] text-purple-700">メモ: {selectedProduct.priceNote}</div>}
              </div>
            )}
            <label className="block text-xs font-medium text-slate-700">
              {selectedProduct.pricingModel === 'starting_at' ? '最低初期費用（税抜・円）' : '初期費用（税抜・円）'}
              <input type="number" min="0" step="1" value={publishInitialFee} onChange={(event) => setPublishInitialFee(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" />
              {publishInitialFee && !isNaN(Number(publishInitialFee)) && (
                <span className="mt-1 block text-[11px] text-purple-700 font-semibold">税込 (10%): ¥{calculateTaxInclusiveAmount(Number(publishInitialFee)).toLocaleString()}</span>
              )}
            </label>
            <label className="block text-xs font-medium text-slate-700">
              {selectedProduct.pricingModel === 'starting_at' ? '最低月額費用（税抜・円）' : '月額費用（税抜・円）'}
              <input type="number" min="0" step="1" value={publishMonthlyFee} onChange={(event) => setPublishMonthlyFee(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" />
              {publishMonthlyFee && !isNaN(Number(publishMonthlyFee)) && (
                <span className="mt-1 block text-[11px] text-purple-700 font-semibold">税込 (10%): ¥{calculateTaxInclusiveAmount(Number(publishMonthlyFee)).toLocaleString()}</span>
              )}
            </label>
            {publishError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{publishError}</p>}
            <p className="text-[11px] leading-5 text-slate-400">実行すると販売商品・料金台帳を作成または更新します。既存の商品・契約・請求データは保持されます。</p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={isPublishing} onClick={() => setIsPublishModalOpen(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition">キャンセル</button>
              <button type="submit" disabled={isPublishing} className="rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700 disabled:opacity-50 shadow-sm transition">{isPublishing ? '反映中…' : '台帳に保存'}</button>
            </div>
          </form>
        </div>
      )}

      {editProductDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <form onSubmit={saveProductEditor} className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="mb-1 text-lg font-bold text-slate-900">商品企画メモを編集</h3>
            <p className="mb-5 text-xs text-slate-500">管理番号・価格・状態・目標売上・詳細項目を更新できます。関連する契約やタスクとの紐付けを維持したまま保存します。</p>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-slate-700">管理番号<input value={editProductDraft.code || ''} onChange={e=>setEditProductDraft({...editProductDraft,code:e.target.value})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></label>
              <label className="space-y-1 text-xs font-medium text-slate-700">商品名<input required value={editProductDraft.name} onChange={e=>setEditProductDraft({...editProductDraft,name:e.target.value})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></label>
              <label className="space-y-1 text-xs font-medium text-slate-700">商品タイプ<select value={editProductDraft.archetype} onChange={e=>setEditProductDraft({...editProductDraft,archetype:e.target.value as ProductArchetype})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs">{(Object.keys(PRODUCT_ARCHETYPES) as ProductArchetype[]).map(key=><option key={key} value={key}>{PRODUCT_ARCHETYPES[key].label}</option>)}</select></label>
              <label className="space-y-1 text-xs font-medium text-slate-700">分類<input value={editProductDraft.category || ''} onChange={e=>setEditProductDraft({...editProductDraft,category:e.target.value})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></label>
              <label className="space-y-1 text-xs font-medium text-slate-700">状態<select value={editProductDraft.status} onChange={e=>setEditProductDraft({...editProductDraft,status:e.target.value as ManagedProduct['status']})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"><option value="planning">企画中</option><option value="developing">準備中</option><option value="active">メモ管理中</option><option value="archived">取扱停止</option></select></label>
              <div className="md:col-span-2 rounded-xl border border-purple-200 bg-purple-50/50 p-4 space-y-3">
                <div>
                  <h4 className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-purple-600" />
                    <span>料金体系・融通設定（商談で本決め）</span>
                  </h4>
                  <p className="text-[11px] text-purple-700 mt-0.5">
                    システム保守など「月額 ¥10,000〜」のように設定し、商談でアカウント規模や要件に合わせて本決めできます。何パターンもマスタを作る手間を削減できます。
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    料金モデル
                    <select
                      value={editProductDraft.pricingModel || 'fixed'}
                      onChange={(e) => setEditProductDraft({ ...editProductDraft, pricingModel: e.target.value as PricingModel })}
                      className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                    >
                      <option value="fixed">固定価格（通常設定）</option>
                      <option value="starting_at">最低価格〜（商談で本決め・おすすめ）</option>
                      <option value="range">価格帯（〜円 から 〜円）</option>
                      <option value="custom_quote">個別見積・商談時決定</option>
                    </select>
                  </label>

                  {editProductDraft.pricingModel === 'range' && (
                    <label className="space-y-1 text-xs font-medium text-slate-700">
                      上限価格（税抜・円）
                      <input
                        type="number"
                        min="0"
                        placeholder="例: 50000"
                        value={editProductDraft.priceRangeMax ?? ''}
                        onChange={(e) => setEditProductDraft({ ...editProductDraft, priceRangeMax: e.target.value === '' ? undefined : Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                      />
                    </label>
                  )}

                  <label className="space-y-1 text-xs font-medium text-slate-700 sm:col-span-2">
                    商談時ガイド・融通メモ
                    <input
                      type="text"
                      placeholder="例: アカウント数やサーバー規模、対応時間に応じて商談で本決め"
                      value={editProductDraft.priceNote || ''}
                      onChange={(e) => setEditProductDraft({ ...editProductDraft, priceNote: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                    />
                  </label>
                </div>
              </div>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                {editProductDraft.pricingModel === 'starting_at' ? '最低標準価格（税抜・円）' : editProductDraft.pricingModel === 'range' ? '下限標準価格（税抜・円）' : '標準価格（税抜・円）'}
                <input
                  type="number"
                  min="0"
                  value={editProductDraft.price ?? ''}
                  onChange={(e) => {
                    const nextPrice = e.target.value === '' ? undefined : Number(e.target.value);
                    const isRetainer = editProductDraft.archetype === 'retainer';
                    const prevPrice = editProductDraft.price;
                    const nextUpdates: Partial<ManagedProduct> = { price: nextPrice };
                    if (isRetainer) {
                      if (editProductDraft.salesMonthlyFee == null || editProductDraft.salesMonthlyFee === prevPrice || editProductDraft.salesMonthlyFee === 0) {
                        nextUpdates.salesMonthlyFee = nextPrice ?? 0;
                      }
                    } else if (editProductDraft.salesInitialFee == null || editProductDraft.salesInitialFee === prevPrice || editProductDraft.salesInitialFee === 0) {
                      nextUpdates.salesInitialFee = nextPrice ?? 0;
                    }
                    setEditProductDraft({ ...editProductDraft, ...nextUpdates });
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                {editProductDraft.price != null && !isNaN(editProductDraft.price) && (
                  <span className="block text-[11px] text-purple-700 font-semibold">
                    {editProductDraft.pricingModel === 'starting_at'
                      ? `税込 ¥${calculateTaxInclusiveAmount(editProductDraft.price).toLocaleString()}〜 (商談で本決め)`
                      : `税込 (10%): ¥${calculateTaxInclusiveAmount(editProductDraft.price).toLocaleString()}`}
                  </span>
                )}
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                {editProductDraft.pricingModel === 'starting_at' ? '販売台帳 最低初期費用（税抜・円）' : '販売台帳 初期費用（税抜・円）'}
                <input
                  type="number"
                  min="0"
                  value={editProductDraft.salesInitialFee ?? ''}
                  onChange={(e) => {
                    const nextInitial = e.target.value === '' ? undefined : Number(e.target.value);
                    const nextUpdates: Partial<ManagedProduct> = { salesInitialFee: nextInitial };
                    if (editProductDraft.archetype !== 'retainer' && (editProductDraft.salesMonthlyFee ?? 0) === 0 && nextInitial != null) {
                      nextUpdates.price = nextInitial;
                    }
                    setEditProductDraft({ ...editProductDraft, ...nextUpdates });
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                {editProductDraft.salesInitialFee != null && !isNaN(editProductDraft.salesInitialFee) && (
                  <span className="block text-[11px] text-purple-700 font-semibold">税込 (10%): ¥{calculateTaxInclusiveAmount(editProductDraft.salesInitialFee).toLocaleString()}</span>
                )}
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                {editProductDraft.pricingModel === 'starting_at' ? '販売台帳 最低月額費用（税抜・円）' : '販売台帳 月額費用（税抜・円）'}
                <input
                  type="number"
                  min="0"
                  value={editProductDraft.salesMonthlyFee ?? ''}
                  onChange={(e) => {
                    const nextMonthly = e.target.value === '' ? undefined : Number(e.target.value);
                    const nextUpdates: Partial<ManagedProduct> = { salesMonthlyFee: nextMonthly };
                    if ((editProductDraft.archetype === 'retainer' || (editProductDraft.salesInitialFee ?? 0) === 0) && nextMonthly != null) {
                      nextUpdates.price = nextMonthly;
                    }
                    setEditProductDraft({ ...editProductDraft, ...nextUpdates });
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                {editProductDraft.salesMonthlyFee != null && !isNaN(editProductDraft.salesMonthlyFee) && (
                  <span className="block text-[11px] text-purple-700 font-semibold">税込 (10%): ¥{calculateTaxInclusiveAmount(editProductDraft.salesMonthlyFee).toLocaleString()}</span>
                )}
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                目標売上（税抜・円）
                <input
                  type="number"
                  min="0"
                  placeholder="例: 10000000"
                  value={editProductDraft.kpis?.targetRevenue ?? ''}
                  onChange={e=>setEditProductDraft({...editProductDraft,kpis:{...editProductDraft.kpis,targetRevenue:e.target.value===''?undefined:Number(e.target.value)}})}
                  className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                <span className="block text-[10px] text-slate-400">事業で目指す売上目標額を入力</span>
              </label>
              <div className="space-y-1 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <span className="block font-semibold text-slate-700">現在売上（税込・自動集計）</span>
                <span className="text-sm font-bold text-slate-900 block">
                  ¥{(selectedProductKpi?.currentRevenue ?? 0).toLocaleString()}
                </span>
                <span className="text-[10px] text-slate-400">※入金済み請求書から自動計算</span>
              </div>
              <div className="space-y-1 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <span className="block font-semibold text-slate-700">稼働顧客数（自動集計）</span>
                <span className="text-sm font-bold text-purple-700 block">
                  {selectedProductKpi?.activeClients ?? 0} 社
                </span>
                <span className="text-[10px] text-slate-400">※締結済み契約書から自動計算</span>
              </div>
              {PRODUCT_ARCHETYPES[editProductDraft.archetype]?.customFieldTemplates.map((field) => <label key={field.key} className="space-y-1 text-xs font-medium text-slate-700">{field.label}<input type={field.type==='date'?'date':field.type==='number'?'number':field.type==='url'?'url':'text'} value={String(editProductDraft.customFields?.[field.key] ?? '')} onChange={e=>{const next={...(editProductDraft.customFields||{}),[field.key]:field.type==='number'?(e.target.value===''?undefined:Number(e.target.value)):e.target.value};setEditProductDraft({...editProductDraft,customFields:next})}} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></label>)}
              <label className="space-y-1 text-xs font-medium text-slate-700 md:col-span-2">説明<textarea rows={4} value={editProductDraft.description || ''} onChange={e=>setEditProductDraft({...editProductDraft,description:e.target.value})} className="w-full rounded-xl border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></label>
            </div>
            {editProductError && <p role="alert" className="mt-3 text-sm font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3">{editProductError}</p>}
            <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={()=>setEditProductDraft(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition">キャンセル</button><button type="submit" className="rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700 shadow-sm transition">変更を保存</button></div>
          </form>
        </div>
      )}

      {/* Product Co-creation Wizard Modal */}
      {isWizardOpen && (
        <ProductCoCreationWizard
          isOpen={isWizardOpen}
          onClose={() => setIsWizardOpen(false)}
          onRecordUsage={onRecordUsage}
          character={character}
          userProfile={userProfile}
          existingProducts={products}
          onComplete={(newProduct, newProject, newTasks) => {
            onAddProduct(newProduct);
            if (newProject && newTasks && onAddProjectWithTasks) {
              onAddProjectWithTasks(newProject, newTasks);
            }
            setSelectedProductId(newProduct.id);
          }}
        />
      )}

      {/* Manual Product Create Modal */}
      {isNewProductModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900 mb-4">商品企画メモを登録</h3>
            <form onSubmit={handleManualCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">商品名</label>
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="例: 法人向け顧問AI伴走プラン"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">商品タイプ</label>
                <select
                  value={manualArchetype}
                  onChange={(e) => setManualArchetype(e.target.value as any)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                >
                  {(Object.keys(PRODUCT_ARCHETYPES) as ProductArchetype[]).map((key) => (
                    <option key={key} value={key}>
                      {PRODUCT_ARCHETYPES[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3.5 space-y-2">
                <label className="block text-xs font-semibold text-purple-900">料金モデル（料金タイプ）</label>
                <select
                  value={manualPricingModel}
                  onChange={(e) => setManualPricingModel(e.target.value as PricingModel)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                >
                  <option value="fixed">固定価格</option>
                  <option value="starting_at">最低価格〜（商談で本決め・おすすめ）</option>
                  <option value="range">価格帯（〜円 から 〜円）</option>
                  <option value="custom_quote">個別見積・商談時決定</option>
                </select>

                {manualPricingModel === 'range' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">上限価格（税抜・円）</label>
                    <input
                      type="number"
                      min="0"
                      value={manualPriceRangeMax}
                      onChange={(e) => setManualPriceRangeMax(e.target.value)}
                      placeholder="例: 50000"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">商談時ガイド・メモ</label>
                  <input
                    type="text"
                    value={manualPriceNote}
                    onChange={(e) => setManualPriceNote(e.target.value)}
                    placeholder="例: アカウント数やシステム規模により商談で本決め"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {manualPricingModel === 'starting_at' ? '最低価格（税抜・円）' : manualPricingModel === 'range' ? '下限価格（税抜・円）' : '標準価格 (税抜・円)'}
                </label>
                <input
                  type="number"
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value)}
                  placeholder="例: 10000"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                {manualPrice && !isNaN(Number(manualPrice)) && (
                  <p className="mt-1 text-[11px] font-semibold text-purple-700">
                    {manualPricingModel === 'starting_at'
                      ? `税込金額 (10%): ¥${calculateTaxInclusiveAmount(Number(manualPrice)).toLocaleString()}〜 (商談で本決め)`
                      : `税込金額 (10%): ¥${calculateTaxInclusiveAmount(Number(manualPrice)).toLocaleString()}`}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">目標売上メモ（税抜・円 / 任意）</label>
                <input
                  type="number"
                  min="0"
                  value={manualTargetRevenue}
                  onChange={(e) => setManualTargetRevenue(e.target.value)}
                  placeholder="任意入力（例: 500000）"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
                <span className="block mt-1 text-[10px] text-slate-400">任意の売上目標メモです（空欄時は「未設定」として保存します）。</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">概要・詳細</label>
                <textarea
                  value={manualDesc}
                  onChange={(e) => setManualDesc(e.target.value)}
                  placeholder="商品の内容やメモを入力"
                  rows={3}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsNewProductModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition border border-slate-200 bg-white"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white shadow-sm transition"
                >
                  登録する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

