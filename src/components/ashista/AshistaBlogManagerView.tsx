import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Settings,
  Trash2,
  Video,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import {
  ASHISTA_BLOG_AREA_TAGS,
  ASHISTA_SLUG_PATTERN,
  applyAshistaBlogTitleAreaTag,
  evaluateAshistaBlogSeo,
  validateAshistaSlug,
} from '../../utils/ashistaBlogSeoCheck';
import { parseVideoEmbed } from '../../utils/mediaVideoEmbed';
import { ListSkeleton } from '../common/LoadingSkeleton';

interface AshistaArticle {
  id: string;
  title: string;
  slug: string;
  category: string;
  keyword: string;
  keywords: string[];
  description: string;
  bodyHtml: string;
  eyecatchImage: string;
  videoUrl: string;
  status: '公開' | '下書き';
  publishedAt: string;
  publishedUrl: string;
  createdAt: string;
  updatedAt: string;
}

interface DeployHookInfo {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  hookUrlMasked: string | null;
  lastDeployAt: string | null;
  lastDeployStatus: string | null;
}

const CATEGORIES = [
  '生前整理・実家の片付け',
  '介護保険外サービスの基礎',
  '利用事例・活用法',
  '制度解説',
  '大垣・西濃の暮らし情報',
  'お知らせ・活動報告',
];

const EMPTY_FORM = {
  id: '',
  title: '',
  slug: '',
  category: CATEGORIES[0],
  keywordsText: '',
  description: '',
  bodyHtml: '',
  eyecatchImage: '',
  videoUrl: '',
  status: '下書き' as '公開' | '下書き',
  publishedAt: new Date().toISOString().slice(0, 10),
};

function sanitizePreviewUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return '';
  }
  return '';
}

