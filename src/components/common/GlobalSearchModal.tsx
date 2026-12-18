import React, { useEffect, useMemo, useState } from 'react';
import { Search, X, ArrowRight, CheckSquare, BookOpen, Compass, User } from 'lucide-react';
import type { UnifiedNavTab } from '../UnifiedNavbar';
import type { KnowledgeItem, Project, TaskItem } from '../../types/ai-president';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tab: UnifiedNavTab, options?: any) => void;
  onOpenProfile: () => void;
  tasks: TaskItem[];
  projects: Project[];
  knowledgeItems: KnowledgeItem[];
}

const ROUTE_SHORTCUTS: Array<{
  key?: string;
  id: UnifiedNavTab;
  label: string;
  category: string;
  keywords: string;
  options?: any;
}> = [
  { id: 'mst_dashboard', label: 'ダッシュボード', category: '日常業務', keywords: 'dashboard ダッシュボード top 営業' },
  { id: 'unified_calendar', label: 'カレンダー', category: '日常業務', keywords: 'calendar スケジュール 面談 予定' },
  { id: 'inbox_hub', label: '受信箱', category: '日常業務', keywords: 'inbox 受信 トレイ メール line フォーム' },
  { id: 'ai_tasks', label: 'タスク', category: '日常業務', keywords: 'task 実行履歴 todo プロジェクト' },
  { id: 'ai_approvals', label: '実行履歴・緊急停止', category: '日常業務', keywords: '承認 承認待ち 実行履歴 緊急停止 review approval' },
  { id: 'communication_send', label: '送信管理・履歴', category: '管理', keywords: 'send outbox 送信 履歴 文例 テンプレート' },
  { id: 'ai_acquisition', label: '集客戦略・SNS', category: '集客', keywords: 'sns seo hp メディア' },
  {
    key: 'ai_acquisition_articles',
    id: 'ai_acquisition',
    label: '記事管理（自社メディア）',
    category: '集客',
    keywords: '記事 article ブログ メディア seo',
    options: { acquisitionTab: 'media', mediaTab: 'articles' },
  },
  { id: 'contacts', label: '見込み企業・友だち', category: '集客', keywords: 'contacts line 友だち 見込み' },
  { id: 'marketing_automation', label: 'LINE・メール自動配信', category: '集客', keywords: 'ステップ 配信 broadcast' },
  { id: 'mst_diagnoses', label: 'フォーム・診断', category: '集客', keywords: '診断 フォーム' },
  { id: 'materials_hub', label: '資料', category: '集客', keywords: '資料 成果物 ファイル' },
  { id: 'leads', label: '反響リード', category: '顧客・契約', keywords: 'lead deal 反響 商談' },
  { id: 'document_templates', label: '見積・契約・書類', category: '顧客・契約', keywords: '書類 見積 契約 請求 提案' },
  { id: 'customer_operations', label: '契約・請求・支援', category: '顧客・契約', keywords: '契約 請求 顧問 顧客' },
  { id: 'products', label: '商品・会社台帳', category: '管理', keywords: '商品 会社 マスタ 料金' },
  {
    key: 'communication_send_segments',
    id: 'communication_send',
    label: '対象リスト（送信管理・履歴）',
    category: '管理',
    keywords: '対象リスト セグメント リスト 条件 配信',
    options: { context: { sendMode: 'segments' } },
  },
  { id: 'ai_knowledge', label: '社内ナレッジ', category: '管理', keywords: 'ナレッジ knowledge' },
  { id: 'ai_chat', label: 'AIに相談', category: 'AI相談', keywords: 'chat ai 相談' },
];

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  onNavigateTab,
  onOpenProfile,
  tasks,
  knowledgeItems,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const q = query.trim().toLowerCase();

  const matchedRoutes = useMemo(() => {
    if (!q) return ROUTE_SHORTCUTS.slice(0, 8);
    return ROUTE_SHORTCUTS.filter(
      (r) =>
        r.label.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.keywords.toLowerCase().includes(q),
    ).slice(0, 8);
  }, [q]);

  const matchedTasks = useMemo(() => {
    if (!q) return tasks.slice(0, 4);
    return tasks
      .filter((t) => `${t.title} ${t.description || ''}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [tasks, q]);

  const matchedKnowledge = useMemo(() => {
    if (!q) return knowledgeItems.slice(0, 4);
    return knowledgeItems
      .filter((k) => `${k.title} ${k.content || ''}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [knowledgeItems, q]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 p-4 pt-16 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="w-4 h-4 text-purple-600 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="画面名、タスク、社内ナレッジを検索して移動..."
            className="flex-1 text-sm text-slate-900 placeholder-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto p-4 space-y-4">
          <div>
            <div className="text-[11px] font-bold text-slate-400 mb-1.5 flex items-center gap-1">
              <Compass className="w-3.5 h-3.5" />
              <span>画面ショートカット</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {matchedRoutes.map((route) => (
                <button
                  key={route.key || route.id}
                  type="button"
                  onClick={() => {
                    onNavigateTab(route.id, route.options);
                    onClose();
                  }}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-purple-50 hover:border-purple-200 px-3 py-2 text-left text-xs transition cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-slate-800">{route.label}</div>
                    <div className="text-[10px] text-slate-500">{route.category}</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ))}
              {('オーナー企業情報'.includes(query) || !q) && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProfile();
                  }}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-purple-50 hover:border-purple-200 px-3 py-2 text-left text-xs transition cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <User className="w-3.5 h-3.5 text-purple-600" />
                    <div>
                      <div className="font-semibold text-slate-800">オーナー企業情報</div>
                      <div className="text-[10px] text-slate-500">設定・システム管理</div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
              )}
            </div>
          </div>

          {matchedTasks.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-slate-400 mb-1.5 flex items-center gap-1">
                <CheckSquare className="w-3.5 h-3.5" />
                <span>関連タスク</span>
              </div>
              <div className="space-y-1">
                {matchedTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onNavigateTab('ai_tasks');
                      onClose();
                    }}
                    className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-left text-xs cursor-pointer"
                  >
                    <span className="truncate font-medium text-slate-800">{t.title}</span>
                    <span className="text-[10px] text-slate-500 shrink-0 ml-2">
                      {t.dueDate ? `期限: ${t.dueDate}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchedKnowledge.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-slate-400 mb-1.5 flex items-center gap-1">
                <BookOpen className="w-3.5 h-3.5" />
                <span>社内ナレッジ</span>
              </div>
              <div className="space-y-1">
                {matchedKnowledge.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => {
                      onNavigateTab('ai_knowledge');
                      onClose();
                    }}
                    className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-left text-xs cursor-pointer"
                  >
                    <span className="truncate font-medium text-slate-800">{k.title}</span>
                    <span className="text-[10px] text-purple-600 shrink-0 ml-2">{k.category}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
