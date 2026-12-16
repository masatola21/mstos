import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, ExternalLink, Save } from 'lucide-react';
import { ModalShell } from '../ModalShell';
import { ModelSettingEditor, useProviderStatus } from './ModelSettingEditor';
import { AI_PROVIDERS, AIModelSetting, sanitizeModelSetting } from '../../data/aiModels';

interface ModelSettingsModalProps {
  defaultSetting: AIModelSetting;
  onSave: (setting: AIModelSetting) => void;
  onClose: () => void;
}

export const ModelSettingsModal: React.FC<ModelSettingsModalProps> = ({ defaultSetting, onSave, onClose }) => {
  const { providers, failed } = useProviderStatus();
  const [setting, setSetting] = useState<AIModelSetting>(defaultSetting);
  const [error, setError] = useState('');

  const handleSave = () => {
    const cleaned = sanitizeModelSetting(setting);
    if (!cleaned) {
      setError('モデル名が正しくありません。半角の英数字と . _ : / - のみ使えます。');
      return;
    }
    onSave(cleaned);
  };

  return (
    <ModalShell title="AIモデル設定" onClose={onClose} maxWidthClass="max-w-2xl">
      <div className="space-y-5 p-5 sm:p-6 text-slate-900">
        <div className="pr-10">
          <h2 className="text-lg font-extrabold text-slate-900">AIモデル設定</h2>
          <p className="mt-1 text-xs text-slate-500">
            個別に設定していない役割・登録済みAIは、ここで選んだモデルを使います。役割ごとの指定は「役割AI」の詳細設定から行えます。
          </p>
        </div>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
          <h3 className="text-sm font-bold text-slate-900">デフォルトのモデル</h3>
          <ModelSettingEditor value={setting} onChange={setSetting} statuses={providers} />
        </section>

        <details className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 text-xs">
          <summary className="cursor-pointer font-bold text-slate-800 select-none">
            サーバーのAPIキー接続状況・補足を開く
          </summary>
          <div className="mt-3 space-y-3">
            {failed && <p className="text-xs text-amber-700">サーバーから設定状況を取得できませんでした。</p>}
            {!providers && !failed && <p className="text-xs text-slate-500">確認中…</p>}
            {providers?.map((provider) => (
              <div key={provider.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 text-slate-800">
                  {provider.configured ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                  )}
                  {provider.label}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 border border-slate-200">{provider.envKey}</code>
                </span>
                <span className="flex items-center gap-3">
                  <span className={provider.configured ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    {provider.configured ? '設定済み' : '未設定'}
                  </span>
                  <a href={AI_PROVIDERS[provider.id].pricingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-purple-600 hover:text-purple-700 font-medium">
                    料金・上限 <ExternalLink className="h-3 w-3" />
                  </a>
                </span>
              </div>
            ))}
            <p className="text-[11px] leading-5 text-slate-500 pt-1">
              キーはブラウザには保存されず、サーバーの環境変数（Vercel等）で管理します。<code className="px-1 bg-slate-100 rounded border border-slate-200">GROQ_API_KEY</code> や <code className="px-1 bg-slate-100 rounded border border-slate-200">OPENROUTER_API_KEY</code> を設定しておくと、Gemini高負荷時に自動で別プロバイダーへ迂回します。
            </p>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-5 text-amber-800">
              各社の無料枠には回数・速度・利用できるモデルの制限があり、提供条件は予告なく変わります。最新の条件は各社のリンクでご確認ください。
            </p>
          </div>
        </details>

        {error && <p role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer">
            キャンセル
          </button>
          <button type="button" onClick={handleSave} className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2 text-xs font-bold text-white hover:bg-purple-700 shadow-xs transition-colors cursor-pointer">
            <Save className="h-3.5 w-3.5" /> 保存
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
