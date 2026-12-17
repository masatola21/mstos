import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Inbox,
  Mail,
  Phone,
  RefreshCw,
  Save,
  Send,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import { ListSkeleton } from '../common/LoadingSkeleton';

type InquiryKind = 'care_manager' | 'recruit' | 'contact';
type InquiryStatus = 'new' | 'in_progress' | 'done';

interface ReplyHistoryItem {
  id: string;
  subject: string;
  body: string;
  toEmail: string;
  sentAt: string;
}

interface AshistaInquiry {
  id: string;
  kind: InquiryKind;
  name: string;
  organization: string;
  phone: string;
  email: string;
  message: string;
  status: InquiryStatus;
  memo: string;
  repliedAt: string | null;
  lastReplySubject: string | null;
  lastReplyBody: string | null;
  replyHistory: ReplyHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

function kindLabel(kind: InquiryKind): string {
  if (kind === 'care_manager') return 'ケアマネ・事業者';
  if (kind === 'recruit') return 'メンバー応募';
  return '一般相談';
}

function statusLabel(status: InquiryStatus): string {
  if (status === 'new') return '未対応';
  if (status === 'in_progress') return '対応中';
  return '完了';
}

function defaultReplyTemplate(inquiry: AshistaInquiry): { subject: string; body: string } {
  if (inquiry.kind === 'recruit') {
    return {
      subject: '【アシスタ大垣】メンバーご応募ありがとうございます',
      body: [
        `${inquiry.name} 様`,
        '',
        'この度は「アシスタ大垣」のメンバー募集にご応募いただき、誠にありがとうございます。',
        'お送りいただいた内容を確認いたしました。まずは簡単な面談・ご説明のお時間を調整させていただきたく存じます。',
        '',
        'ご都合の良い日時を2〜3候補ほど、本メールへのご返信またはお電話（090-6807-3419）にてお知らせいただけますでしょうか。',
      ].join('\n'),
    };
  }
  if (inquiry.kind === 'care_manager') {
    return {
      subject: '【アシスタ大垣】ご依頼・ご相談の件につきまして',
      body: [
        `${inquiry.organization ? `${inquiry.organization} ` : ''}${inquiry.name} 様`,
        '',
        'いつもお世話になっております。高齢者生活支援サービス「アシスタ大垣」でございます。',
        'この度はご相談・ご依頼をいただきありがとうございます。',
        '',
        '詳細なスケジュール・対象地域・ご報告方法（毎回／月1回、メール／FAX）につきまして、確認の上ご案内いたします。',
      ].join('\n'),
    };
  }
  return {
    subject: '【アシスタ大垣】お問い合わせへのご回答',
    body: [
      `${inquiry.name} 様`,
      '',
      'この度は「アシスタ大垣」へお問い合わせいただき、誠にありがとうございます。',
      'ご相談いただきました内容につきまして、以下の通りご案内いたします。',
      '',
      '（こちらにご回答内容をご記入ください）',
    ].join('\n'),
  };
}

export interface AshistaInquiriesViewProps {
  onOpenAshistaInbox?: () => void;
  onSummaryUpdated?: () => void;
}

export const AshistaInquiriesView: React.FC<AshistaInquiriesViewProps> = ({
  onOpenAshistaInbox,
  onSummaryUpdated,
}) => {
  const [inquiries, setInquiries] = useState<AshistaInquiry[]>([]);
  const [resendConfigured, setResendConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [kindFilter, setKindFilter] = useState<'all' | InquiryKind>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | InquiryStatus>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [editStatus, setEditStatus] = useState<InquiryStatus>('new');
  const [editMemo, setEditMemo] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');

  const [savingMeta, setSavingMeta] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inquiries', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const list: AshistaInquiry[] = Array.isArray(data.inquiries) ? data.inquiries : [];
      setInquiries(list);
      setResendConfigured(data.resendConfigured !== false);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || '問い合わせ一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadInquiries();
  }, [loadInquiries]);

  const filtered = useMemo(() => {
    return inquiries.filter((inq) => {
      if (kindFilter !== 'all' && inq.kind !== kindFilter) return false;
      if (statusFilter !== 'all' && inq.status !== statusFilter) return false;
      return true;
    });
  }, [inquiries, kindFilter, statusFilter]);

  const selectedInquiry = useMemo(
    () => filtered.find((i) => i.id === selectedId) || null,
    [filtered, selectedId],
  );

