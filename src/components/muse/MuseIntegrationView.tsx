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
  X,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { formatHumanError } from '../../utils/humanErrorMessage';
import { readUrlSubTab, writeUrlSubTab } from '../../utils/workspaceRoutePersistence';
import { ListSkeleton } from '../common/LoadingSkeleton';

export interface MuseIntegrationViewProps {
  onKnowledgeOrRuleApplied?: (actionType: string) => void;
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
  articleId?: string | null;
  articleStatus?: string | null;
  executionIssue?: string;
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
  onKnowledgeOrRuleApplied,
}) => {
  const [status, setStatus] = useState<MuseStatusData | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [keysState, setKeysState] = useState<MuseKeysState | null>(null);
  const [actions, setActions] = useState<MuseActionItem[]>([]);
  const [articles, setArticles] = useState<MuseArticleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'approvals' | 'articles' | 'api_keys' | 'endpoints'>(() =>
    readUrlSubTab('museTab', ['approvals', 'articles', 'api_keys', 'endpoints'] as const, 'approvals'),
  );
  useEffect(() => {
    writeUrlSubTab('museTab', activeSubTab);
  }, [activeSubTab]);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'failed' | 'rejected'>('pending');
  const [expandedActionIds, setExpandedActionIds] = useState<Set<string>>(() => new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string; technicalDetail?: string; url?: string } | null>(null);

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

  const { pendingCount, approvedCount, failedCount, rejectedCount, filteredActions } = useMemo(() => {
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
      if (a.status === statusFilter) filtered.push(a);
    }
    return {
      pendingCount: pending,
      approvedCount: approved,
      failedCount: failed,
      rejectedCount: rejected,
      filteredActions: filtered,
    };
  }, [actions, statusFilter]);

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

  const handlePublishArticle = async (article: MuseArticleItem) => {
    setProcessingId(article.id);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/muse/articles/${encodeURIComponent(article.id)}/publish`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || '記事の公開処理に失敗しました。');
      }
      setNotice({
        type: 'success',
        text: `記事「${article.title}」を公式HPへ公開しました${data?.deployTriggered ? '（公式HPへの更新反映を送信済み）' : ''}。`,
        url: data?.publishedUrl ? String(data.publishedUrl) : undefined,
      });
      await loadAll();
      onKnowledgeOrRuleApplied?.('article_publish');
    } catch (err: any) {
      setNotice({
        type: 'error',
        text: err?.message || '記事の公開処理に失敗しました。',
      });
    } finally {
      setProcessingId(null);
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

  return (
    <div className="space-y-5">
      {/* Header & Connection Status */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PlugZap className="h-5 w-5 text-purple-600 shrink-0" />
            <div>
              <h1 className="text-lg font-bold text-slate-900">Muse連携承認</h1>
              <p className="text-xs text-slate-500">
                Museから送信された公式HP記事の下書き・ナレッジ提案を確認し、承認で即時公開・反映します。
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
                  <>
                    <span>{formatHumanError(statusError, '連携先の状態を取得できませんでした。').summary}</span>
                    <details className="mt-1 text-[10px] text-rose-700">
                      <summary className="cursor-pointer font-medium">技術詳細を見る</summary>
                      <span className="mt-1 block font-mono break-all">{statusError}</span>
                    </details>
                  </>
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

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Clock className="h-4 w-4 text-amber-600" />
              <span>承認待ちリクエスト</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
              {loading && actions.length === 0 ? '確認中…' : `${pendingCount} 件`}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              承認するとHP記事のステータスが「公開」に切り替わります
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Globe className="h-4 w-4 text-purple-600" />
              <span>Muse経由のHP記事</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
              {loading && articles.length === 0
                ? '確認中…'
                : `公開 ${articles.filter((a) => a.status === '公開').length} 件 / 下書き ${articles.filter((a) => a.status !== '公開').length} 件`}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              自社メディア運用画面とも自動同期されます
            </p>
          </div>
        </div>
      </div>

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
            {notice.technicalDetail && (
              <details className="text-[11px] opacity-85">
                <summary className="cursor-pointer">技術詳細を見る</summary>
                <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10px]">
                  {notice.technicalDetail}
                </pre>
              </details>
            )}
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveSubTab('approvals')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer tabular-nums ${
              activeSubTab === 'approvals'
                ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            承認待ち一覧
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('articles')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer tabular-nums ${
              activeSubTab === 'articles'
                ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Muse記事一覧
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('api_keys')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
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
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'endpoints'
                ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            接続情報・詳細
          </button>
        </div>

        {activeSubTab === 'approvals' && (
          <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="Muse承認ステータス">
            {(
              [
                ['pending', '承認待ち'],
                ['approved', '実行済み'],
                ['failed', '失敗'],
                ['rejected', '却下'],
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
        )}
      </div>

      {/* Tab 1: Approval Queue */}
      {activeSubTab === 'approvals' && (
        <div className="space-y-3">
          {loading && actions.length === 0 ? (
            <ListSkeleton rows={3} />
          ) : filteredActions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-400 shrink-0" />
              <span>
                {statusFilter === 'pending' && '承認待ちのリクエストはまだありません。'}
                {statusFilter === 'approved' && '実行済みのリクエストはまだありません。'}
                {statusFilter === 'failed' && '失敗したリクエストはありません。'}
                {statusFilter === 'rejected' && '却下したリクエストはまだありません。'}
              </span>
            </div>
          ) : (
            filteredActions.map((item) => {
              const isBusy = processingId === item.id;
              const isExpanded = expandedActionIds.has(item.id);
              const whoTarget =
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
                  className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          <Clock className="h-3 w-3" /> 承認待ち
                        </span>
                      )}
                      {item.status === 'approved' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> 実行済み
                        </span>
                      )}
                      {item.status === 'failed' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <AlertTriangle className="h-3 w-3" /> 失敗
                        </span>
                      )}
                      {item.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          <XCircle className="h-3 w-3" /> 却下
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">申請元: {item.requestedBy}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      申請: {new Date(item.createdAt).toLocaleString('ja-JP')}
                    </div>
                  </div>

                  {/* Top Summary: 何を・誰に・いつ実行するか */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">何を</span>
                      <span className="font-bold text-slate-900 break-words">{item.actionTitle}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">誰に・対象</span>
                      <span className="font-semibold text-slate-800 break-words">{whoTarget}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-[11px] font-semibold text-slate-500 block">いつ実行するか</span>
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
                                <span className="text-[11px] text-slate-400 block">記事URL名 / キーワード</span>
                                <span className="font-mono text-[11px] text-slate-800">
                                  {item.draftSummary.slug || '-'}
                                </span>
                                {item.draftSummary.keyword && (
                                  <span className="block text-[11px] text-slate-600 mt-0.5">
                                    {item.draftSummary.keyword}
                                  </span>
                                )}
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

                  {item.executionIssue && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">{item.executionIssue}</div>
                  )}

                  {item.status === 'pending' || (item.status === 'failed' && item.actionType === 'article_publish' && item.articleStatus === '下書き') ? (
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
                              : item.status === 'failed'
                                ? '公開を再試行'
                                : item.actionType === 'article_publish'
                                  ? '承認して公式HPに公開'
                                  : '承認して反映'}
                          </span>
                        </button>
                        {item.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReject(item)}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>却下</span>
                          </button>
                        )}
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

      {/* Tab 2: Muse Articles List */}
      {activeSubTab === 'articles' && (
        <div className="space-y-3">
          {loading && articles.length === 0 ? (
            <ListSkeleton rows={3} />
          ) : articles.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-2">
              <FileText className="h-8 w-8 text-slate-400 mx-auto" />
              <h3 className="text-sm font-bold text-slate-800">Muse経由で登録された記事はまだありません</h3>
            </div>
          ) : (
            articles.map((art) => {
              const isPublished = art.status === '公開';
              const isBusy = processingId === art.id;
              return (
                <div
                  key={art.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                          isPublished
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {isPublished ? '公開中' : '下書き'}
                      </span>
                      <span className="text-sm font-bold text-slate-900 truncate">{art.title}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                      <span>カテゴリ: {art.category || '未設定'}</span>
                      <span>記事URL名: {art.slug || '-'}</span>
                      {art.keyword && <span>キーワード: {art.keyword}</span>}
                    </div>
                    {art.publishedUrl && (
                      <a
                        href={art.publishedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-purple-700 hover:underline"
                      >
                        <span>{art.publishedUrl}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <div className="shrink-0">
                    {!isPublished && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePublishArticle(art)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white transition cursor-pointer disabled:opacity-50"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>{isBusy ? '公開中...' : '公式HPに公開'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 3: API Key Management (Read / Write) */}
      {activeSubTab === 'api_keys' && (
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
                下書きとナレッジ提案の送信を受け付け、このOS画面での承認後に公式HPへ公開・反映されます。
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
            「連携キー管理」タブで読み取り用・書き込み用のキーを発行し、外部のMuse連携設定に登録して利用します（書き込み操作はすべてOS側の承認後に反映されます）。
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
    </div>
  );
};
