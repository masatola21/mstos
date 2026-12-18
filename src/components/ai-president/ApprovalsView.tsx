import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Activity,
  Clock,
  Check,
  X,
  FileText,
  Trash2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { ApprovalItem, ActivityLog, TaskItem } from '../types';
import { formatHumanError } from '../../utils/humanErrorMessage';
import { OverflowMenu } from '../common/OverflowMenu';

interface ApprovalsViewProps {
  tasks: TaskItem[];
  approvals: ApprovalItem[];
  activityLogs: ActivityLog[];
  onResolveApproval: (id: string, status: 'approved' | 'rejected', note?: string) => void;
  onDeleteApproval?: (id: string) => void;
  onBatchDeleteApprovals?: (ids: string[]) => void;
  onClearApprovals?: (statusFilter?: 'pending' | 'approved' | 'rejected' | 'failed' | 'history' | 'all') => void;
  onDeleteActivityLog?: (id: string) => void;
  onBatchDeleteActivityLogs?: (ids: string[]) => void;
  onClearActivityLogs?: () => void;
  onOpenKillSwitch?: () => void;
  initialTab?: 'approvals' | 'logs';
  embedded?: boolean;
}

type ApprovalStatusTab = 'history' | 'failed' | 'pending' | 'rejected';

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  tasks,
  approvals,
  activityLogs,
  onResolveApproval,
  onDeleteApproval,
  onBatchDeleteApprovals,
  onClearApprovals,
  onDeleteActivityLog,
  onBatchDeleteActivityLogs,
  onClearActivityLogs,
  onOpenKillSwitch,
  initialTab = 'approvals',
  embedded = false,
}) => {
  const [activeTab, setActiveTab] = useState<'approvals' | 'logs'>(initialTab);
  useEffect(() => setActiveTab(initialTab), [initialTab]);
  const [approvalFilter, setApprovalFilter] = useState<ApprovalStatusTab>('history');
  const [resolutionNote, setResolutionNote] = useState<Record<string, string>>({});
  const [expandedDetailIds, setExpandedDetailIds] = useState<Set<string>>(() => new Set());

  // Selection & search states
  const [selectedApprovalIds, setSelectedApprovalIds] = useState<string[]>([]);
  const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
  const [logSearchQuery, setLogSearchQuery] = useState('');

  // Deletion modals state
  const [approvalToDelete, setApprovalToDelete] = useState<ApprovalItem | null>(null);
  const [batchDeleteType, setBatchDeleteType] = useState<'all' | 'rejected' | 'approved' | 'pending' | 'failed' | 'history' | null>(null);
  const [isDeleteSelectedApprovalsModalOpen, setIsDeleteSelectedApprovalsModalOpen] = useState(false);
  const [isClearingLogsModalOpen, setIsClearingLogsModalOpen] = useState(false);
  const [isDeleteSelectedLogsModalOpen, setIsDeleteSelectedLogsModalOpen] = useState(false);

  useEffect(() => {
    setSelectedApprovalIds((prev) => prev.filter((id) => approvals.some((a) => a.id === id)));
  }, [approvals]);

  useEffect(() => {
    setSelectedLogIds((prev) => prev.filter((id) => activityLogs.some((l) => l.id === id)));
  }, [activityLogs]);

  const tasksById = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) {
      map.set(t.id, t);
    }
    return map;
  }, [tasks]);

  const { pendingCount, approvedCount, failedCount, rejectedCount, historyCount, filteredApprovals } = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let failed = 0;
    let rejected = 0;
    const filtered: ApprovalItem[] = [];
    for (const item of approvals) {
      if (item.status === 'pending') pending += 1;
      else if (item.status === 'approved') approved += 1;
      else if (item.status === 'failed') failed += 1;
      else if (item.status === 'rejected') rejected += 1;
      if (approvalFilter === 'history') {
        if (item.status === 'approved' || item.status === 'failed') filtered.push(item);
      } else if (item.status === approvalFilter) {
        filtered.push(item);
      }
    }
    filtered.sort((a, b) => (b.resolvedAt || b.createdAt || 0) - (a.resolvedAt || a.createdAt || 0));
    return {
      pendingCount: pending,
      approvedCount: approved,
      failedCount: failed,
      rejectedCount: rejected,
      historyCount: approved + failed,
      filteredApprovals: filtered,
    };
  }, [approvals, approvalFilter]);

  const toggleDetail = (id: string) => {
    setExpandedDetailIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleResolve = (id: string, status: 'approved' | 'rejected') => {
    const note = resolutionNote[id] || '';
    onResolveApproval(id, status, note);
  };

  const confirmDeleteSingleApproval = () => {
    if (!approvalToDelete || !onDeleteApproval) return;
    onDeleteApproval(approvalToDelete.id);
    setApprovalToDelete(null);
  };

  const confirmBatchDeleteApprovals = () => {
    if (!batchDeleteType || !onClearApprovals) return;
    onClearApprovals(batchDeleteType);
    setBatchDeleteType(null);
  };

  const confirmDeleteSelectedApprovals = () => {
    if (selectedApprovalIds.length === 0) return;
    if (onBatchDeleteApprovals) {
      onBatchDeleteApprovals(selectedApprovalIds);
    } else if (onDeleteApproval) {
      selectedApprovalIds.forEach((id) => onDeleteApproval(id));
    }
    setSelectedApprovalIds([]);
    setIsDeleteSelectedApprovalsModalOpen(false);
  };

  const confirmClearAllLogs = () => {
    if (!onClearActivityLogs) return;
    onClearActivityLogs();
    setSelectedLogIds([]);
    setIsClearingLogsModalOpen(false);
  };

  const confirmDeleteSelectedLogs = () => {
    if (selectedLogIds.length === 0) return;
    if (onBatchDeleteActivityLogs) {
      onBatchDeleteActivityLogs(selectedLogIds);
    } else if (onDeleteActivityLog) {
      selectedLogIds.forEach((id) => onDeleteActivityLog(id));
    }
    setSelectedLogIds([]);
    setIsDeleteSelectedLogsModalOpen(false);
  };

  const selectedApprovalsPendingCount = approvals.filter(
    (a) => selectedApprovalIds.includes(a.id) && a.status === 'pending'
  ).length;
  const allFilteredApprovalsSelected =
    filteredApprovals.length > 0 && filteredApprovals.every((a) => selectedApprovalIds.includes(a.id));

  const filteredLogs = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    if (!q) return activityLogs;
    return activityLogs.filter(
      (log) =>
        (log.actor || '').toLowerCase().includes(q) ||
        (log.summary || '').toLowerCase().includes(q) ||
        (log.details || '').toLowerCase().includes(q),
    );
  }, [activityLogs, logSearchQuery]);

  const groupedLogs = useMemo(() => {
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayKey = `${yesterdayDate.getFullYear()}-${yesterdayDate.getMonth()}-${yesterdayDate.getDate()}`;
    const groups: Array<{ key: string; label: string; items: ActivityLog[] }> = [];
    const byKey = new Map<string, { key: string; label: string; items: ActivityLog[] }>();
    for (const log of filteredLogs) {
      const dt = new Date(log.timestamp);
      const isValid = !Number.isNaN(dt.getTime());
      const key = isValid ? `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}` : 'unknown';
      let group = byKey.get(key);
      if (!group) {
        const label = !isValid
          ? '日付不明'
          : key === todayKey
            ? '今日'
            : key === yesterdayKey
              ? '昨日'
              : `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日`;
        group = { key, label, items: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(log);
    }
    return groups;
  }, [filteredLogs]);

  const allLogsSelected =
    filteredLogs.length > 0 && filteredLogs.every((l) => selectedLogIds.includes(l.id));

  const formatExecutionTiming = (item: ApprovalItem) => {
    if (item.scheduledAt) {
      const parsed = typeof item.scheduledAt === 'number' ? item.scheduledAt : Date.parse(item.scheduledAt);
      if (Number.isFinite(parsed)) {
        return new Date(parsed).toLocaleString('ja-JP', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      }
      return String(item.scheduledAt);
    }
    if (item.status === 'pending') return '承認後すぐ実行';
    return new Date(item.resolvedAt || item.createdAt).toLocaleString('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {!embedded && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-2">
          <div>
            <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">承認・実行履歴（緊急停止）</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              外部AI連携はチャット承認で即時実行されます。ここでは実行結果（成功／失敗）の履歴確認と緊急停止を行えます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenKillSwitch && (
              <button
                type="button"
                onClick={onOpenKillSwitch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-2xs transition cursor-pointer whitespace-nowrap"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>緊急停止</span>
              </button>
            )}
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('approvals')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  activeTab === 'approvals'
                    ? 'bg-purple-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                実行履歴 ({historyCount}件)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('logs')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  activeTab === 'logs'
                    ? 'bg-purple-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                活動履歴 ({activityLogs.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab: Approvals / Execution History */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="承認・実行ステータス">
              {(
                [
                  { id: 'history', label: `実行履歴 (${historyCount})` },
                  { id: 'failed', label: `失敗 (${failedCount})` },
                  { id: 'pending', label: `確認待ち (${pendingCount})` },
                  { id: 'rejected', label: `却下 (${rejectedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={approvalFilter === tab.id}
                  onClick={() => setApprovalFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                    approvalFilter === tab.id
                      ? 'bg-purple-600 text-white shadow-2xs'
                      : 'bg-white text-slate-600 hover:bg-slate-50 border border-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {onClearApprovals && filteredApprovals.length > 0 && (
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <OverflowMenu
                  label="一括操作"
                  items={[
                    {
                      id: 'clear-tab',
                      label:
                        approvalFilter === 'failed'
                          ? '失敗履歴を一括削除'
                          : approvalFilter === 'history'
                            ? '実行履歴を一括削除'
                            : 'このタブを一括削除',
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      danger: true,
                      onClick: () => setBatchDeleteType(approvalFilter),
                    },
                  ]}
                />
              </div>
            )}
          </div>

          {filteredApprovals.length > 0 && (onBatchDeleteApprovals || onDeleteApproval) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs shadow-2xs">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allFilteredApprovalsSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedApprovalIds(filteredApprovals.map((a) => a.id));
                    } else {
                      setSelectedApprovalIds([]);
                    }
                  }}
                  className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                />
                <span>表示中の全{filteredApprovals.length}件を選択</span>
              </label>
              {selectedApprovalIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="font-bold text-purple-700 tabular-nums">{selectedApprovalIds.length}件選択中</span>
                  <button
                    type="button"
                    onClick={() => setIsDeleteSelectedApprovalsModalOpen(true)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>選択削除 ({selectedApprovalIds.length}件)</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredApprovals.length === 0 ? (
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                {approvalFilter === 'history' && '実行済みの履歴はまだありません。'}
                {approvalFilter === 'failed' && '失敗した項目はありません。'}
                {approvalFilter === 'pending' && '確認待ちの項目はありません。'}
                {approvalFilter === 'rejected' && '却下した項目はまだありません。'}
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredApprovals.map((item) => {
                const relatedTask = item.taskId ? tasksById.get(item.taskId) : undefined;
                const reviewArtifact = item.reviewArtifact || relatedTask?.draftArtifact;
                const isSelected = selectedApprovalIds.includes(item.id);
                const isExpanded = expandedDetailIds.has(item.id);
                const whoLabel =
                  item.targetLabel ||
                  relatedTask?.relatedRecord?.label ||
                  item.taskTitle ||
                  item.requestedBy;
                const whenLabel = formatExecutionTiming(item);
                const humanFailError = item.errorMessage
                  ? formatHumanError(item.errorMessage, '実行に失敗しました。内容を確認して再度お試しください。')
                  : null;

                return (
                  <div
                    key={item.id}
                    className={`p-4 sm:p-5 rounded-2xl bg-white border space-y-3 shadow-2xs transition-colors ${
                      isSelected ? 'border-purple-400 bg-purple-50/20' : 'border-slate-200 hover:border-purple-300'
                    }`}
                  >
                    {/* Header row */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        {(onBatchDeleteApprovals || onDeleteApproval) && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedApprovalIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
                              } else {
                                setSelectedApprovalIds((prev) => prev.filter((id) => id !== item.id));
                              }
                            }}
                            aria-label={`選択 ${item.actionTitle}`}
                            className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer shrink-0"
                          />
                        )}
                        {item.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <Clock className="w-3 h-3" /> 承認待ち
                          </span>
                        )}
                        {item.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />{' '}
                            {item.approvedVia === 'chat' ? '実行済み（チャット承認）' : '実行済み'}
                          </span>
                        )}
                        {item.status === 'failed' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            <AlertTriangle className="w-3 h-3" /> 失敗
                          </span>
                        )}
                        {item.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            <XCircle className="w-3 h-3" /> 却下
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500">申請者: {item.requestedBy}</span>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto">
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          申請: {new Date(item.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {onDeleteApproval && (
                          <button
                            type="button"
                            onClick={() => setApprovalToDelete(item)}
                            title="この承認項目を削除"
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Top Summary: いつ・誰が・何を・対象・結果 */}
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-slate-500 block">何を</span>
                        <span className="font-bold text-slate-900 break-words">{item.actionTitle}</span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-slate-500 block">対象</span>
                        <span className="font-semibold text-slate-800 break-words">{whoLabel}</span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-slate-500 block">承認者・経路</span>
                        <span className="font-semibold text-slate-800 break-words">
                          {item.approvedVia === 'chat'
                            ? `チャット承認 (${item.requestedBy})`
                            : item.status === 'pending'
                              ? `${item.requestedBy}（確認待ち）`
                              : `OS承認 (${item.requestedBy})`}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-slate-500 block">実行日時</span>
                        <span className="font-semibold text-slate-800 tabular-nums">{whenLabel}</span>
                      </div>
                    </div>

                    {/* Human error summary if failed */}
                    {humanFailError && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                        <div className="font-semibold">{humanFailError.summary}</div>
                      </div>
                    )}

                    {/* Collapsible Body & Details */}
                    {(item.reason || reviewArtifact || item.taskTitle) && (
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleDetail(item.id)}
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-700 hover:text-purple-800 cursor-pointer"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{isExpanded ? '本文・詳細を閉じる' : '本文・詳細を開く'}</span>
                        </button>

                        {isExpanded && (
                          <div className="mt-2.5 space-y-2.5">
                            {(item.taskTitle || item.reason) && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                                <div>
                                  <span className="text-slate-400 block text-[11px]">元タスク</span>
                                  <span className="font-semibold text-slate-800">{item.taskTitle || '-'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block text-[11px]">理由・背景</span>
                                  <p className="text-slate-700 mt-0.5 whitespace-pre-wrap">{item.reason || '-'}</p>
                                </div>
                              </div>
                            )}

                            {reviewArtifact && (
                              <div className="p-3.5 rounded-xl bg-purple-50/40 border border-purple-200 space-y-2">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-bold text-purple-900 flex items-center gap-1.5">
                                    <FileText className="w-3.5 h-3.5 text-purple-600" />
                                    本文・下書き内容
                                  </span>
                                  <span className="text-[10px] px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold">
                                    {reviewArtifact.category}
                                  </span>
                                </div>
                                <h4 className="text-xs font-bold text-slate-900">{reviewArtifact.title}</h4>
                                <div className="max-h-56 overflow-y-auto p-2.5 rounded-lg bg-white border border-slate-200 text-xs font-mono text-slate-700 whitespace-pre-wrap">
                                  {reviewArtifact.content}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Resolution Form or Status Record */}
                    {item.status === 'pending' ? (
                      <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-t border-slate-100">
                        <input
                          type="text"
                          placeholder="判断メモ（任意）"
                          value={resolutionNote[item.id] || ''}
                          onChange={(e) =>
                            setResolutionNote({ ...resolutionNote, [item.id]: e.target.value })
                          }
                          className="flex-1 rounded-xl bg-white border border-slate-200 px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                        />
                        <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => handleResolve(item.id, 'approved')}
                            className="flex items-center gap-1 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-2xs cursor-pointer whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>承認する</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolve(item.id, 'rejected')}
                            className="flex items-center gap-1 px-4 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold transition-all cursor-pointer shadow-2xs whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>却下する</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 tabular-nums">
                        <div>
                          確定日時: {new Date(item.resolvedAt || item.createdAt).toLocaleString('ja-JP')}
                          {item.resolutionNote && (
                            <span className="ml-2 font-medium text-slate-700">「{item.resolutionNote}」</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab: Logs */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          {activityLogs.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 flex-1 min-w-0">
                {(onBatchDeleteActivityLogs || onDeleteActivityLog) && (
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer select-none shrink-0">
                    <input
                      type="checkbox"
                      checked={allLogsSelected}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedLogIds(filteredLogs.map((l) => l.id));
                        } else {
                          setSelectedLogIds([]);
                        }
                      }}
                      className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                    />
                    <span>全選択</span>
                  </label>
                )}
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={logSearchQuery}
                    onChange={(e) => setLogSearchQuery(e.target.value)}
                    placeholder="実行者・操作内容で検索..."
                    className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-7 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500"
                  />
                  {logSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setLogSearchQuery('')}
                      aria-label="検索をクリア"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <span className="text-xs text-slate-500 tabular-nums shrink-0">
                  {logSearchQuery.trim() ? `${filteredLogs.length} / ${activityLogs.length}件` : `全 ${activityLogs.length} 件`}
                </span>
              </div>

              {(onBatchDeleteActivityLogs || onDeleteActivityLog || onClearActivityLogs) && (
                <OverflowMenu
                  label="履歴の操作"
                  items={[
                    ...(selectedLogIds.length > 0 && (onBatchDeleteActivityLogs || onDeleteActivityLog)
                      ? [
                          {
                            id: 'delete-selected',
                            label: `選択した履歴を削除 (${selectedLogIds.length}件)`,
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            danger: true,
                            onClick: () => setIsDeleteSelectedLogsModalOpen(true),
                          },
                        ]
                      : []),
                    ...(onClearActivityLogs
                      ? [
                          {
                            id: 'clear-all',
                            label: 'すべての履歴を削除',
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            danger: true,
                            onClick: () => setIsClearingLogsModalOpen(true),
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            </div>
          )}

          {activityLogs.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white border border-slate-200 text-center space-y-2 shadow-xs">
              <Activity className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="text-sm font-bold text-slate-800">活動ログがありません</h3>
              <p className="text-xs text-slate-500">
                AI社長によるタスク実行や、ユーザーの操作記録がここに時系列で残ります。
              </p>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center space-y-2 shadow-xs">
              <p className="text-xs text-slate-500">条件に一致する活動履歴がありません。</p>
              <button
                type="button"
                onClick={() => setLogSearchQuery('')}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                検索をクリア
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedLogs.map((group) => (
                <div key={group.key} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-bold text-slate-700">{group.label}</span>
                    <span className="text-[11px] text-slate-400 tabular-nums">{group.items.length}件</span>
                  </div>
                  <div className="space-y-2">
                    {group.items.map((log) => {
                      const isSelected = selectedLogIds.includes(log.id);
                      return (
                        <div
                          key={log.id}
                          className={`p-3.5 rounded-xl bg-white border flex items-start gap-3 shadow-2xs group transition-all ${
                            isSelected ? 'border-purple-400 bg-purple-50/20' : 'border-slate-200 hover:border-purple-200'
                          }`}
                        >
                          {(onBatchDeleteActivityLogs || onDeleteActivityLog) && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedLogIds((prev) => (prev.includes(log.id) ? prev : [...prev, log.id]));
                                } else {
                                  setSelectedLogIds((prev) => prev.filter((id) => id !== log.id));
                                }
                              }}
                              aria-label={`選択 ${log.summary}`}
                              className="mt-1 rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer shrink-0"
                            />
                          )}
                          <div className="w-2 h-2 rounded-full bg-purple-600 mt-1.5 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                              <span className="text-xs font-bold text-slate-900">{log.actor}</span>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-slate-400 tabular-nums">
                                  {new Date(log.timestamp).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                                {onDeleteActivityLog && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteActivityLog(log.id)}
                                    title="この履歴を削除"
                                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-100 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-slate-700 text-xs leading-relaxed">{log.summary}</p>
                            {log.details && (
                              <p className="text-[11px] text-slate-500 mt-1 bg-slate-50 p-1.5 rounded border border-slate-200">
                                {log.details}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Delete Single Approval Modal */}
      {approvalToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">承認項目の削除</h3>
            </div>
            <div className="space-y-2 text-xs text-slate-600">
              <p>以下の承認項目を削除しますか？</p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">{approvalToDelete.actionTitle}</div>
                <div className="text-slate-500">対象: {approvalToDelete.taskTitle}</div>
                <div className="text-slate-500">状態: {
                  approvalToDelete.status === 'pending'
                    ? '確認待ち（削除すると紐づくタスクは進行中に戻ります）'
                    : approvalToDelete.status === 'failed'
                      ? '実行失敗'
                      : approvalToDelete.status === 'rejected'
                        ? '却下済み'
                        : '承認済み'
                }</div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setApprovalToDelete(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmDeleteSingleApproval}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Selected Approvals Modal */}
      {isDeleteSelectedApprovalsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">選択した承認項目の削除</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              選択中の承認項目（全{selectedApprovalIds.length}件）を削除します。
              {selectedApprovalsPendingCount > 0 && (
                <>
                  <br />
                  ※ 確認待ちの項目が{selectedApprovalsPendingCount}件含まれています。削除すると関連するタスクは「進行中」に戻ります。
                </>
              )}
              <br />
              この操作は取り消せません。実行しますか？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsDeleteSelectedApprovalsModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmDeleteSelectedApprovals}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer"
              >
                選択した{selectedApprovalIds.length}件を削除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Delete Approvals Modal */}
      {batchDeleteType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {batchDeleteType === 'rejected'
                  ? '却下項目の全削除'
                  : batchDeleteType === 'failed'
                    ? '失敗履歴の全削除'
                    : batchDeleteType === 'history'
                      ? '実行履歴の全削除'
                      : batchDeleteType === 'approved'
                        ? '承認済み項目の全削除'
                        : batchDeleteType === 'pending'
                          ? '確認待ち項目の全削除'
                          : '承認項目の全件クリア'}
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {batchDeleteType === 'rejected' && `却下済みの承認項目（全${rejectedCount}件）を一括削除します。`}
              {batchDeleteType === 'failed' && `実行失敗の項目（全${failedCount}件）を一括削除します。`}
              {batchDeleteType === 'history' && `表示中の実行履歴（成功・失敗 全${historyCount}件）を一括削除します。`}
              {batchDeleteType === 'approved' && `承認済みの項目（全${approvedCount}件）を一括削除します。`}
              {batchDeleteType === 'pending' && `確認待ちの項目（全${pendingCount}件）を一括削除します。関連するタスクは「進行中」に戻ります。`}
              {batchDeleteType === 'all' && `記録されているすべての承認項目（全${approvals.length}件）を削除します。確認待ちタスクは「進行中」に戻ります。`}
              <br />
              この操作は取り消せません。実行しますか？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setBatchDeleteType(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmBatchDeleteApprovals}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer"
              >
                一括削除を実行
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Selected Logs Modal */}
      {isDeleteSelectedLogsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">選択した活動ログの削除</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              選択中の活動履歴ログ（全{selectedLogIds.length}件）を削除します。
              <br />
              この操作は取り消せません。実行しますか？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsDeleteSelectedLogsModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmDeleteSelectedLogs}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer"
              >
                選択した{selectedLogIds.length}件を削除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Logs Modal */}
      {isClearingLogsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">活動・監査ログの全削除</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              記録されているすべての活動履歴ログ（全{activityLogs.length}件）を完全にクリアします。
              <br />
              この操作は取り消せません。本当に削除しますか？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsClearingLogsModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmClearAllLogs}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer"
              >
                すべての履歴を削除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
