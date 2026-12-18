import React, { useState, useEffect, useRef, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { UnifiedNavbar, UnifiedNavTab } from './components/UnifiedNavbar';
import { AppShell } from './components/layout/AppShell';
import type { InboxAlertSummary } from './components/layout/AppHeader';
import { loadLocalReadEmailIds, resolveEmailUnreadCountFromSummary } from './utils/inboxReadState';
import { useVisiblePolling } from './hooks/useInboxRealtime';
const Dashboard = React.lazy(() => tabLoaders.Dashboard().then((m) => ({ default: m.Dashboard })));
const TableManager = React.lazy(() => tabLoaders.TableManager().then((m) => ({ default: m.TableManager })));
const DiagnosisManager = React.lazy(() => tabLoaders.DiagnosisManager().then((m) => ({ default: m.DiagnosisManager })));
const PublicIntakeForm = React.lazy(() => import('./components/PublicIntakeForm').then((m) => ({ default: m.PublicIntakeForm })));
const PublicDocumentApplyView = React.lazy(() => import('./components/PublicDocumentApplyView').then((m) => ({ default: m.PublicDocumentApplyView })));
const AuthScreen = React.lazy(() => import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen })));
const ConfigGuideModal = React.lazy(() => import('./components/ConfigGuideModal').then((m) => ({ default: m.ConfigGuideModal })));
const RlsGuideModal = React.lazy(() => import('./components/RlsGuideModal').then((m) => ({ default: m.RlsGuideModal })));
const RecordFormModal = React.lazy(() => import('./components/RecordFormModal').then((m) => ({ default: m.RecordFormModal })));
import { TableKey } from './types/database';
import { getSupabase, getAuthHeaders } from './lib/supabaseClient';
import { deleteTableRecord } from './services/dataService';
import { ensureCustomerRegisteredFromPaidInvoice } from './services/paidInvoiceCustomerSync';
import { Loader2, AlertCircle, RefreshCw, RotateCcw, FolderOpen, FilePlus2, Inbox, Send } from 'lucide-react';
import { preloadTabChunk, scheduleCoreWorkspacePreload, tabLoaders } from './utils/tabPreloader';

