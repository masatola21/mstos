import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  FileText,
  History,
  KeyRound,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { formatJapaneseDateTime } from '../../utils/date';
import { CORE_TEMPLATES } from '../matrix/documentGenerators';

type SubTab = 'queue' | 'keys' | 'logs' | 'docs';
type QueueFilterStatus = 'all' | 'pending' | 'approved' | 'executed' | 'rejected' | 'failed';

interface MuseApiKeyRow {
  id: string;
  name: string;
  scope: 'read' | 'write';
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  replaced_by_id: string | null;
}

type QueueDeleteModalState =
  | { mode: 'single'; item: MuseQueueItem }
  | { mode: 'bulk'; statuses: Record<'executed' | 'failed' | 'rejected', boolean> };

type DeletableQueueStatus = 'executed' | 'failed' | 'rejected';

const DELETABLE_QUEUE_STATUSES: DeletableQueueStatus[] = ['executed', 'failed', 'rejected'];

function isQueueItemDeletable(status: MuseQueueItem['status']): status is DeletableQueueStatus {
  return status === 'executed' || status === 'failed' || status === 'rejected';
}

interface MuseQueueItem {
  id: string;
  action_type:
    | 'inbox_reply'
    | 'sales_outreach'
    | 'automation_rule_change'
    | 'article_publish'
    | 'knowledge_create'
    | 'knowledge_update'
    | 'document_create'
    | 'document_send'
    | 'deal_update'
    | 'contract_draft'
    | 'invoice_draft'
    | 'retainer_draft'
    | 'task_upsert'
    | 'inbox_triage'
    | 'prospect_company_register'
    | 'personalized_sales_outreach';
  title: string;
  summary: string;
  target_ref: Record<string, any>;
  draft_payload: Record<string, any>;
  status: 'pending' | 'approved' | 'rejected' | 'executing' | 'executed' | 'failed';
  requested_by: string;
  resolution_note: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  executed_at: string | null;
  execution_result: Record<string, any> | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

interface MuseExecutionLogRow {
  id: string;
  queue_item_id: string | null;
  actor: string;
  actor_type: string;
  action_type: string;
  operation: string;
  target_summary: string;
  details: Record<string, any>;
  created_at: string;
}

interface MuseRuleHistoryRow {
  id: string;
  queue_item_id: string | null;
  rule_source: string;
  rule_id: string;
  rule_name: string;
  change_type: string;
  before_state: Record<string, any> | null;
  after_state: Record<string, any> | null;
  applied_by: string;
  applied_at: string;
}

interface MuseKnowledgeHistoryRow {
  id: string;
  queue_item_id: string | null;
  knowledge_id: string;
  operation: 'create' | 'update';
  before_state: Record<string, any> | null;
  after_state: Record<string, any>;
  changed_by: string;
  changed_at: string;
}

interface MuseIntegrationViewProps {
  onQueueCountChange?: (pendingCount: number) => void;
  onKnowledgeOrRuleApplied?: (actionType: string) => void;
}

const ACTION_TYPE_LABEL: Record<string, string> = {
  inbox_reply: '受信トレイ返信',
  sales_outreach: '営業アプローチ送信',
  automation_rule_change: '自動送信ルール変更',
  article_publish: '記事投稿・予約',
  knowledge_create: '社内ナレッジ追加',
  knowledge_update: '社内ナレッジ更新',
  document_create: '重要書類作成・確定',
  document_send: '重要書類メール送信',
  deal_update: '商談ステータス更新',
  contract_draft: '契約下書き・確定',
  invoice_draft: '請求下書き・確定',
  retainer_draft: '顧問支援下書き・確定',
  task_upsert: 'タスク作成・更新',
  inbox_triage: '受信トレイ振り分け',
  prospect_company_register: '見込み企業登録',
  personalized_sales_outreach: '個別化営業メール',
  material_register: '成果物保管庫登録',
  queue_cleanup: '承認キュー整理',
  api_key: 'APIキー管理',
};

const QUEUE_STATUS_META: Record<
  MuseQueueItem['status'],
  { label: string; className: string }
> = {
  pending: {
    label: '承認待ち',
    className: 'border-amber-300 bg-amber-50 text-amber-800',
  },
  approved: {
    label: '承認済み（未実行）',
    className: 'border-blue-300 bg-blue-50 text-blue-800',
  },
  executing: {
    label: '実行中',
    className: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  },
  executed: {
    label: '実行済み',
    className: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  },
  rejected: {
    label: '却下',
    className: 'border-slate-300 bg-slate-100 text-slate-600',
  },
  failed: {
    label: '実行失敗',
    className: 'border-rose-300 bg-rose-50 text-rose-800',
  },
};

export const MuseIntegrationView: React.FC<MuseIntegrationViewProps> = ({
  onQueueCountChange,
  onKnowledgeOrRuleApplied,
}) => {
  const [activeTab, setActiveTab] = useState<SubTab>('queue');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Queue state
  const [queueItems, setQueueItems] = useState<MuseQueueItem[]>([]);
  const [queueFilter, setQueueFilter] = useState<QueueFilterStatus>('all');
  const [noteByItem, setNoteByItem] = useState<Record<string, string>>({});
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [deleteModal, setDeleteModal] = useState<QueueDeleteModalState | null>(null);
  const [deletingQueue, setDeletingQueue] = useState(false);

  // Keys state
  const [keys, setKeys] = useState<MuseApiKeyRow[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScope, setNewKeyScope] = useState<'read' | 'write'>('read');
  const [issuingKey, setIssuingKey] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [revealedRawKey, setRevealedRawKey] = useState<{
    rawKey: string;
    scope: 'read' | 'write';
    name: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Logs & histories state
  const [logs, setLogs] = useState<MuseExecutionLogRow[]>([]);
  const [ruleHistory, setRuleHistory] = useState<MuseRuleHistoryRow[]>([]);
  const [knowledgeHistory, setKnowledgeHistory] = useState<MuseKnowledgeHistoryRow[]>([]);
  const [historySection, setHistorySection] = useState<'execution' | 'rules' | 'knowledge'>('execution');

  // Parity verification state
  const [parityRunning, setParityRunning] = useState(false);
  const [parityData, setParityData] = useState<{
    summary: any;
    inbox: any;
    osInboxSummary: any;
    checkedAt: string;
  } | null>(null);

  const readMuseApiError = useCallback(async (res: Response, fallback: string): Promise<string> => {
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
        const msg =
          typeof parsed?.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : typeof parsed?.message === 'string' && parsed.message.trim()
              ? parsed.message.trim()
              : '';
        if (msg) return msg;
      } catch {
        // Non-JSON response (e.g. Vercel 500/404 or proxy error)
      }
    }
    return res.status ? `${fallback}（HTTP ${res.status}）` : fallback;
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [queueRes, keysRes, logsRes] = await Promise.all([
        fetch('/api/muse/queue?status=all&limit=100', { headers }),
        fetch('/api/muse/keys', { headers }),
        fetch('/api/muse/logs?limit=100', { headers }),
      ]);

      if (!queueRes.ok) {
        throw new Error(await readMuseApiError(queueRes, '承認キューを取得できませんでした。'));
      }
      if (!keysRes.ok) {
        throw new Error(await readMuseApiError(keysRes, 'APIキー一覧を取得できませんでした。'));
      }
      if (!logsRes.ok) {
        throw new Error(await readMuseApiError(logsRes, '実行ログを取得できませんでした。'));
      }

      const [queueJson, keysJson, logsJson] = await Promise.all([
        queueRes.json(),
        keysRes.json(),
        logsRes.json(),
      ]);

      const nextItems: MuseQueueItem[] = Array.isArray(queueJson.items) ? queueJson.items : [];
      setQueueItems(nextItems);
      setKeys(Array.isArray(keysJson.keys) ? keysJson.keys : []);
      setLogs(Array.isArray(logsJson.logs) ? logsJson.logs : []);
      setRuleHistory(Array.isArray(logsJson.ruleChangeHistory) ? logsJson.ruleChangeHistory : []);
      setKnowledgeHistory(Array.isArray(logsJson.knowledgeHistory) ? logsJson.knowledgeHistory : []);

      if (onQueueCountChange) {
        onQueueCountChange(nextItems.filter((i) => i.status === 'pending').length);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Muse連携データの読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [onQueueCountChange, readMuseApiError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!deleteModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingQueue) {
        setDeleteModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deleteModal, deletingQueue]);

  const pendingCount = useMemo(
    () => queueItems.filter((i) => i.status === 'pending').length,
    [queueItems],
  );

  const deletableCounts = useMemo(
    () => ({
      executed: queueItems.filter((i) => i.status === 'executed').length,
      failed: queueItems.filter((i) => i.status === 'failed').length,
      rejected: queueItems.filter((i) => i.status === 'rejected').length,
    }),
    [queueItems],
  );

  const totalDeletableCount =
    deletableCounts.executed + deletableCounts.failed + deletableCounts.rejected;

  const filteredQueueItems = useMemo(() => {
    if (queueFilter === 'all') return queueItems;
    return queueItems.filter((item) => item.status === queueFilter);
  }, [queueItems, queueFilter]);

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssuingKey(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setRevealedRawKey(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/muse/keys', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: newKeyScope,
          name:
            newKeyName.trim() ||
            (newKeyScope === 'read' ? 'Muse 読み取り専用キー' : 'Muse 書き込み実行キー'),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'APIキーの発行に失敗しました。');

      setRevealedRawKey({
        rawKey: json.rawKey,
        scope: newKeyScope,
        name: json.key?.name || '',
      });
      setNewKeyName('');
      setCopiedKey(false);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'APIキーの発行に失敗しました。');
    } finally {
      setIssuingKey(false);
    }
  };

