import React, { useState } from 'react';
import { AppSidebar } from './AppSidebar';
import { AppHeader, type InboxAlertSummary } from './AppHeader';
import { UnifiedNavTab } from '../UnifiedNavbar';
import { getInboxUnreadBadgeCount } from '../../utils/inboxReadState';
import type { WorkspaceMode } from '../../utils/workspaceRoutePersistence';

interface AppShellProps {
  currentTab: UnifiedNavTab;
  onSelectTab: (tab: UnifiedNavTab) => void;
  workspaceMode: WorkspaceMode;
  onSwitchWorkspaceMode: (mode: WorkspaceMode) => void;
  pendingApprovalsCount: number;
  inboxAlertSummary?: InboxAlertSummary;
  ashistaAttentionCount?: number;
  onOpenInboxChannel?: (channel: 'line' | 'email' | 'forms') => void;
  workspaceSyncStatus: 'loading' | 'saving' | 'saved' | 'error' | 'conflict';
  workspaceSaveError?: string;
  workspaceSyncErrorCount?: number;
  lastSuccessfulSyncAt?: number | null;
  pageAssistantEmoji: string;
  onOpenQuickAiDrawer: () => void;
  onOpenGlobalSearch: () => void;
  onOpenProfile: () => void;
  onRetrySync?: () => void;
  onOpenSyncErrorModal?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  currentTab,
  onSelectTab,
  workspaceMode,
  onSwitchWorkspaceMode,
  pendingApprovalsCount,
  inboxAlertSummary,
  ashistaAttentionCount = 0,
  onOpenInboxChannel,
  workspaceSyncStatus,
  workspaceSaveError,
  workspaceSyncErrorCount,
  lastSuccessfulSyncAt,
  pageAssistantEmoji,
  onOpenQuickAiDrawer,
  onOpenGlobalSearch,
  onOpenProfile,
  onRetrySync,
  onOpenSyncErrorModal,
  children,
}) => {
  const [isOpenMobile, setIsOpenMobile] = useState(false);

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 flex flex-col font-sans selection:bg-indigo-500 selection:text-white">
      {/* Left Sidebar */}
      <AppSidebar
        currentTab={currentTab}
        onSelectTab={onSelectTab}
        workspaceMode={workspaceMode}
        onSwitchWorkspaceMode={onSwitchWorkspaceMode}
        pendingApprovalsCount={pendingApprovalsCount}
        inboxAttentionCount={getInboxUnreadBadgeCount(inboxAlertSummary)}
        ashistaAttentionCount={ashistaAttentionCount}
        isOpenMobile={isOpenMobile}
        onCloseMobile={() => setIsOpenMobile(false)}
      />

      {/* Main Body Area shifted by sidebar width on desktop */}
      <div className="lg:pl-64 flex flex-col min-h-screen">
        {/* Top Header */}
        <AppHeader
          currentTab={currentTab}
          onSelectTab={onSelectTab}
          workspaceMode={workspaceMode}
          onOpenMobileSidebar={() => setIsOpenMobile(true)}
          pendingApprovalsCount={pendingApprovalsCount}
          inboxAlertSummary={inboxAlertSummary}
          onOpenInboxChannel={onOpenInboxChannel}
          workspaceSyncStatus={workspaceSyncStatus}
          workspaceSaveError={workspaceSaveError}
          workspaceSyncErrorCount={workspaceSyncErrorCount}
          lastSuccessfulSyncAt={lastSuccessfulSyncAt}
          onOpenQuickAiDrawer={onOpenQuickAiDrawer}
          onOpenGlobalSearch={onOpenGlobalSearch}
          pageAssistantEmoji={pageAssistantEmoji}
          onOpenProfile={onOpenProfile}
          onRetrySync={onRetrySync}
          onOpenSyncErrorModal={onOpenSyncErrorModal}
        />

        {/* Dynamic Workspace Content */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>

        {/* Minimal Footer */}
        <footer className="border-t border-slate-200 bg-white py-3 px-6 text-xs text-slate-400">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <span>{workspaceMode === 'ashista' ? 'アシスタ大垣 OS' : 'MST AI経営OS'}</span>
            <button
              type="button"
              onClick={() => onSelectTab('admin_settings')}
              className="hover:text-slate-700 transition-colors cursor-pointer"
            >
              管理画面を開く
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
