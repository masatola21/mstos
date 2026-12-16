import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mail, MailOpen, Reply, Send, RefreshCw, Settings, Trash2, CheckCircle2, AlertTriangle, AlertCircle, ShieldCheck, Globe, Info, X, FileText, Maximize2, Minimize2, Ban, ShieldAlert, CalendarCheck, Filter, Search, Paperclip, Download, Image as ImageIcon, AlignLeft, Sparkles, ExternalLink, Video } from 'lucide-react';
import { getSupabase, getAuthHeaders } from '../../lib/supabaseClient';
import { useSendDrawer } from '../../context/SendDrawerContext';
import { useInboxRealtime } from '../../hooks/useInboxRealtime';
import { syncTimeRexFromInboxHistory } from '../../services/calendarService';
import { LinkifiedText } from '../common/LinkifiedText';
import { OverflowMenu } from '../common/OverflowMenu';
import { ListSkeleton, StatPillSkeleton } from '../common/LoadingSkeleton';
import { extractQuickActionUrls, htmlToReadableTextPreservingLinks } from '../../utils/linkify';
import { buildInboundEmailSrcDoc, hasRichEmailHtml } from '../../utils/inboundEmailHtml';
import {
  newestReceivedAt,
  removeMessages,
  replaceMessagesIfChanged,
  sortByReceivedAtDesc,
  upsertMessages,
} from '../../utils/inboxSync';
import {
  countUnreadEmails,
  isEmailMessageRead,
  loadLocalReadEmailIds,
  saveLocalReadEmailIds,
  updateLocalEmailReadIds,
} from '../../utils/inboxReadState';
import {
  buildEntityFilterOptions,
  matchesEntityFilter,
} from '../../utils/entityFilter';

type InboundEmailAttachment = {
  id: string;
  filename: string;
  content_type: string;
  content_disposition?: string;
  content_id?: string | null;
  size?: number;
  preview_url?: string | null;
  download_url?: string | null;
  is_image?: boolean;
  is_inline?: boolean;
};

// 一覧の状態は本文なし（軽量）。本文は text_body / html_body が入っているときだけ読み込み済み。
type InboxMessage = {
  id: string;
  from_email: string;
  to_emails: string[];
  subject: string;
  text_body?: string;
  html_body?: string;
  resolved_html_body?: string;
  attachments?: InboundEmailAttachment[];
  received_at: string;
  backup_status?: 'sent' | 'failed' | 'skipped';
  backup_error?: string | null;
  is_read?: boolean;
  read_at?: string | null;
};

type CachedEmailBody = {
  text_body?: string;
  html_body?: string;
  resolved_html_body?: string;
  attachments?: InboundEmailAttachment[];
};

type ContactMetaItem = {
  contactId: string;
  companyId: string | null;
  companyName: string | null;
  lineUserId: string | null;
};

// タブ切り替え時に即座に前回の一覧・本文を再表示するためのインメモリキャッシュ
let cachedInboxSnapshot: {
  ownerId: string;
  messages: InboxMessage[];
  contactNames: Record<string, string>;
  contactMetaByEmail: Record<string, ContactMetaItem>;
  inAddress: string;
  fwdAddress: string;
  fwdEnabled: boolean;
  bodyMap: Record<string, CachedEmailBody>;
} | null = null;

// 画面表示に影響しうる項目。これらが変わらなければ一覧を再描画しない。
const EMAIL_LIST_KEYS = ['subject', 'from_email', 'backup_status', 'backup_error', 'is_read'] as const satisfies readonly (keyof InboxMessage)[];

const hasBody = (m: InboxMessage) => m.text_body !== undefined || m.html_body !== undefined;
const bodyTextOf = (m: InboxMessage) => {
  const plain = (m.text_body || '').trim();
  if (plain) return plain;
  return htmlToReadableTextPreservingLinks(m.resolved_html_body || m.html_body || '');
};

function formatAttachmentBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ASHISTA_RECIPIENT_REGEX =
  /(?:^|[\s<,"'])ashista(?:\+[^@]+)?@(?:mstcorp\.info|(?:[a-z0-9-]+\.)*resend\.app)(?:$|[\s>,"'])/i;

function isAshistaRecipientRow(row: { to_emails?: any } | null | undefined): boolean {
  const list = Array.isArray(row?.to_emails)
    ? row.to_emails
    : typeof row?.to_emails === 'string'
      ? row.to_emails.split(',')
      : [];
  return list.some((entry: any) => ASHISTA_RECIPIENT_REGEX.test(String(entry || '').trim()));
}

// 一覧には本文を持たせない（Realtime通知などで本文付きの行が届いても取り除く）
function toLightMessage(row: any): InboxMessage {
  const { text_body: _text, html_body: _html, resolved_html_body: _rhtml, attachments: _att, ...rest } = row || {};
  return rest as InboxMessage;
}

// 選択中メッセージに最新の一覧情報を反映する（本文は保持し、変化がなければ同じ参照を返す）
function mergeSelected(prev: InboxMessage | null, incoming: readonly InboxMessage[]): InboxMessage | null {
  if (!prev) return prev;
  const fresh = incoming.find((m) => m.id === prev.id);
  if (!fresh) return prev;
  const unchanged = EMAIL_LIST_KEYS.every((key) => prev[key] === fresh[key]);
  return unchanged ? prev : { ...prev, ...fresh };
}

// 送信元は「名前 <アドレス>」の形で届くことがあるため、名前とアドレスに分ける
function parseSender(raw: string): { name: string; address: string } {
  const text = (raw || '').trim();
  const match = text.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1].trim(), address: match[2].trim() };
  return { name: '', address: text };
}

