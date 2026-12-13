import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, PlugZap } from 'lucide-react';

export interface MuseIntegrationViewProps {
  onKnowledgeOrRuleApplied?: (actionType: string) => void;
}

export const MuseIntegrationView: React.FC<MuseIntegrationViewProps> = ({
  onKnowledgeOrRuleApplied,
}) => {
  const [status, setStatus] = useState<{ enabled: boolean; mode: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/muse/status');
      const data = await res.json().catch(() => ({}));
      setStatus({
        enabled: Boolean(data?.enabled),
        mode: String(data?.mode || 'standby'),
      });
    } catch {
      setStatus({ enabled: false, mode: 'standby' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PlugZap className="h-5 w-5 text-purple-600" />
            <div>
              <h1 className="text-lg font-bold text-slate-900">外部AI連携API・承認設定</h1>
              <p className="text-xs text-slate-500">
                外部AIからの資料・記事・ナレッジ連携リクエストの状態を確認します（認証キーはサーバー環境変数で保護されています）。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadStatus();
              onKnowledgeOrRuleApplied?.('knowledge_update');
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>状態を再同期</span>
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              {status?.enabled ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-amber-600" />
              )}
              <span>サーバー連携ステータス</span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-slate-900">
              {loading ? '確認中…' : status?.enabled ? '接続有効（トークン設定済）' : '待機中（未設定・マスク保護）'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              セキュリティ保護のため、トークンやWebhookシークレットの値は画面上に表示しません。
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="text-xs font-bold text-slate-800">連携対象</div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              マーケティング資産・ナレッジ・承認待ちタスクへの自動反映に対応しています。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
