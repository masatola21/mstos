import React, { useEffect, useState } from 'react';
import {
  Bot,
  Sliders,
  DollarSign,
  ShieldAlert,
  Download,
  Database,
  ShieldCheck,
  Building2,
  Plus,
  Edit2,
  Users,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { AI_WORK_MODES, AIWorkModeId, RoleAIOverride, resolveWorkMode } from '../../data/aiWorkModes';
import { AI_PROVIDERS, AIModelSetting, isProviderId } from '../../data/aiModels';
import { CharacterConfig } from '../../types';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { AutomationControlEntry } from './KillSwitchModal';

interface AdminSettingsViewProps {
  characters: CharacterConfig[];
  roleOverrides: Record<string, RoleAIOverride>;
  defaultModelSetting: AIModelSetting;
  onEditRole: (roleId: AIWorkModeId) => void;
  onEditCharacter: (characterId: string) => void;
  onCreateCharacter: () => void;
  onOpenModelSettings: () => void;
  onOpenPricing: () => void;
  onOpenKillSwitch: () => void;
  onOpenBackup: () => void;
  onOpenConfig: () => void;
  onOpenRls: () => void;
  onOpenProfile: () => void;
  killSwitchRefreshKey?: number;
}

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  characters,
  roleOverrides,
  defaultModelSetting,
  onEditRole,
  onEditCharacter,
  onCreateCharacter,
  onOpenModelSettings,
  onOpenPricing,
  onOpenKillSwitch,
  onOpenBackup,
  onOpenConfig,
  onOpenRls,
  onOpenProfile,
  killSwitchRefreshKey = 0,
}) => {
  const [controls, setControls] = useState<AutomationControlEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/admin/automation-controls', { headers });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (Array.isArray(data.controls) && !cancelled) {
          setControls(data.controls);
        }
      } catch {
        // non-blocking status read
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [killSwitchRefreshKey]);

  const pausedControls = controls.filter((c) => c.paused);
  const primaryProvider = defaultModelSetting.primary.provider;
  const providerLabel = isProviderId(primaryProvider)
    ? AI_PROVIDERS[primaryProvider]?.label
    : primaryProvider;

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">システム管理・AI設定</h1>
          <p className="text-xs text-slate-500 mt-1">
            AIの役割一覧・モデル設定・トークン料金・緊急停止など、日常業務では頻繁に触らない管理設定をまとめています。
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenKillSwitch}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            pausedControls.length > 0
              ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
              : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          <span>
            {pausedControls.length > 0
              ? `緊急停止中（${pausedControls.length}件）管理`
              : '自動化 緊急停止（キルスイッチ）'}
          </span>
        </button>
      </div>

      {/* Primary AI Admin Controls: モデル設定・トークン料金・基本情報 */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-purple-700">
              <Sliders className="w-4 h-4" />
              <h2 className="text-sm font-bold text-slate-900">AIモデル設定</h2>
            </div>
            <p className="text-xs text-slate-500">
              システム全体で標準利用するAIプロバイダ・モデルと自動切替先を管理します。
            </p>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 font-medium">
              現在: {providerLabel} / {defaultModelSetting.primary.model}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenModelSettings}
            className="w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            モデル設定を開く
          </button>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-emerald-700">
              <DollarSign className="w-4 h-4" />
              <h2 className="text-sm font-bold text-slate-900">トークン料金・使用状況</h2>
            </div>
            <p className="text-xs text-slate-500">
              AIの利用回数・トークン消費量・モデル別単価レートの確認と編集を行います。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPricing}
            className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold transition-colors cursor-pointer"
          >
            トークン料金を開く
          </button>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-rose-700">
              <ShieldAlert className="w-4 h-4" />
              <h2 className="text-sm font-bold text-slate-900">自動化 緊急停止状態</h2>
            </div>
            <p className="text-xs text-slate-500">
              AI自動生成・外部配信・定期請求などのバックグラウンド処理を強制停止します。
            </p>
            <div
              className={`rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-2 border ${
                pausedControls.length > 0
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {pausedControls.length > 0 ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>{pausedControls.length}件の自動処理が停止中</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>すべての自動処理は通常稼働中</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenKillSwitch}
            className="w-full py-2.5 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer"
          >
            停止スイッチを管理
          </button>
        </div>
      </section>

      {/* AI役割一覧 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-4 h-4 text-purple-600" />
              <span>AI役割一覧（業務モード別ルール・使用モデル）</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              相談やタスク実行時に選ばれる役割ごとの方針・モデルを上書き設定できます。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {AI_WORK_MODES.map((mode) => {
            const resolved = resolveWorkMode(mode, roleOverrides);
            const override = roleOverrides[mode.id];
            const modelInfo = override?.modelSetting?.primary?.model
              ? `${override.modelSetting.primary.model} (個別)`
              : `標準 (${defaultModelSetting.primary.model})`;

            return (
              <div
                key={mode.id}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3 hover:border-purple-300 transition-colors"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-lg shrink-0">{resolved.avatarEmoji}</span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{resolved.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">{resolved.name}</div>
                      </div>
                    </div>
                    {override && Object.keys(override).length > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 shrink-0">
                        調整済
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">{resolved.description}</p>
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-500 truncate">{modelInfo}</span>
                  <button
                    type="button"
                    onClick={() => onEditRole(mode.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-purple-50 text-purple-700 border border-slate-200 hover:border-purple-300 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    <Edit2 className="w-3 h-3" />
                    <span>設定</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* カスタム専門AI一覧 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600" />
              <span>登録済みの専門AIキャラクター（{characters.length}件）</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              相談画面やタスク担当として選択できる専門AIの性格・指示文を管理します。
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateCharacter}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新しい専門AIを追加</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {characters.map((char) => (
            <div
              key={char.id}
              className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3 hover:border-slate-300 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xl shrink-0">{char.avatarEmoji || '🤖'}</span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">{char.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{char.role || '専門AI'}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onEditCharacter(char.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold cursor-pointer shrink-0"
              >
                <Edit2 className="w-3 h-3" />
                <span>編集</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* システム基盤・バックアップ */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-3">
        <h2 className="text-sm font-bold text-slate-900">データ管理・外部接続・会社設定</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onOpenProfile}
            className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-purple-300 text-left transition-colors cursor-pointer space-y-1"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Building2 className="w-4 h-4 text-purple-600" />
              <span>企業情報・個人プロファイル</span>
            </div>
            <p className="text-[11px] text-slate-500">会社名・送信元メール・AIの記憶メモ</p>
          </button>

          <button
            type="button"
            onClick={onOpenBackup}
            className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-purple-300 text-left transition-colors cursor-pointer space-y-1"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Download className="w-4 h-4 text-blue-600" />
              <span>バックアップ・復元</span>
            </div>
            <p className="text-[11px] text-slate-500">データのJSON書き出し・復元</p>
          </button>

          <button
            type="button"
            onClick={onOpenConfig}
            className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-purple-300 text-left transition-colors cursor-pointer space-y-1"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Database className="w-4 h-4 text-emerald-600" />
              <span>データベース接続設定</span>
            </div>
            <p className="text-[11px] text-slate-500">Supabase接続状態とセットアップ確認</p>
          </button>

          <button
            type="button"
            onClick={onOpenRls}
            className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-purple-300 text-left transition-colors cursor-pointer space-y-1"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-amber-600" />
              <span>アクセス権限（RLS）</span>
            </div>
            <p className="text-[11px] text-slate-500">セキュリティポリシーの確認</p>
          </button>
        </div>
      </section>
    </div>
  );
};
