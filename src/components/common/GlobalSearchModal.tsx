import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  Building2,
  UserRound,
  Briefcase,
  FileText,
  CheckSquare,
  BookOpen,
  Inbox,
  Send,
  Compass,
  FolderKanban,
  ArrowRight,
  Loader2,
  ClipboardList,
  Settings,
} from 'lucide-react';
import { getSupabase } from '../../lib/supabaseClient';
import { UnifiedNavTab } from '../UnifiedNavbar';
import { KnowledgeItem, Project, TaskItem } from '../../types';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tab: UnifiedNavTab, options?: any) => void;
  onOpenProfile?: () => void;
  tasks?: TaskItem[];
  projects?: Project[];
  knowledgeItems?: KnowledgeItem[];
}

interface SearchResultItem {
  id: string;
  category:
    | 'navigation'
    | 'company'
    | 'contact'
    | 'deal'
    | 'lead'
    | 'document'
    | 'form'
    | 'task'
    | 'project'
    | 'knowledge'
    | 'outbox';
  categoryLabel: string;
  title: string;
  subtitle?: string;
  badge?: string;
  onSelect: () => void;
}

interface NavDestination {
  tab?: UnifiedNavTab;
  action?: 'profile';
  title: string;
  subtitle: string;
  keywords: string;
  badge: string;
  options?: any;
}

const NAV_DESTINATIONS: NavDestination[] = [
  { tab: 'mst_dashboard', title: '営業Dashboard', subtitle: '本日アクション・売上・パイプライン統括', keywords: 'dashboard ダッシュボード ホーム 売上 本日', badge: 'メイン' },
  { tab: 'inbox_hub', title: '統合受信トレイ', subtitle: 'フォーム回答・LINEチャット・受信メール', keywords: 'inbox 受信トレイ フォーム 診断 line メール', badge: '受信' },
  { tab: 'unified_calendar', title: '予定カレンダー', subtitle: '商談・面談・タスク・Googleカレンダー同期', keywords: 'calendar カレンダー 予定 面談 日程', badge: '予定' },
  { tab: 'communication_send', title: 'メール・LINE送信管理', subtitle: '新規送信・送信完了/失敗履歴の確認', keywords: 'send 送信履歴 メール line 配信', badge: '送信' },
  { tab: 'leads', title: '反響リード・商談パイプライン', subtitle: '問い合わせ反響〜商談案件の進捗管理', keywords: 'leads deals リード 商談 パイプライン 案件', badge: '営業' },
  { tab: 'customers', title: '契約顧客台帳', subtitle: '成約済み顧客の一覧と契約ステータス', keywords: 'customers 顧客 契約 取引先', badge: '顧客' },
  { tab: 'companies', title: '会社・商品台帳', subtitle: '会社マスタ・販売商品・料金台帳', keywords: 'companies products 会社 台帳 商品 マスタ', badge: '台帳' },
  { tab: 'document_templates', title: '重要書類・見積・契約', subtitle: '提案書・見積書・契約書・請求書の作成と送付', keywords: 'documents 書類 見積 契約 請求 提案書', badge: '書類' },
  { tab: 'customer_operations', title: '契約・請求・顧問支援', subtitle: '契約更新・入金管理・支援プロジェクト', keywords: 'operations billing invoice 契約 請求 入金 顧問', badge: '運用' },
  { tab: 'mst_diagnoses', title: 'フォーム作成・配布資料', subtitle: '無料診断・資料請求・お問合せフォーム設定', keywords: 'forms diagnosis フォーム 診断 資料', badge: 'フォーム' },
  { tab: 'contacts', title: '見込み企業・友だちリスト', subtitle: '連絡先・LINE友だち・タグ辞書管理', keywords: 'contacts line 友だち 連絡先 タグ', badge: '名簿' },
  { tab: 'prospects', title: '見込み企業（AI検索）', subtitle: 'ターゲット企業リスト・アプローチ進捗', keywords: 'prospects 見込み企業 開拓', badge: '開拓' },
  { tab: 'marketing_automation', title: 'LINE・メール自動配信', subtitle: 'シナリオ配信・ステップ自動化・配信ルール', keywords: 'marketing automation 自動配信 シナリオ', badge: '自動配信' },
  { tab: 'ai_acquisition', title: '集客戦略・SNS・メディア', subtitle: 'オウンドメディア記事・SNS投稿・SEO分析', keywords: 'acquisition media seo sns 記事 メディア 集客', badge: '集客' },
  { tab: 'ai_tasks', title: '全社タスク・承認管理', subtitle: '通常タスク・システム自動起票・承認待ち', keywords: 'tasks approvals タスク 承認 履歴', badge: 'タスク' },
  { tab: 'product_hub', title: '新規商品企画・プロジェクト開発', subtitle: '商品企画・開発プロジェクト管理', keywords: 'product project 商品 企画 プロジェクト', badge: '企画' },
  { tab: 'ai_chat', title: 'AI社長室・対話', subtitle: '経営壁打ち・事業相談AI', keywords: 'ai chat 社長 相談', badge: 'AI' },
  { tab: 'ai_knowledge', title: '社内ナレッジ保管庫', subtitle: 'AI参照ナレッジ・業務マニュアル', keywords: 'knowledge ナレッジ 知識 マニュアル', badge: '知識' },
  { tab: 'materials_hub', title: '資料・成果物ハブ（統合）', subtitle: '成果物保管庫・配布PDF・ナレッジ・書類テンプレート・文例ストック統合入口', keywords: 'materials 資料 成果物 保管庫 pdf ナレッジ テンプレート 文例', badge: '資料' },
  { tab: 'muse_integration', title: 'Muse 連携API・承認キュー', subtitle: '外部AI連携キー・承認待ち下書き実行', keywords: 'muse claude api 連携 キュー キー', badge: 'API' },
  { action: 'profile', title: 'オーナー企業情報・作成者プロファイル', subtitle: '自社基本情報・AI記憶プロファイル設定', keywords: 'profile company オーナー 企業情報 設定 プロファイル', badge: '設定' },
];

