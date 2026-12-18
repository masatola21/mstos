import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Megaphone,
  Briefcase,
  FileText,
  Inbox,
  Calendar,
  CheckSquare,
  ShieldCheck,
  Settings,
  ChevronDown,
  ChevronRight,
  X,
  ExternalLink,
  MessageCircle,
  Handshake,
} from 'lucide-react';
import { UnifiedNavTab } from '../UnifiedNavbar';
import { preloadTabChunk } from '../../utils/tabPreloader';
import type { WorkspaceMode } from '../../utils/workspaceRoutePersistence';

export interface NavItemConfig {
  id: UnifiedNavTab | string;
  label: string;
  badge?: number | string;
  badgeColor?: string;
}

export interface NavGroupConfig {
  id: 'acquisition' | 'customer_contract' | 'admin';
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items: NavItemConfig[];
}

interface AppSidebarProps {
  currentTab: UnifiedNavTab;
  onSelectTab: (tab: UnifiedNavTab) => void;
  workspaceMode: WorkspaceMode;
  onSwitchWorkspaceMode: (mode: WorkspaceMode) => void;
  pendingApprovalsCount: number;
  inboxAttentionCount?: number;
  ashistaAttentionCount?: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

const DAILY_ITEMS: Array<{
  id: UnifiedNavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'mst_dashboard', label: 'ダッシュボード', icon: LayoutDashboard },
  { id: 'inbox_hub', label: '受信箱', icon: Inbox },
  { id: 'ai_tasks', label: 'タスク', icon: CheckSquare },
  { id: 'ai_approvals', label: '承認', icon: ShieldCheck },
  { id: 'deals', label: '商談', icon: Handshake },
  { id: 'unified_calendar', label: 'カレンダー', icon: Calendar },
];

const SIDEBAR_OPEN_GROUPS_KEY = 'mst_sidebar_open_groups_v1';

const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'acquisition',
    label: '集客',
    icon: Megaphone,
    items: [
      { id: 'ai_acquisition', label: '集客・記事管理' },
      { id: 'contacts', label: '見込み企業・友だち' },
      { id: 'marketing_automation', label: 'LINE・メール自動配信' },
      { id: 'mst_diagnoses', label: 'フォーム・診断' },
      { id: 'materials_hub', label: '資料' },
    ],
  },
  {
    id: 'customer_contract',
    label: '顧客・契約',
    icon: Briefcase,
    items: [
      { id: 'leads', label: '反響リード' },
      { id: 'customers', label: '契約顧客台帳' },
      { id: 'document_templates', label: '見積・契約・書類' },
      { id: 'customer_operations', label: '契約・請求・支援' },
    ],
  },
  {
    id: 'admin',
    label: '管理',
    icon: Settings,
    items: [
      { id: 'admin_settings', label: 'AI・システム管理' },
      { id: 'communication_send', label: '送信管理・履歴' },
      { id: 'custom_lists', label: '配信セグメント' },
      { id: 'products', label: '商品・会社台帳' },
      { id: 'ai_knowledge', label: '社内ナレッジ' },
      { id: 'automations', label: '自動化ルール' },
      { id: 'muse_integration', label: 'Muse連携設定' },
    ],
  },
];