// AI President Views and Modals
const ChatView = React.lazy(() => tabLoaders.ChatView().then((m) => ({ default: m.ChatView })));
const KnowledgeHubView = React.lazy(() => tabLoaders.KnowledgeHubView().then((m) => ({ default: m.KnowledgeHubView })));
const ProjectsView = React.lazy(() => import('./components/ai-president/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const TasksView = React.lazy(() => tabLoaders.TasksView().then((m) => ({ default: m.TasksView })));
const ApprovalsView = React.lazy(() => tabLoaders.ApprovalsView().then((m) => ({ default: m.ApprovalsView })));
const CharacterEditor = React.lazy(() => import('./components/ai-president/CharacterEditor').then((m) => ({ default: m.CharacterEditor })));
const UserProfileEditor = React.lazy(() => import('./components/ai-president/UserProfileEditor').then((m) => ({ default: m.UserProfileEditor })));
const PlanRegistrationModal = React.lazy(() => import('./components/ai-president/PlanRegistrationModal').then((m) => ({ default: m.PlanRegistrationModal })));
const BackupModal = React.lazy(() => import('./components/ai-president/BackupModal').then((m) => ({ default: m.BackupModal })));
const PricingSettingsModal = React.lazy(() => import('./components/ai-president/PricingSettingsModal').then((m) => ({ default: m.PricingSettingsModal })));

// Matrix & Universal Product Views
const ProductHubView = React.lazy(() => import('./components/matrix/ProductHubView').then((m) => ({ default: m.ProductHubView })));
const CustomListManager = React.lazy(() => import('./components/matrix/CustomListManager').then((m) => ({ default: m.CustomListManager })));
const SalesOperationsWorkspace = React.lazy(() => tabLoaders.SalesOperationsWorkspace().then((m) => ({ default: m.SalesOperationsWorkspace })));
const CommunicationSendCenter = React.lazy(() => tabLoaders.CommunicationSendCenter().then((m) => ({ default: m.CommunicationSendCenter })));
const AutomationView = React.lazy(() => tabLoaders.AutomationView().then((m) => ({ default: m.AutomationView })));
const DocumentTemplateView = React.lazy(() => tabLoaders.DocumentTemplateView().then((m) => ({ default: m.DocumentTemplateView })));
const MarketingAutomationPrototypeView = React.lazy(() => tabLoaders.MarketingAutomationPrototypeView().then((m) => ({ default: m.MarketingAutomationPrototypeView })));
const AIAcquisitionOperationsView = React.lazy(() => tabLoaders.AIAcquisitionOperationsView().then((m) => ({ default: m.AIAcquisitionOperationsView })));
const MarketingLeadListHub = React.lazy(() => tabLoaders.MarketingLeadListHub().then((m) => ({ default: m.MarketingLeadListHub })));
const SalesPipelineHub = React.lazy(() => tabLoaders.SalesPipelineHub().then((m) => ({ default: m.SalesPipelineHub })));
const ProductProjectHub = React.lazy(() => tabLoaders.ProductProjectHub().then((m) => ({ default: m.ProductProjectHub })));
const MaterialsUnifiedHub = React.lazy(() => tabLoaders.MaterialsUnifiedHub().then((m) => ({ default: m.MaterialsUnifiedHub })));
const ContactsLineHub = React.lazy(() => import('./components/ContactsLineHub').then((m) => ({ default: m.ContactsLineHub })));
const IntegratedCalendarWorkspace = React.lazy(() => tabLoaders.IntegratedCalendarWorkspace().then((m) => ({ default: m.IntegratedCalendarWorkspace })));
const UnifiedInboxView = React.lazy(() => tabLoaders.UnifiedInboxView().then((m) => ({ default: m.UnifiedInboxView })));
const MuseIntegrationView = React.lazy(() => tabLoaders.MuseIntegrationView().then((m) => ({ default: m.MuseIntegrationView })));
const AshistaInboxView = React.lazy(() => tabLoaders.AshistaInboxView().then((m) => ({ default: m.AshistaInboxView })));
const AshistaBlogManagerView = React.lazy(() => tabLoaders.AshistaBlogManagerView().then((m) => ({ default: m.AshistaBlogManagerView })));
const AshistaLineManagerView = React.lazy(() => tabLoaders.AshistaLineManagerView().then((m) => ({ default: m.AshistaLineManagerView })));
const QuickPresidentDrawer = React.lazy(() => import('./components/matrix/QuickPresidentDrawer').then((m) => ({ default: m.QuickPresidentDrawer })));
const GlobalSearchModal = React.lazy(() => import('./components/common/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal })));
const AdminSettingsView = React.lazy(() => import('./components/admin/AdminSettingsView').then((m) => ({ default: m.AdminSettingsView })));
const KillSwitchModal = React.lazy(() => import('./components/admin/KillSwitchModal').then((m) => ({ default: m.KillSwitchModal })));
import { SendDrawerProvider, useSendDrawer } from './context/SendDrawerContext';
import { getPageAssistantProfile } from './utils/pageAssistantProfiles';
import { formatHumanError } from './utils/humanErrorMessage';
import {
  resolveInitialWorkspaceRoute,
  persistWorkspaceRoute,
  buildWorkspaceUrl,
  normalizeWorkspaceTab,
  normalizeAcquisitionTab,
  normalizeOwnMediaSubTab,
  normalizeSeoSubMode,
  getSavedWorkspaceMode,
  persistWorkspaceMode,
  isAshistaWorkspaceTab,
  type OwnMediaSubTab,
  type SeoSubMode,
  type WorkspaceMode,
} from './utils/workspaceRoutePersistence';

// Storage and Types
import {
  CharacterConfig,
  UserProfile,
  ChatMessage,
  ChatAttachmentPayload,
  Project,
  TaskItem,
  ApprovalItem,
  ActivityLog,
  ProposedPlan,
  Priority,
  TaskAssignee,
  TaskDraftArtifact,
  ModelPricingRate,
  TokenUsageRecord,
  ApiUsageData,
  KnowledgeItem,
  KnowledgeAttachment,
  WorkspaceAttachment,
  TaskWorkArea,
  TaskSourceCategory,
  TaskKind,
  TaskRelatedRecordType,
} from './types';
import {
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  stripChatAttachmentPayloadsForRequest,
  stripChatAttachmentPayloadsForStorage,
} from './utils/chatAttachments';
import { MarketingScenario } from './types/marketing';
import {
  loadCharacters,
  saveCharacters,
  loadActiveCharacterId,
  saveActiveCharacterId,
  loadUserProfile,
  saveUserProfile,
  loadChatHistory,
  loadKnowledgeItems,
  saveKnowledgeItems,
  saveChatHistory,
  loadProjects,
  saveProjects,
  loadTasks,
  saveTasks,
  loadApprovals,
  saveApprovals,
  loadActivityLogs,
  saveActivityLogs,
  recordActivityLog,
  loadTopGoal,
  saveTopGoal,
  loadPricingRates,
  savePricingRates,
  loadTokenUsageRecords,
  saveTokenUsageRecords,
  recordTokenUsage,
} from './utils/storage';
import { loadMarketingScenarios, saveMarketingScenarios, deduplicateMarketingScenarios } from './utils/marketingStorage';
import { deduplicateWorkspaceTasks, hasDuplicateOpenWorkspaceTask } from './utils/taskDeduplication';
import { PRESET_CHARACTERS } from './data/presets';
import { AI_WORK_MODES, getAIWorkMode, resolveWorkMode, AIWorkModeId, RoleAIOverride } from './data/aiWorkModes';
import { AIModelSetting, AIProviderId, AI_PROVIDERS, isProviderId } from './data/aiModels';
import { loadAIModelSettings, saveAIModelSettings, AIModelSettings } from './utils/aiSettingsStorage';
import { ModalShell } from './components/ModalShell';
const RoleAIEditor = React.lazy(() => import('./components/ai-president/RoleAIEditor').then((m) => ({ default: m.RoleAIEditor })));
const ModelSettingsModal = React.lazy(() => import('./components/ai-president/ModelSettingsModal').then((m) => ({ default: m.ModelSettingsModal })));
import { useProviderStatus } from './components/ai-president/ModelSettingEditor';
import { matrixService } from './services/matrixService';
import { todayJst } from './utils/date';
import {
  publishManagedProductToSalesCatalog,
  syncAllProductsBidirectionally,
  syncManagedProductToSalesCatalog,
} from './services/productCatalogService';
import { deleteWorkspaceAttachment, downloadWorkspaceAttachment, uploadWorkspaceAttachment } from './services/knowledgeAttachmentService';
import { readAiChatResponse } from './utils/aiChatResponse';
import {
  clearContractForeignReferences,
  loadOrMigrateWorkspaceData,
  reloadWorkspaceFromCloudPurely,
  saveWorkspaceData,
  WorkspaceData,
  isWorkspaceConflictError,
} from './services/workspaceStateService';
import { mergeCollectionPreservingUserEdits } from './utils/workspaceMergeUtils';
import {
  workspaceSaveCoordinator,
} from './services/workspaceSaveCoordinator';
import { 
  ManagedProduct, 
  ManagedContract, 
  ManagedInvoice, 
  ManagedToolAsset, 
  CustomListDefinition, 
  AutomationRule 
} from './types/matrix';

import { generateBusinessSummaryContext } from './services/businessSummaryService';
import { shouldCreateAutomationLowerTask, resolveCompletedTaskState } from './utils/taskManualCommands';
import { retrieveKnowledgeContext } from './utils/knowledgeContext';
import { upsertOfficialDefaultKnowledge } from './data/defaultKnowledge';


const ViewLoadingFallback: React.FC = () => (
  <div className="flex flex-col items-center justify-center py-20 px-4 space-y-3 min-h-[400px]">
    <div className="relative flex items-center justify-center">
      <div className="w-9 h-9 rounded-full border-2 border-purple-200 border-t-purple-600 animate-spin" />
    </div>
    <span className="text-xs font-medium text-slate-500">画面を読み込んでいます…</span>
  </div>
);

type DiagnosisSubmissionAutomationEvent = { id: string; form_id: string; lead_id: string | null; company_id: string | null; diagnosis_id?: string | null };

const MAX_CHAT_CONTEXT_MESSAGES = 12;
const MAX_CHAT_CONTEXT_CHARACTERS = 16000;
function buildBoundedChatContext(messages: ChatMessage[]) {
  const context = messages.slice(-MAX_CHAT_CONTEXT_MESSAGES).map(({ role, content }) => ({ role, content }));
  let totalCharacters = context.reduce((total, message) => total + message.content.length, 0);

  while (context.length > 1 && totalCharacters > MAX_CHAT_CONTEXT_CHARACTERS) {
    totalCharacters -= context.shift()!.content.length;
  }

  if (context.length === 1 && context[0].content.length > MAX_CHAT_CONTEXT_CHARACTERS) {
    context[0].content = context[0].content.slice(-MAX_CHAT_CONTEXT_CHARACTERS);
  }

  return context;
}


async function loadTaskRelatedContext(task: TaskItem): Promise<string> {
  const related = task.relatedRecord;
  if (!related?.id) return '';
  const tableByType: Record<TaskRelatedRecordType, TableKey> = {
    company: 'companies', contact: 'contacts', prospect: 'prospects', lead: 'leads',
    deal: 'deals', customer: 'customers', product: 'products',
  };
  const supabase = getSupabase();
  if (!supabase) return '関連レコードは設定されていますが、データベースに接続できませんでした。';
  try {
    const { data, error } = await supabase.from(tableByType[related.type]).select('*').eq('id', related.id).maybeSingle();
    if (error || !data) return '関連レコードは設定されていますが、現在の情報を取得できませんでした。';
    const fieldsByType: Record<TaskRelatedRecordType, string[]> = {
      company: ['company_name', 'industry', 'status', 'source'],
      prospect: ['company_name', 'industry', 'status', 'source', 'approach_method', 'ai_reason'],
      contact: ['contact_name', 'position', 'department', 'status'],
      lead: ['status', 'source', 'service_type', 'priority_channel'],
      deal: ['proposal_plan_name', 'proposal_status', 'proposal_type', 'total_amount', 'meeting_date'],
      customer: ['contract_status', 'contract_start_date'],
      product: ['product_name', 'product_type', 'target_customer', 'description'],
    };
    const fields = fieldsByType[related.type]
      .filter((key) => data[key] !== null && data[key] !== undefined && String(data[key]).trim())
      .map((key) => `${key}: ${String(data[key]).slice(0, 300)}`);
    let supportContext = '';
    if (task.supportEngagementId) {
      const { data: support, error: supportError } = await supabase.from('customer_service_engagements')
        .select('title,status,next_meeting_at,support_details').eq('id', task.supportEngagementId).maybeSingle();
      if (!supportError && support) {
        const details = support.support_details && typeof support.support_details === 'object' ? support.support_details : {};
        supportContext = [
          '支援: ' + String(support.title || ''),
          'フェーズ: ' + String(details.phase || '未設定'),
          '現在のテーマ: ' + String(details.currentTheme || '未設定'),
          '次回テーマ: ' + String(details.nextTheme || '未設定'),
          '次回日時: ' + String(support.next_meeting_at || '未設定'),
          '重要課題: ' + String(details.keyIssue || '未設定'),
        ].join('\n');
      }
    }
    return [`関連先: ${related.label || related.type} (ID: ${related.id})`, ...fields, supportContext].filter(Boolean).join('\n').slice(0, 2200);
  } catch {
    return '関連レコードは設定されていますが、現在の情報を取得できませんでした。';
  }
}

type AppModalKey =
  | 'config'
  | 'rls'
  | 'quick_create'
  | 'character_editor'
  | 'role_editor'
  | 'model_settings'
  | 'profile'
  | 'plan'
  | 'pricing'
  | 'backup'
  | 'quick_drawer'
  | 'send_drawer';

interface AppHistoryState {
  mst: true;
  tab: UnifiedNavTab;
  acquisitionTargetTab?: string;
  ownMediaSubTab?: OwnMediaSubTab;
  seoSubMode?: SeoSubMode;
  inboxTargetChannel?: 'line' | 'email' | 'forms';
  customerWorkspaceContext?: any;
  modal?: AppModalKey | null;
}

/**
 * 指摘1対応: 競合マージ時に保存中のユーザー編集を消失させないマージヘルパー
 * 保存開始時(saving)から現在(current)までに変更されたローカル編集を最優先し、
 * 保存中に変更されていない項目のみマージ結果(merged)を取り込む。
 */
function AppContent() {
  const { user, isLoading } = useAuth();
  const { openSendDrawer, showToast } = useSendDrawer();
  const initialRouteRef = useRef<ReturnType<typeof resolveInitialWorkspaceRoute> | null>(null);
  if (!initialRouteRef.current) {
    initialRouteRef.current = resolveInitialWorkspaceRoute();
  }
  const initialRoute = initialRouteRef.current;
  const [currentTab, setCurrentTab] = useState<UnifiedNavTab>(initialRoute.tab);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() =>
    getSavedWorkspaceMode(initialRoute.tab),
  );
  const [sendOriginContext, setSendOriginContext] = useState<{
    tab: UnifiedNavTab;
    tabLabel: string;
    scrollY?: number;
    customerWorkspaceContext?: any;
  } | null>(null);

  const getTabFriendlyLabel = (tab: UnifiedNavTab): string => {
    switch (tab) {
      case 'mst_dashboard':
      case 'inflow_dashboard':
        return 'ダッシュボード';
      case 'unified_calendar': return 'カレンダー';
      case 'inbox_hub': return '受信箱';
      case 'leads': return '反響リード';
      case 'deals': return '商談';
      case 'customers': return '契約顧客台帳';
      case 'document_templates': return '見積・契約・書類';
      case 'materials_hub': return '資料・成果物ハブ';
      case 'customer_operations': return '契約・請求・支援';
      case 'mst_diagnoses': return 'フォーム・診断資料';
      case 'contacts': return '見込み企業・友だち';
      case 'prospects': return '見込み企業・友だち';
      case 'ai_acquisition': return '集客戦略・SNS';
      case 'marketing_automation': return 'LINE・メール自動配信';
      case 'companies': return '会社・商品台帳';
      case 'products': return '会社・商品台帳';
      case 'product_hub': return '商品企画メモ';
      case 'ai_tasks':
      case 'ai_projects':
      case 'ai_approvals':
        return 'タスク';
      case 'ai_chat': return 'AIに相談';
      case 'ai_knowledge': return '社内ナレッジ';
      case 'automations': return '自動化ルール';
      case 'muse_integration': return 'Muse連携承認';
      case 'ashista_inbox':
      case 'ashista_inquiries':
        return 'アシスタ受信箱';
      case 'ashista_blog': return 'アシスタブログ管理';
      case 'ashista_line': return 'アシスタ公式LINE';
      case 'communication_send':
      case 'deal_invitations':
      case 'customer_meeting_invitations':
        return '送信管理・履歴';
      case 'custom_lists': return '送信管理・履歴（対象リスト）';
      default: return '画面';
    }
  };

  const [customerWorkspaceContext, setCustomerWorkspaceContext] = useState<{ companyId?: string; leadId?: string; dealId?: string; section?: 'forms' | 'diagnoses' | 'answers' | 'materials'; materialsSection?: 'assets' | 'public_pdf' | 'knowledge' | 'templates' | 'snippets'; opsTab?: 'contracts' | 'invoices' | 'services'; supportSection?: 'overview' | 'meetings' | 'tasks' | 'delivery'; documentType?: 'invoice' | 'proposal' | 'estimate' | 'contract' | 'monthly_report'; documentId?: string; docView?: 'list' | 'editor'; sendKind?: 'document'|'form'|'diagnosis'|'deal'|'customer_meeting'|'announcement'; sendMode?: 'send' | 'broadcast' | 'templates' | 'history' | 'segments'; formId?: string; contactId?: string } | undefined>(initialRoute.customerWorkspaceContext as any);
  const [lineInboxContact, setLineInboxContact] = useState<{ contactId: string; lineUserId: string } | undefined>();
  const [inboxTargetChannel, setInboxTargetChannel] = useState<'line' | 'email' | 'forms' | undefined>(initialRoute.inboxTargetChannel);
  const [acquisitionTargetTab, setAcquisitionTargetTab] = useState<string | undefined>(initialRoute.acquisitionTargetTab);
  const [ownMediaSubTab, setOwnMediaSubTab] = useState<OwnMediaSubTab | undefined>(initialRoute.ownMediaSubTab);
  const [seoSubMode, setSeoSubMode] = useState<SeoSubMode | undefined>(initialRoute.seoSubMode);

  const [inboxAlertSummary, setInboxAlertSummary] = useState<InboxAlertSummary>({
    lineUnread: 0,
    lineAwaitingReply: 0,
    emailUnread: 0,
    formsReceived: 0,
    totalUnreadCount: 0,
    totalAttentionCount: 0,
  });
  const [ashistaAttentionCount, setAshistaAttentionCount] = useState<number>(0);
  const inboxBaselineReadyRef = useRef(false);
  const lastSeenLineEventIdRef = useRef<string>('');
  const lastSeenEmailUnreadRef = useRef<number>(0);

  const isPopStateRef = useRef(false);

  const handleNavigateWorkspaceTab = (
    tab: UnifiedNavTab | string,
    options?: {
      inboxChannel?: 'line' | 'email' | 'forms';
      lineUserId?: string;
      acquisitionTab?: string;
      mediaTab?: OwnMediaSubTab;
      seoView?: SeoSubMode;
      studioMode?: 'broadcast' | 'dm_sales';
      context?: any;
      clearContext?: boolean;
    }
  ) => {
    const rawNormalizedTab = normalizeWorkspaceTab(String(tab)) || (tab as UnifiedNavTab);
    const isLegacySegmentsRoute = rawNormalizedTab === 'custom_lists' || String(tab) === 'custom_lists';
    const targetTab: UnifiedNavTab = isLegacySegmentsRoute ? 'communication_send' : rawNormalizedTab;
    const isSwitchingTopTab = targetTab !== currentTab;
    preloadTabChunk(targetTab);
    if (targetTab === 'communication_send' && currentTab !== 'communication_send') {
      setSendOriginContext({
        tab: currentTab,
        tabLabel: getTabFriendlyLabel(currentTab),
        scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
        customerWorkspaceContext,
      });
    }
    const nextInboxChannel =
      options?.inboxChannel ?? (targetTab === 'inbox_hub' && !isSwitchingTopTab ? inboxTargetChannel : 'forms');
    setInboxTargetChannel(nextInboxChannel);
    if (options?.lineUserId) {
      setLineInboxContact({ contactId: '', lineUserId: options.lineUserId });
    } else if (isSwitchingTopTab) {
      setLineInboxContact(undefined);
    }

    const nextAcquisitionTab =
      normalizeAcquisitionTab(options?.acquisitionTab) ??
      (targetTab === 'ai_acquisition' && !isSwitchingTopTab ? acquisitionTargetTab : 'strategy');
    setAcquisitionTargetTab(nextAcquisitionTab);

    const nextMediaTab =
      normalizeOwnMediaSubTab(options?.mediaTab) ??
      (targetTab === 'ai_acquisition' && nextAcquisitionTab === 'media' && !isSwitchingTopTab
        ? ownMediaSubTab
        : 'articles');
    setOwnMediaSubTab(nextMediaTab);

    const nextSeoView =
      normalizeSeoSubMode(options?.seoView) ??
      (targetTab === 'ai_acquisition' && nextAcquisitionTab === 'media' && nextMediaTab === 'seo' && !isSwitchingTopTab
        ? seoSubMode
        : 'seo');
    setSeoSubMode(nextSeoView);

    try {
      if (isSwitchingTopTab || !options?.inboxChannel) {
        localStorage.removeItem('unified_inbox_active_channel');
      }
      if (isSwitchingTopTab || !options?.acquisitionTab) {
        localStorage.removeItem('ai_acquisition_active_tab');
      }
      if (options?.studioMode) {
        localStorage.setItem('social_studio_mode', options.studioMode);
      } else if (isSwitchingTopTab) {
        localStorage.removeItem('social_studio_mode');
      }
      if (isSwitchingTopTab) {
        localStorage.removeItem('mst_tasks_focus_mode');
      }
    } catch {}

    const hasContextOverride = Boolean(options?.clearContext || (options && 'context' in options) || isLegacySegmentsRoute);
    const baseNextContext = options?.clearContext
      ? undefined
      : options && 'context' in options
        ? options.context
        : isSwitchingTopTab
          ? undefined
          : customerWorkspaceContext;
    const nextContext = isLegacySegmentsRoute
      ? { ...(baseNextContext || {}), sendMode: 'segments' as const }
      : baseNextContext;
    if (hasContextOverride || isSwitchingTopTab) {
      setCustomerWorkspaceContext(nextContext);
    }
    if (targetTab === 'ai_tasks') setSelectedTaskWorkspaceSection('tasks');
    if (targetTab === 'ai_approvals') setSelectedTaskWorkspaceSection('approvals');
    if (targetTab === 'marketing_automation') setLineInboxContact(undefined);

    if (isAshistaWorkspaceTab(targetTab)) {
      setWorkspaceMode('ashista');
      persistWorkspaceMode('ashista');
    } else if (workspaceMode === 'ashista') {
      setWorkspaceMode('mst');
      persistWorkspaceMode('mst');
    }

    persistWorkspaceRoute({
      tab: targetTab,
      acquisitionTargetTab: nextAcquisitionTab,
      ownMediaSubTab: nextMediaTab,
      seoSubMode: nextSeoView,
      inboxTargetChannel: nextInboxChannel,
      customerWorkspaceContext: nextContext,
    });

    if (!isPopStateRef.current && typeof window !== 'undefined') {
      const cur = window.history.state as AppHistoryState | null;
      const sameContext =
        JSON.stringify(cur?.customerWorkspaceContext ?? null) === JSON.stringify(nextContext ?? null);
      if (
        !(
          cur?.mst &&
          cur.tab === targetTab &&
          cur.acquisitionTargetTab === nextAcquisitionTab &&
          cur.ownMediaSubTab === nextMediaTab &&
          cur.seoSubMode === nextSeoView &&
          cur.inboxTargetChannel === nextInboxChannel &&
          sameContext &&
          !cur.modal
        )
      ) {
        const nextState: AppHistoryState = {
          mst: true,
          tab: targetTab,
          acquisitionTargetTab: nextAcquisitionTab,
          ownMediaSubTab: nextMediaTab,
          seoSubMode: nextSeoView,
          inboxTargetChannel: nextInboxChannel,
          customerWorkspaceContext: nextContext,
          modal: null,
        };
        window.history.pushState(
          nextState,
          '',
          buildWorkspaceUrl(window.location.href, {
            tab: targetTab,
            acquisitionTargetTab: nextAcquisitionTab,
            ownMediaSubTab: nextMediaTab,
            seoSubMode: nextSeoView,
          }),
        );
      }
    }

    setCurrentTab(targetTab);
  };

  const customerWorkspaceCompanyId = customerWorkspaceContext?.companyId;
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceSyncStatus, setWorkspaceSyncStatus] = useState<'loading' | 'saving' | 'saved' | 'error' | 'conflict'>('loading');
  const [workspaceSaveError, setWorkspaceSaveError] = useState('');
  const [workspaceSyncErrorCount, setWorkspaceSyncErrorCount] = useState(0);
  const [lastSuccessfulSyncAt, setLastSuccessfulSyncAt] = useState<number | null>(null);
  const [isSyncErrorModalOpen, setIsSyncErrorModalOpen] = useState(false);
  const [isSyncErrorDetailOpen, setIsSyncErrorDetailOpen] = useState(false);
  const [isSyncRecovering, setIsSyncRecovering] = useState(false);
  const [isKillSwitchModalOpen, setIsKillSwitchModalOpen] = useState(false);
  const [killSwitchRefreshKey, setKillSwitchRefreshKey] = useState(0);

  const refreshInboxSummary = async () => {
    if (!user) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/inbox/summary', { headers });
      if (!res.ok) return;
      const data = await res.json();
      const lineUnread = Number(data.lineUnread || 0);
      const lineAwaitingReply = Number(data.lineAwaitingReply || 0);
      const emailUnread = resolveEmailUnreadCountFromSummary(data, loadLocalReadEmailIds());
      const formsReceived = Number(data.formsReceived || 0);
      const lineBadgeCount = lineAwaitingReply > 0 ? lineAwaitingReply : lineUnread;
      const next: InboxAlertSummary = {
        lineUnread,
        lineAwaitingReply,
        emailUnread,
        formsReceived,
        totalUnreadCount: lineUnread + emailUnread,
        totalAttentionCount: lineBadgeCount + emailUnread + formsReceived,
      };
      setInboxAlertSummary((prev) =>
        prev.lineUnread === next.lineUnread &&
        prev.lineAwaitingReply === next.lineAwaitingReply &&
        prev.emailUnread === next.emailUnread &&
        prev.formsReceived === next.formsReceived &&
        prev.totalUnreadCount === next.totalUnreadCount &&
        prev.totalAttentionCount === next.totalAttentionCount
          ? prev
          : next,
      );

      const latestLineId = String(data.latestLineInbound?.lineEventId || '');
      if (!inboxBaselineReadyRef.current) {
        inboxBaselineReadyRef.current = true;
        lastSeenLineEventIdRef.current = latestLineId;
        lastSeenEmailUnreadRef.current = next.emailUnread;
        return;
      }

      if (latestLineId && latestLineId !== lastSeenLineEventIdRef.current) {
        lastSeenLineEventIdRef.current = latestLineId;
        const sender = String(data.latestLineInbound?.displayName || 'LINE友だち');
        const snippet = String(data.latestLineInbound?.body || '').replace(/\s+/g, ' ').trim().slice(0, 36);
        showToast(`💬 LINE新着（${sender}）: ${snippet || 'メッセージが届きました'}`, 'info');
      } else if (next.emailUnread > lastSeenEmailUnreadRef.current && data.latestEmailUnread) {
        const from = String(data.latestEmailUnread.fromEmail || '');
        const subj = String(data.latestEmailUnread.subject || '(件名なし)').slice(0, 36);
        showToast(`✉️ 新着メール（${from}）: ${subj}`, 'info');
      }
      lastSeenEmailUnreadRef.current = next.emailUnread;
    } catch {
      // non-blocking
    }
  };

  const refreshAshistaInboxSummary = async () => {
    if (!user) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/summary', { headers });
      if (!res.ok) return;
      const data = await res.json();
      const unreadCount =
        Math.max(0, Number(data.unreadEmailCount || 0)) +
        Math.max(0, Number(data.newInquiryCount || 0));
      setAshistaAttentionCount((prev) => (prev === unreadCount ? prev : unreadCount));
    } catch {
      // non-blocking
    }
  };

  useEffect(() => {
    if (!user || !workspaceReady) return;
    inboxBaselineReadyRef.current = false;
    void refreshInboxSummary();
    void refreshAshistaInboxSummary();
    const onUpdated = () => {
      void refreshInboxSummary();
    };
    const onAshistaUpdated = () => {
      void refreshAshistaInboxSummary();
    };
    window.addEventListener('mst_inbox_counts_updated', onUpdated);
    window.addEventListener('ashista_inbox_counts_updated', onAshistaUpdated);
    return () => {
      window.removeEventListener('mst_inbox_counts_updated', onUpdated);
      window.removeEventListener('ashista_inbox_counts_updated', onAshistaUpdated);
    };
  }, [user?.id, workspaceReady]);

  useVisiblePolling(refreshInboxSummary, 45_000, Boolean(user && workspaceReady));
  useVisiblePolling(refreshAshistaInboxSummary, 45_000, Boolean(user && workspaceReady));

  const workspaceSyncEnabledRef = useRef(false);

  // 保存コーディネーターのステータス変化とマージイベントを監視
  useEffect(() => {
    const unsubscribe = workspaceSaveCoordinator.addListener({
      onStatusChange: (status, errorMessage, errorCount) => {
        setWorkspaceSyncStatus(status);
        if (errorMessage !== undefined) {
          setWorkspaceSaveError(errorMessage);
        }
        if (status === 'saved' || status === 'loading') {
          setWorkspaceSyncErrorCount(0);
          if (status === 'saved') {
            setLastSuccessfulSyncAt(Date.now());
          }
        } else if (status === 'error') {
          setWorkspaceSyncErrorCount(Math.max(1, errorCount ?? 1));
        }
        // 指摘2: 競合発生時は自動同期フラグを停止
        if (status === 'conflict') {
          workspaceSyncEnabledRef.current = false;
        }
      },
      onMergedData: (mergedData, savingData) => {
        // 指摘1: 保存中のローカル編集を優先維持しながら最新マージ結果を反映
        console.info('[App] Synchronizing React states with 3-way merged workspace data (preserving active edits)');
        setProducts((current) => mergeCollectionPreservingUserEdits(current, savingData.products || [], mergedData.products || []));
        setContracts((current) => mergeCollectionPreservingUserEdits(current, savingData.contracts || [], mergedData.contracts || []));
        setInvoices((current) => mergeCollectionPreservingUserEdits(current, savingData.invoices || [], mergedData.invoices || []));
        setTools((current) => mergeCollectionPreservingUserEdits(current, savingData.tools || [], mergedData.tools || []));
        setCustomLists((current) => mergeCollectionPreservingUserEdits(current, savingData.customLists || [], mergedData.customLists || []));
        setMarketingScenarios((current) => {
          const next = deduplicateMarketingScenarios(
            mergeCollectionPreservingUserEdits(current, savingData.marketingScenarios || [], mergedData.marketingScenarios || [])
          );
          saveMarketingScenarios(next);
          return next;
        });
      },
    });
    return unsubscribe;
  }, []);

  // MST Modals
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isRlsOpen, setIsRlsOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateTable, setQuickCreateTable] = useState<TableKey>('deals');

  // AI President States
  const [characters, setCharacters] = useState<CharacterConfig[]>(() => loadCharacters());
  const [activeCharacterId, setActiveCharacterId] = useState<string>(() =>
    loadActiveCharacterId(characters)
  );
  const [userProfile, setUserProfile] = useState<UserProfile>(() => loadUserProfile());
  const [topGoal, setTopGoal] = useState<string>(() => loadTopGoal());
  const [projects, setProjects] = useState<Project[]>(() => loadProjects());
  const [tasks, setTasks] = useState<TaskItem[]>(() => deduplicateWorkspaceTasks(loadTasks()));
  const tasksRef = useRef<TaskItem[]>(tasks);
  tasksRef.current = tasks;
  const [approvals, setApprovals] = useState<ApprovalItem[]>(() => loadApprovals());
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>(() => loadActivityLogs());
  const [pricingRates, setPricingRates] = useState<ModelPricingRate[]>(() => loadPricingRates());
  const [tokenUsageRecords, setTokenUsageRecords] = useState<TokenUsageRecord[]>(() =>
    loadTokenUsageRecords()
  );
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeItem[]>(() => loadKnowledgeItems());
  const [selectedKnowledgeItemId, setSelectedKnowledgeItemId] = useState<string | null>(null);
  const [workModeHistories, setWorkModeHistories] = useState<Record<string, ChatMessage[]>>({});
  const [activeWorkModeId, setActiveWorkModeId] = useState<AIWorkModeId>('president');

  // Chat States: role and character each have an independent history.
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const current = loadChatHistory(`${activeCharacterId}:president`);
    return current.length ? current : loadChatHistory(activeCharacterId);
  });
  const [isStreaming, setIsStreaming] = useState(false);
  const activeAbortController = useRef<AbortController | null>(null);
  const taskExecutionInProgress = useRef(false);
  const autoRunTaskIdsRef = useRef<Set<string>>(new Set());
  const [autoRunQueueRevision, setAutoRunQueueRevision] = useState(0);

  // AI President Modals
  const [isPricingModalOpen, setIsPricingModalOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isCharacterEditorOpen, setIsCharacterEditorOpen] = useState(false);
  // 編集対象は「チャットで選択中のAI」とは独立させる（編集ボタンでチャットが切り替わらないようにする）
  const [editingCharacterId, setEditingCharacterId] = useState<string | null>(null);
  const [aiModelSettings, setAiModelSettings] = useState<AIModelSettings>(() => loadAIModelSettings());
  const [editingRoleId, setEditingRoleId] = useState<AIWorkModeId | null>(null);
  const [isModelSettingsOpen, setIsModelSettingsOpen] = useState(false);
  const { providers: providerStatuses } = useProviderStatus();
  const [isQuickDrawerOpen, setIsQuickDrawerOpen] = useState(false);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [activePlanForModal, setActivePlanForModal] = useState<ProposedPlan | null>(null);
  const [selectedProjectIdForTasks, setSelectedProjectIdForTasks] = useState<string | null>(null);
  const [selectedTaskWorkspaceSection, setSelectedTaskWorkspaceSection] = useState<'tasks' | 'approvals' | 'logs'>(
    initialRoute.tab === 'ai_approvals' ? 'approvals' : 'tasks'
  );

  useEffect(() => {
    if (!user) return;
    const handleGlobalShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, [user]);

  const openModalWithHistory = (modalKey: AppModalKey) => {
    if (modalKey === 'config') setIsConfigOpen(true);
    else if (modalKey === 'rls') setIsRlsOpen(true);
    else if (modalKey === 'quick_create') setQuickCreateOpen(true);
    else if (modalKey === 'character_editor') setIsCharacterEditorOpen(true);
    else if (modalKey === 'model_settings') setIsModelSettingsOpen(true);
    else if (modalKey === 'profile') setIsProfileModalOpen(true);
    else if (modalKey === 'pricing') setIsPricingModalOpen(true);
    else if (modalKey === 'backup') setIsBackupModalOpen(true);
    else if (modalKey === 'quick_drawer') setIsQuickDrawerOpen(true);

    if (!isPopStateRef.current && typeof window !== 'undefined') {
      const nextState: AppHistoryState = {
        mst: true,
        tab: currentTab,
        acquisitionTargetTab,
        inboxTargetChannel,
        customerWorkspaceContext,
        modal: modalKey,
      };
      window.history.pushState(nextState, '', window.location.href);
    }
  };

  const closeModalWithHistory = (modalKey: AppModalKey) => {
    if (typeof window !== 'undefined') {
      const cur = window.history.state as AppHistoryState | null;
      if (cur?.mst && cur.modal === modalKey) {
        window.history.back();
        return;
      }
    }
    if (modalKey === 'config') setIsConfigOpen(false);
    else if (modalKey === 'rls') setIsRlsOpen(false);
    else if (modalKey === 'quick_create') setQuickCreateOpen(false);
    else if (modalKey === 'character_editor') {
      setIsCharacterEditorOpen(false);
      setEditingCharacterId(null);
    }
    else if (modalKey === 'model_settings') setIsModelSettingsOpen(false);
    else if (modalKey === 'profile') setIsProfileModalOpen(false);
    else if (modalKey === 'pricing') setIsPricingModalOpen(false);
    else if (modalKey === 'backup') setIsBackupModalOpen(false);
    else if (modalKey === 'quick_drawer') setIsQuickDrawerOpen(false);
    else if (modalKey === 'plan') setActivePlanForModal(null);
    else if (modalKey === 'role_editor') setEditingRoleId(null);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const initialState: AppHistoryState = {
      mst: true,
      tab: initialRoute.tab,
      acquisitionTargetTab: initialRoute.acquisitionTargetTab,
      ownMediaSubTab: initialRoute.ownMediaSubTab,
      seoSubMode: initialRoute.seoSubMode,
      inboxTargetChannel: initialRoute.inboxTargetChannel,
      customerWorkspaceContext: initialRoute.customerWorkspaceContext,
      modal: null,
    };
    const existingState = window.history.state as AppHistoryState | null;
    const syncedUrl = buildWorkspaceUrl(window.location.href, {
      tab: initialRoute.tab,
      acquisitionTargetTab: initialRoute.acquisitionTargetTab,
      ownMediaSubTab: initialRoute.ownMediaSubTab,
      seoSubMode: initialRoute.seoSubMode,
    });
    if (!existingState?.mst || normalizeWorkspaceTab(existingState.tab) !== initialRoute.tab) {
      window.history.replaceState(initialState, '', syncedUrl);
    } else if (syncedUrl !== window.location.href) {
      window.history.replaceState(
        {
          ...existingState,
          tab: initialRoute.tab,
          acquisitionTargetTab: initialRoute.acquisitionTargetTab,
          ownMediaSubTab: initialRoute.ownMediaSubTab,
          seoSubMode: initialRoute.seoSubMode,
        },
        '',
        syncedUrl,
      );
    }
    persistWorkspaceRoute(initialRoute);

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as AppHistoryState | undefined;
      if (!state || !state.mst) {
        return;
      }
      isPopStateRef.current = true;

      const resolvedTab = normalizeWorkspaceTab(state.tab) || 'mst_dashboard';
      setCurrentTab(resolvedTab);
      if (state.acquisitionTargetTab !== undefined) {
        setAcquisitionTargetTab(state.acquisitionTargetTab);
        try {
          if (state.acquisitionTargetTab) {
            localStorage.setItem('ai_acquisition_active_tab', state.acquisitionTargetTab);
          }
        } catch {}
      }
      if (state.ownMediaSubTab !== undefined) {
        setOwnMediaSubTab(state.ownMediaSubTab);
      }
      if (state.seoSubMode !== undefined) {
        setSeoSubMode(state.seoSubMode);
      }
      if (state.inboxTargetChannel !== undefined) {
        setInboxTargetChannel(state.inboxTargetChannel);
        try {
          if (state.inboxTargetChannel) {
            localStorage.setItem('unified_inbox_active_channel', state.inboxTargetChannel);
          }
        } catch {}
      }
      setCustomerWorkspaceContext(state.customerWorkspaceContext);
      persistWorkspaceRoute({
        tab: resolvedTab,
        acquisitionTargetTab: state.acquisitionTargetTab,
        ownMediaSubTab: state.ownMediaSubTab,
        seoSubMode: state.seoSubMode,
        inboxTargetChannel: state.inboxTargetChannel,
        customerWorkspaceContext: state.customerWorkspaceContext,
      });

      setIsConfigOpen(state.modal === 'config');
      setIsRlsOpen(state.modal === 'rls');
      setQuickCreateOpen(state.modal === 'quick_create');
      setIsCharacterEditorOpen(state.modal === 'character_editor');
      setIsModelSettingsOpen(state.modal === 'model_settings');
      setIsProfileModalOpen(state.modal === 'profile');
      setIsPricingModalOpen(state.modal === 'pricing');
      setIsBackupModalOpen(state.modal === 'backup');
      setIsQuickDrawerOpen(state.modal === 'quick_drawer');
      if (state.modal !== 'plan') {
        setActivePlanForModal(null);
      }
      if (state.modal !== 'role_editor') {
        setEditingRoleId(null);
      }

      setTimeout(() => {
        isPopStateRef.current = false;
      }, 50);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for 全体検索
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Keep persisted route & history.state synchronized with current tab/context at all times
  useEffect(() => {
    persistWorkspaceRoute({
      tab: currentTab,
      acquisitionTargetTab,
      ownMediaSubTab,
      seoSubMode,
      inboxTargetChannel,
      customerWorkspaceContext,
    });
    if (typeof window === 'undefined' || isPopStateRef.current) return;
    const cur = window.history.state as AppHistoryState | null;
    if (cur?.mst && !cur.modal) {
      const nextUrl = buildWorkspaceUrl(window.location.href, {
        tab: currentTab,
        acquisitionTargetTab,
        ownMediaSubTab,
        seoSubMode,
      });
      if (
        cur.tab !== currentTab ||
        cur.acquisitionTargetTab !== acquisitionTargetTab ||
        cur.ownMediaSubTab !== ownMediaSubTab ||
        cur.seoSubMode !== seoSubMode ||
        nextUrl !== window.location.href
      ) {
        window.history.replaceState(
          {
            ...cur,
            tab: currentTab,
            acquisitionTargetTab,
            ownMediaSubTab,
            seoSubMode,
            inboxTargetChannel,
            customerWorkspaceContext,
          },
          '',
          nextUrl
        );
      }
    }
  }, [currentTab, acquisitionTargetTab, ownMediaSubTab, seoSubMode, inboxTargetChannel, customerWorkspaceContext]);

  // Matrix & Product States
  const [products, setProducts] = useState<ManagedProduct[]>(() => matrixService.loadProducts());
  const [contracts, setContracts] = useState<ManagedContract[]>(() => matrixService.loadContracts());
  const [invoices, setInvoices] = useState<ManagedInvoice[]>(() => matrixService.loadInvoices());
  const [tools, setTools] = useState<ManagedToolAsset[]>(() => matrixService.loadTools());
  const [customLists, setCustomLists] = useState<CustomListDefinition[]>(() => matrixService.loadCustomLists());
  const [automations, setAutomations] = useState<AutomationRule[]>(() => matrixService.loadAutomations());
  const automationSubmissionHandlerRef = useRef<(event: DiagnosisSubmissionAutomationEvent) => boolean>(() => false);
  const hasCustomDiagnosisAutomationRef = useRef(false);
  const processedDiagnosisSubmissionIdsRef = useRef<Set<string>>(new Set());
  const [marketingScenarios, setMarketingScenarios] = useState<MarketingScenario[]>(() => loadMarketingScenarios());

  // AI社長とMatrixのデータをユーザー単位でSupabaseに同期し、初回は既存LocalStorageを移行する。
  useEffect(() => {
    let cancelled = false;
    // 指摘4対応: ユーザー切替・ログアウト時にコーディネーターを完全リセット
    workspaceSaveCoordinator.reset();
    workspaceSyncEnabledRef.current = false;
    setWorkspaceReady(false);
    setWorkspaceSyncStatus('loading');
    setWorkspaceSaveError('');

    if (!user) {
      return () => {
        cancelled = true;
        workspaceSaveCoordinator.reset();
      };
    }

    loadOrMigrateWorkspaceData(user.id)
      .then((data) => {
        if (cancelled) return;
        setTopGoal(data.topGoal);
        setCharacters(data.characters);
        const nextActiveCharacterId = data.characters.some((character) => character.id === data.activeCharacterId)
          ? data.activeCharacterId
          : data.characters[0]?.id || activeCharacterId;
        setActiveCharacterId(nextActiveCharacterId);
        setUserProfile(data.userProfile);
        setAiModelSettings(data.aiModelSettings);
        setProjects(data.projects);
        setTasks(deduplicateWorkspaceTasks(data.tasks || []));
        setApprovals(data.approvals);
        setActivityLogs(data.activityLogs);
        setPricingRates(data.pricingRates);
        setTokenUsageRecords(data.tokenUsage);
        setProducts(data.products);
        setContracts(data.contracts);
        setInvoices(data.invoices);
        setTools(data.tools);
        setCustomLists(data.customLists);
        setAutomations(matrixService.normalizeAutomationRules(data.automations));
        setMarketingScenarios(data.marketingScenarios || []);
        setKnowledgeItems(data.knowledgeItems || []);
        setWorkModeHistories(data.workModeHistories || {});
        const initialChatKey = `${nextActiveCharacterId}:${activeWorkModeId}`;
        const savedChat = data.workModeHistories?.[initialChatKey] || loadChatHistory(initialChatKey);
        setMessages(savedChat.length ? savedChat : activeWorkModeId === 'president' ? loadChatHistory(nextActiveCharacterId) : []);
        workspaceSaveCoordinator.setInitialSavedSnapshot(data);
        workspaceSyncEnabledRef.current = true;
        setWorkspaceSyncStatus('saved');
        setLastSuccessfulSyncAt(Date.now());
        setWorkspaceReady(true);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('Workspace cloud load failed:', error);
        workspaceSyncEnabledRef.current = false;
        if (isWorkspaceConflictError(error)) {
          workspaceSaveCoordinator.haltOnConflict('他の端末で更新されました。再読み込みしてください');
          setWorkspaceSyncStatus('conflict');
          setWorkspaceSaveError('他の端末で更新されました。再読み込みしてください');
        } else {
          const errorMessage = (error as { message?: string })?.message || '';
          setWorkspaceSyncStatus('error');
          setWorkspaceSaveError(errorMessage
            ? `クラウド同期に失敗しました: ${errorMessage}`
            : 'クラウド同期に失敗しました。接続設定と mst_workspace_state テーブルのマイグレーションを確認してください。');
        }
        setWorkspaceReady(true);
      });

    return () => {
      cancelled = true;
      workspaceSaveCoordinator.reset();
    };
  }, [user?.id]);

  const hydrateWorkspaceState = (data: WorkspaceData) => {
    setTopGoal(data.topGoal);
    setCharacters(data.characters);
    const nextActiveCharacterId = data.characters.some((character) => character.id === data.activeCharacterId)
      ? data.activeCharacterId
      : data.characters[0]?.id || activeCharacterId;
    setActiveCharacterId(nextActiveCharacterId);
    setUserProfile(data.userProfile);
    setAiModelSettings(data.aiModelSettings);
    setProjects(data.projects);
    setTasks(deduplicateWorkspaceTasks(data.tasks || []));
    setApprovals(data.approvals);
    setActivityLogs(data.activityLogs);
    setPricingRates(data.pricingRates);
    setTokenUsageRecords(data.tokenUsage);
    setProducts(data.products);
    setContracts(data.contracts);
    setInvoices(data.invoices);
    setTools(data.tools);
    setCustomLists(data.customLists);
    setAutomations(matrixService.normalizeAutomationRules(data.automations));
    setMarketingScenarios(data.marketingScenarios || []);
    setKnowledgeItems(data.knowledgeItems || []);
    setWorkModeHistories(data.workModeHistories || {});
    workspaceSaveCoordinator.setInitialSavedSnapshot(data);
    workspaceSyncEnabledRef.current = true;
    setWorkspaceSyncStatus('saved');
    setLastSuccessfulSyncAt(Date.now());
    setWorkspaceSaveError('');
    setWorkspaceSyncErrorCount(0);
    setWorkspaceReady(true);
  };

  const applyWorkspaceLoadError = (error: unknown, logPrefix: string) => {
    console.error(logPrefix, error);
    workspaceSyncEnabledRef.current = false;
    if (isWorkspaceConflictError(error)) {
      workspaceSaveCoordinator.haltOnConflict('他の端末で更新されました。再読み込みしてください');
      setWorkspaceSyncStatus('conflict');
      setWorkspaceSaveError('他の端末で更新されました。再読み込みしてください');
    } else {
      const errObj = error as { message?: string; details?: string; code?: string } | null;
      const detailParts = [errObj?.code ? `[${errObj.code}]` : '', errObj?.message || '', errObj?.details || '']
        .filter(Boolean)
        .join(' ');
      setWorkspaceSyncStatus('error');
      setWorkspaceSyncErrorCount((prev) => prev + 1);
      setWorkspaceSaveError(
        detailParts
          ? `クラウド同期に失敗しました: ${detailParts}`
          : 'クラウド同期に失敗しました。接続設定とデータベースのマイグレーション状態をご確認ください。'
      );
    }
    setWorkspaceReady(true);
  };

  const handleRetrySync = () => {
    if (!user || isSyncRecovering) return;
    setIsSyncRecovering(true);
    setWorkspaceSyncStatus('loading');
    setWorkspaceSaveError('');
    loadOrMigrateWorkspaceData(user.id)
      .then((data) => {
        hydrateWorkspaceState(data);
        setIsSyncErrorModalOpen(false);
        showToast('クラウド同期を復旧しました。', 'success');
      })
      .catch((error) => {
        applyWorkspaceLoadError(error, 'Retry workspace cloud load failed:');
      })
      .finally(() => {
        setIsSyncRecovering(false);
      });
  };

  const handleForceReloadFromCloud = () => {
    if (!user || isSyncRecovering) return;
    setIsSyncRecovering(true);
    setWorkspaceSyncStatus('loading');
    setWorkspaceSaveError('');
    reloadWorkspaceFromCloudPurely(user.id)
      .then((data) => {
        hydrateWorkspaceState(data);
        setIsSyncErrorModalOpen(false);
        showToast('クラウドの最新データでローカルキャッシュを再同期しました。', 'success');
      })
      .catch((error) => {
        applyWorkspaceLoadError(error, 'Force cloud reload failed:');
      })
      .finally(() => {
        setIsSyncRecovering(false);
      });
  };

  // テーブル管理・パイプラインからの削除（契約・請求の連動削除やダミーデータ整理）をローカルキャッシュ・React状態へ即座に同期する
  useEffect(() => {
    const handleCrmDataChanged = (event: Event) => {
      const detail = (event as CustomEvent<{
        tableKey?: string;
        deletedContractIds?: string[];
        deletedInvoiceIds?: string[];
        clearedAllOps?: boolean;
      }>).detail || {};

      const deletedContractSet = new Set((detail.deletedContractIds || []).map(String));
      const deletedInvoiceSet = new Set((detail.deletedInvoiceIds || []).map(String));

      if (deletedContractSet.size > 0) {
        const currentContracts = matrixService.loadContracts();
        currentContracts.forEach((c) => {
          if (deletedContractSet.has(c.id)) {
            try {
              matrixService.deleteContract(c.id);
            } catch {
              // ignore if activeMatrixUserId is not yet set
            }
          }
        });
        const nextContracts = matrixService.loadContracts().filter((c) => !deletedContractSet.has(c.id));
        matrixService.saveContracts(nextContracts);
        setContracts(nextContracts);
      }

      if (deletedInvoiceSet.size > 0) {
        const currentInvoices = matrixService.loadInvoices();
        currentInvoices.forEach((inv) => {
          if (deletedInvoiceSet.has(inv.id)) {
            try {
              matrixService.deleteInvoice(inv.id);
            } catch {
              // ignore if activeMatrixUserId is not yet set
            }
          }
        });
        const nextInvoices = matrixService.loadInvoices().filter((inv) => !deletedInvoiceSet.has(inv.id));
        matrixService.saveInvoices(nextInvoices);
        setInvoices(nextInvoices);
      }

      if (detail.clearedAllOps) {
        const supabase = getSupabase();
        if (supabase) {
          void Promise.all([
            supabase.from('customer_contracts').select('id,legacy_id'),
            supabase.from('customer_invoices').select('id,legacy_id'),
          ]).then(([cRes, iRes]) => {
            if (!cRes.error && Array.isArray(cRes.data)) {
              const aliveContractIds = new Set<string>();
              cRes.data.forEach((r: any) => {
                if (r.id) aliveContractIds.add(String(r.id));
                if (r.legacy_id) aliveContractIds.add(String(r.legacy_id));
              });
              const current = matrixService.loadContracts();
              current.forEach((c) => {
                if (!aliveContractIds.has(c.id)) {
                  try { matrixService.deleteContract(c.id); } catch {}
                }
              });
              const filtered = matrixService.loadContracts().filter((c) => aliveContractIds.has(c.id));
              matrixService.saveContracts(filtered);
              setContracts(filtered);
            }
            if (!iRes.error && Array.isArray(iRes.data)) {
              const aliveInvoiceIds = new Set<string>();
              iRes.data.forEach((r: any) => {
                if (r.id) aliveInvoiceIds.add(String(r.id));
                if (r.legacy_id) aliveInvoiceIds.add(String(r.legacy_id));
              });
              const current = matrixService.loadInvoices();
              current.forEach((inv) => {
                if (!aliveInvoiceIds.has(inv.id)) {
                  try { matrixService.deleteInvoice(inv.id); } catch {}
                }
              });
              const filtered = matrixService.loadInvoices().filter((inv) => aliveInvoiceIds.has(inv.id));
              matrixService.saveInvoices(filtered);
              setInvoices(filtered);
            }
          });
        }
      }
    };

    window.addEventListener('mst:crm-data-changed', handleCrmDataChanged);
    return () => window.removeEventListener('mst:crm-data-changed', handleCrmDataChanged);
  }, []);

  // 保存最適化：タイマーが発火するまで巨大オブジェクト構築・JSON.stringifyを行わない
  useEffect(() => {
    if (!user || !workspaceReady || !workspaceSyncEnabledRef.current) return;

    workspaceSaveCoordinator.requestDebouncedSave(
      user.id,
      () => ({
        topGoal,
        characters,
        activeCharacterId,
        userProfile,
        aiModelSettings,
        projects,
        tasks,
        approvals,
        activityLogs,
        pricingRates,
        tokenUsage: tokenUsageRecords,
        products,
        contracts,
        invoices,
        tools,
        customLists,
        automations,
        marketingScenarios,
        workModeHistories,
        knowledgeItems,
      }),
      700
    );

    // 指摘4: アンマウント時・依存変更時にタイマークリーンアップ
    return () => {
      workspaceSaveCoordinator.cancelDebounce();
    };
  }, [
    user?.id,
    workspaceReady,
    topGoal,
    characters,
    activeCharacterId,
    userProfile,
    aiModelSettings,
    projects,
    tasks,
    approvals,
    activityLogs,
    pricingRates,
    tokenUsageRecords,
    products,
    contracts,
    invoices,
    tools,
    customLists,
    automations,
    marketingScenarios,
    workModeHistories,
    knowledgeItems,
  ]);

  useEffect(() => {
    if (!user || !workspaceReady) return;
    const flush = () => {
      workspaceSaveCoordinator.flushPendingDebounce();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.id, workspaceReady]);

  const handleUpdateMarketingScenarios = (nextScenarios: MarketingScenario[]) => {
    const deduped = deduplicateMarketingScenarios(nextScenarios);
    setMarketingScenarios(deduped);
    saveMarketingScenarios(deduped);
  };

  // アプリ起動・シナリオ更新時にバックエンド参照先(marketing_automation_scenarios)を同期し、マーケティングタブ未訪問でもHPフォームから即座に待機ジョブを生成できるようにする
  useEffect(() => {
    if (!workspaceReady || !user || marketingScenarios.length === 0) return;
    let cancelled = false;
    const syncScenariosToRuntime = async () => {
      const db = getSupabase();
      if (!db) return;
      const nowIso = new Date().toISOString();
      const rows = marketingScenarios.map((scenario) => ({
        owner_id: user.id,
        scenario_id: scenario.id,
        config: scenario,
        updated_at: nowIso,
      }));
      const { error } = await db
        .from('marketing_automation_scenarios')
        .upsert(rows, { onConflict: 'owner_id,scenario_id' });
      if (error || cancelled) return;

      const { data: saved, error: loadErr } = await db
        .from('marketing_automation_scenarios')
        .select('scenario_id')
        .eq('owner_id', user.id);
      if (loadErr || cancelled) return;
      const keep = new Set(marketingScenarios.map((s) => s.id));
      const stale = (saved || []).map((r: any) => r.scenario_id).filter((id: string) => !keep.has(id));
      if (stale.length > 0) {
        await db
          .from('marketing_automation_scenarios')
          .delete()
          .eq('owner_id', user.id)
          .in('scenario_id', stale);
      }
    };
    void syncScenariosToRuntime();
    return () => {
      cancelled = true;
    };
  }, [workspaceReady, user?.id, marketingScenarios]);

  // Active character
  const activeCharacter =
    characters.find((c) => c.id === activeCharacterId) || characters[0] || PRESET_CHARACTERS[0];
  const presidentCharacter =
    characters.find((c) => c.id === 'preset-ceo') || PRESET_CHARACTERS[0];
  const pageAssistantMode = resolveWorkMode(
    AI_WORK_MODES.find((mode) => mode.id === getPageAssistantProfile(currentTab).mode) || AI_WORK_MODES[0],
    aiModelSettings.roleOverrides,
  );
  // 標準のAI社長を選んでいるときは、役割設定で変更した名前・絵文字を画面表示に反映する
  const presidentOverride = aiModelSettings.roleOverrides.president;
  const chatCharacter =
    activeWorkModeId === 'president' && activeCharacter.id === 'preset-ceo' && presidentOverride
      ? {
          ...activeCharacter,
          name: presidentOverride.name ?? activeCharacter.name,
          avatarEmoji: presidentOverride.avatarEmoji ?? activeCharacter.avatarEmoji,
        }
      : activeCharacter;
  const editingCharacter = editingCharacterId ? characters.find((c) => c.id === editingCharacterId) : undefined;

  const warnIfCloudSyncPaused = () => {
    if (user && workspaceReady && (!workspaceSyncEnabledRef.current || workspaceSaveCoordinator.isStopped())) {
      showToast('クラウド同期が一時停止中のため、変更はこの端末にのみ保存されました。ヘッダーの「同期エラー」から再同期してください。', 'error');
    }
  };

  const updateAiModelSettings = (next: AIModelSettings) => {
    setAiModelSettings(next);
    saveAIModelSettings(next);
    warnIfCloudSyncPaused();
  };

  const handleSaveRoleOverride = (roleId: AIWorkModeId, override: RoleAIOverride | null) => {
    const roleOverrides = { ...aiModelSettings.roleOverrides };
    if (override && Object.keys(override).length > 0) roleOverrides[roleId] = override;
    else delete roleOverrides[roleId];
    updateAiModelSettings({ ...aiModelSettings, roleOverrides });
    setEditingRoleId(null);
  };

  /** 今のチャットで使う「役割の上書き設定」と「モデル設定」を決める */
  const resolveChatRuntime = (workModeId: AIWorkModeId, character: CharacterConfig = activeCharacter): { roleOverride?: RoleAIOverride; modelSetting: AIModelSetting } => {
    const { roleOverrides, defaultSetting } = aiModelSettings;
    // AI社長モードは、標準のAI社長(preset-ceo)のときだけ役割設定を適用し、登録済みAIには適用しない
    const usesRoleSettings = workModeId !== 'president' || character.id === 'preset-ceo';
    if (usesRoleSettings) {
      const roleOverride = roleOverrides[workModeId];
      return { roleOverride, modelSetting: roleOverride?.modelSetting ?? defaultSetting };
    }
    return { modelSetting: character.modelSetting ?? defaultSetting };
  };

  useEffect(() => {
    const key = `${activeCharacter.id}:${activeWorkModeId}`;
    saveChatHistory(key, messages);
    if (isStreaming) return;
    setWorkModeHistories((current) =>
      current[key] === messages ? current : { ...current, [key]: messages.slice(-100) }
    );
  }, [activeCharacter.id, activeWorkModeId, messages, isStreaming]);

  const handleSelectWorkMode = (id: AIWorkModeId) => {
    setActiveWorkModeId(id);
    const key = `${activeCharacter.id}:${id}`;
    setMessages(workModeHistories[key] || loadChatHistory(key));
  };

  const handleSaveKnowledgeItem = (item: KnowledgeItem) => {
    const exists = knowledgeItems.some((current) => current.id === item.id);
    const next = exists
      ? knowledgeItems.map((current) => current.id === item.id ? item : current)
      : [item, ...knowledgeItems];
    setKnowledgeItems(next);
    saveKnowledgeItems(next);

    // アドネスAI方式: バックグラウンドでセマンティックRAG用ベクトル埋め込み（text-embedding-004）を生成
    if (!item.embedding && item.content) {
      void (async () => {
        try {
          const sample = `${item.title}\n${(item.tags || []).join(' ')}\n${item.content.slice(0, 1000)}`;
          const authHeaders = await getAuthHeaders();
          const res = await fetch('/api/knowledge/embed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ text: sample }),
          });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.embedding)) {
              setKnowledgeItems((curr) => {
                const updated = curr.map((k) => k.id === item.id ? { ...k, embedding: data.embedding } : k);
                saveKnowledgeItems(updated);
                return updated;
              });
            }
          }
        } catch {
          // ignore embedding precomputation errors
        }
      })();
    }
  };

  const handleDeleteKnowledgeItem = (id: string) => {
    void (async () => {
      const target = knowledgeItems.find((item) => item.id === id);
      try {
        await Promise.all((target?.attachments || []).map((attachment) => deleteWorkspaceAttachment(attachment)));
      } catch (error) {
        console.error('Knowledge attachment cleanup failed:', error);
        showToast(error instanceof Error ? error.message : '添付ファイルを削除できませんでした。', 'error');
        return;
      }
      const next = knowledgeItems.filter((item) => item.id !== id);
      setKnowledgeItems(next);
      saveKnowledgeItems(next);
    })();
  };

  const handleSyncOfficialKnowledge = () => {
    const { items: next, addedCount, updatedCount } = upsertOfficialDefaultKnowledge(knowledgeItems);
    if (addedCount > 0 || updatedCount > 0) {
      setKnowledgeItems(next);
      saveKnowledgeItems(next);
      warnIfCloudSyncPaused();
    }
    return { addedCount, updatedCount };
  };

  const handleUploadKnowledgeAttachment = (itemId: string, file: File): Promise<KnowledgeAttachment> => {
    if (!user?.id) return Promise.reject(new Error('ログイン状態を確認してください。'));
    return uploadWorkspaceAttachment(user.id, itemId, file);
  };

  const handleDownloadKnowledgeAttachment = (attachment: KnowledgeAttachment): Promise<Blob> =>
    downloadWorkspaceAttachment(attachment);

  const handleRemoveKnowledgeAttachment = (attachment: KnowledgeAttachment): Promise<void> =>
    deleteWorkspaceAttachment(attachment);

  const handleUploadTaskAttachment = (taskId: string, file: File): Promise<WorkspaceAttachment> => {
    if (!user?.id) return Promise.reject(new Error('ログイン状態を確認してください。'));
    return uploadWorkspaceAttachment(user.id, taskId, file);
  };

  const handleDownloadTaskAttachment = (attachment: WorkspaceAttachment): Promise<Blob> =>
    downloadWorkspaceAttachment(attachment);

  const handleRemoveTaskAttachment = (attachment: WorkspaceAttachment): Promise<void> =>
    deleteWorkspaceAttachment(attachment);

  // Quick Create Handler for MST
  const handleOpenCreate = (table: TableKey) => {
    setQuickCreateTable(table);
    openModalWithHistory('quick_create');
  };

  // --- Character Switching & Saving ---
  const handleSelectCharacter = (id: string) => {
    setActiveCharacterId(id);
    saveActiveCharacterId(id);
    const history = loadChatHistory(`${id}:${activeWorkModeId}`);
    setMessages(history.length ? history : activeWorkModeId === 'president' ? loadChatHistory(id) : []);
  };

  const handleSelectChatCharacter = (id: string) => {
    setActiveCharacterId(id);
    saveActiveCharacterId(id);
    setActiveWorkModeId('president');
    const history = loadChatHistory(`${id}:president`);
    setMessages(history.length ? history : loadChatHistory(id));
  };

  const handleUpdateCharacters = (newChars: CharacterConfig[]) => {
    setCharacters(newChars);
    saveCharacters(newChars);
    warnIfCloudSyncPaused();
  };

  const closeCharacterEditor = () => {
    setIsCharacterEditorOpen(false);
    setEditingCharacterId(null);
  };

  const handleSaveCharacter = (updated: CharacterConfig) => {
    const exists = characters.some((c) => c.id === updated.id);
    const updatedList = exists
      ? characters.map((c) => (c.id === updated.id ? updated : c))
      : [updated, ...characters];
    handleUpdateCharacters(updatedList);
    closeCharacterEditor();
  };

  const handleCreateNewCharacter = () => {
    const newChar: CharacterConfig = {
      id: `custom-${Date.now()}`,
      name: '新しい専門AI',
      role: '専属スペシャリスト',
      tagline: '特定の業務や相談に特化したカスタムAIパートナー',
      avatarEmoji: '🤖',
      avatarColor: 'indigo',
      personality: '誠実で専門性が高く、担当タスクを着実にアシストします。',
      tone: '丁寧で親しみやすい口調。',
      firstPerson: '私',
      secondPerson: 'あなた',
      speechStyle: '〜ですね、〜でしょうか？',
      behaviorRules: [
        '結論から簡潔に伝える（前置きや重複説明を省き、要点を端的に整理する）',
        '常にユーザー目線で考える',
        '建設的で具体的な提案を行う',
      ],
      responseLength: 'medium',
      customInstructions: '',
      greetingMessage: 'こんにちは！お任せいただくタスクについて何でもご相談ください。',
      suggestedTopics: ['このタスクの進め方について相談したい', '成果物のレビューをお願いしたい'],
      createdAt: Date.now(),
    };
    handleUpdateCharacters([newChar, ...characters]);
    setActiveCharacterId(newChar.id);
    saveActiveCharacterId(newChar.id);
    setActiveWorkModeId('president');
    setMessages([]);
    setEditingCharacterId(newChar.id);
    setIsCharacterEditorOpen(true);
  };

  const handleDuplicateCharacter = (char: CharacterConfig) => {
    const copy: CharacterConfig = {
      ...char,
      id: `custom-copy-${Date.now()}`,
      name: `${char.name} (カスタム)`,
      createdAt: Date.now(),
    };
    handleUpdateCharacters([copy, ...characters]);
    setActiveCharacterId(copy.id);
    saveActiveCharacterId(copy.id);
    setMessages([]);
    setEditingCharacterId(copy.id);
    setIsCharacterEditorOpen(true);
  };

  const handleDeleteCharacter = (id: string) => {
    if (id === 'preset-ceo') {
      showToast('標準のAI社長は削除できません。', 'error');
      return;
    }
    if (!characters.some((character) => character.id === id)) return;
    const remaining = characters.filter((c) => c.id !== id);
    const filtered = remaining.length > 0
      ? remaining
      : [PRESET_CHARACTERS.find((character) => character.id === 'preset-ceo') || PRESET_CHARACTERS[0]];
    handleUpdateCharacters(filtered);
    if (editingCharacterId === id) closeCharacterEditor();
    if (activeCharacterId === id) {
      const nextId = filtered[0].id;
      setActiveCharacterId(nextId);
      saveActiveCharacterId(nextId);
      setMessages(loadChatHistory(`${nextId}:${activeWorkModeId}`));
    }
  };

  // --- Top Goal ---
  const handleUpdateTopGoal = (newGoal: string) => {
    setTopGoal(newGoal);
    saveTopGoal(newGoal);
    recordActivityLog('task_updated', `最優先目標が更新されました: 「${newGoal}」`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  // --- User Profile ---
  const handleUpdateUserProfile = (newProfile: UserProfile) => {
    setUserProfile(newProfile);
    saveUserProfile(newProfile);
  };

  // --- Token Usage Recording ---
  const handleRecordUsage = (params: {
    endpoint: 'chat' | 'generate-character' | 'extract-memory' | 'refine-prompt';
    endpointName: string;
    model?: string;
    provider?: AIProviderId;
    fallbackFrom?: string;
    usage: ApiUsageData;
  }) => {
    recordTokenUsage(params);
    setTokenUsageRecords(loadTokenUsageRecords());
  };

  const handleRunAssignedTask = async (task: TaskItem, options?: { signal?: AbortSignal }) => {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (taskExecutionInProgress.current) throw new Error('別の担当AIタスクを実行中です。完了後にもう一度お試しください。');
    taskExecutionInProgress.current = true;
    try {
    const requestedModeId = task.assignee.type === 'role_ai'
      ? (task.assignee.workModeId as AIWorkModeId) || 'president'
      : 'president';
    const workModeId: AIWorkModeId = AI_WORK_MODES.some((mode) => mode.id === requestedModeId) ? requestedModeId : 'president';
    const mode = getAIWorkMode(workModeId);
    const agentCharacter = task.assignee.type === 'custom_ai'
      ? characters.find((character) => character.id === task.assignee.id)
      : presidentCharacter;
    if (!agentCharacter) throw new Error('このタスクに割り当てられた登録済みAIが見つかりません。担当を選び直してください。');
    const runtime = resolveChatRuntime(workModeId, agentCharacter);
    const resolvedMode = resolveWorkMode(mode, aiModelSettings.roleOverrides);
    const latestRejection = approvals
      .filter((approval) => approval.taskId === task.id && approval.status === 'rejected')
      .sort((a, b) => (b.resolvedAt || b.createdAt) - (a.resolvedAt || a.createdAt))[0];
    const relatedRecordContext = await loadTaskRelatedContext(task);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const prompt = [
      `担当タスク: ${task.title}`,
      relatedRecordContext ? `関連する業務情報:\n${relatedRecordContext}` : '',
      latestRejection?.resolutionNote ? `前回のレビュー指摘（今回反映してください）: ${latestRejection.resolutionNote}` : '',
      task.description ? `目的・背景: ${task.description}` : '',
      task.completionCriteria ? `完了条件: ${task.completionCriteria}` : '',
      'このタスクの成果物を作成してください。まず与えられた情報だけで進め、不足する前提は明記してください。外部への送信・公開や本番変更は行わず、レビュー可能な草案・成果として提示してください。',
    ].filter(Boolean).join('\n');

    const businessSummaryContext = generateBusinessSummaryContext({
      products,
      contracts,
      invoices,
      tasks,
      approvals,
      topGoal,
      userProfile,
    });
    const knowledgeContext = await retrieveKnowledgeContext(
      knowledgeItems,
      `${task.title}\n${task.description}\n${task.completionCriteria}`,
      workModeId,
      task.assignee.type === 'custom_ai' ? 'custom' : workModeId === 'president' ? 'president' : 'role'
    );
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const authHeaders = await getAuthHeaders();
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      signal,
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        character: { ...agentCharacter, userProfile },
        workModeId,
        roleOverride: runtime.roleOverride,
        modelSetting: runtime.modelSetting,
        knowledgeContext,
        businessSummaryContext,
        stream: true,
        thinkingLevel: 'low',
      }),
    });
    const data = await readAiChatResponse(response);
    const result = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!result) throw new Error('担当AIから成果物を受け取れませんでした。');

    const usage = data?.usage && typeof data.usage === 'object'
      ? data.usage as ApiUsageData
      : { promptTokens: null, candidatesTokens: null, totalTokens: null, status: 'unacquired' as const };
    handleRecordUsage({
      endpoint: 'chat',
      endpointName: `タスク実行：${resolvedMode.label}`,
      model: data?.model,
      provider: isProviderId(data?.provider) ? data.provider : undefined,
      fallbackFrom: data?.fallbackFrom ? `${data.fallbackFrom.provider || ''}/${data.fallbackFrom.model || ''}` : undefined,
      usage,
    });

    const now = Date.now();
    const category: KnowledgeItem['category'] = workModeId === 'research' || workModeId === 'diagnosis'
      ? 'research'
      : workModeId === 'customer_product'
        ? 'customer'
        : workModeId === 'new_product' || workModeId === 'marketing_strategy'
          ? 'product'
          : 'deliverable';
    const draftArtifact: TaskDraftArtifact = {
      title: `成果物：${task.title}`,
      category,
      content: result,
      tags: ['AI作成', resolvedMode.label],
      createdAt: now,
      sourceRoleId: task.assignee.type === 'custom_ai' ? task.assignee.id : workModeId,
    };
    const sourceAutomationRule = task.sourceAutomationId
      ? automations.find((rule) => rule.id === task.sourceAutomationId)
      : undefined;
    const knowledgeAutoApprove = Boolean(aiModelSettings.knowledgeAutoApprove);
    const requiresArtifactApproval =
      !knowledgeAutoApprove && sourceAutomationRule?.approvalPolicy === 'always';
    let autoSavedKnowledge: KnowledgeItem | undefined;
    if (knowledgeAutoApprove) {
      const existingKnowledge = task.knowledgeItemId
        ? knowledgeItems.find((item) => item.id === task.knowledgeItemId)
        : knowledgeItems.find((item) => item.sourceTaskId === task.id);
      autoSavedKnowledge = {
        id: existingKnowledge?.id || `knowledge-task-${task.id}`,
        title: draftArtifact.title,
        category: draftArtifact.category,
        content: draftArtifact.content,
        tags: [...new Set([...(existingKnowledge?.tags || []), ...draftArtifact.tags])],
        createdAt: existingKnowledge?.createdAt || draftArtifact.createdAt,
        updatedAt: now,
        sourceTaskId: task.id,
        sourceRoleId: draftArtifact.sourceRoleId,
      };
      const nextKnowledge = existingKnowledge
        ? knowledgeItems.map((item) => (item.id === autoSavedKnowledge!.id ? autoSavedKnowledge! : item))
        : [autoSavedKnowledge, ...knowledgeItems];
      setKnowledgeItems(nextKnowledge);
      saveKnowledgeItems(nextKnowledge);
    }

    const updatedTask: TaskItem = {
      ...task,
      status: knowledgeAutoApprove
        ? 'completed'
        : requiresArtifactApproval
          ? 'pending_approval'
          : 'waiting',
      automationAutoRun: false,
      knowledgeItemId: autoSavedKnowledge?.id || task.knowledgeItemId,
      draftArtifact: knowledgeAutoApprove ? undefined : draftArtifact,
      resultNotes: knowledgeAutoApprove
        ? `${resolvedMode.name}の成果物を自動承認設定により承認待ちをスキップして社内ナレッジ「${autoSavedKnowledge?.title}」へ登録しました。`
        : requiresArtifactApproval
          ? `${resolvedMode.name}の成果物を確認してください。承認後にナレッジへ登録されます。`
          : `${resolvedMode.name}が成果物を作成しました。内容を確認し、問題なければ「完了にする」を押してください。`,
      updatedAt: now,
    };
    const nextTasks = tasks.map((item) => item.id === task.id ? updatedTask : item);
    setTasks(nextTasks);
    saveTasks(nextTasks);

    if (knowledgeAutoApprove && autoSavedKnowledge) {
      recordActivityLog(
        'task_status_changed',
        `${resolvedMode.name}の成果物を自動承認設定により社内ナレッジ「${autoSavedKnowledge.title}」へ登録しました（タスク「${task.title}」）`,
        resolvedMode.name,
      );
    } else if (requiresArtifactApproval) {
      const approval: ApprovalItem = {
        id: `appr-${now}`,
        taskId: task.id,
        taskTitle: task.title,
        actionTitle: `担当AIの成果物レビュー：${task.title}`,
        reason: `${resolvedMode.name}が成果物を作成しました。内容を確認し、承認後にナレッジへ登録します。`,
        status: 'pending',
        requestedBy: resolvedMode.name,
        reviewArtifact: draftArtifact,
        sourceAutomationId: task.sourceAutomationId,
        createdAt: now,
      };
      const nextApprovals = [approval, ...approvals];
      setApprovals(nextApprovals);
      saveApprovals(nextApprovals);
      recordActivityLog('approval_requested', sourceAutomationRule
        ? `自動化実行:「${sourceAutomationRule.name}」の成果物レビューが承認待ちです（タスク「${task.title}」）`
        : `タスク「${task.title}」のAI成果物レビューが承認待ちです`, resolvedMode.name);
    }
    recordActivityLog('task_updated', sourceAutomationRule
      ? `自動化実行:「${sourceAutomationRule.name}」が${resolvedMode.name}でタスク「${task.title}」の成果物を作成しました`
      : `${resolvedMode.name}がタスク「${task.title}」を実行し、成果物を保存しました`, resolvedMode.name);
    setActivityLogs(loadActivityLogs());
    } finally {
      taskExecutionInProgress.current = false;
    }
  };

  useEffect(() => {
    if (!user || !workspaceReady) return;
    const candidate = tasks.find((task) => {
      if (!task.sourceAutomationId || !task.automationAutoRun || !['waiting', 'in_progress'].includes(task.status)) return false;
      const rule = automations.find((item) => item.id === task.sourceAutomationId);
      if (!rule || rule.aiMode !== 'execute') return false;
      return task.status === 'in_progress' || rule.isEnabled;
    });
    if (!candidate || taskExecutionInProgress.current || autoRunTaskIdsRef.current.has(candidate.id)) return;

    const rule = automations.find((item) => item.id === candidate.sourceAutomationId);
    if (!rule) return;
    autoRunTaskIdsRef.current.add(candidate.id);
    const now = Date.now();
    const runningTask: TaskItem = {
      ...candidate,
      status: 'in_progress',
      resultNotes: '自動化ルールにより担当AIが処理中です。',
      updatedAt: now,
    };
    const nextTasks = tasks.map((task) => task.id === candidate.id ? runningTask : task);
    setTasks(nextTasks);
    saveTasks(nextTasks);
    recordActivityLog('task_updated', `自動化実行:「${rule.name}」がタスク「${candidate.title}」のAI処理を開始しました`, 'システム');
    setActivityLogs(loadActivityLogs());

    void handleRunAssignedTask(runningTask)
      .catch((error) => {
        const message = error instanceof Error ? error.message : '担当AIの実行に失敗しました。';
        const failedTask: TaskItem = {
          ...runningTask,
          status: 'blocked',
          automationAutoRun: false,
          resultNotes: `自動実行に失敗しました: ${message}`,
          updatedAt: Date.now(),
        };
        const failedTasks = nextTasks.map((task) => task.id === failedTask.id ? failedTask : task);
        setTasks(failedTasks);
        saveTasks(failedTasks);
        recordActivityLog('task_updated', `自動化実行:「${rule.name}」のタスク「${candidate.title}」が失敗しました（${message}）`, 'システム');
        setActivityLogs(loadActivityLogs());
      })
      .finally(() => {
        autoRunTaskIdsRef.current.delete(candidate.id);
        setAutoRunQueueRevision((revision) => revision + 1);
      });
  }, [tasks, automations, workspaceReady, user?.id, handleRunAssignedTask, autoRunQueueRevision]);

  // --- Pricing Settings ---
  const handleSavePricingRates = (newRates: ModelPricingRate[]) => {
    setPricingRates(newRates);
    savePricingRates(newRates);
    const activeRate = newRates[0];
    recordActivityLog(
      'pricing_updated',
      `AIモデル単価設定が更新されました (${activeRate.currency}: 入力 ${activeRate.inputPricePerMillion ?? '未設定'} / 出力 ${activeRate.outputPricePerMillion ?? '未設定'})`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleClearUsageRecords = () => {
    saveTokenUsageRecords([]);
    setTokenUsageRecords([]);
  };

  // --- Projects Operations ---
  const handleCreateProject = (projectData: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newProject: Project = {
      ...projectData,
      id: `proj-${Date.now()}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const updated = [newProject, ...projects];
    setProjects(updated);
    saveProjects(updated);
    recordActivityLog('project_created', `新規プロジェクト「${newProject.name}」を作成しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleUpdateProject = (updatedProj: Project) => {
    const updated = projects.map((p) => (p.id === updatedProj.id ? updatedProj : p));
    setProjects(updated);
    saveProjects(updated);
    recordActivityLog('project_updated', `プロジェクト「${updatedProj.name}」の情報を更新しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleDeleteProject = async (id: string): Promise<void> => {
    const target = projects.find((p) => p.id === id);
    const updated = projects.filter((p) => p.id !== id);
    const relatedTasks = tasks.filter((task) => task.projectId === id);
    if (relatedTasks.length > 0) {
      const attachments = relatedTasks.flatMap((task) => task.attachments || []);
      await Promise.all(attachments.map((attachment) => deleteWorkspaceAttachment(attachment)));
      const updatedTasks = tasks.filter((task) => task.projectId !== id);
      setTasks(updatedTasks);
      saveTasks(updatedTasks);
      recordActivityLog('task_updated', `プロジェクト削除に伴い、関連タスク${relatedTasks.length}件を添付ファイルと一緒に削除しました`, '人間');
    }
    setProjects(updated);
    saveProjects(updated);
    if (target) {
      recordActivityLog('project_updated', `プロジェクト「${target.name}」を削除しました（関連タスク${relatedTasks.length}件も削除）`, '人間');
      setActivityLogs(loadActivityLogs());
    }
  };

  // --- Tasks Operations ---

  const handleCrmStageTransition = (event: {
    transitionType: 'prospect_to_lead' | 'lead_to_deal' | 'deal_to_customer';
    sourceRecord: any;
    targetTable: 'leads' | 'deals' | 'customers';
    targetRecordId?: string | number;
  }) => {
    const now = Date.now();
    const presets = {
      prospect_to_lead: {
        title: 'リードの初回対応・診断案内を準備する', workArea: 'sales_customer' as TaskWorkArea,
        taskKind: 'response' as TaskKind, relatedType: 'lead' as TaskRelatedRecordType,
        assigneeMode: 'marketing_execution', criteria: 'リード情報を確認し、必要な案内文の草案と確認事項を作成する。送信は人間の確認後に行う。',
      },
      lead_to_deal: {
        title: '商談の提案内容と確認事項を整理する', workArea: 'sales_customer' as TaskWorkArea,
        taskKind: 'creation_analysis' as TaskKind, relatedType: 'deal' as TaskRelatedRecordType,
        assigneeMode: 'customer_product', criteria: '商談情報に基づく提案草案と不足情報を整理する。顧客への送付は人間の確認後に行う。',
      },
      deal_to_customer: {
        title: '契約後の初回案内・支援開始を準備する', workArea: 'post_contract_support' as TaskWorkArea,
        taskKind: 'response' as TaskKind, relatedType: 'customer' as TaskRelatedRecordType,
        assigneeMode: 'president', criteria: '契約・顧客情報を確認し、初回案内と支援開始に必要な確認事項を整理する。送信は人間の確認後に行う。',
      },
    };
    const preset = presets[event.transitionType];
    const sourceLabel = event.sourceRecord?.company?.company_name || event.sourceRecord?.company_name || event.sourceRecord?.proposal_plan_name || event.sourceRecord?.id || '関連レコード';
    const targetRecordId = event.targetRecordId ? String(event.targetRecordId) : undefined;
    const duplicateCrmTask = targetRecordId
      ? tasks.some(
          (item) =>
            item.title === preset.title &&
            item.relatedRecord?.type === preset.relatedType &&
            item.relatedRecord.id === targetRecordId,
        )
      : hasDuplicateOpenWorkspaceTask(tasks, {
          title: preset.title,
          projectId: '',
          relatedRecord: { type: preset.relatedType, label: sourceLabel },
        });
    if (duplicateCrmTask) return;
    const assigneeMode = AI_WORK_MODES.find((mode) => mode.id === preset.assigneeMode)!;
    const resolvedAssignee = resolveWorkMode(assigneeMode, aiModelSettings.roleOverrides);
    const task: TaskItem = {
      id: targetRecordId ? `task-crm-${event.transitionType}-${targetRecordId}` : `task-crm-${now}-${Math.random().toString(36).slice(2, 7)}`,
      title: preset.title,
      description: `${sourceLabel}の業務段階が進みました。関連情報を確認して草案・次の対応を準備してください。顧客への送信や外部公開は行わないでください。`,
      projectId: '',
      workArea: preset.workArea,
      sourceCategory: 'sales_customer',
      taskKind: preset.taskKind,
      relatedRecord: { type: preset.relatedType, id: event.targetRecordId ? String(event.targetRecordId) : undefined, label: sourceLabel },
      priority: 'medium',
      dueDate: (() => {
        const d = new Date();
        d.setDate(d.getDate() + 3);
        return d.toISOString().slice(0, 10);
      })(),
      assignee: { type: 'role_ai', workModeId: preset.assigneeMode, name: `${resolvedAssignee.name}（${assigneeMode.label}）` },
      status: 'waiting',
      completionCriteria: preset.criteria,
      createdAt: now,
      updatedAt: now,
    };
    const dealWonRules = event.transitionType === 'deal_to_customer'
      ? automations.filter((rule) => rule.isEnabled && (rule.id === 'workflow-deal-won' || rule.triggerEvent === 'deal_won'))
      : [];
    const primaryDealRule = dealWonRules.find((r) => r.id === 'workflow-deal-won') || dealWonRules[0];
    const extraDealRules = dealWonRules.filter((r) => r !== primaryDealRule);

    const duplicatePrimaryRuleTask = primaryDealRule && targetRecordId
      ? tasks.some((item) => item.sourceAutomationId === primaryDealRule.id && item.relatedRecord?.id === targetRecordId)
      : false;

    const toDueDate = (days: number) => {
      const due = new Date();
      due.setDate(due.getDate() + Math.max(1, days || 3));
      return `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
    };

    const tasksToPrepend: TaskItem[] = [];
    if (!duplicatePrimaryRuleTask) {
      const taskWithRule: TaskItem = primaryDealRule
        ? {
            ...task,
            description: `${task.description} 自動化ルール「${primaryDealRule.name}」: ${primaryDealRule.description}`,
            assignee: primaryDealRule.aiMode === 'suggest'
              ? { type: 'human', name: '人間 (あなた)' }
              : (() => {
                  const rMode = AI_WORK_MODES.find((m) => m.id === (primaryDealRule.workModeId || preset.assigneeMode)) || assigneeMode;
                  const resolvedR = resolveWorkMode(rMode, aiModelSettings.roleOverrides);
                  return { type: 'role_ai', workModeId: rMode.id, name: `${resolvedR.name}（${rMode.label}）` };
                })(),
            sourceAutomationId: primaryDealRule.id,
            sourceAutomationRecordId: targetRecordId,
            automationAutoRun: primaryDealRule.aiMode === 'execute',
            dueDate: toDueDate(primaryDealRule.taskDueInDays),
          }
        : task;
      tasksToPrepend.push(taskWithRule);
    }

    for (const extraRule of extraDealRules) {
      const extraRecordKey = targetRecordId || `${event.transitionType}-${now}`;
      if (tasks.some((item) => item.sourceAutomationId === extraRule.id && item.sourceAutomationRecordId === extraRecordKey)) {
        continue;
      }
      const rMode = AI_WORK_MODES.find((m) => m.id === (extraRule.workModeId || preset.assigneeMode)) || assigneeMode;
      const resolvedR = resolveWorkMode(rMode, aiModelSettings.roleOverrides);
      tasksToPrepend.push({
        ...task,
        id: `task-automation-${extraRule.id}-${extraRecordKey}`,
        title: `${extraRule.name}（${sourceLabel}）`,
        description: `${task.description} 独自自動化ルール「${extraRule.name}」: ${extraRule.description}`,
        assignee: extraRule.aiMode === 'suggest'
          ? { type: 'human', name: '人間 (あなた)' }
          : { type: 'role_ai', workModeId: rMode.id, name: `${resolvedR.name}（${rMode.label}）` },
        sourceAutomationId: extraRule.id,
        sourceAutomationRecordId: extraRecordKey,
        automationAutoRun: extraRule.aiMode === 'execute',
        dueDate: toDueDate(extraRule.taskDueInDays),
      });
    }

    if (tasksToPrepend.length === 0) return;
    const nextTasks = deduplicateWorkspaceTasks([...tasksToPrepend, ...tasks]);
    setTasks(nextTasks);
    saveTasks(nextTasks);
    recordActivityLog('task_created', `CRMの段階移行からタスク「${tasksToPrepend[0].title}」を作成しました（関連: ${sourceLabel}）`, 'システム');
    for (const rule of dealWonRules) {
      recordActivityLog('task_created', `自動化ルール「${rule.name}」を適用し、期限付きタスクを作成しました`, 'システム');
    }
    setActivityLogs(loadActivityLogs());
  };

  const handleCreateTask = (taskData: Omit<TaskItem, 'id' | 'createdAt' | 'updatedAt'>) => {
    const currentTasks = tasksRef.current;
    if (taskData.status !== 'completed' && hasDuplicateOpenWorkspaceTask(currentTasks, taskData)) {
      return;
    }
    const now = Date.now();
    const uniqueSuffix = Math.random().toString(36).slice(2, 6);
    const newTask: TaskItem = {
      ...taskData,
      dueDate: taskData.dueDate || (() => {
        const d = new Date();
        d.setDate(d.getDate() + 7);
        return d.toISOString().slice(0, 10);
      })(),
      id: `task-${now}-${uniqueSuffix}`,
      createdAt: now,
      updatedAt: now,
    };
    const updated = deduplicateWorkspaceTasks([newTask, ...currentTasks]);
    tasksRef.current = updated;
    setTasks(updated);
    saveTasks(updated);
    recordActivityLog(
      'task_created',
      `新規タスク「${newTask.title}」を作成しました (担当: ${newTask.assignee?.name || '未定'})`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleUpdateTask = (updatedTask: TaskItem) => {
    const oldTask = tasks.find((t) => t.id === updatedTask.id);
    if (updatedTask.status === 'completed') {
      const resolution = resolveCompletedTaskState({
        task: updatedTask,
        existingKnowledge: knowledgeItems,
        existingApprovals: approvals,
      });
      const updated = deduplicateWorkspaceTasks(
        tasks.map((t) => (t.id === updatedTask.id ? resolution.updatedTask : t)),
      );
      setTasks(updated);
      saveTasks(updated);

      if (resolution.savedKnowledge) {
        setKnowledgeItems(resolution.knowledgeItems);
        saveKnowledgeItems(resolution.knowledgeItems);
      }
      if (resolution.resolvedApprovalCount > 0) {
        setApprovals(resolution.approvals);
        saveApprovals(resolution.approvals);
      }

      if (oldTask && oldTask.status !== 'completed') {
        recordActivityLog(
          'task_status_changed',
          resolution.savedKnowledge
            ? `タスク「${updatedTask.title}」を完了し、成果物をナレッジ「${resolution.savedKnowledge.title}」に保存しました`
            : `タスク「${updatedTask.title}」が完了になりました`,
          '人間'
        );
      } else {
        recordActivityLog('task_updated', `タスク「${updatedTask.title}」が更新されました`, '人間');
      }
      setActivityLogs(loadActivityLogs());
      return;
    }

    const normalizedTask: TaskItem =
      oldTask?.status === 'completed'
        ? { ...updatedTask, completedAt: undefined }
        : updatedTask;
    const updated = deduplicateWorkspaceTasks(
      tasks.map((t) => (t.id === updatedTask.id ? normalizedTask : t)),
    );
    setTasks(updated);
    saveTasks(updated);
    if (oldTask && oldTask.status !== normalizedTask.status) {
      recordActivityLog(
        'task_status_changed',
        `タスク「${normalizedTask.title}」の状態が【${normalizedTask.status}】に変更されました`,
        '人間'
      );
    } else {
      recordActivityLog('task_updated', `タスク「${normalizedTask.title}」が更新されました`, '人間');
    }
    setActivityLogs(loadActivityLogs());
  };

  const handleDeleteTask = async (id: string): Promise<void> => {
    const target = tasks.find((t) => t.id === id);
    if (target?.attachments?.length) {
      await Promise.all(target.attachments.map((attachment) => deleteWorkspaceAttachment(attachment)));
    }
    const updated = tasks.filter((t) => t.id !== id);
    setTasks(updated);
    saveTasks(updated);

    const updatedApprovals = approvals.filter((a) => a.taskId !== id);
    if (updatedApprovals.length !== approvals.length) {
      setApprovals(updatedApprovals);
      saveApprovals(updatedApprovals);
    }

    if (target) {
      recordActivityLog('task_updated', `タスク「${target.title}」を削除しました`, '人間');
      setActivityLogs(loadActivityLogs());
    }
  };

  const handleBatchDeleteTasks = async (taskIds: string[], reason: string): Promise<void> => {
    if (taskIds.length === 0) return;
    const idSet = new Set(taskIds);
    const targetTasks = tasks.filter((t) => idSet.has(t.id));
    for (const t of targetTasks) {
      if (t.attachments?.length) {
        await Promise.all(t.attachments.map((att) => deleteWorkspaceAttachment(att).catch(() => {})));
      }
    }
    const remainingTasks = tasks.filter((t) => !idSet.has(t.id));
    setTasks(remainingTasks);
    saveTasks(remainingTasks);

    const updatedApprovals = approvals.filter((a) => !a.taskId || !idSet.has(a.taskId));
    if (updatedApprovals.length !== approvals.length) {
      setApprovals(updatedApprovals);
      saveApprovals(updatedApprovals);
    }

    recordActivityLog('task_updated', `${reason}（${targetTasks.length}件）を一括削除しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleRequestApproval = (task: TaskItem, reason: string) => {
    const updatedTask: TaskItem = {
      ...task,
      status: 'pending_approval',
      updatedAt: Date.now(),
    };
    const updatedTasks = tasks.map((t) => (t.id === task.id ? updatedTask : t));
    setTasks(updatedTasks);
    saveTasks(updatedTasks);

    const newApproval: ApprovalItem = {
      id: `appr-${Date.now()}`,
      taskId: task.id,
      taskTitle: task.title,
      actionTitle: `タスク「${task.title}」の完了承認`,
      reason,
      status: 'pending',
      requestedBy: task.assignee?.name || '担当者',
      createdAt: Date.now(),
    };
    const updatedApprovals = [newApproval, ...approvals];
    setApprovals(updatedApprovals);
    saveApprovals(updatedApprovals);

    recordActivityLog(
      'approval_requested',
      `タスク「${task.title}」の承認が申請されました: ${reason}`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleResolveApproval = (id: string, status: 'approved' | 'rejected', note?: string) => {
    const targetApproval = approvals.find((a) => a.id === id);
    if (!targetApproval) return;

    const now = Date.now();
    const taskForApproval = targetApproval.taskId
      ? tasks.find((task) => task.id === targetApproval.taskId)
      : undefined;
    let approvedKnowledge: KnowledgeItem | undefined;
    let nextKnowledge = knowledgeItems;

    const reviewArtifact = targetApproval.reviewArtifact || taskForApproval?.draftArtifact;
    if (status === 'approved' && taskForApproval && reviewArtifact) {
      const draft = reviewArtifact;
      const existing = taskForApproval.knowledgeItemId
        ? knowledgeItems.find((item) => item.id === taskForApproval.knowledgeItemId)
        : knowledgeItems.find((item) => item.sourceTaskId === taskForApproval.id);
      approvedKnowledge = {
        id: existing?.id || `knowledge-task-${taskForApproval.id}`,
        title: draft.title,
        category: draft.category,
        content: draft.content,
        tags: [...new Set([...(existing?.tags || []), ...draft.tags])],
        createdAt: existing?.createdAt || draft.createdAt,
        updatedAt: now,
        sourceTaskId: taskForApproval.id,
        sourceRoleId: draft.sourceRoleId,
      };
      nextKnowledge = existing
        ? knowledgeItems.map((item) => item.id === approvedKnowledge!.id ? approvedKnowledge! : item)
        : [approvedKnowledge, ...knowledgeItems];
      setKnowledgeItems(nextKnowledge);
      saveKnowledgeItems(nextKnowledge);
    }

    const updatedApprovals = approvals.map((a) =>
      a.id === id
        ? {
            ...a,
            status,
            resolutionNote: note,
            resolvedAt: now,
          }
        : a
    );
    setApprovals(updatedApprovals);
    saveApprovals(updatedApprovals);

    if (targetApproval.taskId) {
      const updatedTasks = tasks.map((task) => {
        if (task.id !== targetApproval.taskId) return task;
        const isApprovedDraft = status === 'approved' && Boolean(reviewArtifact);
        return {
          ...task,
          status: status === 'approved' ? ('completed' as const) : ('in_progress' as const),
          resultNotes: isApprovedDraft && approvedKnowledge
            ? `承認済み。成果物をナレッジ「${approvedKnowledge.title}」に登録しました。`
            : task.resultNotes,
          knowledgeItemId: approvedKnowledge?.id || task.knowledgeItemId,
          draftArtifact: isApprovedDraft && task.draftArtifact?.content === reviewArtifact?.content ? undefined : task.draftArtifact,
          updatedAt: now,
        };
      });
      setTasks(updatedTasks);
      saveTasks(updatedTasks);
    }

    const approvalRuleName = targetApproval.sourceAutomationId
      ? automations.find((rule) => rule.id === targetApproval.sourceAutomationId)?.name
      : undefined;
    recordActivityLog(
      'approval_resolved',
      approvalRuleName
        ? `自動化実行:「${approvalRuleName}」の成果物が【${status === 'approved' ? '承認' : '却下'}】されました${approvedKnowledge ? `。ナレッジ「${approvedKnowledge.title}」に登録しました` : ''}`
        : approvedKnowledge
          ? `成果物「${approvedKnowledge.title}」が承認され、ナレッジに登録されました`
          : `申請「${targetApproval.actionTitle}」が【${status === 'approved' ? '承認' : '却下'}】されました`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleDeleteApproval = (id: string) => {
    const targetApproval = approvals.find((a) => a.id === id);
    if (!targetApproval) return;

    if (targetApproval.taskId) {
      const task = tasks.find((t) => t.id === targetApproval.taskId);
      if (task && task.status === 'pending_approval') {
        const updatedTasks = tasks.map((t) =>
          t.id === task.id ? { ...t, status: 'in_progress' as const, updatedAt: Date.now() } : t
        );
        setTasks(updatedTasks);
        saveTasks(updatedTasks);
      }
    }

    const updatedApprovals = approvals.filter((a) => a.id !== id);
    setApprovals(updatedApprovals);
    saveApprovals(updatedApprovals);

    recordActivityLog(
      'task_updated',
      `承認項目「${targetApproval.actionTitle || targetApproval.taskTitle}」を削除しました`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleClearApprovals = (statusFilter?: 'pending' | 'approved' | 'rejected' | 'failed' | 'history' | 'all') => {
    const filter = statusFilter || 'all';
    const itemsToRemove =
      filter === 'all'
        ? approvals
        : filter === 'history'
          ? approvals.filter((a) => a.status === 'approved' || a.status === 'failed')
          : approvals.filter((a) => a.status === filter);

    if (itemsToRemove.length === 0) return;

    const pendingTaskIds = new Set(
      itemsToRemove
        .filter((a) => a.status === 'pending' && a.taskId)
        .map((a) => a.taskId as string)
    );

    if (pendingTaskIds.size > 0) {
      const updatedTasks = tasks.map((t) =>
        pendingTaskIds.has(t.id) && t.status === 'pending_approval'
          ? { ...t, status: 'in_progress' as const, updatedAt: Date.now() }
          : t
      );
      setTasks(updatedTasks);
      saveTasks(updatedTasks);
    }

    const removeIds = new Set(itemsToRemove.map((a) => a.id));
    const updatedApprovals = approvals.filter((a) => !removeIds.has(a.id));
    setApprovals(updatedApprovals);
    saveApprovals(updatedApprovals);

    const labelMap: Record<string, string> = {
      all: 'すべて',
      pending: '確認待ち',
      approved: '承認済み',
      rejected: '却下',
      failed: '実行失敗',
      history: '実行履歴',
    };
    recordActivityLog(
      'task_updated',
      `承認項目（${labelMap[filter] || filter}・${itemsToRemove.length}件）を一括削除しました`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleBatchDeleteApprovals = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const itemsToRemove = approvals.filter((a) => idSet.has(a.id));
    if (itemsToRemove.length === 0) return;

    const pendingTaskIds = new Set(
      itemsToRemove
        .filter((a) => a.status === 'pending' && a.taskId)
        .map((a) => a.taskId as string)
    );

    if (pendingTaskIds.size > 0) {
      const updatedTasks = tasks.map((t) =>
        pendingTaskIds.has(t.id) && t.status === 'pending_approval'
          ? { ...t, status: 'in_progress' as const, updatedAt: Date.now() }
          : t
      );
      setTasks(updatedTasks);
      saveTasks(updatedTasks);
    }

    const updatedApprovals = approvals.filter((a) => !idSet.has(a.id));
    setApprovals(updatedApprovals);
    saveApprovals(updatedApprovals);

    recordActivityLog(
      'task_updated',
      `選択した承認項目（${itemsToRemove.length}件）を削除しました`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  const handleDeleteActivityLog = (id: string) => {
    const updated = activityLogs.filter((log) => log.id !== id);
    setActivityLogs(updated);
    saveActivityLogs(updated);
  };

  const handleBatchDeleteActivityLogs = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const updated = activityLogs.filter((log) => !idSet.has(log.id));
    setActivityLogs(updated);
    saveActivityLogs(updated);
  };

  const handleClearActivityLogs = () => {
    setActivityLogs([]);
    saveActivityLogs([]);
  };

  const handleDeleteCompletedTasks = async (): Promise<void> => {
    const completedTasks = tasks.filter((t) => t.status === 'completed');
    if (completedTasks.length === 0) return;

    for (const t of completedTasks) {
      if (t.attachments?.length) {
        await Promise.all(t.attachments.map((att) => deleteWorkspaceAttachment(att).catch(() => {})));
      }
    }

    const remainingTasks = tasks.filter((t) => t.status !== 'completed');
    setTasks(remainingTasks);
    saveTasks(remainingTasks);

    recordActivityLog(
      'task_updated',
      `完了タスク（${completedTasks.length}件）を一括削除しました`,
      '人間'
    );
    setActivityLogs(loadActivityLogs());
  };

  // --- Plan Import from Chat ---
  const handleImportPlan = (plan: ProposedPlan) => {
    const newProject: Project = {
      id: `proj-${Date.now()}`,
      name: plan.projectName,
      objective: plan.projectObjective,
      status: 'in_progress',
      priority: plan.priority,
      dueDate: plan.dueDate || '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const updatedProjects = [newProject, ...projects];
    setProjects(updatedProjects);
    saveProjects(updatedProjects);

    const newTasks: TaskItem[] = plan.tasks.map((pt, idx) => {
      const suggested = (pt.suggestedAssignee || '').trim();
      const suggestedMode = AI_WORK_MODES.find((mode) => {
        const resolved = resolveWorkMode(mode, aiModelSettings.roleOverrides);
        return mode.id === suggested || mode.label === suggested || mode.name === suggested || resolved.name === suggested || (mode.id === 'president' && /AI社長|社長/.test(suggested));
      });
      const suggestedCharacter = characters.find((character) => character.name === suggested);
      const assignee: TaskAssignee = suggestedMode
        ? { type: 'role_ai', workModeId: suggestedMode.id, name: `${resolveWorkMode(suggestedMode, aiModelSettings.roleOverrides).name}（${suggestedMode.label}）` }
        : suggestedCharacter
          ? { type: 'custom_ai', id: suggestedCharacter.id, name: suggestedCharacter.name }
          : { type: 'ai_ceo', name: suggested || 'AI社長' };
      return ({
      id: `task-${Date.now()}-${idx}`,
      projectId: newProject.id,
      sourceCategory: 'ai_president',
      title: pt.title,
      description: pt.objective,
      status: 'waiting',
      priority: pt.priority,
      dueDate: plan.dueDate || (() => {
        const d = new Date();
        d.setDate(d.getDate() + (idx + 1) * 7);
        return d.toISOString().slice(0, 10);
      })(),
      assignee,
      completionCriteria: pt.completionCriteria,
      createdAt: Date.now() + idx,
      updatedAt: Date.now() + idx,
    });
    });
    const updatedTasks = deduplicateWorkspaceTasks([...tasks, ...newTasks]);
    setTasks(updatedTasks);
    saveTasks(updatedTasks);

    recordActivityLog(
      'plan_imported',
      `AI社長提案の計画「${plan.projectName}」からプロジェクトと${plan.tasks.length}件のタスクを登録しました`,
      'AI社長'
    );
    setActivityLogs(loadActivityLogs());
    setActivePlanForModal(null);
    handleNavigateWorkspaceTab('ai_tasks');
  };

  // --- Chat Messaging & Streaming ---
  const handleSendMessage = async (
    text: string,
    workModeId: AIWorkModeId = 'president',
    attachments?: ChatAttachmentPayload[]
  ) => {
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    const effectiveText = text.trim() || (hasAttachments ? DEFAULT_ATTACHMENT_ONLY_PROMPT : '');
    if (!effectiveText || isStreaming) return;

    const storedAttachments = stripChatAttachmentPayloadsForStorage(attachments);
    const requestAttachments = stripChatAttachmentPayloadsForRequest(attachments);

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: effectiveText,
      timestamp: Date.now(),
      ...(storedAttachments ? { attachments: storedAttachments } : {}),
    };

    const chatKey = `${activeCharacter.id}:${workModeId}`;
    const newHistory = [...messages, userMsg];
    setMessages(newHistory);
    saveChatHistory(chatKey, newHistory);
    setIsStreaming(true);

    const abortController = new AbortController();
    activeAbortController.current = abortController;

    const assistantMsgId = `assistant-${Date.now()}`;
    let accumulatedContent = '';
    let streamUsage: ApiUsageData = {
      promptTokens: null,
      candidatesTokens: null,
      totalTokens: null,
      status: 'unacquired',
    };
    let responseModel: string = aiModelSettings.defaultSetting.primary.model;
    let responseProvider: AIProviderId | undefined;
    let fallbackFromLabel: string | undefined;
    const runtime = resolveChatRuntime(workModeId);

    setMessages((prev) => [
      ...prev,
      {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      },
    ]);

    try {
      const businessSummaryContext = generateBusinessSummaryContext({
        products,
        contracts,
        invoices,
        tasks,
        approvals,
        topGoal,
        userProfile,
      });
      const knowledgeContext = await retrieveKnowledgeContext(knowledgeItems, effectiveText, workModeId);

      const authHeaders = await getAuthHeaders();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        signal: abortController.signal,
        body: JSON.stringify({
          messages: buildBoundedChatContext(newHistory),
          ...(requestAttachments ? { attachments: requestAttachments } : {}),
          character: {
            ...activeCharacter,
            userProfile,
          },
          workModeId,
          roleOverride: runtime.roleOverride,
          modelSetting: runtime.modelSetting,
          knowledgeContext,
          businessSummaryContext,
          stream: true,
        }),
      });

      if (!response.ok) {
        // サーバーが理由（APIキー未設定・上限到達など）を返していれば、そのまま画面に出す
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error || `HTTP error ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder('utf-8');
      if (!reader) {
        throw new Error('No stream response body');
      }

      let buffer = '';
      let streamRafId: number | null = null;
      const scheduleMessageFlush = () => {
        if (streamRafId !== null) return;
        streamRafId = window.requestAnimationFrame(() => {
          streamRafId = null;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content: accumulatedContent } : m
            )
          );
        });
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data: ')) {
            const dataStr = trimmed.slice(6);
            if (dataStr === '[DONE]') {
              break;
            }
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.type === 'usage' && parsed.usage) {
                streamUsage = parsed.usage;
                if (parsed.model) responseModel = parsed.model;
                if (isProviderId(parsed.provider)) responseProvider = parsed.provider;
                if (parsed.fallbackFrom?.model) {
                  fallbackFromLabel = `${AI_PROVIDERS[parsed.fallbackFrom.provider as AIProviderId]?.label ?? parsed.fallbackFrom.provider} / ${parsed.fallbackFrom.model}`;
                }
              } else if (parsed.text) {
                accumulatedContent += parsed.text;
                scheduleMessageFlush();
              } else if (parsed.error) {
                accumulatedContent += `\n⚠️ [エラー]: ${parsed.error}`;
                scheduleMessageFlush();
              }
            } catch {
              // ignore partial json
            }
          }
        }
      }
      if (streamRafId !== null) {
        window.cancelAnimationFrame(streamRafId);
        streamRafId = null;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId ? { ...m, content: accumulatedContent } : m
        )
      );

      handleRecordUsage({
        endpoint: 'chat',
        endpointName: `AI業務モデル：${getAIWorkMode(workModeId).label}`,
        model: responseModel,
        provider: responseProvider,
        fallbackFrom: fallbackFromLabel,
        usage: streamUsage,
      });

      const modelLabel = responseProvider
        ? `${AI_PROVIDERS[responseProvider].label} / ${responseModel}${fallbackFromLabel ? `（${fallbackFromLabel} が使えないため切り替え）` : ''}`
        : undefined;
      setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, modelLabel } : m)));

      const updatedHistory = [
        ...newHistory,
        {
          id: assistantMsgId,
          role: 'assistant' as const,
          content: accumulatedContent,
          timestamp: Date.now(),
          modelLabel,
        },
      ];
      saveChatHistory(chatKey, updatedHistory);
    } catch (err: any) {
      if (err.name === 'AbortError') {
        // Aborted by user
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content:
                    accumulatedContent ||
                    `申し訳ございません。AIから応答を取得できませんでした。\n⚠️ ${err?.message || '通信に問題が発生しました。'}\n設定画面で使用モデルや切り替え先を確認してください。`,
                }
              : m
          )
        );
      }
    } finally {
      setIsStreaming(false);
      activeAbortController.current = null;
    }
  };

  const handleStopStreaming = () => {
    if (activeAbortController.current) {
      activeAbortController.current.abort();
      setIsStreaming(false);
    }
  };

  const handleClearMessages = () => {
    setMessages([]);
    saveChatHistory(`${activeCharacter.id}:${activeWorkModeId}`, []);
  };

  // Matrix handlers
  const handleAddProduct = (p: Omit<ManagedProduct, 'id' | 'createdAt' | 'updatedAt'>) => {
    const created = matrixService.addProduct(p);
    const updated = matrixService.loadProducts();
    setProducts(updated);
    void syncManagedProductToSalesCatalog(created);
    recordActivityLog('project_created', `新商品「${created.name}」を登録し、営業商品マスタに同期しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleUpdateProduct = (id: string, updates: Partial<ManagedProduct>) => {
    matrixService.updateProduct(id, updates);
    const updated = matrixService.loadProducts();
    setProducts(updated);
    const target = updated.find((p) => p.id === id);
    if (target) {
      void syncManagedProductToSalesCatalog(target);
    }
  };

  const handleReorderProducts = (reordered: ManagedProduct[]) => {
    matrixService.saveProducts(reordered);
    setProducts(reordered);
  };

  const handleDeleteProduct = async (id: string, archive: boolean, force = false): Promise<{ success: boolean; message?: string }> => {
    const product = matrixService.loadProducts().find((item) => item.id === id);
    if (!product) return { success: false, message: '商品が見つかりません。画面を再読み込みしてください。' };
    const syncArchivedProduct = async () => {
      await syncManagedProductToSalesCatalog({ ...product, status: 'archived' });
      matrixService.updateProduct(id, { status: 'archived' });
    };
    try {
      if (archive) {
        await syncArchivedProduct();
        setProducts(matrixService.loadProducts());
        recordActivityLog('project_updated', `商品「${product.name}」を取扱停止にしました（関連記録は保持）`, '人間');
      } else {
        const result = await deleteTableRecord('products', { id: product.id }, { force });
        if (result.blockedBy && !force) {
          return { success: false, message: `関連する「${result.blockedBy}」データがあるため通常削除が保留されました。「完全削除」を実行すると関連付けを解除して完全に削除できます。` };
        }
        if (result.error && !result.error.message.includes('削除対象が見つからない')) {
          return { success: false, message: result.error.message };
        }
        matrixService.deleteProduct(id);
        setProducts(matrixService.loadProducts());
        recordActivityLog('project_updated', `商品「${product.name}」を完全削除しました`, '人間');
      }
      setActivityLogs(loadActivityLogs());
      return { success: true, message: archive ? '取扱停止にしました。停止商品一覧から再開できます。' : '商品を完全削除しました。' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : '商品を削除・取扱停止にできませんでした。' };
    }
  };

  const handleRestoreProduct = async (id: string): Promise<{ success: boolean; message?: string }> => {
    const product = matrixService.loadProducts().find((item) => item.id === id);
    if (!product) return { success: false, message: '商品が見つかりません。画面を再読み込みしてください。' };
    try {
      await syncManagedProductToSalesCatalog({ ...product, status: 'active' });
      matrixService.updateProduct(id, { status: 'active' });
      setProducts(matrixService.loadProducts());
      recordActivityLog('project_updated', `商品「${product.name}」の取扱を再開しました`, '人間');
      setActivityLogs(loadActivityLogs());
      return { success: true, message: '商品の取扱を再開しました。' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : '商品の取扱を再開できませんでした。' };
    }
  };

  const handlePublishProduct = async (product: ManagedProduct, fees: { initialFee: number; monthlyFee: number }) => {
    await publishManagedProductToSalesCatalog(product, fees);
    matrixService.updateProduct(product.id, {
      salesInitialFee: fees.initialFee,
      salesMonthlyFee: fees.monthlyFee,
      salesCatalogPublishedAt: Date.now(),
    });
    setProducts(matrixService.loadProducts());
  };

  const createAutomationTask = (input: {
    ruleId: string;
    triggerEvent: AutomationRule['triggerEvent'];
    recordId: string;
    title: string;
    description: string;
    workArea: TaskWorkArea;
    sourceCategory: TaskSourceCategory;
    taskKind: TaskKind;
    priority: Priority;
    completionCriteria: string;
    workModeId: string;
    relatedRecord?: TaskItem['relatedRecord'];
  }) => {
    // 標準ルールIDまたは同じtriggerEventを持つ有効なカスタムルールを起動する（上部アラート集約済みプリセットは下部重複起票しない）
    const matchingRules = automations.filter(
      (item) => shouldCreateAutomationLowerTask(item) && (item.id === input.ruleId || item.triggerEvent === input.triggerEvent)
    );
    if (matchingRules.length === 0) return false;

    const createdTasks: TaskItem[] = [];
    for (const rule of matchingRules) {
      const assignedWorkModeId = rule.workModeId || input.workModeId;
      const mode = AI_WORK_MODES.find((item) => item.id === assignedWorkModeId) || AI_WORK_MODES[0];
      const resolved = resolveWorkMode(mode, aiModelSettings.roleOverrides);
      const due = new Date();
      due.setDate(due.getDate() + Math.max(1, rule.taskDueInDays || 3));
      const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
      const isCustomRule = rule.id !== input.ruleId;
      const taskTitle = isCustomRule ? `${rule.name}｜${input.title}` : input.title;
      if (
        tasks.some((item) => item.sourceAutomationId === rule.id && item.sourceAutomationRecordId === input.recordId) ||
        hasDuplicateOpenWorkspaceTask([...tasks, ...createdTasks], {
          title: taskTitle,
          projectId: '',
          relatedRecord: input.relatedRecord,
        })
      ) {
        continue;
      }
      createdTasks.push({
        id: `task-automation-${rule.id}-${input.recordId}`,
        title: taskTitle,
        description: `${input.description}${isCustomRule && rule.description ? `\n【ルール方針】${rule.description}` : ''} 自動化ルール「${rule.name}」に基づくタスクです。顧客への連絡・外部処理は実行せず、担当者が内容を確認してください。`,
        projectId: '',
        workArea: input.workArea,
        sourceCategory: input.sourceCategory,
        taskKind: input.taskKind,
        relatedRecord: input.relatedRecord,
        priority: input.priority,
        assignee: rule.aiMode === 'suggest'
          ? { type: 'human', name: '人間 (あなた)' }
          : { type: 'role_ai', workModeId: mode.id, name: `${resolved.name}（${mode.label}）` },
        status: 'waiting',
        completionCriteria: input.completionCriteria,
        sourceAutomationId: rule.id,
        sourceAutomationRecordId: input.recordId,
        automationAutoRun: rule.aiMode === 'execute',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        dueDate,
      });
      recordActivityLog('task_created', `自動化ルール「${rule.name}」から期限付きタスク「${taskTitle}」を作成しました（期限: ${dueDate}）`, 'システム');
    }

    if (createdTasks.length === 0) return false;
    const nextTasks = deduplicateWorkspaceTasks([...createdTasks, ...tasks]);
    setTasks(nextTasks);
    saveTasks(nextTasks);
    setActivityLogs(loadActivityLogs());
    return true;
  };

  const handleDiagnosisSubmissionAutomation = (event: DiagnosisSubmissionAutomationEvent): boolean => {
    return createAutomationTask({
      ruleId: 'workflow-diagnosis-submitted',
      triggerEvent: 'diagnosis_submitted',
      recordId: event.id,
      title: '診断回答を確認・分析する',
      description: `公開診断フォームに新しい回答が届きました。診断レコード（${event.diagnosis_id || '未作成'}）とリード情報を開き、回答を確認して追加確認事項を整理してください。`,
      workArea: 'sales_customer',
      sourceCategory: 'sales_customer',
      taskKind: 'creation_analysis',
      priority: 'medium',
      completionCriteria: 'フォーム回答と診断レコードを確認し、根拠のある所見・追加質問・次の対応を整理する。診断レポートの生成・顧客送信は担当者の確認後に行う。',
      workModeId: 'diagnosis',
      relatedRecord: event.lead_id
        ? { type: 'lead', id: event.lead_id, label: '診断回答のリード' }
        : event.company_id
          ? { type: 'company', id: event.company_id, label: '診断回答の会社' }
          : undefined,
    });
  };
  automationSubmissionHandlerRef.current = handleDiagnosisSubmissionAutomation;
  hasCustomDiagnosisAutomationRef.current = automations.some(
    (rule) => rule.triggerEvent === 'diagnosis_submitted' && shouldCreateAutomationLowerTask(rule)
  );

  const handleAddContract = (c: Omit<ManagedContract, 'id' | 'createdAt' | 'updatedAt'>) => {
    const created = matrixService.addContract(c);
    setContracts(matrixService.loadContracts());
    recordActivityLog('task_created', `契約書「${created.title}」を登録しました`, '人間');
    setActivityLogs(loadActivityLogs());
    if (created.status === 'signed') {
      createAutomationTask({
        ruleId: 'workflow-contract-signed',
        triggerEvent: 'contract_signed',
        recordId: created.id,
        title: `契約締結後の請求・提供準備：${created.counterpartyName}`,
        description: `契約「${created.title}」が締結済みとして登録されました。契約内容と開始日・金額を確認し、請求やサービス開始に必要な準備を整理してください。`,
        workArea: 'post_contract_support',
        sourceCategory: 'sales_customer',
        taskKind: 'creation_analysis',
        priority: 'medium',
        completionCriteria: '契約条件を確認し、請求・サービス提供開始に必要な準備項目を整理する。顧客への送付や請求発行は人の確認後に行う。',
        workModeId: 'customer_product',
        relatedRecord: created.companyId ? { type: 'company', id: String(created.companyId), label: created.counterpartyName } : undefined,
      });
    }
  };

  const handleServiceMilestoneReached = (event: { engagementId: string; milestoneId: string; milestoneTitle: string; companyId?: string; companyName?: string }) => {
    createAutomationTask({
      ruleId: 'workflow-project-milestone',
      triggerEvent: 'project_milestone',
      recordId: `${event.engagementId}:${event.milestoneId}`,
      title: `支援マイルストーンの振り返り：${event.milestoneTitle}`,
      description: `顧問・構築支援「${event.milestoneTitle}」が到達済みになりました。${event.companyName ? `会社：${event.companyName}。` : ''}進捗・成果・残課題を支援記録と照らして整理し、次の対応案を作成してください。顧客への連絡や契約・請求の確定は行わず、人が確認してください。`,
      workArea: 'post_contract_support',
      sourceCategory: 'business_operations',
      taskKind: 'creation_analysis',
      priority: 'medium',
      completionCriteria: '支援の進捗・成果・残課題と次の対応案を根拠付きで整理し、結果を記録する。顧客への連絡や外部処理は人の承認後に行う。',
      workModeId: 'customer_product',
      relatedRecord: event.companyId ? { type: 'customer', id: event.companyId, label: event.companyName || '支援先顧客' } : undefined,
    });
  };

  const handleOperationalContractSigned = (event: { id: string; title: string; companyId?: string; companyName?: string; amount?: number }) => {
    createAutomationTask({
      ruleId: 'workflow-contract-signed',
      triggerEvent: 'contract_signed',
      recordId: event.id,
      title: `契約締結後の請求・提供準備：${event.companyName || event.title}`,
      description: `契約「${event.title}」が締結済みになりました。${event.companyName ? `会社：${event.companyName}。` : ''}${event.amount == null ? '' : `契約金額：${event.amount.toLocaleString()}円。`}契約条件と開始日を確認し、請求とサービス開始に必要な準備を整理してください。`,
      workArea: 'post_contract_support',
      sourceCategory: 'sales_customer',
      taskKind: 'creation_analysis',
      priority: 'medium',
      completionCriteria: '契約条件を確認し、請求・サービス提供開始に必要な準備項目を整理する。顧客への送付や請求発行は人の確認後に行う。',
      workModeId: 'customer_product',
      relatedRecord: event.companyId ? { type: 'company', id: event.companyId, label: event.companyName || '契約先' } : undefined,
    });
  };

  const handleOperationalInvoiceOverdue = (event: { id: string; title: string; invoiceNumber?: string; companyId?: string; companyName?: string; amount?: number; dueDate?: string }) => {
    createAutomationTask({
      ruleId: 'workflow-invoice-overdue',
      triggerEvent: 'invoice_overdue',
      recordId: event.id,
      title: `請求期限超過の対応案：${event.companyName || '請求先'}`,
      description: `請求書「${event.title}」（請求番号: ${event.invoiceNumber || '未設定'}${event.amount == null ? '' : `、金額: ${event.amount.toLocaleString()}円`}${event.dueDate ? `、期限: ${event.dueDate}` : ''}）が期限超過になりました。入金状況と社内対応を確認し、必要なら連絡文案を作成してください。`,
      workArea: 'sales_customer',
      sourceCategory: 'business_operations',
      taskKind: 'response',
      priority: 'high',
      completionCriteria: '入金状況を確認し、社内対応と必要な顧客連絡の草案を整理する。顧客への連絡・請求処理は人が確認してから行う。',
      workModeId: 'president',
      relatedRecord: event.companyId ? { type: 'customer', id: event.companyId, label: event.companyName || '請求先' } : undefined,
    });
  };

  const handleAddInvoice = (i: Omit<ManagedInvoice, 'id' | 'createdAt' | 'updatedAt'>) => {
    const created = matrixService.addInvoice(i);
    setInvoices(matrixService.loadInvoices());
    recordActivityLog('task_created', `請求書「${created.title}」を発行・登録しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleAddTool = (t: Omit<ManagedToolAsset, 'id' | 'createdAt'>) => {
    const created = matrixService.addTool(t);
    setTools(matrixService.loadTools());
    recordActivityLog('task_created', `ツール「${created.name}」を登録しました`, '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleUpdateInvoiceStatus = (id: string, status: any, paidDate?: string) => {
    const current = invoices.find((invoice) => invoice.id === id);
    const resolvedPaidDate = status === 'paid' ? (paidDate || current?.paidDate || todayJst()) : undefined;
    matrixService.updateInvoice(id, { status, paidDate: resolvedPaidDate });
    setInvoices(matrixService.loadInvoices());
    recordActivityLog('task_status_changed', `請求書ステータスが更新されました`, '人間');
    setActivityLogs(loadActivityLogs());
    if (status === 'paid' && current) {
      const supabase = getSupabase();
      if (supabase) {
        void ensureCustomerRegisteredFromPaidInvoice(supabase, {
          invoiceId: current.id,
          companyId: current.companyId,
          recipientName: current.recipientName,
          invoiceTitle: current.title,
          invoiceNumber: current.invoiceNumber,
          paidDate: resolvedPaidDate,
        })
          .then(async (res) => {
            const resolvedCompanyId = res.companyId || current.companyId;
            if (!current.companyId && resolvedCompanyId) {
              matrixService.updateInvoice(id, { companyId: resolvedCompanyId });
              setInvoices(matrixService.loadInvoices());
            }
            if (resolvedCompanyId) {
              await supabase
                .from('deals')
                .update({ proposal_status: '成約', updated_at: new Date().toISOString() })
                .eq('company_id', resolvedCompanyId)
                .neq('proposal_status', '成約');
            }
            if (res.status === 'created') {
              recordActivityLog('task_status_changed', `請求書「${current.title}」の入金確認に伴い、顧客台帳へ自動登録しました`, 'システム');
              setActivityLogs(loadActivityLogs());
            }
          })
          .catch((err) => {
            console.warn('Paid invoice customer auto-registration warning:', err);
          });
      }
    }
    if (current && status === 'overdue' && current.status !== 'overdue') {
      createAutomationTask({
        ruleId: 'workflow-invoice-overdue',
        triggerEvent: 'invoice_overdue',
        recordId: current.id,
        title: `請求期限超過の対応案：${current.recipientName}`,
        description: `請求書「${current.title}」（請求番号: ${current.invoiceNumber}、金額: ${current.amount.toLocaleString()}円、期限: ${current.dueDate}）が期限超過として登録されました。入金状況と社内対応を確認し、必要なら連絡文案を作成してください。`,
        workArea: 'sales_customer',
        sourceCategory: 'business_operations',
        taskKind: 'response',
        priority: 'high',
        completionCriteria: '入金状況を確認し、社内対応と必要な顧客連絡の草案を整理する。顧客への連絡・請求処理は人が確認してから行う。',
        workModeId: 'president',
        relatedRecord: current.companyId ? { type: 'customer', id: String(current.companyId), label: current.recipientName } : undefined,
      });
    }
  };

  const saveWorkspaceAfterRecordDeletion = async (
    nextContracts: ManagedContract[],
    nextInvoices: ManagedInvoice[],
    nextActivityLogs: ActivityLog[],
  ) => {
    if (!user) throw new Error('ログイン状態を確認してから、もう一度削除してください。');
    const workspaceData: WorkspaceData = {
      topGoal,
      characters,
      activeCharacterId,
      userProfile,
      aiModelSettings,
      projects,
      tasks,
      approvals,
      activityLogs: nextActivityLogs,
      pricingRates,
      tokenUsage: tokenUsageRecords,
      products,
      contracts: nextContracts,
      invoices: nextInvoices,
      tools,
      customLists,
      automations,
      marketingScenarios,
      workModeHistories,
      knowledgeItems,
    };

    try {
      await workspaceSaveCoordinator.requestImmediateSave(user.id, workspaceData);
    } catch (error) {
      if (isWorkspaceConflictError(error)) {
        throw new Error('他の端末で更新されました。再読み込みしてください');
      }
      const message = (error as { message?: string })?.message || '';
      if (/customer_invoices_owner_id_invoice_number_key/i.test(message) || (error as any)?.code === '23505') {
        console.warn('Ignored harmless invoice constraint race during contract/invoice deletion');
        return;
      }
      throw new Error(message || '削除の保存に失敗しました。');
    }
  };

  const handleDeleteContract = async (id: string) => {
    if (!user) throw new Error('ログイン状態を確認してから、もう一度削除してください。');
    const current = contracts.find((contract) => contract.id === id);
    const supabase = getSupabase();
    if (supabase) {
      try {
        await clearContractForeignReferences(supabase, [id]);
      } catch {
        // ignore direct delete error
      }
    }
    matrixService.deleteContract(id);
    const nextContracts = matrixService.loadContracts();
    setContracts(nextContracts);
    recordActivityLog(
      'task_updated',
      `契約「${current?.title || id}」（契約相手: ${current?.counterpartyName || '未設定'}、状態: ${current?.status || '未設定'}）を削除しました`,
      '人間',
    );
    const nextLogs = loadActivityLogs();
    setActivityLogs(nextLogs);
    await saveWorkspaceAfterRecordDeletion(nextContracts, invoices, nextLogs);
  };

  const handleDeleteInvoice = async (id: string) => {
    if (!user) throw new Error('ログイン状態を確認してから、もう一度削除してください。');
    const current = invoices.find((invoice) => invoice.id === id);
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.from('customer_invoices').delete().eq('legacy_id', id);
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
        if (isUuid) {
          await supabase.from('customer_invoices').delete().eq('id', id);
        }
      } catch {
        // ignore direct delete error
      }
    }
    matrixService.deleteInvoice(id);
    const nextInvoices = matrixService.loadInvoices();
    setInvoices(nextInvoices);
    recordActivityLog(
      'task_updated',
      `請求「${current?.invoiceNumber || id}」件名「${current?.title || '請求書'}」、金額: ${current?.amount == null ? '未設定' : current.amount.toLocaleString() + '円'}、状態: ${current?.status || '未設定'}を削除しました`,
      '人間',
    );
    const nextLogs = loadActivityLogs();
    setActivityLogs(nextLogs);
    await saveWorkspaceAfterRecordDeletion(contracts, nextInvoices, nextLogs);
  };

  const handleUpdateAutomation = (id: string, updates: Partial<AutomationRule>) => {
    const updated = matrixService.normalizeAutomationRules(
      automations.map((rule) => rule.id === id ? { ...rule, ...updates } : rule)
    );
    setAutomations(updated);
    matrixService.saveAutomations(updated);
  };
  const handleAddAutomation = (rule: Omit<AutomationRule, 'id' | 'updatedAt'>) => {
    const newRule = matrixService.addAutomation(rule);
    setAutomations(matrixService.loadAutomations());
    recordActivityLog('task_created', '新しい自動化ルール「' + newRule.name + '」を登録しました', '人間');
    setActivityLogs(loadActivityLogs());
  };

  const handleDeleteAutomation = (id: string) => {
    const target = automations.find((a) => a.id === id);
    matrixService.deleteAutomation(id);
    setAutomations(matrixService.loadAutomations());
    if (target) {
      recordActivityLog('task_updated', '自動化ルール「' + target.name + '」を削除しました', '人間');
      setActivityLogs(loadActivityLogs());
    }
  };

  useEffect(() => {
    if (!user || !workspaceReady) return;
    const supabase = getSupabase();
    if (!supabase) return;

    let isMounted = true;
    let pollingTimer: number | null = null;
    let isCatchingUp = false;

    const processSubmission = (event: DiagnosisSubmissionAutomationEvent) => {
      if (!isMounted || !event?.id || processedDiagnosisSubmissionIdsRef.current.has(event.id)) return;
      const created = automationSubmissionHandlerRef.current(event);
      if (created) processedDiagnosisSubmissionIdsRef.current.add(event.id);
    };

    const catchUpMissedSubmissions = async () => {
      if (isCatchingUp) return;
      if (!hasCustomDiagnosisAutomationRef.current) return;
      isCatchingUp = true;
      try {
        const { data: diagnosisForms, error: formsError } = await supabase
          .from('diagnosis_forms')
          .select('id')
          .eq('form_type', 'diagnosis');
        if (formsError || !isMounted) {
          if (formsError) console.warn('Could not load diagnosis forms for automation catch-up:', formsError.message);
          return;
        }
        const formIds = (diagnosisForms || []).map((form) => form.id);
        if (formIds.length === 0) return;

        const pageSize = 100;
        let offset = 0;
        while (isMounted) {
          const { data: submissions, error } = await supabase
            .from('diagnosis_submissions')
            .select('id, form_id, lead_id, company_id, diagnosis_id')
            .in('form_id', formIds)
            .order('submitted_at', { ascending: true })
            .range(offset, offset + pageSize - 1);
          if (error || !isMounted) {
            if (error) console.warn('Could not catch up diagnosis submissions:', error.message);
            return;
          }
          const batch = submissions || [];
          batch.forEach((submission) => processSubmission(submission as DiagnosisSubmissionAutomationEvent));
          if (batch.length < pageSize) return;
          offset += pageSize;
        }
      } finally {
        isCatchingUp = false;
      }
    };

    // 初回マウント時に確実に未処理分を同期
    void catchUpMissedSubmissions();

    // 【Realtime廃止】WebSocket接続（/realtime/v1/websocket）による403 Forbiddenや再接続ループを解消するため、
    // Realtime購読（supabase.channel / subscribe）を完全廃止し、安全な3分ポーリング（REST API）のみで同期運用。
    pollingTimer = window.setInterval(() => {
      if (isMounted) void catchUpMissedSubmissions();
    }, 180000);

    return () => {
      isMounted = false;
      if (pollingTimer) {
        window.clearInterval(pollingTimer);
        pollingTimer = null;
      }
    };
  }, [user?.id, workspaceReady]);

  useEffect(() => {
    if (user && workspaceReady) {
      scheduleCoreWorkspacePreload();
    }
  }, [user?.id, workspaceReady]);

  if (isLoading || (user && !workspaceReady)) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300 space-y-3">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
        <p className="text-sm font-semibold tracking-wide">MST AI経営OS 読み込み中...</p>
      </div>
    );
  }

  // 認証前は業務データを一切表示せず、ログイン画面のみを表示
  if (!user) {
    return (
      <Suspense fallback={
        <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300 space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
          <p className="text-sm font-semibold tracking-wide">MST AI経営OS ログイン準備中...</p>
        </div>
      }>
        <AuthScreen 
          onOpenConfig={() => openModalWithHistory('config')} 
          onOpenRls={() => openModalWithHistory('rls')} 
        />
        <ConfigGuideModal
          isOpen={isConfigOpen}
          onClose={() => closeModalWithHistory('config')}
        />
        <RlsGuideModal
          isOpen={isRlsOpen}
          onClose={() => closeModalWithHistory('rls')}
        />
      </Suspense>
    );
  }

  const handleSwitchWorkspaceMode = (nextMode: WorkspaceMode) => {
    setWorkspaceMode(nextMode);
    persistWorkspaceMode(nextMode);
    if (nextMode === 'ashista') {
      if (!isAshistaWorkspaceTab(currentTab)) {
        handleNavigateWorkspaceTab('ashista_blog');
      }
    } else if (isAshistaWorkspaceTab(currentTab)) {
      handleNavigateWorkspaceTab('mst_dashboard');
    }
  };

  return (
    <AppShell
      currentTab={currentTab}
      onSelectTab={(tab) => {
        handleNavigateWorkspaceTab(tab);
      }}
      workspaceMode={workspaceMode}
      onSwitchWorkspaceMode={handleSwitchWorkspaceMode}
      pendingApprovalsCount={approvals.filter((a) => a.status === 'pending' && a.sourceAutomationId !== 'muse_api' && !a.id.startsWith('muse-appr-art-') && (a as any).approvalStage !== 'chat_draft').length}
      inboxAlertSummary={inboxAlertSummary}
      ashistaAttentionCount={ashistaAttentionCount}
      onOpenInboxChannel={(channel) => handleNavigateWorkspaceTab('inbox_hub', { inboxChannel: channel })}
      workspaceSyncStatus={workspaceSyncStatus}
      workspaceSaveError={workspaceSaveError}
      workspaceSyncErrorCount={workspaceSyncErrorCount}
      lastSuccessfulSyncAt={lastSuccessfulSyncAt}
      pageAssistantEmoji={pageAssistantMode.avatarEmoji}
      onOpenQuickAiDrawer={() => openModalWithHistory('quick_drawer')}
      onOpenProfile={() => openModalWithHistory('profile')}
      onOpenGlobalSearch={() => setIsGlobalSearchOpen(true)}
      onRetrySync={handleRetrySync}
      onOpenSyncErrorModal={() => {
        setIsSyncErrorDetailOpen(false);
        setIsSyncErrorModalOpen(true);
      }}
    >
      <Suspense fallback={<ViewLoadingFallback />}>
        {/* ================= SECTION 1: MST AI経営OS ================= */}
        {(currentTab === 'mst_dashboard' || currentTab === 'inflow_dashboard') && (
          <Dashboard
            onNavigateTab={(tab, options) => {
              if (tab === 'diagnoses') handleNavigateWorkspaceTab('mst_diagnoses', options);
              else handleNavigateWorkspaceTab(tab, options);
            }}
            onOpenCreate={handleOpenCreate}
            onOpenRls={() => openModalWithHistory('rls')}
            onStageTransitionTask={handleCrmStageTransition}
            tasks={tasks}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            contracts={contracts}
            invoices={invoices}
            pendingApprovalsCount={approvals.filter((a) => a.status === 'pending' && a.sourceAutomationId !== 'muse_api' && !a.id.startsWith('muse-appr-art-') && (a as any).approvalStage !== 'chat_draft').length}
            inboxAttentionCount={inboxAlertSummary.totalAttentionCount}
            onOpenSendCenter={(params) => openSendDrawer(params)}
          />
        )}

        {currentTab === 'inbox_hub' && (
          <UnifiedInboxView
            initialChannel={
              inboxTargetChannel || (lineInboxContact ? 'line' : 'forms')
            }
            initialLineUserId={lineInboxContact?.lineUserId}
            initialCompanyId={customerWorkspaceCompanyId}
            initialLeadId={customerWorkspaceContext?.leadId}
            onClearCompanyFilter={() => setCustomerWorkspaceContext(undefined)}
            onNavigateTab={(tab, options) => handleNavigateWorkspaceTab(tab, options)}
            onOpenSendCenter={(params) => {
              openSendDrawer({
                kind: params.sendKind || 'form',
                companyId: params.companyId || customerWorkspaceCompanyId || '',
                contactId: params.contactId,
                formId: params.formId,
              });
            }}
            onOpenCustomerWorkspace={(companyId, destination) => {
              if (destination === 'deals') {
                handleNavigateWorkspaceTab('deals', { context: { companyId } });
                return;
              }
              if (destination === 'support_meetings') {
                handleNavigateWorkspaceTab('customer_operations', {
                  context: { companyId, opsTab: 'services', supportSection: 'meetings' },
                });
                return;
              }
              handleNavigateWorkspaceTab('customer_operations', {
                context: { companyId, opsTab: destination === 'services' ? 'services' : undefined },
              });
            }}
          />
        )}

        {currentTab === 'unified_calendar' && (
          <IntegratedCalendarWorkspace
            invoices={invoices}
            contracts={contracts}
            tasks={tasks}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
            onOpenCustomerWorkspace={(companyId, destination, recordContext) => {
              if (destination === 'send') {
                openSendDrawer({
                  kind: 'deal',
                  companyId,
                  dealId: recordContext?.dealId,
                });
                return;
              }
              const nextTab =
                destination === 'deals'
                  ? 'deals'
                  : destination === 'customer_operations'
                  ? 'customer_operations'
                  : destination === 'documents'
                  ? 'document_templates'
                  : 'customer_operations';
              handleNavigateWorkspaceTab(nextTab, {
                context: {
                  companyId,
                  leadId: recordContext?.leadId,
                  dealId: recordContext?.dealId,
                },
              });
            }}
          />
        )}

        {currentTab === 'mst_diagnoses' && (
          <DiagnosisManager
            key={`${customerWorkspaceCompanyId || 'all'}:${customerWorkspaceContext?.leadId || ''}:${customerWorkspaceContext?.section || ''}`}
            onOpenRls={() => openModalWithHistory('rls')}
            initialLeadId={customerWorkspaceContext?.leadId}
            initialCompanyId={customerWorkspaceContext?.companyId}
            initialSection={customerWorkspaceContext?.section}
            onOpenSendCenter={(formId, _url, kind) => {
              openSendDrawer({
                kind,
                companyId: customerWorkspaceCompanyId || '',
                formId,
              });
            }}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}

        {currentTab === 'deal_invitations' && <CommunicationSendCenter variant="page" initialKind="deal" initialMode="send" onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)} />}
        {currentTab === 'customer_meeting_invitations' && <CommunicationSendCenter variant="page" initialKind="customer_meeting" initialMode="send" onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)} />}
        {currentTab === 'communication_send' && (
          <CommunicationSendCenter
            variant="page"
            initialMode={customerWorkspaceContext?.sendMode}
            initialKind={customerWorkspaceContext?.documentId ? "document" : customerWorkspaceContext?.sendKind || "form"}
            initialCompanyId={customerWorkspaceContext?.companyId}
            initialDocumentId={customerWorkspaceContext?.documentId}
            initialFormId={customerWorkspaceContext?.formId}
            initialDealId={customerWorkspaceContext?.dealId}
            initialContactId={customerWorkspaceContext?.contactId}
            originTab={sendOriginContext?.tab}
            originTabLabel={sendOriginContext?.tabLabel}
            onReturnToOrigin={() => {
              if (sendOriginContext) {
                const origin = sendOriginContext;
                setSendOriginContext(null);
                handleNavigateWorkspaceTab(origin.tab, {
                  context: origin.customerWorkspaceContext,
                });
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: origin.scrollY || 0, behavior: 'smooth' });
                }
              }
            }}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}

        {['companies', 'products'].includes(currentTab) && (
          <TableManager
            currentTable={currentTab as TableKey}
            onTableChange={(tab) => handleNavigateWorkspaceTab(tab)}
            onOpenRls={() => openModalWithHistory('rls')}
            onOpenCustomerWorkspace={(companyId, destination, recordContext) => {
              if (destination === 'send_history') {
                handleNavigateWorkspaceTab('communication_send', {
                  context: {
                    companyId: companyId || undefined,
                    dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                    contactId: recordContext?.contactId,
                    leadId: recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId,
                  },
                });
                return;
              }
              if (destination === 'send') {
                openSendDrawer({
                  kind: recordContext?.tableKey === 'deals' ? 'deal' : recordContext?.tableKey === 'customers' ? 'customer_meeting' : recordContext?.tableKey === 'prospects' || recordContext?.tableKey === 'leads' ? 'announcement' : 'form',
                  companyId,
                  dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                  contactId: recordContext?.contactId,
                });
                return;
              }
              const resolvedLeadId = recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId;
              const resolvedDealId = recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined;
              const docType: 'invoice' | 'proposal' | 'estimate' | 'contract' | 'monthly_report' | undefined =
                destination === 'diagnoses'
                  ? 'proposal'
                  : destination === 'documents' && recordContext?.tableKey === 'deals'
                  ? 'estimate'
                  : destination === 'documents' && recordContext?.tableKey === 'customers'
                  ? 'invoice'
                  : undefined;

              const nextContext = {
                companyId,
                leadId: resolvedLeadId,
                dealId: resolvedDealId,
                documentType: docType,
                opsTab: destination === 'support_meetings' ? ('services' as const) : undefined,
                supportSection: destination === 'support_meetings' ? ('meetings' as const) : undefined,
                section: undefined,
                formId: undefined,
                contactId: recordContext?.contactId,
              };
              if (destination === 'forms') {
                handleNavigateWorkspaceTab('inbox_hub', { inboxChannel: 'forms', context: nextContext });
              } else {
                handleNavigateWorkspaceTab(
                  destination === 'documents' || destination === 'diagnoses'
                    ? 'document_templates'
                    : 'customer_operations',
                  { context: nextContext }
                );
              }
            }}
            onOpenProductHub={() => handleNavigateWorkspaceTab('product_hub')}
            onProductsCatalogChanged={() => {
              void syncAllProductsBidirectionally(matrixService.loadProducts()).then((synced) => {
                matrixService.saveProducts(synced);
                setProducts(synced);
              });
            }}
          />
        )}

        {(currentTab === 'leads' || currentTab === 'deals' || currentTab === 'customers') && (
          <SalesPipelineHub
            activeTab={currentTab}
            onTabChange={(tab) => handleNavigateWorkspaceTab(tab)}
            onOpenRls={() => openModalWithHistory('rls')}
            onOpenCustomerWorkspace={(companyId, destination, recordContext) => {
              if (destination === 'send_history') {
                handleNavigateWorkspaceTab('communication_send', {
                  context: {
                    companyId: companyId || undefined,
                    dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                    contactId: recordContext?.contactId,
                    leadId: recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId,
                  },
                });
                return;
              }
              if (destination === 'send') {
                openSendDrawer({
                  kind: recordContext?.tableKey === 'deals' ? 'deal' : recordContext?.tableKey === 'customers' ? 'customer_meeting' : recordContext?.tableKey === 'prospects' || recordContext?.tableKey === 'leads' ? 'announcement' : 'form',
                  companyId,
                  dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                  contactId: recordContext?.contactId,
                });
                return;
              }
              const resolvedLeadId = recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId;
              const resolvedDealId = recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined;
              const docType: 'invoice' | 'proposal' | 'estimate' | 'contract' | 'monthly_report' | undefined =
                destination === 'diagnoses'
                  ? 'proposal'
                  : destination === 'documents' && recordContext?.tableKey === 'deals'
                  ? 'estimate'
                  : destination === 'documents' && recordContext?.tableKey === 'customers'
                  ? 'invoice'
                  : undefined;

              const nextContext = {
                companyId,
                leadId: resolvedLeadId,
                dealId: resolvedDealId,
                documentType: docType,
                opsTab: destination === 'support_meetings' ? ('services' as const) : undefined,
                supportSection: destination === 'support_meetings' ? ('meetings' as const) : undefined,
                section: undefined,
                formId: undefined,
                contactId: recordContext?.contactId,
              };
              if (destination === 'forms') {
                handleNavigateWorkspaceTab('inbox_hub', { inboxChannel: 'forms', context: nextContext });
              } else {
                handleNavigateWorkspaceTab(
                  destination === 'documents' || destination === 'diagnoses'
                    ? 'document_templates'
                    : 'customer_operations',
                  { context: nextContext }
                );
              }
            }}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}

        {/* ================= SECTION 2: PRODUCT PLANNING MEMOS ================= */}
        {currentTab === 'product_hub' && (
          <ProductProjectHub
            activeTab="product_hub"
            onTabChange={(tab) => handleNavigateWorkspaceTab(tab)}
            products={products}
            contracts={contracts}
            invoices={invoices}
            tools={tools}
            tasks={tasks}
            projects={projects}
            character={chatCharacter}
            userProfile={userProfile}
            onAddProduct={handleAddProduct}
            onUpdateProduct={handleUpdateProduct}
            onReorderProducts={handleReorderProducts}
            onDeleteProduct={handleDeleteProduct}
            onRestoreProduct={handleRestoreProduct}
            onPublishProduct={handlePublishProduct}
            onRecordUsage={handleRecordUsage}
            onAddProjectWithTasks={(newProject, newTasks) => {
              setProjects([newProject, ...projects]);
              saveProjects([newProject, ...projects]);
              const mergedProjectTasks = deduplicateWorkspaceTasks([...tasks, ...newTasks]);
              setTasks(mergedProjectTasks);
              saveTasks(mergedProjectTasks);
              recordActivityLog('project_created', `新商品プロジェクト「${newProject.name}」を作成`, 'AI社長');
              setActivityLogs(loadActivityLogs());
            }}
            onCreateProject={handleCreateProject}
            onUpdateProject={handleUpdateProject}
            onDeleteProject={handleDeleteProject}
            onNavigateToTasksWithFilter={(projId) => {
              setSelectedProjectIdForTasks(projId);
              setSelectedTaskWorkspaceSection('tasks');
              handleNavigateWorkspaceTab('ai_tasks');
            }}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}

        {currentTab === 'materials_hub' && (
          <MaterialsUnifiedHub
            initialSection={customerWorkspaceContext?.materialsSection}
            products={products}
            userId={user?.id}
            knowledgeItems={knowledgeItems}
            selectedKnowledgeItemId={selectedKnowledgeItemId}
            onSaveKnowledge={handleSaveKnowledgeItem}
            onDeleteKnowledge={handleDeleteKnowledgeItem}
            onSyncOfficialKnowledge={handleSyncOfficialKnowledge}
            onUploadKnowledgeAttachment={handleUploadKnowledgeAttachment}
            onDownloadKnowledgeAttachment={handleDownloadKnowledgeAttachment}
            onDeleteKnowledgeAttachment={handleRemoveKnowledgeAttachment}
            onNavigateTab={(tab, options) => handleNavigateWorkspaceTab(tab, options)}
            onEditDocument={(doc) => {
              handleNavigateWorkspaceTab('document_templates', {
                context: {
                  companyId: doc.company_id || undefined,
                  leadId: doc.lead_id || undefined,
                  dealId: doc.deal_id || undefined,
                  documentId: doc.id,
                  docView: 'editor' as const,
                },
              });
            }}
            onCreateNewDocument={() => {
              handleNavigateWorkspaceTab('document_templates', {
                context: { docView: 'editor' as const },
              });
            }}
            onOpenSendDocument={(companyId, documentId) => {
              openSendDrawer({ kind: 'document', companyId, documentId });
            }}
          />
        )}

        {currentTab === 'custom_lists' && (
          <CommunicationSendCenter
            variant="page"
            initialMode="segments"
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}

        {currentTab === 'customer_operations' && (
          <SalesOperationsWorkspace
            tab="operations"
            initialOpsTab={customerWorkspaceContext?.opsTab}
            initialSupportSection={customerWorkspaceContext?.supportSection}
            companyId={customerWorkspaceCompanyId}
            invoices={invoices}
            tasks={tasks}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onClearCompanyFilter={() => setCustomerWorkspaceContext(undefined)}
            onOperationalRecordsChange={(nextContracts, nextInvoices) => {
              setContracts(nextContracts);
              setInvoices(nextInvoices);
            }}
            onDeleteContract={handleDeleteContract}
            onDeleteInvoice={handleDeleteInvoice}
            onMilestoneReached={handleServiceMilestoneReached}
            onContractSigned={handleOperationalContractSigned}
            onInvoiceOverdue={handleOperationalInvoiceOverdue}
            onOpenInvoiceDocuments={(companyId, documentId) => {
              openSendDrawer({
                kind: 'document',
                companyId,
                documentId,
              });
            }}
            onNavigateTab={(tab, contextOverride) =>
              handleNavigateWorkspaceTab(tab, contextOverride ? { context: contextOverride } : undefined)
            }
          />
        )}


        {currentTab === 'document_templates' && (() => {
          const docSubView: 'list' | 'editor' =
            customerWorkspaceContext?.docView ??
            ((customerWorkspaceContext?.documentId ||
              customerWorkspaceContext?.dealId ||
              customerWorkspaceContext?.documentType)
              ? 'editor'
              : 'list');

          const openDocumentList = () => {
            handleNavigateWorkspaceTab('document_templates', {
              context: customerWorkspaceCompanyId
                ? { companyId: customerWorkspaceCompanyId, docView: 'list' as const }
                : { docView: 'list' as const },
            });
          };

          const openNewDocumentEditor = () => {
            handleNavigateWorkspaceTab('document_templates', {
              context: {
                ...(customerWorkspaceCompanyId ? { companyId: customerWorkspaceCompanyId } : {}),
                ...(customerWorkspaceContext?.leadId ? { leadId: customerWorkspaceContext.leadId } : {}),
                ...(customerWorkspaceContext?.dealId ? { dealId: customerWorkspaceContext.dealId } : {}),
                docView: 'editor' as const,
              },
            });
          };

          const openExistingDocumentEditor = (doc: Record<string, any>) => {
            handleNavigateWorkspaceTab('document_templates', {
              context: {
                companyId: doc.company_id || customerWorkspaceCompanyId || undefined,
                leadId: doc.lead_id || undefined,
                dealId: doc.deal_id || undefined,
                documentId: doc.id,
                docView: 'editor' as const,
              },
            });
          };

          return (
            <div className="space-y-4">
              {/* Slim Workspace Header + 2-Screen Mode Switcher */}
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-[19px] font-bold text-slate-800 tracking-tight whitespace-nowrap">見積・契約・書類</h1>
                  <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs" role="tablist" aria-label="書類ワークスペース切替">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={docSubView === 'list'}
                      onClick={openDocumentList}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        docSubView === 'list'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-purple-600" />
                      <span>書類一覧</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={docSubView === 'editor'}
                      onClick={() => {
                        if (docSubView === 'editor') return;
                        openNewDocumentEditor();
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        docSubView === 'editor'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FilePlus2 className="h-3.5 w-3.5 text-purple-600" />
                      <span>作成・編集</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleNavigateWorkspaceTab('communication_send')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Send className="h-3.5 w-3.5 text-slate-500" />
                    <span>送信履歴</span>
                  </button>
                </div>
              </div>

              {docSubView === 'list' ? (
                <SalesOperationsWorkspace
                  tab="documents"
                  hidePageTitle
                  companyId={customerWorkspaceCompanyId}
                  leadId={customerWorkspaceContext?.leadId}
                  dealId={customerWorkspaceContext?.dealId}
                  onClearCompanyFilter={() => setCustomerWorkspaceContext({ docView: 'list' })}
                  onCreateNewDocument={openNewDocumentEditor}
                  onEditDocument={openExistingDocumentEditor}
                  onOpenInvoiceDocuments={(companyId, documentId) => {
                    openSendDrawer({ kind: 'document', companyId, documentId });
                  }}
                  onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
                />
              ) : (
                <DocumentTemplateView
                  key={`${customerWorkspaceCompanyId || 'all'}:${customerWorkspaceContext?.leadId || ''}:${customerWorkspaceContext?.dealId || ''}:${customerWorkspaceContext?.documentType || ''}:${customerWorkspaceContext?.documentId || 'new'}`}
                  initialCompanyId={customerWorkspaceCompanyId}
                  initialLeadId={customerWorkspaceContext?.leadId}
                  initialDealId={customerWorkspaceContext?.dealId}
                  initialDocumentType={customerWorkspaceContext?.documentType}
                  initialDocumentId={customerWorkspaceContext?.documentId}
                  onBackToList={openDocumentList}
                  onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
                  onOpenSendCenter={(params) => {
                    openSendDrawer({
                      kind: 'document',
                      companyId: params.companyId || customerWorkspaceCompanyId || '',
                      documentId: params.documentId,
                      dealId: params.dealId || customerWorkspaceContext?.dealId,
                      contactId: params.contactId || customerWorkspaceContext?.contactId,
                    });
                  }}
                />
              )}
            </div>
          );
        })()}

        {(currentTab === 'contacts' || currentTab === 'prospects') && (
          <MarketingLeadListHub
            activeTab={currentTab === 'prospects' ? 'prospects' : 'contacts'}
            onTabChange={(tab) => handleNavigateWorkspaceTab(tab)}
            onOpenLineInbox={(contactId, lineUserId) => {
              handleNavigateWorkspaceTab('inbox_hub', { inboxChannel: 'line', lineUserId });
              setLineInboxContact({ contactId, lineUserId });
            }}
            onOpenEmailSend={(contactId, companyId) => {
              openSendDrawer({
                kind: 'announcement',
                companyId: companyId || '',
                contactId,
                channel: 'email',
              });
            }}
            onOpenCustomerWorkspace={(companyId, destination, recordContext) => {
              if (destination === 'send_history') {
                handleNavigateWorkspaceTab('communication_send', {
                  context: {
                    companyId: companyId || undefined,
                    dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                    contactId: recordContext?.contactId,
                    leadId: recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId,
                  },
                });
                return;
              }
              if (destination === 'send') {
                openSendDrawer({
                  kind: recordContext?.tableKey === 'deals' ? 'deal' : recordContext?.tableKey === 'customers' ? 'customer_meeting' : recordContext?.tableKey === 'prospects' || recordContext?.tableKey === 'leads' ? 'announcement' : 'form',
                  companyId,
                  dealId: recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined,
                  contactId: recordContext?.contactId,
                });
                return;
              }
              const resolvedLeadId = recordContext?.tableKey === 'leads' ? recordContext.recordId : recordContext?.leadId;
              const resolvedDealId = recordContext?.tableKey === 'deals' ? recordContext.recordId : undefined;
              const docType: 'invoice' | 'proposal' | 'estimate' | 'contract' | 'monthly_report' | undefined =
                destination === 'diagnoses'
                  ? 'proposal'
                  : destination === 'documents' && recordContext?.tableKey === 'deals'
                  ? 'estimate'
                  : destination === 'documents' && recordContext?.tableKey === 'customers'
                  ? 'invoice'
                  : undefined;

              const nextContext = {
                companyId,
                leadId: resolvedLeadId,
                dealId: resolvedDealId,
                documentType: docType,
                section: undefined,
                formId: undefined,
                contactId: recordContext?.contactId,
              };
              if (destination === 'forms') {
                handleNavigateWorkspaceTab('inbox_hub', { inboxChannel: 'forms', context: nextContext });
              } else {
                handleNavigateWorkspaceTab(
                  destination === 'documents' || destination === 'diagnoses'
                    ? 'document_templates'
                    : 'customer_operations',
                  { context: nextContext }
                );
              }
            }}
            onOpenRls={() => openModalWithHistory('rls')}
            onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)}
          />
        )}


        {currentTab === 'ai_acquisition' && (
          <AIAcquisitionOperationsView
            initialTab={acquisitionTargetTab || 'strategy'}
            initialMediaSubTab={ownMediaSubTab}
            initialSeoSubMode={seoSubMode}
            onRouteChange={({ acquisitionTab, mediaTab, seoView }) => {
              if (acquisitionTab !== undefined) setAcquisitionTargetTab(acquisitionTab);
              if (mediaTab !== undefined) setOwnMediaSubTab(mediaTab);
              if (seoView !== undefined) setSeoSubMode(seoView);
            }}
            onSendPresidentSummary={(summary) => {
              handleNavigateWorkspaceTab('ai_chat');
              void handleSendMessage(summary, 'president');
            }}
            onCreateTask={handleCreateTask}
            onNavigateTab={(tab, options) => handleNavigateWorkspaceTab(tab, options)}
          />
        )}

        {currentTab === 'marketing_automation' && (
          <MarketingAutomationPrototypeView scenarios={marketingScenarios} onScenariosChange={handleUpdateMarketingScenarios} onNavigateTab={(tab) => handleNavigateWorkspaceTab(tab)} lineInboxContact={lineInboxContact} />
        )}

        {/* ================= SECTION 3: AI PRESIDENT & STRATEGY ================= */}
        

        {currentTab === 'ai_chat' && (
          <ChatView
            character={chatCharacter}
            roleOverrides={aiModelSettings.roleOverrides}
            characters={characters}
            onSelectCharacter={handleSelectChatCharacter}
            userProfile={userProfile}
            messages={messages}
            onSendMessage={handleSendMessage}
            selectedWorkModeId={activeWorkModeId}
            onSelectWorkMode={handleSelectWorkMode}
            onClearMessages={handleClearMessages}
            onUpdateUserProfile={handleUpdateUserProfile}
            isStreaming={isStreaming}
            onStopStreaming={handleStopStreaming}
            onOpenPlanProposal={(plan) => {
              setActivePlanForModal(plan);
              openModalWithHistory('plan');
            }}
            onRecordUsage={handleRecordUsage}
          />
        )}

        {currentTab === 'ai_knowledge' && (
          <KnowledgeHubView
            items={knowledgeItems}
            loading={!workspaceReady}
            onSave={handleSaveKnowledgeItem}
            onDelete={handleDeleteKnowledgeItem}
            onSyncOfficialKnowledge={handleSyncOfficialKnowledge}
            selectedItemId={selectedKnowledgeItemId}
            onUploadAttachment={handleUploadKnowledgeAttachment}
            onDownloadAttachment={handleDownloadKnowledgeAttachment}
            onDeleteAttachment={handleRemoveKnowledgeAttachment}
            knowledgeAutoApprove={Boolean(aiModelSettings.knowledgeAutoApprove)}
            onToggleKnowledgeAutoApprove={(enabled) => {
              updateAiModelSettings({ ...aiModelSettings, knowledgeAutoApprove: enabled });
            }}
          />
        )}

        {(currentTab === 'ai_tasks' || currentTab === 'ai_projects') && (
          <TasksView
            tasks={tasks}
            projects={projects}
            characters={characters}
            roleOverrides={aiModelSettings.roleOverrides}
            selectedProjectId={selectedProjectIdForTasks}
            onClearProjectFilter={() => setSelectedProjectIdForTasks(null)}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onDeleteCompletedTasks={handleDeleteCompletedTasks}
            onBatchDeleteTasks={handleBatchDeleteTasks}
            onRunTask={handleRunAssignedTask}
            onUploadAttachment={handleUploadTaskAttachment}
            onDownloadAttachment={handleDownloadTaskAttachment}
            onDeleteAttachment={handleRemoveTaskAttachment}
            onOpenKnowledgeItem={(id) => {
              setSelectedKnowledgeItemId(id);
              handleNavigateWorkspaceTab('ai_knowledge');
            }}
            onRequestApproval={handleRequestApproval}
            approvals={approvals.filter((a) => a.sourceAutomationId !== 'muse_api' && !a.id.startsWith('muse-appr-art-'))}
            activityLogs={activityLogs}
            onResolveApproval={handleResolveApproval}
            onDeleteApproval={handleDeleteApproval}
            onBatchDeleteApprovals={handleBatchDeleteApprovals}
            onClearApprovals={handleClearApprovals}
            onDeleteActivityLog={handleDeleteActivityLog}
            onBatchDeleteActivityLogs={handleBatchDeleteActivityLogs}
            onClearActivityLogs={handleClearActivityLogs}
            initialSection={selectedTaskWorkspaceSection === 'logs' ? 'logs' : 'tasks'}
            onSectionChange={(section) => setSelectedTaskWorkspaceSection(section)}
            onNavigateTab={(tab, options) => handleNavigateWorkspaceTab(tab, options)}
          />
        )}

        {currentTab === 'ai_approvals' && (
          <div className="space-y-6">
            <ApprovalsView
              tasks={tasks}
              approvals={approvals.filter((a) => a.sourceAutomationId !== 'muse_api' && !a.id.startsWith('muse-appr-art-') && (a as any).approvalStage !== 'chat_draft')}
              activityLogs={activityLogs}
              onResolveApproval={handleResolveApproval}
              onDeleteApproval={handleDeleteApproval}
              onBatchDeleteApprovals={handleBatchDeleteApprovals}
              onClearApprovals={handleClearApprovals}
              onDeleteActivityLog={handleDeleteActivityLog}
              onBatchDeleteActivityLogs={handleBatchDeleteActivityLogs}
              onClearActivityLogs={handleClearActivityLogs}
              onOpenKillSwitch={() => setIsKillSwitchModalOpen(true)}
              initialTab="approvals"
            />
            <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-6">
              <MuseIntegrationView
                mode="approvals_only"
                onActionsDeleted={(deletedIds) => {
                  if (deletedIds.length === 0) return;
                  const deletedSet = new Set(deletedIds);
                  setApprovals((prev) => {
                    const next = prev.filter((a) => !deletedSet.has(a.id));
                    saveApprovals(next);
                    return next;
                  });
                }}
                onKnowledgeOrRuleApplied={(actionType) => {
                  if (
                    user &&
                    (actionType === 'automation_rule_change' ||
                      actionType === 'knowledge_create' ||
                      actionType === 'knowledge_update' ||
                      actionType === 'task_upsert' ||
                      actionType === 'article_publish')
                  ) {
                    void reloadWorkspaceFromCloudPurely(user.id)
                      .then((data) => hydrateWorkspaceState(data))
                      .catch(() => {});
                  }
                }}
              />
            </div>
          </div>
        )}

        {currentTab === 'admin_settings' && (
          <AdminSettingsView
            characters={characters}
            roleOverrides={aiModelSettings.roleOverrides}
            defaultModelSetting={aiModelSettings.defaultSetting}
            onEditRole={(roleId) => {
              setEditingRoleId(roleId);
              openModalWithHistory('role_editor');
            }}
            onEditCharacter={(charId) => {
              setEditingCharacterId(charId);
              openModalWithHistory('character_editor');
            }}
            onCreateCharacter={handleCreateNewCharacter}
            onOpenModelSettings={() => openModalWithHistory('model_settings')}
            onOpenPricing={() => openModalWithHistory('pricing')}
            onOpenKillSwitch={() => setIsKillSwitchModalOpen(true)}
            onOpenBackup={() => openModalWithHistory('backup')}
            onOpenConfig={() => openModalWithHistory('config')}
            onOpenRls={() => openModalWithHistory('rls')}
            onOpenProfile={() => openModalWithHistory('profile')}
            killSwitchRefreshKey={killSwitchRefreshKey}
          />
        )}

        {currentTab === 'automations' && (
          <AutomationView
            automations={automations}
            activityLogs={activityLogs}
            onUpdateAutomation={handleUpdateAutomation}
            onAddAutomation={handleAddAutomation}
            onDeleteAutomation={handleDeleteAutomation}
          />
        )}

        {currentTab === 'muse_integration' && (
          <MuseIntegrationView
            mode="settings"
            onOpenApprovals={() => handleNavigateWorkspaceTab('ai_approvals')}
            onOpenArticles={() =>
              handleNavigateWorkspaceTab('ai_acquisition', {
                acquisitionTab: 'media',
                mediaTab: 'articles',
              })
            }
            onKnowledgeOrRuleApplied={(actionType) => {
              if (
                user &&
                (actionType === 'automation_rule_change' ||
                  actionType === 'knowledge_create' ||
                  actionType === 'knowledge_update' ||
                  actionType === 'task_upsert' ||
                  actionType === 'article_publish')
              ) {
                void reloadWorkspaceFromCloudPurely(user.id)
                  .then((data) => hydrateWorkspaceState(data))
                  .catch(() => {});
              }
            }}
          />
        )}

        {(currentTab === 'ashista_inbox' || currentTab === 'ashista_inquiries') && (
          <AshistaInboxView onSummaryUpdated={() => void refreshAshistaInboxSummary()} />
        )}
        {currentTab === 'ashista_blog' && <AshistaBlogManagerView />}
        {currentTab === 'ashista_line' && <AshistaLineManagerView />}


      {/* Global Modals */}
      {isGlobalSearchOpen && (
        <Suspense fallback={null}>
          <GlobalSearchModal
            isOpen={isGlobalSearchOpen}
            onClose={() => setIsGlobalSearchOpen(false)}
            onNavigateTab={(tab, options) => handleNavigateWorkspaceTab(tab, options)}
            onOpenProfile={() => openModalWithHistory('profile')}
            tasks={tasks}
            projects={projects}
            knowledgeItems={knowledgeItems}
          />
        </Suspense>
      )}
      {isKillSwitchModalOpen && (
        <KillSwitchModal
          isOpen={isKillSwitchModalOpen}
          onClose={() => setIsKillSwitchModalOpen(false)}
          onControlsUpdated={() => setKillSwitchRefreshKey((k) => k + 1)}
        />
      )}
      {isSyncErrorModalOpen && (() => {
        const formattedSyncError = formatHumanError(
          workspaceSaveError,
          'データの同期中に問題が起きました。通信状態をご確認のうえ再試行してください。',
        );
        return (
          <ModalShell
            title="接続・同期エラーの確認"
            onClose={() => {
              setIsSyncErrorDetailOpen(false);
              setIsSyncErrorModalOpen(false);
            }}
            maxWidthClass="max-w-lg"
          >
            <div className="p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-rose-100 text-rose-600 shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-bold text-slate-900">
                    同期エラー（{Math.max(1, workspaceSyncErrorCount)}件）
                  </h3>
                  <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                    {formattedSyncError.summary}
                  </p>
                  {lastSuccessfulSyncAt && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      最後に成功した日時: {new Date(lastSuccessfulSyncAt).toLocaleString('ja-JP')}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSyncRecovering}
                  onClick={handleRetrySync}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncRecovering ? 'animate-spin' : ''}`} />
                  <span>{isSyncRecovering ? '同期を実行中...' : 'もう一度同期を試す'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncRecovering}
                  onClick={handleForceReloadFromCloud}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 px-4 py-2.5 text-xs font-bold text-amber-900 transition cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>最新データを再取得する</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSyncErrorDetailOpen(false);
                    setIsSyncErrorModalOpen(false);
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600 transition cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </ModalShell>
        );
      })()}

      <ConfigGuideModal
        isOpen={isConfigOpen}
        onClose={() => closeModalWithHistory('config')}
      />

      <RlsGuideModal
        isOpen={isRlsOpen}
        onClose={() => closeModalWithHistory('rls')}
      />

      {quickCreateOpen && (
        <RecordFormModal
          isOpen={quickCreateOpen}
          tableKey={quickCreateTable}
          editRecord={null}
          onClose={() => closeModalWithHistory('quick_create')}
          onSuccess={() => {
            if (currentTab !== quickCreateTable) {
              handleNavigateWorkspaceTab(quickCreateTable as UnifiedNavTab);
            }
          }}
        />
      )}

      {/* AI President Modals */}
      {isCharacterEditorOpen && editingCharacter && (
        <ModalShell title="専門AIの編集" onClose={() => closeModalWithHistory('character_editor')}>
          <CharacterEditor
            key={editingCharacter.id}
            character={editingCharacter}
            userProfile={userProfile}
            defaultModelSetting={aiModelSettings.defaultSetting}
            onSaveCharacter={handleSaveCharacter}
            onDeleteCharacter={handleDeleteCharacter}
            onDuplicateCharacter={handleDuplicateCharacter}
            onStartChat={(char) => {
              handleSelectCharacter(char.id);
              closeModalWithHistory('character_editor');
              handleNavigateWorkspaceTab('ai_chat');
            }}
            onClose={() => closeModalWithHistory('character_editor')}
            onRecordUsage={handleRecordUsage}
          />
        </ModalShell>
      )}

      {editingRoleId && (
        <RoleAIEditor
          key={editingRoleId}
          mode={getAIWorkMode(editingRoleId)}
          override={aiModelSettings.roleOverrides[editingRoleId] ?? {}}
          defaultSetting={aiModelSettings.defaultSetting}
          statuses={providerStatuses}
          onSave={(override) => handleSaveRoleOverride(editingRoleId, override)}
          onReset={() => handleSaveRoleOverride(editingRoleId, null)}
          onClose={() => closeModalWithHistory('role_editor')}
        />
      )}

      {isModelSettingsOpen && (
        <ModelSettingsModal
          defaultSetting={aiModelSettings.defaultSetting}
          onSave={(defaultSetting) => {
            updateAiModelSettings({ ...aiModelSettings, defaultSetting, defaultSettingUpdatedAt: Date.now() });
            closeModalWithHistory('model_settings');
          }}
          onClose={() => closeModalWithHistory('model_settings')}
        />
      )}

      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-4xl my-6 rounded-3xl bg-slate-50 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => closeModalWithHistory('profile')}
              className="sticky top-3 float-right mr-3 z-10 p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-900 shadow-xs cursor-pointer"
              aria-label="閉じる"
            >
              ✕
            </button>
            <UserProfileEditor
              userProfile={userProfile}
              initialTab="company"
              onSaveProfile={(prof) => {
                handleUpdateUserProfile(prof);
              }}
            />
          </div>
        </div>
      )}

      {activePlanForModal && (
        <PlanRegistrationModal
          plan={activePlanForModal}
          isOpen={true}
          onClose={() => closeModalWithHistory('plan')}
          characters={characters}
          roleOverrides={aiModelSettings.roleOverrides}
          onConfirmRegistration={(pName, pObj, pPri, pDue, pTasks) => {
            const newProject: Project = {
              id: `proj-${Date.now()}`,
              name: pName,
              objective: pObj,
              status: 'in_progress',
              priority: pPri,
              dueDate: pDue,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            setProjects([newProject, ...projects]);
            saveProjects([newProject, ...projects]);

            const generatedTasks: TaskItem[] = pTasks.map((t, idx) => ({
              id: `task-${Date.now()}-${idx}`,
              projectId: newProject.id,
              sourceCategory: 'ai_president',
              title: t.title,
              description: t.description,
              status: 'waiting',
              priority: t.priority,
              assignee: t.assignee,
              completionCriteria: t.completionCriteria,
              createdAt: Date.now() + idx,
              updatedAt: Date.now() + idx,
            }));
            const nextPlanTasks = deduplicateWorkspaceTasks([...tasks, ...generatedTasks]);
            setTasks(nextPlanTasks);
            saveTasks(nextPlanTasks);

            recordActivityLog(
              'plan_imported',
              `AI社長提案の計画「${pName}」からプロジェクトと${pTasks.length}件のタスクを登録しました`,
              'AI社長'
            );
            setActivityLogs(loadActivityLogs());
            closeModalWithHistory('plan');
            handleNavigateWorkspaceTab('ai_tasks');
          }}
        />
      )}

      {isPricingModalOpen && (
        <PricingSettingsModal
          isOpen={isPricingModalOpen}
          onClose={() => closeModalWithHistory('pricing')}
          pricingRates={pricingRates}
          tokenUsageRecords={tokenUsageRecords}
          onSavePricingRates={handleSavePricingRates}
          onClearUsageRecords={handleClearUsageRecords}
        />
      )}

      {isBackupModalOpen && (
        <BackupModal
          isOpen={isBackupModalOpen}
          onClose={() => closeModalWithHistory('backup')}
          characters={characters}
          userProfile={userProfile}
          projects={projects}
          tasks={tasks}
          approvals={approvals}
          activityLogs={activityLogs}
          topGoal={topGoal}
          pricingRates={pricingRates}
          tokenUsageRecords={tokenUsageRecords}
          knowledgeItems={knowledgeItems}
          workModeHistories={workModeHistories}
          marketingScenarios={marketingScenarios}
          onRestoreData={(restored) => {
            if (restored.characters) {
              setCharacters(restored.characters);
              saveCharacters(restored.characters);
            }
            if (restored.userProfile) {
              setUserProfile(restored.userProfile);
              saveUserProfile(restored.userProfile);
            }
            if (restored.projects) {
              setProjects(restored.projects);
              saveProjects(restored.projects);
            }
            if (restored.tasks) {
              const dedupedRestoredTasks = deduplicateWorkspaceTasks(restored.tasks);
              setTasks(dedupedRestoredTasks);
              saveTasks(dedupedRestoredTasks);
            }
            if (restored.approvals) {
              setApprovals(restored.approvals);
              saveApprovals(restored.approvals);
            }
            if (restored.activityLogs) {
              setActivityLogs(restored.activityLogs);
              saveActivityLogs(restored.activityLogs);
            }
            if (restored.topGoal) {
              setTopGoal(restored.topGoal);
              saveTopGoal(restored.topGoal);
            }
            if (restored.pricingRates) {
              setPricingRates(restored.pricingRates);
              savePricingRates(restored.pricingRates);
            }
            if (restored.tokenUsageRecords) {
              setTokenUsageRecords(restored.tokenUsageRecords);
              saveTokenUsageRecords(restored.tokenUsageRecords);
            }
            if (restored.knowledgeItems) {
              setKnowledgeItems(restored.knowledgeItems);
              saveKnowledgeItems(restored.knowledgeItems);
            }
            if (restored.marketingScenarios) {
              handleUpdateMarketingScenarios(restored.marketingScenarios);
            }
            if (restored.workModeHistories) {
              setWorkModeHistories(restored.workModeHistories);
              Object.entries(restored.workModeHistories).forEach(([key, history]) => saveChatHistory(key, history));
              setMessages(restored.workModeHistories[`${activeCharacter.id}:${activeWorkModeId}`] || []);
            }
            closeModalWithHistory('backup');
          }}
        />
      )}

      {/* Page-aware AI helper drawer */}
      <QuickPresidentDrawer
        isOpen={isQuickDrawerOpen}
        pageId={currentTab}
        onClose={() => closeModalWithHistory('quick_drawer')}
        character={presidentCharacter}
        userProfile={userProfile}
        knowledgeItems={knowledgeItems}
        getBusinessSummaryContext={() =>
          generateBusinessSummaryContext({
            products,
            contracts,
            invoices,
            tasks,
            approvals,
            topGoal,
            userProfile,
          })
        }
        onOpenPlanProposal={(plan: ProposedPlan) => {
          setActivePlanForModal(plan);
          openModalWithHistory('plan');
        }}
        onRecordUsage={handleRecordUsage}
      />

          </Suspense>
    </AppShell>
  );
}

export default function App() {
  const publicDocMatch = window.location.pathname.match(/^\/(?:apply|docs)\/([^/]+)\/?$/i);
  if (publicDocMatch) {
    let docId = publicDocMatch[1];
    try { docId = decodeURIComponent(docId); } catch { /* keep raw */ }
    return (
      <Suspense fallback={<div className="min-h-screen bg-slate-950 flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-emerald-400" /></div>}>
        <PublicDocumentApplyView documentId={docId} />
      </Suspense>
    );
  }

  if (/^\/unsubscribe\/?$/i.test(window.location.pathname)) {
    const params = new URLSearchParams(window.location.search || '');
    const token = params.get('t') || '';
    if (token) {
      window.location.replace(`/api/email/unsubscribe?t=${encodeURIComponent(token)}`);
      return null;
    }
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs space-y-2">
          <h1 className="text-lg font-bold text-slate-900">メール配信停止（確認ページ）</h1>
          <p className="text-sm text-slate-600">
            配信停止をご希望の場合は、お送りしたメール末尾に記載の専用配信停止リンクをご利用ください。
          </p>
        </div>
      </main>
    );
  }

  const publicFormMatch = window.location.pathname.match(/^\/(?:f|forms)\/([^/]+)\/?$/i);
  if (publicFormMatch) {
    let slug = publicFormMatch[1];
    try { slug = decodeURIComponent(slug); } catch { /* Keep the raw path segment for the server's validation. */ }
    const search = window.location.search || '';
    if (slug === 'contact-inquiry') {
      window.location.replace('https://corp.mstcorp.info/contact' + search);
      return null;
    }
    if (slug === 'business-diagnosis') {
      window.location.replace('https://corp.mstcorp.info/diagnosis' + search);
      return null;
    }
    if (slug === 'material-download') {
      window.location.replace('https://corp.mstcorp.info/materials' + search);
      return null;
    }
    if (slug === 'care-package-inquiry') {
      window.location.replace('https://business.mstcorp.info/' + search);
      return null;
    }
    return <Suspense fallback={<ViewLoadingFallback />}><PublicIntakeForm slug={slug} /></Suspense>;
  }

  const corpRouteMatch = window.location.pathname.match(/^\/(company|diagnosis|materials|contact|privacy)\/?$/i);
  if (corpRouteMatch) {
    const corpPath = `/${corpRouteMatch[1].toLowerCase()}`;
    window.location.replace('https://corp.mstcorp.info' + corpPath + (window.location.search || ''));
    return null;
  }

  return (
    <AuthProvider>
      <SendDrawerProvider>
        <AppContent />
      </SendDrawerProvider>
    </AuthProvider>
  );
}


