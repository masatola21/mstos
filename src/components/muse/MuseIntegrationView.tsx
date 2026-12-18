import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { formatHumanError } from '../../utils/humanErrorMessage';
import { readUrlSubTab, writeUrlSubTab } from '../../utils/workspaceRoutePersistence';
import { ListSkeleton } from '../common/LoadingSkeleton';
import { OverflowMenu } from '../common/OverflowMenu';

export interface MuseIntegrationViewProps {
  mode?: 'settings' | 'approvals_only';
  onOpenApprovals?: () => void;
  onOpenArticles?: () => void;
  onKnowledgeOrRuleApplied?: (actionType: string) => void;
  onActionsDeleted?: (deletedIds: string[]) => void;
}

interface MuseEndpointDoc {
  method: string;
  path: string;
  description: string;
}

interface MuseScopedKeyPublicStatus {
  configured: boolean;
  updatedAt: string | null;
  lastUsedAt: string | null;
}

interface MuseScopedKeyDetail extends MuseScopedKeyPublicStatus {
  hint: string | null;
}

interface MuseStatusData {
  enabled: boolean;
  mode: string;
  hasEnvToken: boolean;
  hasDbToken: boolean;
  hasReadKey: boolean;
  hasWriteKey: boolean;
  lastUsedAt: string | null;
  readKey: MuseScopedKeyPublicStatus;
  writeKey: MuseScopedKeyPublicStatus;
  dbConnected: boolean;
  authHeaders: string[];
  endpoints: MuseEndpointDoc[];
}

interface MuseKeysState {
  hasEnvToken: boolean;
  lastUsedAt: string | null;
  readKey: MuseScopedKeyDetail;
  writeKey: MuseScopedKeyDetail;
}

interface MuseScopeTestStatus {
  configured: boolean;
  ok: boolean;
  status: string;
  message: string;
}

interface MuseTestResult {
  ok: boolean;
  reason: 'ok' | 'key_unconfigured' | 'auth_failed' | 'endpoint_not_found' | 'db_error' | 'network_error';
  message: string;
  readResult?: MuseScopeTestStatus;
  writeResult?: MuseScopeTestStatus;
  latencyMs?: number;
  checkedAt?: string;
}

interface MuseActionItem {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  actionType: string;
  actionTitle: string;
  taskTitle: string;
  reason: string;
  requestedBy: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolutionNote?: string;
  approvedVia?: string | null;
  targetLabel?: string;
  articleId?: string | null;
  articleStatus?: string | null;
  executionIssue?: string;
  errorMessage?: string;
  publishedUrl?: string;
  draftSummary?: {
    articleId?: string;
    slug?: string;
    category?: string;
    keyword?: string;
    metaDescription?: string;
    relatedServiceName?: string;
    relatedServiceHref?: string;
    previewUrl?: string;
  } | null;
  reviewArtifact?: {
    title?: string;
    category?: string;
    content?: string;
    tags?: string[];
  } | null;
}

interface MuseArticleItem {
  id: string;
  title: string;
  status: '公開' | '下書き' | string;
  slug: string;
  category: string;
  keyword: string;
  metaDescription: string;
  publishedUrl: string;
  updatedAt: string;
}

function formatMuseDateTime(iso?: string | null): string {
  if (!iso) return '未使用';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '未使用';
  return new Date(parsed).toLocaleString('ja-JP');
}