function getTimeRexInboxBadge(m: InboxMessage): { label: string; className: string } | null {
  const from = (m.from_email || '').toLowerCase();
  const subject = (m.subject || '').toLowerCase();
  const looksLikeTimeRex =
    from.includes('timerex') ||
    subject.includes('timerex') ||
    /日程(?:確定|調整完了|変更|キャンセル)|日時(?:確定|変更)|予約(?:完了|確定|変更|キャンセル)/.test(m.subject || '');
  if (!looksLikeTimeRex) return null;
  if (/キャンセル|取消|cancel/.test(subject)) {
    return { label: 'TimeRex キャンセル', className: 'bg-rose-50 text-rose-700 border-rose-200' };
  }
  if (/変更|再調整|resched/.test(subject)) {
    return { label: 'TimeRex 変更', className: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (/リマインド|まもなく|間もなく|reminder/.test(subject)) {
    return { label: 'TimeRex リマインド', className: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  return { label: 'TimeRex 予約', className: 'bg-sky-50 text-sky-700 border-sky-200' };
}

export interface MarketingEmailInboxViewProps {
  onNavigateSendCenter?: () => void;
  onUnreadCountChange?: (unreadCount: number) => void;
}

export const MarketingEmailInboxView: React.FC<MarketingEmailInboxViewProps> = ({
  onNavigateSendCenter,
  onUnreadCountChange,
}) => {
  const db = getSupabase();
  const { openSendDrawer } = useSendDrawer();
  const [ownerId, setOwnerId] = useState('');
  const [isBodyExpanded, setIsBodyExpanded] = useState(false);
  const [syncingTimeRex, setSyncingTimeRex] = useState(false);

  // 画面遷移から戻ってきても設定が消えないよう localStorage を初期値として使用
  const [address, setAddress] = useState<string>(() => {
    try {
      return localStorage.getItem('mst_email_inbound_address') || 'contact@mstcorp.info';
    } catch {
      return 'contact@mstcorp.info';
    }
  });
  const [backupAddress, setBackupAddress] = useState<string>(() => {
    try {
      return localStorage.getItem('mst_email_backup_address') || 'mst.shikumikaizen@gmail.com';
    } catch {
      return 'mst.shikumikaizen@gmail.com';
    }
  });
  const [backupEnabled, setBackupEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mst_email_backup_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [savedConfig, setSavedConfig] = useState(() => {
    let savedIn = 'contact@mstcorp.info';
    let savedFwd = 'mst.shikumikaizen@gmail.com';
    let savedEn = false;
    try {
      savedIn = localStorage.getItem('mst_email_inbound_address') || 'contact@mstcorp.info';
      savedFwd = localStorage.getItem('mst_email_backup_address') || 'mst.shikumikaizen@gmail.com';
      savedEn = localStorage.getItem('mst_email_backup_enabled') === 'true';
    } catch {}
    return { address: savedIn, backupAddress: savedFwd, backupEnabled: savedEn };
  });

  const [messages, setMessages] = useState<InboxMessage[]>(() => cachedInboxSnapshot?.messages || []);
  const [selected, setSelected] = useState<InboxMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingForward, setTestingForward] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showConfig, setShowConfig] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [hasLoaded, setHasLoaded] = useState<boolean>(() => Boolean(cachedInboxSnapshot));
  const [contactNames, setContactNames] = useState<Record<string, string>>(() => cachedInboxSnapshot?.contactNames || {});
  const [contactMetaByEmail, setContactMetaByEmail] = useState<Record<string, ContactMetaItem>>(
    () => cachedInboxSnapshot?.contactMetaByEmail || {},
  );
  const [entityFilter, setEntityFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => loadLocalReadEmailIds());
  const [unreadOnlyFilter, setUnreadOnlyFilter] = useState(false);
  // 選択したメールの本文を読み込み中／失敗したときの状態
  const [bodyStatus, setBodyStatus] = useState<{ id: string; state: 'loading' | 'error' } | null>(null);
  const [bodyViewMode, setBodyViewMode] = useState<'auto' | 'html' | 'text'>('auto');
  const [previewImage, setPreviewImage] = useState<{ url: string; filename: string; attachment?: InboundEmailAttachment } | null>(null);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);

  // 取得済み本文のメモリキャッシュと重複リクエスト防止
  const bodyCacheRef = useRef<Map<string, CachedEmailBody>>(
    new Map(Object.entries(cachedInboxSnapshot?.bodyMap || {})),
  );
  const inFlightBodyRef = useRef<Map<string, Promise<CachedEmailBody | null>>>(new Map());

  useEffect(() => {
    if (!isBodyExpanded && !previewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewImage) setPreviewImage(null);
        else setIsBodyExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBodyExpanded, previewImage]);

  // 差分取得の起点にするため、最新の一覧を ref でも保持
  const messagesRef = useRef<InboxMessage[]>(cachedInboxSnapshot?.messages || []);
  const hasLoadedRef = useRef(Boolean(cachedInboxSnapshot));
  useEffect(() => {
    messagesRef.current = messages;
    if (cachedInboxSnapshot && ownerId && cachedInboxSnapshot.ownerId === ownerId) {
      cachedInboxSnapshot.messages = messages;
    }
  }, [messages, ownerId]);

  // メール受信診断・MXレコード判定状態
  const [diagnostics, setDiagnostics] = useState<any | null>(null);
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(false);

  // テスト用受信シミュレータモーダル
  const [showSimulateModal, setShowSimulateModal] = useState(false);
  const [simSender, setSimSender] = useState('client.test@example.com');
  const [simSubject, setSimSubject] = useState('【業務改善の相談】システム導入と業務自動化について');
  const [simBody, setSimBody] = useState('有限会社MST 大橋様\n\nお世話になっております。業務改善について相談させていただけますでしょうか。\n\n株式会社テストクライアント\n担当: 田中 太郎');
  const [simulating, setSimulating] = useState(false);

  // 迷惑メール・受信拒否リスト状態
  type BlocklistItem = {
    id: string;
    pattern: string;
    match_type: 'address' | 'domain';
    reason?: string;
    created_at: string;
  };
  const [blocklist, setBlocklist] = useState<BlocklistItem[]>([]);
  const [loadingBlocklist, setLoadingBlocklist] = useState(false);
  const [showBlocklistModal, setShowBlocklistModal] = useState(false);
  const [newBlockPattern, setNewBlockPattern] = useState('');
  const [newBlockReason, setNewBlockReason] = useState('迷惑メール・営業DM');

  const loadBlocklist = async () => {
    setLoadingBlocklist(true);
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/email/blocklist', { headers: { ...authHeaders } });
      if (res.ok) {
        const data = await res.json();
        setBlocklist(data.blocklist || []);
      }
    } catch (err) {
      console.warn('Failed to load blocklist:', err);
    } finally {
      setLoadingBlocklist(false);
    }
  };

  const handleBlockSender = async (rawSender: string) => {
    const parsed = parseSender(rawSender);
    const targetEmail = (parsed.address || rawSender).trim().toLowerCase();
    if (!targetEmail) return;

    const domain = targetEmail.includes('@') ? '@' + targetEmail.split('@')[1] : '';
    const confirmMsg = `送信元「${targetEmail}」を受信拒否（迷惑メール登録）しますか？\n\n・今後このアドレスからのメールは自動でブロック（破棄）されます。\n・受信トレイにあるこの送信者からのメールも合わせて削除します。\n\n（※ドメイン全体「${domain}」をまとめて拒否したい場合は、受信拒否リスト管理画面から登録できます）`;

    if (!window.confirm(confirmMsg)) return;

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          pattern: targetEmail,
          match_type: 'address',
          reason: '受信箱からのワンクリック迷惑メール拒否',
          delete_existing: true,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || '受信拒否の登録に失敗しました。');

      setNotice(`「${targetEmail}」を受信拒否リストに追加しました。受信トレイから ${result.deletedExistingCount || 0} 件の関連メールを削除しました。`);
      setSelected(null);
      await Promise.all([load(), loadBlocklist()]);
    } catch (err: any) {
      setError(err?.message || '受信拒否の登録に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveBlock = async (id: string, pattern: string) => {
    if (!window.confirm(`「${pattern}」の受信拒否を解除しますか？`)) return;
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch(`/api/email/blocklist/${id}`, {
        method: 'DELETE',
        headers: { ...authHeaders },
      });
      if (!res.ok) throw new Error('解除に失敗しました。');
      setNotice(`「${pattern}」の受信拒否を解除しました。`);
      await loadBlocklist();
    } catch (err: any) {
      setError(err?.message || '解除に失敗しました。');
    }
  };

  const handleAddCustomBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = newBlockPattern.trim().toLowerCase();
    if (!pattern) return;
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          pattern,
          match_type: pattern.startsWith('@') ? 'domain' : 'address',
          reason: newBlockReason.trim() || '迷惑メール・営業DM',
          delete_existing: true,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || '登録に失敗しました。');
      setNotice(`「${pattern}」を受信拒否リストに追加しました。`);
      setNewBlockPattern('');
      await Promise.all([load(), loadBlocklist()]);
    } catch (err: any) {
      setError(err?.message || '登録に失敗しました。');
    }
  };

  // 未保存の変更があるかどうか判定
  const isDirty =
    address.trim().toLowerCase() !== savedConfig.address.trim().toLowerCase() ||
    backupAddress.trim().toLowerCase() !== savedConfig.backupAddress.trim().toLowerCase() ||
    backupEnabled !== savedConfig.backupEnabled;

  // 連絡先に登録されている名前を優先し、なければメールの送信者名を使う
  const senderOf = (raw: string) => {
    const parsed = parseSender(raw);
    const name = contactNames[parsed.address.toLowerCase()] || parsed.name;
    return { name: name && name.toLowerCase() !== parsed.address.toLowerCase() ? name : '', address: parsed.address };
  };

  // 1件ぶんの本文・画像・添付ファイルを取得する（キャッシュ・重複排除・先読み対応）
  const fetchMessageBody = async (
    id: string,
    opts?: { markRead?: boolean },
  ): Promise<CachedEmailBody | null> => {
    const cached = bodyCacheRef.current.get(id);
    if (cached) return cached;

    const existingPromise = inFlightBodyRef.current.get(id);
    if (existingPromise) return existingPromise;

    const task = (async (): Promise<CachedEmailBody | null> => {
      try {
        const headers = await getAuthHeaders();
        const qs = opts?.markRead === false ? '?markRead=0' : '';
        const res = await fetch(`/api/inbox/email/messages/${encodeURIComponent(id)}${qs}`, { headers });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data?.success || !data.message) return null;
        const detail: CachedEmailBody = {
          text_body: data.message.text_body ?? '',
          html_body: data.message.html_body ?? '',
          resolved_html_body: data.message.resolved_html_body ?? data.message.html_body ?? '',
          attachments: Array.isArray(data.message.attachments) ? data.message.attachments : [],
        };
        bodyCacheRef.current.set(id, detail);
        if (cachedInboxSnapshot) {
          cachedInboxSnapshot.bodyMap[id] = detail;
        }
        return detail;
      } catch {
        return null;
      } finally {
        inFlightBodyRef.current.delete(id);
      }
    })();

    inFlightBodyRef.current.set(id, task);
    return task;
  };

  const prefetchMessageBody = (id: string) => {
    if (!id || bodyCacheRef.current.has(id) || inFlightBodyRef.current.has(id)) return;
    void fetchMessageBody(id, { markRead: false });
  };

  const handleDownloadAttachment = async (messageId: string, att: InboundEmailAttachment) => {
    const url = att.download_url || `/api/inbox/email/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(att.id)}`;
    setDownloadingAttId(att.id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error('添付ファイルをダウンロードできませんでした。');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = att.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    } catch (err: any) {
      setError(err?.message || '添付ファイルをダウンロードできませんでした。');
    } finally {
      setDownloadingAttId(null);
    }
  };

  const unreadCount = useMemo(
    () => countUnreadEmails(messages, localReadIds),
    [messages, localReadIds],
  );

  const entityOptions = useMemo(
    () =>
      buildEntityFilterOptions(
        messages.map((m) => {
          const parsed = parseSender(m.from_email);
          const senderEmail = parsed.address.trim().toLowerCase();
          const meta = senderEmail ? contactMetaByEmail[senderEmail] : undefined;
          return {
            companyName: meta?.companyName || null,
            personName: (senderEmail && contactNames[senderEmail]) || parsed.name || null,
          };
        }),
      ),
    [messages, contactMetaByEmail, contactNames],
  );
  const hasActiveFilters = entityFilter !== 'all' || searchQuery.trim() !== '' || unreadOnlyFilter;

  const displayedMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (unreadOnlyFilter && isEmailMessageRead(m, localReadIds)) return false;
      const parsed = parseSender(m.from_email);
      const senderEmail = parsed.address.trim().toLowerCase();
      const meta = senderEmail ? contactMetaByEmail[senderEmail] : undefined;
      const resolvedPersonName = (senderEmail && contactNames[senderEmail]) || parsed.name || null;

      if (!matchesEntityFilter(entityFilter, meta?.companyName || null, resolvedPersonName)) {
        return false;
      }

      if (q) {
        const senderName = (resolvedPersonName || '').toLowerCase();
        const companyName = (meta?.companyName || '').toLowerCase();
        const subjectText = (m.subject || '').toLowerCase();
        if (
          !senderEmail.includes(q) &&
          !senderName.includes(q) &&
          !companyName.includes(q) &&
          !subjectText.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    messages,
    unreadOnlyFilter,
    localReadIds,
    entityFilter,
    searchQuery,
    contactMetaByEmail,
    contactNames,
  ]);

  const onUnreadCountChangeRef = useRef(onUnreadCountChange);
  onUnreadCountChangeRef.current = onUnreadCountChange;
  useEffect(() => {
    if (hasLoadedRef.current) {
      onUnreadCountChangeRef.current?.(unreadCount);
    }
  }, [unreadCount]);

  const updateReadState = async (ids: string[], isRead: boolean) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const nowIso = isRead ? new Date().toISOString() : null;

    setLocalReadIds((prev) => updateLocalEmailReadIds(prev, ids, isRead));
    setMessages((prev) =>
      prev.map((m) => (idSet.has(m.id) ? { ...m, is_read: isRead, read_at: nowIso } : m)),
    );
    setSelected((prev) =>
      prev && idSet.has(prev.id) ? { ...prev, is_read: isRead, read_at: nowIso } : prev,
    );

    try {
      const headers = await getAuthHeaders();
      await fetch('/api/inbox/email/read-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ ids, isRead }),
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
      }
    } catch {
      // non-blocking
    }
  };

  const markAllAsRead = async () => {
    const unreadIds = messages
      .filter((m) => !isEmailMessageRead(m, localReadIds))
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      const idSet = new Set(unreadIds);
      const nowIso = new Date().toISOString();
      setLocalReadIds((prev) => updateLocalEmailReadIds(prev, unreadIds, true));
      setMessages((prev) =>
        prev.map((m) => (idSet.has(m.id) ? { ...m, is_read: true, read_at: nowIso } : m)),
      );
      setSelected((prev) => (prev ? { ...prev, is_read: true, read_at: nowIso } : prev));
    }

    try {
      const headers = await getAuthHeaders();
      await fetch('/api/inbox/email/read-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ markAll: true, ids: unreadIds, isRead: true }),
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
      }
    } catch {
      // non-blocking
    }
  };

  // メールを選択し、既読化＆本文・画像・添付ファイルが未取得なら読み込む
  const selectMessage = async (m: InboxMessage) => {
    setBodyViewMode('auto');
    const cachedBody = bodyCacheRef.current.get(m.id);
    const alreadyRead = isEmailMessageRead(m, localReadIds);
    const optimistic: InboxMessage = {
      ...m,
      ...(cachedBody || {}),
      ...(alreadyRead ? {} : { is_read: true, read_at: m.read_at || new Date().toISOString() }),
    };
    setSelected(optimistic);

    if (!alreadyRead) {
      void updateReadState([m.id], true);
    }

    if ((hasBody(m) && m.attachments !== undefined) || cachedBody) {
      setBodyStatus(null);
      return;
    }
    setBodyStatus({ id: m.id, state: 'loading' });
    const detail = await fetchMessageBody(m.id);
    if (detail) {
      setSelected((prev) => (prev && prev.id === m.id ? { ...prev, ...detail } : prev));
      setBodyStatus((prev) => (prev && prev.id === m.id ? null : prev));
    } else {
      setBodyStatus((prev) => (prev && prev.id === m.id ? { id: m.id, state: 'error' } : prev));
    }
  };

  const handleReplySelected = async () => {
    if (!selected) return;
    let target = selected;
    if (!hasBody(target)) {
      // 本文の読み込みが終わる前に返信が押された場合は、ここで取得してから引用する
      const detail = await fetchMessageBody(target.id);
      if (detail) target = { ...target, ...detail };
    }
    const cleanBody = bodyTextOf(target);
    const quote = `\n\n\n--- ${selected.from_email} からの引用メッセージ ---\n${cleanBody.trim()}`;
    const replySubject = selected.subject?.startsWith('Re:') ? selected.subject : `Re: ${selected.subject || ''}`;
    openSendDrawer({
      channel: 'email',
      kind: 'announcement',
      subject: replySubject,
      body: quote,
      initialRecipientEmail: parseSender(selected.from_email).address,
    });
  };

  const load = async () => {
    if (!db) return;
    // ローカルセッションを優先参照（getUserのネットワーク往復を回避）
    const { data: sessionData } = await db.auth.getSession();
    let activeUser = sessionData.session?.user || null;
    let accessToken = sessionData.session?.access_token || '';
    if (!activeUser) {
      const { data: auth } = await db.auth.getUser();
      activeUser = auth.user;
      if (activeUser) {
        const refreshed = await db.auth.getSession();
        accessToken = refreshed.data.session?.access_token || '';
      }
    }
    if (!activeUser) {
      setError('ログインしてください。');
      return;
    }
    const uid = activeUser.id;
    setOwnerId(uid);

    if (cachedInboxSnapshot && cachedInboxSnapshot.ownerId !== uid) {
      cachedInboxSnapshot = null;
      bodyCacheRef.current.clear();
    }

    const headers: Record<string, string> = accessToken
      ? { Authorization: `Bearer ${accessToken}` }
      : await getAuthHeaders();

    // メッセージ一覧と連絡先・会社マスタを同時に並列開始し、一覧は到着次第すぐ表示する
    const contactsPromise = Promise.all([
      db.from('contacts').select('id,full_name,email,company_id,line_user_id').limit(5000),
      db.from('companies').select('id,company_name').limit(2000),
    ]);

    let inAddress = '';
    let fwdAddress = 'mst.shikumikaizen@gmail.com';
    let fwdEnabled = false;
    let loadedMessages: InboxMessage[] = [];
    let apiLoaded = false;

    try {
      const res = await fetch('/api/inbox/email/messages?light=1', { headers });
      if (res.ok) {
        const apiData = await res.json();
        if (apiData.success) {
          apiLoaded = true;
          inAddress = apiData.inboundAddress || 'contact@mstcorp.info';
          fwdAddress = apiData.backupForwardAddress || 'mst.shikumikaizen@gmail.com';
          fwdEnabled = Boolean(apiData.backupForwardEnabled);
          loadedMessages = ((apiData.messages || []) as any[])
            .filter((m) => !isAshistaRecipientRow(m))
            .map(toLightMessage);
        }
      }
    } catch {}

    if (loadedMessages.length === 0 && inAddress === '') {
      try {
        const [settings, inbox] = await Promise.all([
          db.from('email_channel_integrations').select('inbound_address').eq('owner_id', uid).maybeSingle(),
          db.from('email_inbox_messages').select('id, from_email, to_emails, subject, received_at').order('received_at', { ascending: false }).limit(500),
        ]);
        inAddress = settings.data?.inbound_address || 'contact@mstcorp.info';
        loadedMessages = ((inbox.data || []) as InboxMessage[]).filter((m) => !isAshistaRecipientRow(m));
      } catch (err: any) {
        console.warn('Fallback direct query error:', err);
      }
    }

    const resolvedIn = inAddress || 'contact@mstcorp.info';
    const resolvedFwd = fwdAddress || 'mst.shikumikaizen@gmail.com';

    // サーバー設定の取得に失敗した時だけ localStorage をフォールバック参照する（取得成功時はサーバー状態を正とする）
    let finalFwdEnabled = fwdEnabled;
    if (!apiLoaded) {
      try {
        const stored = localStorage.getItem('mst_email_backup_enabled');
        if (stored === 'true') {
          finalFwdEnabled = true;
        }
      } catch {}
    }

    setAddress(resolvedIn);
    setBackupAddress(resolvedFwd);
    setBackupEnabled(finalFwdEnabled);
    setSavedConfig({
      address: resolvedIn,
      backupAddress: resolvedFwd,
      backupEnabled: finalFwdEnabled,
    });
    try {
      localStorage.setItem('mst_email_inbound_address', resolvedIn);
      localStorage.setItem('mst_email_backup_address', resolvedFwd);
      localStorage.setItem('mst_email_backup_enabled', String(finalFwdEnabled));
    } catch {}

    setMessages((prev) => replaceMessagesIfChanged(prev, loadedMessages, EMAIL_LIST_KEYS));
    hasLoadedRef.current = true;
    setHasLoaded(true);
    setCheckedIds([]);

    // 選択中メッセージのステータス同期（読み込み済みの本文は保持する）
    setSelected((prev) => mergeSelected(prev, loadedMessages));

    // 上位3件の本文を裏で先読み（未読のまま保持し、クリック時に即表示する）
    if (loadedMessages.length > 0) {
      setTimeout(() => {
        loadedMessages.slice(0, 3).forEach((m) => prefetchMessageBody(m.id));
      }, 120);
    }

    // 並行実行していた連絡先・会社情報の到着を反映
    const [contactsRes, companiesRes] = await contactsPromise;

    const companyNamesById: Record<string, string> = {};
    (companiesRes.data || []).forEach((comp: any) => {
      if (comp.id && comp.company_name) {
        companyNamesById[String(comp.id)] = String(comp.company_name);
      }
    });

    const names: Record<string, string> = {};
    const metaMap: Record<string, ContactMetaItem> = {};
    (contactsRes.data || []).forEach((c: any) => {
      const cleanEmail = c.email ? String(c.email).trim().toLowerCase() : '';
      if (!cleanEmail) return;
      if (c.full_name) names[cleanEmail] = String(c.full_name);
      const companyId = c.company_id ? String(c.company_id) : null;
      metaMap[cleanEmail] = {
        contactId: String(c.id),
        companyId,
        companyName: companyId ? companyNamesById[companyId] || null : null,
        lineUserId: c.line_user_id ? String(c.line_user_id) : null,
      };
    });

    setContactNames(names);
    setContactMetaByEmail(metaMap);

    const nextBodyMap: Record<string, CachedEmailBody> = {};
    bodyCacheRef.current.forEach((v, k) => {
      nextBodyMap[k] = v;
    });
    cachedInboxSnapshot = {
      ownerId: uid,
      messages: loadedMessages,
      contactNames: names,
      contactMetaByEmail: metaMap,
      inAddress: resolvedIn,
      fwdAddress: resolvedFwd,
      fwdEnabled: finalFwdEnabled,
      bodyMap: nextBodyMap,
    };
  };

  // メッセージのみの同期（入力中の設定を崩さずに新着を取得）。
  //   full=false: 最新の受信日時より新しいメールだけ取得（差分）
  //   full=true : 一覧を全件取得し直す（削除や控え転送の状態変化も反映）
  // どちらも本文は取得せず、内容が変わらなければ画面は再描画しない。
  const syncMessages = async (full: boolean) => {
    try {
      const headers = await getAuthHeaders();
      const params = new URLSearchParams({ light: '1', messagesOnly: '1' });
      const since = full ? null : newestReceivedAt(messagesRef.current);
      if (since) params.set('since', since);
      const res = await fetch(`/api/inbox/email/messages?${params.toString()}`, { headers });
      if (!res.ok) return;
      const apiData = await res.json();
      if (!apiData.success || !Array.isArray(apiData.messages)) return;

      const incoming = (apiData.messages as any[])
        .filter((m) => !isAshistaRecipientRow(m))
        .map(toLightMessage);
      setMessages((prev) =>
        since
          ? upsertMessages(prev, incoming, EMAIL_LIST_KEYS)
          : replaceMessagesIfChanged(prev, sortByReceivedAtDesc(incoming), EMAIL_LIST_KEYS)
      );
      setSelected((prev) => mergeSelected(prev, incoming));
    } catch {}
  };

  useEffect(() => {
    void load();
    void loadBlocklist();
  }, [db]);

  // 自動更新: Supabase Realtime を主役にし、接続できないときだけ30秒間隔の差分ポーリングに切り替える。
  // タブが非表示の間は止まり、表示に戻ったときに1回だけ同期する。
  useInboxRealtime({
    db,
    channelName: 'email_inbox_realtime_sync',
    table: 'email_inbox_messages',
    onInsert: (row) => {
      if (isAshistaRecipientRow(row)) return;
      setMessages((prev) => upsertMessages(prev, [toLightMessage(row)], EMAIL_LIST_KEYS));
    },
    onUpdate: (row) => {
      if (isAshistaRecipientRow(row)) return;
      const updated = toLightMessage(row);
      setMessages((prev) => upsertMessages(prev, [updated], EMAIL_LIST_KEYS));
      setSelected((prev) => mergeSelected(prev, [updated]));
    },
    onDelete: (row) => {
      const id = row?.id ? String(row.id) : '';
      if (!id) {
        void syncMessages(true);
        return;
      }
      setMessages((prev) => removeMessages(prev, [id]));
      setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev));
      setSelected((prev) => (prev && prev.id === id ? null : prev));
    },
    onSync: syncMessages,
  });

  // 受信診断を実行
  const runDiagnostics = async () => {
    setLoadingDiagnostics(true);
    try {
      const headers = await getAuthHeaders();
      const domain = (address.split('@')[1] || 'mstcorp.info').trim();
      const res = await fetch(`/api/inbox/email/diagnostics?domain=${encodeURIComponent(domain)}`, { headers });
      if (res.ok) {
        const data = await res.json();
        setDiagnostics(data);
      }
    } catch (err: any) {
      console.warn('Diagnostics error:', err);
    } finally {
      setLoadingDiagnostics(false);
    }
  };

  // テスト用受信シミュレーション実行
  const handleSimulateInbound = async () => {
    if (!simSender.trim() || !simSubject.trim()) return;
    setSimulating(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/inbox/email/simulate-inbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          fromEmail: simSender.trim(),
          toEmail: address.trim() || 'contact@mstcorp.info',
          subject: simSubject.trim(),
          bodyText: simBody.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'テスト受信に失敗しました。');

      setNotice(
        `テストメールを受信トレイに登録しました！` +
        (data.forwardDecision?.shouldForward
          ? ` Gmail控え（${backupAddress}）へのコピー送信を実行しました。`
          : `（Gmail控え転送: ${data.forwardDecision?.reason || '無効'}）`)
      );
      setShowSimulateModal(false);
      await syncMessages(true);
    } catch (err: any) {
      setError(err?.message || 'テスト受信シミュレーション中にエラーが発生しました。');
    } finally {
      setSimulating(false);
    }
  };

  const deleteMessages = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (!window.confirm(ids.length + '件のメールを受信箱から削除します。元に戻せません。よろしいですか？')) return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/inbox/email/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ ids }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'メールを削除できませんでした。');
      const deleted = new Set<string>((result.deletedIds || []).map(String));
      deleted.forEach((id) => {
        bodyCacheRef.current.delete(id);
        if (cachedInboxSnapshot) delete cachedInboxSnapshot.bodyMap[id];
      });
      setMessages((prev) => prev.filter((m) => !deleted.has(m.id)));
      setCheckedIds((prev) => prev.filter((id) => !deleted.has(id)));
      setSelected((current) => (current && deleted.has(current.id) ? null : current));
      const failed = ids.length - deleted.size;
      setNotice(deleted.size + '件のメールを削除しました。' + (failed > 0 ? '（' + failed + '件は削除できませんでした）' : ''));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
      }
    } catch (e: any) {
      setError(e?.message || 'メールを削除できませんでした。');
    } finally {
      setDeleting(false);
    }
  };

  const deleteAllMessages = async () => {
    setDeletingAll(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/inbox/email/delete-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || '受信メールの全削除に失敗しました。');
      const count = typeof result.deletedCount === 'number' ? result.deletedCount : messages.length;
      bodyCacheRef.current.clear();
      if (cachedInboxSnapshot) {
        cachedInboxSnapshot.messages = [];
        cachedInboxSnapshot.bodyMap = {};
      }
      setMessages([]);
      setCheckedIds([]);
      setSelected(null);
      setIsBodyExpanded(false);
      saveLocalReadEmailIds(new Set());
      setLocalReadIds(new Set());
      setShowDeleteAllModal(false);
      setNotice(`受信トレイのメール（${count}件）をすべて削除しました。`);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
      }
    } catch (e: any) {
      setError(e?.message || '受信メールの全削除に失敗しました。');
    } finally {
      setDeletingAll(false);
    }
  };

  const save = async () => {
    if (!ownerId) return;
    const inVal = address.trim().toLowerCase();
    const fwdVal = backupAddress.trim().toLowerCase();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (inVal && !emailPattern.test(inVal)) {
      setError('受信用メールアドレスを正しく入力してください。');
      return;
    }
    if (backupEnabled && (!fwdVal || !emailPattern.test(fwdVal))) {
      setError('控えの自動転送先メールアドレスを正しく入力してください。');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');

    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/inbox/email/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ address: inVal, backupAddress: fwdVal, backupEnabled }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '設定を保存できませんでした。');

      setSavedConfig({
        address: inVal,
        backupAddress: fwdVal,
        backupEnabled,
      });
      try {
        localStorage.setItem('mst_email_inbound_address', inVal);
        localStorage.setItem('mst_email_backup_address', fwdVal);
        localStorage.setItem('mst_email_backup_enabled', String(backupEnabled));
      } catch {}
      setNotice('受信および控え自動転送の設定を保存しました。');
    } catch (e: any) {
      if (db) {
        let errResult: any = null;
        try {
          const { error: err } = await db.from('email_channel_integrations').upsert(
            {
              owner_id: ownerId,
              inbound_address: inVal,
              backup_forward_address: fwdVal,
              backup_forward_enabled: backupEnabled,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'owner_id' }
          );
          if (err) errResult = err;
        } catch (dbErr: any) {
          errResult = dbErr;
        }

        // スキーマキャッシュ未反映によるカラム欠落エラーの場合は基本情報のみ再保存
        if (errResult && /backup_forward_address/i.test(errResult?.message || '')) {
          try {
            await db.from('email_channel_integrations').upsert(
              {
                owner_id: ownerId,
                inbound_address: inVal,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'owner_id' }
            );
            errResult = null;
          } catch {}
        }

        if (errResult) {
          setError(errResult?.message || '設定の保存に失敗しました。');
        } else {
          setSavedConfig({
            address: inVal,
            backupAddress: fwdVal,
            backupEnabled,
          });
          try {
            localStorage.setItem('mst_email_inbound_address', inVal);
            localStorage.setItem('mst_email_backup_address', fwdVal);
            localStorage.setItem('mst_email_backup_enabled', String(backupEnabled));
          } catch {}
          setNotice('受信および控え自動転送の設定を保存しました。');
        }
      } else {
        setError(e?.message || '設定の保存に失敗しました。');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTestForward = async () => {
    const fwdVal = backupAddress.trim().toLowerCase();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!fwdVal || !emailPattern.test(fwdVal)) {
      setError('テスト送信先のバックアップアドレスを正しく入力してください。');
      return;
    }

    setTestingForward(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/email/test-backup-forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ backup_forward_address: fwdVal }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'テスト送信に失敗しました。');
      setNotice(`控え転送のテストメールを「${fwdVal}」宛てに送信しました。Gmail等で受信をご確認ください。`);
    } catch (err: any) {
      setError(err?.message || 'テスト送信中にエラーが発生しました。');
    } finally {
      setTestingForward(false);
    }
  };

  const handleRetryBackup = async (msgId: string) => {
    setRetryingId(msgId);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/email/inbox/${encodeURIComponent(msgId)}/retry-backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || '控え転送の再送に失敗しました。');
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, backup_status: 'sent', backup_error: null } : m))
      );
      if (selected && selected.id === msgId) {
        setSelected({ ...selected, backup_status: 'sent', backup_error: null });
      }
      setNotice('控えメールを再送しました（Gmail等へコピー送信完了）。');
    } catch (err: any) {
      setError(err?.message || '控えメールの再送に失敗しました。');
    } finally {
      setRetryingId(null);
    }
  };

  const handleSyncTimeRexHistory = async () => {
    setSyncingTimeRex(true);
    setError('');
    setNotice('');
    try {
      const res = await syncTimeRexFromInboxHistory();
      if (!res.success) {
        setError(res.error || 'TimeRexメールのCRM同期に失敗しました。');
        return;
      }
      const failedCount = res.failedCount || 0;
      const skippedCount = res.skippedCount || 0;
      const firstWarning = res.warnings?.[0] ? `（詳細: ${res.warnings[0]}）` : '';

      if (failedCount > 0 && res.syncedCount === 0) {
        setError(
          `TimeRexメールを${res.detectedTimeRexEmails}件検出しましたが、CRMへ反映できませんでした（未反映 ${failedCount}件）${firstWarning}`
        );
        return;
      }

      const parts = [
        `検出 ${res.detectedTimeRexEmails}件`,
        `リード・商談・タスク反映 ${res.syncedCount}件`,
      ];
      if (skippedCount > 0) parts.push(`既存反映済・変更なし ${skippedCount}件`);
      if (failedCount > 0) parts.push(`一部未反映 ${failedCount}件${firstWarning}`);
      setNotice(`TimeRex履歴をCRM同期しました（${parts.join(' ／ ')}）`);
    } catch (err: any) {
      setError(err?.message || 'TimeRex履歴同期中にエラーが発生しました。');
    } finally {
      setSyncingTimeRex(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* スリムな操作バー（設定はモーダルへ格納） */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 sm:px-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <span className={`w-2 h-2 rounded-full ${address ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            <span>{address || 'contact@mstcorp.info'}</span>
          </div>
          <span className="text-slate-300">·</span>
          {!hasLoaded && messages.length === 0 ? (
            <StatPillSkeleton />
          ) : (
            <>
              <span className="text-slate-600 tabular-nums">
                受信 <strong className="text-slate-900">{messages.length}件</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                unreadCount > 0
                  ? 'bg-sky-100 text-sky-800 border border-sky-300'
                  : 'bg-slate-100 text-slate-500 border border-slate-200'
              }`}>
                未読 {unreadCount}件
              </span>
            </>
          )}
          <span className="text-slate-300 hidden sm:inline">·</span>
          <span className="text-slate-500 hidden sm:inline">
            Gmail控え: <strong className={backupEnabled ? 'text-emerald-700' : 'text-slate-600'}>{backupEnabled ? 'ON' : 'OFF'}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium transition cursor-pointer"
            title="最新メールを再読み込み"
          >
            <RefreshCw className="h-3.5 w-3.5 text-slate-400" />
            <span>更新</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium transition cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5 text-slate-500" />
            <span>受信設定</span>
            {isDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="未保存の変更があります" />}
          </button>
          <OverflowMenu
            items={[
              {
                id: 'sync_timerex',
                label: syncingTimeRex ? 'TimeRex同期中...' : 'TimeRex予約をCRM同期',
                icon: <CalendarCheck className="w-3.5 h-3.5" />,
                disabled: syncingTimeRex,
                onClick: () => void handleSyncTimeRexHistory(),
              },
              {
                id: 'blocklist',
                label: `受信拒否リスト (${blocklist.length})`,
                icon: <Ban className="w-3.5 h-3.5" />,
                onClick: () => {
                  setShowBlocklistModal(true);
                  void loadBlocklist();
                },
              },
              {
                id: 'simulate',
                label: 'テスト受信シミュレート',
                icon: <Sparkles className="w-3.5 h-3.5" />,
                onClick: () => setShowSimulateModal(true),
              },
              ...(unreadCount > 0
                ? [
                    {
                      id: 'mark_all_read',
                      label: 'すべて既読にする',
                      icon: <MailOpen className="w-3.5 h-3.5" />,
                      onClick: () => void markAllAsRead(),
                    },
                  ]
                : []),
              ...(messages.length > 0
                ? [
                    {
                      id: 'delete_all',
                      label: '受信メールを全削除…',
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      danger: true,
                      disabled: deleting || deletingAll,
                      onClick: () => setShowDeleteAllModal(true),
                    },
                  ]
                : []),
            ]}
          />
          <button
            type="button"
            onClick={() => {
              if (selected) {
                void handleReplySelected();
              } else {
                openSendDrawer({ channel: 'email', kind: 'announcement' });
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold transition cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{selected ? '返信作成' : 'メール作成'}</span>
          </button>
        </div>
      </div>

      {/* メール受信設定モーダル */}
      {showSettingsModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="メール受信設定"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowSettingsModal(false);
            }}
          >
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Settings className="w-4 h-4 text-slate-600" />
                  <h3 className="text-sm font-bold text-slate-900">メール受信・転送設定</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-5 text-xs">
                <div className="space-y-4">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">受信メールアドレス</label>
                    <input
                      type="email"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="contact@mstcorp.info"
                      maxLength={254}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500"
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={backupEnabled}
                        onChange={(e) => setBackupEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-purple-600 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-slate-800">Gmail控え自動転送</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="email"
                        value={backupAddress}
                        onChange={(e) => setBackupAddress(e.target.value)}
                        placeholder="mst.shikumikaizen@gmail.com"
                        maxLength={254}
                        disabled={!backupEnabled}
                        className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500 disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() => void handleTestForward()}
                        disabled={testingForward}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        {testingForward ? '送信中...' : 'テスト送信'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextState = !showConfig;
                        setShowConfig(nextState);
                        if (nextState && !diagnostics) void runDiagnostics();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-slate-500" />
                      <span>{showConfig ? '受信診断を閉じる' : '受信診断・設定ガイド'}</span>
                    </button>

                    <div className="flex items-center gap-2">
                      {isDirty && (
                        <span className="text-[11px] font-semibold text-amber-700">未保存の変更があります</span>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => void save()}
                        className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-xs transition cursor-pointer disabled:opacity-50"
                      >
                        {busy ? '保存中...' : '設定を保存'}
                      </button>
                    </div>
                  </div>
                </div>

                {showConfig && (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <h4 className="font-bold text-slate-900">受信メール連携診断・設定手順</h4>
                      <button
                        type="button"
                        onClick={() => void runDiagnostics()}
                        disabled={loadingDiagnostics}
                        className="text-[11px] text-slate-600 hover:text-slate-900 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingDiagnostics ? 'animate-spin' : ''}`} />
                        <span>再診断</span>
                      </button>
                    </div>
                    <div className="p-3 rounded-lg border bg-white space-y-2 text-[11px] text-slate-600">
                      <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <Info className="w-4 h-4 text-blue-600 shrink-0" />
                        <span>外部メール受信の設定方法</span>
                      </p>
                      <ol className="list-decimal list-inside space-y-1">
                        <li>メールサーバー側（BiNDup等）で、本システムへの自動転送を設定する</li>
                        <li>または受信用ドメインの転送先URL（{diagnostics?.webhookUrl || 'https://os.mstcorp.info/api/email/webhook'}）を登録する</li>
                      </ol>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSettingsModal(false);
                          setShowSimulateModal(true);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold transition cursor-pointer"
                      >
                        テスト受信シミュレータを開く
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* テスト受信シミュレータ モーダル */}
      {showSimulateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">メール受信シミュレータ（動作テスト）</h3>
                  <p className="text-[11px] text-slate-500">受信トレイへの登録とGmail自動控え転送を即座に検証できます</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSimulateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  差出人メールアドレス（テスト送信元）:
                </label>
                <input
                  type="email"
                  value={simSender}
                  onChange={(e) => setSimSender(e.target.value)}
                  placeholder="client.tanaka@example.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  受信先アドレス（To）:
                </label>
                <input
                  type="text"
                  disabled
                  value={address || 'contact@mstcorp.info'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  メール件名:
                </label>
                <input
                  type="text"
                  value={simSubject}
                  onChange={(e) => setSimSubject(e.target.value)}
                  placeholder="【ご相談】業務効率化とシステム導入について"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  メール本文:
                </label>
                <textarea
                  rows={4}
                  value={simBody}
                  onChange={(e) => setSimBody(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500 font-sans"
                />
              </div>

              <div className="p-3 rounded-lg bg-purple-50 border border-purple-100 text-[11px] text-purple-900 space-y-1">
                <p className="font-semibold flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
                  <span>連動する動作:</span>
                </p>
                <p>1. 受信トレイに新規メールとして即座に保存されます。</p>
                <p>2. Gmail控え自動転送が有効な場合、控えメールが <strong>{backupAddress}</strong> 宛てへコピー送信されます。</p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSimulateModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={simulating}
                onClick={() => void handleSimulateInbound()}
                className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {simulating ? 'シミュレーション実行中...' : 'テストメールを受信させる'}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </p>
      )}

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {displayedMessages.length >= 2 ? (
                <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    aria-label="すべて選択"
                    className="h-4 w-4 rounded border-slate-300 accent-purple-600"
                    checked={displayedMessages.length > 0 && displayedMessages.every((m) => checkedIds.includes(m.id))}
                    onChange={(e) =>
                      setCheckedIds(e.target.checked ? displayedMessages.map((m) => m.id) : [])
                    }
                  />
                  <span>受信メッセージ（{messages.length}）</span>
                </label>
              ) : (
                <span className="text-sm font-bold text-slate-900">
                  受信メッセージ{hasLoaded ? `（${messages.length}）` : ''}
                </span>
              )}
              {!hasLoaded && messages.length === 0 ? (
                <StatPillSkeleton />
              ) : (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                    unreadCount > 0
                      ? 'bg-sky-100 text-sky-800 border border-sky-300'
                      : 'bg-slate-100 text-slate-500 border border-slate-200'
                  }`}
                >
                  未読 {unreadCount}件
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(messages.length > 0 || unreadOnlyFilter) && (
                <button
                  type="button"
                  onClick={() => setUnreadOnlyFilter((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer border ${
                    unreadOnlyFilter
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  未読のみ
                </button>
              )}
              {checkedIds.length > 0 && (
                <button
                  type="button"
                  disabled={deleting || deletingAll}
                  onClick={() => void deleteMessages(checkedIds)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {deleting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  <span>選択した{checkedIds.length}件を削除</span>
                </button>
              )}
            </div>
          </div>
          {/* 会社名・担当者名検索バー（5件以上または検索中のみ表示） */}
          {(messages.length >= 5 || hasActiveFilters) && (
            <div className="border-b border-slate-200 px-4 py-2.5 bg-white space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="会社名・担当者名・メール・件名で検索..."
                    className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500 shadow-2xs"
                  />
                </div>

                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setEntityFilter('all');
                      setSearchQuery('');
                      setUnreadOnlyFilter(false);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 transition cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                    <span>解除</span>
                  </button>
                )}
              </div>
              {hasActiveFilters && (
                <div className="text-[11px] text-slate-500 tabular-nums">
                  絞り込み結果: <strong className="text-slate-800">{displayedMessages.length}件</strong> / 全{messages.length}件
                </div>
              )}
            </div>
          )}
          <div className="max-h-[65vh] overflow-auto divide-y divide-slate-100">
            {!hasLoaded && messages.length === 0 ? (
              <div className="p-4">
                <ListSkeleton rows={4} compact />
              </div>
            ) : (
            displayedMessages.map((m) => {
              const sender = senderOf(m.from_email);
              const senderEmailLower = sender.address.trim().toLowerCase();
              const senderMeta = senderEmailLower ? contactMetaByEmail[senderEmailLower] : undefined;
              const isRead = isEmailMessageRead(m, localReadIds);
              const isSelected = selected?.id === m.id;
              const timeRexBadge = getTimeRexInboxBadge(m);
              return (
                <div
                  key={m.id}
                  className={`flex items-start gap-3 px-4 py-3 transition ${
                    isSelected
                      ? 'bg-purple-50/80 ring-1 ring-inset ring-purple-300'
                      : isRead
                        ? 'bg-slate-100/70 hover:bg-slate-100'
                        : 'bg-white hover:bg-purple-50/30'
                  }`}
                >
                  <input
                    type="checkbox"
                    aria-label="このメールを選択"
                    className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-purple-600 cursor-pointer"
                    checked={checkedIds.includes(m.id)}
                    onChange={(e) =>
                      setCheckedIds((prev) => (e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id)))
                    }
                  />
                  <button
                    onClick={() => void selectMessage(m)}
                    onMouseEnter={() => prefetchMessageBody(m.id)}
                    onFocus={() => prefetchMessageBody(m.id)}
                    className="block min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {!isRead && (
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-sky-500 shrink-0"
                            title="未読"
                          />
                        )}
                        {timeRexBadge && (
                          <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${timeRexBadge.className}`}>
                            {timeRexBadge.label}
                          </span>
                        )}
                        <div
                          className={`truncate text-sm ${
                            isRead ? 'font-normal text-slate-500' : 'font-bold text-slate-950'
                          }`}
                        >
                          {m.subject || '(件名なし)'}
                        </div>
                      </div>
                      {/* バックアップ転送バッジ */}
                      {m.backup_status === 'sent' && (
                        <span className={`shrink-0 px-1.5 py-0.2 rounded text-[10px] font-semibold border ${
                          isRead
                            ? 'bg-emerald-50/60 text-emerald-600/80 border-emerald-200/70'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>
                          控え済
                        </span>
                      )}
                      {m.backup_status === 'failed' && (
                        <span
                          className="shrink-0 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                          title={m.backup_error || '控え転送に失敗しました'}
                        >
                          控え失敗
                        </span>
                      )}
                      {m.backup_status === 'skipped' && (
                        <span className="shrink-0 px-1.5 py-0.2 rounded text-[10px] text-slate-400 bg-slate-100">
                          控えスキップ
                        </span>
                      )}
                    </div>
                    <div className={`mt-1 truncate text-xs ${isRead ? 'text-slate-400' : 'text-slate-600'}`}>
                      {sender.name ? (
                        <>
                          <span className={isRead ? 'font-normal text-slate-500' : 'font-semibold text-slate-800'}>
                            {sender.name}
                          </span>
                          {senderMeta?.companyName && (
                            <span className="text-slate-400"> ({senderMeta.companyName})</span>
                          )}
                          <span className="text-slate-400"> · {sender.address}</span>
                        </>
                      ) : (
                        <>
                          {senderMeta?.companyName && (
                            <span className="text-slate-500 font-medium">{senderMeta.companyName} · </span>
                          )}
                          <span>{sender.address}</span>
                        </>
                      )}
                    </div>
                    <div className={`mt-1 flex flex-wrap items-center gap-2 text-[11px] ${isRead ? 'text-slate-400' : 'text-slate-500 font-medium'}`}>
                      <span>{new Date(m.received_at).toLocaleString()}</span>
                    </div>
                  </button>
                </div>
              );
            }))}
            {hasLoaded && displayedMessages.length === 0 && (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm text-slate-400">
                  {hasActiveFilters && messages.length > 0
                    ? '絞り込み条件に一致するメールはありません。'
                    : '受信メールはまだありません。'}
                </p>
                {hasActiveFilters && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setEntityFilter('all');
                      setSearchQuery('');
                      setUnreadOnlyFilter(false);
                    }}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    絞り込みを解除
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <article className="min-h-64 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs flex flex-col">
          {selected ? (
            <>
              <div className="border-b border-slate-200 pb-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-lg text-slate-900">{selected.subject || '(件名なし)'}</h3>
                    <p className="mt-1.5 text-xs text-slate-600">
                      From:{' '}
                      {senderOf(selected.from_email).name ? (
                        <>
                          <span className="font-medium text-slate-800">{senderOf(selected.from_email).name}</span>
                          <span className="text-slate-500"> &lt;{senderOf(selected.from_email).address}&gt;</span>
                        </>
                      ) : (
                        <span className="font-medium text-slate-800">{senderOf(selected.from_email).address}</span>
                      )}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      宛先: {selected.to_emails.join(', ')} · {new Date(selected.received_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsBodyExpanded(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-200 shadow-xs cursor-pointer transition whitespace-nowrap shrink-0"
                      title="メール本文を全画面で大きく表示します"
                    >
                      <Maximize2 className="h-3.5 w-3.5 text-purple-600" />
                      <span>全画面表示</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateReadState([selected.id], !isEmailMessageRead(selected, localReadIds))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-200 shadow-xs cursor-pointer transition"
                      title={isEmailMessageRead(selected, localReadIds) ? 'このメールを未読に戻します' : 'このメールを既読にします'}
                    >
                      <MailOpen className="h-4 w-4 text-sky-600" />
                      <span>{isEmailMessageRead(selected, localReadIds) ? '未読に戻す' : '既読にする'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void deleteMessages([selected.id])}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold border border-rose-300 shadow-xs cursor-pointer transition disabled:opacity-50"
                      title="このメールを受信箱から削除します"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>削除</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openSendDrawer({
                          channel: 'email',
                          kind: 'form',
                          initialRecipientEmail: parseSender(selected.from_email).address,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-200 shadow-xs cursor-pointer transition"
                      title="この送信者宛てにフォーム案内ドロワーを開きます"
                    >
                      <FileText className="h-4 w-4 text-slate-500" />
                      <span>フォームを送る</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReplySelected}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-purple-50 text-purple-700 border border-purple-200 text-xs font-bold shadow-xs cursor-pointer transition"
                      title="左のメール本文を見ながら右側のドロワーで返信を作成します"
                    >
                      <Reply className="h-4 w-4" />
                      <span>返信する（ドロワー）</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBlockSender(selected.from_email)}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold border border-rose-200 shadow-xs cursor-pointer transition disabled:opacity-50"
                      title="この送信者を受信拒否（迷惑メール）に登録し、既存メールも破棄します"
                    >
                      <Ban className="h-4 w-4 text-rose-600" />
                      <span>迷惑メール拒否</span>
                    </button>
                  </div>
                </div>

                {/* バックアップ控え転送ステータス通知バー */}
                <div className="rounded-lg p-2.5 text-xs flex flex-wrap items-center justify-between gap-2 border bg-slate-50/70 border-slate-200">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-700">控え転送ステータス:</span>
                    {selected.backup_status === 'sent' && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>送信完了（Gmailへコピー済）</span>
                      </span>
                    )}
                    {selected.backup_status === 'failed' && (
                      <span className="inline-flex items-center gap-1 text-rose-700 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                        <span>転送失敗: {selected.backup_error || '送信エラー'}</span>
                      </span>
                    )}
                    {(!selected.backup_status || selected.backup_status === 'skipped') && (
                      <span className="text-slate-500">
                        スキップ（{selected.backup_error || '転送無効またはループ防止除外'}）
                      </span>
                    )}
                  </div>

                  {selected.backup_status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => void handleRetryBackup(selected.id)}
                      disabled={retryingId === selected.id}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-xs transition cursor-pointer disabled:opacity-50"
                      title="失敗した控えメールをバックアップ宛先へ再送します"
                    >
                      {retryingId === selected.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                      <span>控えを再送する</span>
                    </button>
                  )}
                </div>
              </div>
              {hasBody(selected) && (() => {
                const quickLinks = extractQuickActionUrls(selected.text_body, selected.resolved_html_body || selected.html_body);
                if (quickLinks.length === 0) return null;
                return (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-800">
                      <Video className="w-3.5 h-3.5 text-indigo-600" />
                      <span>会議・日程リンク:</span>
                    </span>
                    {quickLinks.map((item) => (
                      <a
                        key={item.url}
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-300 px-2.5 py-1 text-xs font-bold text-indigo-700 shadow-2xs transition"
                        title={item.url}
                      >
                        <span>{item.label}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                );
              })()}
              {hasBody(selected) && (selected.attachments || []).length > 0 && (
                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <Paperclip className="w-3.5 h-3.5 text-purple-600" />
                    <span>受信画像・添付ファイル（{(selected.attachments || []).length}件）</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(selected.attachments || []).map((att) => (
                      <div
                        key={att.id}
                        className="rounded-lg border border-slate-200 bg-white p-2 flex items-center gap-2.5 shadow-2xs"
                      >
                        {att.is_image && att.preview_url ? (
                          <button
                            type="button"
                            onClick={() => setPreviewImage({ url: att.preview_url!, filename: att.filename, attachment: att })}
                            className="shrink-0 w-14 h-14 rounded-md overflow-hidden border border-slate-200 bg-slate-100 hover:opacity-90 transition cursor-pointer"
                            title="クリックして画像を拡大表示"
                          >
                            <img src={att.preview_url} alt={att.filename} className="w-full h-full object-cover" />
                          </button>
                        ) : (
                          <div className="shrink-0 w-10 h-10 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500">
                            {att.is_image ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-800" title={att.filename}>
                            {att.filename}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {att.is_inline ? '本文内画像' : '添付'}
                            {att.size ? ` · ${formatAttachmentBytes(att.size)}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDownloadAttachment(selected.id, att)}
                          disabled={downloadingAttId === att.id}
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
                          title="ファイルをダウンロード"
                        >
                          <Download className="w-3 h-3" />
                          <span>保存</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(() => {
                const isLoading = !hasBody(selected) && bodyStatus?.id === selected.id && bodyStatus.state === 'loading';
                const isError = !hasBody(selected) && bodyStatus?.id === selected.id && bodyStatus.state === 'error';
                const htmlContent = selected.resolved_html_body || selected.html_body || '';
                const hasHtml = hasRichEmailHtml(htmlContent);
                const hasMeaningfulHtml = /<(?:img|table|a|h[1-6]|blockquote|ul|ol|p|br|strong|b)\b/i.test(htmlContent);
                const effectiveMode = bodyViewMode === 'auto'
                  ? (hasMeaningfulHtml || (hasHtml && !(selected.text_body || '').trim()) ? 'html' : 'text')
                  : bodyViewMode;

                if (isLoading) {
                  return (
                    <div className="mt-4 flex-1 text-sm text-slate-500 bg-slate-50 p-4 rounded-xl border border-slate-200">
                      本文・画像を読み込み中...
                    </div>
                  );
                }
                if (isError) {
                  return (
                    <div className="mt-4 flex-1 text-sm text-rose-600 bg-rose-50 p-4 rounded-xl border border-rose-200">
                      本文を読み込めませんでした。もう一度メールを選択してください。
                    </div>
                  );
                }

                return (
                  <div className="mt-4 flex-1 flex flex-col min-h-0">
                    {hasHtml && (
                      <div className="mb-2 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBodyViewMode('html')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition ${
                            effectiveMode === 'html'
                              ? 'bg-purple-50 text-purple-700 border-purple-300'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <ImageIcon className="w-3 h-3" />
                          <span>画像・HTML表示</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBodyViewMode('text')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition ${
                            effectiveMode === 'text'
                              ? 'bg-purple-50 text-purple-700 border-purple-300'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <AlignLeft className="w-3 h-3" />
                          <span>テキスト表示</span>
                        </button>
                      </div>
                    )}
                    {effectiveMode === 'html' && hasHtml ? (
                      <iframe
                        sandbox="allow-popups allow-popups-to-escape-sandbox"
                        srcDoc={buildInboundEmailSrcDoc(htmlContent)}
                        title="受信メール本文"
                        className="w-full flex-1 min-h-[420px] rounded-xl border border-slate-200 bg-white"
                      />
                    ) : (
                      <pre className="flex-1 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800 bg-slate-50 p-4 rounded-xl border border-slate-200">
                        <LinkifiedText text={bodyTextOf(selected) || '(本文なし)'} />
                      </pre>
                    )}
                  </div>
                );
              })()}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-sm text-slate-400">
              左のメールを選択すると本文を表示します。
            </div>
          )}
        </article>
      </section>

      {isBodyExpanded &&
        selected &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="メール本文の全画面表示"
            className="fixed inset-0 z-[75] bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 flex flex-col"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setIsBodyExpanded(false);
            }}
          >
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full h-full flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-lg text-slate-900">{selected.subject || '(件名なし)'}</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    From:{' '}
                    {senderOf(selected.from_email).name ? (
                      <>
                        <span className="font-medium text-slate-800">{senderOf(selected.from_email).name}</span>
                        <span className="text-slate-500"> &lt;{senderOf(selected.from_email).address}&gt;</span>
                      </>
                    ) : (
                      <span className="font-medium text-slate-800">{senderOf(selected.from_email).address}</span>
                    )}
                    <span className="text-slate-400 ml-3">
                      宛先: {selected.to_emails.join(', ')} · {new Date(selected.received_at).toLocaleString()}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void updateReadState([selected.id], !isEmailMessageRead(selected, localReadIds))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-200 cursor-pointer transition whitespace-nowrap shrink-0"
                  >
                    <MailOpen className="h-4 w-4 text-sky-600" />
                    <span>{isEmailMessageRead(selected, localReadIds) ? '未読に戻す' : '既読にする'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsBodyExpanded(false);
                      openSendDrawer({
                        channel: 'email',
                        kind: 'form',
                        initialRecipientEmail: parseSender(selected.from_email).address,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-purple-50 text-purple-700 text-xs font-bold border border-purple-300 cursor-pointer transition whitespace-nowrap shrink-0"
                  >
                    <FileText className="h-4 w-4 text-purple-600" />
                    <span>フォームを送る</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsBodyExpanded(false);
                      handleReplySelected();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer transition whitespace-nowrap shrink-0"
                  >
                    <Reply className="h-4 w-4" />
                    <span>返信する（ドロワー）</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsBodyExpanded(false);
                      handleBlockSender(selected.from_email);
                    }}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-50"
                    title="この送信者を受信拒否（迷惑メール）に登録し、既存メールも破棄します"
                  >
                    <Ban className="h-4 w-4 text-rose-600" />
                    <span>迷惑メール拒否</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsBodyExpanded(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer transition whitespace-nowrap shrink-0"
                  >
                    <Minimize2 className="h-4 w-4" />
                    <span>元に戻す</span>
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-auto p-6 bg-slate-50 space-y-4">
                {hasBody(selected) && (() => {
                  const quickLinks = extractQuickActionUrls(selected.text_body, selected.resolved_html_body || selected.html_body);
                  if (quickLinks.length === 0) return null;
                  return (
                    <div className="max-w-4xl mx-auto flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-800">
                        <Video className="w-4 h-4 text-indigo-600" />
                        <span>会議・日程リンク:</span>
                      </span>
                      {quickLinks.map((item) => (
                        <a
                          key={item.url}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-indigo-100 border border-indigo-300 px-3 py-1.5 text-xs font-bold text-indigo-700 shadow-2xs transition"
                          title={item.url}
                        >
                          <span>{item.label}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      ))}
                    </div>
                  );
                })()}
                {hasBody(selected) && (selected.attachments || []).length > 0 && (
                  <div className="max-w-4xl mx-auto rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <Paperclip className="w-4 h-4 text-purple-600" />
                      <span>受信画像・添付ファイル（{(selected.attachments || []).length}件）</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {(selected.attachments || []).map((att) => (
                        <div
                          key={att.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 flex items-center gap-3"
                        >
                          {att.is_image && att.preview_url ? (
                            <button
                              type="button"
                              onClick={() => setPreviewImage({ url: att.preview_url!, filename: att.filename, attachment: att })}
                              className="shrink-0 w-16 h-16 rounded-md overflow-hidden border border-slate-200 bg-white hover:opacity-90 transition cursor-pointer"
                              title="クリックして画像を拡大表示"
                            >
                              <img src={att.preview_url} alt={att.filename} className="w-full h-full object-cover" />
                            </button>
                          ) : (
                            <div className="shrink-0 w-12 h-12 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-500">
                              {att.is_image ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-slate-800" title={att.filename}>
                              {att.filename}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {att.is_inline ? '本文内画像' : '添付'}
                              {att.size ? ` · ${formatAttachmentBytes(att.size)}` : ''}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDownloadAttachment(selected.id, att)}
                              disabled={downloadingAttId === att.id}
                              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3 h-3" />
                              <span>保存</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {(() => {
                  const isLoading = !hasBody(selected) && bodyStatus?.id === selected.id && bodyStatus.state === 'loading';
                  const isError = !hasBody(selected) && bodyStatus?.id === selected.id && bodyStatus.state === 'error';
                  const htmlContent = selected.resolved_html_body || selected.html_body || '';
                  const hasHtml = hasRichEmailHtml(htmlContent);
                  const hasMeaningfulHtml = /<(?:img|table|a|h[1-6]|blockquote|ul|ol|p|br|strong|b)\b/i.test(htmlContent);
                  const effectiveMode = bodyViewMode === 'auto'
                    ? (hasMeaningfulHtml || (hasHtml && !(selected.text_body || '').trim()) ? 'html' : 'text')
                    : bodyViewMode;

                  if (isLoading) {
                    return (
                      <div className="bg-white p-6 rounded-xl border border-slate-200 max-w-4xl mx-auto text-sm text-slate-500">
                        本文・画像を読み込み中...
                      </div>
                    );
                  }
                  if (isError) {
                    return (
                      <div className="bg-rose-50 p-6 rounded-xl border border-rose-200 max-w-4xl mx-auto text-sm text-rose-600">
                        本文を読み込めませんでした。もう一度メールを選択してください。
                      </div>
                    );
                  }
                  if (effectiveMode === 'html' && hasHtml) {
                    return (
                      <div className="max-w-4xl mx-auto space-y-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setBodyViewMode('html')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border bg-purple-50 text-purple-700 border-purple-300 cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>画像・HTML表示</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBodyViewMode('text')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border bg-white text-slate-600 border-slate-200 hover:bg-slate-50 cursor-pointer"
                          >
                            <AlignLeft className="w-3.5 h-3.5" />
                            <span>テキスト表示</span>
                          </button>
                        </div>
                        <iframe
                          sandbox="allow-popups allow-popups-to-escape-sandbox"
                          srcDoc={buildInboundEmailSrcDoc(htmlContent)}
                          title="受信メール本文（全画面）"
                          className="w-full min-h-[62vh] rounded-xl border border-slate-200 bg-white shadow-2xs"
                        />
                      </div>
                    );
                  }
                  return (
                    <div className="max-w-4xl mx-auto space-y-2">
                      {hasHtml && (
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setBodyViewMode('html')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border bg-white text-slate-600 border-slate-200 hover:bg-slate-50 cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>画像・HTML表示</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBodyViewMode('text')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border bg-purple-50 text-purple-700 border-purple-300 cursor-pointer"
                          >
                            <AlignLeft className="w-3.5 h-3.5" />
                            <span>テキスト表示</span>
                          </button>
                        </div>
                      )}
                      <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-900 bg-white p-6 rounded-xl border border-slate-200 shadow-2xs">
                        <LinkifiedText text={bodyTextOf(selected) || '(本文なし)'} />
                      </pre>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 画像添付プレビュー（ライトボックス） */}
      {previewImage &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="受信画像の拡大プレビュー"
            className="fixed inset-0 z-[85] bg-slate-950/80 backdrop-blur-xs p-4 flex flex-col items-center justify-center"
            onClick={() => setPreviewImage(null)}
          >
            <div
              className="max-w-5xl w-full max-h-[90vh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
                <span className="text-xs font-bold text-slate-800 truncate">{previewImage.filename}</span>
                <div className="flex items-center gap-2">
                  {selected && previewImage.attachment && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadAttachment(selected.id, previewImage.attachment!)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ダウンロード</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewImage(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="p-4 bg-slate-900 flex-1 min-h-0 overflow-auto flex items-center justify-center">
                <img
                  src={previewImage.url}
                  alt={previewImage.filename}
                  className="max-w-full max-h-[75vh] object-contain rounded"
                />
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 受信拒否（迷惑メール）管理モーダル */}
      {showBlocklistModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowBlocklistModal(false);
            }}
          >
            <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 border border-slate-200">
              {/* ヘッダー */}
              <div className="px-6 py-4 border-b border-slate-200 bg-linear-to-r from-rose-50 via-white to-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-rose-100 text-rose-700">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">受信拒否（迷惑メール）リスト</h3>
                    <p className="text-xs text-slate-500">登録されたアドレス・ドメインからのメールは受信時に自動破棄されます</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBlocklistModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* 手動追加フォーム */}
              <div className="p-5 border-b border-slate-200 bg-slate-50/70">
                <form onSubmit={handleAddCustomBlock} className="space-y-3">
                  <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <span>新規ブロック追加</span>
                    <span className="text-[11px] font-normal text-slate-500">
                      （特定アドレスまたは「@ドメイン」を指定）
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-6">
                      <input
                        type="text"
                        value={newBlockPattern}
                        onChange={(e) => setNewBlockPattern(e.target.value)}
                        placeholder="例: spammer@bad.com または @spam-domain.com"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-rose-500 bg-white"
                        required
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <input
                        type="text"
                        value={newBlockReason}
                        onChange={(e) => setNewBlockReason(e.target.value)}
                        placeholder="理由（例: 営業DM・迷惑）"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-rose-500 bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={!newBlockPattern.trim()}
                        className="w-full py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        追加
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    ※ 追加すると、受信トレイ内にある該当送信元の既存メールも自動的に一括削除されます。
                  </p>
                </form>
              </div>

              {/* 一覧 */}
              <div className="flex-1 min-h-0 overflow-y-auto p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-slate-700">登録済みパターン（{blocklist.length}件）</span>
                  <button
                    type="button"
                    onClick={() => void loadBlocklist()}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingBlocklist ? 'animate-spin' : ''}`} />
                    <span>再読み込み</span>
                  </button>
                </div>

                {loadingBlocklist && blocklist.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">読み込み中...</div>
                ) : blocklist.length === 0 ? (
                  <div className="py-10 text-center">
                    <ShieldCheck className="h-8 w-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs text-slate-500 font-medium">現在、受信拒否リストに登録されているアドレスはありません。</p>
                    <p className="text-[11px] text-slate-400 mt-1">迷惑メールを受信した際は、詳細画面の「迷惑メール拒否」ボタンから即座に追加できます。</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {blocklist.map((item) => (
                      <div key={item.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/60 transition">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-900 truncate">
                              {item.pattern}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                item.match_type === 'domain' || item.pattern.startsWith('@')
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {item.match_type === 'domain' || item.pattern.startsWith('@')
                                ? 'ドメイン全体ブロック'
                                : 'アドレス個別ブロック'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                            <span>理由: {item.reason || '未指定'}</span>
                            <span>•</span>
                            <span>登録日: {new Date(item.created_at).toLocaleDateString('ja-JP')}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRemoveBlock(item.id, item.pattern)}
                          className="px-2.5 py-1 text-xs font-semibold text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg border border-transparent hover:border-rose-200 transition cursor-pointer shrink-0"
                          title="受信拒否を解除します"
                        >
                          解除
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* フッター */}
              <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setShowBlocklistModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {/* 受信メール全削除確認モーダル */}
      {showDeleteAllModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="受信メールの全削除確認"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
            onClick={(e) => {
              if (!deletingAll && e.target === e.currentTarget) setShowDeleteAllModal(false);
            }}
          >
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4 border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center gap-3 text-rose-600">
                <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">受信メールをすべて削除</h3>
                  <p className="text-xs text-slate-500">受信トレイ内の全 {messages.length} 件を削除します</p>
                </div>
              </div>
              <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3.5 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                <p className="font-semibold text-rose-900">この操作は取り消せません。</p>
                <p>受信トレイに表示されているすべてのメール（既読・未読を含む全件）をデータベースから削除します。</p>
                <p className="text-[11px] text-slate-600">※ Gmail控え自動転送で外部メールボックスに転送済みのコピー自体は削除されません。また、迷惑メール拒否設定は維持されます。</p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={() => setShowDeleteAllModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={() => void deleteAllMessages()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {deletingAll ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  <span>{deletingAll ? '削除中...' : `全${messages.length}件を削除する`}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
