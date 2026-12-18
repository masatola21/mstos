import React, { useEffect, useState, useMemo } from 'react';
import { TableKey, TABLE_CONFIGS, DiagnosisStatus } from '../types/database';
import { fetchTableCounts, fetchDiagnosisCounts, DataFetchError, fetchCompaniesList } from '../services/dataService';
import { getAuthHeaders, getSupabase } from '../lib/supabaseClient';
import { getStatusBadgeClass } from '../utils/statusBadges';
import { todayJst } from '../utils/date';
import type { TaskItem, Priority } from '../types';
import type { ManagedContract, ManagedInvoice } from '../types/matrix';
import { dedupeRecordsById } from '../utils/operationsDedup';
import { getViewCache, setViewCache } from '../utils/viewDataCache';
import {
  buildMonthlyRevenueBuckets,
  formatYearMonthLabel,
  getInvoiceAmounts,
} from '../utils/monthlyRevenue';
import { deduplicateSystemTasks, hasDuplicateOpenWorkspaceTask } from '../utils/taskDeduplication';
import { summarizeTaskCounts, SYSTEM_TASKS_CACHE_KEY, type SystemTaskSummaryLike } from '../utils/taskMetrics';
import { isUnrespondedLeadStatus, summarizeLeadCounts } from '../utils/crmPipelineFlow';
import { formatHumanError } from '../utils/humanErrorMessage';
import {
  Building2,
  TrendingUp,
  RefreshCw,
  AlertCircle,
  FileCode2,
  DollarSign,
  Layers,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  X,
  Plus,
  CheckSquare,
  Square,
  Receipt,
  Briefcase,
  Inbox,
  FileText,
  Send,
  CheckCircle2,
} from 'lucide-react';

export interface DashboardProps {
  onNavigateTab: (tab: any, options?: any) => void;
  onOpenCreate: (tab: TableKey) => void;
  onOpenRls: () => void;
  onStageTransitionTask?: (event: {
    transitionType: 'prospect_to_lead' | 'lead_to_deal' | 'deal_to_customer';
    sourceRecord: any;
    targetTable: 'leads' | 'deals' | 'customers';
    targetRecordId?: string | number;
  }) => void;
  tasks?: TaskItem[];
  onCreateTask?: (task: Omit<TaskItem, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateTask?: (task: TaskItem) => void;
  contracts?: ManagedContract[];
  invoices?: ManagedInvoice[];
  pendingApprovalsCount?: number;
  inboxAttentionCount?: number;
  onOpenCustomerWorkspace?: (
    companyId: string,
    destination: 'documents' | 'operations' | 'diagnoses' | 'forms' | 'send' | 'deals',
    recordContext?: any
  ) => void;
  onOpenSendCenter?: (params: { kind?: any; companyId?: string; contactId?: string; formId?: string }) => void;
}

// 優先アクションのデータ型
export interface PriorityActionItem {
  id: string;
  type:
    | 'meeting'
    | 'urgent_lead'
    | 'deal_followup'
    | 'invoice_due'
    | 'sales_task'
    | 'acquisition_outreach'
    | 'acquisition_sns'
    | 'acquisition_hp'
    | 'acquisition_offline';
  title: string;
  subtitle: string;
  urgency: 'critical' | 'high' | 'normal';
  timeLabel?: string;
  targetCompany?: string;
  companyId?: string;
  recordId?: string;
  amount?: number;
  completed: boolean;
  actionButtonLabel: string;
  onAction: () => void;
  onToggleComplete: () => void;
}

interface DashboardCacheSnapshot {
  counts: Record<TableKey, number>;
  dealsList: any[];
  leadsList: any[];
  prospectsList: any[];
  companiesEntries: Array<[string, string]>;
  awaitingLineChats: Array<{
    lineUserId: string;
    displayName: string;
    lastInboundBody: string;
    lastInboundAt: string;
    unreadCount: number;
  }>;
  inboxEmailUnread: number;
  pipelineSummary: {
    amount: number;
    count: number;
    wonAmount: number;
    wonCount: number;
    totalDeals: number;
  };
  inflowBreakdown: Array<{ source: string; count: number; percentage: number }>;
  diagnosisStats: { total: number; byStatus: Record<DiagnosisStatus, number> };
  supabaseInvoices: ManagedInvoice[] | null;
  systemTasks?: SystemTaskSummaryLike[];
}

const DASHBOARD_CACHE_KEY = 'dashboard_snapshot';

export const Dashboard: React.FC<DashboardProps> = ({
  onNavigateTab,
  onOpenCreate,
  onOpenRls,
  onStageTransitionTask,
  tasks = [],
  onCreateTask,
  onUpdateTask,
  contracts = [],
  invoices = [],
  pendingApprovalsCount = 0,
  inboxAttentionCount,
  onOpenCustomerWorkspace,
  onOpenSendCenter,
}) => {
  const todayStr = useMemo(() => todayJst(), []);
  const initialCacheRef = React.useRef<DashboardCacheSnapshot | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = getViewCache<DashboardCacheSnapshot>(DASHBOARD_CACHE_KEY);
  }
  const initialCache = initialCacheRef.current;

  const [counts, setCounts] = useState<Record<TableKey, number>>(() =>
    initialCache?.counts || {
      companies: 0,
      contacts: 0,
      prospects: 0,
      leads: 0,
      products: 0,
      deals: 0,
      customers: 0,
    },
  );

  const [dealsList, setDealsList] = useState<any[]>(() => initialCache?.dealsList || []);
  const [leadsList, setLeadsList] = useState<any[]>(() => initialCache?.leadsList || []);
  const [prospectsList, setProspectsList] = useState<any[]>(() => initialCache?.prospectsList || []);
  const [companiesMap, setCompaniesMap] = useState<Map<string, string>>(() =>
    initialCache?.companiesEntries ? new Map(initialCache.companiesEntries) : new Map(),
  );
  const [awaitingLineChats, setAwaitingLineChats] = useState<Array<{
    lineUserId: string;
    displayName: string;
    lastInboundBody: string;
    lastInboundAt: string;
    unreadCount: number;
  }>>(() => initialCache?.awaitingLineChats || []);
  const [inboxEmailUnread, setInboxEmailUnread] = useState(() => initialCache?.inboxEmailUnread || 0);

  const [pipelineSummary, setPipelineSummary] = useState(() =>
    initialCache?.pipelineSummary || {
      amount: 0,
      count: 0,
      wonAmount: 0,
      wonCount: 0,
      totalDeals: 0,
    },
  );

