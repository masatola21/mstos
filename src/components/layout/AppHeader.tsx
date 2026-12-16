import React from 'react';
import {
  Menu,
  Search,
  LogOut,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UnifiedNavTab } from '../UnifiedNavbar';
import type { WorkspaceMode } from '../../utils/workspaceRoutePersistence';
import { formatLastSuccessTimestamp } from '../../utils/humanErrorMessage';

export interface InboxAlertSummary {
  lineUnread: number;
  lineAwaitingReply: number;
  emailUnread: number;
  formsReceived: number;
  totalUnreadCount?: number;
  totalAttentionCount: number;
}

interface AppHeaderProps {
  currentTab: UnifiedNavTab;
  onSelectTab: (tab: UnifiedNavTab) => void;
  workspaceMode: WorkspaceMode;
  onOpenMobileSidebar: () => void;
  pendingApprovalsCount: number;
  inboxAlertSummary?: InboxAlertSummary;
  onOpenInboxChannel?: (channel: 'line' | 'email' | 'forms') => void;
  workspaceSyncStatus: 'loading' | 'saving' | 'saved' | 'error' | 'conflict';
  workspaceSaveError?: string;
  workspaceSyncErrorCount?: number;
  lastSuccessfulSyncAt?: number | null;
  onOpenQuickAiDrawer: () => void;
  pageAssistantEmoji: string;
  onOpenProfile: () => void;
  onOpenGlobalSearch: () => void;
  onRetrySync?: () => void;
  onOpenSyncErrorModal?: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = React.memo(({
  currentTab,
  workspaceMode,
  onOpenMobileSidebar,
  workspaceSyncStatus,
  workspaceSyncErrorCount,
  lastSuccessfulSyncAt,
  onOpenQuickAiDrawer,
  pageAssistantEmoji,
  onOpenGlobalSearch,
  onRetrySync,
  onOpenSyncErrorModal,
}) => {
  const { user, signOut } = useAuth();
  const isAshista = workspaceMode === 'ashista';

  const getBreadcrumbs = (): { category: string; page: string } => {
    switch (currentTab) {
      case 'mst_dashboard':
      case 'inflow_dashboard':
        return { category: '日常業務', page: 'ダッシュボード' };
      case 'inbox_hub':
        return { category: '日常業務', page: '受信箱' };
      case 'ai_approvals':
        return { category: '日常業務', page: '承認' };
      case 'ai_tasks':
      case 'ai_projects':
        return { category: '日常業務', page: 'タスク' };
      case 'deals':
        return { category: '日常業務', page: '商談' };
      case 'unified_calendar':
        return { category: '日常業務', page: 'カレンダー' };
      case 'ai_acquisition':
        return { category: '集客', page: '集客戦略・SNS' };
      case 'contacts':
      case 'prospects':
        return { category: '集客', page: '見込み企業・友だち' };
      case 'marketing_automation':
        return { category: '集客', page: 'LINE・メール自動配信' };
      case 'mst_diagnoses':
        return { category: '集客', page: 'フォーム・診断資料' };
      case 'materials_hub':
        return { category: '集客', page: '資料・成果物ハブ' };
      case 'leads':
        return { category: '顧客・契約', page: '反響リード' };
      case 'customers':
        return { category: '顧客・契約', page: '契約顧客台帳' };
      case 'document_templates':
        return { category: '顧客・契約', page: '見積・契約・書類' };
      case 'customer_operations':
        return { category: '顧客・契約', page: '契約・請求・支援' };
      case 'communication_send':
      case 'deal_invitations':
      case 'customer_meeting_invitations':
        return { category: '顧客・契約', page: '送信管理・履歴' };
      case 'admin_settings':
        return { category: '管理', page: 'AI・システム管理画面' };
      case 'ai_chat':
        return { category: 'AI相談', page: 'AIに相談' };
      case 'companies':
      case 'products':
        return { category: '管理', page: '会社・商品台帳' };
      case 'product_hub':
        return { category: '管理', page: '商品企画メモ' };
      case 'ai_knowledge':
        return { category: '管理', page: '社内ナレッジ' };
      case 'automations':
        return { category: '管理', page: '自動化ルール' };
      case 'muse_integration':
        return { category: '管理', page: 'Muse連携承認' };
      case 'custom_lists':
        return { category: '管理', page: '配信セグメント' };
      case 'ashista_inbox':
      case 'ashista_inquiries':
        return { category: 'アシスタ大垣', page: 'アシスタ受信箱' };
      case 'ashista_blog':
        return { category: 'アシスタ大垣', page: 'アシスタブログ管理' };
      case 'ashista_line':
        return { category: 'アシスタ大垣', page: 'アシスタ公式LINE' };
      default:
        return { category: 'MST AI経営OS', page: 'ダッシュボード' };
    }
  };

  const breadcrumbs = getBreadcrumbs();
  const lastSuccessText = formatLastSuccessTimestamp(lastSuccessfulSyncAt);

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3">
      {/* Left: Mobile Toggle, Workspace Pill, Breadcrumbs */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          className="p-1.5 -ml-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 lg:hidden cursor-pointer"
          aria-label="メニューを開く"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* 常時表示ワークスペース色・名前バッジ */}
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap shrink-0 ${
            isAshista
              ? 'bg-orange-100 text-orange-900 border-orange-300'
              : 'bg-indigo-100 text-indigo-900 border-indigo-200'
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${isAshista ? 'bg-orange-600' : 'bg-indigo-600'}`} />
          <span>{isAshista ? 'アシスタ大垣' : 'MST'}</span>
        </span>

        <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
          <span className="font-medium text-slate-400 hidden sm:inline">{breadcrumbs.category}</span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="font-semibold text-slate-800 text-sm truncate">{breadcrumbs.page}</span>
        </div>
      </div>

      {/* Center: Global Search Bar (MST mode only) */}
      {!isAshista && (
        <div className="hidden md:flex items-center flex-1 max-w-sm mx-4">
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            className="relative w-full text-left pl-8 pr-12 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-400 hover:bg-white hover:border-indigo-400 focus:outline-none transition-colors cursor-pointer truncate"
            aria-label="全体検索・画面移動を開く"
          >
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <span className="truncate block">検索・移動（顧客、商談、タスク...）</span>
            <kbd className="absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 bg-white border border-slate-200 rounded">
              ⌘K
            </kbd>
          </button>
        </div>
      )}

      {/* Right Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {!isAshista && (
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            className="md:hidden p-1.5 rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
            title="検索・移動"
            aria-label="検索・移動"
          >
            <Search className="w-4 h-4" />
          </button>
        )}

        {/* 接続状態（画面全体で1か所に1つだけ表示 + 最終成功日時） */}
        <button
          type="button"
          onClick={
            workspaceSyncStatus === 'error' || workspaceSyncStatus === 'conflict'
              ? onOpenSyncErrorModal || onRetrySync
              : onRetrySync
          }
          title={`最終成功: ${lastSuccessText}`}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
            workspaceSyncStatus === 'error' || workspaceSyncStatus === 'conflict'
              ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100 font-bold'
              : workspaceSyncStatus === 'saving'
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
          }`}
        >
          {workspaceSyncStatus === 'loading' && (
            <>
              <RefreshCw className="w-3 h-3 animate-spin text-slate-500 shrink-0" />
              <span>接続確認中</span>
            </>
          )}
          {workspaceSyncStatus === 'saving' && (
            <>
              <RefreshCw className="w-3 h-3 animate-spin text-amber-600 shrink-0" />
              <span>保存中</span>
            </>
          )}
          {workspaceSyncStatus === 'saved' && (
            <>
              <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>接続正常</span>
              <span className="hidden sm:inline text-[10px] text-slate-400">· 最終成功 {lastSuccessText}</span>
            </>
          )}
          {workspaceSyncStatus === 'conflict' && (
            <>
              <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" />
              <span>同期停止（要更新）</span>
            </>
          )}
          {workspaceSyncStatus === 'error' && (
            <>
              <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" />
              <span>接続エラー ({Math.max(1, workspaceSyncErrorCount ?? 1)}件)</span>
              <span className="hidden sm:inline text-[10px] text-rose-600">· 最終成功 {lastSuccessText}</span>
            </>
          )}
        </button>

        {/* 単一のAI入口：「AIに相談」 */}
        {!isAshista && (
          <button
            type="button"
            onClick={onOpenQuickAiDrawer}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap"
            title="AIに相談する"
          >
            <span className="text-sm">{pageAssistantEmoji}</span>
            <span>AIに相談</span>
          </button>
        )}

        {user && (
          <button
            type="button"
            onClick={signOut}
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            title="ログアウト"
            aria-label="ログアウト"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
});

AppHeader.displayName = 'AppHeader';
