import React from 'react';
import {
  Menu,
  Search,
  Calendar,
  Sparkles,
  Bell,
  LogOut,
  User,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Inbox,
  Send
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UnifiedNavTab } from '../UnifiedNavbar';
import { preloadTabChunk } from '../../utils/tabPreloader';
import { getInboxUnreadBadgeCount } from '../../utils/inboxReadState';
import type { WorkspaceMode } from '../../utils/workspaceRoutePersistence';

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
  onOpenQuickAiDrawer: () => void;
  pageAssistantEmoji: string;
  onOpenProfile: () => void;
  onOpenGlobalSearch: () => void;
  onRetrySync?: () => void;
  onOpenSyncErrorModal?: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  currentTab,
  onSelectTab,
  workspaceMode,
  onOpenMobileSidebar,
  pendingApprovalsCount,
  inboxAlertSummary,
  onOpenInboxChannel,
  workspaceSyncStatus,
  workspaceSaveError: _workspaceSaveError,
  workspaceSyncErrorCount,
  onOpenQuickAiDrawer,
  pageAssistantEmoji,
  onOpenProfile,
  onOpenGlobalSearch,
  onRetrySync,
  onOpenSyncErrorModal,
}) => {
  const { user, signOut } = useAuth();

  // Breadcrumb mapping aligned 1-to-1 with AppSidebar groups
  const getBreadcrumbs = (): { category: string; page: string } => {
    switch (currentTab) {
      case 'mst_dashboard':
      case 'inflow_dashboard':
        return { category: '経営・デイリー業務', page: '営業Dashboard' };
      case 'unified_calendar':
        return { category: '経営・デイリー業務', page: '予定カレンダー' };
      case 'inbox_hub':
        return { category: '経営・デイリー業務', page: '統合受信トレイ' };
      case 'ai_tasks':
      case 'ai_projects':
      case 'ai_approvals':
        return { category: '経営・デイリー業務', page: '全社タスク・承認' };
      case 'ai_acquisition':
        return { category: '集客・営業開拓', page: '集客戦略・SNS・メディア' };
      case 'marketing_automation':
        return { category: '集客・営業開拓', page: 'LINE・メール自動配信' };
      case 'mst_diagnoses':
        return { category: '集客・営業開拓', page: 'フォーム作成・配布資料' };
      case 'prospects':
        return { category: '集客・営業開拓', page: '見込み企業（AI検索）' };
      case 'contacts':
        return { category: '集客・営業開拓', page: '見込み企業・友だちリスト' };
      case 'leads':
      case 'deals':
        return { category: '営業・顧客管理', page: '商談パイプライン' };
      case 'customers':
        return { category: '営業・顧客管理', page: '契約顧客台帳' };
      case 'document_templates':
        return { category: '営業・顧客管理', page: '重要書類・見積・契約' };
      case 'customer_operations':
        return { category: '営業・顧客管理', page: '契約・請求・顧問支援' };
      case 'communication_send':
      case 'deal_invitations':
      case 'customer_meeting_invitations':
        return { category: 'メール・LINE送信管理', page: 'メール・LINE送信管理' };
      case 'ai_chat':
        return { category: 'AI経営室', page: 'AI社長室・対話' };
      case 'muse_integration':
        return { category: 'AI経営室', page: 'Muse連携API・承認' };
      case 'materials_hub':
        return { category: '管理・その他', page: '資料・成果物ハブ（統合）' };
      case 'ai_knowledge':
        return { category: '管理・その他', page: '社内ナレッジ保管庫（AI参照情報）' };
      case 'companies':
        return { category: '管理・その他', page: '会社・商品台帳' };
      case 'products':
        return { category: '管理・その他', page: '会社・商品台帳（商品マスタ）' };
      case 'product_hub':
        return { category: '管理・その他', page: '新規商品企画メモ' };
      case 'automations':
        return { category: '管理・その他', page: 'AI自動化ルール' };
      case 'custom_lists':
        return { category: '管理・その他', page: '配信対象セグメント' };
      case 'ashista_inbox':
        return { category: 'アシスタ大垣 OS', page: 'アシスタ受信箱 (ashista@mstcorp.info)' };
      case 'ashista_blog':
        return { category: 'アシスタ大垣 OS', page: 'アシスタブログ管理' };
      case 'ashista_line':
        return { category: 'アシスタ大垣 OS', page: 'アシスタ公式LINE（リッチメニュー・自動返信）' };
      case 'ashista_inquiries':
        return { category: 'アシスタ大垣 OS', page: 'アシスタ問い合わせ・応募一覧' };
      default:
        return { category: 'MST AI経営OS', page: '営業Dashboard' };
    }
  };

  const breadcrumbs = getBreadcrumbs();
  const inboxUnreadCount = getInboxUnreadBadgeCount(inboxAlertSummary);

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between">
      {/* Left: Mobile Toggle & Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          className="p-1.5 -ml-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 lg:hidden cursor-pointer"
          aria-label="メニューを開く"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
          <span className="font-medium text-slate-400 hidden sm:inline">{breadcrumbs.category}</span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="font-semibold text-slate-800 text-sm truncate">{breadcrumbs.page}</span>
        </div>
      </div>

      {/* Center: Global Search Bar (MST mode only) */}
      {workspaceMode === 'mst' && (
        <div className="hidden md:flex items-center flex-1 max-w-md mx-6">
          <button
            type="button"
            onClick={onOpenGlobalSearch}
            className="relative w-full text-left pl-9 pr-14 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-400 hover:bg-white hover:border-purple-400 focus:outline-none focus:border-purple-500 transition-colors cursor-pointer truncate"
            aria-label="全体検索・画面移動を開く"
          >
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <span className="truncate block">全体検索・移動（顧客、商談、書類、タスク...）</span>
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 bg-white border border-slate-200 rounded shadow-2xs">
              ⌘K
            </kbd>
          </button>
        </div>
      )}

      {/* Right Controls */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {workspaceMode === 'mst' && (
          <>
            {/* Mobile Search Button */}
            <button
              type="button"
              onClick={onOpenGlobalSearch}
              className="md:hidden p-1.5 rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
              title="全体検索・画面移動"
              aria-label="全体検索・画面移動"
            >
              <Search className="w-4 h-4" />
            </button>
        {/* Quick Inbox Jump */}
        <button
          type="button"
          onClick={() => onSelectTab('inbox_hub')}
          onMouseEnter={() => preloadTabChunk('inbox_hub')}
          onFocus={() => preloadTabChunk('inbox_hub')}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            currentTab === 'inbox_hub'
              ? 'bg-purple-50 text-purple-700 border-purple-200 font-bold'
              : inboxUnreadCount > 0
                ? 'bg-rose-50/70 text-rose-900 border-rose-200 hover:bg-rose-100/70 font-semibold'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
          title={
            inboxAlertSummary
              ? `未読メッセージ合計 ${inboxUnreadCount}件（LINE未読: ${inboxAlertSummary.lineUnread}件 / メール未読: ${inboxAlertSummary.emailUnread}件）`
              : '全チャネルの未読メッセージを確認'
          }
        >
          <Inbox className={`w-3.5 h-3.5 ${inboxUnreadCount > 0 ? 'text-rose-600' : 'text-purple-600'}`} />
          <span className="hidden sm:inline">受信トレイ</span>
          {inboxUnreadCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-4">
              {inboxUnreadCount > 99 ? '99+' : inboxUnreadCount}
            </span>
          )}
        </button>

        {/* Quick Send / Log Management Jump */}
        <button
          type="button"
          onClick={() => onSelectTab('communication_send')}
          onMouseEnter={() => preloadTabChunk('communication_send')}
          onFocus={() => preloadTabChunk('communication_send')}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
            currentTab === 'communication_send' || currentTab === 'deal_invitations' || currentTab === 'customer_meeting_invitations'
              ? 'bg-teal-600 text-white border-teal-700 font-bold shadow-xs'
              : 'bg-teal-50/80 text-teal-900 border-teal-200 hover:bg-teal-100'
          }`}
          title="全工程のメール・LINE送信および配信ログを確認・送信"
        >
          <Send className={`w-3.5 h-3.5 ${
            currentTab === 'communication_send' || currentTab === 'deal_invitations' || currentTab === 'customer_meeting_invitations'
              ? 'text-white'
              : 'text-teal-600'
          }`} />
          <span className="hidden sm:inline">送信管理</span>
        </button>

        {/* LINE要返信アラート */}
        {(inboxAlertSummary?.lineAwaitingReply || 0) > 0 && (
          <button
            type="button"
            onClick={() => {
              if (onOpenInboxChannel) onOpenInboxChannel('line');
              else onSelectTab('inbox_hub');
            }}
            onMouseEnter={() => preloadTabChunk('inbox_hub')}
            onFocus={() => preloadTabChunk('inbox_hub')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-800 border border-rose-300 hover:bg-rose-100 transition-colors cursor-pointer"
            title={`LINEで手動返信待ちのお客様が ${inboxAlertSummary!.lineAwaitingReply} 名います（クリックして開く）`}
          >
            <Bell className="w-3.5 h-3.5 text-rose-600 animate-pulse" />
            <span>LINE要返信 {inboxAlertSummary!.lineAwaitingReply}</span>
          </button>
        )}

        {/* Quick Calendar Jump */}
        <button
          type="button"
          onClick={() => onSelectTab('unified_calendar')}
          onMouseEnter={() => preloadTabChunk('unified_calendar')}
          onFocus={() => preloadTabChunk('unified_calendar')}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            currentTab === 'unified_calendar'
              ? 'bg-purple-50 text-purple-700 border-purple-200 font-bold'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
          title="商談・面談・タスク・請求期日を全社カレンダーで確認"
        >
          <Calendar className="w-3.5 h-3.5 text-indigo-500" />
          <span className="hidden sm:inline">予定カレンダー</span>
        </button>
          </>
        )}

        {/* Cloud Sync Status Indicator */}
        <div className="hidden sm:flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-slate-50 border border-slate-200">
          {workspaceSyncStatus === 'loading' && (
            <span className="flex items-center gap-1 text-slate-500">
              <RefreshCw className="w-3 h-3 animate-spin text-slate-400" />
              <span>同期中</span>
            </span>
          )}
          {workspaceSyncStatus === 'saving' && (
            <span className="flex items-center gap-1 text-amber-600">
              <RefreshCw className="w-3 h-3 animate-spin text-amber-500" />
              <span>保存中</span>
            </span>
          )}
          {workspaceSyncStatus === 'saved' && (
            <span className="flex items-center gap-1 text-emerald-600">
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              <span>同期済</span>
            </span>
          )}
          {workspaceSyncStatus === 'conflict' && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex items-center gap-1 text-rose-700 font-bold bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-0.5 rounded transition cursor-pointer"
              title="他の端末で更新されました。再読み込みしてください。"
            >
              <AlertCircle className="w-3 h-3 text-rose-600" />
              <span>競合停止（要再読込）</span>
            </button>
          )}
          {workspaceSyncStatus === 'error' && (
            <button
              type="button"
              onClick={onOpenSyncErrorModal || onRetrySync}
              className="flex items-center gap-1 text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-0.5 rounded transition cursor-pointer"
              title="同期エラーが発生しています（クリックして詳細を確認）"
            >
              <AlertCircle className="w-3 h-3 text-rose-500" />
              <span>同期エラー {Math.max(1, workspaceSyncErrorCount ?? 1)}件</span>
            </button>
          )}
        </div>

        {/* Approvals / Notifications Alert (MST mode only) */}
        {workspaceMode === 'mst' && pendingApprovalsCount > 0 && (
          <button
            type="button"
            onClick={() => onSelectTab('ai_tasks')}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
            title={`承認待ちタスクが ${pendingApprovalsCount} 件あります`}
          >
            <Bell className="w-3.5 h-3.5 text-amber-600 animate-bounce" />
            <span>承認待ち {pendingApprovalsCount}</span>
          </button>
        )}

        {/* Page AI Quick Assistant Button (MST mode only) */}
        {workspaceMode === 'mst' && (
          <button
            type="button"
            onClick={onOpenQuickAiDrawer}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white shadow-xs transition-colors cursor-pointer"
            title="この画面についてAIに相談・タスク依頼"
          >
            <span className="text-sm">{pageAssistantEmoji}</span>
            <span className="hidden md:inline">AIに相談</span>
          </button>
        )}

        {/* User Profile / Logout */}
        <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
          <button
            type="button"
            onClick={onOpenProfile}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            title="オーナー企業プロファイル"
          >
            <User className="w-4 h-4 text-purple-600" />
          </button>

          {user && (
            <button
              type="button"
              onClick={signOut}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              title="ログアウト"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