  const [inflowBreakdown, setInflowBreakdown] = useState<Array<{ source: string; count: number; percentage: number }>>(() =>
    initialCache?.inflowBreakdown || [],
  );
  const [diagnosisStats, setDiagnosisStats] = useState<{ total: number; byStatus: Record<DiagnosisStatus, number> }>(() =>
    initialCache?.diagnosisStats || {
      total: 0,
      byStatus: { received: 0, completed: 0, generating: 0, reported: 0 },
    },
  );

  const [loading, setLoading] = useState(() => !initialCache);
  const [fetchError, setFetchError] = useState<DataFetchError | null>(null);
  const [supabaseInvoices, setSupabaseInvoices] = useState<ManagedInvoice[] | null>(() =>
    initialCache?.supabaseInvoices ?? null,
  );
  const [systemTasks, setSystemTasks] = useState<SystemTaskSummaryLike[]>(() => {
    if (initialCache?.systemTasks) return initialCache.systemTasks;
    const shared = getViewCache<SystemTaskSummaryLike[]>(SYSTEM_TASKS_CACHE_KEY);
    return shared || [];
  });
  const [completingSystemTaskIds, setCompletingSystemTaskIds] = useState<Set<string>>(() => new Set());
  const [revenueAnchorMonth, setRevenueAnchorMonth] = useState<string>(() => todayStr.slice(0, 7));
  const [revenueMonthRange, setRevenueMonthRange] = useState<6 | 12>(6);
  const [expandedRevenueMonth, setExpandedRevenueMonth] = useState<string>(() => todayStr.slice(0, 7));

