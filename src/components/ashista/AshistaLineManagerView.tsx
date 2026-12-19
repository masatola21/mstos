import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  ExternalLink,
  History,
  Image as ImageIcon,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import {
  getRichMenuCellStylePercent,
  getRichMenuLayoutAreas,
  type RichMenuActionItem,
} from '../../utils/lineRichMenuLayouts';
import { HelpTip } from '../common/HelpTip';
import { CardGridSkeleton } from '../common/LoadingSkeleton';
import { readUrlSubTab, writeUrlSubTab } from '../../utils/workspaceRoutePersistence';

interface KeywordRule {
  id: string;
  keywords: string[];
  matchType: 'contains' | 'exact';
  replyMessage: string;
  enabled: boolean;
}

interface RichMenuConfig {
  title: string;
  chatBarText: string;
  layout: 'grid-2x2';
  actions: RichMenuActionItem[];
}

interface RichMenuHistoryEntry {
  id: string;
  actionType: 'deploy' | 'save';
  richMenuId: string | null;
  title: string;
  chatBarText: string;
  actions: RichMenuActionItem[];
  imageUrl: string | null;
  imagePath: string | null;
  changeSummary: string;
  appliedAt: string;
}

interface AshistaLineSettings {
  botUserId: string | null;
  richMenuId: string | null;
  richMenuConfig: RichMenuConfig;
  richMenuImageUrl: string | null;
  richMenuImagePath: string | null;
  richMenuAppliedAt: string | null;
  appliedRichMenuConfig: RichMenuConfig | null;
  appliedRichMenuImageUrl: string | null;
  richMenuHistory: RichMenuHistoryEntry[];
  greetingEnabled: boolean;
  greetingMessage: string;
  afterHoursEnabled: boolean;
  afterHoursMessage: string;
  keywordRules: KeywordRule[];
  updatedAt: string | null;
}

interface AshistaLineStatusResponse {
  lineId: string;
  lineUrl: string;
  webhookPath: string;
  secretConfigured: boolean;
  tokenConfigured: boolean;
  connected: boolean;
  botProfile: { userId?: string; displayName?: string; basicId?: string } | null;
  settings: AshistaLineSettings;
}

const GRID_2X2_BOUNDS = getRichMenuLayoutAreas('grid-2x2');

