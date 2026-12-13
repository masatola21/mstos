import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, FilePlus2, Search, Trash2, Save, Download, Paperclip, Loader2, RefreshCw, X, Pencil } from 'lucide-react';
import { KnowledgeAttachment, KnowledgeCategory, KnowledgeItem } from '../types';
import { AI_WORK_MODES, AIWorkModeId } from '../../data/aiWorkModes';

interface KnowledgeHubViewProps {
  items: KnowledgeItem[];
  onSave: (item: KnowledgeItem) => void;
  onDelete: (id: string) => void;
  onSyncOfficialKnowledge?: () => { addedCount: number; updatedCount: number };
  selectedItemId?: string | null;
  onUploadAttachment: (itemId: string, file: File) => Promise<KnowledgeAttachment>;
  onDownloadAttachment: (attachment: KnowledgeAttachment) => Promise<Blob>;
  onDeleteAttachment: (attachment: KnowledgeAttachment) => Promise<void>;
}

const CATEGORIES: { id: KnowledgeCategory; label: string }[] = [
  { id: 'business', label: '事業方針・共通資料' },
  { id: 'product', label: '商品情報' },
  { id: 'customer', label: '顧客情報' },
  { id: 'decision', label: '決定事項' },
  { id: 'research', label: '調査・根拠資料' },
  { id: 'deliverable', label: '成果物' },
];

const blankItem = (): KnowledgeItem => ({
  id: `knowledge-${Date.now()}`,
  title: '',
  category: 'business',
  content: '',
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  knowledgeAccess: { scope: 'president', roleIds: [] },
});