export const MuseIntegrationView: React.FC<MuseIntegrationViewProps> = ({
  mode = 'settings',
  onOpenApprovals,
  onOpenArticles,
  onKnowledgeOrRuleApplied,
  onActionsDeleted,
}) => {
  const [status, setStatus] = useState<MuseStatusData | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [keysState, setKeysState] = useState<MuseKeysState | null>(null);
  const [actions, setActions] = useState<MuseActionItem[]>([]);
  const [articles, setArticles] = useState<MuseArticleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'api_keys' | 'endpoints'>(() =>
    readUrlSubTab('museTab', ['api_keys', 'endpoints'] as const, 'api_keys'),
  );
  useEffect(() => {
    if (mode === 'settings') {
      writeUrlSubTab('museTab', activeSubTab);
    }
  }, [activeSubTab, mode]);
  const [statusFilter, setStatusFilter] = useState<'history' | 'failed' | 'pending' | 'rejected'>('history');
  const [expandedActionIds, setExpandedActionIds] = useState<Set<string>>(() => new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string; technicalDetail?: string; url?: string } | null>(null);
  const [selectedActionIds, setSelectedActionIds] = useState<string[]>([]);
  const [actionToDelete, setActionToDelete] = useState<MuseActionItem | null>(null);
  const [batchDeleteMode, setBatchDeleteMode] = useState<'selected' | 'failed' | 'history' | 'rejected' | 'pending' | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [issuingScope, setIssuingScope] = useState<'read' | 'write' | null>(null);
  const [issuedTokens, setIssuedTokens] = useState<{ read?: string; write?: string }>({});
  const [copiedScope, setCopiedScope] = useState<'read' | 'write' | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<MuseTestResult | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      const headers = await getAuthHeaders().catch(() => ({} as Record<string, string>));
      const [statusRes, actionsRes, keysRes] = await Promise.all([
        fetch('/api/muse/status'),
        fetch('/api/muse/actions', { headers }),
        fetch('/api/muse/keys', { headers }),
      ]);

      if (!statusRes.ok) {
        const errBody = await statusRes.json().catch(() => ({}));
        setStatusError(
          errBody?.error
            ? String(errBody.error)
            : `Muse連携APIに接続できません（HTTP ${statusRes.status}）`,
        );
        setStatus(null);
      } else {
        const statusData = await statusRes.json().catch(() => ({}));
        const enabled = Boolean(statusData?.enabled);
        setStatus({
          enabled,
          mode: String(statusData?.mode || 'standby'),
          hasEnvToken: Boolean(statusData?.hasEnvToken),
          hasDbToken: Boolean(statusData?.hasDbToken),
          hasReadKey: Boolean(statusData?.hasReadKey),
          hasWriteKey: Boolean(statusData?.hasWriteKey),
          lastUsedAt: statusData?.lastUsedAt ? String(statusData.lastUsedAt) : null,
          readKey: {
            configured: Boolean(statusData?.readKey?.configured),
            updatedAt: statusData?.readKey?.updatedAt ? String(statusData.readKey.updatedAt) : null,
            lastUsedAt: statusData?.readKey?.lastUsedAt ? String(statusData.readKey.lastUsedAt) : null,
          },
          writeKey: {
            configured: Boolean(statusData?.writeKey?.configured),
            updatedAt: statusData?.writeKey?.updatedAt ? String(statusData.writeKey.updatedAt) : null,
            lastUsedAt: statusData?.writeKey?.lastUsedAt ? String(statusData.writeKey.lastUsedAt) : null,
          },
          dbConnected: Boolean(statusData?.dbConnected),
          authHeaders: Array.isArray(statusData?.authHeaders)
            ? statusData.authHeaders
            : ['X-Muse-Api-Key'],
          endpoints: Array.isArray(statusData?.endpoints) ? statusData.endpoints : [],
        });
      }

      let resolvedKeys: MuseKeysState | null = null;
      if (keysRes.ok) {
        const keysData = await keysRes.json().catch(() => ({}));
        if (keysData && typeof keysData === 'object') {
          resolvedKeys = {
            hasEnvToken: Boolean(keysData.hasEnvToken),
            lastUsedAt: keysData.lastUsedAt ? String(keysData.lastUsedAt) : null,
            readKey: {
              configured: Boolean(keysData.readKey?.configured),
              hint: keysData.readKey?.hint ? String(keysData.readKey.hint) : null,
              updatedAt: keysData.readKey?.updatedAt ? String(keysData.readKey.updatedAt) : null,
              lastUsedAt: keysData.readKey?.lastUsedAt ? String(keysData.readKey.lastUsedAt) : null,
            },
            writeKey: {
              configured: Boolean(keysData.writeKey?.configured),
              hint: keysData.writeKey?.hint ? String(keysData.writeKey.hint) : null,
              updatedAt: keysData.writeKey?.updatedAt ? String(keysData.writeKey.updatedAt) : null,
              lastUsedAt: keysData.writeKey?.lastUsedAt ? String(keysData.writeKey.lastUsedAt) : null,
            },
          };
        }
      }

      if (actionsRes.ok) {
        const actionsData = await actionsRes.json().catch(() => ({}));
        setActions(Array.isArray(actionsData?.actions) ? actionsData.actions : []);
        setArticles(Array.isArray(actionsData?.articles) ? actionsData.articles : []);
        if (!resolvedKeys && actionsData?.tokenConfig && typeof actionsData.tokenConfig === 'object') {
          const tc = actionsData.tokenConfig;
          resolvedKeys = {
            hasEnvToken: Boolean(tc.hasEnvToken),
            lastUsedAt: tc.lastUsedAt ? String(tc.lastUsedAt) : null,
            readKey: {
              configured: Boolean(tc.readKey?.configured),
              hint: tc.readKey?.hint ? String(tc.readKey.hint) : null,
              updatedAt: tc.readKey?.updatedAt ? String(tc.readKey.updatedAt) : null,
              lastUsedAt: tc.readKey?.lastUsedAt ? String(tc.readKey.lastUsedAt) : null,
            },
            writeKey: {
              configured: Boolean(tc.writeKey?.configured),
              hint: tc.writeKey?.hint ? String(tc.writeKey.hint) : null,
              updatedAt: tc.writeKey?.updatedAt ? String(tc.writeKey.updatedAt) : null,
              lastUsedAt: tc.writeKey?.lastUsedAt ? String(tc.writeKey.lastUsedAt) : null,
            },
          };
        }
      }

      if (resolvedKeys) {
        setKeysState(resolvedKeys);
      }
    } catch {
      setStatusError('Muse連携APIへの接続中に通信エラーが発生しました。');
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!notice || notice.type !== 'success') return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const { pendingCount, approvedCount, failedCount, rejectedCount, historyCount, filteredActions } = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let failed = 0;
    let rejected = 0;
    const filtered: MuseActionItem[] = [];
    for (const a of actions) {
      if (a.status === 'pending') pending += 1;
      else if (a.status === 'approved') approved += 1;
      else if (a.status === 'failed') failed += 1;
      else if (a.status === 'rejected') rejected += 1;
      if (statusFilter === 'history') {
        if (a.status === 'approved' || a.status === 'failed') filtered.push(a);
      } else if (a.status === statusFilter) {
        filtered.push(a);
      }
    }
    filtered.sort((a, b) => {
      const ta = Date.parse(String(a.resolvedAt || a.createdAt || '')) || 0;
      const tb = Date.parse(String(b.resolvedAt || b.createdAt || '')) || 0;
      return tb - ta;
    });
    return {
      pendingCount: pending,
      approvedCount: approved,
      failedCount: failed,
      rejectedCount: rejected,
      historyCount: approved + failed,
      filteredActions: filtered,
    };
  }, [actions, statusFilter]);

  const deletableFilteredActions = useMemo(
    () => filteredActions.filter((a) => !a.id.startsWith('article-draft:')),
    [filteredActions],
  );

  useEffect(() => {
    const visibleIds = new Set(deletableFilteredActions.map((a) => a.id));
    setSelectedActionIds((prev) => prev.filter((id) => visibleIds.has(id)));
  }, [deletableFilteredActions]);

  const allDeletableSelected =
    deletableFilteredActions.length > 0 &&
    deletableFilteredActions.every((a) => selectedActionIds.includes(a.id));

  const toggleActionDetail = (id: string) => {
    setExpandedActionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApprove = async (item: MuseActionItem) => {
    setProcessingId(item.id);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/actions/${encodeURIComponent(item.id)}/approve`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ note: notes[item.id] || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || '承認処理に失敗しました。');
      }
      const actionType = String(data?.actionType || item.actionType || 'article_publish');
      const publishedUrl = data?.publishedUrl ? String(data.publishedUrl) : undefined;
      setNotice({
        type: 'success',
        text:
          actionType === 'article_publish'
            ? `記事を承認し公式HPへ公開しました${data?.deployTriggered ? '（公式HPへの更新反映を送信済み）' : ''}。`
            : `「${item.actionTitle}」を承認し反映しました。`,
        url: publishedUrl,
      });
      await loadAll();
      onKnowledgeOrRuleApplied?.(actionType);
    } catch (err: any) {
      const formatted = formatHumanError(err, '承認の実行に失敗しました。設定を確認してもう一度お試しください。');
      setNotice({
        type: 'error',
        text: formatted.summary,
        technicalDetail: formatted.technicalDetail,
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (item: MuseActionItem) => {
    setProcessingId(item.id);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/actions/${encodeURIComponent(item.id)}/reject`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ note: notes[item.id] || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || '却下処理に失敗しました。');
      }
      setNotice({
        type: 'success',
        text: `「${item.actionTitle}」を却下しました。`,
      });
      await loadAll();
    } catch (err: any) {
      const formatted = formatHumanError(err, '却下の反映に失敗しました。時間をおいて再度お試しください。');
      setNotice({
        type: 'error',
        text: formatted.summary,
        technicalDetail: formatted.technicalDetail,
      });
    } finally {
      setProcessingId(null);
    }
  };

  const confirmDeleteSingleAction = async () => {
    if (!actionToDelete || deleting) return;
    const target = actionToDelete;
    setDeleting(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/actions/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || '実行履歴の削除に失敗しました。');
      }
      setActions((prev) => prev.filter((a) => a.id !== target.id));
      setSelectedActionIds((prev) => prev.filter((id) => id !== target.id));
      setActionToDelete(null);
      onActionsDeleted?.([target.id]);
      setNotice({
        type: 'success',
        text: `実行履歴「${target.actionTitle}」を削除しました。`,
      });
      await loadAll();
    } catch (err: any) {
      const formatted = formatHumanError(err, '実行履歴の削除に失敗しました。時間をおいて再度お試しください。');
      setNotice({
        type: 'error',
        text: formatted.summary,
        technicalDetail: formatted.technicalDetail,
      });
    } finally {
      setDeleting(false);
    }
  };

  const confirmBatchDeleteActions = async () => {
    if (!batchDeleteMode || deleting) return;
    if (batchDeleteMode === 'selected' && selectedActionIds.length === 0) return;
    setDeleting(true);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const payload =
        batchDeleteMode === 'selected'
          ? { ids: selectedActionIds }
          : { statusFilter: batchDeleteMode };
      const res = await fetch('/api/muse/actions/delete', {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || '実行履歴の一括削除に失敗しました。');
      }
      const deletedIds: string[] = Array.isArray(data?.deletedIds) ? data.deletedIds.map(String) : [];
      const deletedCount = typeof data?.deletedCount === 'number' ? data.deletedCount : deletedIds.length;
      if (deletedIds.length > 0) {
        const deletedSet = new Set(deletedIds);
        setActions((prev) => prev.filter((a) => !deletedSet.has(a.id)));
        onActionsDeleted?.(deletedIds);
      }
      setSelectedActionIds([]);
      setBatchDeleteMode(null);
      setNotice({
        type: 'success',
        text: `外部AIの実行履歴（${deletedCount}件）を削除しました。`,
      });
      await loadAll();
    } catch (err: any) {
      const formatted = formatHumanError(err, '実行履歴の一括削除に失敗しました。時間をおいて再度お試しください。');
      setNotice({
        type: 'error',
        text: formatted.summary,
        technicalDetail: formatted.technicalDetail,
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleIssueScopedKey = async (scope: 'read' | 'write') => {
    setIssuingScope(scope);
    setNotice(null);
    setCopiedScope(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/muse/keys/issue', {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ scope }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'APIキーの発行に失敗しました。');
      }
      if (data?.token) {
        setIssuedTokens((prev) => ({ ...prev, [scope]: String(data.token) }));
      }
      const label = scope === 'read' ? '読み取り用' : '書き込み用';
      setNotice({
        type: 'success',
        text: `${label}APIキー（${data?.tokenHint || '****'}）を発行しました。表示されたキーをコピーしてMuse側へ設定してください。`,
      });
      await loadAll();
    } catch (err: any) {
      setNotice({
        type: 'error',
        text: err?.message || 'APIキーの発行に失敗しました。',
      });
    } finally {
      setIssuingScope(null);
    }
  };

  const handleCopyIssuedToken = async (scope: 'read' | 'write') => {
    const value = issuedTokens[scope];
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedScope(scope);
    } catch {
      setNotice({
        type: 'error',
        text: 'クリップボードへのコピーに失敗しました。表示された文字列を手動でコピーしてください。',
      });
    }
  };

  const handleConnectionTest = async () => {
    setTestingConnection(true);
    setTestResult(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/muse/test', {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(issuedTokens.read ? { readToken: issuedTokens.read } : {}),
          ...(issuedTokens.write ? { writeToken: issuedTokens.write } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 404) {
        setTestResult({
          ok: false,
          reason: 'endpoint_not_found',
          message: 'エンドポイント不在: Muse連携の接続テストAPI（/api/muse/test）が見つかりません（HTTP 404）。',
          checkedAt: new Date().toISOString(),
        });
      } else if (res.status === 401 || res.status === 403) {
        setTestResult({
          ok: false,
          reason: 'auth_failed',
          message: `認証失敗: ${String(data?.error || 'セッションまたはAPIキーの認証に失敗しました。')}`,
          checkedAt: new Date().toISOString(),
        });
      } else if (res.status === 503 && !data?.dbConnected) {
        setTestResult({
          ok: false,
          reason: 'db_error',
          message: String(data?.error || 'データベース接続が利用できません（HTTP 503）。'),
          checkedAt: new Date().toISOString(),
        });
      } else if (!res.ok) {
        setTestResult({
          ok: false,
          reason: 'db_error',
          message: String(data?.error || `接続テストに失敗しました（HTTP ${res.status}）。`),
          latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : undefined,
          checkedAt: data?.checkedAt ? String(data.checkedAt) : new Date().toISOString(),
        });
      } else {
        const readResult: MuseScopeTestStatus | undefined =
          data?.readResult && typeof data.readResult === 'object'
            ? {
                configured: Boolean(data.readResult.configured),
                ok: Boolean(data.readResult.ok),
                status: String(data.readResult.status || ''),
                message: String(data.readResult.message || ''),
              }
            : undefined;
        const writeResult: MuseScopeTestStatus | undefined =
          data?.writeResult && typeof data.writeResult === 'object'
            ? {
                configured: Boolean(data.writeResult.configured),
                ok: Boolean(data.writeResult.ok),
                status: String(data.writeResult.status || ''),
                message: String(data.writeResult.message || ''),
              }
            : undefined;
        const reason: MuseTestResult['reason'] =
          data?.reason === 'key_unconfigured' || (!data?.ok && !data?.hasReadKey && !data?.hasWriteKey && !data?.hasEnvToken)
            ? 'key_unconfigured'
            : data?.reason === 'auth_failed'
              ? 'auth_failed'
              : data?.ok
                ? 'ok'
                : 'db_error';

        setTestResult({
          ok: Boolean(data?.ok),
          reason,
          message:
            reason === 'key_unconfigured'
              ? String(data?.message || 'キー未設定: 保存済みのAPIキーがありません。「APIキー管理（読み取り／書き込み）」タブから発行してください。')
              : reason === 'auth_failed'
                ? String(data?.message || '認証失敗: 保存済みAPIキーの認証確認に失敗しました。')
                : Boolean(data?.ok)
                  ? '接続テスト成功'
                  : String(data?.message || '接続テストに失敗しました。'),
          readResult,
          writeResult,
          latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : undefined,
          checkedAt: data?.checkedAt ? String(data.checkedAt) : new Date().toISOString(),
        });
      }
      await loadAll();
    } catch (err: any) {
      setTestResult({
        ok: false,
        reason: 'network_error',
        message: err?.message ? `通信エラー: ${err.message}` : '接続テストの通信に失敗しました。',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setTestingConnection(false);
    }
  };

  const effectiveLastUsedAt = keysState?.lastUsedAt || status?.lastUsedAt || null;
  const readConfigured = Boolean(keysState?.readKey?.configured ?? status?.hasReadKey);
  const writeConfigured = Boolean(keysState?.writeKey?.configured ?? status?.hasWriteKey);

  const showApprovalsPanel = mode === 'approvals_only';
  const showSettingsPanels = mode === 'settings';

  return (
    <div className="space-y-5">
      {showSettingsPanels && (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PlugZap className="h-5 w-5 text-purple-600 shrink-0" />
            <div>
              <h1 className="text-lg font-bold text-slate-900">Muse連携設定</h1>
              <p className="text-xs text-slate-500">
                Museとの連携APIキーや接続状況を確認・管理します。チャットで承認された操作は自動実行され、履歴は「承認」画面に残ります。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>最新の状態を取得</span>
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  {statusError ? (
                    <AlertCircle className="h-4 w-4 text-rose-600" />
                  ) : status?.enabled ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-amber-600" />
                  )}
                  <span>APIキー接続状態</span>
                </div>
                <button
                  type="button"
                  disabled={testingConnection}
                  onClick={() => void handleConnectionTest()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-50 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${testingConnection ? 'animate-spin' : ''}`} />
                  <span>{testingConnection ? 'テスト中...' : '接続テスト'}</span>
                </button>
              </div>
              <p className={`mt-1.5 text-sm font-bold ${statusError ? 'text-rose-700' : 'text-slate-900'}`}>
                {loading
                  ? '確認中…'
                  : statusError
                    ? 'API接続エラー'
                    : status?.enabled
                      ? '接続有効'
                      : '待機中（未発行）'}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                {loading && !status ? (
                  '連携状態を確認しています…'
                ) : statusError ? (
                  <span>{formatHumanError(statusError, '連携先の状態を取得できませんでした。').summary}</span>
                ) : status?.enabled
                  ? `読み取り用: ${readConfigured ? '設定済' : '未発行'} / 書き込み用: ${writeConfigured ? '設定済' : '未発行'}${status?.hasEnvToken ? ' / サーバー標準設定あり' : ''}`
                  : '「連携キー管理」タブから連携キーを発行してください。'}
              </p>
              <p className="mt-1.5 text-[11px] font-medium text-slate-600 tabular-nums">
                最後に成功した日時:{' '}
                <span className="font-semibold text-slate-800">
                  {loading && !status ? '確認中…' : formatMuseDateTime(effectiveLastUsedAt)}
                </span>
              </p>
            </div>

            {testResult && (
              <div
                className={`rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed space-y-1 ${
                  testResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : testResult.reason === 'key_unconfigured'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                }`}
              >
                <div className="font-bold">{testResult.message}</div>
                {testResult.readResult && (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-semibold shrink-0">読み取り用:</span>
                    <span className="text-right">{testResult.readResult.message || (testResult.readResult.ok ? '成功（認証OK）' : 'エラー')}</span>
                  </div>
                )}
                {testResult.writeResult && (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-semibold shrink-0">書き込み用:</span>
                    <span className="text-right">{testResult.writeResult.message || (testResult.writeResult.ok ? '成功（認証OK）' : 'エラー')}</span>
                  </div>
                )}
                {typeof testResult.latencyMs === 'number' && (
                  <div className="text-[10px] opacity-80">
                    応答時間: {testResult.latencyMs}ms
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <Clock className="h-4 w-4 text-amber-600" />
                <span>承認待ちリクエスト</span>
              </div>
              <p className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
                {loading && actions.length === 0 ? '—' : `${pendingCount} 件`}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                下書き・確認待ちのリクエストが「承認」画面に表示されます（チャット承認済みは履歴に自動記録）
              </p>
            </div>
            {onOpenApprovals && (
              <button
                type="button"
                onClick={onOpenApprovals}
                className="self-start inline-flex items-center gap-1 text-xs font-semibold text-purple-700 hover:text-purple-900 hover:underline cursor-pointer"
              >
                <span>承認画面を開く</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <Globe className="h-4 w-4 text-purple-600" />
                <span>Muse経由のHP記事</span>
              </div>
              <p className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
                {loading && articles.length === 0
                  ? '—'
                  : `公開 ${articles.filter((a) => a.status === '公開').length} 件 / 下書き ${articles.filter((a) => a.status !== '公開').length} 件`}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                記事の作成・公開は「集客・記事管理」に一本化されています
              </p>
            </div>
            {onOpenArticles && (
              <button
                type="button"
                onClick={onOpenArticles}
                className="self-start inline-flex items-center gap-1 text-xs font-semibold text-purple-700 hover:text-purple-900 hover:underline cursor-pointer"
              >
                <span>記事管理（自社メディア）を開く</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="space-y-1 flex-1 min-w-0">
            <span className="font-semibold block">{notice.text}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {notice.url && (
              <a
                href={notice.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold underline text-emerald-700 hover:text-emerald-900"
              >
                <span>公開ページを開く</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="通知を閉じる"
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Sub Navigation Tabs */}
      {showSettingsPanels && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setActiveSubTab('api_keys')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                activeSubTab === 'api_keys'
                  ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              連携キー管理
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('endpoints')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                activeSubTab === 'endpoints'
                  ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              接続情報・詳細
            </button>
          </div>
        </div>
      )}

      {showApprovalsPanel && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">外部AI（Muse）チャット承認の実行履歴</h2>
            <p className="text-xs text-slate-500">チャットで承認し実行したメール・ブログ・ナレッジ・タスク・見込み企業・自動配信の結果（成功／失敗と理由）を確認・削除できます。</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="Muse実行履歴ステータス">
              {(
                [
                  ['history', `実行履歴 (${loading && actions.length === 0 ? '—' : historyCount})`],
                  ['failed', `失敗 (${loading && actions.length === 0 ? '—' : failedCount})`],
                  ['pending', `確認待ち (${loading && actions.length === 0 ? '—' : pendingCount})`],
                  ['rejected', `却下 (${loading && actions.length === 0 ? '—' : rejectedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap tabular-nums ${
                    statusFilter === key
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {deletableFilteredActions.length > 0 && (
              <OverflowMenu
                label="一括操作"
                items={[
                  {
                    id: 'clear-muse-tab',
                    label:
                      statusFilter === 'failed'
                        ? '失敗履歴を一括削除'
                        : statusFilter === 'history'
                          ? '実行履歴を一括削除'
                          : 'このタブを一括削除',
                    icon: <Trash2 className="w-3.5 h-3.5" />,
                    danger: true,
                    onClick: () => setBatchDeleteMode(statusFilter),
                  },
                ]}
              />
            )}
          </div>
        </div>
      )}

      {/* Execution History & Legacy Pending Queue */}
      {showApprovalsPanel && (
        <div className="space-y-3">
          {deletableFilteredActions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs shadow-2xs">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allDeletableSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedActionIds(deletableFilteredActions.map((a) => a.id));
                    } else {
                      setSelectedActionIds([]);
                    }
                  }}
                  className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                />
                <span>表示中の全{deletableFilteredActions.length}件を選択</span>
              </label>
              {selectedActionIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="font-bold text-purple-700 tabular-nums">{selectedActionIds.length}件選択中</span>
                  <button
                    type="button"
                    onClick={() => setBatchDeleteMode('selected')}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>選択削除 ({selectedActionIds.length}件)</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {loading && actions.length === 0 ? (
            <ListSkeleton rows={3} />
          ) : filteredActions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-400 shrink-0" />
              <span>
                {statusFilter === 'history' && '外部AI連携の実行履歴はまだありません。'}
                {statusFilter === 'failed' && '失敗した実行はありません。'}
                {statusFilter === 'pending' && '確認待ちの項目はありません。'}
                {statusFilter === 'rejected' && '却下した項目はまだありません。'}
              </span>
            </div>
          ) : (
            filteredActions.map((item) => {
              const isBusy = processingId === item.id;
              const isExpanded = expandedActionIds.has(item.id);
              const isVirtualDraft = item.id.startsWith('article-draft:');
              const isSelected = selectedActionIds.includes(item.id);
              const whoTarget =
                item.targetLabel ||
                item.draftSummary?.relatedServiceName ||
                (item.actionType === 'article_publish' ? '公式HP記事' : item.requestedBy);
              const whenTiming =
                item.status === 'pending'
                  ? item.actionType === 'article_publish'
                    ? '承認後に公式HPへ即時公開'
                    : '承認後に即時反映'
                  : formatMuseDateTime(item.resolvedAt || item.createdAt);

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border bg-white p-4 sm:p-5 space-y-3 shadow-2xs transition-colors ${
                    isSelected ? 'border-purple-400 bg-purple-50/20' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {!isVirtualDraft && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedActionIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
                            } else {
                              setSelectedActionIds((prev) => prev.filter((id) => id !== item.id));
                            }
                          }}
                          aria-label={`選択 ${item.actionTitle}`}
                          className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer shrink-0"
                        />
                      )}
                      {item.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          <Clock className="h-3 w-3" /> 確認待ち
                        </span>
                      )}
                      {item.status === 'approved' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />{' '}
                          {item.approvedVia === 'chat' ? '成功（チャット承認）' : item.approvedVia === 'auto_setting' ? '成功（自動反映）' : '成功（OS承認）'}
                        </span>
                      )}
                      {item.status === 'failed' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <AlertTriangle className="h-3 w-3" /> 実行失敗
                        </span>
                      )}
                      {item.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          <XCircle className="h-3 w-3" /> 却下
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">申請元: {item.requestedBy}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        実行・登録: {new Date(item.resolvedAt || item.createdAt).toLocaleString('ja-JP')}
                      </div>
                      {!isVirtualDraft && (
                        <button
                          type="button"
                          onClick={() => setActionToDelete(item)}
                          title="この履歴を削除"
                          aria-label={`「${item.actionTitle}」を削除`}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Top Summary: 何を・対象・承認経路・実行日時 */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">何を</span>
                      <span className="font-bold text-slate-900 break-words">{item.actionTitle}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">対象</span>
                      <span className="font-semibold text-slate-800 break-words">{whoTarget}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">誰が承認</span>
                      <span className="font-semibold text-slate-800 break-words">
                        {item.approvedVia === 'chat'
                          ? `チャット承認（${item.requestedBy}）`
                          : item.approvedVia === 'auto_setting'
                            ? '自動承認設定'
                            : item.status === 'pending'
                              ? '未承認（確認待ち）'
                              : 'OSユーザー承認'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">いつ実行したか</span>
                      <span className="font-semibold text-slate-800 tabular-nums">{whenTiming}</span>
                    </div>
                  </div>

                  {(item.reason || item.draftSummary || item.reviewArtifact?.content) && (
                    <div>
                      <button
                        type="button"
                        onClick={() => toggleActionDetail(item.id)}
                        aria-expanded={isExpanded}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-purple-700 hover:text-purple-800 cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        <span>{isExpanded ? '本文・詳細を閉じる' : '本文・詳細を開く'}</span>
                      </button>

                      {isExpanded && (
                        <div className="mt-2.5 space-y-2.5">
                          {item.reason && (
                            <p className="text-xs text-slate-600">{item.reason}</p>
                          )}

                          {item.draftSummary && (
                            <div className="grid gap-2 sm:grid-cols-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                              <div>
                                <span className="text-[11px] text-slate-400 block">カテゴリ / サービス</span>
                                <span className="font-semibold text-slate-800">
                                  {item.draftSummary.category || '未分類'}
                                </span>
                                {item.draftSummary.relatedServiceName && (
                                  <span className="block text-[11px] text-purple-700 mt-0.5">
                                    → {item.draftSummary.relatedServiceName}
                                  </span>
                                )}
                              </div>
                              <div>
                                <span className="text-[11px] text-slate-400 block">キーワード</span>
                                <span className="text-[11px] text-slate-700">
                                  {item.draftSummary.keyword || '未設定'}
                                </span>
                              </div>
                              <div>
                                <span className="text-[11px] text-slate-400 block">公開先URL</span>
                                {item.publishedUrl ? (
                                  <a
                                    href={item.publishedUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 underline break-all"
                                  >
                                    <span>{item.publishedUrl}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-slate-500 break-all">
                                    {item.draftSummary.previewUrl || '承認後に公開URL確定'}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {item.reviewArtifact?.content && (
                            <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-3.5 space-y-2">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-purple-900">
                                <FileText className="h-3.5 w-3.5 text-purple-600" />
                                <span>本文プレビュー: {item.reviewArtifact.title}</span>
                              </div>
                              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                                {item.reviewArtifact.content}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {(item.executionIssue || item.errorMessage) && (
                    <div className={`rounded-lg border px-3 py-2 text-xs font-medium space-y-1 ${item.status === 'failed' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                      <div>{item.status === 'failed' ? `失敗理由: ${item.executionIssue || item.errorMessage}` : item.executionIssue}</div>
                      {item.status === 'failed' && (
                        <div className="text-[11px] text-rose-700">
                          誤公開防止のため失敗履歴からの再公開ボタンは無効化されています。不要な履歴は削除し、必要な場合はチャットまたは記事管理画面から新しく実行してください。
                        </div>
                      )}
                    </div>
                  )}

                  {item.status === 'pending' ? (
                    <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <input
                        type="text"
                        placeholder="承認・却下メモ（任意）"
                        value={notes[item.id] || ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-purple-500"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApprove(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {isBusy
                              ? '処理中...'
                              : item.actionType === 'article_publish'
                                ? '承認して公式HPに公開'
                                : '承認して反映'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(item)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>却下</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    item.resolutionNote && (
                      <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                        メモ: {item.resolutionNote}
                      </div>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab: API Key Management (Read / Write) */}
      {showSettingsPanels && activeSubTab === 'api_keys' && (
        <div className="grid gap-4 md:grid-cols-2">
          {/* Read-Only Key Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 shadow-2xs">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-blue-600" />
                  <h2 className="text-sm font-bold text-slate-900">読み取り用</h2>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    readConfigured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {readConfigured ? '設定済み' : '未発行'}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                概要・ナレッジ・記事一覧の参照のみ許可されます。データの書き込みや公開操作は実行できません。
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px] text-slate-600">
                <div>
                  利用状態: <span className="font-semibold text-slate-800">{readConfigured ? '設定済み' : '未発行'}</span>
                </div>
                <div>
                  最後に使われた日時: <span className="font-semibold text-slate-800 tabular-nums">{formatMuseDateTime(keysState?.readKey?.lastUsedAt ?? status?.readKey?.lastUsedAt)}</span>
                </div>
                <details className="pt-1 border-t border-slate-200/70">
                  <summary className="cursor-pointer font-semibold text-slate-600 hover:text-slate-800">
                    技術情報（認証方法・識別記号）を見る
                  </summary>
                  <div className="mt-1.5 space-y-1 text-[11px] text-slate-600">
                    <div>
                      認証ヘッダー: <code className="font-mono font-semibold text-slate-800">X-Muse-Api-Key</code>
                    </div>
                    <div>
                      登録キーの識別表示: <span className="font-mono font-semibold text-slate-800">{readConfigured ? keysState?.readKey?.hint || '設定済み' : '未発行'}</span>
                    </div>
                  </div>
                </details>
              </div>

              {issuedTokens.read && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-emerald-900">
                      発行された読み取り用キー（再表示されません）
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyIssuedToken('read')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedScope === 'read' ? 'コピー済み' : 'コピー'}</span>
                    </button>
                  </div>
                  <code className="block rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 break-all select-all">
                    {issuedTokens.read}
                  </code>
                </div>
              )}
            </div>

            <div>
              <button
                type="button"
                disabled={issuingScope !== null}
                onClick={() => void handleIssueScopedKey('read')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${issuingScope === 'read' ? 'animate-spin' : ''}`} />
                <span>{readConfigured ? '再発行' : '発行'}</span>
              </button>
            </div>
          </div>

          {/* Write Key Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 shadow-2xs">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-purple-600" />
                  <h2 className="text-sm font-bold text-slate-900">書き込み用</h2>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    writeConfigured
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {writeConfigured ? '設定済み' : '未発行'}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                メール送信・タスク・リマインド・受信確認・記事公開・ナレッジ・見込み企業・自動配信設定の実行を許可します。チャット承認済みの操作はOSで再承認せず即時実行され、実行履歴が「承認」画面に記録されます。
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px] text-slate-600">
                <div>
                  利用状態: <span className="font-semibold text-slate-800">{writeConfigured ? '設定済み' : '未発行'}</span>
                </div>
                <div>
                  最後に使われた日時: <span className="font-semibold text-slate-800 tabular-nums">{formatMuseDateTime(keysState?.writeKey?.lastUsedAt ?? status?.writeKey?.lastUsedAt)}</span>
                </div>
                <details className="pt-1 border-t border-slate-200/70">
                  <summary className="cursor-pointer font-semibold text-slate-600 hover:text-slate-800">
                    技術情報（認証方法・識別記号）を見る
                  </summary>
                  <div className="mt-1.5 space-y-1 text-[11px] text-slate-600">
                    <div>
                      認証ヘッダー: <code className="font-mono font-semibold text-slate-800">X-Muse-Api-Key</code>
                    </div>
                    <div>
                      登録キーの識別表示: <span className="font-mono font-semibold text-slate-800">{writeConfigured ? keysState?.writeKey?.hint || '設定済み' : '未発行'}</span>
                    </div>
                  </div>
                </details>
              </div>

              {issuedTokens.write && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-emerald-900">
                      発行された書き込み用キー（再表示されません）
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyIssuedToken('write')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedScope === 'write' ? 'コピー済み' : 'コピー'}</span>
                    </button>
                  </div>
                  <code className="block rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 break-all select-all">
                    {issuedTokens.write}
                  </code>
                </div>
              )}
            </div>

            <div>
              <button
                type="button"
                disabled={issuingScope !== null}
                onClick={() => void handleIssueScopedKey('write')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${issuingScope === 'write' ? 'animate-spin' : ''}`} />
                <span>{writeConfigured ? '再発行' : '発行'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Connection Info & Developer Details */}
      {activeSubTab === 'endpoints' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-purple-600" />
            <span>Muse外部連携の接続案内</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            「連携キー管理」タブで読み取り用・書き込み用のキーを発行し、外部のMuse連携設定に登録して利用します。チャット承認済みの書き込み操作はOS側での再承認なしに即時反映され、実行履歴（および下書きの承認待ち）が「承認」画面に残ります。
          </p>
          <details className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-700 hover:text-slate-900">
              技術仕様・接続先一覧（開発者向け詳細）を開く
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                認証は <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200">X-Muse-Api-Key: &lt;連携キー&gt;</code> ヘッダーで行います。
              </p>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {(status?.endpoints || []).map((ep) => (
                  <div key={`${ep.method}-${ep.path}`} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold ${
                          ep.method === 'POST'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-blue-50 text-blue-700 border border-blue-200'
                        }`}
                      >
                        {ep.method}
                      </span>
                      <code className="font-mono font-semibold text-slate-900">{ep.path}</code>
                    </div>
                    <span className="text-slate-500">{ep.description}</span>
                  </div>
                ))}
              </div>
            </div>
          </details>
        </div>
      )}

      {/* Single Delete Confirmation Modal */}
      {actionToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">外部AI実行履歴の削除</h3>
            </div>
            <div className="space-y-2 text-xs text-slate-600">
              <p>以下の実行履歴を削除しますか？この操作は取り消せません。</p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">{actionToDelete.actionTitle}</div>
                <div className="text-slate-500">
                  状態:{' '}
                  {actionToDelete.status === 'failed'
                    ? '実行失敗'
                    : actionToDelete.status === 'approved'
                      ? '実行成功'
                      : actionToDelete.status === 'rejected'
                        ? '却下済み'
                        : '確認待ち'}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setActionToDelete(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeleteSingleAction()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer disabled:opacity-50"
              >
                {deleting ? '削除中...' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Delete Confirmation Modal */}
      {batchDeleteMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {batchDeleteMode === 'selected'
                  ? '選択した実行履歴の削除'
                  : batchDeleteMode === 'failed'
                    ? '失敗履歴の一括削除'
                    : batchDeleteMode === 'history'
                      ? '実行履歴の一括削除'
                      : batchDeleteMode === 'rejected'
                        ? '却下履歴の一括削除'
                        : '確認待ち項目の一括削除'}
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {batchDeleteMode === 'selected' && `選択中の外部AI実行履歴（全${selectedActionIds.length}件）を削除します。`}
              {batchDeleteMode === 'failed' && `実行失敗の履歴（全${failedCount}件）を一括削除します。`}
              {batchDeleteMode === 'history' && `表示中の実行履歴（成功・失敗 全${historyCount}件）を一括削除します。`}
              {batchDeleteMode === 'rejected' && `却下済みの履歴（全${rejectedCount}件）を一括削除します。`}
              {batchDeleteMode === 'pending' && `確認待ちの項目（全${deletableFilteredActions.length}件）を一括削除します。`}
              <br />
              この操作は取り消せません。実行しますか？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setBatchDeleteMode(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmBatchDeleteActions()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs cursor-pointer disabled:opacity-50"
              >
                {deleting ? '削除中...' : '削除を実行'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
