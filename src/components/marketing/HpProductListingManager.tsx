import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, Pencil, Globe, CheckCircle2, EyeOff, ChevronDown, ChevronUp, AlertTriangle } from 'lucide-react';
import { getSupabase } from '../../lib/supabaseClient';
import { HP_LEGACY_PRODUCT_IDS, HP_STATUS_OPTIONS, type HpProductStatusType } from '../../data/hpTemplateProducts';

export type HpProductRow = {
  id: string;
  record_type: string;
  title: string;
  product_id: string | null;
  status: string | null;
  payload: Record<string, string>;
  updated_at: string;
};

type Draft = {
  title: string;
  category: string;
  statusType: HpProductStatusType;
  statusLabel: string;
  desc: string;
  price: string;
  href: string;
  visible: boolean;
};

const emptyDraft = (): Draft => ({
  title: '',
  category: 'テンプレート / ガイド',
  statusType: 'available',
  statusLabel: '現在提供中',
  desc: '',
  price: '無料配布',
  href: '',
  visible: true,
});

const inputCls =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500';

const isPublished = (r: HpProductRow) => ['公開', 'published', '公開済み'].includes(r.status || r.payload?.publishStatus || '');

/**
 * 公式HP「配布資料・ツール」掲載管理（無料配布資料および将来的な有料ツール対応）。
 * 非公開の配布資料・旧構成テンプレートは既定で折りたたみアーカイブへ格納する。
 */
