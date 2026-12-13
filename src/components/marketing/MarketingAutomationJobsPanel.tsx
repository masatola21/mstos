import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  Info,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getSupabase } from '../../lib/supabaseClient';
import { formatJobActionLabel } from '../../utils/followupStarterScenarios';
import {
  buildEntityFilterOptions,
  matchesEntityFilter,
} from '../../utils/entityFilter';

export interface MarketingAutomationHealth {
  emailConfigured: boolean;
  lineConfigured: boolean;
  runnerLastRunAt: string | null;
  cronLastRunAt?: string | null;
  queuedCount: number;
  failedCount: number;
  killSwitch?: {
    paused: boolean;
    reason: string;
    target: string;
    updatedAt?: string;
  };
  statusCounts?: Record<JobStatus, number>;
  nextDueAt?: string | null;
  recentErrors?: Array<{
    id: string;
    scenario_id: string;
    contact_id: string;
    channel: string;
    error_message: string;
    updated_at: string;
  }>;
}

type JobStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'skipped' | 'canceled';
type JobChannelFilter = 'all' | 'email' | 'line';
type JobRow = {
  id: string;
  event_key?: string | null;
  status: JobStatus;
  scenario_id: string;
  contact_id: string;
  channel: 'email' | 'line';
  due_at: string;
  error_message: string | null;
};
type JobView = JobRow & {
  scenarioName: string;
  scenarioTrigger?: string | null;
  scenarioTargetTag?: string | null;
  contactName: string;
  contactEmail?: string | null;
  contactCompanyId?: string | null;
  contactCompanyName?: string | null;
  contactLineUserId?: string | null;
  hasLineLinked?: boolean;
};
type JobsDiagnostics = {
  activeScenarioCount: number;
  triggers: Record<string, number>;
  syncedFromMst?: number;
};

const statusLabels: Record<JobStatus, string> = {
  queued: '待機中', sending: '送信中', sent: '送信済み', failed: '失敗', skipped: '切替・停止', canceled: '取消済み',
};
const statuses: JobStatus[] = ['queued', 'sending', 'sent', 'failed', 'skipped', 'canceled'];
const activeStatuses: JobStatus[] = ['queued', 'sending', 'sent', 'failed', 'skipped'];

export class MarketingApiAuthError extends Error {
  status: number;
  constructor(message = '認証エラー（401）: ログインが必要です。') {
    super(message);
    this.name = 'MarketingApiAuthError';
    this.status = 401;
  }
}

export function isMarketingAuthError(error: any): boolean {
  if (!error) return false;
  if (error instanceof MarketingApiAuthError) return true;
  const status = error.status || (error.response && error.response.status);
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    code === '401' ||
    code === '403' ||
    code === '42501' ||
    code === 'PGRST301' ||
    msg.includes('401') ||
    msg.includes('jwt') ||
    msg.includes('permission denied') ||
    msg.includes('not authorized') ||
    msg.includes('unauthorized') ||
    msg.includes('row-level security')
  );
}

export async function fetchMarketingAutomationHealth(): Promise<MarketingAutomationHealth | null> {
  const db = getSupabase();
  if (!db) return null;
  const { data: { session }, error: sessionError } = await db.auth.getSession();
  if (sessionError || !session?.access_token) {
    throw new MarketingApiAuthError('ログインしていません。');
  }
  const response = await fetch('/api/marketing/health', { headers: { Authorization: `Bearer ${session.access_token}` } });
  if (response.status === 401 || response.status === 403) {
    throw new MarketingApiAuthError('401: 認証が切れているか、アクセス権限がありません。');
  }
  if (!response.ok) return null;
  return await response.json() as MarketingAutomationHealth;
}

interface Props {
  health: MarketingAutomationHealth | null;
  onHealthChange: (health: MarketingAutomationHealth | null) => void;
}

