import React, { useMemo, useState } from 'react';
import {
  Share2,
  Plus,
  ExternalLink,
  RefreshCw,
  Pencil,
  Trash2,
  Sparkles,
  FileText,
  X,
  Check,
  AlertTriangle,
} from 'lucide-react';
import type { MarketingAsset } from '../../services/marketingAssetService';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { OverflowMenu, type OverflowMenuItem } from '../common/OverflowMenu';
import {
  SNS_PLATFORM_LABELS,
  buildDeterministicSnsAccountId,
  canonicalizeSnsUrl,
  dedupeSnsAccounts,
  isAutoFetchableSnsPlatform,
  normalizeSnsUrl,
  resolveLatestPostDisplay,
  safeDecodeDisplayUrl,
  sanitizeSnsPostText,
  type SnsAccountProfile,
  type SnsFetchStatus,
  type SnsPlatformId,
  type SnsRecentPostItem,
} from '../../utils/snsAccountsRegistry';
import { detectSnsPlatformFromUrl } from '../../utils/snsHubSync';

interface SnsAccountsStatusPanelProps {
  accounts: SnsAccountProfile[];
  assets?: MarketingAsset[];
  onSaveAccounts: (updated: SnsAccountProfile[]) => Promise<{ ok: boolean; error?: string }>;
  onUseForSnsPost?: (account: SnsAccountProfile, selectedPost?: SnsRecentPostItem) => void;
  onUseForHpArticle?: (account: SnsAccountProfile, selectedPost?: SnsRecentPostItem) => void;
  variant?: 'links_hub' | 'studio';
}