  const handleRevokeKey = async (keyRow: MuseApiKeyRow) => {
    setBusyKeyId(keyRow.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/keys/${encodeURIComponent(keyRow.id)}/revoke`, {
        method: 'POST',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'APIキーの失効に失敗しました。');
      setSuccessMsg(`「${keyRow.name}」を失効させました。`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'APIキーの失効に失敗しました。');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleReissueKey = async (keyRow: MuseApiKeyRow) => {
    setBusyKeyId(keyRow.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    setRevealedRawKey(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/keys/${encodeURIComponent(keyRow.id)}/reissue`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: keyRow.name }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'APIキーの再発行に失敗しました。');
      setRevealedRawKey({
        rawKey: json.rawKey,
        scope: keyRow.scope,
        name: json.key?.name || keyRow.name,
      });
      setCopiedKey(false);
      setSuccessMsg(`旧キーを失効させ、「${keyRow.name}」を再発行しました。`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'APIキーの再発行に失敗しました。');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (keyRow: MuseApiKeyRow) => {
    if (!keyRow.revoked_at) return;
    setBusyKeyId(keyRow.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/keys/${encodeURIComponent(keyRow.id)}`, {
        method: 'DELETE',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '失効済みAPIキーの削除に失敗しました。');
      setSuccessMsg(`失効済みキー「${keyRow.name}」を削除しました。`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || '失効済みAPIキーの削除に失敗しました。');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleApproveItem = async (item: MuseQueueItem, executeNow: boolean) => {
    setBusyItemId(item.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/queue/${encodeURIComponent(item.id)}/approve`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          note: noteByItem[item.id] || '',
          executeNow,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '承認処理に失敗しました。');

      setSuccessMsg(
        executeNow
          ? `「${item.title}」を承認し、実行を完了しました。`
          : `「${item.title}」を承認しました（Muse実行待ち）。`,
      );
      if (executeNow) {
        window.dispatchEvent(new Event('mst:crm-data-changed'));
        if (
          item.action_type === 'document_create' ||
          item.action_type === 'document_send' ||
          item.action_type === 'contract_draft' ||
          item.action_type === 'invoice_draft' ||
          item.action_type === 'retainer_draft'
        ) {
          window.dispatchEvent(new CustomEvent('mst:documents-changed'));
        }
        onKnowledgeOrRuleApplied?.(item.action_type);
      }
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || '承認処理に失敗しました。');
      await loadAll();
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRejectItem = async (item: MuseQueueItem) => {
    setBusyItemId(item.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/queue/${encodeURIComponent(item.id)}/reject`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: noteByItem[item.id] || '' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '却下処理に失敗しました。');
      setSuccessMsg(`「${item.title}」を却下しました。`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || '却下処理に失敗しました。');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleExecuteApprovedItem = async (item: MuseQueueItem) => {
    setBusyItemId(item.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/queue/${encodeURIComponent(item.id)}/execute`, {
        method: 'POST',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '実行処理に失敗しました。');
      setSuccessMsg(`「${item.title}」を実行しました。`);
      window.dispatchEvent(new Event('mst:crm-data-changed'));
      if (
        item.action_type === 'document_create' ||
        item.action_type === 'document_send' ||
        item.action_type === 'contract_draft' ||
        item.action_type === 'invoice_draft' ||
        item.action_type === 'retainer_draft'
      ) {
        window.dispatchEvent(new CustomEvent('mst:documents-changed'));
      }
      onKnowledgeOrRuleApplied?.(item.action_type);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || '実行処理に失敗しました。');
      await loadAll();
    } finally {
      setBusyItemId(null);
    }
  };

  const openSingleDeleteDialog = (item: MuseQueueItem) => {
    if (!isQueueItemDeletable(item.status)) return;
    setDeleteModal({ mode: 'single', item });
  };

  const openBulkCleanupDialog = () => {
    if (totalDeletableCount === 0) return;
    setDeleteModal({
      mode: 'bulk',
      statuses: {
        executed: deletableCounts.executed > 0,
        failed: deletableCounts.failed > 0,
        rejected: deletableCounts.rejected > 0,
      },
    });
  };

  const handleConfirmQueueDelete = async () => {
    if (!deleteModal || deletingQueue) return;
    setDeletingQueue(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const headers = await getAuthHeaders();
      if (deleteModal.mode === 'single') {
        const target = deleteModal.item;
        const res = await fetch(`/api/muse/queue/${encodeURIComponent(target.id)}`, {
          method: 'DELETE',
          headers,
        });
        if (!res.ok) {
          throw new Error(await readMuseApiError(res, 'キュー項目の削除に失敗しました。'));
        }
        setDeleteModal(null);
        setSuccessMsg(`「${target.title}」を承認キューから削除しました。`);
        await loadAll();
      } else {
        const selectedStatuses = DELETABLE_QUEUE_STATUSES.filter((s) => deleteModal.statuses[s]);
        if (selectedStatuses.length === 0) {
          setDeletingQueue(false);
          return;
        }
        const res = await fetch('/api/muse/queue/cleanup', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ statuses: selectedStatuses }),
        });
        if (!res.ok) {
          throw new Error(await readMuseApiError(res, '承認キューの一括削除に失敗しました。'));
        }
        const json = await res.json().catch(() => ({}));
        const count = Number(json.deletedCount || 0);
        setDeleteModal(null);
        setSuccessMsg(`承認キューの履歴項目を ${count}件 削除しました。`);
        await loadAll();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || '削除処理に失敗しました。');
    } finally {
      setDeletingQueue(false);
    }
  };

  const handleRunParityCheck = async () => {
    setParityRunning(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [sumRes, inboxRes, osInboxRes] = await Promise.all([
        fetch('/api/claude/summary', { headers }),
        fetch('/api/muse/inbox?channel=all&limit=50', { headers }),
        fetch('/api/inbox/summary', { headers }),
      ]);
      if (!sumRes.ok || !inboxRes.ok || !osInboxRes.ok) {
        throw new Error('照合用APIの呼び出しに失敗しました。');
      }
      const [summary, inbox, osInboxSummary] = await Promise.all([
        sumRes.json(),
        inboxRes.json(),
        osInboxRes.json(),
      ]);
      setParityData({
        summary,
        inbox,
        osInboxSummary,
        checkedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      setErrorMsg(err?.message || '数値照合チェックに失敗しました。');
    } finally {
      setParityRunning(false);
    }
  };

  const handleCopyRawKey = async (rawKey: string) => {
    try {
      await navigator.clipboard.writeText(rawKey);
      setCopiedKey(true);
    } catch {
      setCopiedKey(false);
    }
  };

  const activeReadKeysCount = keys.filter((k) => k.scope === 'read' && !k.revoked_at).length;
  const activeWriteKeysCount = keys.filter((k) => k.scope === 'write' && !k.revoked_at).length;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">
            Muse 連携API・承認コントロール
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            service_role不使用 · 読み取り/書き込みキー分離 · すべての外部送信とルール・ナレッジ変更はユーザー承認後に実行
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-600 font-mono tabular-nums">
          <span>
            承認待ち <strong className="text-slate-900">{pendingCount}</strong>件
          </span>
          <span className="text-slate-300">·</span>
          <span>
            読取キー <strong className="text-slate-900">{activeReadKeysCount}</strong>
          </span>
          <span className="text-slate-300">·</span>
          <span>
            書込キー <strong className="text-slate-900">{activeWriteKeysCount}</strong>
          </span>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            再読込
          </button>
        </div>
      </div>

      {/* Sub Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto">
        {(
          [
            { id: 'queue', label: `承認待ちキュー (${pendingCount})`, icon: ShieldCheck },
            { id: 'keys', label: 'APIキー管理（読取/書込）', icon: KeyRound },
            { id: 'logs', label: '実行ログ・変更履歴', icon: History },
            { id: 'docs', label: 'API仕様・数値照合テスト', icon: SlidersHorizontal },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-600 hover:text-rose-900 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-3">
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: Approval Queue */}
      {/* ===================================================================== */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'すべて' },
                  { id: 'pending', label: '承認待ち' },
                  { id: 'approved', label: '承認済み' },
                  { id: 'executed', label: '実行済み' },
                  { id: 'rejected', label: '却下' },
                  { id: 'failed', label: '失敗' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQueueFilter(f.id)}
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    queueFilter === f.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                表示 {filteredQueueItems.length}件 / 全 {queueItems.length}件
              </span>
              <button
                type="button"
                onClick={openBulkCleanupDialog}
                disabled={totalDeletableCount === 0 || deletingQueue || busyItemId !== null}
                title="実行済み・実行失敗・却下の項目をまとめて削除します（承認待ちは削除不可）"
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                一括削除・整理 ({totalDeletableCount}件)
              </button>
            </div>
          </div>

          {filteredQueueItems.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              該当する承認キューアイテムはありません。Museからの書き込み提案（返信案・個別化営業・契約/請求/顧問支援・タスク・受信振り分け・見込み企業・ルール変更・記事・ナレッジ）がここに登録されます。
            </div>
          ) : (
            <div className="space-y-3">
              {filteredQueueItems.map((item) => {
                const statusMeta = QUEUE_STATUS_META[item.status];
                const payload = item.draft_payload || {};
                const resolvedRecipients: any[] = Array.isArray(payload.resolvedRecipients)
                  ? payload.resolvedRecipients
                  : Array.isArray(payload.recipients)
                    ? payload.recipients
                    : [];
                const isBusy = busyItemId === item.id;

                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
                  >
                    {/* Header row */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`px-2 py-0.5 rounded border font-semibold ${statusMeta.className}`}>
                            {statusMeta.label}
                          </span>
                          <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700 font-medium">
                            {ACTION_TYPE_LABEL[item.action_type] || item.action_type}
                          </span>
                          <span className="text-slate-400 font-mono tabular-nums">
                            {formatJapaneseDateTime(item.created_at, { includeWeekday: false, style: 'slash' })}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                        {item.summary && (
                          <p className="text-xs text-slate-600">{item.summary}</p>
                        )}
                        <div className="text-[11px] text-slate-500 font-mono">
                          提案元: {item.requested_by} · ID: {item.id.slice(0, 8)}
                        </div>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {(item.status === 'pending' || item.status === 'failed') && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApproveItem(item, true)}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              承認して実行
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApproveItem(item, false)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              承認のみ
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRejectItem(item)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              却下
                            </button>
                          </>
                        )}
                        {item.status === 'approved' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleExecuteApprovedItem(item)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              今すぐ実行
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRejectItem(item)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              却下へ変更
                            </button>
                          </>
                        )}
                        {isQueueItemDeletable(item.status) && (
                          <button
                            type="button"
                            disabled={isBusy || deletingQueue}
                            onClick={() => openSingleDeleteDialog(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            削除
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Action-specific preview */}
                    {item.action_type === 'inbox_reply' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
                        <div className="flex flex-wrap gap-4 text-slate-600">
                          <span>
                            チャネル: <strong className="text-slate-900">{String(payload.channel || '').toUpperCase()}</strong>
                          </span>
                          <span>
                            送信先: <strong className="font-mono text-slate-900">{payload.recipientAddress || payload.threadId}</strong>
                          </span>
                          {payload.subject && (
                            <span>
                              件名: <strong className="text-slate-900">{payload.subject}</strong>
                            </span>
                          )}
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-48 overflow-y-auto">
                          {String(payload.body || '')}
                        </pre>
                      </div>
                    )}

                    {item.action_type === 'sales_outreach' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap gap-4 text-slate-600">
                          <span>
                            送信方式: <strong className="text-slate-900">{String(payload.channel || 'email').toUpperCase()}</strong>
                          </span>
                          {payload.subject && (
                            <span>
                              件名: <strong className="text-slate-900">{payload.subject}</strong>
                            </span>
                          )}
                          <span className="font-mono tabular-nums">
                            対象先: <strong className="text-slate-900">{resolvedRecipients.length}</strong>件
                          </span>
                        </div>

                        {resolvedRecipients.length > 0 && (
                          <div className="overflow-x-auto border border-slate-200 rounded bg-white">
                            <table className="w-full text-left text-[11px]">
                              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                                <tr>
                                  <th className="px-2.5 py-1.5 font-semibold">会社名</th>
                                  <th className="px-2.5 py-1.5 font-semibold">担当者</th>
                                  <th className="px-2.5 py-1.5 font-semibold">宛先</th>
                                  <th className="px-2.5 py-1.5 font-semibold">配信同意</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {resolvedRecipients.map((r, idx) => (
                                  <tr key={idx}>
                                    <td className="px-2.5 py-1.5 text-slate-800">{r.companyName || '—'}</td>
                                    <td className="px-2.5 py-1.5 text-slate-700">{r.contactName || '—'}</td>
                                    <td className="px-2.5 py-1.5 font-mono text-slate-700">{r.email || r.lineUserId || '未設定'}</td>
                                    <td className="px-2.5 py-1.5">
                                      <span
                                        className={
                                          r.emailConsentStatus === 'opted_out'
                                            ? 'text-rose-700 font-semibold'
                                            : 'text-emerald-700'
                                        }
                                      >
                                        {r.emailConsentStatus === 'opted_out' ? '配信停止済（スキップ）' : '送信可'}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-48 overflow-y-auto">
                          {String(payload.body || '')}
                        </pre>
                      </div>
                    )}

                    {(item.action_type === 'automation_rule_change' ||
                      item.action_type === 'knowledge_create' ||
                      item.action_type === 'knowledge_update') && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        {payload.beforeState && (
                          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
                            <div className="font-semibold text-slate-600">変更前（Before）</div>
                            <pre className="whitespace-pre-wrap text-[11px] font-mono text-slate-700 bg-white border border-slate-200 rounded p-2 max-h-48 overflow-y-auto">
                              {JSON.stringify(payload.beforeState, null, 2)}
                            </pre>
                          </div>
                        )}
                        <div
                          className={`rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1 ${
                            payload.beforeState ? '' : 'md:col-span-2'
                          }`}
                        >
                          <div className="font-semibold text-slate-900">提案内容（After）</div>
                          <pre className="whitespace-pre-wrap text-[11px] font-mono text-slate-800 bg-white border border-slate-200 rounded p-2 max-h-48 overflow-y-auto">
                            {JSON.stringify(
                              item.action_type === 'automation_rule_change'
                                ? payload.proposedRule || payload
                                : {
                                    title: payload.title,
                                    category: payload.category,
                                    tags: payload.tags,
                                    content: payload.content,
                                  },
                              null,
                              2,
                            )}
                          </pre>
                        </div>
                      </div>
                    )}

                    {item.action_type === 'article_publish' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            記事タイトル: <strong className="text-slate-900">{payload.title}</strong>
                          </span>
                          <span>
                            カテゴリ: <strong className="text-slate-900">{payload.category}</strong>
                          </span>
                          <span>
                            公開方式: <strong className="text-slate-900">{payload.publishAction}</strong>
                          </span>
                          {payload.slug && (
                            <span className="font-mono">
                              スラッグ: <strong className="text-slate-900">{payload.slug}</strong>
                            </span>
                          )}
                          {payload.scheduledAt && (
                            <span className="font-mono">予約: {payload.scheduledAt}</span>
                          )}
                        </div>
                        {(payload.metaTitle ||
                          payload.metaDescription ||
                          payload.excerpt ||
                          payload.keyword ||
                          (Array.isArray(payload.keywords) && payload.keywords.length > 0) ||
                          payload.relatedServiceName ||
                          payload.heroImage ||
                          payload.eyecatchImage ||
                          payload.videoUrl) && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 rounded border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700">
                            {payload.metaTitle && (
                              <div>
                                <span className="font-semibold text-slate-500">メタタイトル: </span>
                                <span className="text-slate-900">{payload.metaTitle}</span>
                              </div>
                            )}
                            {(payload.keyword || (Array.isArray(payload.keywords) && payload.keywords.length > 0)) && (
                              <div>
                                <span className="font-semibold text-slate-500">キーワード: </span>
                                <span className="text-slate-900">
                                  {payload.keyword || payload.keywords.join(', ')}
                                </span>
                              </div>
                            )}
                            {(payload.metaDescription || payload.excerpt) && (
                              <div className="md:col-span-2">
                                <span className="font-semibold text-slate-500">メタディスクリプション/抜粋: </span>
                                <span className="text-slate-900">{payload.metaDescription || payload.excerpt}</span>
                              </div>
                            )}
                            {(payload.relatedServiceName || payload.relatedServiceHref) && (
                              <div>
                                <span className="font-semibold text-slate-500">関連サービス: </span>
                                <span className="text-slate-900">
                                  {payload.relatedServiceName || '—'}
                                  {payload.relatedServiceHref ? ` (${payload.relatedServiceHref})` : ''}
                                </span>
                              </div>
                            )}
                            {(payload.heroImage || payload.eyecatchImage || payload.thumbnailUrl) && (
                              <div className="truncate">
                                <span className="font-semibold text-slate-500">アイキャッチ: </span>
                                <span className="font-mono text-slate-800">
                                  {payload.heroImage || payload.eyecatchImage || payload.thumbnailUrl}
                                </span>
                              </div>
                            )}
                            {payload.videoUrl && (
                              <div className="md:col-span-2 truncate">
                                <span className="font-semibold text-slate-500">動画URL: </span>
                                <span className="font-mono text-slate-800">{payload.videoUrl}</span>
                              </div>
                            )}
                          </div>
                        )}
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-48 overflow-y-auto">
                          {String(payload.body || payload.content || '')}
                        </pre>
                      </div>
                    )}

                    {item.action_type === 'document_create' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            書類種別: <strong className="text-slate-900">{String(payload.documentType || '—')}</strong>
                          </span>
                          <span>
                            タイトル: <strong className="text-slate-900">{String(payload.title || '—')}</strong>
                          </span>
                          {payload.paymentMode && (
                            <span>
                              支払条件: <strong className="font-mono text-slate-900">{String(payload.paymentMode)}</strong>
                            </span>
                          )}
                          {payload.companyId && (
                            <span className="font-mono">
                              会社ID: <strong className="text-slate-900">{String(payload.companyId)}</strong>
                            </span>
                          )}
                          {payload.contactId && (
                            <span className="font-mono">
                              担当者ID: <strong className="text-slate-900">{String(payload.contactId).slice(0, 8)}</strong>
                            </span>
                          )}
                          {payload.dealId && (
                            <span className="font-mono">
                              商談ID: <strong className="text-slate-900">{String(payload.dealId)}</strong>
                            </span>
                          )}
                        </div>
                        {payload.beforeState && (
                          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                            既存書類（ID: <span className="font-mono">{String(payload.beforeState.id || payload.documentId)}</span> / 現在の状態: {String(payload.beforeState.status || 'draft')}）を更新して確定します
                          </div>
                        )}
                        {payload.fields && typeof payload.fields === 'object' && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 rounded border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700">
                            {Object.entries(payload.fields as Record<string, any>)
                              .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
                              .slice(0, 16)
                              .map(([k, v]) => (
                                <div key={k} className="truncate">
                                  <span className="font-mono font-semibold text-slate-500">{k}: </span>
                                  <span className="text-slate-900">{String(v)}</span>
                                </div>
                              ))}
                          </div>
                        )}
                        {payload.bodyText && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-48 overflow-y-auto">
                            {String(payload.bodyText)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'document_send' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            対象書類: <strong className="text-slate-900">{String(payload.documentTitle || item.target_ref?.documentTitle || payload.documentId)}</strong>
                          </span>
                          <span>
                            宛先: <strong className="font-mono text-slate-900">{String(payload.recipientEmail || payload.recipientAddress || 'CRM連絡先から解決')}</strong>
                          </span>
                          {payload.subject && (
                            <span>
                              件名: <strong className="text-slate-900">{String(payload.subject)}</strong>
                            </span>
                          )}
                          <span>
                            送付形式:{' '}
                            <strong className="text-slate-900">
                              {payload.deliveryFormat === 'both'
                                ? 'PDF添付 + Webプレビュー'
                                : payload.deliveryFormat === 'web_link'
                                  ? 'Webプレビュー'
                                  : 'PDF添付'}
                            </strong>
                          </span>
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-48 overflow-y-auto">
                          {String(payload.body || '')}
                        </pre>
                      </div>
                    )}

                    {item.action_type === 'deal_update' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            商談ID: <strong className="font-mono text-slate-900">{String(payload.dealId || item.target_ref?.dealId || '')}</strong>
                          </span>
                          {(payload.dealName || payload.companyName) && (
                            <span>
                              案件: <strong className="text-slate-900">{[payload.companyName, payload.dealName].filter(Boolean).join(' / ')}</strong>
                            </span>
                          )}
                          <span>
                            変更後ステータス: <strong className="text-emerald-700">{String(payload.status || item.target_ref?.status || '')}</strong>
                          </span>
                        </div>
                        {payload.beforeState && (
                          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                            変更前ステータス: <strong>{String(payload.beforeState.proposal_status || payload.beforeState.status || '未設定')}</strong> → <strong>{String(payload.status || '')}</strong>
                            {payload.beforeState.memo ? `（既存メモあり）` : ''}
                          </div>
                        )}
                        {payload.note && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-40 overflow-y-auto">
                            {String(payload.note)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'contract_draft' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        {payload.requiresConfirmation && (
                          <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                            確定承認が必要: OS承認・実行により契約ステータスが「{String(payload.status || 'signed')}」へ確定更新されます
                          </div>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            契約名: <strong className="text-slate-900">{String(payload.title || '—')}</strong>
                          </span>
                          {payload.counterpartyName && (
                            <span>
                              相手先: <strong className="text-slate-900">{String(payload.counterpartyName)}</strong>
                            </span>
                          )}
                          <span>
                            種別: <strong className="font-mono text-slate-900">{String(payload.contractType || 'service_agreement')}</strong>
                          </span>
                          <span>
                            ステータス: <strong className="font-mono text-emerald-700">{String(payload.status || 'draft')}</strong>
                          </span>
                          {payload.amount !== null && payload.amount !== undefined && (
                            <span className="font-mono tabular-nums">
                              金額: <strong className="text-slate-900">¥{Number(payload.amount).toLocaleString()}</strong>
                            </span>
                          )}
                          {(payload.startDate || payload.endDate) && (
                            <span className="font-mono tabular-nums">
                              期間: <strong className="text-slate-900">{payload.startDate || '—'} 〜 {payload.endDate || '—'}</strong>
                            </span>
                          )}
                        </div>
                        {payload.notes && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-36 overflow-y-auto">
                            {String(payload.notes)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'invoice_draft' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        {payload.requiresConfirmation && (
                          <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                            確定承認が必要: OS承認・実行により請求ステータスが「{String(payload.status || 'issued')}」へ確定更新されます
                          </div>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          {payload.invoiceNumber && (
                            <span className="font-mono">
                              請求番号: <strong className="text-slate-900">{String(payload.invoiceNumber)}</strong>
                            </span>
                          )}
                          <span>
                            件名: <strong className="text-slate-900">{String(payload.title || '—')}</strong>
                          </span>
                          {payload.recipientName && (
                            <span>
                              請求先: <strong className="text-slate-900">{String(payload.recipientName)}</strong>
                            </span>
                          )}
                          <span>
                            ステータス: <strong className="font-mono text-emerald-700">{String(payload.status || 'draft')}</strong>
                          </span>
                          {payload.amount !== null && payload.amount !== undefined && (
                            <span className="font-mono tabular-nums">
                              金額（税抜/税込）:{' '}
                              <strong className="text-slate-900">
                                ¥{Number(payload.amount).toLocaleString()} / ¥{(Number(payload.amount) + Number(payload.taxAmount || 0)).toLocaleString()}
                              </strong>
                            </span>
                          )}
                          {payload.issueDate && (
                            <span className="font-mono">発行日: {String(payload.issueDate)}</span>
                          )}
                          {payload.dueDate && (
                            <span className="font-mono">支払期限: {String(payload.dueDate)}</span>
                          )}
                        </div>
                        {payload.notes && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-36 overflow-y-auto">
                            {String(payload.notes)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'retainer_draft' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        {payload.requiresConfirmation && (
                          <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                            確定承認が必要: OS承認・実行により顧問支援ステータスが「{String(payload.status || 'active')}」へ確定更新されます
                          </div>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            支援形態:{' '}
                            <strong className="text-slate-900">
                              {payload.serviceType === 'implementation_support' ? '伴走・導入支援' : '顧問契約'}
                            </strong>
                          </span>
                          <span>
                            案件名: <strong className="text-slate-900">{String(payload.title || '—')}</strong>
                          </span>
                          <span>
                            ステータス: <strong className="font-mono text-emerald-700">{String(payload.status || 'planned')}</strong>
                          </span>
                          {payload.nextMeetingAt && (
                            <span className="font-mono">次回MTG: {String(payload.nextMeetingAt)}</span>
                          )}
                        </div>
                        {payload.meeting && typeof payload.meeting === 'object' && (
                          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1 text-[11px] text-slate-700">
                            <div className="font-semibold text-slate-900">
                              議事記録案: {String(payload.meeting.topic || '')}
                            </div>
                            {payload.meeting.decisions && <div>決定事項: {String(payload.meeting.decisions)}</div>}
                            {payload.meeting.clientHomework && <div>先方宿題: {String(payload.meeting.clientHomework)}</div>}
                            {payload.meeting.mstHomework && <div>自社宿題: {String(payload.meeting.mstHomework)}</div>}
                          </div>
                        )}
                        {payload.notes && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-36 overflow-y-auto">
                            {String(payload.notes)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'task_upsert' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            操作: <strong className="text-slate-900">{payload.operation === 'update' ? '既存タスク更新' : '新規タスク作成'}</strong>
                          </span>
                          <span>
                            タイトル: <strong className="text-slate-900">{String(payload.title || payload.taskId || '—')}</strong>
                          </span>
                          {payload.status && (
                            <span>
                              ステータス: <strong className="font-mono text-emerald-700">{String(payload.status)}</strong>
                            </span>
                          )}
                          {payload.priority && (
                            <span>
                              優先度: <strong className="font-mono text-slate-900">{String(payload.priority)}</strong>
                            </span>
                          )}
                          {payload.dueDate && (
                            <span className="font-mono">期限: {String(payload.dueDate)}</span>
                          )}
                          {payload.assigneeType && (
                            <span className="font-mono">担当: {String(payload.assigneeType)}</span>
                          )}
                          {payload.workArea && (
                            <span>領域: <strong className="text-slate-900">{String(payload.workArea)}</strong></span>
                          )}
                        </div>
                        {(payload.description || payload.completionCriteria || payload.resultNotes) && (
                          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1 text-[11px] text-slate-700">
                            {payload.description && (
                              <div className="whitespace-pre-wrap text-slate-800">{String(payload.description)}</div>
                            )}
                            {payload.completionCriteria && (
                              <div><span className="font-semibold text-slate-500">完了条件: </span>{String(payload.completionCriteria)}</div>
                            )}
                            {payload.resultNotes && (
                              <div><span className="font-semibold text-slate-500">対応メモ: </span>{String(payload.resultNotes)}</div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {item.action_type === 'inbox_triage' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            チャネル: <strong className="font-mono text-slate-900">{String(payload.channel || '').toUpperCase()}</strong>
                          </span>
                          <span className="font-mono">
                            対象ID: <strong className="text-slate-900">{String(payload.itemId || '')}</strong>
                          </span>
                          {payload.triageCategory && (
                            <span>
                              分類: <strong className="text-slate-900">{String(payload.triageCategory)}</strong>
                            </span>
                          )}
                          {payload.status && (
                            <span>
                              ステータス: <strong className="font-mono text-emerald-700">{String(payload.status)}</strong>
                            </span>
                          )}
                          <span>
                            既読化: <strong className="text-slate-900">{payload.markRead ? 'する' : 'しない'}</strong>
                          </span>
                          {payload.dismiss && (
                            <span>
                              未対応から除外: <strong className="text-slate-900">する</strong>
                            </span>
                          )}
                        </div>
                        {payload.memo && (
                          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-32 overflow-y-auto">
                            {String(payload.memo)}
                          </pre>
                        )}
                      </div>
                    )}

                    {item.action_type === 'prospect_company_register' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            企業名: <strong className="text-slate-900">{String(payload.companyName || '—')}</strong>
                          </span>
                          {payload.industry && (
                            <span>
                              業種: <strong className="text-slate-900">{String(payload.industry)}</strong>
                            </span>
                          )}
                          {payload.companyStatus && (
                            <span>
                              企業区分: <strong className="text-slate-900">{String(payload.companyStatus)}</strong>
                            </span>
                          )}
                          <span>
                            開拓リスト登録: <strong className="text-slate-900">{payload.registerProspect === false ? '企業のみ' : '登録する'}</strong>
                          </span>
                          {payload.aiScore !== null && payload.aiScore !== undefined && (
                            <span className="font-mono tabular-nums">
                              AIスコア: <strong className="text-slate-900">{Number(payload.aiScore)}</strong>
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700">
                          {payload.website && <div className="truncate"><span className="font-semibold text-slate-500">Web: </span>{String(payload.website)}</div>}
                          {(payload.email || payload.contactEmail) && <div className="font-mono truncate"><span className="font-sans font-semibold text-slate-500">Email: </span>{String(payload.contactEmail || payload.email)}</div>}
                          {(payload.phone || payload.contactPhone) && <div className="font-mono"><span className="font-sans font-semibold text-slate-500">電話: </span>{String(payload.contactPhone || payload.phone)}</div>}
                          {payload.contactName && <div><span className="font-semibold text-slate-500">担当者: </span>{String(payload.contactName)}{payload.contactRoleTitle ? ` (${String(payload.contactRoleTitle)})` : ''}</div>}
                          {payload.address && <div className="sm:col-span-2"><span className="font-semibold text-slate-500">住所: </span>{payload.postalCode ? `〒${String(payload.postalCode)} ` : ''}{String(payload.address)}</div>}
                          {payload.aiReason && <div className="sm:col-span-2"><span className="font-semibold text-slate-500">選定理由: </span>{String(payload.aiReason)}</div>}
                          {payload.memo && <div className="sm:col-span-2 whitespace-pre-wrap"><span className="font-semibold text-slate-500">メモ: </span>{String(payload.memo)}</div>}
                        </div>
                      </div>
                    )}

                    {item.action_type === 'personalized_sales_outreach' && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          <span>
                            OSテンプレート: <strong className="text-slate-900">{String(payload.baseTemplateName || payload.templateKey || '—')}</strong>
                          </span>
                          <span>
                            送信先企業: <strong className="text-slate-900">{String(payload.companyName || '—')}</strong>
                          </span>
                          <span>
                            宛先: <strong className="font-mono text-slate-900">{String(payload.recipientEmail || '—')}</strong>
                          </span>
                          <span>
                            配信同意:{' '}
                            <strong className={payload.emailConsentStatus === 'opted_out' ? 'text-rose-700' : 'text-emerald-700'}>
                              {payload.emailConsentStatus === 'opted_out' ? '配信停止済（送信不可）' : '送信可'}
                            </strong>
                          </span>
                        </div>
                        {payload.subject && (
                          <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
                            <span className="font-semibold text-slate-500">件名: </span>
                            <strong className="text-slate-900">{String(payload.subject)}</strong>
                          </div>
                        )}
                        {(payload.openingHook || payload.customParagraph) && (
                          <div className="rounded border border-blue-200 bg-blue-50/60 px-2.5 py-1.5 text-[11px] text-slate-800 space-y-1">
                            {payload.openingHook && (
                              <div><span className="font-semibold text-blue-900">個別化導入フック: </span>{String(payload.openingHook)}</div>
                            )}
                            {payload.customParagraph && (
                              <div><span className="font-semibold text-blue-900">個別追記段落: </span>{String(payload.customParagraph)}</div>
                            )}
                          </div>
                        )}
                        <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded p-2.5 max-h-56 overflow-y-auto">
                          {String(payload.body || '')}
                        </pre>
                      </div>
                    )}

                    {/* Note input & error/result footer */}
                    {(item.status === 'pending' || item.status === 'failed') && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={noteByItem[item.id] || ''}
                          onChange={(e) =>
                            setNoteByItem((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="承認・却下メモ（監査ログに記録されます）"
                          className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </div>
                    )}

                    {item.error_message && (
                      <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        エラー: {item.error_message}
                      </div>
                    )}

                    {item.execution_result && item.status === 'executed' && (
                      <div className="rounded border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-mono text-emerald-900">
                        実行結果: {JSON.stringify(item.execution_result)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: API Keys Management */}
      {/* ===================================================================== */}
      {activeTab === 'keys' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">専用APIキーの新規発行</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  読み取り用（<code className="font-mono">read</code>）と書き込み用（<code className="font-mono">write</code>）を完全に分離して発行します。書き込み用キーは下書き登録と「承認済みキューの実行」のみに制限されます。
                </p>
              </div>
            </div>

            <form onSubmit={handleIssueKey} className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  キー名称
                </label>
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="例: Muse 本番運用（読み取り用）"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div className="sm:w-52">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  権限スコープ
                </label>
                <select
                  value={newKeyScope}
                  onChange={(e) => setNewKeyScope(e.target.value as 'read' | 'write')}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="read">読み取り用 (read)</option>
                  <option value="write">書き込み用 (write・承認済実行)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={issuingKey}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {issuingKey ? '発行中...' : 'APIキーを発行'}
              </button>
            </form>

            {revealedRawKey && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-900">
                    新しいAPIキー（{revealedRawKey.scope === 'read' ? '読み取り用' : '書き込み用'}）を発行しました — 平文はこの画面を閉じると再表示できません
                  </span>
                  <button
                    type="button"
                    onClick={() => setRevealedRawKey(null)}
                    className="text-amber-700 hover:text-amber-950 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded border border-amber-200 bg-white px-3 py-2 text-xs font-mono text-slate-900 break-all">
                    {revealedRawKey.rawKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyRawKey(revealedRawKey.rawKey)}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey ? 'コピー済' : 'コピー'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">名称</th>
                    <th className="px-4 py-2.5 font-semibold">権限</th>
                    <th className="px-4 py-2.5 font-semibold">キー識別子</th>
                    <th className="px-4 py-2.5 font-semibold">状態</th>
                    <th className="px-4 py-2.5 font-semibold">最終利用</th>
                    <th className="px-4 py-2.5 font-semibold text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {keys.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        発行済みのAPIキーはありません。
                      </td>
                    </tr>
                  ) : (
                    keys.map((k) => {
                      const isRevoked = Boolean(k.revoked_at);
                      const busy = busyKeyId === k.id;
                      return (
                        <tr key={k.id} className={isRevoked ? 'bg-slate-50/70 text-slate-400' : ''}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{k.name}</td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                                k.scope === 'write'
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {k.scope.toUpperCase()}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">{k.key_prefix}</td>
                          <td className="px-4 py-2.5">
                            {isRevoked ? (
                              <span className="text-rose-700 font-medium">失効済み</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">有効</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-[11px]">
                            {k.last_used_at
                              ? formatJapaneseDateTime(k.last_used_at, { includeWeekday: false, style: 'slash' })
                              : '未使用'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReissueKey(k)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                再発行
                              </button>
                              {!isRevoked ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRevokeKey(k)}
                                  className="inline-flex items-center gap-1 rounded border border-amber-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <ShieldAlert className="w-3 h-3" />
                                  失効
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteKey(k)}
                                  className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  削除
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: Execution Logs & History */}
      {/* ===================================================================== */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'execution', label: `実行・操作ログ (${logs.length})` },
                { id: 'rules', label: `自動ルール変更履歴 (${ruleHistory.length})` },
                { id: 'knowledge', label: `社内ナレッジ更新履歴 (${knowledgeHistory.length})` },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setHistorySection(s.id)}
                className={`px-3 py-1.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  historySection === s.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {historySection === 'execution' && (
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">いつ</th>
                      <th className="px-4 py-2.5 font-semibold">誰が</th>
                      <th className="px-4 py-2.5 font-semibold">種別 / 操作</th>
                      <th className="px-4 py-2.5 font-semibold">何を</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                          実行ログはまだありません。
                        </td>
                      </tr>
                    ) : (
                      logs.map((row) => (
                        <tr key={row.id}>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                            {formatJapaneseDateTime(row.created_at, { includeWeekday: false, style: 'slash' })}
                          </td>
                          <td className="px-4 py-2.5 text-slate-800">{row.actor}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">
                            {ACTION_TYPE_LABEL[row.action_type] || row.action_type} · {row.operation}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">{row.target_summary}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {historySection === 'rules' && (
            <div className="space-y-3">
              {ruleHistory.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  自動送信ルールの変更履歴はまだありません。
                </div>
              ) : (
                ruleHistory.map((h) => (
                  <div key={h.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900">
                        {h.rule_name} ({h.change_type})
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-500">
                        {h.applied_by} · {formatJapaneseDateTime(h.applied_at, { includeWeekday: false, style: 'slash' })}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <pre className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] font-mono overflow-x-auto max-h-40">
                        Before: {JSON.stringify(h.before_state, null, 2)}
                      </pre>
                      <pre className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] font-mono overflow-x-auto max-h-40">
                        After: {JSON.stringify(h.after_state, null, 2)}
                      </pre>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {historySection === 'knowledge' && (
            <div className="space-y-3">
              {knowledgeHistory.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  社内ナレッジの追加・更新履歴はまだありません。
                </div>
              ) : (
                knowledgeHistory.map((kh) => (
                  <div key={kh.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900">
                        {kh.operation === 'create' ? '新規追加' : '更新'}: {kh.after_state?.title || kh.knowledge_id}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-500">
                        {kh.changed_by} · {formatJapaneseDateTime(kh.changed_at, { includeWeekday: false, style: 'slash' })}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {kh.before_state && (
                        <pre className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] font-mono overflow-x-auto max-h-40">
                          Before: {JSON.stringify(kh.before_state, null, 2)}
                        </pre>
                      )}
                      <pre
                        className={`rounded border border-slate-200 bg-slate-50 p-2 text-[11px] font-mono overflow-x-auto max-h-40 ${
                          kh.before_state ? '' : 'md:col-span-2'
                        }`}
                      >
                        After: {JSON.stringify(kh.after_state, null, 2)}
                      </pre>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: API Spec & Parity Verification */}
      {/* ===================================================================== */}
      {activeTab === 'docs' && (
        <div className="space-y-4">
          {/* Live parity verification */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Dashboard・受信トレイ 数値照合チェック
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  <code className="font-mono">/api/claude/summary</code> と <code className="font-mono">/api/muse/inbox</code> が画面側の集計値・未対応件数・最古未対応と一致するか即座に確認できます。
                </p>
              </div>
              <button
                type="button"
                disabled={parityRunning}
                onClick={() => void handleRunParityCheck()}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                {parityRunning ? '照合中...' : '照合テストを実行'}
              </button>
            </div>

            {parityData && (
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500 font-sans">受注・確定売上</div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      ¥{Number(parityData.summary?.dashboardKpis?.wonAmount || 0).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {parityData.summary?.dashboardKpis?.wonCount || 0}件 / 成約率 {parityData.summary?.dashboardKpis?.dealToWonRate || 0}%
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500 font-sans">進行中商談金額</div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      ¥{Number(parityData.summary?.dashboardKpis?.pipelineAmount || 0).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {parityData.summary?.dashboardKpis?.pipelineCount || 0}件 / 総リード {parityData.summary?.dashboardKpis?.totalLeads || 0}
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500 font-sans">未対応合計 (API vs 画面)</div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      {parityData.inbox?.counts?.totalAttentionCount ?? 0}件 vs {parityData.osInboxSummary?.totalAttentionCount ?? 0}件
                    </div>
                    <div className="text-[11px] text-slate-500">
                      LINE:{parityData.inbox?.counts?.lineAwaitingReply} / Mail:{parityData.inbox?.counts?.emailUnread} / Form:{parityData.inbox?.counts?.formsReceived}
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500 font-sans">最古の未対応</div>
                    <div className="text-sm font-bold text-slate-900 mt-1">
                      {parityData.inbox?.oldestUnresolved?.elapsedLabel || 'なし'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate font-sans">
                      {parityData.inbox?.oldestUnresolved
                        ? `${parityData.inbox.oldestUnresolved.categoryLabel}: ${parityData.inbox.oldestUnresolved.sender}`
                        : '未対応ゼロ'}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Endpoint Reference */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
              <FileText className="w-4 h-4 text-slate-600" />
              Muse API エンドポイント一覧（X-Muse-Api-Key ヘッダー認証）
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1 text-[11px] text-slate-700">
              <div>
                <strong>セキュリティ方針:</strong> <code className="font-mono">service_role</code> キーは一切使用せず、最小権限の Postgres RPC と SHA-256 ハッシュ化APIキーで認証します。
              </div>
              <div>
                <strong>スコープ分離:</strong> 読み取り用キー（<code className="font-mono">mst_muse_r_*</code>）はフェーズ1のみ、書き込み用キー（<code className="font-mono">mst_muse_w_*</code>）は下書き作成と<strong>承認済みキュー実行</strong>のみ許可されます。
              </div>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-semibold">フェーズ / 権限</th>
                    <th className="px-3 py-2 font-semibold">メソッド & パス</th>
                    <th className="px-3 py-2 font-semibold">用途</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {[
                    ['P1 · read', 'GET /api/claude/summary (or /api/muse/summary)', 'Dashboard KPI・タスク承認・商談パイプライン・未対応受信集計'],
                    ['P1 · read', 'GET /api/muse/inbox?channel=all|line|email|forms', '未対応一覧（送信者・件名・本文・受信日時・経過時間・最古未対応）'],
                    ['P1 · read', 'GET /api/muse/inbox/threads/:channel/:threadId', 'LINE / メール / フォーム 個別スレッド履歴'],
                    ['P1 · read', 'GET /api/muse/sales/leads | prospects | deals', 'リード・開拓リスト＆送信履歴・商談進捗'],
                    ['P1 · read', 'GET /api/muse/rules', '自動送信ルール一覧（MAシナリオ / AIルール / LINE自動返信）'],
                    ['P1 · read', 'GET /api/muse/knowledge & /api/muse/knowledge/:id', '社内ナレッジ検索・一覧・本文取得'],
                    ['P1 · read', 'GET /api/muse/documents', '重要書類一覧取得（type / status / companyName / companyId / q で絞込・画面集計と一致）'],
                    ['P1 · read', 'GET /api/muse/documents/:id', '重要書類詳細取得（本文HTML/テキスト・構造化項目・紐付け先・ステータス・送信履歴）'],
                    ['P1 · read', 'GET /api/muse/documents/:id/pdf', '確定済み書類（approved / sent）のPDFバイナリ取得（?download=1 / ?format=base64 対応・下書きは409）'],
                    ['P1 · read', 'GET /api/muse/operations?type=all|contract|invoice|retainer|meeting|customer', '契約・請求・顧問支援（議事・顧客メモ含む）の一覧・サマリ取得'],
                    ['P1 · read', 'GET /api/muse/tasks?status=all&priority=all&projectId=all&q=', 'タスク・プロジェクト一覧およびステータス別集計取得'],
                    ['P1 · read', 'GET /api/muse/sales/outreach-templates', 'OS標準・カスタム営業メール文面テンプレート（変数仕様・件名・本文）の取得'],
                    ['P1 · read', 'GET /api/muse/materials?category=all&status=all&sourceType=all&q=', '成果物保管庫の資料・記事・PDFリンク・テキスト納品物一覧取得'],
                    ['P2 · write', 'POST /api/muse/materials', 'Muse作成成果物を保管庫へ登録（externalKeyで冪等更新・article_publish/document_create実行時も自動登録）'],
                    ['P2 · write', 'POST /api/muse/drafts/reply', '受信トレイ返信（LINE/メール）の下書き作成'],
                    ['P2 · write', 'POST /api/muse/drafts/sales-outreach', '営業アプローチ下書き作成（送信先リスト解決・確認付）'],
                    ['P2 · write', 'POST /api/muse/drafts/personalized-outreach', 'OSセット文面ベースの個別化営業メール下書き作成（承認後にResend送信・履歴記録）'],
                    ['P2 · write', 'POST /api/muse/drafts/rule-change', '自動送信ルール変更案の作成（beforeState保存）'],
                    ['P2 · write', 'POST /api/muse/drafts/article', '記事投稿・予約の下書き作成（metaTitle・metaDescription※excerpt兼用・keywords・relatedService・eyecatchImage・videoUrl対応）'],
                    ['P2 · write', 'POST /api/muse/drafts/knowledge', '社内ナレッジ追加・更新の下書き作成'],
                    ['P2 · write', 'POST /api/muse/drafts/document', '重要書類（STEP1〜5）の作成・更新下書き作成（承認後に確定・PDF化可能）'],
                    ['P2 · write', 'POST /api/muse/drafts/document-send', '確定済み重要書類のメール送信下書き作成（承認後にPDF添付送信＋送信履歴記録）'],
                    ['P2 · write', 'POST /api/muse/drafts/deal-update', '商談パイプライン（deals）のステータス・メモ更新案作成（dealId / status / note任意）'],
                    ['P2 · write', 'POST /api/muse/drafts/contract | /invoice | /retainer', '契約・請求・顧問支援の下書き作成（確定ステータス遷移はOS承認必須）'],
                    ['P2 · write', 'POST /api/muse/drafts/task', 'タスクの作成・更新下書き作成（承認後にタスク一覧へ反映）'],
                    ['P2 · write', 'POST /api/muse/drafts/inbox-triage', '受信トレイ振り分け（メール/LINE/フォームの分類・既読化・除外・メモ）の下書き作成'],
                    ['P2 · write', 'POST /api/muse/drafts/prospect-company', '見込み企業・担当者・開拓リスト登録の下書き作成'],
                    ['OS User', 'POST /api/muse/queue/:id/approve | reject', 'OSログインユーザーによる承認・却下（Museキー不可）'],
                    ['P2 · write', 'POST /api/muse/execute/:id', '承認済みアイテムの実行・ログ/変更履歴記録'],
                    ['OS / write', 'DELETE /api/muse/queue/:id & POST /api/muse/queue/cleanup', '実行済み・実行失敗・却下項目の個別削除および一括整理（承認待ちは409/400で削除不可）'],
                  ].map(([phase, ep, desc], i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{phase}</td>
                      <td className="px-3 py-2 text-slate-900">{ep}</td>
                      <td className="px-3 py-2 font-sans text-slate-600">{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1 text-[11px] text-slate-700">
              <div className="font-semibold text-slate-900">
                記事下書き API（<code className="font-mono">POST /api/muse/drafts/article</code>）パラメータ仕様
              </div>
              <div>
                必須: <code className="font-mono">title</code>, <code className="font-mono">content</code>（<code className="font-mono">body</code> も可） /
                任意: <code className="font-mono">category</code>, <code className="font-mono">slug</code>, <code className="font-mono">outline</code>, <code className="font-mono">metaTitle</code>, <code className="font-mono">metaDescription</code>（<code className="font-mono">excerpt</code> と相互兼用・両方同期）, <code className="font-mono">keywords</code>（配列またはカンマ区切り文字列・<code className="font-mono">keyword</code> 兼用）, <code className="font-mono">relatedService</code>（サービス名・パス・または <code className="font-mono">relatedServiceName / relatedServiceHref / productId</code>）, <code className="font-mono">eyecatchImage</code>（URL または標準画像キー <code className="font-mono">strategy / it-dx / marketing / system / consulting / blueprint / hero</code>）, <code className="font-mono">videoUrl</code>, <code className="font-mono">tags</code>, <code className="font-mono">publishAction</code>（<code className="font-mono">draft | publish | schedule</code>）, <code className="font-mono">scheduledAt</code>
              </div>
            </div>

            {/* 重要書類 STEP 1〜5 項目構造仕様 */}
            <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-3 text-[11px] text-slate-700">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 text-xs">
                  重要書類（STEP 1〜5）作成・送信 API 仕様（<code className="font-mono">POST /api/muse/drafts/document</code> / <code className="font-mono">/document-send</code>）
                </div>
                <div>
                  <strong>作成・更新共通パラメータ:</strong> 必須 <code className="font-mono">type</code>（<code className="font-mono">proposal | estimate | contract | invoice | monthly_report</code>） / 任意 <code className="font-mono">documentId</code>（既存下書き更新用UUID）, <code className="font-mono">title</code>, <code className="font-mono">companyId</code>, <code className="font-mono">contactId</code>, <code className="font-mono">dealId</code>, <code className="font-mono">leadId</code>, <code className="font-mono">paymentMode</code>（<code className="font-mono">lump_sum | retainer | milestone | installments_3 | installments_6 | hybrid_setup_retainer</code>）, <code className="font-mono">invoiceSubtype</code>（<code className="font-mono">lump_sum | retainer | deposit | completion | installment | hybrid_setup_retainer</code>）, <code className="font-mono">fields</code>（下記STEP別項目キーの連想配列・<code className="font-mono">variables</code>も可）, <code className="font-mono">items</code>（<code className="font-mono">[{'{ name, amount, description }'}]</code>から小計/税額を自動計算）
                </div>
                <div>
                  <strong>メール送信パラメータ（<code className="font-mono">POST /api/muse/drafts/document-send</code>）:</strong> 必須 <code className="font-mono">documentId</code>（確定済み <code className="font-mono">approved / sent</code> のみ）, <code className="font-mono">body</code> / 任意 <code className="font-mono">recipientEmail</code>（未指定時は書類または <code className="font-mono">contactId</code> のメールを自動解決）, <code className="font-mono">contactId</code>, <code className="font-mono">subject</code>, <code className="font-mono">attachPdf</code>（既定 <code className="font-mono">true</code>）, <code className="font-mono">deliveryFormat</code>（<code className="font-mono">pdf_attachment | web_link | both</code>）。承認後の実行時にPDF添付メール送信・<code className="font-mono">communication_outbox</code> 記録・書類ステータス <code className="font-mono">sent</code> 更新が行われます。
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {CORE_TEMPLATES.map((tpl) => (
                  <div key={tpl.id} className="rounded border border-slate-200 bg-white p-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="font-bold text-slate-900">
                        {tpl.stepNum}: {tpl.title}（<code className="font-mono text-[10px]">{tpl.type}</code>）
                      </div>
                      <span className="font-mono text-[10px] text-slate-500">{tpl.id}</span>
                    </div>
                    <p className="text-[11px] text-slate-600">{tpl.description}</p>
                    <div className="max-h-40 overflow-y-auto border-t border-slate-100 pt-1.5 space-y-0.5">
                      {tpl.variables.map((v) => (
                        <div key={v.key} className="flex items-baseline justify-between gap-2 text-[10px]">
                          <code className="font-mono font-semibold text-slate-800 shrink-0">{v.key}</code>
                          <span className="text-slate-600 truncate text-right">{v.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Queue Delete / Bulk Cleanup Confirmation Dialog */}
      {deleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
          onClick={() => {
            if (!deletingQueue) setDeleteModal(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="muse-delete-dialog-title"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 id="muse-delete-dialog-title" className="text-sm font-bold text-slate-900">
                  {deleteModal.mode === 'single'
                    ? '承認キュー項目の削除確認'
                    : '承認キューの一括削除・整理'}
                </h2>
                <p className="text-xs text-slate-500">
                  {deleteModal.mode === 'single'
                    ? 'この履歴項目を承認キューから削除します。実行ログ側の監査記録は保持されます。'
                    : '選択した状態（実行済み・実行失敗・却下）の項目をまとめて削除します。'}
                </p>
              </div>
              <button
                type="button"
                disabled={deletingQueue}
                onClick={() => setDeleteModal(null)}
                aria-label="閉じる"
                className="text-slate-400 hover:text-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteModal.mode === 'single' ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded border font-semibold ${QUEUE_STATUS_META[deleteModal.item.status].className}`}
                  >
                    {QUEUE_STATUS_META[deleteModal.item.status].label}
                  </span>
                  <span className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 font-medium">
                    {ACTION_TYPE_LABEL[deleteModal.item.action_type] || deleteModal.item.action_type}
                  </span>
                </div>
                <div className="font-bold text-slate-900">{deleteModal.item.title}</div>
                <div className="text-[11px] font-mono text-slate-500">
                  ID: {deleteModal.item.id.slice(0, 8)} · 作成:{' '}
                  {formatJapaneseDateTime(deleteModal.item.created_at, {
                    includeWeekday: false,
                    style: 'slash',
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  {(
                    [
                      { key: 'executed', label: '実行済み', count: deletableCounts.executed },
                      { key: 'failed', label: '実行失敗', count: deletableCounts.failed },
                      { key: 'rejected', label: '却下', count: deletableCounts.rejected },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.key}
                      className={`flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2 ${
                        opt.count === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 font-medium text-slate-800">
                        <input
                          type="checkbox"
                          disabled={opt.count === 0 || deletingQueue}
                          checked={deleteModal.statuses[opt.key]}
                          onChange={(e) =>
                            setDeleteModal((prev) =>
                              prev && prev.mode === 'bulk'
                                ? {
                                    ...prev,
                                    statuses: { ...prev.statuses, [opt.key]: e.target.checked },
                                  }
                                : prev,
                            )
                          }
                          className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                        />
                        {opt.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">{opt.count}件</span>
                    </label>
                  ))}
                </div>
                <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  承認待ち（{pendingCount}件）・承認済み・実行中の項目は保護されており、一括削除の対象に含まれません。
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingQueue}
                onClick={() => setDeleteModal(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={
                  deletingQueue ||
                  (deleteModal.mode === 'bulk' &&
                    DELETABLE_QUEUE_STATUSES.reduce(
                      (sum, s) => sum + (deleteModal.statuses[s] ? deletableCounts[s] : 0),
                      0,
                    ) === 0)
                }
                onClick={() => void handleConfirmQueueDelete()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingQueue
                  ? '削除中...'
                  : deleteModal.mode === 'single'
                    ? '削除する'
                    : `選択した ${DELETABLE_QUEUE_STATUSES.reduce(
                        (sum, s) => sum + (deleteModal.statuses[s] ? deletableCounts[s] : 0),
                        0,
                      )}件を削除する`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