  useEffect(() => {
    if (filtered.length === 0) {
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !filtered.some((i) => i.id === selectedId)) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  useEffect(() => {
    if (!selectedInquiry) return;
    setEditStatus(selectedInquiry.status);
    setEditMemo(selectedInquiry.memo || '');
    const tpl = defaultReplyTemplate(selectedInquiry);
    setReplySubject(tpl.subject);
    setReplyBody(tpl.body);
  }, [selectedInquiry]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4500);
  };

  const handleSaveMeta = async () => {
    if (!selectedInquiry) return;
    setSavingMeta(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/inquiries/${encodeURIComponent(selectedInquiry.id)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: editStatus, memo: editMemo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.inquiry) throw new Error(data.error || '更新に失敗しました。');
      setInquiries((prev) => prev.map((i) => (i.id === data.inquiry.id ? data.inquiry : i)));
      onSummaryUpdated?.();
      showToast('対応ステータス・社内メモを保存しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '保存に失敗しました。');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleQueueDraftForApproval = async () => {
    if (!selectedInquiry) return;
    if (!selectedInquiry.email) {
      setErrorMsg('メールアドレスが未入力のため下書き登録できません。');
      return;
    }
    if (!replySubject.trim() || !replyBody.trim()) {
      setErrorMsg('返信件名と本文を入力してください。');
      return;
    }
    setSendingReply(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/outbox', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'inquiry',
          sourceInquiryId: selectedInquiry.id,
          recipientName: selectedInquiry.name,
          toEmail: selectedInquiry.email,
          subject: replySubject.trim(),
          bodyText: replyBody.trim(),
          category: selectedInquiry.kind,
          status: 'awaiting_approval',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) throw new Error(data.error || '承認待ちへの登録に失敗しました。');
      onSummaryUpdated?.();
      showToast('アシスタ受信箱の「下書き・承認・送信管理」へ承認待ちとして登録しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '下書き登録に失敗しました。');
    } finally {
      setSendingReply(false);
    }
  };

  const handleSendReply = async () => {
    if (!selectedInquiry) return;
    if (!replySubject.trim() || !replyBody.trim()) {
      setErrorMsg('返信件名と本文を入力してください。');
      return;
    }
    setSendingReply(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/inquiries/${encodeURIComponent(selectedInquiry.id)}/reply`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: replySubject.trim(),
          body: replyBody.trim(),
          markStatus: editStatus === 'done' ? 'done' : 'in_progress',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.inquiry) throw new Error(data.error || 'メール送信に失敗しました。');
      setInquiries((prev) => prev.map((i) => (i.id === data.inquiry.id ? data.inquiry : i)));
      onSummaryUpdated?.();
      showToast(`${selectedInquiry.email} 宛にメールを送信しました（送信元: ashista@mstcorp.info）。`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'メール送信に失敗しました。');
    } finally {
      setSendingReply(false);
    }
  };

  const newCount = inquiries.filter((i) => i.status === 'new').length;
  const inProgressCount = inquiries.filter((i) => i.status === 'in_progress').length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <span>アシスタ大垣 OS</span>
            <span>/</span>
            <span className="text-orange-700 font-semibold">送信元: ashista@mstcorp.info（MST受信箱と完全分離）</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">アシスタ問い合わせ・応募一覧</h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            全 {inquiries.length}件（未対応 {newCount}件 · 対応中 {inProgressCount}件）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onOpenAshistaInbox && (
            <button
              type="button"
              onClick={onOpenAshistaInbox}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Inbox className="w-3.5 h-3.5 text-orange-600" />
              <span>アシスタ受信箱で一元管理</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadInquiries()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>再読込</span>
          </button>
        </div>
      </div>

      {!resendConfigured && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-3 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>メール送信設定が未完了のため、受付一覧の確認のみ利用できます。</span>
        </div>
      )}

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

      {/* Filters */}
      {(inquiries.length > 0 || kindFilter !== 'all' || statusFilter !== 'all') && (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 font-semibold mr-1">種別:</span>
          {(
            [
              ['all', 'すべて'],
              ['care_manager', 'ケアマネ・事業者'],
              ['recruit', 'メンバー応募'],
              ['contact', '一般相談'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setKindFilter(val)}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                kindFilter === val ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 font-semibold mr-1">状態:</span>
          {(
            [
              ['all', 'すべて'],
              ['new', '未対応'],
              ['in_progress', '対応中'],
              ['done', '完了'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                statusFilter === val ? 'bg-orange-600 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Master-Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
            {loading ? (
              <div className="p-4"><ListSkeleton rows={4} /></div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Inbox className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs font-medium text-slate-600">該当する問い合わせ・応募はありません</p>
                <p className="text-[11px] text-slate-400">
                  アシスタ大垣HPの問い合わせ・ケアマネ依頼・応募フォームから送信されるとここへ届きます。
                </p>
              </div>
            ) : (
              filtered.map((item) => {
                const selected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      selected ? 'bg-orange-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
                      <span className="font-semibold text-slate-700">
                        {kindLabel(item.kind)} ·{' '}
                        <span
                          className={
                            item.status === 'new'
                              ? 'text-rose-700'
                              : item.status === 'in_progress'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }
                        >
                          {statusLabel(item.status)}
                        </span>
                      </span>
                      <span className="tabular-nums">
                        {new Date(item.createdAt).toLocaleString('ja-JP', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      {item.name} 様
                      {item.organization && (
                        <span className="text-xs font-normal text-slate-500 ml-1.5">({item.organization})</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 line-clamp-2 mt-1">{item.message}</div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Detail + Individual Reply */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          {!selectedInquiry ? (
            <div className="py-16 text-center text-xs text-slate-400">
              左の一覧から問い合わせを選択すると、内容確認と個別メール返信ができます。
            </div>
          ) : (
            <div className="space-y-5">
              {/* Applicant Summary */}
              <div className="pb-4 border-b border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">
                    {kindLabel(selectedInquiry.kind)} · 受信{' '}
                    <span className="tabular-nums">
                      {new Date(selectedInquiry.createdAt).toLocaleString('ja-JP')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as InquiryStatus)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold bg-white"
                    >
                      <option value="new">未対応</option>
                      <option value="in_progress">対応中</option>
                      <option value="done">完了</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleSaveMeta}
                      disabled={savingMeta}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingMeta ? '保存中...' : '保存'}</span>
                    </button>
                  </div>
                </div>

                <h2 className="text-lg font-bold text-slate-900">
                  {selectedInquiry.name} 様
                  {selectedInquiry.organization && (
                    <span className="text-sm font-medium text-slate-600 ml-2">
                      ／ {selectedInquiry.organization}
                    </span>
                  )}
                </h2>

                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 pt-1">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {selectedInquiry.phone}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    {selectedInquiry.email || 'メールアドレス未入力'}
                  </span>
                </div>
              </div>

              {/* Message */}
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-700">お問い合わせ・応募内容</div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {selectedInquiry.message}
                </div>
              </div>

              {/* Memo */}
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-700">対応メモ（社内用）</div>
                <textarea
                  rows={2}
                  value={editMemo}
                  onChange={(e) => setEditMemo(e.target.value)}
                  placeholder="折り返し架電の内容や日程調整メモなど"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                />
              </div>

              {/* Individual Email Reply */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">個別メール返信</h3>
                  <span className="text-[11px] text-slate-500">From: ashista@mstcorp.info</span>
                </div>

                {!selectedInquiry.email ? (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600">
                    メールアドレスが未入力のため、お電話（{selectedInquiry.phone}）にてご連絡ください。
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={replySubject}
                      onChange={(e) => setReplySubject(e.target.value)}
                      placeholder="メール件名"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                    />
                    <textarea
                      rows={6}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder="返信本文"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-orange-500"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        宛先：{selectedInquiry.email}（送信すると自動で署名が添付されます）
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleQueueDraftForApproval()}
                          disabled={sendingReply}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>下書き・承認待ちへ送る</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSendReply}
                          disabled={sendingReply || !resendConfigured}
                          title={!resendConfigured ? 'メール送信設定が未完了のため送信できません' : undefined}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{sendingReply ? '送信中...' : 'メールを送信'}</span>
                        </button>
                      </div>
                      {!resendConfigured && (
                        <p className="w-full text-right text-[11px] text-amber-700">
                          ※ メール送信設定が未完了のため、下書き・承認待ちへの保存のみ利用できます。
                        </p>
                      )}
                    </div>
                  </>
                )}

                {selectedInquiry.replyHistory.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-xs font-bold text-slate-700">
                      返信履歴（{selectedInquiry.replyHistory.length}件）
                    </div>
                    <div className="space-y-2">
                      {[...selectedInquiry.replyHistory].reverse().map((rep) => (
                        <div key={rep.id} className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span className="font-semibold text-slate-700">{rep.subject}</span>
                            <span className="tabular-nums">{new Date(rep.sentAt).toLocaleString('ja-JP')}</span>
                          </div>
                          <div className="text-slate-700 whitespace-pre-wrap">{rep.body}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