  // 本日アクション用のローカル完了ステート（商談やリードの今日のアクション完了チェック用）
  const [completedItemIds, setCompletedItemIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(`mst_completed_actions_${todayStr}`);
      return saved ? new Set(JSON.parse(saved)) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  });

  // 折りたたみセクション（既定では閉じて初期負荷を下げる）
  const [isMonthlyRevenueOpen, setIsMonthlyRevenueOpen] = useState(false);
  const [isFunnelOpen, setIsFunnelOpen] = useState(false);
  const [isLedgerSummaryOpen, setIsLedgerSummaryOpen] = useState(false);

  // インライン・クイックタスク追加用の入力
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickTaskPriority, setQuickTaskPriority] = useState<Priority>('high');
  const [isSubmittingTask, setIsSubmittingTask] = useState(false);
  const [quickTaskError, setQuickTaskError] = useState('');

  const toggleActionComplete = (id: string) => {
    setCompletedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(`mst_completed_actions_${todayStr}`, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });
  };

  const executeLoadData = async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
    }
    setFetchError(null);
    try {
      const supabase = getSupabase();

      const fetchDeals = async () => {
        if (!supabase) return { data: null };
        const res = await supabase
          .from('deals')
          .select('id, company_id, lead_id, product_id, deal_name, proposal_plan_name, total_amount, amount, proposal_status, stage, status, close_date, meeting_date, next_followup_at, memo, created_at, updated_at')
          .order('created_at', { ascending: false })
          .limit(500);
        if (res.error) {
          return await supabase.from('deals').select('*').order('created_at', { ascending: false }).limit(500);
        }
        return res;
      };

      const fetchProspects = async () => {
        if (!supabase) return { data: null };
        const res = await supabase
          .from('prospects')
          .select('id, company_id, approach_method, status, email, contact_person, target_flag, last_contacted_at, created_at')
          .order('created_at', { ascending: false })
          .limit(500);
        if (res.error) {
          return await supabase.from('prospects').select('*').order('created_at', { ascending: false }).limit(500);
        }
        return res;
      };

      const fetchSystemTasks = async () => {
        if (!supabase) return { data: null };
        const pageSize = 500;
        const allTasks: any[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const primary = await supabase
            .from('tasks')
            .select('id,title,description,status,priority,due_date,created_at')
            .order('created_at', { ascending: false })
            .range(offset, offset + pageSize - 1);
          const page = !primary.error
            ? primary
            : await supabase.from('tasks').select('*')
                .order('created_at', { ascending: false })
                .range(offset, offset + pageSize - 1);
          if (page.error) return { data: null, error: page.error };
          const rows = page.data || [];
          allTasks.push(...rows);
          if (rows.length < pageSize) break;
        }
        return { data: allTasks, error: null };
      };

      const [
        tableRes,
        diagRes,
        companiesData,
        dealsRes,
        leadsRes,
        prospectsRes,
        invoicesRes,
        systemTasksRes,
        inboxSummaryPayload,
      ] = await Promise.all([
        fetchTableCounts(),
        fetchDiagnosisCounts(),
        fetchCompaniesList(),
        fetchDeals(),
        (async () => {
          if (!supabase) return { data: null };
          const pageSize = 1000;
          const allLeads: any[] = [];
          for (let offset = 0; ; offset += pageSize) {
            const primary = await supabase
              .from('leads')
              .select('id, company_id, contact_id, line_user_id, source, service_type, inquiry_type, status, priority_channel, meeting_date, meeting_start_time, next_action_at, notes, created_at')
              .order('created_at', { ascending: false })
              .range(offset, offset + pageSize - 1);
            const page = !primary.error
              ? primary
              : await supabase
                  .from('leads')
                  .select('*')
                  .order('created_at', { ascending: false })
                  .range(offset, offset + pageSize - 1);
            if (page.error) return { data: null, error: page.error };
            const rows = page.data || [];
            allLeads.push(...rows);
            if (rows.length < pageSize) break;
          }
          return { data: allLeads, error: null };
        })(),
        fetchProspects(),
        supabase
          ? supabase
              .from('customer_invoices')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(500)
          : Promise.resolve({ data: null }),
        fetchSystemTasks(),
        supabase
          ? getAuthHeaders()
              .then((authHeaders) => fetch('/api/inbox/summary', { headers: authHeaders }))
              .then((res) => (res.ok ? res.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      let nextCounts = counts;
      if (tableRes.error) {
        setFetchError(tableRes.error);
      } else {
        nextCounts = tableRes.counts;
        setCounts(tableRes.counts);
      }

      let nextDiagStats = diagnosisStats;
      if (diagRes) {
        nextDiagStats = { total: diagRes.total, byStatus: diagRes.byStatus };
        setDiagnosisStats(nextDiagStats);
      }

      const compMap = new Map<string, string>();
      companiesData.forEach((c) => {
        compMap.set(String(c.id), c.company_name);
      });
      setCompaniesMap(compMap);

      let nextDealsList = dealsList;
      let nextPipelineSummary = pipelineSummary;
      const dealsData = dealsRes?.data;
      if (dealsData) {
        const enriched = dealsData.map((d: any) => ({
          ...d,
          companyName: compMap.get(String(d.company_id)) || '企業未設定',
        }));
        nextDealsList = enriched;
        setDealsList(enriched);

        let amount = 0;
        let count = 0;
        let wonAmount = 0;
        let wonCount = 0;
        const totalDeals = dealsData.length;

        dealsData.forEach((deal: any) => {
          const val = Number(deal.total_amount ?? deal.amount ?? 0) || 0;
          const status = deal.proposal_status || deal.stage || '';
          if (status === '受注') {
            wonAmount += val;
            wonCount += 1;
          } else if (status !== '失注') {
            amount += val;
            count += 1;
          }
        });

        nextPipelineSummary = { amount, count, wonAmount, wonCount, totalDeals };
        setPipelineSummary(nextPipelineSummary);
      }

      let nextLeadsList = leadsList;
      let nextInflowBreakdown = inflowBreakdown;
      const leadsData = leadsRes?.data;
      if (leadsData) {
        const enrichedLeads = leadsData.map((l: any) => ({
          ...l,
          companyName: compMap.get(String(l.company_id)) || '反響新規（会社未紐付け）',
        }));
        nextLeadsList = enrichedLeads;
        setLeadsList(enrichedLeads);

        const sourceMap = new Map<string, number>();
        leadsData.forEach((lead: any) => {
          const rawSource = lead.source?.trim() || lead.service_type?.trim() || '自社HP / 直接反響';
          sourceMap.set(rawSource, (sourceMap.get(rawSource) || 0) + 1);
        });
        const total = leadsData.length;
        const sorted = Array.from(sourceMap.entries())
          .map(([source, cnt]) => ({
            source,
            count: cnt,
            percentage: Math.round((cnt / (total || 1)) * 100),
          }))
          .sort((a, b) => b.count - a.count);
        nextInflowBreakdown = sorted;
        setInflowBreakdown(sorted);
      }

      let nextProspectsList = prospectsList;
      const prospectsData = prospectsRes?.data;
      if (prospectsData) {
        const enrichedProspects = prospectsData.map((p: any) => ({
          ...p,
          companyName: compMap.get(String(p.company_id)) || '見込み企業（会社未設定）',
        }));
        nextProspectsList = enrichedProspects;
        setProspectsList(enrichedProspects);
      }

      let nextSupabaseInvoices = supabaseInvoices;
      const invoicesData = invoicesRes?.data;
      if (invoicesData) {
        const asTime = (value: string | null | undefined) => (value ? Date.parse(value) || Date.now() : Date.now());
        const mappedInvoices: ManagedInvoice[] = dedupeRecordsById(invoicesData).map((row: any) => ({
          id: String(row.legacy_id || row.id),
          invoiceNumber: String(row.invoice_number || ''),
          title: String(row.title || '請求書'),
          productId: row.product_id || undefined,
          companyId: row.company_id || undefined,
          recipientName: String(row.recipient_name || (row.company_id ? compMap.get(String(row.company_id)) : '') || ''),
          amount: Number(row.amount || 0),
          taxAmount: row.tax_amount == null ? undefined : Number(row.tax_amount),
          status: (row.status || 'draft') as ManagedInvoice['status'],
          issueDate: row.issue_date || '',
          dueDate: row.due_date || '',
          paidDate: row.paid_at || undefined,
          notes: row.notes || undefined,
          createdAt: asTime(row.created_at),
          updatedAt: asTime(row.updated_at),
        }));
        nextSupabaseInvoices = mappedInvoices;
        setSupabaseInvoices(mappedInvoices);
      }

      let nextSystemTasks = systemTasks;
      const systemTasksData = systemTasksRes?.data;
      if (Array.isArray(systemTasksData)) {
        const { tasks: dedupedSystemTasks } = deduplicateSystemTasks(systemTasksData as SystemTaskSummaryLike[]);
        nextSystemTasks = dedupedSystemTasks;
        setSystemTasks(dedupedSystemTasks);
        setViewCache<SystemTaskSummaryLike[]>(SYSTEM_TASKS_CACHE_KEY, dedupedSystemTasks);
      }

      let nextAwaitingLine = awaitingLineChats;
      let nextEmailUnread = inboxEmailUnread;
      if (inboxSummaryPayload) {
        if (Array.isArray(inboxSummaryPayload.awaitingConversations)) {
          nextAwaitingLine = inboxSummaryPayload.awaitingConversations;
          setAwaitingLineChats(nextAwaitingLine);
        }
        if (typeof inboxSummaryPayload.emailUnread === 'number') {
          nextEmailUnread = inboxSummaryPayload.emailUnread;
          setInboxEmailUnread(nextEmailUnread);
        }
      }

      setViewCache<DashboardCacheSnapshot>(DASHBOARD_CACHE_KEY, {
        counts: nextCounts,
        dealsList: nextDealsList,
        leadsList: nextLeadsList,
        prospectsList: nextProspectsList,
        companiesEntries: Array.from(compMap.entries()),
        awaitingLineChats: nextAwaitingLine,
        inboxEmailUnread: nextEmailUnread,
        pipelineSummary: nextPipelineSummary,
        inflowBreakdown: nextInflowBreakdown,
        diagnosisStats: nextDiagStats,
        supabaseInvoices: nextSupabaseInvoices,
        systemTasks: nextSystemTasks,
      });
    } catch (err: any) {
      if (!silent) {
        setFetchError({
          type: 'UNKNOWN',
          message: err.message || 'データ読み込み中にエラーが発生しました。',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const loadData = () => executeLoadData({ silent: false });

  useEffect(() => {
    void executeLoadData({ silent: Boolean(initialCache) });
    const handleCrmChanged = () => {
      void executeLoadData({ silent: true });
    };
    window.addEventListener('mst:crm-data-changed', handleCrmChanged);
    return () => {
      window.removeEventListener('mst:crm-data-changed', handleCrmChanged);
    };
  }, []);

  const effectiveInvoices = useMemo(
    () => (supabaseInvoices !== null ? supabaseInvoices : invoices),
    [supabaseInvoices, invoices],
  );

  const monthlyRevenueBuckets = useMemo(
    () => buildMonthlyRevenueBuckets(effectiveInvoices, revenueAnchorMonth, revenueMonthRange),
    [effectiveInvoices, revenueAnchorMonth, revenueMonthRange],
  );

  const monthlyRevenueDisplayBuckets = useMemo(
    () => [...monthlyRevenueBuckets].reverse(),
    [monthlyRevenueBuckets],
  );

  const selectedMonthBucket = useMemo(
    () =>
      monthlyRevenueBuckets.find((b) => b.month === revenueAnchorMonth) ||
      monthlyRevenueBuckets[monthlyRevenueBuckets.length - 1] ||
      null,
    [monthlyRevenueBuckets, revenueAnchorMonth],
  );

  const revenuePeriodTotals = useMemo(() => {
    let paidSubtotal = 0;
    let paidTax = 0;
    let paidTotal = 0;
    let paidCount = 0;
    let maxMonthPaidTotal = 0;
    for (const bucket of monthlyRevenueBuckets) {
      paidSubtotal += bucket.paidSubtotal;
      paidTax += bucket.paidTax;
      paidTotal += bucket.paidTotal;
      paidCount += bucket.paidCount;
      if (bucket.paidTotal > maxMonthPaidTotal) maxMonthPaidTotal = bucket.paidTotal;
    }
    const overdueInvoices = effectiveInvoices.filter((inv) => inv.status === 'overdue');
    const overdueTotal = overdueInvoices.reduce((sum, inv) => sum + getInvoiceAmounts(inv).totalWithTax, 0);
    return {
      paidSubtotal,
      paidTax,
      paidTotal,
      paidCount,
      maxMonthPaidTotal,
      overdueCount: overdueInvoices.length,
      overdueTotal,
    };
  }, [monthlyRevenueBuckets, effectiveInvoices]);

  const currentMonthKey = todayStr.slice(0, 7);
  const currentMonthIssuedSummary = useMemo(() => {
    const issuedThisMonth = effectiveInvoices.filter(
      (inv) => inv.issueDate && inv.issueDate.slice(0, 7) === currentMonthKey && inv.status !== 'canceled',
    );
    const totalSubtotal = issuedThisMonth.reduce((sum, inv) => sum + getInvoiceAmounts(inv).subtotal, 0);
    const totalWithTax = issuedThisMonth.reduce((sum, inv) => sum + getInvoiceAmounts(inv).totalWithTax, 0);
    const paidThisMonthCount = effectiveInvoices.filter(
      (inv) => inv.status === 'paid' && (inv.paidDate || inv.issueDate || '').slice(0, 7) === currentMonthKey,
    ).length;
    return {
      count: issuedThisMonth.length,
      totalSubtotal,
      totalWithTax,
      paidThisMonthCount,
    };
  }, [effectiveInvoices, currentMonthKey]);

  const taskSummary = useMemo(
    () => summarizeTaskCounts({ workspaceTasks: tasks, systemTasks }),
    [tasks, systemTasks],
  );

  const handleCompleteSystemTaskFromDashboard = async (taskId: string) => {
    const supabase = getSupabase();
    if (!supabase || completingSystemTaskIds.has(taskId)) return;
    setCompletingSystemTaskIds((prev) => new Set(prev).add(taskId));
    try {
      const { error } = await supabase.from('tasks').update({ status: 'done' }).eq('id', taskId);
      if (error) throw error;
      setSystemTasks((prev) => {
        const next = prev.map((t) => (t.id === taskId ? { ...t, status: 'done' } : t));
        setViewCache<SystemTaskSummaryLike[]>(SYSTEM_TASKS_CACHE_KEY, next);
        return next;
      });
      window.dispatchEvent(new CustomEvent('mst:crm-data-changed', { detail: { tableKey: 'tasks' } }));
    } catch {
      // ignore non-blocking error; user can retry in TasksView
    } finally {
      setCompletingSystemTaskIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }
  };

  // ─────────────────────────────────────────────────────────────
  // 🎯 本日の最優先アクション（タスク画面「進行中」と完全一致する集計）
  // ─────────────────────────────────────────────────────────────
  const priorityActionItems: PriorityActionItem[] = useMemo(() => {
    const priorityRank = (p?: string | null) =>
      p === 'urgent' ? 0 : p === 'high' ? 1 : p === 'medium' ? 2 : 3;

    const taskEntries: Array<{ sortPriority: number; dueDate: string; item: PriorityActionItem }> = [];

    taskSummary.activeWorkspaceTasks.forEach((t) => {
      const dueStr = t.dueDate ? String(t.dueDate).slice(0, 10) : '';
      const isOverdue = Boolean(dueStr && dueStr < todayStr);
      const isDueToday = dueStr === todayStr;
      const overdueDays = isOverdue
        ? Math.max(
            1,
            Math.round(
              (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${dueStr}T00:00:00Z`)) / 86400000,
            ),
          )
        : 0;
      const relLabel = t.relatedRecord?.label ? `関連: ${t.relatedRecord.label} · ` : '';
      taskEntries.push({
        sortPriority: isOverdue ? -1 : priorityRank(t.priority),
        dueDate: dueStr || '9999-12-31',
        item: {
          id: `task_${t.id}`,
          type: 'sales_task',
          title: t.title,
          subtitle: `${relLabel}担当: ${t.assignee?.name || '担当'} · 期限: ${dueStr || '未設定'}`,
          urgency: isOverdue || t.priority === 'high' ? 'critical' : isDueToday ? 'high' : 'normal',
          timeLabel: isOverdue
            ? `期限超過 ${overdueDays}日 (${dueStr.slice(5)})`
            : isDueToday
            ? '本日期限'
            : dueStr
            ? `期限 ${dueStr.slice(5)}`
            : '進行中',
          completed: false,
          actionButtonLabel: 'タスクで確認',
          onAction: () => onNavigateTab('ai_tasks'),
          onToggleComplete: () => {
            if (onUpdateTask) {
              onUpdateTask({ ...t, status: 'completed' });
            }
          },
        },
      });
    });

    taskSummary.activeSystemTasks.forEach((st) => {
      const dueStr = st.due_date ? String(st.due_date).slice(0, 10) : '';
      const isOverdue = Boolean(dueStr && dueStr < todayStr);
      const isDueToday = dueStr === todayStr;
      taskEntries.push({
        sortPriority: isOverdue ? -1 : priorityRank(st.priority),
        dueDate: dueStr || '9999-12-31',
        item: {
          id: `sys_task_${st.id}`,
          type: 'sales_task',
          title: st.title || '自動起票タスク',
          subtitle: st.description ? st.description.slice(0, 80) : `期限: ${dueStr || '未設定'}`,
          urgency: isOverdue || st.priority === 'urgent' || st.priority === 'high' ? 'critical' : isDueToday ? 'high' : 'normal',
          timeLabel: isOverdue
            ? `期限超過 (${dueStr.slice(5)})`
            : isDueToday
            ? '本日期限'
            : dueStr
            ? `期限 ${dueStr.slice(5)}`
            : '対応待ち',
          completed: false,
          actionButtonLabel: 'タスクで確認',
          onAction: () => onNavigateTab('ai_tasks'),
          onToggleComplete: () => {
            void handleCompleteSystemTaskFromDashboard(st.id);
          },
        },
      });
    });

    taskEntries.sort((a, b) => {
      if (a.sortPriority !== b.sortPriority) return a.sortPriority - b.sortPriority;
      return a.dueDate.localeCompare(b.dueDate);
    });

    return taskEntries.map((entry) => entry.item);
  }, [taskSummary, todayStr, onNavigateTab, onUpdateTask, completingSystemTaskIds]);

  const uncompletedPriorityActions = priorityActionItems;
  const topThreeTodayActions = useMemo(
    () => uncompletedPriorityActions.slice(0, 3),
    [uncompletedPriorityActions],
  );

  // 本日のCRM緊急対応（面談・期限超過請求）はタスク数とは別枠の連絡バナーで表示
  const todayMeetingsCount = useMemo(() => {
    const dealLeadIdsWithMeeting = new Set(
      dealsList.filter((d) => d.lead_id && d.meeting_date && String(d.meeting_date).startsWith(todayStr)).map((d) => String(d.lead_id)),
    );
    const dealMeetingsToday = dealsList.filter((d) => d.meeting_date && String(d.meeting_date).startsWith(todayStr)).length;
    const leadMeetingsToday = leadsList.filter(
      (l) => l.meeting_date && String(l.meeting_date).startsWith(todayStr) && !dealLeadIdsWithMeeting.has(String(l.id)),
    ).length;
    return dealMeetingsToday + leadMeetingsToday;
  }, [dealsList, leadsList, todayStr]);

  // インライン・クイックタスク登録
  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = quickTaskTitle.trim();
    if (!trimmedTitle || isSubmittingTask) return;
    if (hasDuplicateOpenWorkspaceTask(tasks, { title: trimmedTitle, projectId: '' })) {
      setQuickTaskError('同じ名前の未完了タスクが既に存在します。');
      return;
    }
    setQuickTaskError('');
    setIsSubmittingTask(true);
    try {
      if (onCreateTask) {
        onCreateTask({
          title: trimmedTitle,
          description: 'ダッシュボードから作成',
          projectId: '',
          completionCriteria: '完了確認',
          priority: quickTaskPriority,
          status: 'waiting',
          dueDate: todayStr,
          workArea: 'sales_customer',
          sourceCategory: 'sales_customer',
          assignee: { type: 'human', name: '担当' },
        });
        setQuickTaskTitle('');
      }
    } finally {
      setIsSubmittingTask(false);
    }
  };

  // KPI計算（最大3指標）
  const leadSummary = useMemo(
    () => summarizeLeadCounts(leadsList, counts.leads),
    [leadsList, counts.leads],
  );
  const totalLeads = leadSummary.total;
  const dealToWonRate =
    pipelineSummary.totalDeals > 0 && pipelineSummary.wonCount > 0
      ? ((pipelineSummary.wonCount / pipelineSummary.totalDeals) * 100).toFixed(1)
      : '0';

  const resolvedInboxAttentionCount =
    inboxAttentionCount ?? awaitingLineChats.length + inboxEmailUnread + diagnosisStats.byStatus.received;
  const unrespondedLeads = useMemo(
    () => leadsList.filter((l) => isUnrespondedLeadStatus(l.status)),
    [leadsList],
  );
  const scheduledMeetingsTotal = useMemo(() => {
    const dealLeadIds = new Set(dealsList.filter((d) => d.lead_id && d.meeting_date).map((d) => String(d.lead_id)));
    return (
      dealsList.filter((d) => d.meeting_date).length +
      leadsList.filter((l) => l.meeting_date && !dealLeadIds.has(String(l.id))).length
    );
  }, [dealsList, leadsList]);
  const formattedFetchError = fetchError
    ? formatHumanError(fetchError.message, 'データの読み込み中に問題が起きました。')
    : null;

  return (
    <div className="space-y-6 pb-16 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight">ダッシュボード</h1>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {todayStr}（JST） · 今日の優先対応と主要指標
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenCreate('deals')}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>商談を登録</span>
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="p-2 rounded-xl text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 flex items-center justify-center transition-colors disabled:opacity-50 cursor-pointer"
            title="最新データを再読み込み"
            aria-label="最新データを再読み込み"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* エラー通知（人の言葉 + 折りたたみ技術詳細 + 閉じるボタン） */}
      {formattedFetchError && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <p className="font-bold text-amber-950">{formattedFetchError.summary}</p>
                {formattedFetchError.technicalDetail && (
                  <details className="text-[11px] text-amber-800">
                    <summary className="cursor-pointer font-semibold underline">技術詳細を表示</summary>
                    <pre className="mt-1 p-2 rounded bg-amber-100/80 font-mono text-[10px] whitespace-pre-wrap break-all">
                      {formattedFetchError.technicalDetail}
                    </pre>
                  </details>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {fetchError?.type === 'PERMISSION_DENIED' && (
                <button
                  type="button"
                  onClick={onOpenRls}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>権限確認</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setFetchError(null)}
                className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
                aria-label="通知を閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          最上段：今日やること（受信・承認アラートを1か所に統合）
          ───────────────────────────────────────────────────────────── */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">今日やること（最大3件）</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums flex items-center gap-1.5">
              {loading && !initialCache ? (
                <span className="inline-block h-3.5 w-28 rounded bg-slate-100 animate-pulse" />
              ) : (
                <span>未完了 {taskSummary.inProgressCount}件中 上位3件を表示</span>
              )}
            </p>
          </div>
          {taskSummary.inProgressCount > 3 && (
            <button
              type="button"
              onClick={() => onNavigateTab('ai_tasks')}
              className="text-xs font-bold text-indigo-700 hover:text-indigo-800 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>残り {taskSummary.inProgressCount - 3} 件を見る</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 受信・承認・本日面談アラート（読み込み中・0件のときは表示しない） */}
        {!(loading && !initialCache) && (resolvedInboxAttentionCount > 0 || pendingApprovalsCount > 0 || todayMeetingsCount > 0) && (
          <div className={`grid gap-3 grid-cols-1 ${[resolvedInboxAttentionCount > 0, pendingApprovalsCount > 0, todayMeetingsCount > 0].filter(Boolean).length >= 2 ? 'sm:grid-cols-2' : ''}`}>
            {resolvedInboxAttentionCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('inbox_hub')}
                className="w-full p-3.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-50 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Inbox className="w-4 h-4 text-rose-600 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-rose-900">受信（未読・要返信・未対応）</div>
                    <p className="text-[11px] text-rose-700">クリックして受信箱で確認</p>
                  </div>
                </div>
                <span className="text-xl font-black font-mono tabular-nums text-rose-700 shrink-0">
                  {resolvedInboxAttentionCount}件
                </span>
              </button>
            )}

            {pendingApprovalsCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('ai_tasks')}
                className="w-full p-3.5 rounded-xl border border-amber-200 bg-amber-50/80 hover:bg-amber-50 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-amber-900">承認待ち</div>
                    <p className="text-[11px] text-amber-700">クリックしてタスク画面で確認</p>
                  </div>
                </div>
                <span className="text-xl font-black font-mono tabular-nums text-amber-800 shrink-0">
                  {pendingApprovalsCount}件
                </span>
              </button>
            )}

            {todayMeetingsCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('unified_calendar')}
                className="w-full p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-50 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Briefcase className="w-4 h-4 text-indigo-600 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-indigo-900">本日の商談・面談予定</div>
                    <p className="text-[11px] text-indigo-700">カレンダーで予定を確認</p>
                  </div>
                </div>
                <span className="text-xl font-black font-mono tabular-nums text-indigo-800 shrink-0">
                  {todayMeetingsCount}件
                </span>
              </button>
            )}
          </div>
        )}

        {loading && !initialCache && topThreeTodayActions.length === 0 ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : topThreeTodayActions.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            <span>まだありません ＋ 下の入力欄またはタスク画面から追加できます</span>
            <button
              type="button"
              onClick={() => onNavigateTab('ai_tasks')}
              className="font-bold text-indigo-700 hover:text-indigo-800 cursor-pointer whitespace-nowrap"
            >
              タスクを見る →
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {topThreeTodayActions.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 hover:border-indigo-300 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={item.onToggleComplete}
                    className="mt-0.5 text-slate-400 hover:text-emerald-600 transition-colors cursor-pointer shrink-0"
                    title="完了にする"
                  >
                    {item.completed ? (
                      <CheckSquare className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <Square className="w-5 h-5 text-slate-300 hover:text-slate-500" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          item.urgency === 'critical'
                            ? 'bg-rose-100 text-rose-800'
                            : item.urgency === 'high'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        {item.timeLabel || '要対応'}
                      </span>
                      {item.targetCompany && (
                        <span className="text-xs font-semibold text-slate-700 truncate max-w-[180px]">
                          {item.targetCompany}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1 truncate">{item.title}</h3>
                    <p className="text-[11px] text-slate-500 truncate">{item.subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={item.onAction}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white font-bold text-xs inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 self-end sm:self-center whitespace-nowrap"
                >
                  <span>{item.actionButtonLabel}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* クイックタスク追加 */}
        <form onSubmit={handleQuickAddTask} className="pt-2 border-t border-slate-100 space-y-1.5">
          <div className="flex flex-col sm:flex-row items-center gap-2">
            <input
              type="text"
              value={quickTaskTitle}
              onChange={(e) => {
                setQuickTaskTitle(e.target.value);
                if (quickTaskError) setQuickTaskError('');
              }}
              placeholder="+ 今日やることを1行で追加..."
              className="flex-1 w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-400"
            />
            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <select
                value={quickTaskPriority}
                onChange={(e) => setQuickTaskPriority(e.target.value as Priority)}
                className="text-xs bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-slate-700 focus:outline-none"
              >
                <option value="high">優先度: 高</option>
                <option value="medium">優先度: 中</option>
                <option value="low">優先度: 低</option>
              </select>
              <button
                type="submit"
                disabled={!quickTaskTitle.trim() || isSubmittingTask}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-xs inline-flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>追加</span>
              </button>
            </div>
          </div>
          {quickTaskError && (
            <p role="alert" className="text-[11px] font-medium text-rose-600">
              {quickTaskError}
            </p>
          )}
        </form>
      </section>

      {/* ─────────────────────────────────────────────────────────────
          数字カード（最大3つ）
          ───────────────────────────────────────────────────────────── */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigateTab('customers')}
          className="text-left cursor-pointer bg-white border border-slate-200 hover:border-indigo-300 p-5 rounded-2xl transition-colors shadow-2xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
              <DollarSign className="w-4 h-4 text-amber-600" />
              受注・確定売上
            </span>
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              {loading && !initialCache ? <span className="inline-block h-3.5 w-8 rounded bg-slate-100 animate-pulse" /> : `${pipelineSummary.wonCount}件`}
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-black text-slate-900 tracking-tight font-mono tabular-nums">
            {loading && !initialCache ? (
              <span className="inline-block h-7 w-24 rounded bg-slate-100 animate-pulse" />
            ) : pipelineSummary.wonAmount > 0 ? (
              `¥${pipelineSummary.wonAmount.toLocaleString('ja-JP')}`
            ) : (
              <span className="text-slate-400 font-bold text-lg">未計上</span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('deals')}
          className="text-left cursor-pointer bg-white border border-slate-200 hover:border-indigo-300 p-5 rounded-2xl transition-colors shadow-2xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-600" />
              進行中の商談金額
            </span>
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              {loading && !initialCache ? <span className="inline-block h-3.5 w-8 rounded bg-slate-100 animate-pulse" /> : `${pipelineSummary.count}件`}
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-black text-slate-900 tracking-tight font-mono tabular-nums">
            {loading && !initialCache ? (
              <span className="inline-block h-7 w-24 rounded bg-slate-100 animate-pulse" />
            ) : pipelineSummary.amount > 0 ? (
              `¥${pipelineSummary.amount.toLocaleString('ja-JP')}`
            ) : (
              <span className="text-slate-400 font-bold text-lg">—</span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('leads')}
          className="text-left cursor-pointer bg-white border border-slate-200 hover:border-indigo-300 p-5 rounded-2xl transition-colors shadow-2xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-indigo-600" />
              反響リード / 成約率
            </span>
            <span className="text-[11px] font-bold text-indigo-700 tabular-nums">
              {loading && !initialCache ? <span className="inline-block h-3.5 w-14 rounded bg-slate-100 animate-pulse" /> : `成約率 ${dealToWonRate}%`}
            </span>
          </div>
          <div className="mt-2.5 text-2xl font-black text-slate-900 tracking-tight font-mono tabular-nums">
            {loading && !initialCache ? (
              <span className="inline-block h-7 w-16 rounded bg-slate-100 animate-pulse" />
            ) : (
              `${totalLeads.toLocaleString()} 件`
            )}
          </div>
        </button>
      </section>

      {/* ─────────────────────────────────────────────────────────────
          下部折りたたみセクション：月別売上・ファネル・台帳サマリ
          ───────────────────────────────────────────────────────────── */}
      <div className="space-y-3 pt-2">
        {/* 1. 月別 売上・入金管理（折りたたみ） */}
        <section className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
          <button
            type="button"
            onClick={() => setIsMonthlyRevenueOpen((prev) => !prev)}
            aria-expanded={isMonthlyRevenueOpen}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Receipt className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-bold text-sm text-slate-900">月別 売上・入金管理</span>
              <span className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {loading && !initialCache
                  ? '（読み込み中…）'
                  : `(${selectedMonthBucket
                      ? selectedMonthBucket.paidTotal > 0
                        ? `${selectedMonthBucket.label}: ¥${selectedMonthBucket.paidTotal.toLocaleString()}`
                        : selectedMonthBucket.label
                      : '詳細を開く'})`}
              </span>
            </div>
            {isMonthlyRevenueOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {isMonthlyRevenueOpen && (
            <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  入金済みの確定売上と、支払期日別の未回収残高を確認できます
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRevenueMonthRange(6)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        revenueMonthRange === 6 ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      直近6ヶ月
                    </button>
                    <button
                      type="button"
                      onClick={() => setRevenueMonthRange(12)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                        revenueMonthRange === 12 ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      直近12ヶ月
                    </button>
                  </div>
                  <input
                    type="month"
                    value={revenueAnchorMonth}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^\d{4}-\d{2}$/.test(val)) {
                        setRevenueAnchorMonth(val);
                        setExpandedRevenueMonth(val);
                      }
                    }}
                    aria-label="基準年月を選択"
                    className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => onNavigateTab('customer_operations', { context: { opsTab: 'invoices' } })}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>請求・入金画面へ</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs text-slate-500">
                    {selectedMonthBucket ? `${selectedMonthBucket.label} 確定入金` : '基準月の確定入金'}
                  </div>
                  <div className="mt-1 text-xl font-black font-mono tabular-nums text-slate-900">
                    {(selectedMonthBucket?.paidTotal ?? 0) > 0 ? `¥${selectedMonthBucket!.paidTotal.toLocaleString()}` : '—'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs text-slate-500">
                    {selectedMonthBucket ? `${selectedMonthBucket.label} 未回収・予定` : '未回収・入金予定'}
                  </div>
                  <div className="mt-1 text-xl font-black font-mono tabular-nums text-slate-900">
                    {(selectedMonthBucket?.unpaidTotal ?? 0) > 0 ? `¥${selectedMonthBucket!.unpaidTotal.toLocaleString()}` : '—'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs text-slate-500">
                    直近{revenueMonthRange}ヶ月 累計確定入金
                  </div>
                  <div className="mt-1 text-xl font-black font-mono tabular-nums text-emerald-700">
                    {revenuePeriodTotals.paidTotal > 0 ? `¥${revenuePeriodTotals.paidTotal.toLocaleString()}` : '—'}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                {monthlyRevenueDisplayBuckets.map((bucket) => {
                  const isExpanded = expandedRevenueMonth === bucket.month;
                  const barPercent =
                    revenuePeriodTotals.maxMonthPaidTotal > 0
                      ? Math.round((bucket.paidTotal / revenuePeriodTotals.maxMonthPaidTotal) * 100)
                      : 0;
                  return (
                    <div key={bucket.month} className="bg-white">
                      <button
                        type="button"
                        onClick={() => setExpandedRevenueMonth((prev) => (prev === bucket.month ? '' : bucket.month))}
                        className="w-full text-left px-4 py-2.5 hover:bg-slate-50 grid grid-cols-2 md:grid-cols-12 gap-2 items-center cursor-pointer"
                      >
                        <div className="col-span-1 md:col-span-3 flex items-center gap-1.5">
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                          <span className="text-xs font-bold text-slate-900 font-mono tabular-nums">{bucket.label}</span>
                          <span className="text-[11px] text-slate-400">({bucket.paidCount}件)</span>
                        </div>
                        <div className="hidden md:flex md:col-span-5 items-center pr-3">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${barPercent}%` }} />
                          </div>
                        </div>
                        <div className="col-span-1 md:col-span-4 text-right text-xs font-bold font-mono tabular-nums text-slate-900">
                          {bucket.paidTotal > 0 ? `¥${bucket.paidTotal.toLocaleString()}` : <span className="text-slate-400">—</span>}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-4 pb-3 pt-1 bg-slate-50/80 border-t border-slate-100">
                          {bucket.paidInvoices.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">まだ入金明細はありません。</p>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-[11px] text-slate-500 border-b border-slate-200">
                                    <th className="text-left py-1.5 pr-3 font-medium">入金日</th>
                                    <th className="text-left py-1.5 pr-3 font-medium">顧客名</th>
                                    <th className="text-left py-1.5 pr-3 font-medium">件名</th>
                                    <th className="text-right py-1.5 font-medium">税込合計</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200/70">
                                  {bucket.paidInvoices.map((inv) => {
                                    const amounts = getInvoiceAmounts(inv);
                                    const companyName =
                                      (inv.companyId ? companiesMap.get(String(inv.companyId)) : '') ||
                                      inv.recipientName ||
                                      '顧客未設定';
                                    return (
                                      <tr key={inv.id}>
                                        <td className="py-1.5 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                          {inv.paidDate || inv.issueDate || '-'}
                                        </td>
                                        <td className="py-1.5 pr-3 text-slate-800 font-medium whitespace-nowrap">
                                          {companyName}
                                        </td>
                                        <td className="py-1.5 pr-3 text-slate-600 truncate max-w-[260px]">
                                          {inv.title}
                                        </td>
                                        <td className="py-1.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                          ¥{amounts.totalWithTax.toLocaleString()}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 2. 営業パイプライン・ファネル動向（折りたたみ） */}
        <section className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
          <button
            type="button"
            onClick={() => setIsFunnelOpen((prev) => !prev)}
            aria-expanded={isFunnelOpen}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Briefcase className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="font-bold text-sm text-slate-900">営業パイプライン・ファネル動向</span>
              <span className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {loading && !initialCache
                  ? '（読み込み中…）'
                  : `(リード ${totalLeads} / 商談中 ${pipelineSummary.count} / 受注 ${pipelineSummary.wonCount})`}
              </span>
            </div>
            {isFunnelOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {isFunnelOpen && (
            <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-5">
              {/* 4段階ファネル */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => onNavigateTab('leads')}
                  className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200/80 hover:bg-amber-50 text-left cursor-pointer"
                >
                  <div className="text-xs font-bold text-amber-900">1. 反響リード</div>
                  <div className="mt-1.5 text-xl font-black font-mono tabular-nums text-amber-950">
                    {loading && !initialCache ? '…' : totalLeads}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('unified_calendar')}
                  className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/80 hover:bg-indigo-50 text-left cursor-pointer"
                >
                  <div className="text-xs font-bold text-indigo-900">2. 面談予定</div>
                  <div className="mt-1.5 text-xl font-black font-mono tabular-nums text-indigo-950">
                    {loading && !initialCache ? '…' : scheduledMeetingsTotal}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('deals')}
                  className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200/80 hover:bg-purple-50 text-left cursor-pointer"
                >
                  <div className="text-xs font-bold text-purple-900">3. 提案・商談中</div>
                  <div className="mt-1.5 text-xl font-black font-mono tabular-nums text-purple-950">
                    {loading && !initialCache ? '…' : pipelineSummary.count}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('customers')}
                  className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200/80 hover:bg-emerald-50 text-left cursor-pointer"
                >
                  <div className="text-xs font-bold text-emerald-900">4. 受注・契約</div>
                  <div className="mt-1.5 text-xl font-black font-mono tabular-nums text-emerald-950">
                    {loading && !initialCache ? '…' : pipelineSummary.wonCount}
                  </div>
                </button>
              </div>

              {/* 商談一覧（0件時は1行表示） */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-700">進行中の商談</h3>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('deals')}
                    className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    すべて見る →
                  </button>
                </div>
                {loading && !initialCache && dealsList.length === 0 ? (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                    商談データを読み込み中…
                  </div>
                ) : dealsList.length === 0 ? (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                    進行中の商談はまだありません（右上の「商談を登録」から追加できます）
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">商談名</th>
                          <th className="py-2 px-3">取引先</th>
                          <th className="py-2 px-3">ステータス</th>
                          <th className="py-2 px-3 text-right">金額</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {dealsList.slice(0, 5).map((deal) => (
                          <tr
                            key={deal.id}
                            onClick={() => {
                              if (onOpenCustomerWorkspace && deal.company_id) {
                                onOpenCustomerWorkspace(deal.company_id, 'deals', { tableKey: 'deals', recordId: deal.id });
                              } else {
                                onNavigateTab('deals');
                              }
                            }}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2.5 px-3 font-bold text-slate-900 truncate max-w-[200px]">
                              {deal.proposal_plan_name || deal.deal_name || '名称未設定の商談'}
                            </td>
                            <td className="py-2.5 px-3 truncate max-w-[140px]">{deal.companyName}</td>
                            <td className="py-2.5 px-3">
                              <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] border font-medium ${getStatusBadgeClass(deal.proposal_status || deal.stage)}`}>
                                {deal.proposal_status || deal.stage || '検討中'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                              {deal.total_amount != null
                                ? `¥${Number(deal.total_amount).toLocaleString()}`
                                : deal.amount
                                ? `¥${Number(deal.amount).toLocaleString()}`
                                : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 未対応リード（0件時は1行表示） */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-700">未対応の反響リード</h3>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('leads')}
                    className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    リード一覧へ →
                  </button>
                </div>
                {loading && !initialCache && unrespondedLeads.length === 0 ? (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                    反響リードを読み込み中…
                  </div>
                ) : unrespondedLeads.length === 0 ? (
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                    <span>
                      {totalLeads === 0
                        ? '反響リードはまだありません（フォーム公開やSNS集客から見込み客を増やせます）'
                        : `未対応の反響リードはありません（全 ${totalLeads.toLocaleString()}件対応中）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateTab(totalLeads === 0 ? 'mst_diagnoses' : 'leads')}
                      className="font-bold text-indigo-700 hover:text-indigo-800 cursor-pointer whitespace-nowrap"
                    >
                      {totalLeads === 0 ? 'フォームを確認 →' : 'リード一覧を見る →'}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {unrespondedLeads.slice(0, 4).map((lead) => (
                      <div
                        key={lead.id}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 truncate">{lead.companyName}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {lead.inquiry_type || lead.service_type || lead.source || '反響問い合わせ'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenSendCenter) {
                              onOpenSendCenter({ kind: 'form', companyId: lead.company_id, contactId: lead.contact_id });
                            } else {
                              onNavigateTab('leads');
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Send className="w-3 h-3" />
                          <span>連絡</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 3. 台帳サマリ（契約・請求・全社台帳、折りたたみ） */}
        <section className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
          <button
            type="button"
            onClick={() => setIsLedgerSummaryOpen((prev) => !prev)}
            aria-expanded={isLedgerSummaryOpen}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-cyan-600 shrink-0" />
              <span className="font-bold text-sm text-slate-900">台帳サマリ（契約・請求・会社・顧客）</span>
              <span className="text-xs text-slate-500 font-mono tabular-nums truncate">
                {loading && !initialCache
                  ? '（読み込み中…）'
                  : `(顧客 ${counts.customers}社 / 会社 ${counts.companies}社 / 契約 ${contracts.length}件)`}
              </span>
            </div>
            {isLedgerSummaryOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {isLedgerSummaryOpen && (
            <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">締結済み契約件数</span>
                  <span className="text-xl font-black font-mono tabular-nums text-slate-900 mt-1 block">
                    {loading && !initialCache
                      ? '読込中…'
                      : `${contracts.filter((c) => c.status === 'signed').length} / ${contracts.length} 件`}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">
                    今月発行請求 ({formatYearMonthLabel(currentMonthKey)})
                  </span>
                  <span className="text-xl font-black font-mono tabular-nums text-slate-900 mt-1 block">
                    {loading && !initialCache
                      ? '読込中…'
                      : currentMonthIssuedSummary.totalWithTax > 0
                      ? `¥${currentMonthIssuedSummary.totalWithTax.toLocaleString()}`
                      : <span className="text-slate-400 text-base">未発行</span>}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">成約企業（顧客台帳）</span>
                  <span className="text-xl font-black font-mono tabular-nums text-emerald-700 mt-1 block">
                    {loading && !initialCache ? '読込中…' : `${counts.customers} 社`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { key: 'companies', label: '会社台帳', count: counts.companies, tab: 'companies', color: 'text-blue-700' },
                  { key: 'contacts', label: '連絡先・友だち', count: counts.contacts, tab: 'contacts', color: 'text-teal-700' },
                  { key: 'prospects', label: '見込み企業', count: counts.prospects, tab: 'prospects', color: 'text-amber-700' },
                  { key: 'leads', label: '反響リード', count: counts.leads, tab: 'leads', color: 'text-purple-700' },
                  { key: 'deals', label: '商談案件', count: counts.deals, tab: 'deals', color: 'text-emerald-700' },
                  { key: 'customers', label: '契約顧客', count: counts.customers, tab: 'customers', color: 'text-rose-700' },
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onNavigateTab(item.tab)}
                    className="p-3 rounded-xl bg-slate-50 hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-300 transition-colors text-left cursor-pointer"
                  >
                    <span className="text-[11px] font-medium text-slate-500 block">{item.label}</span>
                    <div className="flex items-baseline justify-between mt-1">
                      <span className={`text-lg font-black font-mono tabular-nums ${item.color}`}>
                        {loading && !initialCache ? '…' : item.count.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-slate-400">件</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