function formatFetchedTimestamp(iso?: string): string {
  if (!iso) return '未取得';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '未取得';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}`;
}

function resolveFetchStatusMeta(acc: SnsAccountProfile): {
  label: string;
  toneClass: string;
  detail?: string;
} {
  if (acc.lastFetchStatus === 'success') {
    return {
      label: '取得成功',
      toneClass: 'text-emerald-700',
      detail: acc.lastFetchMessage || undefined,
    };
  }
  if (acc.lastFetchStatus === 'partial') {
    return {
      label: '一部取得',
      toneClass: 'text-amber-700',
      detail: acc.lastFetchMessage || 'プロフィールのみ取得（最新投稿は手動補足）',
    };
  }
  if (acc.lastFetchStatus === 'manual_only') {
    return {
      label: '手動管理',
      toneClass: 'text-slate-600',
      detail: acc.lastFetchMessage || '自動取得非対応のためメモ管理',
    };
  }
  if (acc.lastFetchStatus === 'error') {
    return {
      label: '取得エラー',
      toneClass: 'text-rose-700',
      detail: acc.lastFetchMessage || '時間をおいて再取得してください',
    };
  }
  if (acc.lastFetchedAt || acc.fetchedAt) {
    return {
      label: acc.latestPostTitle || acc.fetchedTitle ? '取得済み' : '確認済み',
      toneClass: 'text-slate-700',
      detail: acc.lastFetchMessage || undefined,
    };
  }
  return {
    label: isAutoFetchableSnsPlatform(acc.platform) ? '未取得' : '手動管理',
    toneClass: 'text-slate-400',
    detail: isAutoFetchableSnsPlatform(acc.platform) ? undefined : '編集からメモ登録可',
  };
}

export const SnsAccountsStatusPanel: React.FC<SnsAccountsStatusPanelProps> = ({
  accounts,
  onSaveAccounts,
  onUseForSnsPost,
  onUseForHpArticle,
  variant = 'links_hub',
}) => {
  const [editingAccount, setEditingAccount] = useState<SnsAccountProfile | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [platformInput, setPlatformInput] = useState<SnsPlatformId>('instagram');
  const [accountNameInput, setAccountNameInput] = useState('');
  const [themeInput, setThemeInput] = useState('');
  const [latestTitleInput, setLatestTitleInput] = useState('');
  const [memoInput, setMemoInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<SnsAccountProfile | null>(null);
  const [deleting, setDeleting] = useState(false);

  const uniqueAccounts = useMemo(() => dedupeSnsAccounts(accounts), [accounts]);

  const openCreate = () => {
    setEditingAccount(null);
    setUrlInput('');
    setLabelInput('');
    setPlatformInput('instagram');
    setAccountNameInput('');
    setThemeInput('');
    setLatestTitleInput('');
    setMemoInput('');
    setIsModalOpen(true);
  };

  const openEdit = (acc: SnsAccountProfile) => {
    setEditingAccount(acc);
    setUrlInput(safeDecodeDisplayUrl(acc.url));
    setLabelInput(acc.label);
    setPlatformInput(acc.platform);
    setAccountNameInput(acc.accountName || '');
    setThemeInput(acc.themeDirection || '');
    setLatestTitleInput(sanitizeSnsPostText(acc.latestPostTitle));
    setMemoInput(acc.recentInsightsMemo || '');
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const normUrl = normalizeSnsUrl(urlInput);
    if (!normUrl) return;
    const canonicalNew = canonicalizeSnsUrl(normUrl);
    const detected = detectSnsPlatformFromUrl(normUrl) || platformInput;
    const label = labelInput.trim() || SNS_PLATFORM_LABELS[detected];

    setSaving(true);
    try {
      const matchedExisting =
        editingAccount ||
        uniqueAccounts.find(
          (a) => a.platform === detected && canonicalNew && canonicalizeSnsUrl(a.url) === canonicalNew,
        ) ||
        uniqueAccounts.find((a) => canonicalNew && canonicalizeSnsUrl(a.url) === canonicalNew) ||
        null;

      const deterministicId = buildDeterministicSnsAccountId(detected, canonicalNew || normUrl);
      const nextItem: SnsAccountProfile = {
        ...(matchedExisting || { id: deterministicId }),
        id: matchedExisting?.id || deterministicId,
        platform: detected,
        label,
        url: normUrl,
        accountName: accountNameInput.trim() || undefined,
        themeDirection: themeInput.trim() || undefined,
        latestPostTitle: sanitizeSnsPostText(latestTitleInput) || undefined,
        recentInsightsMemo: memoInput.trim() || undefined,
        status: 'active',
        updatedAt: new Date().toISOString(),
      };

      const nextList = matchedExisting
        ? uniqueAccounts.map((a) => (a.id === matchedExisting.id ? nextItem : a))
        : [...uniqueAccounts, nextItem];
      await onSaveAccounts(dedupeSnsAccounts(nextList));
      setIsModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTarget) return;
    setDeleting(true);
    try {
      const targetCanonical = canonicalizeSnsUrl(confirmDeleteTarget.url);
      const nextList = uniqueAccounts.filter(
        (a) =>
          a.id !== confirmDeleteTarget.id &&
          !(a.platform === confirmDeleteTarget.platform && targetCanonical && canonicalizeSnsUrl(a.url) === targetCanonical),
      );
      await onSaveAccounts(dedupeSnsAccounts(nextList));
      setConfirmDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleRefresh = async (acc: SnsAccountProfile) => {
    const targetUrl = normalizeSnsUrl(acc.url);
    if (!targetUrl) return;
    setRefreshingId(acc.id);
    const nowIso = new Date().toISOString();
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-sns-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ url: targetUrl, platform: acc.platform }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data?.success) {
        const fetchedIso = data.fetchedAt || nowIso;
        const recentPosts = Array.isArray(data.recentPosts) ? data.recentPosts : [];
        const latestPost = data.latestPost || recentPosts[0];
        const cleanTitle = sanitizeSnsPostText(latestPost?.title || data.title || '');
        const cleanSummary = sanitizeSnsPostText(latestPost?.excerpt || data.summary || '');

        let fetchStatus: SnsFetchStatus = 'success';
        let fetchMessage = '最新投稿を取得しました';
        if (data.profileOnly || !data.supported) {
          fetchStatus = isAutoFetchableSnsPlatform(acc.platform) ? 'partial' : 'manual_only';
          fetchMessage = sanitizeSnsPostText(data.reason) || 'ログイン制限等のためプロフィールのみ取得';
        } else if (!latestPost && !cleanTitle) {
          fetchStatus = 'partial';
          fetchMessage = '投稿一覧が空でした（URLを確認してください）';
        }

        const updated = dedupeSnsAccounts(
          uniqueAccounts.map((a) =>
            a.id === acc.id
              ? {
                  ...a,
                  fetchedTitle: sanitizeSnsPostText(data.title) || a.fetchedTitle,
                  fetchedSummary: sanitizeSnsPostText(data.summary) || a.fetchedSummary,
                  fetchedAt: fetchedIso,
                  lastFetchedAt: fetchedIso,
                  lastFetchStatus: fetchStatus,
                  lastFetchMessage: fetchMessage,
                  ...(data.supported && latestPost
                    ? {
                        latestPostTitle: cleanTitle || a.latestPostTitle,
                        latestPostExcerpt: cleanSummary || a.latestPostExcerpt,
                        latestPostDate: latestPost.publishedAt || a.latestPostDate,
                        latestPostUrl: latestPost.url ? normalizeSnsUrl(latestPost.url) || a.latestPostUrl : a.latestPostUrl,
                        lastPostedAt: latestPost.publishedAt || a.lastPostedAt,
                        recentPosts: recentPosts.length > 0 ? recentPosts : a.recentPosts,
                      }
                    : {}),
                  updatedAt: fetchedIso,
                }
              : a,
          ),
        );
        await onSaveAccounts(updated);
      } else {
        const errReason = sanitizeSnsPostText(data?.reason || data?.error) || `通信エラー（${res.status || '失敗'}）`;
        const updated = dedupeSnsAccounts(
          uniqueAccounts.map((a) =>
            a.id === acc.id
              ? {
                  ...a,
                  lastFetchedAt: nowIso,
                  lastFetchStatus: 'error' as SnsFetchStatus,
                  lastFetchMessage: errReason,
                  updatedAt: nowIso,
                }
              : a,
          ),
        );
        await onSaveAccounts(updated);
      }
    } catch {
      const updated = dedupeSnsAccounts(
        uniqueAccounts.map((a) =>
          a.id === acc.id
            ? {
                ...a,
                lastFetchedAt: nowIso,
                lastFetchStatus: 'error' as SnsFetchStatus,
                lastFetchMessage: 'ネットワーク接続エラー',
                updatedAt: nowIso,
              }
            : a,
        ),
      );
      await onSaveAccounts(updated);
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Share2 className="h-5 w-5 text-purple-600" />
            <span>
              {variant === 'studio'
                ? '登録済みSNSアカウント一覧'
                : '発信中のSNSアカウントURL・最新投稿'}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 font-semibold">
              （{uniqueAccounts.length}件）
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            各SNSのURL・最新投稿・取得状況を1行ずつ確認し、SNS投稿やHP記事の素材として活用できます。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 transition cursor-pointer shadow-2xs"
        >
          <Plus className="w-3.5 h-3.5 text-purple-600" />
          <span>SNSアカウントを追加</span>
        </button>
      </div>

      {uniqueAccounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
          まだSNSアカウントが登録されていません。「SNSアカウントを追加」から登録できます。
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 min-w-[200px]">媒体 / URL</th>
                <th className="py-2.5 px-3 min-w-[220px]">最新投稿・メモ</th>
                <th className="py-2.5 px-3 whitespace-nowrap">最終取得日時</th>
                <th className="py-2.5 px-3 min-w-[140px]">再取得結果</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {uniqueAccounts.map((acc) => {
                const latest = resolveLatestPostDisplay(acc);
                const displayUrl = safeDecodeDisplayUrl(acc.url);
                const shortUrl = displayUrl.replace(/^https?:\/\/(www\.)?/i, '');
                const fetchedAtLabel = formatFetchedTimestamp(acc.lastFetchedAt || acc.fetchedAt);
                const statusMeta = resolveFetchStatusMeta(acc);
                const menuItems: OverflowMenuItem[] = [];
                if (onUseForSnsPost) {
                  menuItems.push({
                    id: 'use-sns',
                    label: 'SNS投稿を作成',
                    icon: <Sparkles className="w-3.5 h-3.5 text-purple-600" />,
                    onClick: () => onUseForSnsPost(acc),
                  });
                }
                if (onUseForHpArticle) {
                  menuItems.push({
                    id: 'use-article',
                    label: 'HP記事を作成',
                    icon: <FileText className="w-3.5 h-3.5 text-emerald-600" />,
                    onClick: () => onUseForHpArticle(acc),
                  });
                }

                const platformName = SNS_PLATFORM_LABELS[acc.platform] || acc.platform;
                const cleanSubLabel = (() => {
                  const raw = String(acc.label || '').trim();
                  const stripped = raw
                    .replace(new RegExp(`^${platformName}[（(]([^）)]+)[）)]$`), '$1')
                    .trim();
                  if (
                    !stripped ||
                    stripped === platformName ||
                    stripped === acc.platform ||
                    stripped === 'SNS公式' ||
                    stripped === '公式'
                  ) {
                    if (displayUrl) {
                      try {
                        const parsed = new URL(displayUrl.startsWith('http') ? displayUrl : `https://${displayUrl}`);
                        const seg = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
                        if (seg && !['channel', 'user', 'profile.php'].includes(seg)) {
                          return seg.startsWith('@') ? seg : `@${seg}`;
                        }
                      } catch {}
                    }
                    return '';
                  }
                  return stripped;
                })();

                return (
                  <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors align-middle">
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="flex items-center gap-1.5 text-slate-900 font-semibold truncate">
                        <span className="text-purple-700 shrink-0">
                          {platformName}
                        </span>
                        {cleanSubLabel && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="truncate">{cleanSubLabel}</span>
                          </>
                        )}
                      </div>
                      {displayUrl && (
                        <a
                          href={acc.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 hover:text-purple-700 hover:underline max-w-full"
                          title={displayUrl}
                        >
                          <span className="truncate max-w-[220px]">{shortUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </td>

                    <td className="py-2.5 px-3 max-w-[300px]">
                      {latest ? (
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 truncate" title={latest.title}>
                            {latest.title}
                          </div>
                          {latest.excerpt && (
                            <div className="text-[11px] text-slate-500 truncate" title={latest.excerpt}>
                              {latest.excerpt}
                            </div>
                          )}
                        </div>
                      ) : acc.recentInsightsMemo ? (
                        <div className="text-slate-600 truncate" title={acc.recentInsightsMemo}>
                          {acc.recentInsightsMemo}
                        </div>
                      ) : (
                        <span className="text-slate-400">
                          {acc.platform === 'instagram'
                            ? '編集から投稿メモを入力してください'
                            : '未設定'}
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-600">
                      {fetchedAtLabel}
                    </td>

                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className={`font-semibold ${statusMeta.toneClass}`}>{statusMeta.label}</div>
                      {statusMeta.detail && (
                        <div className="text-[10px] text-slate-500 truncate" title={statusMeta.detail}>
                          {statusMeta.detail}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 whitespace-nowrap text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRefresh(acc)}
                          disabled={refreshingId === acc.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${refreshingId === acc.id ? 'animate-spin text-purple-600' : 'text-slate-500'}`} />
                          <span>{refreshingId === acc.id ? '取得中' : '再取得'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(acc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3 text-slate-500" />
                          <span>編集</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTarget(acc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>削除</span>
                        </button>
                        {menuItems.length > 0 && (
                          <OverflowMenu items={menuItems} label={`${acc.label}の作成メニュー`} />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-slate-900">
                {editingAccount ? 'SNSアカウントを編集' : 'SNSアカウントを追加'}
              </h4>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block font-semibold text-slate-700">
                媒体
                <select
                  value={platformInput}
                  onChange={(e) => setPlatformInput(e.target.value as SnsPlatformId)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-slate-900"
                >
                  {(Object.keys(SNS_PLATFORM_LABELS) as SnsPlatformId[]).map((key) => (
                    <option key={key} value={key}>
                      {SNS_PLATFORM_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block font-semibold text-slate-700">
                表示名
                <input
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="例: MST公式Instagram"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-slate-900"
                />
              </label>
            </div>

            <label className="block text-xs font-semibold text-slate-700">
              アカウントURL <span className="text-rose-500">*</span>
              <input
                required
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  const detected = detectSnsPlatformFromUrl(e.target.value);
                  if (detected) setPlatformInput(detected);
                }}
                placeholder="https://www.instagram.com/..."
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              最新投稿タイトル・要点メモ
              <input
                value={latestTitleInput}
                onChange={(e) => setLatestTitleInput(e.target.value)}
                placeholder="例: 小さな会社でまず手放すべき3つの業務"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              発信方針・メモ
              <textarea
                rows={3}
                value={memoInput}
                onChange={(e) => setMemoInput(e.target.value)}
                placeholder="ターゲット層や発信テーマなどを入力"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? '保存中…' : '保存する'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="rounded-full bg-rose-50 p-2 text-rose-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="font-bold text-sm text-slate-900">SNSアカウントを削除しますか？</h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  「{confirmDeleteTarget.label}」をSNS一覧と公式URLハブから削除します。この操作は元に戻せません。
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteTarget(null)}
                className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {deleting ? '削除中…' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