export const MarketingAutomationJobsPanel: React.FC<Props> = ({ health, onHealthChange }) => {
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [jobCounts, setJobCounts] = useState<Record<JobStatus, number>>({ queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, canceled: 0 });
  const [channelCounts, setChannelCounts] = useState<{ email: number; line: number }>({ email: 0, line: 0 });
  const [diagnostics, setDiagnostics] = useState<JobsDiagnostics | null>(null);
  const [filter, setFilter] = useState<JobStatus | 'all'>('all');
  const [channelFilter, setChannelFilter] = useState<JobChannelFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [authBlocked, setAuthBlocked] = useState(false);
  const authBlockedRef = React.useRef(false);
  const [busyJobId, setBusyJobId] = useState('');
  const [manualRunning, setManualRunning] = useState(false);
  const [manualNotice, setManualNotice] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [hidingCanceled, setHidingCanceled] = useState(false);
  const [entityFilter, setEntityFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const db = getSupabase();

  const handleRunNow = async () => {
    if (!db || manualRunning) return;
    setManualRunning(true);
    setManualNotice('');
    setError('');
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session?.access_token) throw new Error('ログインしてください。');

      const res = await fetch('/api/marketing/run-now', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '手動ジョブ実行に失敗しました。');

      setManualNotice(`✅ ジョブ実行完了: ${data.processed || 0}件を処理しました。`);
      await Promise.all([refresh(), refreshHealth()]);
    } catch (err: any) {
      setError(err.message || 'ジョブの手動実行中にエラーが発生しました。');
    } finally {
      setManualRunning(false);
    }
  };

  const handleHideCanceled = async () => {
    if (!db || hidingCanceled) return;
    const count = jobCounts.canceled || 0;
    if (count === 0) {
      setManualNotice('非表示にする取消済みジョブはありません。');
      return;
    }
    if (!window.confirm(`取消済みのジョブ（${count}件）を非表示にして整理しますか？\n※ 過去の配信履歴データはDBに保持され、同一トリガーの誤った再作成を防ぎます。`)) {
      return;
    }
    setHidingCanceled(true);
    setError('');
    setManualNotice('');
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session?.access_token) throw new Error('ログインしてください。');

      const res = await fetch('/api/marketing/jobs/hide-canceled', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '整理に失敗しました。');

      setManualNotice(`✅ 取消済みジョブ ${data.hiddenCount || count}件を非表示に整理しました。`);
      await Promise.all([refresh(), refreshHealth()]);
    } catch (err: any) {
      setError(err?.message || '取消済みジョブの整理中にエラーが発生しました。');
    } finally {
      setHidingCanceled(false);
    }
  };

  const refresh = useCallback(async () => {
    if (authBlockedRef.current) return;
    if (!db) { setError('データベースに接続できません。'); setLoading(false); return; }
    setLoading(true);

    try {
      const { data: { session }, error: sessionError } = await db.auth.getSession();
      if (sessionError || !session?.access_token) {
        authBlockedRef.current = true;
        setAuthBlocked(true);
        setError('権限エラー（401）: ログイン状態を確認できません。');
        setLoading(false);
        return;
      }

      const apiRes = await fetch(`/api/marketing/jobs?showHidden=${showHidden ? 'true' : 'false'}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (apiRes.status === 401 || apiRes.status === 403) {
        authBlockedRef.current = true;
        setAuthBlocked(true);
        setError('権限エラー（401）: 配信ジョブへのアクセス権限がありません。');
        setLoading(false);
        return;
      }

      if (apiRes.ok) {
        const payload = await apiRes.json();
        const loadedJobs: JobView[] = Array.isArray(payload.jobs) ? payload.jobs : [];
        setJobs(loadedJobs);
        const rawStatusCounts = payload.statusCounts || {};
        const apiTotalStatusCount = Object.values(rawStatusCounts).reduce((sum: number, v: any) => sum + (Number(v) || 0), 0);
        if (apiTotalStatusCount > 0 || loadedJobs.length === 0) {
          setJobCounts(rawStatusCounts);
        } else {
          const fallbackCounts: Record<JobStatus, number> = {
            queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, canceled: 0,
          };
          for (const j of loadedJobs) {
            if (j.status in fallbackCounts) fallbackCounts[j.status]++;
          }
          setJobCounts(fallbackCounts);
        }
        const rawChannelCounts = payload.channelCounts || {};
        if ((rawChannelCounts.email || 0) + (rawChannelCounts.line || 0) > 0 || loadedJobs.length === 0) {
          setChannelCounts(rawChannelCounts);
        } else {
          setChannelCounts({
            email: loadedJobs.filter((j) => j.channel === 'email').length,
            line: loadedJobs.filter((j) => j.channel === 'line').length,
          });
        }
        if (payload.diagnostics) setDiagnostics(payload.diagnostics);
        setError('');
        setLoading(false);
        return;
      }

      // サーバーAPIが利用できない場合のフォールバック（直接Supabase参照）
      let query = db.from('marketing_automation_jobs')
        .select('id,event_key,status,scenario_id,contact_id,channel,due_at,error_message,hidden_at')
        .order('created_at', { ascending: false });

      if (!showHidden) {
        query = query.is('hidden_at', null);
      }

      let jobRows: any[] | null = null;
      let queryError: any = null;

      const res = await query.limit(200);
      if (res.error && res.error.message && res.error.message.includes('hidden_at')) {
        const fallback = await db.from('marketing_automation_jobs')
          .select('id,event_key,status,scenario_id,contact_id,channel,due_at,error_message')
          .order('created_at', { ascending: false })
          .limit(200);
        jobRows = fallback.data;
        queryError = fallback.error;
      } else {
        jobRows = res.data;
        queryError = res.error;
      }

      if (queryError) {
        if (isMarketingAuthError(queryError)) {
          authBlockedRef.current = true;
          setAuthBlocked(true);
          setError('権限エラー（401）: 配信ジョブへのアクセス権限がありません。無限リトライ防止のため処理を中断しました。');
          setLoading(false);
          return;
        }
        setError('配信ジョブを読み込めませんでした。');
        setLoading(false);
        return;
      }

      const rows = (jobRows || []) as unknown as JobRow[];
      const contactIds = [...new Set(rows.map((row) => row.contact_id).filter(Boolean))];
      const scenarioIds = [...new Set(rows.map((row) => row.scenario_id).filter(Boolean))];
      const [contactsResult, scenariosResult, ...countResults] = await Promise.all([
        contactIds.length ? db.from('contacts').select('id,full_name,email,line_user_id,company_id').in('id', contactIds) : Promise.resolve({ data: [], error: null }),
        scenarioIds.length ? db.from('marketing_automation_scenarios').select('scenario_id,config').in('scenario_id', scenarioIds) : Promise.resolve({ data: [], error: null }),
        ...statuses.map(async (status) => {
          let q = db.from('marketing_automation_jobs').select('id', { count: 'exact', head: true }).eq('status', status);
          if (!showHidden) {
            q = q.is('hidden_at', null);
          }
          const r = await q;
          if (r.error && r.error.message && r.error.message.includes('hidden_at')) {
            return db.from('marketing_automation_jobs').select('id', { count: 'exact', head: true }).eq('status', status);
          }
          return r;
        }),
      ]);

      const countAuthErr = countResults.find((r) => r.error && isMarketingAuthError(r.error));
      if (countAuthErr) {
        authBlockedRef.current = true;
        setAuthBlocked(true);
        setError('権限エラー（401）: 配信ジョブ集計へのアクセス権限がありません。処理を中断しました。');
        setLoading(false);
        return;
      }

      const contactsById = new Map((contactsResult.data || []).map((contact: any) => [contact.id, contact]));
      const scenariosById = new Map((scenariosResult.data || []).map((scenario: any) => [scenario.scenario_id, scenario.config]));
      setJobs(rows.map((row) => {
        const c = contactsById.get(row.contact_id);
        const sCfg = scenariosById.get(row.scenario_id);
        return {
          ...row,
          contactName: String(c?.full_name || '連絡先不明'),
          contactEmail: c?.email || null,
          contactCompanyId: c?.company_id || null,
          contactLineUserId: c?.line_user_id || null,
          hasLineLinked: Boolean(c?.line_user_id),
          scenarioName: String(sCfg?.name || row.scenario_id || 'シナリオ不明'),
          scenarioTrigger: sCfg?.trigger || null,
          scenarioTargetTag: sCfg?.targetTag || null,
        };
      }));
      setChannelCounts({
        email: rows.filter((r) => r.channel === 'email').length,
        line: rows.filter((r) => r.channel === 'line').length,
      });
      setJobCounts(Object.fromEntries(statuses.map((status, index) => [status, countResults[index]?.count || 0])) as Record<JobStatus, number>);
      setError(contactsResult.error || scenariosResult.error ? '連絡先またはシナリオ名を取得できないジョブがあります。' : '');
    } catch (err: any) {
      if (isMarketingAuthError(err)) {
        authBlockedRef.current = true;
        setAuthBlocked(true);
        setError('権限エラー（401）: アクセス権限がありません。処理を中断しました。');
      } else {
        setError(err?.message || '配信ジョブの読み込み中にエラーが発生しました。');
      }
    } finally {
      setLoading(false);
    }
  }, [db, showHidden]);

  const refreshHealth = useCallback(async () => {
    if (authBlockedRef.current) return;
    try {
      const h = await fetchMarketingAutomationHealth();
      onHealthChange(h);
    } catch (err: any) {
      if (isMarketingAuthError(err)) {
        authBlockedRef.current = true;
        setAuthBlocked(true);
        setError('権限エラー（401）: 自動配信の稼働状態へのアクセス権限がありません。処理を中断しました。');
      }
      onHealthChange(null);
    }
  }, [onHealthChange]);

  useEffect(() => {
    if (authBlocked) return;
    void refresh();
    void refreshHealth();
    const timer = window.setInterval(() => {
      if (authBlockedRef.current) {
        window.clearInterval(timer);
        return;
      }
      void refresh();
      void refreshHealth();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [refresh, refreshHealth, authBlocked]);

  const changeJob = async (job: JobView, action: 'retry' | 'cancel' | 'resume') => {
    if (!db) return;
    if (action === 'resume') {
      const targetName = job.contactCompanyName
        ? `${job.contactCompanyName} / ${job.contactName}`
        : job.contactName;
      if (
        !window.confirm(
          `${targetName} 様宛のステップ配信「${job.scenarioName}」を手動で再開しますか？\n※ 停止後は自動再開しないため、この操作時のみ再開されます。`,
        )
      ) {
        return;
      }
    }
    setBusyJobId(job.id);
    setError('');
    setManualNotice('');
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session?.access_token) throw new Error('ログインしてください。');
      const response = await fetch(`/api/marketing/jobs/${encodeURIComponent(job.id)}/${action}`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || '操作に失敗しました。');
      if (action === 'retry') {
        const statusMsg = result.status === 'sent' ? '✅ 送信完了しました！' : result.job?.error_message ? `⚠️ 再試行結果: ${result.job.error_message}` : '✅ 再試行を実行しました。';
        setManualNotice(statusMsg);
      } else if (action === 'resume') {
        setManualNotice('✅ 停止中のジョブを手動で再開しました（待機中へ戻しました）。');
      } else {
        setManualNotice('ジョブを取り消しました。');
      }
      await Promise.all([refresh(), refreshHealth()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作に失敗しました。');
    } finally { setBusyJobId(''); }
  };

  const entityOptions = React.useMemo(
    () =>
      buildEntityFilterOptions(
        jobs.map((job) => ({
          companyName: job.contactCompanyName || null,
          personName: job.contactName || null,
        })),
      ),
    [jobs],
  );

  const hasActiveFilters = entityFilter !== 'all' || searchQuery.trim() !== '';

  const visibleJobs = jobs.filter((job) => {
    if (channelFilter !== 'all' && job.channel !== channelFilter) return false;
    if (filter === 'all') {
      if (!showHidden && job.status === 'canceled') return false;
    } else if (job.status !== filter) {
      return false;
    }
    if (!matchesEntityFilter(entityFilter, job.contactCompanyName || null, job.contactName || null)) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hit =
        job.contactName.toLowerCase().includes(q) ||
        (job.contactEmail || '').toLowerCase().includes(q) ||
        (job.contactCompanyName || '').toLowerCase().includes(q) ||
        job.scenarioName.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });
  const hasOverdueQueuedJob = Boolean(
    health?.nextDueAt && !Number.isNaN(Date.parse(health.nextDueAt)) && Date.parse(health.nextDueAt) <= Date.now() - 30 * 60 * 1000
  );
  const runnerIsStale = Boolean(
    health?.runnerLastRunAt && Date.now() - Date.parse(health.runnerLastRunAt) > 26 * 60 * 60 * 1000
  );
  const cronEffectiveAt = health?.cronLastRunAt ?? null;
  const cronIsStale = Boolean(
    cronEffectiveAt
      ? Date.now() - Date.parse(cronEffectiveAt) > 26 * 60 * 60 * 1000
      : hasOverdueQueuedJob
  );
  const killSwitch = health?.killSwitch;

  return (
    <div className="space-y-5">
      {/* 診断パネル (System Health & Diagnostics Panel) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5 text-base font-bold text-slate-900">
            <span className="p-2 bg-purple-100 text-purple-700 rounded-xl">
              <Activity className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">自動配信 診断コンソール ＆ 稼働状況</h2>
              <p className="text-xs text-slate-500 font-normal mt-0.5">
                キルスイッチ状態、最終実行時刻、次回予定、エラー内容をリアルタイム診断します。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRunNow}
              disabled={manualRunning || Boolean(killSwitch?.paused)}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
            >
              <Play className={`w-3.5 h-3.5 fill-current ${manualRunning ? 'animate-pulse' : ''}`} />
              <span>{manualRunning ? 'ジョブ処理実行中…' : '今すぐキューを実行（手動トリガー）'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void refresh();
                void refreshHealth();
              }}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 shadow-xs transition cursor-pointer"
              aria-label="再読み込み"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {manualNotice && (
          <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-xs text-emerald-900 font-bold flex items-center gap-2 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{manualNotice}</span>
          </div>
        )}

        {/* 4 Core Diagnostic Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          {/* Card 1: キルスイッチ状態 */}
          <div className={`p-4 rounded-xl border transition ${
            killSwitch?.paused
              ? 'bg-rose-50/70 border-rose-300 text-rose-950'
              : 'bg-emerald-50/50 border-emerald-200 text-emerald-950'
          }`}>
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold flex items-center gap-1.5 text-xs">
                {killSwitch?.paused ? <ShieldAlert className="w-4 h-4 text-rose-600" /> : <ShieldCheck className="w-4 h-4 text-emerald-600" />}
                <span>キルスイッチ（緊急停止）</span>
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                killSwitch?.paused ? 'bg-rose-200 text-rose-900' : 'bg-emerald-200 text-emerald-900'
              }`}>
                {killSwitch?.paused ? '停止中' : '正常稼働中'}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed">
              {killSwitch?.paused
                ? `⚠️ 理由: ${killSwitch.reason || '配信機能は緊急停止中です。全ジョブの送信が保留されています。'}`
                : '自動配信・メッセージ送信機能は安全に稼働可能です。'}
            </p>
          </div>

          {/* Card 2: 最終実行時刻（永続化） */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 text-slate-900">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold flex items-center gap-1.5 text-xs text-slate-700">
                <Clock className="w-4 h-4 text-purple-600" />
                <span>最終実行時刻（永続記録）</span>
              </span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                !health?.runnerLastRunAt
                  ? 'bg-slate-200 text-slate-700'
                  : (hasOverdueQueuedJob || runnerIsStale || cronIsStale)
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
              }`}>
                {!health?.runnerLastRunAt
                  ? '未実行'
                  : hasOverdueQueuedJob
                    ? '遅延あり（要確認）'
                    : runnerIsStale
                      ? '26時間以上未実行'
                      : cronIsStale
                        ? '定期Cron停止/遅延'
                        : Date.now() - Date.parse(health.runnerLastRunAt) <= 15 * 60 * 1000
                          ? '高頻度稼働中'
                          : '待機・正常'}
              </span>
            </div>
            <p className="text-xs font-mono font-bold text-slate-900">
              {health?.runnerLastRunAt
                ? new Date(health.runnerLastRunAt).toLocaleString('ja-JP')
                : '実行ログなし'}
            </p>
            <p className="text-[10px] text-slate-500 mt-1">
              定期Cron最終実行:{' '}
              <span className="font-mono font-semibold text-slate-700">
                {cronEffectiveAt
                  ? new Date(cronEffectiveAt).toLocaleString('ja-JP')
                  : health?.runnerLastRunAt
                    ? '日次/トリガー実行で待機中'
                    : '未記録（スケジュール未発火）'}
              </span>
            </p>
          </div>

          {/* Card 3: 次回送信予定ジョブ */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 text-slate-900">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold flex items-center gap-1.5 text-xs text-slate-700">
                <Clock className="w-4 h-4 text-indigo-600" />
                <span>次回実行予定（待機キュー）</span>
              </span>
              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                待機 {jobCounts.queued} 件
              </span>
            </div>
            <p className="text-xs font-mono font-bold text-slate-900">
              {health?.nextDueAt
                ? new Date(health.nextDueAt).toLocaleString('ja-JP')
                : '直近の待機ジョブなし'}
            </p>
            <p className="text-[10px] text-slate-500 mt-1">
              {health?.nextDueAt
                ? Date.parse(health.nextDueAt) <= Date.now()
                  ? '⚡ 予定時刻到来済み（次回cronまたは手動実行で送信）'
                  : '⏳ スケジュール時刻待機中'
                : '全キュー処理済み（正常完了）'}
            </p>
          </div>

          {/* Card 4: 送信インフラ設定 */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 text-slate-900">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-xs text-slate-700">送信サービス接続状況</span>
            </div>
            <div className="flex flex-col gap-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span>メール (Resend):</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${health?.emailConfigured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {health?.emailConfigured ? '連携済' : '未設定'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>LINE (Messaging API):</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${health?.lineConfigured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {health?.lineConfigured ? '連携済' : '未設定'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 実行頻度 ＆ Vercel/GitHub Actions 運用ガイド (Requirement 3) */}
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs space-y-2">
          <div className="flex items-center gap-2 font-bold text-indigo-950">
            <Info className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>【重要】自動実行スケジュールの頻度とVercelプランについて</span>
          </div>
          <p className="text-slate-700 leading-relaxed text-[11px]">
            • <strong>Vercel Hobby（無料プラン）:</strong> cronの最短間隔が「1日1回」に制限されています（標準フォールバックは <strong>毎日 10:05 JST（5 1 * * *）</strong> に設定済み）。<br />
            • <strong>推奨解決策（GitHub Actions 5分毎実行 / Supabase pg_cron 3分毎実行）:</strong> <code className="bg-white px-1.5 py-0.5 rounded border border-indigo-200 font-mono text-[10px]">.github/workflows/marketing-cron.yml</code> または Supabase の <code className="font-mono text-[10px]">pg_cron</code> が <code className="font-mono text-[10px]">CRON_SECRET</code> 一致で定期呼び出しされると、3〜5分間隔で遅延なく配信されます（定期Cron停止時は夕方の別イベント発生時まで待機ジョブが残る場合があります）。<br />
            • <strong>Vercel Pro（有料プラン）の場合:</strong> <code className="bg-white px-1.5 py-0.5 rounded border border-indigo-200 font-mono text-[10px]">vercel.json</code> の schedule を <code className="font-mono text-[10px]">*/5 * * * *</code> に書き換えるだけで直接5分間隔に短縮可能です。
          </p>
        </div>

        {/* 直近のエラー内容 (Recent Errors) */}
        {health?.recentErrors && health.recentErrors.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-rose-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>直近の送信エラー ({health.recentErrors.length}件)</span>
              </span>
              <span className="text-[10px] text-rose-700">エラー原因を確認して各行の「再実行」ボタンを押せます</span>
            </div>
            <div className="space-y-1.5">
              {health.recentErrors.map((errItem) => (
                <div key={errItem.id} className="p-2.5 bg-white rounded-lg border border-rose-200 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-100 text-rose-800">
                        {errItem.channel === 'line' ? 'LINE' : errItem.channel === 'email' ? 'メール' : errItem.channel}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">{new Date(errItem.updated_at).toLocaleString('ja-JP')}</span>
                    </div>
                    <p className="text-rose-900 font-medium text-[11px] mt-0.5 break-all">
                      {errItem.error_message || '不明なエラー'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const matchJob = jobs.find((j) => j.id === errItem.id);
                      if (matchJob) {
                        void changeJob(matchJob, 'retry');
                      } else {
                        void changeJob({ id: errItem.id, status: 'failed', scenario_id: errItem.scenario_id, contact_id: errItem.contact_id, channel: errItem.channel as any, due_at: '', error_message: errItem.error_message, scenarioName: 'シナリオ', contactName: '連絡先' }, 'retry');
                      }
                    }}
                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[11px] font-bold shrink-0 shadow-2xs transition cursor-pointer"
                  >
                    再実行
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {diagnostics && (
        diagnostics.activeScenarioCount === 0 ||
        (diagnostics.triggers.diagnosis_completed || 0) === 0 ||
        (diagnostics.triggers.material_requested || 0) === 0 ||
        (diagnostics.triggers.line_registered || 0) === 0
      ) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-2 font-bold">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>ホームページ経由の自動配信シナリオが一部未登録または停止中です</span>
          </div>
          <p className="text-[11px] leading-relaxed text-amber-900">
            稼働中の自動ステップ数 — 診断完了後: <strong>{diagnostics.triggers.diagnosis_completed || 0}本</strong> ／ 資料請求後: <strong>{diagnostics.triggers.material_requested || 0}本</strong> ／ Web相談・LINE未反応後（教育7話）: <strong>{diagnostics.triggers.line_registered || 0}本</strong>。<br />
            0本の経路はホームページ送信後も待機ジョブが作られません。「導線管理」タブの各セクションにある「導入 / 最新化」または一括導入を実行してください。
          </p>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 bg-slate-50/50">
          <div className="max-w-3xl">
            <h2 className="font-bold text-slate-900">配信ジョブ</h2>
            <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
              最新200件。状態とエラーを確認し、失敗ジョブを再実行・取消できます。<br />
              ※「LINE＋メール（both）」設定のステップは二重送信防止のため、<strong>LINE友だち連携済みの相手にはLINEのみ</strong>、<strong>LINE未連携・ブロック時はメールのみ</strong>でジョブが作成されます（HP送信直後の自動返信メールは即時送信されるため待機ジョブには並びません）。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs shadow-2xs">
              {(
                [
                  { id: 'all', label: `全媒体` },
                  { id: 'email', label: `✉️ メール ${channelCounts.email}` },
                  { id: 'line', label: `💬 LINE ${channelCounts.line}` },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setChannelFilter(ch.id)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                    channelFilter === ch.id
                      ? 'bg-purple-600 text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>
            <select
              aria-label="状態で絞り込み"
              value={filter}
              onChange={(event) => setFilter(event.target.value as JobStatus | 'all')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-xs focus:outline-none focus:border-purple-500"
            >
              <option value="all">すべて（有効）</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {statusLabels[status]}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                void refresh();
                void refreshHealth();
              }}
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 shadow-xs transition cursor-pointer"
              aria-label="再読み込み"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 bg-white">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setFilter('all')}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                filter === 'all'
                  ? 'border-purple-400 bg-purple-50 text-purple-700 font-semibold'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              すべて（有効）
            </button>
            {activeStatuses.map((status) => (
              <button
                key={status}
                onClick={() => setFilter(filter === status ? 'all' : status)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                  filter === status
                    ? 'border-purple-400 bg-purple-50 text-purple-700 font-semibold'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {statusLabels[status]} {jobCounts[status] ?? 0}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setFilter(filter === 'canceled' ? 'all' : 'canceled')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                filter === 'canceled'
                  ? 'border-slate-400 bg-slate-200 text-slate-800 font-semibold'
                  : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-700'
              }`}
              title="取消済みジョブを表示"
            >
              <span>取消済み</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200 text-slate-600 font-bold">
                {jobCounts.canceled ?? 0}
              </span>
            </button>

            <button
              type="button"
              disabled={hidingCanceled || (jobCounts.canceled ?? 0) === 0}
              onClick={() => void handleHideCanceled()}
              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
              title="取消済みのジョブを一括で非表示に整理します（DB履歴は保持され、同一トリガーの意図しない再作成を防ぎます）"
            >
              <Archive className="h-3.5 w-3.5 text-slate-500" />
              <span>{hidingCanceled ? '整理中…' : '取消済みを整理'}</span>
            </button>

            <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 select-none cursor-pointer ml-1">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-purple-600 cursor-pointer"
              />
              <span>整理済みも含める</span>
            </label>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 px-4 py-2.5 bg-slate-50/40">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="会社名・担当者名・メール・シナリオ検索..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500 shadow-2xs"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <Filter className="w-3.5 h-3.5 text-purple-600 shrink-0" />
              <select
                aria-label="会社名・担当者名で絞り込み"
                value={entityFilter}
                onChange={(e) => setEntityFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 shadow-2xs focus:outline-none focus:border-purple-500 max-w-[260px]"
              >
                <option value="all">すべての会社・担当者</option>
                {entityOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.count}件)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
            <span>表示中: <strong className="text-slate-800">{visibleJobs.length}</strong> 件</span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setEntityFilter('all');
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-semibold transition cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>絞り込み解除</span>
              </button>
            )}
          </div>
        </div>
        {error && (
          <div role="alert" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 flex items-center justify-between gap-3">
            <span>{error}</span>
            {authBlocked && (
              <button
                type="button"
                onClick={() => {
                  authBlockedRef.current = false;
                  setAuthBlocked(false);
                  setError('');
                  void refresh();
                  void refreshHealth();
                }}
                className="shrink-0 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-medium text-xs shadow-xs transition cursor-pointer"
              >
                再試行
              </button>
            )}
          </div>
        )}
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-16 rounded-xl bg-slate-100 border border-slate-200/60" />
            ))}
            <p className="text-center text-xs text-slate-400">配信ジョブを読み込み中…</p>
          </div>
        ) : visibleJobs.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm text-slate-400">該当する配信ジョブはありません。</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setEntityFilter('all');
                  setSearchQuery('');
                }}
                className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                検索・絞り込みを解除
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleJobs.map((job) => {
              const actionLabel = formatJobActionLabel({
                eventKey: job.event_key,
                scenarioTrigger: job.scenarioTrigger,
                scenarioTargetTag: job.scenarioTargetTag,
                scenarioId: job.scenario_id,
              });
              const reasonBoxClass =
                job.status === 'failed'
                  ? 'text-rose-700 bg-rose-50 border-rose-200'
                  : job.status === 'skipped'
                    ? 'text-sky-900 bg-sky-50/70 border-sky-200'
                    : 'text-slate-600 bg-slate-50 border-slate-200';
              const reasonPrefix =
                job.status === 'failed'
                  ? 'エラー：'
                  : job.status === 'skipped'
                    ? '切替・自動停止：'
                    : '整理理由：';
              return (
              <article key={job.id} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center hover:bg-slate-50/70 transition">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                      job.status === 'queued' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                      job.status === 'sent' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                      job.status === 'failed' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                      job.status === 'skipped' ? 'bg-sky-50 text-sky-800 border-sky-200' :
                      'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                      {statusLabels[job.status] || job.status}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                      job.channel === 'email'
                        ? 'bg-purple-50 text-purple-700 border-purple-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      {job.channel === 'email' ? '✉️ メール' : '💬 LINE'}
                    </span>
                    {actionLabel && (
                      <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium border bg-slate-50 text-slate-700 border-slate-200">
                        起点: {actionLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 truncate text-sm font-bold text-slate-900">{job.scenarioName}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {job.contactCompanyName ? `${job.contactCompanyName} / ` : ''}
                    {job.contactName}
                    {job.contactEmail ? ` (${job.contactEmail})` : ''}
                    {job.hasLineLinked ? ' · LINE連携済' : ''}
                    {' · 予定 '}
                    {new Date(job.due_at).toLocaleString('ja-JP')}
                  </p>
                  {job.error_message && (
                    <p className={`mt-2 break-words text-xs font-medium p-2 rounded-lg border ${reasonBoxClass}`}>
                      <span className="font-bold">{reasonPrefix}</span>
                      {job.error_message}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  {job.status === 'failed' && (
                    <button
                      disabled={busyJobId === job.id}
                      onClick={() => void changeJob(job, 'retry')}
                      className="flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 text-xs font-semibold text-purple-700 disabled:opacity-50 shadow-xs transition cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      再実行
                    </button>
                  )}
                  {(job.status === 'skipped' || job.status === 'canceled') && (
                    <button
                      disabled={busyJobId === job.id}
                      onClick={() => void changeJob(job, 'resume')}
                      className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800 disabled:opacity-50 shadow-xs transition cursor-pointer"
                      title="手動操作のみで配信を再開します（自動再開はされません）"
                    >
                      <Play className="h-3.5 w-3.5" />
                      手動再開
                    </button>
                  )}
                  {job.status === 'queued' && (
                    <button
                      disabled={busyJobId === job.id}
                      onClick={() => void changeJob(job, 'cancel')}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs text-slate-700 disabled:opacity-50 shadow-xs transition cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      取消
                    </button>
                  )}
                </div>
              </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