export const AppSidebar: React.FC<AppSidebarProps> = React.memo(({
  currentTab,
  onSelectTab,
  workspaceMode,
  onSwitchWorkspaceMode,
  pendingApprovalsCount,
  inboxAttentionCount = 0,
  ashistaAttentionCount = 0,
  isOpenMobile,
  onCloseMobile,
}) => {
  // 3グループはそれぞれ独立して開閉状態を保持し、1つを開いても他の見出しは常に表示される
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const activeGroup = NAV_GROUPS.find((group) =>
      group.items.some((item) => item.id === currentTab),
    );
    let saved: Record<string, boolean> = {};
    try {
      const raw = localStorage.getItem(SIDEBAR_OPEN_GROUPS_KEY);
      if (raw) saved = JSON.parse(raw) as Record<string, boolean>;
    } catch {}
    return {
      acquisition: Boolean(saved.acquisition) || activeGroup?.id === 'acquisition',
      customer_contract: Boolean(saved.customer_contract) || activeGroup?.id === 'customer_contract',
      admin: Boolean(saved.admin) || activeGroup?.id === 'admin',
    };
  });

  useEffect(() => {
    const activeGroup = NAV_GROUPS.find((group) =>
      group.items.some((item) =>
        item.id === currentTab ||
        (item.id === 'products' && (currentTab === 'companies' || currentTab === 'product_hub')) ||
        (item.id === 'contacts' && currentTab === 'prospects') ||
        (item.id === 'communication_send' &&
          (currentTab === 'deal_invitations' || currentTab === 'customer_meeting_invitations')),
      ),
    );
    if (!activeGroup) return;
    setOpenGroups((prev) => {
      if (prev[activeGroup.id]) return prev;
      const next = { ...prev, [activeGroup.id]: true };
      try {
        localStorage.setItem(SIDEBAR_OPEN_GROUPS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [currentTab]);

  const toggleGroup = (groupId: string) => {
    setOpenGroups((prev) => {
      const next = {
        ...prev,
        [groupId]: !prev[groupId],
      };
      try {
        localStorage.setItem(SIDEBAR_OPEN_GROUPS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const isTabActive = (tabId: string): boolean => {
    if (currentTab === tabId) return true;
    if (tabId === 'mst_dashboard' && (currentTab === 'mst_dashboard' || currentTab === 'inflow_dashboard')) return true;
    if (tabId === 'ai_tasks' && (currentTab === 'ai_tasks' || currentTab === 'ai_projects')) return true;
    if (tabId === 'ai_approvals' && currentTab === 'ai_approvals') return true;
    if (tabId === 'products' && (currentTab === 'companies' || currentTab === 'products' || currentTab === 'product_hub')) return true;
    if (tabId === 'contacts' && currentTab === 'prospects') return true;
    if (tabId === 'communication_send' && (currentTab === 'deal_invitations' || currentTab === 'customer_meeting_invitations')) return true;
    return false;
  };

  const handleItemClick = (tabId: string) => {
    onSelectTab(tabId as UnifiedNavTab);
    onCloseMobile();
  };

  const isAshista = workspaceMode === 'ashista';

  return (
    <>
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ease-in-out lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* ワークスペース識別ヘッダー（名前・色で常時明示） */}
        <div
          className={`px-4 py-3 border-b space-y-2.5 ${
            isAshista
              ? 'bg-orange-50/90 border-orange-200'
              : 'bg-indigo-50/70 border-indigo-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleItemClick(isAshista ? 'ashista_blog' : 'mst_dashboard')}
              onMouseEnter={() => preloadTabChunk(isAshista ? 'ashista_blog' : 'mst_dashboard')}
              className="flex items-center gap-2.5 text-left cursor-pointer group min-w-0"
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center text-white font-black text-xs tracking-wider shadow-xs shrink-0 ${
                  isAshista
                    ? 'bg-orange-600'
                    : 'bg-indigo-600'
                }`}
              >
                {isAshista ? 'AS' : 'MST'}
              </div>
              <div className="min-w-0">
                <div className={`font-extrabold text-sm tracking-tight truncate ${isAshista ? 'text-orange-950' : 'text-indigo-950'}`}>
                  {isAshista ? 'アシスタ大垣 OS' : 'MST AI経営OS'}
                </div>
                <p className={`text-[10px] font-semibold truncate ${isAshista ? 'text-orange-700' : 'text-indigo-700'}`}>
                  {isAshista ? '大垣 地域支援ワークスペース' : 'MST 統合経営ワークスペース'}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-white/70 lg:hidden cursor-pointer"
              aria-label="メニューを閉じる"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="grid grid-cols-2 gap-1 rounded-lg bg-white/80 p-1 border border-slate-200/90"
            role="group"
            aria-label="ワークスペース切替"
          >
            <button
              type="button"
              onClick={() => {
                onSwitchWorkspaceMode('mst');
                onCloseMobile();
              }}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                !isAshista
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${!isAshista ? 'bg-white' : 'bg-indigo-500'}`} />
              <span>MST</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchWorkspaceMode('ashista');
                onCloseMobile();
              }}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                isAshista
                  ? 'bg-orange-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isAshista ? 'bg-white' : 'bg-orange-500'}`} />
              <span>アシスタ大垣</span>
            </button>
          </div>
        </div>

        {/* Navigation List */}
        {isAshista ? (
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-2 text-sm">
            <div className="px-3 pb-1 text-[11px] font-bold tracking-wider text-orange-700 uppercase">
              アシスタ大垣 メニュー
            </div>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_blog')}
              onMouseEnter={() => preloadTabChunk('ashista_blog')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_blog'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <FileText className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_blog' ? 'text-orange-600' : 'text-slate-400'}`} />
              <span className="text-left">アシスタブログ管理</span>
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_line')}
              onMouseEnter={() => preloadTabChunk('ashista_line')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_line'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <MessageCircle className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_line' ? 'text-orange-600' : 'text-slate-400'}`} />
              <span className="text-left">アシスタ公式LINE</span>
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_inbox')}
              onMouseEnter={() => preloadTabChunk('ashista_inbox')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_inbox'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Inbox className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_inbox' ? 'text-orange-600' : 'text-slate-400'}`} />
                <span className="truncate">アシスタ受信箱</span>
              </div>
              {ashistaAttentionCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200 tabular-nums shrink-0">
                  {ashistaAttentionCount > 99 ? '99+' : ashistaAttentionCount}
                </span>
              )}
            </button>

            <div className="pt-4 mt-4 border-t border-slate-100 px-2">
              <a
                href="https://ashista.mstcorp.info/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 transition-colors"
              >
                <span>アシスタ大垣 HPを開く</span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
              </a>
            </div>
          </div>
        ) : (
          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 text-sm" aria-label="メインナビゲーション">
            {/* 日常項目（6項目に厳選） */}
            <div className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-bold tracking-wider text-slate-400">
                日常業務
              </div>
              {DAILY_ITEMS.map((item) => {
                const active = isTabActive(item.id);
                const Icon = item.icon;
                const badgeCount =
                  item.id === 'inbox_hub'
                    ? inboxAttentionCount
                    : item.id === 'ai_approvals'
                    ? pendingApprovalsCount
                    : 0;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item.id)}
                    onMouseEnter={() => preloadTabChunk(item.id)}
                    onFocus={() => preloadTabChunk(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-50 text-indigo-700 font-bold border border-indigo-200 shadow-2xs'
                        : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </div>
                    {badgeCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full border tabular-nums shrink-0 ${
                          item.id === 'ai_approvals'
                            ? 'bg-amber-100 text-amber-800 border-amber-200'
                            : 'bg-rose-100 text-rose-800 border-rose-200'
                        }`}
                        title={item.id === 'ai_approvals' ? `承認待ち ${badgeCount}件` : undefined}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 3つの折りたたみグループ（1つ開いても他の見出しは消さずに独立開閉） */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              {NAV_GROUPS.map((group) => {
                const isOpen = Boolean(openGroups[group.id]);
                const GroupIcon = group.icon;

                return (
                  <div key={group.id} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      aria-expanded={isOpen}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <GroupIcon className="w-3.5 h-3.5 text-slate-400" />
                        <span>{group.label}</span>
                      </div>
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="space-y-0.5 pl-2 border-l border-slate-200 ml-3">
                        {group.items.map((item) => {
                          const active = isTabActive(item.id);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleItemClick(item.id)}
                              onMouseEnter={() => preloadTabChunk(item.id)}
                              onFocus={() => preloadTabChunk(item.id)}
                              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-indigo-50 text-indigo-700 font-bold border border-indigo-200/80'
                                  : 'text-slate-600 hover:bg-slate-100/70 hover:text-slate-900'
                              }`}
                            >
                              <span className="truncate">{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </nav>
        )}
      </aside>
    </>
  );
});

AppSidebar.displayName = 'AppSidebar';