export const AshistaBlogManagerView: React.FC = () => {
  const [articles, setArticles] = useState<AshistaArticle[]>([]);
  const [deployHook, setDeployHook] = useState<DeployHookInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [showHookConfig, setShowHookConfig] = useState(false);
  const [deployHookInput, setDeployHookInput] = useState('');
  const [savingHook, setSavingHook] = useState(false);
  const [bodyTab, setBodyTab] = useState<'edit' | 'preview'>('edit');

  const fetchArticles = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/articles', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setArticles(Array.isArray(data.articles) ? data.articles : []);
      setDeployHook(data.deployHook || null);
    } catch (err: any) {
      setErrorMsg(err?.message || '記事一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchArticles();
  }, [fetchArticles]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4500);
  };

  const handleSelectArticle = (article: AshistaArticle) => {
    setIsEditingExisting(true);
    setForm({
      id: article.id,
      title: article.title,
      slug: article.slug,
      category: article.category || CATEGORIES[0],
      keywordsText: (article.keywords && article.keywords.length > 0 ? article.keywords : [article.keyword])
        .filter(Boolean)
        .join(', '),
      description: article.description || '',
      bodyHtml: article.bodyHtml || '',
      eyecatchImage: article.eyecatchImage || '',
      videoUrl: article.videoUrl || '',
      status: article.status === '公開' ? '公開' : '下書き',
      publishedAt: article.publishedAt || new Date().toISOString().slice(0, 10),
    });
    setBodyTab('edit');
    setErrorMsg(null);
  };

  const handleStartNew = () => {
    setIsEditingExisting(false);
    setForm({
      ...EMPTY_FORM,
      publishedAt: new Date().toISOString().slice(0, 10),
    });
    setBodyTab('edit');
    setErrorMsg(null);
  };

  const slugValidation = useMemo(() => {
    const trimmed = form.slug.trim();
    if (!trimmed) {
      return { state: 'empty' as const, message: '' };
    }
    if (!ASHISTA_SLUG_PATTERN.test(trimmed)) {
      return {
        state: 'invalid' as const,
        message: '英小文字・数字・ハイフン（-）のみ使用できます（先頭・末尾・連続ハイフン不可）。',
      };
    }
    const duplicate = articles.find(
      (art) =>
        art.id !== (form.id || '') &&
        String(art.slug || '').trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      return {
        state: 'duplicate' as const,
        message: `スラッグ「${trimmed}」は既に別記事「${duplicate.title}」で使用されています。別のスラッグを指定してください。`,
      };
    }
    return { state: 'ok' as const, message: '' };
  }, [form.slug, form.id, articles]);

  const effectiveSlugPreview = form.slug.trim();

  const parsedVideo = useMemo(() => parseVideoEmbed(form.videoUrl), [form.videoUrl]);

  const seoCheck = useMemo(
    () =>
      evaluateAshistaBlogSeo({
        id: form.id,
        title: form.title,
        slug: form.slug,
        effectiveSlug: effectiveSlugPreview,
        keywordsText: form.keywordsText,
        description: form.description,
        eyecatchImage: form.eyecatchImage,
        videoUrl: form.videoUrl,
        existingArticles: articles,
      }),
    [
      form.id,
      form.title,
      form.slug,
      effectiveSlugPreview,
      form.keywordsText,
      form.description,
      form.eyecatchImage,
      form.videoUrl,
      articles,
    ],
  );

  const handleImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg('アイキャッチ画像は 8MB 以下の JPG / PNG / WebP を選択してください。');
      return;
    }

    setUploadingImage(true);
    setErrorMsg(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
        reader.readAsDataURL(file);
      });
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/articles/image', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        throw new Error(data.error || '画像のアップロードに失敗しました。');
      }
      setForm((prev) => ({ ...prev, eyecatchImage: data.url }));
      showToast('アイキャッチ画像をアップロードしました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '画像のアップロードに失敗しました。');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveArticle = async (targetStatus?: '公開' | '下書き') => {
    const statusToSave = targetStatus || form.status;
    if (!form.title.trim() || !form.bodyHtml.trim()) {
      setErrorMsg('記事タイトルと本文は必須です。');
      return;
    }
    const slugCheck = validateAshistaSlug(form.slug);
    if (slugCheck.ok === false) {
      setErrorMsg(slugCheck.error);
      return;
    }
    const duplicateArticle = articles.find(
      (art) =>
        art.id !== (form.id || '') &&
        String(art.slug || '').trim().toLowerCase() === slugCheck.slug.toLowerCase(),
    );
    if (duplicateArticle) {
      setErrorMsg(
        `スラッグ「${slugCheck.slug}」は既に別記事「${duplicateArticle.title}」で使用されています。別のスラッグを指定してください。`,
      );
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const keywords = form.keywordsText
        .split(/[,、\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch('/api/ashista/articles', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: form.id || undefined,
          title: form.title.trim(),
          slug: slugCheck.slug,
          requireExplicitSlug: true,
          category: form.category,
          keyword: keywords[0] || '',
          keywords,
          description: form.description.trim(),
          bodyHtml: form.bodyHtml,
          eyecatchImage: form.eyecatchImage.trim(),
          videoUrl: form.videoUrl.trim(),
          status: statusToSave,
          publishedAt: form.publishedAt,
          triggerDeploy: statusToSave === '公開',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.article) {
        throw new Error(data.error || '記事の保存に失敗しました。');
      }
      const saved: AshistaArticle = data.article;
      setIsEditingExisting(true);
      setForm({
        id: saved.id,
        title: saved.title,
        slug: saved.slug,
        category: saved.category,
        keywordsText: saved.keywords.join(', '),
        description: saved.description,
        bodyHtml: saved.bodyHtml,
        eyecatchImage: saved.eyecatchImage,
        videoUrl: saved.videoUrl,
        status: saved.status,
        publishedAt: saved.publishedAt,
      });

      const deployNote =
        statusToSave === '公開'
          ? data.deploy?.triggered
            ? ' 公式HPの更新反映を開始しました。'
            : data.deploy?.reason
              ? ` (${data.deploy.reason})`
              : ''
          : '';
      showToast(`記事「${saved.title}」を${saved.status}として保存しました。${deployNote}`);
      await fetchArticles();
    } catch (err: any) {
      setErrorMsg(err?.message || '記事の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteArticle = async () => {
    if (!form.id) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/articles/${encodeURIComponent(form.id)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '削除に失敗しました。');
      showToast('記事を削除しました。');
      handleStartNew();
      await fetchArticles();
    } catch (err: any) {
      setErrorMsg(err?.message || '記事の削除に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDeployHook = async () => {
    setSavingHook(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/settings/deploy-hook', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deployHookUrl: deployHookInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '自動更新URLの保存に失敗しました。');
      setShowHookConfig(false);
      setDeployHookInput('');
      showToast('HP自動更新URLを保存しました。');
      await fetchArticles();
    } catch (err: any) {
      setErrorMsg(err?.message || '自動更新URLの保存に失敗しました。');
    } finally {
      setSavingHook(false);
    }
  };

  const handleManualDeploy = async () => {
    setDeploying(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/deploy', {
        method: 'POST',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.triggered) {
        throw new Error(data.reason || data.error || 'HPの更新反映に失敗しました。');
      }
      showToast('アシスタHPの更新反映を開始しました。');
      await fetchArticles();
    } catch (err: any) {
      setErrorMsg(err?.message || 'HPの更新反映に失敗しました。');
    } finally {
      setDeploying(false);
    }
  };

  const publishedCount = articles.filter((a) => a.status === '公開').length;
  const draftCount = articles.length - publishedCount;
  const safeImageUrl = sanitizePreviewUrl(form.eyecatchImage);

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <span>アシスタ大垣</span>
            <span>/</span>
            <span className="text-orange-700 font-semibold">ブログ管理</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">アシスタブログ管理</h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {loading && articles.length === 0
              ? '記事一覧を読み込み中…'
              : `保存記事 ${articles.length}件（公開 ${publishedCount}件 · 下書き ${draftCount}件）· 基本記事5件とあわせて公開中`}
          </p>
        </div>

        <div className="flex flex-col items-end gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="https://ashista.mstcorp.info/blog/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>公開ブログを見る</span>
            </a>
            <button
              type="button"
              onClick={() => setShowHookConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>HP自動更新URL設定</span>
            </button>
            <button
              type="button"
              onClick={handleManualDeploy}
              disabled={deploying || !deployHook?.configured}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>{deploying ? '実行中...' : 'HPへ公開反映'}</span>
            </button>
          </div>
          {!loading && deployHook !== null && !deployHook.configured && (
            <p className="text-[11px] text-amber-700">
              「HP自動更新URL設定」から反映先URLを登録すると公開反映できます。
            </p>
          )}
        </div>
      </div>

      {/* Deploy Hook Bar */}
      {showHookConfig && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">HP自動更新URL設定</h2>
              <p className="text-xs text-slate-500">
                公開・更新時に自動実行されます。現在：{loading && deployHook === null ? '確認中…' : deployHook?.configured ? `設定済み（${deployHook.source === 'db' ? '画面保存' : 'サーバー設定'} · ${deployHook.hookUrlMasked}）` : '未設定'}
              </p>
            </div>
            {deployHook?.lastDeployAt && (
              <span className="text-xs text-slate-500 tabular-nums">
                最終実行：{new Date(deployHook.lastDeployAt).toLocaleString('ja-JP')} ({deployHook.lastDeployStatus})
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={deployHookInput}
              onChange={(e) => setDeployHookInput(e.target.value)}
              placeholder="https://...（HP自動更新用URL）"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
            />
            <button
              type="button"
              onClick={handleSaveDeployHook}
              disabled={savingHook}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {savingHook ? '保存中...' : 'URLを保存'}
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {toastMsg && (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Main Master-Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Article List */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">保存済み記事一覧</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void fetchArticles()}
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 cursor-pointer"
                title="再読み込み"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleStartNew}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新規作成</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
            {loading ? (
              <div className="p-4"><ListSkeleton rows={4} /></div>
            ) : articles.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <FileText className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs font-medium text-slate-600">追加記事はまだありません</p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  右側のエディタから新規記事を作成すると、基本5記事に加えてアシスタHPのお役立ち情報に公開されます。
                </p>
              </div>
            ) : (
              articles.map((art) => {
                const selected = form.id === art.id;
                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => handleSelectArticle(art)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      selected ? 'bg-orange-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
                      <span className={art.status === '公開' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        ● {art.status}
                      </span>
                      <span className="tabular-nums">{art.publishedAt}</span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">
                      {art.title}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 truncate">
                      {art.category}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                      /blog/{art.slug}/
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Editor */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isEditingExisting ? '記事を編集' : '新規記事を作成'}
              </h2>
              <p className="text-[11px] text-slate-500">
                公開URLには指定したスラッグ（英小文字・数字・ハイフン）がそのまま使われます
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isEditingExisting && form.id && (
                <button
                  type="button"
                  onClick={handleDeleteArticle}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>削除</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSaveArticle('下書き')}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>下書き保存</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveArticle('公開')}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>{saving ? '処理中...' : '公開して反映'}</span>
              </button>
            </div>
          </div>

          {/* Metadata Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                記事タイトル <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="例：病院付き添いを依頼する方法｜介護保険外サービスの活用ポイント【大垣市】"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-orange-500"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-500">末尾の地域表記：</span>
                <button
                  type="button"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      title: applyAshistaBlogTitleAreaTag(p.title, ASHISTA_BLOG_AREA_TAGS.default),
                    }))
                  }
                  disabled={!form.title.trim()}
                  className={`px-2 py-0.5 rounded border font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    form.title.trim().endsWith(ASHISTA_BLOG_AREA_TAGS.default)
                      ? 'border-orange-400 bg-orange-50 text-orange-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ASHISTA_BLOG_AREA_TAGS.default}（基本）
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm((p) => ({
                      ...p,
                      title: applyAshistaBlogTitleAreaTag(p.title, ASHISTA_BLOG_AREA_TAGS.mizuhoHozumi),
                    }))
                  }
                  disabled={!form.title.trim()}
                  className={`px-2 py-0.5 rounded border font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    form.title.trim().endsWith(ASHISTA_BLOG_AREA_TAGS.mizuhoHozumi)
                      ? 'border-orange-400 bg-orange-50 text-orange-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ASHISTA_BLOG_AREA_TAGS.mizuhoHozumi}（たまに）
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ashista-article-slug" className="block text-xs font-semibold text-slate-700 mb-1">
                スラッグ（公開URL末尾） <span className="text-rose-600">*</span>
              </label>
              <input
                id="ashista-article-slug"
                type="text"
                value={form.slug}
                onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="例：ogaki-seizen-seiri-family"
                autoComplete="off"
                spellCheck={false}
                className={`w-full rounded-lg border px-3 py-2 text-xs font-mono focus:outline-none ${
                  slugValidation.state === 'invalid' || slugValidation.state === 'duplicate'
                    ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500'
                    : 'border-slate-300 focus:border-orange-500'
                }`}
              />
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500">
                  英小文字・数字・ハイフン（-）のみ。重複時は保存をエラーで停止します。
                </span>
                <span className="font-mono text-slate-600 break-all">
                  https://ashista.mstcorp.info/blog/{form.slug.trim() || '（未入力）'}/
                </span>
              </div>
              {slugValidation.message && (
                <p className="mt-1 text-[11px] font-semibold text-rose-700">
                  {slugValidation.message}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">カテゴリ</label>
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:outline-none focus:border-orange-500"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                SEOキーワード（カンマ区切り）
              </label>
              <input
                type="text"
                value={form.keywordsText}
                onChange={(e) => setForm((p) => ({ ...p, keywordsText: e.target.value }))}
                placeholder="大垣 病院付き添い, 西濃 介護保険外, 瑞穂市"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">公開日</label>
              <input
                type="date"
                value={form.publishedAt}
                onChange={(e) => setForm((p) => ({ ...p, publishedAt: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                記事要約・メタディスクリプション
              </label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="検索結果や記事一覧に表示される100〜140文字程度の紹介文"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
              />
            </div>
          </div>

          {/* Media: Eyecatch & YouTube */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-slate-100">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                  <span>アイキャッチ画像</span>
                </label>
                <label className="text-[11px] font-semibold text-orange-700 hover:underline cursor-pointer">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleImageFileSelect}
                    className="hidden"
                  />
                  {uploadingImage ? 'アップロード中...' : '画像をアップロード'}
                </label>
              </div>
              <input
                type="text"
                value={form.eyecatchImage}
                onChange={(e) => setForm((p) => ({ ...p, eyecatchImage: e.target.value }))}
                placeholder="https://... または /images/legacy/..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
              />
              {safeImageUrl && (
                <img
                  src={safeImageUrl}
                  alt="アイキャッチプレビュー"
                  className="w-full h-32 object-cover rounded-lg border border-slate-200 bg-slate-50"
                />
              )}
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-slate-500" />
                <span>YouTube動画URL（任意・埋め込み表示）</span>
              </label>
              <input
                type="url"
                value={form.videoUrl}
                onChange={(e) => setForm((p) => ({ ...p, videoUrl: e.target.value }))}
                placeholder="https://www.youtube.com/watch?v=O6_rBdGgPEw"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
              />
              {parsedVideo && parsedVideo.provider === 'youtube' && (
                <div className="aspect-video w-full rounded-lg overflow-hidden border border-slate-200 bg-black">
                  <iframe
                    src={parsedVideo.embedUrl}
                    title="YouTubeプレビュー"
                    className="w-full h-full"
                    allowFullScreen
                  />
                </div>
              )}
            </div>
          </div>

          {/* Lightweight Non-Blocking SEO Check */}
          <div
            data-testid="ashista-seo-check"
            className={`rounded-lg border px-3.5 py-2.5 text-xs ${
              seoCheck.ok
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-amber-200 bg-amber-50/80 text-amber-950'
            }`}
          >
            {seoCheck.ok ? (
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>SEO基本項目チェック：不足なし</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>SEO不足チェック（{seoCheck.warnings.length}件・保存や公開はそのまま可能です）</span>
                  </span>
                </div>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pl-5 list-disc text-[11px] text-amber-900">
                  {seoCheck.warnings.map((w) => (
                    <li key={w.code}>
                      <span className="font-semibold">{w.label}：</span>
                      {w.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Body Editor / Preview */}
          <div className="space-y-2 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                本文（HTML または ## 見出し・テキスト） <span className="text-rose-600">*</span>
              </label>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setBodyTab('edit')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    bodyTab === 'edit' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  編集
                </button>
                <button
                  type="button"
                  onClick={() => setBodyTab('preview')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    bodyTab === 'preview' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  プレビュー
                </button>
              </div>
            </div>

            {bodyTab === 'edit' ? (
              <textarea
                rows={12}
                value={form.bodyHtml}
                onChange={(e) => setForm((p) => ({ ...p, bodyHtml: e.target.value }))}
                placeholder={'<h2>1. 大垣市で生前整理を進めるポイント</h2>\n<p>本文...</p>'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs font-mono leading-relaxed focus:outline-none focus:border-orange-500"
              />
            ) : (
              <div className="min-h-[240px] rounded-lg border border-slate-200 bg-slate-50/40 p-4 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {form.bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || '本文がまだ入力されていません。'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