function escapeLikePattern(value: string): string {
  return value.replace(/[%_\\]/g, (ch) => `\\${ch}`);
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  onNavigateTab,
  onOpenProfile,
  tasks = [],
  projects = [],
  knowledgeItems = [],
}) => {
  const [query, setQuery] = useState('');
  const [dbResults, setDbResults] = useState<SearchResultItem[]>([]);
  const [searchingDb, setSearchingDb] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();

  // 1. Navigation quick matches
  const navigationResults = useMemo<SearchResultItem[]>(() => {
    const matched = trimmedQuery
      ? NAV_DESTINATIONS.filter(
          (item) =>
            item.title.toLowerCase().includes(normalizedQuery) ||
            item.subtitle.toLowerCase().includes(normalizedQuery) ||
            item.keywords.toLowerCase().includes(normalizedQuery),
        )
      : NAV_DESTINATIONS.slice(0, 6);

    return matched.slice(0, 8).map((item, idx) => ({
      id: `nav-${item.tab || item.action || idx}`,
      category: 'navigation',
      categoryLabel: '画面・機能へ移動',
      title: item.title,
      subtitle: item.subtitle,
      badge: item.badge,
      onSelect: () => {
        onClose();
        if (item.action === 'profile') {
          onOpenProfile?.();
        } else if (item.tab) {
          onNavigateTab(item.tab, item.options);
        }
      },
    }));
  }, [trimmedQuery, normalizedQuery, onClose, onNavigateTab, onOpenProfile]);

  // 2. Local workspace state (tasks / projects / knowledge)
  const localWorkspaceResults = useMemo<SearchResultItem[]>(() => {
    if (!trimmedQuery) return [];
    const results: SearchResultItem[] = [];

    tasks
      .filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          (t.description || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 5)
      .forEach((t) => {
        results.push({
          id: `local-task-${t.id}`,
          category: 'task',
          categoryLabel: '全社タスク',
          title: t.title,
          subtitle: t.dueDate ? `期限: ${t.dueDate}` : t.assignee?.name || '通常タスク',
          badge: t.status === 'completed' ? '完了' : '未完了',
          onSelect: () => {
            onClose();
            onNavigateTab('ai_tasks');
          },
        });
      });

    projects
      .filter(
        (p) =>
          p.name.toLowerCase().includes(normalizedQuery) ||
          (p.objective || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 4)
      .forEach((p) => {
        results.push({
          id: `local-proj-${p.id}`,
          category: 'project',
          categoryLabel: 'プロジェクト',
          title: p.name,
          subtitle: p.objective || 'プロジェクト管理',
          badge: p.status,
          onSelect: () => {
            onClose();
            onNavigateTab('ai_projects');
          },
        });
      });

    knowledgeItems
      .filter(
        (k) =>
          k.title.toLowerCase().includes(normalizedQuery) ||
          (k.content || '').toLowerCase().includes(normalizedQuery),
      )
      .slice(0, 4)
      .forEach((k) => {
        results.push({
          id: `local-know-${k.id}`,
          category: 'knowledge',
          categoryLabel: '社内ナレッジ',
          title: k.title,
          subtitle: k.category || 'ナレッジ',
          onSelect: () => {
            onClose();
            onNavigateTab('ai_knowledge');
          },
        });
      });

    return results;
  }, [trimmedQuery, normalizedQuery, tasks, projects, knowledgeItems, onClose, onNavigateTab]);

  // 3. Live Supabase records search (debounced)
  useEffect(() => {
    if (!isOpen) return;
    if (!trimmedQuery) {
      setDbResults([]);
      setSearchingDb(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setSearchingDb(true);
    const timer = window.setTimeout(async () => {
      const supabase = getSupabase();
      if (!supabase) {
        if (requestSeqRef.current === seq) {
          setDbResults([]);
          setSearchingDb(false);
        }
        return;
      }

      const pattern = `%${escapeLikePattern(trimmedQuery)}%`;
      try {
        const [
          companiesRes,
          contactsRes,
          dealsRes,
          leadsRes,
          docsRes,
          formsRes,
          sysTasksRes,
          outboxRes,
        ] = await Promise.allSettled([
          supabase
            .from('companies')
            .select('id, company_name, industry, email')
            .or(`company_name.ilike.${pattern},industry.ilike.${pattern},email.ilike.${pattern}`)
            .limit(6),
          supabase
            .from('contacts')
            .select('id, full_name, email, phone, company_id')
            .or(`full_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern}`)
            .limit(6),
          supabase
            .from('deals')
            .select('id, company_id, proposal_plan_name, deal_name, proposal_status')
            .or(`proposal_plan_name.ilike.${pattern},deal_name.ilike.${pattern}`)
            .limit(6),
          supabase
            .from('leads')
            .select('id, company_id, name, company_name, email, inquiry_type, status')
            .or(`name.ilike.${pattern},company_name.ilike.${pattern},email.ilike.${pattern},inquiry_type.ilike.${pattern}`)
            .limit(6),
          supabase
            .from('customer_documents')
            .select('id, title, doc_type, status, company_id')
            .ilike('title', pattern)
            .limit(6),
          supabase
            .from('diagnosis_forms')
            .select('id, name, public_slug, form_type')
            .or(`name.ilike.${pattern},public_slug.ilike.${pattern}`)
            .limit(5),
          supabase
            .from('tasks')
            .select('id, title, status, priority, due_date')
            .or(`title.ilike.${pattern},description.ilike.${pattern}`)
            .limit(6),
          supabase
            .from('communication_outbox')
            .select('id, channel, recipient_address, subject, status')
            .or(`subject.ilike.${pattern},recipient_address.ilike.${pattern},body_text.ilike.${pattern}`)
            .order('created_at', { ascending: false })
            .limit(5),
        ]);

        if (requestSeqRef.current !== seq) return;

        const items: SearchResultItem[] = [];

        if (companiesRes.status === 'fulfilled' && Array.isArray(companiesRes.value.data)) {
          companiesRes.value.data.forEach((c: any) => {
            items.push({
              id: `db-comp-${c.id}`,
              category: 'company',
              categoryLabel: '会社台帳',
              title: c.company_name || c.id,
              subtitle: [c.industry, c.email].filter(Boolean).join(' · ') || `ID: ${c.id}`,
              onSelect: () => {
                onClose();
                onNavigateTab('companies', { context: { companyId: c.id } });
              },
            });
          });
        }

        if (contactsRes.status === 'fulfilled' && Array.isArray(contactsRes.value.data)) {
          contactsRes.value.data.forEach((ct: any) => {
            items.push({
              id: `db-contact-${ct.id}`,
              category: 'contact',
              categoryLabel: '連絡先・友だち',
              title: ct.full_name || ct.email || '連絡先',
              subtitle: [ct.email, ct.phone].filter(Boolean).join(' · ') || '連絡先台帳',
              onSelect: () => {
                onClose();
                onNavigateTab('contacts');
              },
            });
          });
        }

        if (dealsRes.status === 'fulfilled' && Array.isArray(dealsRes.value.data)) {
          dealsRes.value.data.forEach((d: any) => {
            items.push({
              id: `db-deal-${d.id}`,
              category: 'deal',
              categoryLabel: '商談案件',
              title: d.proposal_plan_name || d.deal_name || `商談 #${d.id}`,
              subtitle: d.proposal_status ? `状態: ${d.proposal_status}` : '商談パイプライン',
              badge: d.proposal_status || undefined,
              onSelect: () => {
                onClose();
                onNavigateTab('deals', { context: d.company_id ? { companyId: d.company_id } : undefined });
              },
            });
          });
        }

        if (leadsRes.status === 'fulfilled' && Array.isArray(leadsRes.value.data)) {
          leadsRes.value.data.forEach((l: any) => {
            items.push({
              id: `db-lead-${l.id}`,
              category: 'lead',
              categoryLabel: '反響リード',
              title: l.company_name || l.name || l.email || 'リード',
              subtitle: [l.inquiry_type, l.email].filter(Boolean).join(' · ') || '反響リード一覧',
              badge: l.status || undefined,
              onSelect: () => {
                onClose();
                onNavigateTab('leads', { context: { leadId: l.id, companyId: l.company_id } });
              },
            });
          });
        }

        if (docsRes.status === 'fulfilled' && Array.isArray(docsRes.value.data)) {
          docsRes.value.data.forEach((doc: any) => {
            items.push({
              id: `db-doc-${doc.id}`,
              category: 'document',
              categoryLabel: '重要書類',
              title: doc.title || '書類',
              subtitle: [doc.doc_type, doc.status].filter(Boolean).join(' · '),
              onSelect: () => {
                onClose();
                onNavigateTab('document_templates', {
                  context: { documentId: doc.id, companyId: doc.company_id || undefined },
                });
              },
            });
          });
        }

        if (formsRes.status === 'fulfilled' && Array.isArray(formsRes.value.data)) {
          formsRes.value.data.forEach((f: any) => {
            items.push({
              id: `db-form-${f.id}`,
              category: 'form',
              categoryLabel: 'フォーム・診断',
              title: f.name || f.public_slug || 'フォーム',
              subtitle: f.public_slug ? `slug: ${f.public_slug}` : f.form_type || '',
              onSelect: () => {
                onClose();
                onNavigateTab('mst_diagnoses', { context: { formId: f.id } });
              },
            });
          });
        }

        if (sysTasksRes.status === 'fulfilled' && Array.isArray(sysTasksRes.value.data)) {
          sysTasksRes.value.data.forEach((st: any) => {
            items.push({
              id: `db-systask-${st.id}`,
              category: 'task',
              categoryLabel: '自動起票タスク',
              title: st.title,
              subtitle: st.due_date ? `期限: ${st.due_date}` : '全社タスク・承認管理',
              badge: st.status === 'done' || st.status === 'completed' ? '完了' : '未完了',
              onSelect: () => {
                onClose();
                onNavigateTab('ai_tasks');
              },
            });
          });
        }

        if (outboxRes.status === 'fulfilled' && Array.isArray(outboxRes.value.data)) {
          outboxRes.value.data.forEach((ob: any) => {
            items.push({
              id: `db-outbox-${ob.id}`,
              category: 'outbox',
              categoryLabel: '送信履歴',
              title: ob.subject || ob.recipient_address || '送信履歴',
              subtitle: `${ob.channel === 'line' ? 'LINE' : 'メール'} · ${ob.recipient_address || ''}`,
              badge: ob.status,
              onSelect: () => {
                onClose();
                onNavigateTab('communication_send');
              },
            });
          });
        }

        setDbResults(items);
      } catch {
        if (requestSeqRef.current === seq) setDbResults([]);
      } finally {
        if (requestSeqRef.current === seq) setSearchingDb(false);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [isOpen, trimmedQuery, onClose, onNavigateTab]);

  const allResults = useMemo(
    () => [...navigationResults, ...localWorkspaceResults, ...dbResults],
    [navigationResults, localWorkspaceResults, dbResults],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [allResults.length, trimmedQuery]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (allResults.length > 0 ? (prev + 1) % allResults.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        allResults.length > 0 ? (prev - 1 + allResults.length) % allResults.length : 0,
      );
      return;
    }
    if (e.key === 'Enter' && allResults[activeIndex]) {
      e.preventDefault();
      allResults[activeIndex].onSelect();
    }
  };

  const renderCategoryIcon = (category: SearchResultItem['category']) => {
    switch (category) {
      case 'company':
        return <Building2 className="w-4 h-4 text-blue-600" />;
      case 'contact':
      case 'lead':
        return <UserRound className="w-4 h-4 text-teal-600" />;
      case 'deal':
        return <Briefcase className="w-4 h-4 text-emerald-600" />;
      case 'document':
        return <FileText className="w-4 h-4 text-purple-600" />;
      case 'form':
        return <ClipboardList className="w-4 h-4 text-amber-600" />;
      case 'task':
        return <CheckSquare className="w-4 h-4 text-rose-600" />;
      case 'project':
        return <FolderKanban className="w-4 h-4 text-indigo-600" />;
      case 'knowledge':
        return <BookOpen className="w-4 h-4 text-cyan-600" />;
      case 'outbox':
        return <Send className="w-4 h-4 text-slate-600" />;
      case 'navigation':
      default:
        return <Compass className="w-4 h-4 text-purple-600" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="全体検索・画面移動"
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input Bar */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
          <Search className="w-5 h-5 text-purple-600 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="画面移動、顧客・企業名、商談、書類、フォーム、タスクを検索..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder-slate-400 focus:outline-none"
          />
          {searchingDb && <Loader2 className="w-4 h-4 text-purple-600 animate-spin shrink-0" />}
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
              aria-label="検索語をクリア"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-mono text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Esc
          </button>
        </div>

        {/* Results List */}
        <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
          {!trimmedQuery && (
            <div className="px-4 py-2 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
              よく使う画面へクイック移動（キーワード入力で会社・顧客・商談・書類・タスクを横断検索）
            </div>
          )}

          {allResults.length === 0 && !searchingDb ? (
            <div className="py-12 px-6 text-center text-xs text-slate-500 space-y-2">
              <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-semibold text-slate-700">
                「{trimmedQuery}」に一致する画面やデータが見つかりませんでした
              </p>
              <p className="text-[11px] text-slate-400">
                会社名・担当者名・書類名・フォーム名・画面名などで検索できます
              </p>
            </div>
          ) : (
            allResults.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                    isActive ? 'bg-purple-50/90' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 shadow-2xs">
                      {renderCategoryIcon(item.category)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          {item.categoryLabel}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {item.title}
                        </span>
                        {item.badge && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                  </div>
                  <ArrowRight className={`w-4 h-4 shrink-0 ${isActive ? 'text-purple-600' : 'text-slate-300'}`} />
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>↑↓ 選択</span>
            <span>Enter 移動</span>
            <span>Esc 閉じる</span>
          </div>
          <span className="font-mono">⌘K / Ctrl+K でいつでも開閉</span>
        </div>
      </div>
    </div>
  );
};
