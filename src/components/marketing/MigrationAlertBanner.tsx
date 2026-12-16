import React, { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, Database, ExternalLink, RefreshCw } from 'lucide-react';
import { MIGRATION_FILE_NAME, MIGRATION_SQL } from '../../services/marketingAssetService';

export const MigrationAlertBanner: React.FC<{
  onRefresh?: () => void;
  compact?: boolean;
}> = ({ onRefresh, compact = false }) => {
  const [copied, setCopied] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [checking, setChecking] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MIGRATION_SQL);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  };

  const handleRefresh = async () => {
    setChecking(true);
    try {
      await onRefresh?.();
    } finally {
      setTimeout(() => setChecking(false), 500);
    }
  };

  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 shrink-0 text-amber-600" />
          <span>クラウド保管先が未設定のため、端末内へ一時保存しています。</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-1 font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copied ? '設定コードをコピー済み' : '管理者用設定をコピー'}
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={handleRefresh}
              disabled={checking}
              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-1 text-amber-900 hover:bg-amber-100 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
              再確認
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-amber-100 p-2 text-amber-700 border border-amber-200">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-semibold text-amber-950 flex items-center gap-2">
              クラウド保管庫の初期設定が必要です
              <span className="rounded bg-white border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                現在はローカル保存モード
              </span>
            </h3>
            <p className="mt-1 text-xs text-amber-900 leading-relaxed">
              システム管理者がクラウド保管先の初期設定を完了すると、他端末との共有や共有リンク発行が使えるようになります。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSql(!showSql)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            {showSql ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showSql ? '管理者向け設定を閉じる' : '管理者向け設定を表示'}
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={handleRefresh}
              disabled={checking}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin text-amber-600' : ''}`} />
              再確認
            </button>
          )}
        </div>
      </div>

      {showSql && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>対象設定: {MIGRATION_FILE_NAME}（データベースのSQLエディタで実行）</span>
            <button
              type="button"
              onClick={handleCopy}
              className="text-purple-700 hover:underline inline-flex items-center gap-1 font-medium cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {copied ? 'コピー済み' : 'セットアップSQLをコピー'}
            </button>
          </div>
          <pre className="max-h-56 overflow-auto rounded bg-slate-900 p-2.5 text-[11px] font-mono text-slate-100 select-all">
            {MIGRATION_SQL}
          </pre>
        </div>
      )}
    </div>
  );
};