function formatDateTimeJp(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AshistaLineManagerView: React.FC = () => {
  const [statusData, setStatusData] = useState<AshistaLineStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState<'rich_menu' | 'auto_reply'>(() =>
    readUrlSubTab('ashistaLineTab', ['rich_menu', 'auto_reply'] as const, 'rich_menu'),
  );
  const setActiveTab = (next: 'rich_menu' | 'auto_reply') => {
    setActiveTabState(next);
    writeUrlSubTab('ashistaLineTab', next);
  };
  const [savingAutoReply, setSavingAutoReply] = useState(false);
  const [savingRichMenu, setSavingRichMenu] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Rich Menu Form
  const [menuTitle, setMenuTitle] = useState('アシスタ大垣 公式メニュー');
  const [chatBarText, setChatBarText] = useState('メニューを開く');
  const [actions, setActions] = useState<RichMenuActionItem[]>([
    { type: 'uri', label: '依頼一覧を見る', value: 'https://ashista.mstcorp.info/services/' },
    { type: 'uri', label: '料金・支払方法', value: 'https://ashista.mstcorp.info/pricing/' },
    { type: 'message', label: '利用相談・予約', value: '利用の相談をしたいです' },
    { type: 'uri', label: 'お問い合わせ', value: 'https://ashista.mstcorp.info/contact/' },
  ]);
  const [imageBase64, setImageBase64] = useState('');
  const [imageMimeType, setImageMimeType] = useState<'image/png' | 'image/jpeg' | ''>('');
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [appliedImageLoadFailed, setAppliedImageLoadFailed] = useState(false);
  const [showEditorOverlay, setShowEditorOverlay] = useState(false);
  const [showAppliedOverlay, setShowAppliedOverlay] = useState(false);

  // Auto-reply Form
  const [greetingEnabled, setGreetingEnabled] = useState(true);
  const [greetingMessage, setGreetingMessage] = useState('');
  const [afterHoursEnabled, setAfterHoursEnabled] = useState(true);
  const [afterHoursMessage, setAfterHoursMessage] = useState('');
  const [keywordRules, setKeywordRules] = useState<KeywordRule[]>([]);
  const [editingAutoReplyKey, setEditingAutoReplyKey] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/line/status', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatusData(data);
      const s: AshistaLineSettings | undefined = data.settings;
      if (s) {
        setMenuTitle(s.richMenuConfig?.title || 'アシスタ大垣 公式メニュー');
        setChatBarText(s.richMenuConfig?.chatBarText || 'メニューを開く');
        if (Array.isArray(s.richMenuConfig?.actions) && s.richMenuConfig.actions.length === 4) {
          setActions(s.richMenuConfig.actions);
        }
        const persistedImage = s.richMenuImageUrl || s.appliedRichMenuImageUrl || '';
        setImagePreviewUrl(persistedImage);
        setImageLoadFailed(false);
        setAppliedImageLoadFailed(false);
        setImageBase64('');
        setImageMimeType('');
        setGreetingEnabled(s.greetingEnabled);
        setGreetingMessage(s.greetingMessage || '');
        setAfterHoursEnabled(s.afterHoursEnabled);
        setAfterHoursMessage(s.afterHoursMessage || '');
        setKeywordRules(Array.isArray(s.keywordRules) ? s.keywordRules : []);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'アシスタ公式LINE設定の読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4500);
  };

  const handleMenuImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setErrorMsg('リッチメニュー画像は 1MB 以下の PNG または JPEG を選択してください。');
      return;
    }
    const mime = file.type === 'image/jpeg' ? 'image/jpeg' : file.type === 'image/png' ? 'image/png' : '';
    if (!mime) {
      setErrorMsg('対応形式は PNG または JPEG のみです。');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.split(',')[1] || '';
      setImageBase64(base64);
      setImageMimeType(mime);
      setImagePreviewUrl(result);
      setImageLoadFailed(false);
      setErrorMsg(null);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveRichMenu = async (deployToLineApi: boolean) => {
    setSavingRichMenu(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/line/rich-menu', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: menuTitle,
          chatBarText,
          actions,
          imageBase64,
          imageMimeType,
          deployToLineApi,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'リッチメニュー保存に失敗しました。');
      showToast(
        data.deployedToLine
          ? '4枠リッチメニューをLINE公式アカウント（@436zbvpf）へ反映しました。'
          : data.warning || 'リッチメニュー設定と履歴を保存しました。',
      );
      await loadStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || 'リッチメニュー保存に失敗しました。');
    } finally {
      setSavingRichMenu(false);
    }
  };

  const handleLoadHistoryToEditor = (entry: RichMenuHistoryEntry) => {
    setMenuTitle(entry.title || 'アシスタ大垣 公式メニュー');
    setChatBarText(entry.chatBarText || 'メニューを開く');
    if (Array.isArray(entry.actions) && entry.actions.length === 4) {
      setActions(entry.actions);
    }
    if (entry.imageUrl) {
      setImagePreviewUrl(entry.imageUrl);
      setImageLoadFailed(false);
    }
    setImageBase64('');
    setImageMimeType('');
    showToast(`${formatDateTimeJp(entry.appliedAt)} の設定を編集欄へ読み込みました。`);
  };

  const handleSaveAutoReply = async () => {
    setSavingAutoReply(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/line/auto-reply', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          greetingEnabled,
          greetingMessage,
          afterHoursEnabled,
          afterHoursMessage,
          keywordRules,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '自動返信ルールの保存に失敗しました。');
      showToast('あいさつ・時間外・キーワード自動返信ルールを保存しました。');
      await loadStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || '自動返信ルールの保存に失敗しました。');
    } finally {
      setSavingAutoReply(false);
    }
  };

  const handleAddKeywordRule = () => {
    const newId = `rule-${Date.now()}`;
    setKeywordRules((prev) => [
      ...prev,
      {
        id: newId,
        keywords: ['営業時間'],
        matchType: 'contains',
        replyMessage: 'アシスタ大垣の営業時間は平日 9:00〜18:00 です（お電話：090-6807-3419）。',
        enabled: true,
      },
    ]);
    setEditingAutoReplyKey(newId);
  };

  const webhookFullUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/ashista/line/webhook`
      : '/api/ashista/line/webhook';

  const currentSettings = statusData?.settings;
  const activeConfig = currentSettings?.appliedRichMenuConfig || (currentSettings?.richMenuId ? currentSettings.richMenuConfig : null);
  const activeImageUrl = currentSettings?.appliedRichMenuImageUrl || (currentSettings?.richMenuId ? currentSettings.richMenuImageUrl : null);
  const historyList = Array.isArray(currentSettings?.richMenuHistory) ? currentSettings.richMenuHistory : [];

  return (
    <div className="space-y-5">
      {/* Header & Connection Status */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              <span>アシスタ大垣専用公式LINE</span>
              <span>·</span>
              <span className="font-semibold text-slate-700">{statusData?.lineId || '@436zbvpf'}</span>
              {loading && !statusData ? (
                <span className="text-[11px] text-slate-400">接続状態を確認中…</span>
              ) : (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    statusData?.connected
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {statusData?.connected
                    ? '利用可能'
                    : statusData?.tokenConfigured
                      ? '受信署名設定を確認中'
                      : '送信連携の確認中（設定保存は可）'}
                </span>
              )}
              <HelpTip title="連携の接続状態・技術情報" align="left">
                <p className="text-slate-600">
                  アシスタ大垣専用のLINE公式アカウントです（MST本体とは独立して管理されています）。
                </p>
                <div className="space-y-1 pt-1 border-t border-slate-100 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">受信署名設定:</span>
                    <strong className={statusData?.secretConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                      {loading && !statusData ? '確認中' : statusData?.secretConfigured ? '設定済み' : '未設定'}
                    </strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">送信連携トークン:</span>
                    <strong className={statusData?.tokenConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                      {loading && !statusData ? '確認中' : statusData?.tokenConfigured ? '設定済み' : '未設定'}
                    </strong>
                  </div>
                  <div className="pt-1">
                    <span className="text-slate-500 block mb-1">受信連携先URL（管理用）:</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(webhookFullUrl);
                        showToast('連携用URLをコピーしました。');
                      }}
                      className="w-full inline-flex items-center justify-between gap-1.5 px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-left cursor-pointer"
                    >
                      <span className="truncate font-mono text-[10px]">{webhookFullUrl}</span>
                      <Copy className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                </div>
              </HelpTip>
              <HelpTip title="アシスタ大垣の案内基準" align="left">
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  電話: 090-6807-3419（平日9:00〜18:00） · 西濃全域2市9町 · 定期（月2回以上の継続契約）・初回お試し（初回1回のみ・初回後1週間以内の定期申込で継続OK）1,400円/30分（60分 2,800円〜、送迎込み 3,800円/60分・1,900円/30分） · スポット（都度利用）2,400円/30分（60分 4,800円〜、送迎込み 5,800円/60分・2,900円/30分） · 送迎上乗せ共通 +500円/30分（+1,000円/時） · 18:00〜翌8:00 ×1.25 · 銀行振込（翌月20日まで）または自宅集金600円 · キャンセル 72h前無料 / 72〜24h 50% / 24h以内・無連絡 100% · 既存スポット予約・見積もり済は旧料金対応
                </p>
              </HelpTip>
            </div>
            <h1 className="text-xl font-bold text-slate-900 mt-0.5">アシスタ公式LINE</h1>
            <p className="text-xs text-slate-500 mt-1">
              リッチメニューの作成・反映と、自動返信ルールを管理します。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>再読込</span>
            </button>
            <a
              href={statusData?.lineUrl || 'https://line.me/R/ti/p/%40436zbvpf'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5 text-emerald-600" />
              <span>友だち追加リンク</span>
            </a>
          </div>
        </div>
      </div>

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

      {/* Sub Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setActiveTab('rich_menu')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'rich_menu'
              ? 'border-orange-600 text-orange-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          4枠リッチメニュー設定・履歴
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('auto_reply')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'auto_reply'
              ? 'border-orange-600 text-orange-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          自動返信ルール（あいさつ・時間外・キーワード）
        </button>
      </div>

      {/* Tab 1: 4-slot Rich Menu */}
      {loading && !statusData ? (
        <CardGridSkeleton cards={2} />
      ) : activeTab === 'rich_menu' && (
        <div className="space-y-5">
          {/* Currently Deployed Visual Confirmation Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2 h-2 rounded-full bg-[#06C755]" />
                  <h2 className="text-sm font-bold text-slate-900">現在LINEに適用中のリッチメニュー</h2>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {currentSettings?.richMenuId
                    ? `最終LINE反映日時: ${formatDateTimeJp(currentSettings.richMenuAppliedAt || currentSettings.updatedAt)}`
                    : 'まだLINE公式アカウントへ反映されていません。「保存してLINEへ反映」を実行するとここに実際の画面イメージが表示されます。'}
                </p>
              </div>
              {activeImageUrl && (
                <button
                  type="button"
                  onClick={() => setShowAppliedOverlay((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  {showAppliedOverlay ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showAppliedOverlay ? 'タップ枠ガイドを隠す' : 'タップ枠ガイドを重ねる'}</span>
                </button>
              )}
            </div>

            {currentSettings?.richMenuId && activeConfig ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 items-start">
                {/* Actual Deployed Phone-like Preview */}
                <div className="lg:col-span-5">
                  <div className="border border-slate-300 rounded-xl overflow-hidden bg-slate-100 shadow-xs">
                    <div className="relative w-full aspect-[2500/1686] bg-slate-100">
                      {activeImageUrl && !appliedImageLoadFailed ? (
                        <img
                          src={activeImageUrl}
                          alt="現在LINEに適用中のリッチメニュー"
                          referrerPolicy="no-referrer"
                          onError={() => setAppliedImageLoadFailed(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs gap-1 px-4 text-center">
                          <ImageIcon className="w-6 h-6" />
                          <span>適用中メニュー画像を読み込めませんでした（画像を選択して再反映してください）</span>
                        </div>
                      )}

                      {showAppliedOverlay &&
                        GRID_2X2_BOUNDS.map((bounds, idx) => {
                          const style = getRichMenuCellStylePercent(bounds);
                          const act = activeConfig.actions[idx];
                          return (
                            <div
                              key={idx}
                              style={style}
                              className="absolute border border-dashed border-orange-500 bg-slate-900/20 flex flex-col justify-between p-2"
                            >
                              <span className="self-start rounded bg-slate-900/80 text-white px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                                枠{idx + 1}: {act?.label}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                    <div className="bg-white border-t border-slate-200 px-3 py-2 text-center text-xs font-semibold text-slate-700">
                      {activeConfig.chatBarText}
                    </div>
                  </div>
                </div>

                {/* Active Menu Details */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                      <div className="text-[11px] text-slate-500">管理名</div>
                      <div className="font-bold text-slate-900 mt-0.5 truncate">{activeConfig.title}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                      <div className="text-[11px] text-slate-500">下部バー表示</div>
                      <div className="font-bold text-slate-900 mt-0.5 truncate">{activeConfig.chatBarText}</div>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                      <div className="text-[11px] text-slate-500">最終反映日時</div>
                      <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                        {formatDateTimeJp(currentSettings.richMenuAppliedAt || currentSettings.updatedAt)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeConfig.actions.map((act, idx) => (
                      <div key={idx} className="rounded-lg border border-slate-200 px-3 py-2 bg-white text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800">
                            枠{idx + 1} · {act.label}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500 shrink-0">
                            {act.type === 'uri' ? 'URLリンク' : 'メッセージ'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 truncate mt-1" title={act.value}>
                          {act.value}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="pt-4 text-xs text-slate-500">
                下のエディタで画像と4枠のアクションを設定し、「保存してLINEへ反映」をクリックしてください。
              </div>
            )}
          </div>

          {/* Editor Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Editor Preview */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">編集プレビュー（2×2）</h2>
                  <span className="text-[11px] text-slate-500 tabular-nums">推奨サイズ: 2500 × 1686 px</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditorOverlay((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {showEditorOverlay ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  <span>{showEditorOverlay ? '枠ガイド非表示' : '枠ガイド表示'}</span>
                </button>
              </div>

              <div className="relative w-full aspect-[2500/1686] rounded-lg overflow-hidden border border-slate-300 bg-slate-100">
                {imagePreviewUrl && !imageLoadFailed ? (
                  <img
                    src={imagePreviewUrl}
                    alt="編集中のリッチメニュー画像"
                    referrerPolicy="no-referrer"
                    onError={() => setImageLoadFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                    <ImageIcon className="w-6 h-6" />
                    <span>画像未選択（PNG / JPEG をアップロード）</span>
                  </div>
                )}

                {showEditorOverlay &&
                  GRID_2X2_BOUNDS.map((bounds, idx) => {
                    const style = getRichMenuCellStylePercent(bounds);
                    const act = actions[idx];
                    return (
                      <div
                        key={idx}
                        style={style}
                        className="absolute border border-dashed border-orange-500 bg-white/55 backdrop-blur-[1px] flex flex-col items-center justify-center p-2 text-center"
                      >
                        <span className="text-[11px] font-bold text-slate-900 line-clamp-1">
                          {idx + 1}. {act?.label || '未設定'}
                        </span>
                        <span className="text-[10px] text-slate-700 line-clamp-1 mt-0.5">
                          {act?.type === 'uri' ? 'URLリンク' : 'メッセージ送信'}
                        </span>
                      </div>
                    );
                  })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0">
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>{imagePreviewUrl ? '画像を変更（1MB以下）' : '画像を選択（PNG/JPEG · 1MB以下）'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={handleMenuImageChange}
                    className="hidden"
                  />
                </label>
                <span className="text-[11px] text-slate-500">
                  {imageBase64
                    ? '新しい画像を選択中（保存・反映時に保存されます）'
                    : imagePreviewUrl
                      ? '保存済み画像を保持中（テキスト変更のみでも再反映可）'
                      : '画像未保存'}
                </span>
              </div>
            </div>

            {/* Right: 4 Slot Fields */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">メニュー管理名</label>
                  <input
                    type="text"
                    value={menuTitle}
                    onChange={(e) => setMenuTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">下部バー表示（最大14文字）</label>
                  <input
                    type="text"
                    maxLength={14}
                    value={chatBarText}
                    onChange={(e) => setChatBarText(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {actions.map((act, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800">枠 {idx + 1}（{idx < 2 ? '上段' : '下段'}{idx % 2 === 0 ? '左' : '右'}）</span>
                      <select
                        value={act.type}
                        onChange={(e) => {
                          const nextType = e.target.value === 'message' ? 'message' : 'uri';
                          setActions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, type: nextType } : item)),
                          );
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
                      >
                        <option value="uri">URLを開く</option>
                        <option value="message">テキスト送信</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      maxLength={20}
                      value={act.label}
                      onChange={(e) =>
                        setActions((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)),
                        )
                      }
                      placeholder="ボタンラベル（20文字以内）"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={act.value}
                      onChange={(e) =>
                        setActions((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item)),
                        )
                      }
                      placeholder={act.type === 'uri' ? 'https://ashista.mstcorp.info/...' : '送信メッセージ'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-col items-end gap-1.5 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveRichMenu(false)}
                    disabled={savingRichMenu}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>設定だけ保存</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveRichMenu(true)}
                    disabled={savingRichMenu || !statusData?.tokenConfigured}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <MessageSquareText className="w-3.5 h-3.5" />
                    <span>{savingRichMenu ? '反映中...' : '保存してLINEへ反映'}</span>
                  </button>
                </div>
                {!loading && statusData !== null && !statusData.tokenConfigured && (
                  <p className="text-[11px] text-amber-700">
                    送信連携トークンが未設定のため「設定だけ保存」のみ利用できます。
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Deployment / Change History List */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-600" />
                <h2 className="text-sm font-bold text-slate-900">リッチメニュー設定・反映履歴</h2>
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">全 {historyList.length} 件</span>
            </div>

            {historyList.length === 0 ? (
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                まだ保存・反映履歴がありません。設定を保存またはLINEへ反映すると、日時・変更内容が記録されます。
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                {historyList.map((entry) => {
                  const isCurrentActive = Boolean(
                    entry.richMenuId && currentSettings?.richMenuId && entry.richMenuId === currentSettings.richMenuId && entry.actionType === 'deploy',
                  );
                  return (
                    <div key={entry.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-20 aspect-[2500/1686] rounded border border-slate-200 bg-slate-100 overflow-hidden shrink-0">
                          {entry.imageUrl ? (
                            <img
                              src={entry.imageUrl}
                              alt={entry.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-300">
                              <ImageIcon className="w-4 h-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-900 tabular-nums">
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              {formatDateTimeJp(entry.appliedAt)}
                            </span>
                            <span className={`font-semibold ${entry.actionType === 'deploy' ? 'text-emerald-700' : 'text-slate-600'}`}>
                              {entry.actionType === 'deploy' ? 'LINE反映' : '設定保存'}
                            </span>
                            {isCurrentActive && (
                              <span className="text-[11px] font-bold text-[#06C755]">● 現在適用中</span>
                            )}
                          </div>
                          <div className="text-xs font-bold text-slate-800 truncate">{entry.title}</div>
                          <div className="text-xs text-slate-600">{entry.changeSummary}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            下部バー表示: {entry.chatBarText}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleLoadHistoryToEditor(entry)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>編集欄へ読込</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Auto-Reply Rules */}
      {activeTab === 'auto_reply' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Greeting */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900">友だち追加時のあいさつメッセージ</h2>
                    <span
                      className={`text-[11px] font-semibold ${
                        greetingEnabled
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      · {greetingEnabled ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">友だち追加時に自動送信されます</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingAutoReplyKey((prev) => (prev === 'greeting' ? null : 'greeting'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
                >
                  <Edit2 className="w-3 h-3" />
                  <span>{editingAutoReplyKey === 'greeting' ? '閉じる' : '編集'}</span>
                </button>
              </div>
              {editingAutoReplyKey === 'greeting' ? (
                <div className="space-y-2.5 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={greetingEnabled}
                      onChange={(e) => setGreetingEnabled(e.target.checked)}
                      className="rounded text-orange-600"
                    />
                    <span>自動送信を有効にする</span>
                  </label>
                  <textarea
                    rows={8}
                    value={greetingMessage}
                    onChange={(e) => setGreetingMessage(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-orange-500"
                  />
                </div>
              ) : (
                <p className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-3 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                  {greetingMessage || '（未設定）'}
                </p>
              )}
            </div>

            {/* After-hours */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900">営業時間外の自動応答</h2>
                    <span
                      className={`text-[11px] font-semibold ${
                        afterHoursEnabled
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      · {afterHoursEnabled ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    平日 18:00〜翌9:00・土日祝に自動返信します
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingAutoReplyKey((prev) => (prev === 'after_hours' ? null : 'after_hours'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
                >
                  <Edit2 className="w-3 h-3" />
                  <span>{editingAutoReplyKey === 'after_hours' ? '閉じる' : '編集'}</span>
                </button>
              </div>
              {editingAutoReplyKey === 'after_hours' ? (
                <div className="space-y-2.5 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={afterHoursEnabled}
                      onChange={(e) => setAfterHoursEnabled(e.target.checked)}
                      className="rounded text-orange-600"
                    />
                    <span>時間外応答を有効にする</span>
                  </label>
                  <textarea
                    rows={8}
                    value={afterHoursMessage}
                    onChange={(e) => setAfterHoursMessage(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-orange-500"
                  />
                </div>
              ) : (
                <p className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-3 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                  {afterHoursMessage || '（未設定）'}
                </p>
              )}
            </div>
          </div>

          {/* Keyword Rules */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">キーワード自動応答ルール</h2>
                <p className="text-[11px] text-slate-500">
                  料金・対応エリア・キャンセル規定など、よくある質問への即時回答（営業時間外より優先）
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddKeywordRule}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ルール追加</span>
              </button>
            </div>

            {keywordRules.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                キーワード自動応答ルールはまだ登録されていません。「ルール追加」から追加できます。
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                {keywordRules.map((rule, idx) => {
                  const isEditingRule = editingAutoReplyKey === rule.id;
                  return (
                    <div key={rule.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            className={`text-[11px] font-semibold ${
                              rule.enabled
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                            }`}
                          >
                            ● {rule.enabled ? '有効' : '無効'}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            · {rule.matchType === 'exact' ? '完全一致' : '部分一致'}
                          </span>
                          <span className="text-xs font-bold text-slate-800 truncate">
                            {rule.keywords.length > 0 ? rule.keywords.join(' / ') : '（キーワード未設定）'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingAutoReplyKey((prev) => (prev === rule.id ? null : rule.id))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>{isEditingRule ? '閉じる' : '編集'}</span>
                          </button>
                          {isEditingRule && (
                            <button
                              type="button"
                              onClick={() => {
                                setKeywordRules((prev) => prev.filter((_, i) => i !== idx));
                                setEditingAutoReplyKey(null);
                              }}
                              className="inline-flex items-center gap-1 text-xs text-rose-600 hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>削除</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditingRule ? (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex items-center gap-3">
                            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onChange={(e) =>
                                  setKeywordRules((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)),
                                  )
                                }
                                className="rounded text-orange-600"
                              />
                              <span>有効</span>
                            </label>
                            <select
                              value={rule.matchType}
                              onChange={(e) =>
                                setKeywordRules((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, matchType: e.target.value === 'exact' ? 'exact' : 'contains' }
                                      : r,
                                  ),
                                )
                              }
                              className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                            >
                              <option value="contains">部分一致</option>
                              <option value="exact">完全一致</option>
                            </select>
                          </div>
                          <input
                            type="text"
                            value={rule.keywords.join(', ')}
                            onChange={(e) => {
                              const kws = e.target.value
                                .split(/[,、]/)
                                .map((k) => k.trim())
                                .filter(Boolean);
                              setKeywordRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, keywords: kws } : r)),
                              );
                            }}
                            placeholder="キーワード（カンマ区切り：料金, 費用, いくら）"
                            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                          />
                          <textarea
                            rows={4}
                            value={rule.replyMessage}
                            onChange={(e) =>
                              setKeywordRules((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, replyMessage: e.target.value } : r)),
                              )
                            }
                            placeholder="自動返信メッセージ"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed"
                          />
                        </div>
                      ) : (
                        <p className="text-xs text-slate-600 whitespace-pre-wrap line-clamp-2">
                          {rule.replyMessage || '（返信文未設定）'}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleSaveAutoReply}
                disabled={savingAutoReply}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingAutoReply ? '保存中...' : '自動返信ルールを保存'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
