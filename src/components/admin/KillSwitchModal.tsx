import React, { useEffect, useState } from 'react';
import { ShieldAlert, X, RefreshCw, Play, Pause } from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { formatHumanError } from '../../utils/humanErrorMessage';

export interface AutomationControlEntry {
  target: string;
  paused: boolean;
  reason?: string;
}

interface KillSwitchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onControlsUpdated?: (controls: AutomationControlEntry[]) => void;
}

export const KillSwitchModal: React.FC<KillSwitchModalProps> = ({
  isOpen,
  onClose,
  onControlsUpdated,
}) => {
  const [automationControls, setAutomationControls] = useState<AutomationControlEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingTarget, setUpdatingTarget] = useState<string | null>(null);
  const [reasonInput, setReasonInput] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string; detail?: string } | null>(null);

  const loadControls = async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/automation-controls', { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (Array.isArray(data.controls)) {
        setAutomationControls(data.controls);
        onControlsUpdated?.(data.controls);
      }
    } catch (err) {
      const formatted = formatHumanError(err, '現在の稼働状態を取得できませんでした。');
      setNotice({ type: 'error', text: formatted.summary, detail: formatted.technicalDetail });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setNotice(null);
      void loadControls();
    }
  }, [isOpen]);

  const handleToggleKillSwitch = async (target: 'all' | 'ai' | 'send' | 'billing', nextPaused: boolean) => {
    setUpdatingTarget(target);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/automation-controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          target,
          paused: nextPaused,
          reason: reasonInput.trim() || (nextPaused ? '管理者による手動緊急停止' : '手動再開'),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.controls)) {
        setAutomationControls(data.controls);
        onControlsUpdated?.(data.controls);
      } else {
        await loadControls();
      }
      setNotice({
        type: 'success',
        text: data.message || (nextPaused ? '緊急停止を実行しました。' : '稼働を再開しました。'),
      });
      window.setTimeout(() => setNotice((prev) => (prev?.type === 'success' ? null : prev)), 4000);
    } catch (err) {
      const formatted = formatHumanError(err, '停止・再開の切り替えに失敗しました。');
      setNotice({ type: 'error', text: formatted.summary, detail: formatted.technicalDetail });
    } finally {
      setUpdatingTarget(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-rose-100 text-rose-700">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">自動化緊急停止（キルスイッチ）</h3>
              <p className="text-xs text-slate-500">
                誤動作防止・メンテナンス時に、対象の自動処理だけを即座に停止・再開できます
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {notice && (
          <div
            className={`mx-6 mt-4 p-3 rounded-lg text-xs font-medium space-y-1.5 border ${
              notice.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-slate-400 hover:text-slate-600 shrink-0 cursor-pointer"
                aria-label="通知を閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {notice.detail && (
              <details className="text-[11px] text-rose-700">
                <summary className="cursor-pointer font-semibold">技術詳細を表示</summary>
                <pre className="mt-1 p-2 rounded bg-rose-100/70 whitespace-pre-wrap break-all font-mono text-[10px]">
                  {notice.detail}
                </pre>
              </details>
            )}
          </div>
        )}

        <div className="p-6 space-y-4">
          {loading && automationControls.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-slate-400" />
              <span>現在の稼働状態を読み込んでいます...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { id: 'all' as const, title: 'システム全体停止', desc: 'AI・配信・請求を含む全ての自動ジョブを停止' },
                { id: 'ai' as const, title: 'AI機能のみ停止', desc: 'AI診断生成・提案書自動作成・壁打ちジョブ' },
                { id: 'send' as const, title: '外部配信のみ停止', desc: 'LINE/メール配信・Webhook・送信ジョブ' },
                { id: 'billing' as const, title: '請求自動化のみ停止', desc: '毎月の定期請求書自動生成・入金消込処理' },
              ].map((item) => {
                const ctrl = automationControls.find((c) => c.target === item.id) || { paused: false, reason: '' };
                const isTargetUpdating = updatingTarget === item.id;
                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-xl border transition-all ${
                      ctrl.paused
                        ? 'bg-rose-50/80 border-rose-300 ring-1 ring-rose-300'
                        : 'bg-slate-50/60 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-xs text-slate-900">{item.title}</h4>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{item.desc}</p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                          ctrl.paused
                            ? 'bg-rose-600 text-white'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {ctrl.paused ? '停止中' : '稼働中'}
                      </span>
                    </div>

                    {ctrl.paused && ctrl.reason && (
                      <p className="mt-2 text-[11px] text-rose-700 bg-rose-100/60 px-2 py-1 rounded">
                        理由: {ctrl.reason}
                      </p>
                    )}

                    <div className="mt-3 pt-3 border-t border-slate-200/60 flex items-center justify-end">
                      <button
                        type="button"
                        disabled={Boolean(updatingTarget)}
                        onClick={() => void handleToggleKillSwitch(item.id, !ctrl.paused)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                          ctrl.paused
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                            : 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                        }`}
                      >
                        {isTargetUpdating ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : ctrl.paused ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <Pause className="w-3.5 h-3.5" />
                        )}
                        <span>{ctrl.paused ? '稼働再開' : '緊急停止する'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              停止理由・メモ（履歴に残ります）
            </label>
            <input
              type="text"
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
              placeholder="例: 送信先リストの確認のため一時停止"
              className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>停止設定はサーバー側の自動ジョブにも即時反映されます</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
