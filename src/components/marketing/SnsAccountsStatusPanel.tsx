import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import type { MarketingAsset } from '../../services/marketingAssetService';
import {
  countSavedAssetsByPlatform,
  createEmptySnsAccount,
  isSafeExternalHttpUrl,
  isSnsAccountConfigured,
  normalizeSnsUrl,
  SNS_PLATFORM_LABELS,
  SNS_STATUS_LABELS,
  type SnsAccountProfile,
  type SnsAccountStatus,
  type SnsPlatformId,
} from '../../utils/snsAccountsRegistry';

interface SnsAccountsStatusPanelProps {
  accounts: SnsAccountProfile[];
  assets: MarketingAsset[];
  loading?: boolean;
  onSaveAccounts: (updated: SnsAccountProfile[]) => Promise<{ ok: boolean; error?: string }>;
  onUseForSnsPost?: (account: SnsAccountProfile) => void;
  onUseForHpArticle?: (account: SnsAccountProfile) => void;
  variant?: 'studio' | 'links_hub';
}

export const SnsAccountsStatusPanel: React.FC<SnsAccountsStatusPanelProps> = ({
  accounts,
  assets,
  loading = false,
  onSaveAccounts,
  onUseForSnsPost,
  onUseForHpArticle,
  variant = 'studio',
}) => {
  const [expanded, setExpanded] = useState<boolean>(variant === 'studio');
  const [filterMode, setFilterMode] = useState<'configured' | 'all'>(() =>
    accounts.some((a) => isSnsAccountConfigured(a)) ? 'configured' : 'all'
  );
  const [editingAccount, setEditingAccount] = useState<SnsAccountProfile | null>(null);
  const [isNewAccount, setIsNewAccount] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  const assetCounts = useMemo(() => countSavedAssetsByPlatform(assets), [assets]);

  const configuredAccounts = useMemo(
    () => accounts.filter((a) => isSnsAccountConfigured(a)),
    [accounts]
  );

  const visibleAccounts = useMemo(() => {
    if (filterMode === 'configured' && configuredAccounts.length > 0) {
      return configuredAccounts;
    }
    return accounts;
  }, [accounts, configuredAccounts, filterMode]);

  const activeCount = useMemo(
    () => accounts.filter((a) => a.status === 'active').length,
    [accounts]
  );

  const registeredUrlCount = useMemo(
    () => accounts.filter((a) => Boolean(a.url.trim())).length,
    [accounts]
  );

  const totalSavedStocks = useMemo(
    () => Object.values(assetCounts).reduce((sum, entry) => sum + entry.count, 0),
    [assetCounts]
  );

  const openEditor = (account: SnsAccountProfile, isNew = false) => {
    setEditingAccount({ ...account });
    setIsNewAccount(isNew);
    setStatusNotice(null);
  };

  const handleAddAccount = () => {
    openEditor(createEmptySnsAccount('other'), true);
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount) return;

    const rawUrl = editingAccount.url.trim();
    const normalizedUrl = rawUrl ? normalizeSnsUrl(rawUrl) : '';
    if (rawUrl && !normalizedUrl) {
      setStatusNotice({ type: 'error', text: '有効なURL（https://...）を入力してください。' });
      return;
    }

    const rawLatestUrl = editingAccount.latestPostUrl.trim();
    const normalizedLatestUrl = rawLatestUrl ? normalizeSnsUrl(rawLatestUrl) : '';
    if (rawLatestUrl && !normalizedLatestUrl) {
      setStatusNotice({ type: 'error', text: '直近投稿URLが正しい形式（https://...）ではありません。' });
      return;
    }

    setSaving(true);
    const nextItem: SnsAccountProfile = {
      ...editingAccount,
      label: editingAccount.label.trim() || SNS_PLATFORM_LABELS[editingAccount.platform] || 'SNS',
      accountName: editingAccount.accountName.trim(),
      url: normalizedUrl,
      latestPostUrl: normalizedLatestUrl,
      status: normalizedUrl && editingAccount.status === 'preparing' ? 'active' : editingAccount.status,
      updatedAt: new Date().toISOString(),
    };

    const nextList = isNewAccount
      ? [...accounts, nextItem]
      : accounts.map((a) => (a.id === nextItem.id ? nextItem : a));

    const res = await onSaveAccounts(nextList);
    setSaving(false);

    if (!res.ok) {
      setStatusNotice({
        type: 'error',
        text: `保存時に同期エラーが発生しました（端末には一時保存済み）: ${res.error || ''}`,
      });
      return;
    }

    setEditingAccount(null);
    setIsNewAccount(false);
    setFilterMode('configured');
    setStatusNotice({
      type: 'success',
      text: `「${nextItem.label}」の状況・材料メモを保存しました。記事やSNS投稿作成の材料としても参照されます。`,
    });
    setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleDeleteAccount = async (id: string, label: string) => {
    const nextList = accounts.filter((a) => a.id !== id);
    const res = await onSaveAccounts(nextList);
    if (res.ok) {
      setEditingAccount(null);
      setStatusNotice({ type: 'info', text: `「${label}」を一覧から削除しました。` });
    }
  };

  const handleFetchSnapshot = async (account: SnsAccountProfile) => {
    const targetUrl = normalizeSnsUrl(account.url);
    if (!targetUrl) {
      setStatusNotice({ type: 'error', text: '先にアカウントのURLを登録してください。' });
      return;
    }

    setFetchingId(account.id);
    setStatusNotice(null);

    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-sns-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: targetUrl, platform: account.platform }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || '情報の取得に失敗しました。');
      }

      if (!data.supported) {
        setStatusNotice({
          type: 'info',
          text: data.reason || 'このSNSは自動取得に対応していないため、手動メモ欄をご活用ください。',
        });
        return;
      }

      const nextList = accounts.map((a) =>
        a.id === account.id
          ? {
              ...a,
              fetchedTitle: data.title || a.fetchedTitle,
              fetchedSummary: data.summary || a.fetchedSummary,
              fetchedAt: data.fetchedAt || new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
          : a
      );

      await onSaveAccounts(nextList);
      if (editingAccount?.id === account.id) {
        setEditingAccount((prev) =>
          prev
            ? {
                ...prev,
                fetchedTitle: data.title || prev.fetchedTitle,
                fetchedSummary: data.summary || prev.fetchedSummary,
                fetchedAt: data.fetchedAt || new Date().toISOString(),
              }
            : null
        );
      }

      setStatusNotice({
        type: 'success',
        text: `「${account.label}」の公開情報を更新しました。そのまま記事・投稿作成の材料に使えます。`,
      });
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: any) {
      setStatusNotice({
        type: 'error',
        text: err?.message || '公開情報の取得に失敗しました。',
      });
    } finally {
      setFetchingId(null);
    }
  };

  const handleCopyUrl = (id: string, url: string) => {
    if (!url) return;
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white">
      {/* ヘッダーバー（常時視認） */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold text-slate-900">
              {variant === 'links_hub'
                ? '発信SNSアカウントURL・現在状況（コンテンツ作成タブと共有）'
                : '登録SNSアカウント状況・発信ナレッジ'}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span>登録URL {registeredUrlCount}件</span>
              <span aria-hidden="true">·</span>
              <span>運用中 {activeCount}件</span>
              <span aria-hidden="true">·</span>
              <span>OS保存ストック {totalSavedStocks}件</span>
            </div>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            各SNSのURLと現在の反応メモ・テーマを登録すると、1クリック確認と同時にHP記事・SNS投稿のAI材料として自動活用されます。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('configured')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                filterMode === 'configured'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              登録済み ({configuredAccounts.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                filterMode === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              すべて ({accounts.length})
            </button>
          </div>

          <button
            type="button"
            onClick={handleAddAccount}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>SNS追加</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{expanded ? '折りたたむ' : '一覧を開く'}</span>
          </button>
        </div>
      </div>

      {/* 折りたたみ時のコンパクト常時サマリー行 */}
      {!expanded && (
        <div className="border-t border-slate-100 px-4 py-2.5 sm:px-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {configuredAccounts.length === 0 ? (
            <div className="flex items-center justify-between w-full gap-3 text-slate-500">
              <span>まだSNSのURLが登録されていません。運用中のSNSを登録するとここからすぐ開けます。</span>
              <button
                type="button"
                onClick={() => {
                  setExpanded(true);
                  setFilterMode('all');
                }}
                className="text-purple-700 font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                SNSを登録する
              </button>
            </div>
          ) : (
            configuredAccounts.map((acc) => {
              const osCount = assetCounts[acc.platform]?.count || 0;
              return (
                <div key={acc.id} className="inline-flex items-center gap-2 text-slate-700">
                  <span className="font-semibold text-slate-900">{acc.label}</span>
                  <span className="text-slate-500 tabular-nums">
                    {SNS_STATUS_LABELS[acc.status]}
                    {acc.followerCount ? ` · ${acc.followerCount}` : ''}
                    {osCount > 0 ? ` · 保存${osCount}` : ''}
                  </span>
                  {isSafeExternalHttpUrl(acc.url) && (
                    <a
                      href={acc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-purple-700 hover:text-purple-900 inline-flex items-center gap-0.5 font-medium whitespace-nowrap"
                    >
                      <span>開く</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ステータス通知 */}
      {statusNotice && (
        <div
          className={`mx-4 mb-3 sm:mx-5 rounded-lg border px-3 py-2 text-xs flex items-start justify-between gap-2 ${
            statusNotice.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : statusNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <span className="leading-relaxed">{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-slate-400 hover:text-slate-600 shrink-0 cursor-pointer"
            aria-label="閉じる"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 展開時の詳細テーブル・リスト */}
      {expanded && (
        <div className="border-t border-slate-100">
          {loading ? (
            <div className="p-4 sm:px-5 space-y-2">
              <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
              <div className="h-10 rounded-lg bg-slate-100 animate-pulse" />
            </div>
          ) : visibleAccounts.length === 0 ? (
            <div className="px-4 py-6 sm:px-5 text-center space-y-2">
              <p className="text-xs text-slate-600">
                登録済みのSNSアカウントがまだありません。運用中の媒体を選んでURLを登録してください。
              </p>
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
              >
                全SNSの登録リストを表示
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleAccounts.map((acc) => {
                const stock = assetCounts[acc.platform];
                const hasUrl = isSafeExternalHttpUrl(acc.url);
                const statusColor =
                  acc.status === 'active'
                    ? 'text-emerald-700'
                    : acc.status === 'paused'
                    ? 'text-amber-700'
                    : 'text-slate-500';
                const memoPreview =
                  acc.recentInsightsMemo.trim() ||
                  acc.themeDirection.trim() ||
                  acc.fetchedSummary?.trim() ||
                  '';

                return (
                  <div
                    key={acc.id}
                    className="px-4 py-3 sm:px-5 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                  >
                    {/* 左: 媒体名・メタ情報・URL・メモ要約 */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-900">
                          {acc.label}
                          {acc.accountName ? ` (${acc.accountName})` : ''}
                        </span>
                        <span className={`text-xs font-medium ${statusColor}`}>
                          {SNS_STATUS_LABELS[acc.status]}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                          {acc.followerCount && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>登録者/フォロワー {acc.followerCount}</span>
                            </>
                          )}
                          {acc.postingCadence && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{acc.postingCadence}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>OS保存 {stock?.count || 0}件</span>
                          {acc.lastPostedAt && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>最終投稿 {acc.lastPostedAt}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {hasUrl ? (
                          <span className="font-mono text-slate-600 truncate max-w-md">{acc.url}</span>
                        ) : (
                          <span className="text-slate-400">URL未登録（「URL・状況編集」から設定できます）</span>
                        )}
                      </div>

                      {memoPreview && (
                        <p className="text-xs text-slate-600 line-clamp-1">
                          材料メモ: {memoPreview.replace(/\s+/g, ' ')}
                        </p>
                      )}
                    </div>

                    {/* 右: 実用アクションボタン（1行・折り返しなし） */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {hasUrl && (
                        <>
                          <a
                            href={acc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition whitespace-nowrap shrink-0"
                            title="登録したSNSページを新しいタブで開く"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                            <span>開く</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => handleCopyUrl(acc.id, acc.url)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition cursor-pointer whitespace-nowrap shrink-0"
                            title="アカウントURLをコピー"
                          >
                            {copiedId === acc.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 text-slate-400" />
                            )}
                            <span>{copiedId === acc.id ? '済' : 'URL'}</span>
                          </button>

                          {variant === 'studio' && (
                            <button
                              type="button"
                              disabled={fetchingId === acc.id}
                              onClick={() => void handleFetchSnapshot(acc)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                              title="YouTube / note / 公開ページの最新状況を取得"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 text-slate-500 ${
                                  fetchingId === acc.id ? 'animate-spin' : ''
                                }`}
                              />
                              <span>{fetchingId === acc.id ? '確認中' : '公開情報更新'}</span>
                            </button>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditor(acc, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5 text-slate-500" />
                        <span>{hasUrl ? '状況・材料編集' : 'URLを登録'}</span>
                      </button>

                      {variant === 'studio' && onUseForSnsPost && isSnsAccountConfigured(acc) && (
                        <button
                          type="button"
                          onClick={() => onUseForSnsPost(acc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2.5 py-1.5 text-xs font-semibold text-purple-800 transition cursor-pointer whitespace-nowrap shrink-0"
                          title="このSNSの方針・メモを材料にして次の投稿案を作成"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>投稿作成</span>
                        </button>
                      )}

                      {variant === 'studio' && onUseForHpArticle && isSnsAccountConfigured(acc) && (
                        <button
                          type="button"
                          onClick={() => onUseForHpArticle(acc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition cursor-pointer whitespace-nowrap shrink-0"
                          title="このSNSのメモ・最新状況をHP長文記事の材料として送る"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          <span>HP記事の材料へ</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 編集・登録モーダル */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  {isNewAccount ? 'SNSアカウントを新規追加' : `${editingAccount.label} のURL・現在状況・材料メモ`}
                </h4>
                <p className="mt-0.5 text-xs text-slate-500">
                  登録したURL・運用テーマ・直近の反応メモは、HP記事やSNS投稿をAIで作る際の参照材料として使えます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="閉じる"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">媒体種別</label>
                  <select
                    value={editingAccount.platform}
                    onChange={(e) => {
                      const nextPlatform = e.target.value as SnsPlatformId;
                      setEditingAccount((prev) =>
                        prev
                          ? {
                              ...prev,
                              platform: nextPlatform,
                              label:
                                isNewAccount || prev.label === SNS_PLATFORM_LABELS[prev.platform]
                                  ? SNS_PLATFORM_LABELS[nextPlatform]
                                  : prev.label,
                            }
                          : null
                      );
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                  >
                    {(Object.keys(SNS_PLATFORM_LABELS) as SnsPlatformId[]).map((pid) => (
                      <option key={pid} value={pid}>
                        {SNS_PLATFORM_LABELS[pid]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">表示名・ラベル</label>
                  <input
                    type="text"
                    required
                    value={editingAccount.label}
                    onChange={(e) =>
                      setEditingAccount((prev) => (prev ? { ...prev, label: e.target.value } : null))
                    }
                    placeholder="例: Threads（代表アカウント）"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">運用状態</label>
                  <select
                    value={editingAccount.status}
                    onChange={(e) =>
                      setEditingAccount((prev) =>
                        prev ? { ...prev, status: e.target.value as SnsAccountStatus } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                  >
                    <option value="active">運用中</option>
                    <option value="preparing">準備中</option>
                    <option value="paused">休止中</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">アカウントURL（プロフィール・チャンネルURL）</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={editingAccount.url}
                      onChange={(e) =>
                        setEditingAccount((prev) => (prev ? { ...prev, url: e.target.value } : null))
                      }
                      placeholder="https://www.threads.net/@your_account"
                      className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-purple-500 focus:outline-none"
                    />
                    {normalizeSnsUrl(editingAccount.url) && (
                      <button
                        type="button"
                        disabled={fetchingId === editingAccount.id}
                        onClick={() => void handleFetchSnapshot(editingAccount)}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                        title="YouTube・note・公開URLなら最新情報を取得します"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${fetchingId === editingAccount.id ? 'animate-spin' : ''}`}
                        />
                        <span>取得</span>
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">アカウント名 / ID（任意）</label>
                  <input
                    type="text"
                    value={editingAccount.accountName}
                    onChange={(e) =>
                      setEditingAccount((prev) => (prev ? { ...prev, accountName: e.target.value } : null))
                    }
                    placeholder="例: @mst_corp / 有限会社MST公式"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">現在のフォロワー・登録者数</label>
                  <input
                    type="text"
                    value={editingAccount.followerCount}
                    onChange={(e) =>
                      setEditingAccount((prev) => (prev ? { ...prev, followerCount: e.target.value } : null))
                    }
                    placeholder="例: 1,240"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">目標・投稿頻度</label>
                  <input
                    type="text"
                    value={editingAccount.postingCadence}
                    onChange={(e) =>
                      setEditingAccount((prev) => (prev ? { ...prev, postingCadence: e.target.value } : null))
                    }
                    placeholder="例: 週2〜3回"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">最終投稿日</label>
                  <input
                    type="date"
                    value={editingAccount.lastPostedAt}
                    onChange={(e) =>
                      setEditingAccount((prev) => (prev ? { ...prev, lastPostedAt: e.target.value } : null))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900 focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">直近・注目の投稿URL（任意）</label>
                <input
                  type="text"
                  value={editingAccount.latestPostUrl}
                  onChange={(e) =>
                    setEditingAccount((prev) => (prev ? { ...prev, latestPostUrl: e.target.value } : null))
                  }
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-purple-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  このSNSの発信テーマ・トーン（記事・SNS作成時のAI材料になります）
                </label>
                <textarea
                  rows={2}
                  value={editingAccount.themeDirection}
                  onChange={(e) =>
                    setEditingAccount((prev) => (prev ? { ...prev, themeDirection: e.target.value } : null))
                  }
                  placeholder="例: 中小企業社長向けに「現場から抜けるための仕組み化」を実例ベース・飾らない言葉で発信"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="font-semibold text-slate-700">
                    直近の投稿内容・反応メモ・現場の気づき（HP記事や投稿作成の一次情報材料）
                  </label>
                  {editingAccount.fetchedSummary && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingAccount((prev) =>
                          prev
                            ? {
                                ...prev,
                                recentInsightsMemo: [prev.recentInsightsMemo.trim(), prev.fetchedSummary]
                                  .filter(Boolean)
                                  .join('\n\n'),
                              }
                            : null
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer"
                    >
                      <FileText className="h-3 w-3" />
                      <span>取得した公開情報をメモに追記</span>
                    </button>
                  )}
                </div>
                <textarea
                  rows={4}
                  value={editingAccount.recentInsightsMemo}
                  onChange={(e) =>
                    setEditingAccount((prev) => (prev ? { ...prev, recentInsightsMemo: e.target.value } : null))
                  }
                  placeholder="例: 先週の「会議を減らすルール3選」の投稿が保存数・相談反応が良かった。特に「議事録の型」への質問が多いのでHP記事でも深掘りしたい。"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                />
              </div>

              {editingAccount.fetchedSummary && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">取得済みの公開情報スナップショット</span>
                    {editingAccount.fetchedAt && (
                      <span className="tabular-nums">
                        取得: {new Date(editingAccount.fetchedAt).toLocaleString('ja-JP')}
                      </span>
                    )}
                  </div>
                  <pre className="whitespace-pre-wrap text-[11px] text-slate-700 font-sans leading-relaxed max-h-36 overflow-y-auto">
                    {editingAccount.fetchedSummary}
                  </pre>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <div>
                  {!isNewAccount && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteAccount(editingAccount.id, editingAccount.label)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>削除</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingAccount(null)}
                    className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{saving ? '保存中…' : '保存する'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
