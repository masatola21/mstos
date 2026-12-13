/**
 * MST AI経営OS 共通ステータスバッジスタイル定義
 * 添付プロトタイプに準拠したカラーリング
 */
export function getStatusBadgeClass(status: string | null | undefined): string {
  const s = String(status || '').trim();
  if (!s) return 'bg-slate-100 text-slate-600 border-slate-200';

  // 成功・受注・成約・締結・契約中・有効（緑）
  if (/^(active|成約|受注|締結|締結済み|契約中|契約済み|有効|完了|販売中|レポート発行|レポート発行済|回答完了|公開中|配信中|有)$/.test(s)) {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200/80 font-semibold';
  }

  // 面談予約確定・日程確定・初回面談（スカイブルー）
  if (/^(面談予約済|日程確定|初回面談)$/.test(s)) {
    return 'bg-sky-50 text-sky-800 border-sky-200/80 font-semibold';
  }

  // 面談実施完了・ヒアリング・Web反響初期（インディゴ）
  if (/^(面談実施済|面談完了|ヒアリング済|相談申込|資料請求|診断申込)$/.test(s)) {
    return 'bg-indigo-50 text-indigo-800 border-indigo-200/80 font-semibold';
  }

  // 進行中・提案・見積・交渉・新規（MSTパープル）
  if (/^(商談|商談中|商談化|進行中|提案済|要件提案|提案中|見積提示|見積提出|最終交渉|新規|アプローチ中|作成中|準備中|友だち)$/.test(s)) {
    return 'bg-purple-50 text-purple-700 border-purple-200/80 font-semibold';
  }

  // 検討中・確認待ち・再調整・保留・申込済み（黄・アンバー）
  if (/^(draft|日程再調整|再調整待ち|検討中|確認待ち|未確認|未着手|追客中|診断希望|診断案内済み|承認待ち|保留|確認中|修正依頼|申込済み)$/.test(s)) {
    return 'bg-amber-50 text-amber-800 border-amber-200/80 font-semibold';
  }

  // 失注・見送り・取消・ブロック・エラー（赤・ローズ）
  if (/^(inactive|archived|失注|失注・対象外|見送り|取消|キャンセル|ブロック|解除|期限切れ|未完了|無効|販売停止|解約)$/.test(s)) {
    return 'bg-rose-50 text-rose-700 border-rose-200/80 font-semibold';
  }

  // 下書き・未設定・通常（グレー）
  return 'bg-slate-100 text-slate-600 border-slate-200 font-medium';
}

export function formatStatusLabel(status: string | null | undefined, tableKey?: string): string {
  const s = String(status || '').trim();
  if (!s) return '';
  if (s === 'active') return tableKey === 'customers' ? '契約中' : '販売中';
  if (s === 'inactive') return tableKey === 'customers' ? '停止・解約' : '販売停止';
  if (s === 'draft') return tableKey === 'products' ? '準備中' : '下書き';
  if (s === 'archived') return '保管済み';
  if (s === 'approved') return '承認済み';
  if (s === 'sent') return '送信済み';
  if (s === 'issued') return '発行済み';
  if (s === 'paid') return '入金済み';
  if (s === 'overdue') return '期限超過';
  if (s === 'completed') return '完了';
  if (s === 'planned') return '予定';
  if (s === 'awaiting_approval') return '承認待ち';
  if (s === 'published') return '公開中';
  return s;
}

