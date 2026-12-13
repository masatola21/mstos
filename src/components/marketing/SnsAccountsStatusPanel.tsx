import React, { useState } from 'react';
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
} from 'lucide-react';
import type { MarketingAsset } from '../../services/marketingAssetService';
import { getAuthHeaders } from '../../lib/supabaseClient';
import {
  SNS_PLATFORM_LABELS,
  normalizeSnsUrl,
  resolveLatestPostDisplay,
  safeDecodeDisplayUrl,
  sanitizeSnsPostText,
  type SnsAccountProfile,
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
    const detected = detectSnsPlatformFromUrl(normUrl) || platformInput;
    const label = labelInput.trim() || SNS_PLATFORM_LABELS[detected];

    setSaving(true);
    try {
      const nextItem: SnsAccountProfile = {
        ...(editingAccount || { id: `sns_${detected}_${Date.now()}` }),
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

      const nextList = editingAccount
        ? accounts.map((a) => (a.id === editingAccount.id ? nextItem : a))
        : [...accounts, nextItem];
      await onSaveAccounts(nextList);
      setIsModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await onSaveAccounts(accounts.filter((a) => a.id !== id));
  };

  const handleRefresh = async (acc: SnsAccountProfile) => {
    if (!acc.url.trim()) return;
    setRefreshingId(acc.id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-url-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ url: acc.url }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        const cleanTitle = sanitizeSnsPostText(data.title || '');
        const cleanDesc = sanitizeSnsPostText(data.description || '');
        const updated = accounts.map((a) =>
          a.id === acc.id
            ? {
                ...a,
                fetchedTitle: cleanTitle || a.fetchedTitle,
                fetchedSummary: cleanDesc || a.fetchedSummary,
                latestPostTitle: cleanTitle || a.latestPostTitle,
                latestPostExcerpt: cleanDesc || a.latestPostExcerpt,
                lastFetchedAt: new Date().toISOString(),
              }
            : a,
        );
        await onSaveAccounts(updated);
      }
    } catch {
      // ignore network error
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Share2 className="h-5 w-5 text-sky-600" />
            <span>
              {variant === 'studio'
                ? '登録済みSNSアカウントの運用状況・ネタ元ハブ'
                : '発信中のSNSアカウントURL・最新投稿'}
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            各SNSのURLと最新投稿メモを管理し、SNS投稿・HP記事の作成素材としてそのまま活用できます。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white transition cursor-pointer shadow-2xs"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>SNSアカウントを追加</span>
        </button>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
          まだSNSアカウントが登録されていません。「SNSアカウントを追加」からInstagramやThreads等を登録できます。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {accounts.map((acc) => {
            const latest = resolveLatestPostDisplay(acc);
            const displayUrl = safeDecodeDisplayUrl(acc.url);
            return (
              <div
                key={acc.id}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                        {SNS_PLATFORM_LABELS[acc.platform] || acc.platform}
                      </span>
                      <h4 className="mt-1 font-bold text-sm text-slate-900 truncate">{acc.label}</h4>
                      {displayUrl && (
                        <a
                          href={acc.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-purple-700 hover:underline truncate max-w-full"
                          title={displayUrl}
                        >
                          <span className="truncate">{displayUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRefresh(acc)}
                        disabled={refreshingId === acc.id}
                        className="p-1 text-slate-400 hover:text-purple-700 cursor-pointer"
                        title="最新情報を再取得"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === acc.id ? 'animate-spin' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(acc)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        title="編集"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(acc.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-700 space-y-1">
                    {latest ? (
                      <>
                        <div className="font-semibold text-slate-900 line-clamp-2">{latest.title}</div>
                        {latest.excerpt && <p className="text-slate-500 line-clamp-2">{latest.excerpt}</p>}
                      </>
                    ) : acc.recentInsightsMemo ? (
                      <p className="text-slate-600 line-clamp-2">{acc.recentInsightsMemo}</p>
                    ) : (
                      <p className="text-slate-400">
                        {acc.platform === 'instagram'
                          ? '※Instagramはログイン制限のため自動取得できません。編集から最新投稿メモをご入力ください。'
                          : '最新投稿・発信メモは未設定です'}
                      </p>
                    )}
                  </div>
                </div>

                {(onUseForSnsPost || onUseForHpArticle) && (
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/80">
                    {onUseForSnsPost && (
                      <button
                        type="button"
                        onClick={() => onUseForSnsPost(acc)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2 py-1.5 text-[11px] font-semibold text-purple-800 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>SNS投稿を作成</span>
                      </button>
                    )}
                    {onUseForHpArticle && (
                      <button
                        type="button"
                        onClick={() => onUseForHpArticle(acc)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2 py-1.5 text-[11px] font-semibold text-emerald-800 cursor-pointer"
                      >
                        <FileText className="w-3 h-3" />
                        <span>HP記事を作成</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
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
    </section>
  );
};
