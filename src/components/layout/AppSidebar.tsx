import React, { useState } from 'react';
import {
  LayoutDashboard,
  Megaphone,
  Zap,
  ClipboardList,
  Building2,
  Users,
  Briefcase,
  FileText,
  Inbox,
  Send,
  Calendar,
  Package,
  Receipt,
  Layers,
  Sparkles,
  CheckSquare,
  FolderGit2,
  BookOpen,
  Bot,
  Settings,
  ChevronDown,
  ChevronRight,
  User,
  DollarSign,
  Download,
  Sliders,
  ShieldCheck,
  X,
  ExternalLink,
  MessageCircle,
  Mail,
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
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  defaultOpen?: boolean;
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
  onOpenConfig: () => void;
  onOpenRls: () => void;
  onOpenPricing: () => void;
  onOpenBackup: () => void;
  onOpenProfile: () => void;
  onOpenModelSettings: () => void;
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  currentTab,
  onSelectTab,
  workspaceMode,
  onSwitchWorkspaceMode,
  pendingApprovalsCount,
  inboxAttentionCount = 0,
  ashistaAttentionCount = 0,
  isOpenMobile,
  onCloseMobile,
  onOpenConfig,
  onOpenRls,
  onOpenPricing,
  onOpenBackup,
  onOpenProfile,
  onOpenModelSettings,
}) => {
  // "すべてのメニューを表示" toggle state stored in localStorage
  const [showAllMenus, setShowAllMenus] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mst_show_all_menus') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleShowAllMenus = (enabled: boolean) => {
    setShowAllMenus(enabled);
    try {
      localStorage.setItem('mst_show_all_menus', String(enabled));
      window.dispatchEvent(new Event('mst_menu_visibility_change'));
    } catch {}
  };

  // Navigation groups definition reflecting the confirmed business workflow
  // 日常業務（上位）: 3グループ計9項目
  // 管理・その他（折りたたみ・既定で閉じる）: 4項目
  const navGroups: NavGroupConfig[] = [
    {
      id: 'marketing',
      label: '集客・営業開拓',
      icon: Megaphone,
      defaultOpen: true,
      items: [
        { id: 'ai_acquisition', label: '集客戦略・SNS・メディア' },
        { id: 'contacts', label: '見込み企業・友だちリスト' },
        { id: 'marketing_automation', label: 'LINE・メール自動配信' },
        { id: 'mst_diagnoses', label: 'フォーム作成・配布資料' },
      ],
    },
    {
      id: 'sales',
      label: '営業・顧客管理',
      icon: Briefcase,
      defaultOpen: true,
      items: [
        { id: 'leads', label: '商談パイプライン' },
        { id: 'document_templates', label: '重要書類・見積・契約' },
        { id: 'customer_operations', label: '契約・請求・顧問支援' },
      ],
    },
    {
      id: 'ai_president',
      label: 'AI経営室',
      icon: Sparkles,
      defaultOpen: true,
      items: [
        { id: 'ai_chat', label: 'AI社長室・対話' },
        { id: 'muse_integration', label: 'Muse連携API・承認' },
      ],
    },
    {
      id: 'management_other',
      label: '管理・その他',
      icon: Settings,
      defaultOpen: false, // 既定で閉じる（showAllMenus時は開く）
      items: [
        { id: 'materials_hub', label: '📁 資料・成果物ハブ（統合）' },
        { id: 'ai_knowledge', label: '社内ナレッジ保管庫（AI参照情報）' },
        { id: 'companies', label: '会社・商品台帳' },
        { id: 'product_hub', label: '新規商品企画メモ' },
        { id: 'automations', label: 'AI自動化ルール' },
        ...(showAllMenus ? [
          { id: 'custom_lists', label: '配信対象セグメント' },
        ] : []),
      ],
    },
  ];

  // Collapsible groups state
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    // management_other is closed by default unless showAllMenus is true
    const saved = localStorage.getItem('mst_show_all_menus') === 'true';
    return {
      management_other: !saved,
    };
  });

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const isTabActive = (tabId: string): boolean => {
    if (currentTab === tabId) return true;
    if (tabId === 'companies' && (currentTab === 'companies' || currentTab === 'products')) return true;
    if (tabId === 'contacts' && currentTab === 'prospects') return true;
    if (tabId === 'leads' && (currentTab === 'leads' || currentTab === 'deals' || currentTab === 'customers')) return true;
    if (tabId === 'ai_tasks' && (currentTab === 'ai_tasks' || currentTab === 'ai_projects' || currentTab === 'ai_approvals')) return true;
    if (tabId === 'mst_dashboard' && (currentTab === 'mst_dashboard' || currentTab === 'inflow_dashboard')) return true;
    if (tabId === 'communication_send' && (currentTab === 'communication_send' || currentTab === 'deal_invitations' || currentTab === 'customer_meeting_invitations')) return true;
    return false;
  };

  const handleItemClick = (tabId: string) => {
    onSelectTab(tabId as UnifiedNavTab);
    onCloseMobile();
  };

  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={onCloseMobile}
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ease-in-out lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header + Workspace Switcher */}
        <div className="px-4 py-3 border-b border-slate-200 bg-white space-y-2.5">
          <div className="flex items-center justify-between">
            <div
              className="flex items-center gap-2.5 cursor-pointer group"
              onClick={() => handleItemClick(workspaceMode === 'ashista' ? 'ashista_blog' : 'mst_dashboard')}
              onMouseEnter={() => preloadTabChunk(workspaceMode === 'ashista' ? 'ashista_blog' : 'mst_dashboard')}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center text-white font-black text-xs tracking-wider shadow-xs transition-transform group-hover:scale-105 ${
                  workspaceMode === 'ashista'
                    ? 'bg-gradient-to-tr from-orange-600 to-amber-500'
                    : 'bg-gradient-to-tr from-purple-700 to-indigo-600'
                }`}
              >
                {workspaceMode === 'ashista' ? 'AS' : 'MST'}
              </div>
              <div>
                <div className="font-bold text-sm tracking-tight text-slate-800">
                  {workspaceMode === 'ashista' ? 'アシスタ大垣 OS' : 'MST AI経営OS'}
                </div>
                <p className="text-[10px] text-slate-500 font-medium">
                  {workspaceMode === 'ashista' ? '高齢者生活支援事業（完全分離）' : '経営支援・自動化基盤'}
                </p>
              </div>
            </div>

            {/* Mobile Close Button */}
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="メニューを閉じる"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* ワークスペース切替UI (MST AI経営OS ⇄ アシスタ大垣 OS) */}
          <div
            className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 border border-slate-200"
            role="group"
            aria-label="ワークスペース切替"
          >
            <button
              type="button"
              onClick={() => {
                onSwitchWorkspaceMode('mst');
                onCloseMobile();
              }}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                workspaceMode === 'mst'
                  ? 'bg-white text-purple-700 shadow-2xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              MST AI経営OS
            </button>
            <button
              type="button"
              onClick={() => {
                onSwitchWorkspaceMode('ashista');
                onCloseMobile();
              }}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                workspaceMode === 'ashista'
                  ? 'bg-white text-orange-700 shadow-2xs border border-orange-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              アシスタ大垣 OS
            </button>
          </div>
        </div>

        {/* Navigation List */}
        {workspaceMode === 'ashista' ? (
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-2 text-sm">
            <div className="px-3 pb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              アシスタ大垣 専用メニュー
            </div>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_blog')}
              onMouseEnter={() => preloadTabChunk('ashista_blog')}
              onFocus={() => preloadTabChunk('ashista_blog')}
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
              onFocus={() => preloadTabChunk('ashista_line')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_line'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <MessageCircle className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_line' ? 'text-orange-600' : 'text-slate-400'}`} />
              <span className="text-left">アシスタ公式LINE（リッチメニュー・自動返信）</span>
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_inbox')}
              onMouseEnter={() => preloadTabChunk('ashista_inbox')}
              onFocus={() => preloadTabChunk('ashista_inbox')}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_inbox'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Inbox className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_inbox' ? 'text-orange-600' : 'text-slate-400'}`} />
                <div className="text-left min-w-0">
                  <div className="truncate">アシスタ受信箱</div>
                  <div className="text-[10px] font-normal text-slate-500 truncate">ashista@mstcorp.info</div>
                </div>
              </div>
              {ashistaAttentionCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200 tabular-nums shrink-0">
                  {ashistaAttentionCount > 99 ? '99+' : ashistaAttentionCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('ashista_inquiries')}
              onMouseEnter={() => preloadTabChunk('ashista_inquiries')}
              onFocus={() => preloadTabChunk('ashista_inquiries')}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                currentTab === 'ashista_inquiries'
                  ? 'bg-orange-50 text-orange-800 font-bold border border-orange-200 shadow-2xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <Mail className={`w-4 h-4 shrink-0 ${currentTab === 'ashista_inquiries' ? 'text-orange-600' : 'text-slate-400'}`} />
              <span className="text-left">アシスタ問い合わせ・応募一覧</span>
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
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6 custom-scrollbar text-sm">
          {/* Top Quick Navigation: Daily Business Routine (経営・連絡・タスク) */}
          <div className="space-y-1">
            <div className="px-3 pb-1 pt-0.5 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              経営・デイリー業務
            </div>
            <button
              type="button"
              onClick={() => handleItemClick('mst_dashboard')}
              onMouseEnter={() => preloadTabChunk('mst_dashboard')}
              onFocus={() => preloadTabChunk('mst_dashboard')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                isTabActive('mst_dashboard')
                  ? 'bg-blue-50 text-blue-700 font-bold border border-blue-200/80 shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className={`w-4 h-4 ${isTabActive('mst_dashboard') ? 'text-blue-600' : 'text-slate-400'}`} />
              <span>📊 営業Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('unified_calendar')}
              onMouseEnter={() => preloadTabChunk('unified_calendar')}
              onFocus={() => preloadTabChunk('unified_calendar')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                isTabActive('unified_calendar')
                  ? 'bg-purple-50 text-purple-700 font-bold border border-purple-200/80 shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <Calendar className={`w-4 h-4 ${isTabActive('unified_calendar') ? 'text-purple-600' : 'text-slate-400'}`} />
              <span>📅 予定カレンダー</span>
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('inbox_hub')}
              onMouseEnter={() => preloadTabChunk('inbox_hub')}
              onFocus={() => preloadTabChunk('inbox_hub')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                isTabActive('inbox_hub')
                  ? 'bg-purple-50 text-purple-700 font-bold border border-purple-200/80 shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3">
                <Inbox className={`w-4 h-4 ${isTabActive('inbox_hub') ? 'text-purple-600' : 'text-slate-400'}`} />
                <span>📥 統合受信トレイ</span>
              </div>
              {inboxAttentionCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                  {inboxAttentionCount > 99 ? '99+' : inboxAttentionCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleItemClick('ai_tasks')}
              onMouseEnter={() => preloadTabChunk('ai_tasks')}
              onFocus={() => preloadTabChunk('ai_tasks')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                isTabActive('ai_tasks')
                  ? 'bg-purple-50 text-purple-700 font-bold border border-purple-200/80 shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <div className="flex items-center gap-3">
                <CheckSquare className={`w-4 h-4 ${isTabActive('ai_tasks') ? 'text-purple-600' : 'text-slate-400'}`} />
                <span>全社タスク・承認</span>
              </div>
              {pendingApprovalsCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                  {pendingApprovalsCount}
                </span>
              )}
            </button>
          </div>

          {/* Main Groups */}
          {navGroups.map((group) => {
            const isCollapsed = !!collapsedGroups[group.id];
            const hasActiveChild = group.items.some((item) => isTabActive(item.id));
            const GroupIcon = group.icon;

            return (
              <React.Fragment key={group.id}>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="w-full flex items-center justify-between px-2.5 py-1 text-xs font-bold text-slate-400 uppercase tracking-wider hover:text-slate-700 transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <GroupIcon className="w-3.5 h-3.5 text-slate-400" />
                    <span>{group.label}</span>
                  </div>
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>

                {!isCollapsed && (
                  <div className="space-y-0.5 pt-0.5">
                    {group.items.map((item) => {
                      const active = isTabActive(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleItemClick(item.id)}
                          onMouseEnter={() => preloadTabChunk(item.id)}
                          onFocus={() => preloadTabChunk(item.id)}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                            active
                              ? 'bg-purple-50 text-purple-700 font-bold border border-purple-200/70 shadow-xs'
                              : 'text-slate-600 hover:bg-slate-100/70 hover:text-slate-900'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          {item.badge !== undefined && (
                            <span
                              className={`ml-2 px-1.5 py-0.5 text-[10px] font-bold rounded-full border ${
                                item.badgeColor || 'bg-purple-100 text-purple-700 border-purple-200'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {group.id === 'sales' && (
                <div>
                  <button
                    type="button"
                    onClick={() => handleItemClick('communication_send')}
                    onMouseEnter={() => preloadTabChunk('communication_send')}
                    onFocus={() => preloadTabChunk('communication_send')}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      isTabActive('communication_send')
                        ? 'bg-teal-600 text-white font-bold border-teal-700 shadow-xs'
                        : 'bg-teal-50/75 text-teal-900 border-teal-200/90 hover:bg-teal-100/80'
                    }`}
                    title="全工程のメール・LINE送信および配信ログ横断管理"
                  >
                    <Send className={`w-3.5 h-3.5 shrink-0 ${isTabActive('communication_send') ? 'text-white' : 'text-teal-600'}`} />
                    <span className="truncate">📤 メール・LINE送信管理</span>
                  </button>
                </div>
              )}
            </React.Fragment>
            );
          })}

        </div>
        )}

        {/* Footer Settings Accordion (MST mode only; Ashista stays clean & isolated) */}
        {workspaceMode === 'ashista' ? (
          <div className="p-3 border-t border-slate-200 bg-slate-50/70 text-[11px] text-slate-500">
            <div>アシスタ大垣｜有限会社MST</div>
            <div className="text-slate-400 mt-0.5">090-6807-3419 · @436zbvpf</div>
          </div>
        ) : (
        <div className="p-3 border-t border-slate-200 bg-slate-50/70 text-xs">
          <button
            type="button"
            onClick={() => setSettingsOpen(!settingsOpen)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-slate-700 hover:bg-slate-200/60 transition-colors font-medium cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-slate-500" />
              <span>設定・システム管理</span>
            </div>
            {settingsOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {settingsOpen && (
            <div className="mt-2 space-y-1 pl-2 border-l-2 border-purple-300 ml-2 animate-in fade-in duration-150">
              <div className="pt-1 pb-1.5 border-b border-slate-200/80 mb-1.5">
                <label className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer shadow-2xs hover:bg-slate-50">
                  <div className="flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-purple-600" />
                    <span>すべてのメニューを表示</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={showAllMenus}
                    onChange={(e) => handleToggleShowAllMenus(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                  />
                </label>
                <p className="text-[10px] text-slate-400 px-1 mt-0.5 leading-tight">
                  管理メニューや旧導線を常時フル展開します
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenProfile}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <User className="w-3.5 h-3.5 text-purple-500" />
                <span>オーナー企業情報</span>
              </button>
              <button
                type="button"
                onClick={onOpenModelSettings}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <Bot className="w-3.5 h-3.5 text-indigo-500" />
                <span>AIモデル・役割設定</span>
              </button>
              <button
                type="button"
                onClick={onOpenPricing}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
                <span>APIトークン・料金</span>
              </button>
              <button
                type="button"
                onClick={onOpenBackup}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-cyan-500" />
                <span>データバックアップ</span>
              </button>
              <button
                type="button"
                onClick={onOpenConfig}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <Sliders className="w-3.5 h-3.5 text-slate-500" />
                <span>Supabase接続設定</span>
              </button>
              <button
                type="button"
                onClick={onOpenRls}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-slate-600 hover:text-slate-900 hover:bg-white transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
                <span>RLSセキュリティ</span>
              </button>
            </div>
          )}
        </div>
        )}
      </aside>
    </>
  );
};
