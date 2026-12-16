import React, { useState } from 'react';
import {
  X,
  Coins,
  Settings,
  History,
  Check,
  AlertCircle,
  RotateCcw,
  Clock,
  Sparkles,
  HelpCircle,
} from 'lucide-react';
import { ModelPricingRate, TokenUsageRecord } from '../types';

interface PricingSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  pricingRates: ModelPricingRate[];
  tokenUsageRecords: TokenUsageRecord[];
  onSavePricingRates: (rates: ModelPricingRate[]) => void;
  onClearUsageRecords?: () => void;
}

export const PricingSettingsModal: React.FC<PricingSettingsModalProps> = ({
  isOpen,
  onClose,
  pricingRates,
  tokenUsageRecords,
  onSavePricingRates,
  onClearUsageRecords,
}) => {
  const [activeTab, setActiveTab] = useState<'settings' | 'history'>('settings');

  // Active rate for gemini-3.8-flash
  const currentRate =
    pricingRates.find((r) => r.model === 'gemini-3.8-flash') || pricingRates[0] || {
      model: 'gemini-3.8-flash',
      currency: 'JPY' as const,
      inputPricePerMillion: 75,
      outputPricePerMillion: 300,
      updatedAt: Date.now(),
    };

  const [currency, setCurrency] = useState<'JPY' | 'USD'>(currentRate.currency || 'JPY');
  const [inputPrice, setInputPrice] = useState<string>(
    currentRate.inputPricePerMillion !== null && currentRate.inputPricePerMillion !== undefined
      ? String(currentRate.inputPricePerMillion)
      : ''
  );
  const [outputPrice, setOutputPrice] = useState<string>(
    currentRate.outputPricePerMillion !== null && currentRate.outputPricePerMillion !== undefined
      ? String(currentRate.outputPricePerMillion)
      : ''
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  if (!isOpen) return null;

  const handleSave = () => {
    setFormError(null);
    const parsedInput = inputPrice.trim() === '' ? null : Number(inputPrice);
    const parsedOutput = outputPrice.trim() === '' ? null : Number(outputPrice);

    if (
      (parsedInput !== null && isNaN(parsedInput)) ||
      (parsedOutput !== null && isNaN(parsedOutput))
    ) {
      setFormError('単価には半角数字を入力してください。');
      return;
    }

    const updatedRates: ModelPricingRate[] = [
      {
        model: 'gemini-3.8-flash',
        currency,
        inputPricePerMillion: parsedInput,
        outputPricePerMillion: parsedOutput,
        updatedAt: Date.now(),
      },
    ];

    onSavePricingRates(updatedRates);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 4000);
  };

  const handleUnsetRate = () => {
    setFormError(null);
    setInputPrice('');
    setOutputPrice('');
    const updatedRates: ModelPricingRate[] = [
      {
        model: 'gemini-3.8-flash',
        currency,
        inputPricePerMillion: null,
        outputPricePerMillion: null,
        updatedAt: Date.now(),
      },
    ];
    onSavePricingRates(updatedRates);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 4000);
  };

  const handlePresetRecommend = () => {
    setCurrency('JPY');
    setInputPrice('75');
    setOutputPrice('300');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-900">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
              <Coins className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <span>AIモデル単価設定 & 利用量履歴</span>
              </h2>
              <p className="text-[11px] text-slate-500">
                100万トークンあたりの目安単価の設定と、呼び出し単位の実測トークン履歴
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded-lg cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-1 border-b border-slate-200 flex items-center gap-2 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'settings'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>モデル単価設定</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'history'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>呼び出し単位の履歴 ({tokenUsageRecords.length}件)</span>
          </button>
        </div>

        {/* Tab 1: Pricing Settings */}
        {activeTab === 'settings' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {formError && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  {formError}
                </span>
                <button type="button" onClick={() => setFormError(null)} aria-label="エラーを閉じる" className="p-1 text-rose-500 hover:text-rose-800 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {saveSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>単価設定を更新しました。今後のAPI呼び出しに反映されます。</span>
                </span>
                <button type="button" onClick={() => setSaveSuccess(false)} aria-label="通知を閉じる" className="p-1 text-emerald-500 hover:text-emerald-800 cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Model Card */}
            <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                    <span>モデル: gemini-3.8-flash</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold border border-purple-200">
                      既定モデル
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    現在の料金表更新日:{' '}
                    {currentRate.updatedAt
                      ? new Date(currentRate.updatedAt).toLocaleString('ja-JP')
                      : '未更新'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handlePresetRecommend}
                  className="text-[11px] text-purple-600 hover:text-purple-700 font-medium underline cursor-pointer"
                >
                  公表標準レートをセット
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    通貨単位
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as 'JPY' | 'USD')}
                    className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-purple-500 cursor-pointer shadow-2xs"
                  >
                    <option value="JPY">日本円 (JPY / ¥)</option>
                    <option value="USD">米ドル (USD / $)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    入力単価 (100万トークンあたり)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="any"
                      value={inputPrice}
                      onChange={(e) => setInputPrice(e.target.value)}
                      placeholder="未設定 (空欄)"
                      className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                    />
                    <span className="absolute right-3 top-2 text-[11px] text-slate-400">
                      {currency === 'JPY' ? '円' : '$'}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">空欄の場合は「料金未設定」</p>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    出力単価 (100万トークンあたり)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="any"
                      value={outputPrice}
                      onChange={(e) => setOutputPrice(e.target.value)}
                      placeholder="未設定 (空欄)"
                      className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-purple-500 shadow-2xs"
                    />
                    <span className="absolute right-3 top-2 text-[11px] text-slate-400">
                      {currency === 'JPY' ? '円' : '$'}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">空欄の場合は「料金未設定」</p>
                </div>
              </div>

              {/* Status Display Preview */}
              <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs flex items-center justify-between shadow-2xs">
                <span className="text-slate-600">現在の計算設定ステータス:</span>
                <span className="font-bold">
                  {inputPrice.trim() !== '' && outputPrice.trim() !== '' ? (
                    <span className="text-emerald-700">
                      有効 ({currency === 'JPY' ? '¥' : '$'}
                      {inputPrice}/1M入, {currency === 'JPY' ? '¥' : '$'}
                      {outputPrice}/1M出)
                    </span>
                  ) : (
                    <span className="text-amber-700">単価未設定（料金目安は計算されません）</span>
                  )}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={handleUnsetRate}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 border border-rose-200 cursor-pointer transition-colors"
              >
                単価をクリアして「料金未設定」にする
              </button>

              <button
                type="button"
                onClick={handleSave}
                className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
              >
                単価設定を保存
              </button>
            </div>

            <details className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-800">
              <summary className="cursor-pointer font-semibold text-amber-900 select-none">
                表示料金についての注意事項を開く
              </summary>
              <p className="mt-2 leading-relaxed text-[11px] text-amber-700">
                本アプリでの料金表示は、API応答に含まれる「実測トークン数」と上記単価から算出した【料金目安】です。Google Cloud / AI Studioの請求確定額とは区別され、無料枠の適用有無は判定できないため実際の請求額を示すものではありません。
              </p>
            </details>
          </div>
        )}

        {/* Tab 2: Call History */}
        {activeTab === 'history' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>呼び出し単位の実測トークン履歴 (直近{tokenUsageRecords.length}件)</span>
              {onClearUsageRecords && tokenUsageRecords.length > 0 && (
                confirmClearHistory ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-rose-700 font-semibold">すべてリセットしますか？</span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearUsageRecords();
                        setConfirmClearHistory(false);
                      }}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      クリア
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearHistory(false)}
                      className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-600 text-[11px] cursor-pointer"
                    >
                      戻る
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(true)}
                    className="text-rose-600 hover:underline cursor-pointer"
                  >
                    履歴をクリア
                  </button>
                )
              )}
            </div>

            {tokenUsageRecords.length === 0 ? (
              <div className="p-8 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                利用履歴はまだ記録されていません。チャットやAIキャラクター作成を行うと自動記録されます。
              </div>
            ) : (
              <div className="space-y-2">
                {tokenUsageRecords.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-xl bg-white border border-slate-200 text-xs space-y-1.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{r.endpointName}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono border border-slate-200">
                          {r.model}
                        </span>
                        {r.status === 'acquired' ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                            取得済
                          </span>
                        ) : (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                            未取得
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {new Date(r.timestamp).toLocaleString('ja-JP')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between flex-wrap gap-2 text-[11px]">
                      <div className="text-slate-700">
                        {r.status === 'acquired' ? (
                          <>
                            <span className="font-semibold text-purple-700">
                              合計: {(r.totalTokens ?? 0).toLocaleString()} tokens
                            </span>
                            <span className="text-slate-300 mx-1.5">|</span>
                            <span>入力: {(r.promptTokens ?? 0).toLocaleString()}</span>
                            <span className="text-slate-300 mx-1.5">/</span>
                            <span>出力: {(r.candidatesTokens ?? 0).toLocaleString()}</span>
                          </>
                        ) : (
                          <span className="text-amber-700">使用量メタデータ未取得</span>
                        )}
                      </div>

                      <div className="text-right">
                        {r.estimatedCost !== null && r.estimatedCost !== undefined ? (
                          <span className="font-bold text-emerald-700">
                            目安: {r.rateSnapshot?.currency === 'USD' ? '$' : '¥'}
                            {r.estimatedCost < 0.01
                              ? r.estimatedCost.toFixed(4)
                              : r.estimatedCost.toFixed(2)}
                          </span>
                        ) : (
                          <span className="text-slate-400">料金未設定</span>
                        )}
                      </div>
                    </div>

                    {r.rateSnapshot && (
                      <div className="text-[10px] text-slate-500 border-t border-slate-100 pt-1 flex items-center justify-between">
                        <span>
                          呼び出し時単価:{' '}
                          {r.rateSnapshot.inputPricePerMillion !== null
                            ? `${r.rateSnapshot.currency === 'USD' ? '$' : '¥'}${r.rateSnapshot.inputPricePerMillion}/1M入, ${r.rateSnapshot.currency === 'USD' ? '$' : '¥'}${r.rateSnapshot.outputPricePerMillion}/1M出`
                            : '未設定'}
                        </span>
                        <span>
                          単価更新日:{' '}
                          {new Date(r.rateSnapshot.rateUpdatedAt).toLocaleDateString('ja-JP')}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-white flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 cursor-pointer transition-colors shadow-2xs"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