export const HpProductListingManager: React.FC<{
  rows: HpProductRow[];
  userId: string;
  onRowsChange: (updater: (prev: HpProductRow[]) => HpProductRow[]) => void;
  kickDeploy: () => Promise<boolean>;
}> = ({ rows, userId, onRowsChange, kickDeploy }) => {
  const products = useMemo(
    () =>
      rows
        .filter((r) => r.record_type === 'product')
        .sort((a, b) => Number(a.payload?.sortOrder || 999) - Number(b.payload?.sortOrder || 999) || a.updated_at.localeCompare(b.updated_at)),
    [rows]
  );
  const publishedProducts = useMemo(() => products.filter((r) => isPublished(r)), [products]);
  const unpublishedProducts = useMemo(() => products.filter((r) => !isPublished(r)), [products]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<HpProductRow | null>(null);
  const unpublishedLegacyRef = useRef<Set<string>>(new Set());

  const say = (msg: string, error = false) => {
    setMessage(msg);
    setIsError(error);
  };
  const deployNote = (ok: boolean) => (ok ? '（HPの再デプロイを開始しました）' : '（※HPへ反映する場合は再デプロイが必要です）');

  // 旧HP構成の4件が「公開」状態のまま残っていれば、自動で「非公開」に揃える
  useEffect(() => {
    const db = getSupabase();
    if (!db || !userId) return;
    const legacyPublished = products.filter(
      (r) => HP_LEGACY_PRODUCT_IDS.includes(r.id) && isPublished(r) && !unpublishedLegacyRef.current.has(r.id)
    );
    if (legacyPublished.length === 0) return;

    legacyPublished.forEach((r) => unpublishedLegacyRef.current.add(r.id));

    void (async () => {
      const now = new Date().toISOString();
      const updatedRows: HpProductRow[] = legacyPublished.map((r) => ({
        ...r,
        status: '非公開',
        payload: { ...(r.payload || {}), publishStatus: '非公開' },
        updated_at: now,
      }));
      const { error } = await db
        .from('mst_ai_acquisition_records')
        .upsert(updatedRows.map((r) => ({ ...r, user_id: userId })), { onConflict: 'user_id,id' });
      if (!error) {
        onRowsChange((prev) =>
          prev.map((row) => updatedRows.find((u) => u.id === row.id) || row)
        );
        say(`旧構成の${updatedRows.length}件を「非公開」に切り替えました。`);
      }
    })();
  }, [products, userId, onRowsChange]);

  const startNew = () => {
    setEditingId('new');
    setDraft(emptyDraft());
    say('');
  };

  const startEdit = (r: HpProductRow) => {
    const p = r.payload || {};
    const statusType = (['available', 'developing', 'planned'].includes(p.statusType) ? p.statusType : 'planned') as HpProductStatusType;
    setEditingId(r.id);
    setDraft({
      title: r.title,
      category: p.category || '',
      statusType,
      statusLabel: p.statusLabel || HP_STATUS_OPTIONS.find((o) => o.value === statusType)?.label || '',
      desc: p.desc || '',
      price: p.price || '',
      href: p.href || '',
      visible: isPublished(r),
    });
    say('');
  };

  const cancel = () => {
    setEditingId(null);
    setDraft(null);
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.title.trim()) return say('掲載タイトルを入力してください。', true);
    if (!draft.desc.trim()) return say('説明文を入力してください。', true);
    const href = draft.href.trim();
    if (href && !/^(https:\/\/|\/)/.test(href)) return say('リンクは https:// か、/ から始まるHP内パスで入力してください。', true);
    const db = getSupabase();
    if (!db || !userId) return say('ログイン状態を確認できません。再度ログインしてください。', true);

    const existing = products.find((r) => r.id === editingId);
    const id = existing?.id || `hpproduct-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const status = draft.visible ? '公開' : '非公開';
    const row: HpProductRow = {
      id,
      record_type: 'product',
      title: draft.title.trim(),
      product_id: null,
      status,
      payload: {
        publishStatus: status,
        category: draft.category.trim(),
        statusType: draft.statusType,
        statusLabel: draft.statusLabel.trim(),
        desc: draft.desc.trim(),
        price: draft.price.trim(),
        href,
        sortOrder: existing?.payload?.sortOrder || String(products.length + 1),
      },
      updated_at: new Date().toISOString(),
    };

    setBusy(true);
    const { error } = await db.from('mst_ai_acquisition_records').upsert({ ...row, user_id: userId }, { onConflict: 'user_id,id' });
    if (error) {
      setBusy(false);
      return say('保存できませんでした: ' + error.message, true);
    }
    onRowsChange((prev) => [row, ...prev.filter((r) => r.id !== id)]);
    const deployed = await kickDeploy();
    setBusy(false);
    cancel();
    say(`保存しました。${deployNote(deployed)}`);
  };

  const confirmRemove = async () => {
    if (!confirmDeleteTarget) return;
    const r = confirmDeleteTarget;
    const db = getSupabase();
    if (!db) return;
    setBusy(true);
    const { error } = await db.from('mst_ai_acquisition_records').delete().eq('user_id', userId).eq('id', r.id);
    if (error) {
      setBusy(false);
      setConfirmDeleteTarget(null);
      return say('削除できませんでした: ' + error.message, true);
    }
    onRowsChange((prev) => prev.filter((x) => x.id !== r.id));
    const deployed = isPublished(r) ? await kickDeploy() : true;
    setBusy(false);
    setConfirmDeleteTarget(null);
    say(`削除しました。${deployNote(deployed)}`);
  };

  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const renderProductRow = (r: HpProductRow) => {
    const published = isPublished(r);
    const isLegacy = HP_LEGACY_PRODUCT_IDS.includes(r.id);
    return (
      <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-bold text-sm text-slate-900">{r.title}</h4>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                published ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              {published ? <CheckCircle2 className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {published ? '公開中' : '非公開'}
            </span>
            {isLegacy && (
              <span className="text-[11px] font-medium text-amber-700">· 旧構成アーカイブ</span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            {r.payload?.category || 'カテゴリ未設定'} · {r.payload?.statusLabel || '-'} · {r.payload?.price || '価格表示なし'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => startEdit(r)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            <Pencil className="h-3 w-3" />
            編集
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDeleteTarget(r)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-500 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            削除
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-purple-600" />
            <h3 className="font-bold text-base text-slate-900">公式HP「配布資料・ツール」掲載管理</h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              （公開 {publishedProducts.length}件 / 非公開 {unpublishedProducts.length}件）
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 leading-relaxed">
            公式HPの配布資料・ツール枠の掲載内容を管理します。非公開アイテムは下のアーカイブに格納しています。
          </p>
        </div>
        {!draft && (
          <button
            type="button"
            onClick={startNew}
            className="inline-flex items-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            資料・ツールを追加
          </button>
        )}
      </div>

      {message && (
        <p role="status" aria-live="polite" className={`text-xs ${isError ? 'text-rose-600' : 'text-emerald-700'}`}>
          {message}
        </p>
      )}

      {draft && (
        <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4 space-y-3">
          <h4 className="text-sm font-bold text-slate-900">{editingId === 'new' ? '資料・ツールを追加' : '掲載内容を編集'}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-medium text-slate-700 sm:col-span-2">
              掲載タイトル
              <input className={inputCls} value={draft.title} onChange={(e) => update({ title: e.target.value })} />
            </label>
            <label className="text-xs font-medium text-slate-700">
              カテゴリ表示
              <input className={inputCls} value={draft.category} onChange={(e) => update({ category: e.target.value })} placeholder="例: テンプレート / ガイド / 業務ツール" />
            </label>
            <label className="text-xs font-medium text-slate-700">
              提供状況
              <select
                className={inputCls}
                value={draft.statusType}
                onChange={(e) => {
                  const statusType = e.target.value as HpProductStatusType;
                  update({ statusType, statusLabel: HP_STATUS_OPTIONS.find((o) => o.value === statusType)?.label || '' });
                }}
              >
                {HP_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700">
              形式・価格表示
              <input className={inputCls} value={draft.price} onChange={(e) => update({ price: e.target.value })} placeholder="例: 無料配布 / PDF資料 / 3,000円（税込） / 販売予定" />
            </label>
            <label className="text-xs font-medium text-slate-700">
              公開設定
              <select className={inputCls} value={draft.visible ? 'on' : 'off'} onChange={(e) => update({ visible: e.target.value === 'on' })}>
                <option value="on">公開</option>
                <option value="off">非公開</option>
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700 sm:col-span-2">
              説明文
              <textarea className={inputCls} rows={3} value={draft.desc} onChange={(e) => update({ desc: e.target.value })} />
            </label>
            <label className="text-xs font-medium text-slate-700 sm:col-span-2">
              詳細・購入リンク（任意）
              <input
                className={inputCls}
                value={draft.href}
                onChange={(e) => update({ href: e.target.value })}
                placeholder="https://... または /materials/（配布・購入・案内ページURL）"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button type="button" disabled={busy} onClick={cancel} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
              キャンセル
            </button>
            <button type="button" disabled={busy} onClick={() => void save()} className="rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs disabled:opacity-50 cursor-pointer">
              {busy ? '保存中…' : '保存する'}
            </button>
          </div>
        </div>
      )}

      {products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center">
          <p className="text-sm font-semibold text-slate-700">登録されている配布資料・ツールはまだありません。</p>
          <p className="mt-1 text-xs text-slate-500">必要に応じて「資料・ツールを追加」から登録してください。</p>
        </div>
      ) : (
        <div className="space-y-3">
          {publishedProducts.length > 0 ? (
            <div className="space-y-2">{publishedProducts.map(renderProductRow)}</div>
          ) : (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500">
              現在公開中の配布資料はありません（「非公開の配布資料アーカイブ」から確認・再公開できます）。
            </p>
          )}

          {unpublishedProducts.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/60">
              <button
                type="button"
                onClick={() => setShowArchive((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                  非公開の配布資料アーカイブ（<span className="font-mono tabular-nums">{unpublishedProducts.length}</span>件）
                </span>
                {showArchive ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
              </button>
              {showArchive && (
                <div className="space-y-2 px-3 pb-3 pt-1 border-t border-slate-200/80">
                  {unpublishedProducts.map(renderProductRow)}
                </div>
              )}
            </div>
          )}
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
                <h4 className="font-bold text-sm text-slate-900">配布資料・ツールを削除しますか？</h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  「{confirmDeleteTarget.title}」を削除します。この操作は元に戻せません。
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDeleteTarget(null)}
                className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmRemove()}
                className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {busy ? '削除中…' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
