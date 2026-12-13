import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Link2,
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
  countAccountDirectStocks,
  countSavedAssetsByPlatform,
  createEmptySnsAccount,
  isSafeExternalHttpUrl,
  isSnsAccountConfigured,
  normalizeSnsUrl,
  resolveLatestPostDisplay,
  safeDecodeDisplayUrl,
  SNS_PLATFORM_LABELS,
  SNS_STATUS_LABELS,
  type SnsAccountProfile,
  type SnsAccountStatus,
  type SnsPlatformId,
  type SnsRecentPostItem,
} from '../../utils/snsAccountsRegistry';
import { detectSnsPlatformFromUrl, upsertQuickSnsUrl } from '../../utils/snsHubSync';
import { isAutoBioSavedAsLatestPost } from '../../utils/snsFeedExtractor';

interface SnsAccountsStatusPanelProps {
  accounts: SnsAccountProfile[];
  assets: MarketingAsset[];
  loading?: boolean;
  onSaveAccounts: (updated: SnsAccountProfile[]) => Promise<{ ok: boolean; error?: string }>;
  onUseForSnsPost?: (account: SnsAccountProfile, selectedPost?: SnsRecentPostItem) => void;
  onUseForHpArticle?: (account: SnsAccountProfile, selectedPost?: SnsRecentPostItem) => void;
  variant?: 'studio' | 'links_hub';
}

interface FetchSnsStatusResponse {
  success?: boolean;
  supported?: boolean;
  profileOnly?: boolean;
  url?: string;
  title?: string;
  summary?: string;
  fetchedAt?: string;
  reason?: string;
  latestPost?: SnsRecentPostItem;
  recentPosts?: SnsRecentPostItem[];
  error?: string;
}

function getSnsPanelExpandStorageKey(variant: 'studio' | 'links_hub'): string {
  return `mst_sns_panel_expanded:${variant}`;
}

function getSnsPanelFilterStorageKey(variant: 'studio' | 'links_hub'): string {
  return `mst_sns_panel_filter:${variant}`;
}

function readStoredPanelBool(key: string): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {}
  return null;
}

function writeStoredPanelPref(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}