export const KnowledgeHubView: React.FC<KnowledgeHubViewProps> = ({ items, onSave, onDelete, onSyncOfficialKnowledge, selectedItemId, onUploadAttachment, onDownloadAttachment, onDeleteAttachment }) => {
  const [activeCategory, setActiveCategory] = useState<KnowledgeCategory | 'all'>('all');
  const [activeRoleId, setActiveRoleId] = useState<AIWorkModeId | 'all'>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<KnowledgeItem | null>(null);
  const [tagText, setTagText] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [itemToDelete, setItemToDelete] = useState<KnowledgeItem | null>(null);
  const [syncNotice, setSyncNotice] = useState('');
  const lastOpenedSelection = useRef<string | null>(null);

  const handleSyncOfficial = () => {
    if (!onSyncOfficialKnowledge) return;
    const { addedCount, updatedCount } = onSyncOfficialKnowledge();
    if (addedCount === 0 && updatedCount === 0) {
      setSyncNotice('公式HP・OS初期ナレッジはすでに最新です。');
    } else {
      setSyncNotice(`公式HP・OS初期ナレッジを取り込みました（新規 ${addedCount}件 / 更新 ${updatedCount}件）。`);
    }
    window.setTimeout(() => setSyncNotice(''), 4000);
  };

  const saveMarkdown = (item: KnowledgeItem) => {
    const safeTitle = item.title.trim().replace(/[\\/:*?"<>|]/g, '_') || 'knowledge';
    const tags = item.tags.length ? `\n\nタグ: ${item.tags.join(', ')}` : '';
    const markdown = `# ${item.title}\n\n分類: ${CATEGORIES.find((category) => category.id === item.category)?.label || item.category}${tags}\n\n${item.content}`;
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${safeTitle}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const uploadAttachments = async (fileList: FileList | null) => {
    if (!editing || !fileList?.length) return;
    if (!items.some((item) => item.id === editing.id)) {
      setAttachmentError('先にタイトルと本文を保存してから、ファイルを添付してください。');
      return;
    }
    setAttachmentError('');
    setIsUploading(true);
    try {
      let updated = editing;
      for (const file of Array.from(fileList)) {
        const attachment = await onUploadAttachment(editing.id, file);
        updated = { ...updated, attachments: [...(updated.attachments || []), attachment], updatedAt: Date.now() };
        setEditing(updated);
        onSave(updated);
      }
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : 'ファイルを添付できませんでした。');
    } finally {
      setIsUploading(false);
    }
  };

  const downloadAttachment = async (attachment: KnowledgeAttachment) => {
    try {
      const blob = await onDownloadAttachment(attachment);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = attachment.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : 'ファイルをダウンロードできませんでした。');
    }
  };

  const removeAttachment = async (attachment: KnowledgeAttachment) => {
    if (!editing) return;
    setAttachmentError('');
    try {
      await onDeleteAttachment(attachment);
      const updated = { ...editing, attachments: (editing.attachments || []).filter((item) => item.id !== attachment.id), updatedAt: Date.now() };
      setEditing(updated);
      onSave(updated);
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : 'ファイルを削除できませんでした。');
    }
  };

  useEffect(() => {
    if (!selectedItemId || lastOpenedSelection.current === selectedItemId) return;
    const selectedItem = items.find((item) => item.id === selectedItemId);
    if (!selectedItem) return;
    lastOpenedSelection.current = selectedItemId;
    setActiveCategory('all');
    setQuery('');
    setAttachmentError('');
    setEditing({ ...selectedItem });
    setTagText(selectedItem.tags.join(', '));
  }, [selectedItemId, items]);

  useEffect(() => {
    if (!editing && !itemToDelete) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (itemToDelete) {
        setItemToDelete(null);
        return;
      }
      if (editing) {
        setEditing(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editing, itemToDelete]);

  const visibleItems = useMemo(() => items.filter((item) => {
    const categoryMatches = activeCategory === 'all' || item.category === activeCategory;
    const access = item.knowledgeAccess;
    const roleMatches = activeRoleId === 'all'
      || (activeRoleId === 'president'
        ? !access || access.scope === 'all' || access.scope === 'president' || access.scope === 'roles'
        : Boolean(access && (access.scope === 'all' || (access.scope === 'roles' && (access.roleIds || []).includes(activeRoleId)))));
    const text = `${item.title} ${item.content} ${item.tags.join(' ')}`.toLowerCase();
    return categoryMatches && roleMatches && text.includes(query.toLowerCase());
  }), [items, activeCategory, activeRoleId, query]);

  const startNew = () => {
    setAttachmentError('');
    setEditing(blankItem());
    setTagText('');
  };
  const startEdit = (item: KnowledgeItem) => {
    setAttachmentError('');
    setEditing({ ...item });
    setTagText(item.tags.join(', '));
  };
  const save = () => {
    if (!editing?.title.trim() || !editing.content.trim()) return;
    onSave({ ...editing, title: editing.title.trim(), tags: tagText.split(',').map((tag) => tag.trim()).filter(Boolean), updatedAt: Date.now() });
    setEditing(null);
  };

  const isExistingEditingItem = Boolean(editing && items.some((item) => item.id === editing.id));

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
        <div>
          <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">社内ナレッジ保管庫（AI参照情報）</h1>
          <p className="mt-1 text-xs text-slate-500">
            AIが意思決定・対話・文面作成で参照する社内ナレッジ・事業情報・規程等を蓄積します。カードをクリックするとそのまま編集画面が開きます。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
          {onSyncOfficialKnowledge && (
            <button
              type="button"
              onClick={handleSyncOfficial}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 flex items-center gap-1.5 hover:bg-slate-50 transition cursor-pointer shadow-2xs"
              title="公式HP・LP・OSの基本情報から作成した標準ナレッジを取り込み・最新化します"
            >
              <RefreshCw className="w-3.5 h-3.5 text-purple-600" />
              公式HP・OSナレッジを取込
            </button>
          )}
          <button onClick={startNew} className="shrink-0 rounded-md bg-purple-600 px-3 py-1.5 text-xs font-medium text-white flex items-center gap-1.5 hover:bg-purple-700 transition cursor-pointer"><FilePlus2 className="w-3.5 h-3.5" />資料を追加</button>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {syncNotice}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1"><Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="タイトル・本文・タグを検索" className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs" /></div>
        <select value={activeCategory} onChange={(e) => setActiveCategory(e.target.value as KnowledgeCategory | 'all')} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs">
          <option value="all">すべての分類</option>
          {CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
        </select>
        <select value={activeRoleId} onChange={(e) => setActiveRoleId(e.target.value as AIWorkModeId | 'all')} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs">
          <option value="all">すべての担当AI</option>
          {AI_WORK_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}が参照できる資料</option>)}
        </select>
      </div>

      <div className="grid md:grid-cols-2 gap-3">
        {visibleItems.map((item) => {
          const previewText = String(item.content || '')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/^\s*[-*+]\s+/gm, '・')
            .replace(/^\s*\d+\.\s+/gm, '')
            .replace(/^\s*>\s*/gm, '')
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/(\*\*|__|\*|_|~~|`)/g, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          return (
          <article
            key={item.id}
            role="button"
            tabIndex={0}
            aria-label={`${item.title} を編集`}
            onClick={() => startEdit(item)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                startEdit(item);
              }
            }}
            className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-purple-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-purple-500/40 transition cursor-pointer flex flex-col justify-between"
          >
            <div>
              <div className="flex justify-between gap-3">
                <div className="text-left min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-purple-700 font-semibold">{CATEGORIES.find((category) => category.id === item.category)?.label} · {(item.knowledgeAccess?.scope || 'president') === 'president' ? 'AI社長のみ' : item.knowledgeAccess?.scope === 'roles' ? 'AI社長と指定役割' : '全AI共通'}</span>
                  </div>
                  <h2 className="font-bold text-slate-900 group-hover:text-purple-700 transition-colors truncate mt-0.5">{item.title}</h2>
                  {item.sourceTaskId && <span className="mt-1 inline-block text-[10px] text-emerald-700 font-medium bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">タスク成果物 · {item.sourceRoleId || '担当AI'}</span>}
                  {!!item.attachments?.length && <span className="mt-1 ml-1 inline-block text-[10px] text-purple-700 font-medium bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">添付 {item.attachments.length}件</span>}
                </div>
                <div className="flex shrink-0 items-start gap-1">
                  <span
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 group-hover:text-purple-700 group-hover:bg-purple-50 transition-colors"
                    aria-hidden="true"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>編集</span>
                  </span>
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); saveMarkdown(item); }}
                    title="Markdownをダウンロード"
                    className="p-2 text-slate-400 hover:text-purple-600 cursor-pointer rounded-lg hover:bg-slate-50"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); setItemToDelete(item); }}
                    title="削除"
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer rounded-lg hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-500 whitespace-pre-wrap line-clamp-4">{previewText}</p>
            </div>
            <div className="flex flex-wrap gap-1 mt-3">
              {item.tags.length > 0 ? (
                item.tags.map((tag) => <span key={tag} className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] text-slate-600">#{tag}</span>)
              ) : (
                <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] text-amber-700 font-medium">タグ未設定（クリックで設定）</span>
              )}
            </div>
          </article>
          );
        })}
        {visibleItems.length === 0 && <div className="md:col-span-2 rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400 bg-white">資料はまだありません。最初の方針書やMDを登録できます。</div>}
      </div>

      {/* Direct Edit / Create Modal Screen */}
      {editing && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-3 sm:p-6 backdrop-blur-[2px]"
          role="presentation"
          onClick={() => setEditing(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="knowledge-editor-title"
            className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-purple-50 border border-purple-200 text-purple-600 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 id="knowledge-editor-title" className="text-sm font-bold text-slate-900 truncate">
                    {isExistingEditingItem ? 'ナレッジを編集' : '新しいナレッジを追加'}
                  </h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    {isExistingEditingItem ? (editing.title || '無題のナレッジ') : 'AI社長・役割AIが参照する社内情報を登録します'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
                aria-label="編集画面を閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">タイトル</label>
                <input
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  placeholder="タイトル（例：事業方針.md）"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">分類</label>
                  <select
                    value={editing.category}
                    onChange={(e) => setEditing({ ...editing, category: e.target.value as KnowledgeCategory })}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  >
                    {CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">タグ</label>
                  <input
                    value={tagText}
                    onChange={(e) => setTagText(e.target.value)}
                    placeholder="タグ（カンマ区切り）"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                </div>
              </div>

              <label className="block text-xs font-semibold text-slate-700">
                AIの参照範囲
                <select
                  value={editing.knowledgeAccess?.scope || 'president'}
                  onChange={(e) => setEditing({ ...editing, knowledgeAccess: { ...editing.knowledgeAccess, scope: e.target.value as 'all' | 'president' | 'roles', roleIds: editing.knowledgeAccess?.roleIds || [] } })}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                >
                  <option value="all">AI社長・すべての役割AI</option>
                  <option value="president">AI社長のみ</option>
                  <option value="roles">AI社長と指定した役割AI</option>
                </select>
              </label>

              {editing.knowledgeAccess?.scope === 'roles' && (
                <fieldset className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <legend className="px-1 text-xs font-semibold text-slate-700">参照を許可する役割AI</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {AI_WORK_MODES.filter((mode) => mode.id !== 'president').map((mode) => {
                      const roleIds = editing.knowledgeAccess?.roleIds || [];
                      return (
                        <label key={mode.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={roleIds.includes(mode.id)}
                            onChange={(e) => setEditing({
                              ...editing,
                              knowledgeAccess: {
                                scope: 'roles',
                                roleIds: e.target.checked ? [...roleIds, mode.id] : roleIds.filter((id) => id !== mode.id),
                              },
                            })}
                            className="accent-purple-600"
                          />
                          {mode.avatarEmoji} {mode.label}
                        </label>
                      );
                    })}
                  </div>
                  {!editing.knowledgeAccess?.roleIds?.length && <p className="mt-2 text-[11px] text-amber-700 font-medium">役割AIを1つ以上選ぶまで、この資料は役割AIから参照されません。</p>}
                </fieldset>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">本文</label>
                <textarea
                  value={editing.content}
                  onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                  rows={12}
                  placeholder="本文を貼り付けて保存。AIは依頼内容に関連する資料を最大3件参照します。"
                  className="w-full min-h-[260px] rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 shadow-2xs"
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-700">添付ファイル</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">Supabase Storageに非公開で保存。1ファイル20MBまで。</p>
                  </div>
                  <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs transition ${isUploading || !isExistingEditingItem ? 'pointer-events-none opacity-50' : ''}`}>
                    {isUploading ? <Loader2 className="h-4 w-4 animate-spin text-purple-600" /> : <Paperclip className="h-4 w-4 text-purple-600" />}
                    {isUploading ? 'アップロード中…' : 'ファイルを添付'}
                    <input type="file" multiple className="hidden" disabled={isUploading || !isExistingEditingItem} onChange={(event) => { void uploadAttachments(event.target.files); event.currentTarget.value = ''; }} />
                  </label>
                </div>
                {(editing.attachments || []).map((attachment) => (
                  <div key={attachment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs">
                    <span className="min-w-0 truncate text-xs text-slate-700">{attachment.fileName} <span className="text-slate-400">({(attachment.size / 1024 / 1024).toFixed(2)} MB)</span></span>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void downloadAttachment(attachment)} className="inline-flex items-center gap-1 text-xs text-purple-700 font-semibold hover:text-purple-800 cursor-pointer"><Download className="h-3.5 w-3.5" />ダウンロード</button>
                      <button type="button" onClick={() => void removeAttachment(attachment)} className="text-xs text-rose-600 font-medium hover:text-rose-700 cursor-pointer">削除</button>
                    </div>
                  </div>
                ))}
                {attachmentError && <p role="alert" className="text-xs text-rose-600 font-medium">{attachmentError}</p>}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 bg-white">
              <div className="flex flex-wrap items-center gap-2">
                {isExistingEditingItem && (
                  <>
                    <button
                      type="button"
                      onClick={() => saveMarkdown(editing)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-2xs cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5 text-purple-600" />
                      <span>Markdown出力</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setItemToDelete(editing)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 transition shadow-2xs cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>削除</span>
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={!editing.title.trim() || !editing.content.trim()}
                  className="rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 flex items-center gap-2 hover:bg-purple-700 shadow-sm transition cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>保存</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {itemToDelete && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs" role="presentation" onClick={() => setItemToDelete(null)}>
          <section role="dialog" aria-modal="true" aria-labelledby="delete-knowledge-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <h2 id="delete-knowledge-title" className="text-base font-bold text-slate-900">資料を削除しますか？</h2>
            <p className="mt-3 text-sm text-slate-600">「{itemToDelete.title}」と添付ファイルを削除します。</p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setItemToDelete(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer">キャンセル</button>
              <button type="button" onClick={() => { onDelete(itemToDelete.id); if (editing?.id === itemToDelete.id) setEditing(null); setItemToDelete(null); }} className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 shadow-sm transition cursor-pointer">削除する</button>
            </div>
          </section>
        </div>
      )}
      <p className="text-[11px] text-slate-400">本文はMarkdownで書き出せます。添付ファイルはSupabase Storageに非公開で保存されます。</p>
    </div>
  );
};
