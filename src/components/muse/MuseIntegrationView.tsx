import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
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

export interface MuseIntegrationViewProps {
  onKnowledgeOrRuleApplied?: (actionType: string) => void;
}

interface MuseEndpointDoc {
  method: string;
  path: string;
  description: string;
}

interface MuseStatusData {
  enabled: boolean;
  mode: string;
  dbConnected: boolean;
  authHeaders: string[];
  endpoints: MuseEndpointDoc[];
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

export const MuseIntegrationView: React.FC<MuseIntegrationViewProps> = ({
  onKnowledgeOrRuleApplied,
}) => {
  const [status, setStatus] = useState<MuseStatusData | null>(null);
  const [actions, setActions] = useState<MuseActionItem[]>([]);
  const [articles, setArticles] = useState<MuseArticleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'approvals' | 'articles' | 'endpoints'>('approvals');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all' | 'approved' | 'rejected'>('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string; url?: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders().catch(() => ({} as Record<string, string>));
      const [statusRes, actionsRes] = await Promise.all([
        fetch('/api/muse/status'),
        fetch('/api/muse/actions', { headers }),
      ]);

      const statusData = await statusRes.json().catch(() => ({}));
      setStatus({
        enabled: Boolean(statusData?.enabled),
        mode: String(statusData?.mode || 'standby'),
        dbConnected: Boolean(statusData?.dbConnected),
        authHeaders: Array.isArray(statusData?.authHeaders)
          ? statusData.authHeaders
          : ['X-Muse-Api-Key', 'Authorization: Bearer <token>'],
        endpoints: Array.isArray(statusData?.endpoints) ? statusData.endpoints : [],
      });

      if (actionsRes.ok) {
        const actionsData = await actionsRes.json().catch(() => ({}));
        setActions(Array.isArray(actionsData?.actions) ? actionsData.actions : []);
        setArticles(Array.isArray(actionsData?.articles) ? actionsData.articles : []);
      }
    } catch {
      setStatus({
        enabled: false,
        mode: 'standby',
        dbConnected: false,
        authHeaders: ['X-Muse-Api-Key', 'Authorization: Bearer <token>'],
        endpoints: [],
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const pendingCount = useMemo(
    () => actions.filter((a) => a.status === 'pending').length,
    [actions],
  );

  const filteredActions = useMemo(() => {
    if (statusFilter === 'all') return actions;
    return actions.filter((a) => a.status === statusFilter);
  }, [actions, statusFilter]);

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
            ? `記事を承認し公式HPへ公開しました${data?.deployTriggered ? '（Vercel再デプロイ送信済み）' : ''}。`
            : `「${item.actionTitle}」を承認し反映しました。`,
        url: publishedUrl,
      });
      await loadAll();
      onKnowledgeOrRuleApplied?.(actionType);
    } catch (err: any) {
      setNotice({
        type: 'error',
        text: err?.message || '承認処理に失敗しました。',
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
      setNotice({
        type: 'error',
        text: err?.message || '却下処理に失敗しました。',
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
        text: `記事「${article.title}」を公式HPへ公開しました${data?.deployTriggered ? '（Vercel再デプロイ送信済み）' : ''}。`,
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

  return (
    <div className="space-y-5">
      {/* Header & Connection Status */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PlugZap className="h-5 w-5 text-purple-600 shrink-0" />
            <div>
              <h1 className="text-lg font-bold text-slate-900">Muse連携API・承認</h1>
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
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              {status?.enabled ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-amber-600" />
              )}
              <span>APIキー接続状態</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900">
              {loading ? '確認中…' : status?.enabled ? '接続有効（トークン設定済）' : '待機中（未設定・保護中）'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              環境変数 <code className="font-mono">MUSE_API_TOKEN</code> / <code className="font-mono">MUSE_WEBHOOK_SECRET</code> で保護
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Clock className="h-4 w-4 text-amber-600" />
              <span>承認待ちリクエスト</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900">{pendingCount} 件</p>
            <p className="mt-1 text-[11px] text-slate-500">
              承認するとHP記事のステータスが「公開」に切り替わります
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Globe className="h-4 w-4 text-purple-600" />
              <span>Muse経由のHP記事</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900">
              公開 {articles.filter((a) => a.status === '公開').length} 件 / 下書き {articles.filter((a) => a.status !== '公開').length} 件
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              自社メディア運用画面とも自動同期されます
            </p>
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span className="font-semibold">{notice.text}</span>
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
        </div>
      )}

      {/* Sub Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveSubTab('approvals')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'approvals'
                ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            承認キュー ({pendingCount}件待ち)
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('articles')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'articles'
                ? 'bg-white text-purple-700 shadow-2xs border border-purple-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Muse記事一覧 ({articles.length})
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
            API仕様・接続情報
          </button>
        </div>

        {activeSubTab === 'approvals' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['pending', `承認待ち (${pendingCount})`],
                ['all', `すべて (${actions.length})`],
                ['approved', '承認済み'],
                ['rejected', '却下'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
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
          {filteredActions.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-2">
              <ShieldCheck className="h-8 w-8 text-slate-400 mx-auto" />
              <h3 className="text-sm font-bold text-slate-800">表示できるMuse承認リクエストはありません</h3>
              <p className="text-xs text-slate-500">
                Museから <code className="font-mono">POST /api/muse/drafts/article</code> 等で下書きが送信されると、ここに承認待ちとして表示されます。
              </p>
            </div>
          ) : (
            filteredActions.map((item) => {
              const isBusy = processingId === item.id;
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          <Clock className="h-3 w-3" /> 承認待ち
                        </span>
                      )}
                      {item.status === 'approved' && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> 承認・反映済み
                        </span>
                      )}
                      {item.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <XCircle className="h-3 w-3" /> 却下
                        </span>
                      )}
                      <span className="text-sm font-bold text-slate-900">{item.actionTitle}</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {item.requestedBy} ・ {new Date(item.createdAt).toLocaleString('ja-JP')}
                    </div>
                  </div>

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
                        <span className="text-[11px] text-slate-400 block">スラッグ / キーワード</span>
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
                        <span>下書きプレビュー: {item.reviewArtifact.title}</span>
                      </div>
                      <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {item.reviewArtifact.content}
                      </div>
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
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white shadow-2xs transition cursor-pointer disabled:opacity-50"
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
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 transition cursor-pointer disabled:opacity-50"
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

      {/* Tab 2: Muse Articles List */}
      {activeSubTab === 'articles' && (
        <div className="space-y-3">
          {articles.length === 0 ? (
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
                      <span className="font-mono">slug: {art.slug || '-'}</span>
                      {art.keyword && <span>KW: {art.keyword}</span>}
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

      {/* Tab 3: API Spec & Auth Info */}
      {activeSubTab === 'endpoints' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-purple-600" />
            <span>Muse外部連携エンドポイント・認証方式</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            認証は <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">X-Muse-Api-Key: &lt;TOKEN&gt;</code> または{' '}
            <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">Authorization: Bearer &lt;TOKEN&gt;</code> のいずれかを受け付けます（サーバー環境変数{' '}
            <code className="font-mono">MUSE_API_TOKEN</code> / <code className="font-mono">MUSE_WEBHOOK_SECRET</code> と照合）。
          </p>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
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
      )}
    </div>
  );
};