function readStoredPanelFilter(key: string): 'configured' | 'all' | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'configured' || val === 'all') return val;
  } catch {}
  return null;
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
  const expandStorageKey = getSnsPanelExpandStorageKey(variant);
  const filterStorageKey = getSnsPanelFilterStorageKey(variant);
  const hasConfiguredInitially = accounts.some((a) => isSnsAccountConfigured(a));

  const [expanded, setExpanded] = useState<boolean>(() => {
    const saved = readStoredPanelBool(expandStorageKey);
    if (saved !== null) return saved;
    return variant === 'studio' || hasConfiguredInitially;
  });
  const userToggledExpandRef = useRef<boolean>(readStoredPanelBool(expandStorageKey) !== null);

  const [filterMode, setFilterMode] = useState<'configured' | 'all'>(() => {
    const saved = readStoredPanelFilter(filterStorageKey);
    if (saved !== null) return saved;
    return hasConfiguredInitially ? 'configured' : 'all';
  });
  const userChangedFilterRef = useRef<boolean>(readStoredPanelFilter(filterStorageKey) !== null);

  const setExpandedAndPersist = (next: boolean | ((prev: boolean) => boolean)) => {
    userToggledExpandRef.current = true;
    setExpanded((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      writeStoredPanelPref(expandStorageKey, String(resolved));
      return resolved;
    });
  };

  const setFilterModeAndPersist = (next: 'configured' | 'all') => {
    userChangedFilterRef.current = true;
    writeStoredPanelPref(filterStorageKey, next);
    setFilterMode(next);
  };

  // 1行シンプルURL登録バー
  const [quickUrlInput, setQuickUrlInput] = useState<string>('');
  const [quickSaving, setQuickSaving] = useState<boolean>(false);

  // 編集モーダル（URL優先＋詳細は折りたたみ）
  const [editingAccount, setEditingAccount] = useState<SnsAccountProfile | null>(null);
  const [isNewAccount, setIsNewAccount] = useState<boolean>(false);
  const [showDetailFields, setShowDetailFields] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // 最新投稿プレビュー・材料取り込みモーダル（URLを開いた時のビュー）
  const [inspectingAccountId, setInspectingAccountId] = useState<string | null>(null);
  const [inspectFetchNotice, setInspectFetchNotice] = useState<string | null>(null);
  const [manualPostBody, setManualPostBody] = useState<string>('');
  const [manualPostUrl, setManualPostUrl] = useState<string>('');
  const [savingManualPost, setSavingManualPost] = useState<boolean>(false);

  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;

  const assetCounts = useMemo(() => countSavedAssetsByPlatform(assets), [assets]);

  const configuredAccounts = useMemo(
    () => accounts.filter((a) => isSnsAccountConfigured(a)),
    [accounts]
  );

  // variant が切り替わった場合に保存済みの開閉状態を復元
  useEffect(() => {
    const savedExpand = readStoredPanelBool(expandStorageKey);
    userToggledExpandRef.current = savedExpand !== null;
    if (savedExpand !== null) {
      setExpanded(savedExpand);
    }
    const savedFilter = readStoredPanelFilter(filterStorageKey);
    userChangedFilterRef.current = savedFilter !== null;
    if (savedFilter !== null) {
      setFilterMode(savedFilter);
    }
  }, [expandStorageKey, filterStorageKey]);

  // 非同期ロードで登録済みアカウントが届いた場合に自動で表示状態を合わせる（ユーザー手動操作が未設定の場合のみ）
  useEffect(() => {
    if (configuredAccounts.length > 0) {
      if (!userChangedFilterRef.current) {
        setFilterMode('configured');
      }
      if (!userToggledExpandRef.current && variant === 'links_hub') {
        setExpanded(true);
      }
    }
  }, [configuredAccounts.length, variant]);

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

  const totalSavedStocks = useMemo(() => {
    const assetsTotal = Object.values(assetCounts).reduce((sum, entry) => sum + entry.count, 0);
    const directStocksTotal = accounts.reduce((sum, acc) => sum + countAccountDirectStocks(acc), 0);
    return assetsTotal + directStocksTotal;
  }, [assetCounts, accounts]);

  const inspectingAccount = useMemo(
    () => (inspectingAccountId ? accounts.find((a) => a.id === inspectingAccountId) || null : null),
    [accounts, inspectingAccountId]
  );

  // OS保管庫（assets）に保存されている該当媒体の最新投稿リストを取得
  const getOsSavedPostsForPlatform = (platform: SnsPlatformId): SnsRecentPostItem[] => {
    const label = SNS_PLATFORM_LABELS[platform] || platform;
    const patterns: Partial<Record<SnsPlatformId, RegExp[]>> = {
      threads: [/【threads】/i, /プラットフォーム】:\s*threads/i, /threads/i],
      instagram: [/【instagram】/i, /プラットフォーム】:\s*instagram/i, /instagram/i],
      x: [/【x\s*(\(旧twitter\))?】/i, /プラットフォーム】:\s*x/i, /twitter/i],
      facebook: [/【facebook】/i, /プラットフォーム】:\s*facebook/i, /facebook/i],
      linkedin: [/【linkedin】/i, /プラットフォーム】:\s*linkedin/i, /linkedin/i],
      youtube: [/【youtube】/i, /プラットフォーム】:\s*youtube/i, /youtube/i],
      note: [/【note】/i, /note\.com/i],
      tiktok: [/【tiktok】/i, /tiktok/i],
    };
    const res = patterns[platform] || [new RegExp(label, 'i')];
    return assets
      .filter((asset) => {
        const hay = `${asset.title || ''}\n${asset.notes || ''}\n${asset.external_url || ''}`;
        return res.some((re) => re.test(hay));
      })
      .slice(0, 3)
      .map((asset) => ({
        title: asset.title,
        url: asset.external_url || '',
        publishedAt: asset.updated_at ? asset.updated_at.slice(0, 10) : undefined,
        excerpt: (asset.notes || '').replace(/【プラットフォーム】:.*\n?/g, '').trim().slice(0, 350),
      }));
  };

  const fetchSnapshotForAccount = async (
    account: SnsAccountProfile,
    baseList?: SnsAccountProfile[],
    options?: { silentNotice?: boolean }
  ): Promise<{ supported: boolean; reason?: string; updatedAccount?: SnsAccountProfile }> => {
    const targetUrl = normalizeSnsUrl(account.url);
    if (!targetUrl) {
      if (!options?.silentNotice) {
        setStatusNotice({ type: 'error', text: '先にアカウントのURLを登録してください。' });
      }
      return { supported: false, reason: 'URL未登録' };
    }

    setFetchingId(account.id);
    if (!options?.silentNotice) {
      setStatusNotice(null);
    }
    setInspectFetchNotice(null);

    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/marketing/fetch-sns-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: targetUrl, platform: account.platform }),
      });
      const data: FetchSnsStatusResponse = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || '情報の取得に失敗しました。');
      }

      if (!data.supported) {
        const nowIso = data.fetchedAt || new Date().toISOString();
        if (data.title || data.summary) {
          const applyProfileOnly = (item: SnsAccountProfile): SnsAccountProfile => {
            const shouldClearBioPost = isAutoBioSavedAsLatestPost({
              ...item,
              fetchedTitle: data.title || item.fetchedTitle,
              fetchedSummary: data.summary || item.fetchedSummary,
            });
            return {
              ...item,
              fetchedTitle: data.title || item.fetchedTitle,
              fetchedSummary: data.summary || item.fetchedSummary,
              fetchedAt: nowIso,
              ...(shouldClearBioPost
                ? {
                    latestPostTitle: undefined,
                    latestPostExcerpt: undefined,
                    latestPostDate: undefined,
                    latestPostUrl: '',
                    recentPosts: undefined,
                  }
                : {}),
              updatedAt: nowIso,
            };
          };
          const currentList = baseList || accountsRef.current;
          const nextList = currentList.map((a) => (a.id === account.id ? applyProfileOnly(a) : a));
          await onSaveAccounts(nextList);
          if (editingAccount?.id === account.id) {
            setEditingAccount((prev) => (prev ? applyProfileOnly(prev) : null));
          }
        }

        const reasonMsg =
          data.reason ||
          'このSNSはログイン制限のため自動取得できません。一番最近の投稿を下の欄に貼り付けて取り込めます。';
        if (inspectingAccountId === account.id) {
          setInspectFetchNotice(reasonMsg);
        } else if (!options?.silentNotice) {
          setStatusNotice({ type: 'info', text: reasonMsg });
        }
        return { supported: false, reason: reasonMsg };
      }

      const recentPosts = Array.isArray(data.recentPosts) ? data.recentPosts : [];
      const latestPost = data.latestPost || recentPosts[0];
      const nowIso = data.fetchedAt || new Date().toISOString();

      const applyPatch = (item: SnsAccountProfile): SnsAccountProfile => ({
        ...item,
        fetchedTitle: data.title || item.fetchedTitle,
        fetchedSummary: data.summary || item.fetchedSummary,
        fetchedAt: nowIso,
        latestPostTitle: latestPost?.title || item.latestPostTitle,
        latestPostExcerpt: latestPost?.excerpt || item.latestPostExcerpt,
        latestPostDate: latestPost?.publishedAt || item.latestPostDate,
        latestPostUrl: latestPost?.url ? normalizeSnsUrl(latestPost.url) || item.latestPostUrl : item.latestPostUrl,
        lastPostedAt: latestPost?.publishedAt || item.lastPostedAt,
        recentPosts: recentPosts.length > 0 ? recentPosts : item.recentPosts,
        updatedAt: nowIso,
      });

      const currentList = baseList || accountsRef.current;
      let updatedAccount: SnsAccountProfile | undefined;
      const nextList = currentList.map((a) => {
        if (a.id === account.id) {
          updatedAccount = applyPatch(a);
          return updatedAccount;
        }
        return a;
      });

      await onSaveAccounts(nextList);

      if (editingAccount?.id === account.id) {
        setEditingAccount((prev) => (prev ? applyPatch(prev) : null));
      }

      if (inspectingAccountId === account.id) {
        setInspectFetchNotice(
          latestPost?.title
            ? `一番最近の投稿「${latestPost.title}」を取得しました。そのまま下のボタンから材料として使えます。`
            : '公開情報を更新しました。'
        );
      } else if (!options?.silentNotice) {
        setStatusNotice({
          type: 'success',
          text: latestPost?.title
            ? `「${account.label}」の一番最近の投稿（${latestPost.title}）を取得しました。`
            : `「${account.label}」の公開情報を更新しました。`,
        });
        setTimeout(() => setStatusNotice(null), 4000);
      }

      return { supported: true, updatedAccount };
    } catch (err: any) {
      const errMsg = err?.message || '公開情報の取得に失敗しました。';
      if (inspectingAccountId === account.id) {
        setInspectFetchNotice(errMsg);
      } else if (!options?.silentNotice) {
        setStatusNotice({ type: 'error', text: errMsg });
      }
      return { supported: false, reason: errMsg };
    } finally {
      setFetchingId(null);
    }
  };

  // 1行のシンプルURL登録バー送信
  const handleQuickRegisterUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickUrlInput.trim();
    if (!trimmed) return;

    setQuickSaving(true);
    setStatusNotice(null);

    const { accounts: nextList, targetAccount, error } = upsertQuickSnsUrl(accounts, trimmed);
    if (error || !targetAccount) {
      setQuickSaving(false);
      setStatusNotice({ type: 'error', text: error || '有効なURLを入力してください。' });
      return;
    }

    const res = await onSaveAccounts(nextList);
    setQuickSaving(false);

    if (!res.ok) {
      setStatusNotice({
        type: 'error',
        text: `保存時に同期エラーが発生しました: ${res.error || ''}`,
      });
      return;
    }

    setQuickUrlInput('');
    setExpandedAndPersist(true);
    setFilterModeAndPersist('configured');
    setStatusNotice({
      type: 'success',
      text: `「${targetAccount.label}」のURLを登録し、コンテンツ作成・集客導線の両方に反映しました。最新投稿を確認中…`,
    });

    // 自動で最新投稿を取得して反映
    const fetchResult = await fetchSnapshotForAccount(targetAccount, nextList, { silentNotice: true });
    if (fetchResult.supported) {
      setStatusNotice({
        type: 'success',
        text: `「${targetAccount.label}」を登録し、一番最近の投稿も取得しました。「開く」から内容を確認してそのまま材料にできます。`,
      });
      setTimeout(() => setStatusNotice(null), 5000);
    } else {
      setStatusNotice({
        type: 'info',
        text: `「${targetAccount.label}」のURLを登録しました。「開く」から最近の投稿を確認・取り込みして材料に使えます。`,
      });
      setTimeout(() => setStatusNotice(null), 5000);
    }
  };

  const openEditor = (account: SnsAccountProfile, isNew = false) => {
    setEditingAccount({ ...account });
    setIsNewAccount(isNew);
    // すでに詳細メモが入っている場合のみ初期表示、それ以外はURLのみのシンプル表示
    setShowDetailFields(
      Boolean(
        account.themeDirection.trim() ||
          account.recentInsightsMemo.trim() ||
          account.followerCount.trim()
      )
    );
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

    // URLから媒体を自動判別（特に新規・other時）
    const detected = normalizedUrl ? detectSnsPlatformFromUrl(normalizedUrl) : null;
    const resolvedPlatform =
      (isNewAccount || editingAccount.platform === 'other') && detected
        ? detected
        : editingAccount.platform;
    const resolvedLabel =
      editingAccount.label.trim() && editingAccount.label !== SNS_PLATFORM_LABELS.other
        ? editingAccount.label.trim()
        : SNS_PLATFORM_LABELS[resolvedPlatform] || 'SNS';

    const previousAccount = accounts.find((a) => a.id === editingAccount.id);
    const urlChanged = Boolean(normalizedUrl && normalizedUrl !== previousAccount?.url);

    setSaving(true);
    const nextItem: SnsAccountProfile = {
      ...editingAccount,
      platform: resolvedPlatform,
      label: resolvedLabel,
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
      text: `「${nextItem.label}」を保存し、両画面へ反映しました。`,
    });

    if (normalizedUrl && (urlChanged || !nextItem.fetchedAt)) {
      const fetchRes = await fetchSnapshotForAccount(nextItem, nextList, { silentNotice: true });
      if (fetchRes.supported) {
        setStatusNotice({
          type: 'success',
          text: `「${nextItem.label}」を保存し、一番最近の投稿も取得しました。`,
        });
      }
    }
    setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleDeleteAccount = async (id: string, label: string) => {
    const nextList = accounts.filter((a) => a.id !== id);
    const res = await onSaveAccounts(nextList);
    if (res.ok) {
      setEditingAccount(null);
      if (inspectingAccountId === id) setInspectingAccountId(null);
      setStatusNotice({ type: 'info', text: `「${label}」を一覧から削除しました。` });
    }
  };

  // URLを開いたときの「最新投稿・材料ビュー」を開く
  const handleOpenInspector = (account: SnsAccountProfile) => {
    setInspectingAccountId(account.id);
    setInspectFetchNotice(null);
    setManualPostBody('');
    setManualPostUrl('');
    const needsThreadUpgrade = account.platform === 'threads' && !account.latestPostDate;
    if (isSafeExternalHttpUrl(account.url) && (!account.fetchedAt || needsThreadUpgrade)) {
      void fetchSnapshotForAccount(account, accounts, { silentNotice: true });
    }
  };

  // 手動で貼り付けた最新投稿を保存（ログイン制限SNS用）
  const handleSaveManualLatestPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectingAccount) return;
    const bodyText = manualPostBody.trim();
    const postUrl = manualPostUrl.trim() ? normalizeSnsUrl(manualPostUrl.trim()) : '';
    if (!bodyText && !postUrl) return;

    if (manualPostUrl.trim() && !postUrl) {
      setInspectFetchNotice('投稿URLの形式が正しくありません（https://... で入力してください）。');
      return;
    }

    setSavingManualPost(true);
    const firstLine = bodyText.split('\n').map((l) => l.trim()).find(Boolean) || `${inspectingAccount.label}の最新投稿`;
    const todayStr = new Date().toISOString().slice(0, 10);
    const newItem: SnsRecentPostItem = {
      title: firstLine.slice(0, 60),
      url: postUrl || inspectingAccount.url,
      publishedAt: todayStr,
      excerpt: bodyText.slice(0, 800),
    };

    const existingRecent = inspectingAccount.recentPosts || [];
    const nextRecent = [
      newItem,
      ...existingRecent.filter((p) => p.excerpt !== newItem.excerpt || p.title !== newItem.title),
    ].slice(0, 5);

    const nowIso = new Date().toISOString();
    const nextList = accounts.map((a) =>
      a.id === inspectingAccount.id
        ? {
            ...a,
            latestPostTitle: newItem.title,
            latestPostExcerpt: newItem.excerpt,
            latestPostDate: todayStr,
            latestPostUrl: postUrl || a.latestPostUrl,
            lastPostedAt: todayStr,
            recentPosts: nextRecent,
            recentInsightsMemo: a.recentInsightsMemo.trim()
              ? a.recentInsightsMemo
              : bodyText.slice(0, 500),
            updatedAt: nowIso,
          }
        : a
    );

    await onSaveAccounts(nextList);
    setSavingManualPost(false);
    setManualPostBody('');
    setManualPostUrl('');
    setInspectFetchNotice('最新投稿を取り込みました。下のボタンからそのままSNS投稿やHP記事の材料にできます。');
  };

  const handleCopyUrl = (id: string, url: string) => {
    if (!url) return;
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white">
      {/* ヘッダーバー */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold text-slate-900">
              {variant === 'links_hub'
                ? '発信SNSアカウントURL・最新投稿（コンテンツ作成タブと双方向同期）'
                : '登録SNSアカウント・最新投稿（集客導線・公式URLと双方向同期）'}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span>登録URL {registeredUrlCount}件</span>
              <span aria-hidden="true">·</span>
              <span>運用中 {activeCount}件</span>
              <span aria-hidden="true">·</span>
              <span title="資料保管庫のSNS素材と各アカウントに保存された最新投稿・メモの合計件数">
                OS保存 {totalSavedStocks}件
              </span>
            </div>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            URLを貼るだけで両画面に自動反映され、「開く」から一番最近の投稿を確認してそのままSNS投稿・HP記事の材料にできます。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterModeAndPersist('configured')}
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
              onClick={() => setFilterModeAndPersist('all')}
              className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0 ${
                filterMode === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全媒体・未設定含む ({accounts.length})
            </button>
          </div>

          <button
            type="button"
            onClick={handleAddAccount}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>詳細付きで追加</span>
          </button>

          <button
            type="button"
            onClick={() => setExpandedAndPersist((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{expanded ? '折りたたむ' : '一覧を開く'}</span>
          </button>
        </div>
      </div>

      {/* URLだけのシンプル登録バー（常時利用可能） */}
      <form
        onSubmit={handleQuickRegisterUrl}
        className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 sm:px-5 flex flex-wrap sm:flex-nowrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Link2 className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={quickUrlInput}
            onChange={(e) => setQuickUrlInput(e.target.value)}
            placeholder="SNSのURLを貼り付けて登録（例: https://www.youtube.com/@... / threads.net/@... / note.com/...）"
            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-purple-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={quickSaving || !quickUrlInput.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{quickSaving ? '登録中…' : 'URLを登録'}</span>
        </button>
      </form>

      {/* 折りたたみ時のコンパクト常時サマリー行 */}
      {!expanded && (
        <div className="border-t border-slate-100 px-4 py-2.5 sm:px-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {configuredAccounts.length === 0 ? (
            <div className="flex items-center justify-between w-full gap-3 text-slate-500">
              <span>上の入力欄にSNSのURLを貼るだけで登録できます。</span>
              <button
                type="button"
                onClick={() => {
                  setExpandedAndPersist(true);
                  setFilterModeAndPersist('all');
                }}
                className="text-purple-700 font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                媒体一覧を見る
              </button>
            </div>
          ) : (
            configuredAccounts.map((acc) => {
              const latest = resolveLatestPostDisplay(acc);
              const hasUrl = isSafeExternalHttpUrl(acc.url);
              return (
                <div key={acc.id} className="inline-flex items-center gap-2 text-slate-700">
                  <span className="font-semibold text-slate-900">{acc.label}</span>
                  {latest?.title && (
                    <span className="text-slate-500 truncate max-w-[160px]" title={latest.title}>
                      最新: {latest.title}
                    </span>
                  )}
                  {hasUrl && (
                    <button
                      type="button"
                      onClick={() => handleOpenInspector(acc)}
                      className="text-purple-700 hover:text-purple-900 inline-flex items-center gap-0.5 font-medium whitespace-nowrap cursor-pointer"
                    >
                      <span>開く</span>
                    </button>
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
          className={`mx-4 my-2.5 sm:mx-5 rounded-lg border px-3 py-2 text-xs flex items-start justify-between gap-2 ${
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

      {/* 展開時の詳細リスト */}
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
                登録済みのSNSアカウントがまだありません。上の欄にURLを貼るか、下のボタンから媒体を選んで登録できます。
              </p>
              <button
                type="button"
                onClick={() => {
                  userChangedFilterRef.current = true;
                  setFilterMode('all');
                }}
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
                const latestPost = resolveLatestPostDisplay(acc);
                const osPosts = getOsSavedPostsForPlatform(acc.platform);
                const fallbackLatest = latestPost || osPosts[0] || null;

                const statusColor =
                  acc.status === 'active'
                    ? 'text-emerald-700'
                    : acc.status === 'paused'
                    ? 'text-amber-700'
                    : 'text-slate-500';
                const memoPreview =
                  acc.recentInsightsMemo.trim() ||
                  acc.themeDirection.trim() ||
                  '';

                return (
                  <div
                    key={acc.id}
                    className="px-4 py-3 sm:px-5 hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                  >
                    {/* 左: 媒体名・URL・一番最近の投稿サマリー */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-900">
                          {acc.label}
                          {acc.accountName ? ` (${acc.accountName})` : acc.fetchedTitle && !acc.label.includes(acc.fetchedTitle) ? ` · ${acc.fetchedTitle}` : ''}
                        </span>
                        <span className={`text-xs font-medium ${statusColor}`}>
                          {SNS_STATUS_LABELS[acc.status]}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                          {acc.followerCount && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>フォロワー {acc.followerCount}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>OS保存 {(stock?.count || 0) + countAccountDirectStocks(acc)}件</span>
                          {(fallbackLatest?.publishedAt || acc.lastPostedAt) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>最新 {fallbackLatest?.publishedAt || acc.lastPostedAt}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {hasUrl ? (
                          <button
                            type="button"
                            onClick={() => handleOpenInspector(acc)}
                            className="font-mono text-purple-700 hover:underline truncate max-w-md text-left cursor-pointer"
                            title="クリックして一番最近の投稿を確認・材料にする"
                          >
                            {safeDecodeDisplayUrl(acc.url)}
                          </button>
                        ) : (
                          <span className="text-slate-400">URL未登録（「URLを登録」からURLだけで登録できます）</span>
                        )}
                      </div>

                      {fallbackLatest ? (
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 text-xs space-y-0.5">
                          <div className="flex items-center gap-1.5 text-slate-800 font-medium truncate">
                            <span className="text-[10px] font-bold text-purple-700 shrink-0">一番最近の投稿</span>
                            <span className="truncate">{fallbackLatest.title}</span>
                          </div>
                          {fallbackLatest.excerpt && (
                            <p className="text-[11px] text-slate-600 line-clamp-1">
                              {fallbackLatest.excerpt.replace(/\s+/g, ' ')}
                            </p>
                          )}
                        </div>
                      ) : acc.fetchedSummary?.trim() ? (
                        <div className="rounded-lg bg-slate-50/70 border border-slate-200/60 px-2.5 py-1.5 text-[11px] text-slate-600 flex items-center gap-2 truncate">
                          <span className="font-semibold text-slate-500 shrink-0">プロフィールのみ取得（最新投稿は「開く」から取込可）</span>
                          <span className="truncate">{acc.fetchedSummary.replace(/\s+/g, ' ')}</span>
                        </div>
                      ) : memoPreview ? (
                        <p className="text-xs text-slate-600 line-clamp-1">
                          メモ: {memoPreview.replace(/\s+/g, ' ')}
                        </p>
                      ) : null}
                    </div>

                    {/* 右: アクションボタン */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {hasUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenInspector(acc)}
                            className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2.5 py-1.5 text-xs font-semibold text-purple-800 transition cursor-pointer whitespace-nowrap shrink-0"
                            title="URLを開いて一番最近の投稿を確認し、投稿や記事の材料にします"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>開く（最新投稿）</span>
                          </button>

                          <a
                            href={acc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 transition whitespace-nowrap shrink-0"
                            title="SNSページを別タブで直接開く"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>

                          <button
                            type="button"
                            onClick={() => handleCopyUrl(acc.id, acc.url)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-600 transition cursor-pointer whitespace-nowrap shrink-0"
                            title="アカウントURLをコピー"
                          >
                            {copiedId === acc.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 text-slate-400" />
                            )}
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditor(acc, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5 text-slate-500" />
                        <span>{hasUrl ? '編集' : 'URLを登録'}</span>
                      </button>

                      {onUseForSnsPost && isSnsAccountConfigured(acc) && (
                        <button
                          type="button"
                          onClick={() => onUseForSnsPost(acc, fallbackLatest || undefined)}
                          className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-white hover:bg-purple-50 px-2.5 py-1.5 text-xs font-semibold text-purple-800 transition cursor-pointer whitespace-nowrap shrink-0"
                          title="一番最近の投稿・運用メモを材料にしてSNS投稿を作成"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>材料にして投稿作成</span>
                        </button>
                      )}

                      {onUseForHpArticle && isSnsAccountConfigured(acc) && (
                        <button
                          type="button"
                          onClick={() => onUseForHpArticle(acc, fallbackLatest || undefined)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition cursor-pointer whitespace-nowrap shrink-0"
                          title="一番最近の投稿・メモをHP長文記事の材料として送る"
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

      {/* ── モーダル1: URLを開いたときの「一番最近の投稿・材料プレビュー」 ── */}
      {inspectingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-base font-bold text-slate-900">
                    {inspectingAccount.label}
                    {inspectingAccount.fetchedTitle ? ` — ${inspectingAccount.fetchedTitle}` : ''}
                  </h4>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {SNS_STATUS_LABELS[inspectingAccount.status]}
                  </span>
                </div>
                <p className="mt-1 text-xs font-mono text-slate-500 truncate">{safeDecodeDisplayUrl(inspectingAccount.url)}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingAccountId(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="閉じる"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* ツールバー: 最新取得 / 別タブで開く */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={fetchingId === inspectingAccount.id}
                  onClick={() => void fetchSnapshotForAccount(inspectingAccount, accounts)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${fetchingId === inspectingAccount.id ? 'animate-spin' : ''}`}
                  />
                  <span>{fetchingId === inspectingAccount.id ? '最新投稿を取得中…' : '最新投稿を再取得'}</span>
                </button>

                {isSafeExternalHttpUrl(inspectingAccount.url) && (
                  <a
                    href={inspectingAccount.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>実際のSNSページを別タブで開く</span>
                  </a>
                )}
              </div>

              {inspectingAccount.fetchedAt && (
                <span className="text-[11px] text-slate-400 tabular-nums">
                  取得: {new Date(inspectingAccount.fetchedAt).toLocaleString('ja-JP')}
                </span>
              )}
            </div>

            {inspectFetchNotice && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 leading-relaxed">
                {inspectFetchNotice}
              </div>
            )}

            {/* 一番最近の投稿（メイン表示） */}
            {(() => {
              const latest = resolveLatestPostDisplay(inspectingAccount);
              const recentList = inspectingAccount.recentPosts || (latest ? [latest] : []);
              const osSavedList = getOsSavedPostsForPlatform(inspectingAccount.platform);

              return (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-800">一番最近の投稿</div>
                    {latest ? (
                      <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h5 className="text-sm font-bold text-slate-900">{latest.title}</h5>
                          {latest.publishedAt && (
                            <span className="text-[11px] text-slate-500 tabular-nums">{latest.publishedAt}</span>
                          )}
                        </div>
                        {latest.excerpt && (
                          <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                            {latest.excerpt}
                          </p>
                        )}
                        {latest.url && isSafeExternalHttpUrl(latest.url) && (
                          <div>
                            <a
                              href={latest.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-purple-700 hover:underline"
                            >
                              <span>この投稿ページを開く</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-purple-200/70">
                          {onUseForSnsPost && (
                            <button
                              type="button"
                              onClick={() => {
                                onUseForSnsPost(inspectingAccount, latest);
                                setInspectingAccountId(null);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3.5 py-2 text-xs font-semibold text-white transition cursor-pointer"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>この投稿を材料にSNS投稿を作成</span>
                            </button>
                          )}
                          {onUseForHpArticle && (
                            <button
                              type="button"
                              onClick={() => {
                                onUseForHpArticle(inspectingAccount, latest);
                                setInspectingAccountId(null);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-3.5 py-2 text-xs font-semibold text-emerald-800 transition cursor-pointer"
                            >
                              <Globe className="h-3.5 w-3.5" />
                              <span>この投稿を材料にHP記事を作成</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 leading-relaxed space-y-2">
                        <div>
                          {inspectingAccount.fetchedSummary?.trim()
                            ? 'このSNSはログイン制限等のためアカウントのプロフィール情報のみ取得できています。「実際のSNSページを別タブで開く」から一番最近の投稿をコピーし、下の欄に貼り付けて取り込んでください。'
                            : 'まだ最新投稿が取得されていません。上の「最新投稿を再取得」を押すか、このSNSページを別タブで開いて一番最近の投稿を下の枠に貼り付けてください。'}
                        </div>
                        {inspectingAccount.fetchedSummary?.trim() && (
                          <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-600 whitespace-pre-wrap">
                            {inspectingAccount.fetchedSummary}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2番目以降の直近投稿 */}
                  {recentList.length > 1 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-700">その他の直近投稿（クリックで材料にする）</div>
                      <div className="space-y-1.5">
                        {recentList.slice(1).map((post, idx) => (
                          <div
                            key={`${post.url || post.title}_${idx}`}
                            className="rounded-lg border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-900 truncate">{post.title}</div>
                              {post.publishedAt && (
                                <span className="text-[11px] text-slate-400 tabular-nums">{post.publishedAt}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {onUseForSnsPost && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUseForSnsPost(inspectingAccount, post);
                                    setInspectingAccountId(null);
                                  }}
                                  className="rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-[11px] font-semibold text-purple-800 cursor-pointer"
                                >
                                  SNS投稿の材料へ
                                </button>
                              )}
                              {onUseForHpArticle && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUseForHpArticle(inspectingAccount, post);
                                    setInspectingAccountId(null);
                                  }}
                                  className="rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 cursor-pointer"
                                >
                                  HP記事の材料へ
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* OS内で作成・保存した直近の投稿 */}
                  {osSavedList.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-700">OS保管庫に保存済みの投稿（{osSavedList.length}件）</div>
                      <div className="space-y-1.5">
                        {osSavedList.map((post, idx) => (
                          <div
                            key={`os_${idx}_${post.title}`}
                            className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-900 truncate">{post.title}</div>
                              {post.excerpt && (
                                <p className="text-[11px] text-slate-500 line-clamp-1">{post.excerpt}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {onUseForSnsPost && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUseForSnsPost(inspectingAccount, post);
                                    setInspectingAccountId(null);
                                  }}
                                  className="rounded-lg border border-purple-200 bg-white hover:bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-800 cursor-pointer"
                                >
                                  SNS投稿の材料へ
                                </button>
                              )}
                              {onUseForHpArticle && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUseForHpArticle(inspectingAccount, post);
                                    setInspectingAccountId(null);
                                  }}
                                  className="rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 cursor-pointer"
                                >
                                  HP記事の材料へ
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ログイン制限SNSや手動反映用：最新投稿を貼り付けて取り込む */}
                  <form
                    onSubmit={handleSaveManualLatestPost}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="font-semibold text-slate-800">
                      一番最近の投稿を貼り付けて取り込む（Threads / Instagram / X など自動取得できない場合）
                    </div>
                    <textarea
                      rows={3}
                      value={manualPostBody}
                      onChange={(e) => setManualPostBody(e.target.value)}
                      placeholder="SNSページで一番最近の投稿文をコピーしてここに貼り付けると、上の「一番最近の投稿」として保存され、そのまま材料にできます。"
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={manualPostUrl}
                        onChange={(e) => setManualPostUrl(e.target.value)}
                        placeholder="個別投稿のURL（任意: https://...）"
                        className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 placeholder:font-sans focus:border-purple-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={savingManualPost || (!manualPostBody.trim() && !manualPostUrl.trim())}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{savingManualPost ? '保存中…' : '最新投稿として保存'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ── モーダル2: シンプルなURL登録・編集モーダル ── */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  {isNewAccount ? 'SNSのURLを登録' : `${editingAccount.label} のURL登録・編集`}
                </h4>
                <p className="mt-0.5 text-xs text-slate-500">
                  まずはURLだけ入力して保存できます。保存すると両画面に反映され、最新投稿も自動で確認します。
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
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  SNSのURL <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  value={editingAccount.url}
                  onChange={(e) => {
                    const val = e.target.value;
                    const detected = detectSnsPlatformFromUrl(val);
                    setEditingAccount((prev) => {
                      if (!prev) return null;
                      const nextPlatform =
                        (isNewAccount || prev.platform === 'other') && detected
                          ? detected
                          : prev.platform;
                      const nextLabel =
                        (isNewAccount || prev.label === SNS_PLATFORM_LABELS.other) && detected
                          ? SNS_PLATFORM_LABELS[detected]
                          : prev.label;
                      return {
                        ...prev,
                        url: val,
                        platform: nextPlatform,
                        label: nextLabel,
                      };
                    });
                  }}
                  placeholder="https://www.threads.net/@your_account"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-mono text-slate-900 focus:border-purple-500 focus:outline-none"
                />
              </div>

              {/* 詳細設定・運用メモは折りたたみ */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => setShowDetailFields((v) => !v)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:text-purple-700 cursor-pointer"
                >
                  <span>詳細設定・運用メモも入力する（任意）</span>
                  {showDetailFields ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showDetailFields && (
                  <div className="border-t border-slate-200 bg-white p-3.5 space-y-3 rounded-b-xl">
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
                        <label className="block font-semibold text-slate-700 mb-1">表示名</label>
                        <input
                          type="text"
                          value={editingAccount.label}
                          onChange={(e) =>
                            setEditingAccount((prev) => (prev ? { ...prev, label: e.target.value } : null))
                          }
                          placeholder="例: Threads公式"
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
                        <label className="block font-semibold text-slate-700 mb-1">アカウント名 / ID</label>
                        <input
                          type="text"
                          value={editingAccount.accountName}
                          onChange={(e) =>
                            setEditingAccount((prev) =>
                              prev ? { ...prev, accountName: e.target.value } : null
                            )
                          }
                          placeholder="例: @mst_corp"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">フォロワー・登録者数</label>
                        <input
                          type="text"
                          value={editingAccount.followerCount}
                          onChange={(e) =>
                            setEditingAccount((prev) =>
                              prev ? { ...prev, followerCount: e.target.value } : null
                            )
                          }
                          placeholder="例: 1,240"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums text-slate-900 focus:border-purple-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        発信テーマ・トーン（AI材料）
                      </label>
                      <textarea
                        rows={2}
                        value={editingAccount.themeDirection}
                        onChange={(e) =>
                          setEditingAccount((prev) =>
                            prev ? { ...prev, themeDirection: e.target.value } : null
                          )
                        }
                        placeholder="例: 中小企業社長向けに「仕組み化」の実例を発信"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        直近の反応メモ・材料メモ
                      </label>
                      <textarea
                        rows={3}
                        value={editingAccount.recentInsightsMemo}
                        onChange={(e) =>
                          setEditingAccount((prev) =>
                            prev ? { ...prev, recentInsightsMemo: e.target.value } : null
                          )
                        }
                        placeholder="例: 先週の「会議を減らすルール3選」の保存数が多かった"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-500 focus:outline-none leading-relaxed"
                      />
                    </div>
                  </div>
                )}
              </div>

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
