import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  CloudDownload,
  Copy,
  Download,
  FileText,
  Filter,
  FlaskConical,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Square,
  Tag,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/supabaseClient';
import {
  ASHISTA_SIGNATURE_PROFILE,
  prepareAshistaEmailPayload,
} from '../../utils/ashistaEmailSignature';
import { buildInboundEmailSrcDoc, hasRichEmailHtml } from '../../utils/inboundEmailHtml';
import { LinkifiedText } from '../common/LinkifiedText';
import { HelpTip } from '../common/HelpTip';
import { OverflowMenu } from '../common/OverflowMenu';
import { ListSkeleton, StatPillSkeleton } from '../common/LoadingSkeleton';
import { readUrlSubTab, writeUrlSubTab } from '../../utils/workspaceRoutePersistence';

type AshistaEmailCategory =
  | 'unassigned'
  | 'care_manager'
  | 'recruit'
  | 'contact'
  | 'vendor'
  | 'archive'
  | 'spam';

type AshistaItemStatus = 'new' | 'in_progress' | 'done';

type AshistaOutboxStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'approved'
  | 'sent'
  | 'failed'
  | 'canceled';

interface EmailAttachmentMeta {
  id: string;
  filename: string;
  content_type: string;
  size?: number;
  content_id?: string | null;
}

interface AshistaEmailMessage {
  id: string;
  providerEmailId: string;
  fromEmail: string;
  toEmails: string[];
  subject: string;
  textBody?: string;
  htmlBody?: string;
  resolvedHtmlBody?: string;
  attachments?: EmailAttachmentMeta[];
  category: AshistaEmailCategory;
  status: AshistaItemStatus;
  isRead: boolean;
  readAt: string | null;
  memo: string;
  repliedAt: string | null;
  receivedAt: string;
  backupStatus?: 'sent' | 'failed' | 'skipped' | 'pending';
  backupError?: string | null;
  backupSentAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface InquiryReplyHistoryItem {
  id: string;
  subject: string;
  body: string;
  toEmail: string;
  sentAt: string;
}

interface AshistaInquiryItem {
  id: string;
  kind: 'care_manager' | 'recruit' | 'contact';
  name: string;
  organization: string;
  phone: string;
  email: string;
  message: string;
  status: AshistaItemStatus;
  memo: string;
  repliedAt: string | null;
  replyHistory: InquiryReplyHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

interface AshistaOutboxItem {
  id: string;
  targetType: 'email' | 'inquiry' | 'direct';
  sourceEmailId: string | null;
  sourceInquiryId: string | null;
  recipientName: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  category: string;
  status: AshistaOutboxStatus;
  approvalNote: string;
  approvedAt: string | null;
  approvedBy: string | null;
  sentAt: string | null;
  providerMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AshistaBlocklistRule {
  id: string;
  pattern: string;
  matchType: 'exact' | 'domain';
  reason: string;
  createdAt: string;
}

interface AshistaEmailDiagnostics {
  connectedAddress: string;
  domain: string;
  webhookUrl: string;
  connectionStatus: 'unconnected' | 'partial' | 'connected';
  statusLabel: string;
  resendApiKeyConfigured: boolean;
  resendWebhookSecretConfigured: boolean;
  ashistaInboundEmailEnvConfigured: boolean;
  backupForwardEnabled?: boolean;
  backupForwardAddress?: string;
  adminAlertEmail: string;
  mxRecords: Array<{ exchange: string; priority: number }>;
  mxLookupError: string | null;
  isWebLifeMx: boolean;
  isResendMx: boolean;
  hasExternalInboundEmail: boolean;
  externalInboundCount: number;
  lastExternalInboundAt: string | null;
  issues: string[];
  envRequirements: Array<{
    key: string;
    required: boolean;
    configured: boolean;
    purpose: string;
    exampleValue: string;
  }>;
  setupSteps: string[];
}

type UnifiedFeedItem =
  | {
      feedKey: string;
      channel: 'email';
      id: string;
      senderLabel: string;
      subLabel: string;
      title: string;
      preview: string;
      category: AshistaEmailCategory;
      status: AshistaItemStatus;
      isUnread: boolean;
      repliedAt: string | null;
      timestamp: string;
      hasAttachments: boolean;
      email: AshistaEmailMessage;
    }
  | {
      feedKey: string;
      channel: 'inquiry';
      id: string;
      senderLabel: string;
      subLabel: string;
      title: string;
      preview: string;
      category: 'care_manager' | 'recruit' | 'contact';
      status: AshistaItemStatus;
      isUnread: boolean;
      repliedAt: string | null;
      timestamp: string;
      hasAttachments: boolean;
      inquiry: AshistaInquiryItem;
    };

type WorkspaceSubTab = 'all' | 'email' | 'inquiry' | 'outbox';

const canShowEmailDetails = (tab: WorkspaceSubTab): boolean => tab === 'all' || tab === 'email';

export interface AshistaInboxViewProps {
  onSummaryUpdated?: () => void;
}

const CATEGORY_OPTIONS: Array<{ value: AshistaEmailCategory; label: string }> = [
  { value: 'unassigned', label: '未振分' },
  { value: 'care_manager', label: 'ケアマネ・事業者' },
  { value: 'recruit', label: 'メンバー応募' },
  { value: 'contact', label: '一般相談' },
  { value: 'vendor', label: '取引・事務' },
  { value: 'archive', label: 'アーカイブ' },
  { value: 'spam', label: '迷惑・対象外' },
];

const STATUS_OPTIONS: Array<{ value: AshistaItemStatus; label: string }> = [
  { value: 'new', label: '未対応' },
  { value: 'in_progress', label: '対応中' },
  { value: 'done', label: '完了' },
];

function categoryLabel(cat: string): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || '未振分';
}

function statusLabel(status: AshistaItemStatus): string {
  if (status === 'new') return '未対応';
  if (status === 'in_progress') return '対応中';
  return '完了';
}

function outboxStatusLabel(status: AshistaOutboxStatus): string {
  switch (status) {
    case 'draft':
      return '下書き';
    case 'awaiting_approval':
      return '承認待ち';
    case 'approved':
      return '承認済（送信可）';
    case 'sent':
      return '送信完了';
    case 'failed':
      return '送信失敗';
    case 'canceled':
      return '取消';
    default:
      return status;
  }
}

function outboxStatusColor(status: AshistaOutboxStatus): string {
  switch (status) {
    case 'draft':
      return 'text-slate-700 bg-slate-100 border-slate-200';
    case 'awaiting_approval':
      return 'text-amber-800 bg-amber-50 border-amber-200';
    case 'approved':
      return 'text-blue-800 bg-blue-50 border-blue-200';
    case 'sent':
      return 'text-emerald-800 bg-emerald-50 border-emerald-200';
    case 'failed':
      return 'text-rose-800 bg-rose-50 border-rose-200';
    case 'canceled':
      return 'text-slate-500 bg-slate-50 border-slate-200';
    default:
      return 'text-slate-700 bg-slate-100 border-slate-200';
  }
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('ja-JP', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildAshistaReplyTemplate(
  kind: 'care_manager' | 'recruit' | 'contact' | 'schedule',
  recipientName: string,
  originalSubject?: string,
): { subject: string; body: string } {
  const honorific = recipientName ? `${recipientName} 様` : 'お世話になっております。';
  if (kind === 'care_manager') {
    return {
      subject: originalSubject
        ? `Re: ${originalSubject.replace(/^Re:\s*/i, '')}`
        : '【アシスタ大垣】ご依頼・ご相談の件につきまして',
      body: [
        honorific,
        '',
        'いつもお世話になっております。高齢者生活支援サービス「アシスタ大垣」でございます。',
        'この度はご連絡・ご相談をいただき、誠にありがとうございます。',
        '',
        'ご要望の支援内容・対象エリア・ご報告方法（毎回／月1回、メール／FAX）につきまして、確認のうえ順次ご案内いたします。',
        'お急ぎの場合はお電話（090-6807-3419 / 平日9:00〜18:00）でも承っております。',
      ].join('\n'),
    };
  }
  if (kind === 'recruit') {
    return {
      subject: originalSubject
        ? `Re: ${originalSubject.replace(/^Re:\s*/i, '')}`
        : '【アシスタ大垣】メンバーご応募・お問い合わせありがとうございます',
      body: [
        honorific,
        '',
        'この度は「アシスタ大垣」へご連絡いただき、誠にありがとうございます。',
        '内容を確認のうえ、まずはお顔合わせ・業務内容ご説明のお時間を調整させていただければと存じます。',
        '',
        'ご都合の良い曜日・時間帯を2〜3候補ほどお知らせください。',
      ].join('\n'),
    };
  }
  if (kind === 'schedule') {
    return {
      subject: originalSubject
        ? `Re: ${originalSubject.replace(/^Re:\s*/i, '')}`
        : '【アシスタ大垣】日程調整のご案内',
      body: [
        honorific,
        '',
        'お世話になっております。アシスタ大垣でございます。',
        '以下のお日時にて調整可能でございますので、ご都合をご確認いただけますでしょうか。',
        '',
        '・第1候補：',
        '・第2候補：',
      ].join('\n'),
    };
  }
  return {
    subject: originalSubject
      ? `Re: ${originalSubject.replace(/^Re:\s*/i, '')}`
      : '【アシスタ大垣】お問い合わせへのご回答',
    body: [
      honorific,
      '',
      'この度は「アシスタ大垣」へお問い合わせいただき、誠にありがとうございます。',
      'ご連絡いただきました件につきまして、以下の通りご案内いたします。',
      '',
      '（こちらにご案内内容をご記入ください）',
    ].join('\n'),
  };
}

export const AshistaInboxView: React.FC<AshistaInboxViewProps> = ({ onSummaryUpdated }) => {
  const [subTab, setSubTab] = useState<WorkspaceSubTab>(() =>
    readUrlSubTab<WorkspaceSubTab>('ashistaTab', ['all', 'email', 'inquiry', 'outbox'], 'all'),
  );
  const activeSubTabRef = React.useRef<WorkspaceSubTab>(subTab);
  activeSubTabRef.current = subTab;
  useEffect(() => {
    writeUrlSubTab('ashistaTab', subTab);
  }, [subTab]);
  const [emails, setEmails] = useState<AshistaEmailMessage[]>([]);
  const [inquiries, setInquiries] = useState<AshistaInquiryItem[]>([]);
  const [outboxItems, setOutboxItems] = useState<AshistaOutboxItem[]>([]);
  const [blocklistRules, setBlocklistRules] = useState<AshistaBlocklistRule[]>([]);
  const [connectedAddress, setConnectedAddress] = useState('ashista@mstcorp.info');
  const [resendConfigured, setResendConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AshistaEmailCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AshistaItemStatus>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [outboxStatusFilter, setOutboxStatusFilter] = useState<'all' | AshistaOutboxStatus>('all');

  // Selection
  const [selectedFeedKey, setSelectedFeedKey] = useState<string | null>(null);
  const [selectedEmailDetail, setSelectedEmailDetail] = useState<AshistaEmailMessage | null>(null);
  const [emailBodyMode, setEmailBodyMode] = useState<'html' | 'text'>('html');
  const [checkedEmailIds, setCheckedEmailIds] = useState<string[]>([]);
  const [selectedOutboxId, setSelectedOutboxId] = useState<string | null>(null);

  // Triage Editor (Detail Pane)
  const [editCategory, setEditCategory] = useState<AshistaEmailCategory>('unassigned');
  const [editStatus, setEditStatus] = useState<AshistaItemStatus>('new');
  const [editMemo, setEditMemo] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  // Reply Composer (Inbound Detail -> Draft/Approval/Send)
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replySubmitting, setReplySubmitting] = useState(false);

  // Outbox Editor
  const [outboxEditTo, setOutboxEditTo] = useState('');
  const [outboxEditName, setOutboxEditName] = useState('');
  const [outboxEditSubject, setOutboxEditSubject] = useState('');
  const [outboxEditBody, setOutboxEditBody] = useState('');
  const [outboxApprovalNote, setOutboxApprovalNote] = useState('');
  const [outboxActing, setOutboxActing] = useState(false);

  // Modals: Compose New / Settings & Blocklist
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [composeName, setComposeName] = useState('');
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeSubmitting, setComposeSubmitting] = useState(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [newBlockPattern, setNewBlockPattern] = useState('');
  const [newBlockType, setNewBlockType] = useState<'exact' | 'domain'>('exact');
  const [newBlockReason, setNewBlockReason] = useState('');
  const [simulatingInbound, setSimulatingInbound] = useState(false);
  const [syncingResend, setSyncingResend] = useState(false);
  const [diagnostics, setDiagnostics] = useState<AshistaEmailDiagnostics | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Gmail Backup Forward Settings
  const [backupAddress, setBackupAddress] = useState('asistaogaki@gmail.com');
  const [backupEnabled, setBackupEnabled] = useState(true);
  const [savedBackupConfig, setSavedBackupConfig] = useState({
    address: 'asistaogaki@gmail.com',
    enabled: true,
  });
  const [savingBackup, setSavingBackup] = useState(false);
  const [testingBackup, setTestingBackup] = useState(false);
  const [retryingBackupId, setRetryingBackupId] = useState<string | null>(null);

  // Feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const isBackupDirty =
    backupAddress.trim() !== savedBackupConfig.address || backupEnabled !== savedBackupConfig.enabled;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4500);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const [emailsRes, inquiriesRes, outboxRes, blockRes, diagRes] = await Promise.all([
        fetch('/api/ashista/inbox/emails', { headers }),
        fetch('/api/ashista/inquiries', { headers }),
        fetch('/api/ashista/inbox/outbox', { headers }),
        fetch('/api/ashista/inbox/blocklist', { headers }),
        fetch('/api/ashista/inbox/diagnostics', { headers }),
      ]);

      const [emailsJson, inquiriesJson, outboxJson, blockJson, diagJson] = await Promise.all([
        emailsRes.json().catch(() => ({})),
        inquiriesRes.json().catch(() => ({})),
        outboxRes.json().catch(() => ({})),
        blockRes.json().catch(() => ({})),
        diagRes.json().catch(() => ({})),
      ]);

      if (!emailsRes.ok) throw new Error(emailsJson.error || `メール一覧の取得に失敗 (${emailsRes.status})`);

      setEmails(Array.isArray(emailsJson.messages) ? emailsJson.messages : []);
      if (emailsJson.connectedAddress) setConnectedAddress(String(emailsJson.connectedAddress));
      setResendConfigured(emailsJson.resendConfigured !== false);
      setInquiries(Array.isArray(inquiriesJson.inquiries) ? inquiriesJson.inquiries : []);
      setOutboxItems(Array.isArray(outboxJson.items) ? outboxJson.items : []);
      setBlocklistRules(Array.isArray(blockJson.rules) ? blockJson.rules : []);
      if (diagRes.ok && diagJson.diagnostics) {
        setDiagnostics(diagJson.diagnostics as AshistaEmailDiagnostics);
      }

      const resolvedBackupAddr =
        typeof emailsJson.backupForwardAddress === 'string' && emailsJson.backupForwardAddress.trim()
          ? emailsJson.backupForwardAddress.trim()
          : typeof diagJson?.diagnostics?.backupForwardAddress === 'string' &&
              diagJson.diagnostics.backupForwardAddress.trim()
            ? diagJson.diagnostics.backupForwardAddress.trim()
            : 'asistaogaki@gmail.com';
      const resolvedBackupEnabled =
        typeof emailsJson.backupForwardEnabled === 'boolean'
          ? emailsJson.backupForwardEnabled
          : typeof diagJson?.diagnostics?.backupForwardEnabled === 'boolean'
            ? diagJson.diagnostics.backupForwardEnabled
            : true;
      setBackupAddress(resolvedBackupAddr);
      setBackupEnabled(resolvedBackupEnabled);
      setSavedBackupConfig({ address: resolvedBackupAddr, enabled: resolvedBackupEnabled });

      onSummaryUpdated?.();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ashista_inbox_counts_updated'));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'アシスタ受信箱の読み込みに失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [onSummaryUpdated]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Unified list across direct emails and HP inquiries
  const unifiedFeed = useMemo<UnifiedFeedItem[]>(() => {
    const emailFeed: UnifiedFeedItem[] = emails.map((email) => ({
      feedKey: `email:${email.id}`,
      channel: 'email',
      id: email.id,
      senderLabel: email.fromEmail,
      subLabel: `メール宛先: ${email.toEmails?.[0] || connectedAddress}`,
      title: email.subject || '（件名なし）',
      preview: (email.textBody || '').replace(/\s+/g, ' ').trim() || '（本文テキストなし）',
      category: email.category,
      status: email.status,
      isUnread: !email.isRead,
      repliedAt: email.repliedAt,
      timestamp: email.receivedAt || email.createdAt,
      hasAttachments: Boolean(email.attachments && email.attachments.length > 0),
      email,
    }));

    const inquiryFeed: UnifiedFeedItem[] = inquiries.map((inq) => ({
      feedKey: `inquiry:${inq.id}`,
      channel: 'inquiry',
      id: inq.id,
      senderLabel: `${inq.name} 様${inq.organization ? `（${inq.organization}）` : ''}`,
      subLabel: inq.email ? `HPフォーム · ${inq.email}` : `HPフォーム · TEL ${inq.phone}`,
      title: `[HPフォーム] ${categoryLabel(inq.kind)} のお問い合わせ`,
      preview: (inq.message || '').replace(/\s+/g, ' ').trim(),
      category: inq.kind,
      status: inq.status,
      isUnread: inq.status === 'new',
      repliedAt: inq.repliedAt,
      timestamp: inq.createdAt,
      hasAttachments: false,
      inquiry: inq,
    }));

    return [...emailFeed, ...inquiryFeed].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }, [emails, inquiries, connectedAddress]);

  const filteredFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedFeed.filter((item) => {
      if (subTab === 'email' && item.channel !== 'email') return false;
      if (subTab === 'inquiry' && item.channel !== 'inquiry') return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (unreadOnly && !item.isUnread) return false;
      if (q) {
        const hay = `${item.senderLabel} ${item.subLabel} ${item.title} ${item.preview}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unifiedFeed, subTab, categoryFilter, statusFilter, unreadOnly, searchQuery]);

  const selectedFeedItem = useMemo(() => {
    if (subTab === 'outbox') return null;
    const found = filteredFeed.find((item) => item.feedKey === selectedFeedKey) || null;
    if (!found) return null;
    if (subTab === 'inquiry' && found.channel !== 'inquiry') return null;
    if (subTab === 'email' && found.channel !== 'email') return null;
    return found;
  }, [filteredFeed, selectedFeedKey, subTab]);

  // Auto-select first visible item in active tab/filter, and clear stale selection
  useEffect(() => {
    if (subTab === 'outbox') return;
    if (filteredFeed.length === 0) {
      if (selectedFeedKey) {
        setSelectedFeedKey(null);
        setSelectedEmailDetail(null);
      }
      return;
    }
    if (!selectedFeedKey || !filteredFeed.some((f) => f.feedKey === selectedFeedKey)) {
      setSelectedFeedKey(filteredFeed[0].feedKey);
      setSelectedEmailDetail(null);
    }
  }, [filteredFeed, selectedFeedKey, subTab]);

  // Fetch full email detail & mark read when selecting an email
  const openEmailItem = useCallback(
    async (emailId: string) => {
      if (!canShowEmailDetails(activeSubTabRef.current)) {
        return;
      }
      setSelectedFeedKey(`email:${emailId}`);
      setDetailLoading(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(`/api/ashista/inbox/emails/${encodeURIComponent(emailId)}?markRead=true`, {
          headers,
        });
        const data = await res.json().catch(() => ({}));
        if (!canShowEmailDetails(activeSubTabRef.current)) {
          return;
        }
        if (res.ok && data.message) {
          const msg: AshistaEmailMessage = data.message;
          setSelectedEmailDetail(msg);
          setEmails((prev) => prev.map((e) => (e.id === msg.id ? { ...e, ...msg } : e)));
          const richHtml = msg.resolvedHtmlBody || msg.htmlBody || '';
          setEmailBodyMode(hasRichEmailHtml(richHtml) ? 'html' : 'text');
          onSummaryUpdated?.();
        }
      } catch {
        // fallback to summary data
      } finally {
        setDetailLoading(false);
      }
    },
    [onSummaryUpdated],
  );

  // Sync detail form fields when selection changes
  useEffect(() => {
    if (!selectedFeedItem) {
      setSelectedEmailDetail(null);
      return;
    }
    if (selectedFeedItem.channel === 'email') {
      const target =
        selectedEmailDetail && selectedEmailDetail.id === selectedFeedItem.id
          ? selectedEmailDetail
          : selectedFeedItem.email;
      setEditCategory(target.category);
      setEditStatus(target.status);
      setEditMemo(target.memo || '');
      const senderLocal = target.fromEmail.split('@')[0] || target.fromEmail;
      const tpl = buildAshistaReplyTemplate(
        target.category === 'care_manager' || target.category === 'recruit' ? target.category : 'contact',
        senderLocal,
        target.subject,
      );
      setReplySubject(tpl.subject);
      setReplyBody(tpl.body);
    } else {
      setSelectedEmailDetail(null);
      const inq = selectedFeedItem.inquiry;
      setEditCategory(inq.kind);
      setEditStatus(inq.status);
      setEditMemo(inq.memo || '');
      const tpl = buildAshistaReplyTemplate(
        inq.kind,
        `${inq.organization ? `${inq.organization} ` : ''}${inq.name}`,
      );
      setReplySubject(tpl.subject);
      setReplyBody(tpl.body);
    }
  }, [selectedFeedItem, selectedEmailDetail]);

  const filteredOutbox = useMemo(() => {
    if (outboxStatusFilter === 'all') return outboxItems;
    return outboxItems.filter((item) => item.status === outboxStatusFilter);
  }, [outboxItems, outboxStatusFilter]);

  const selectedOutboxItem = useMemo(
    () => filteredOutbox.find((o) => o.id === selectedOutboxId) || null,
    [filteredOutbox, selectedOutboxId],
  );

  useEffect(() => {
    if (subTab !== 'outbox') return;
    if (filteredOutbox.length === 0) {
      if (selectedOutboxId) setSelectedOutboxId(null);
      return;
    }
    if (!selectedOutboxId || !filteredOutbox.some((o) => o.id === selectedOutboxId)) {
      setSelectedOutboxId(filteredOutbox[0].id);
    }
  }, [subTab, filteredOutbox, selectedOutboxId]);

  useEffect(() => {
    if (!selectedOutboxItem) return;
    setOutboxEditTo(selectedOutboxItem.toEmail);
    setOutboxEditName(selectedOutboxItem.recipientName || '');
    setOutboxEditSubject(selectedOutboxItem.subject);
    setOutboxEditBody(selectedOutboxItem.bodyText);
    setOutboxApprovalNote(selectedOutboxItem.approvalNote || '');
  }, [selectedOutboxItem]);

  // Metrics
  const emailUnreadCount = useMemo(
    () => emails.filter((e) => !e.isRead && e.category !== 'spam').length,
    [emails],
  );
  const inquiryNewCount = useMemo(() => inquiries.filter((i) => i.status === 'new').length, [inquiries]);
  const awaitingApprovalCount = useMemo(
    () => outboxItems.filter((o) => o.status === 'awaiting_approval').length,
    [outboxItems],
  );
  const draftCount = useMemo(() => outboxItems.filter((o) => o.status === 'draft').length, [outboxItems]);
  const approvedReadyCount = useMemo(() => outboxItems.filter((o) => o.status === 'approved').length, [outboxItems]);

  // Actions: Triage & Memo Save
  const handleSaveDetailMeta = async () => {
    if (!selectedFeedItem) return;
    setSavingMeta(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      if (selectedFeedItem.channel === 'email') {
        const res = await fetch(`/api/ashista/inbox/emails/${encodeURIComponent(selectedFeedItem.id)}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: editCategory,
            status: editStatus,
            memo: editMemo,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.message) throw new Error(data.error || 'メール情報の保存に失敗しました。');
        setEmails((prev) => prev.map((e) => (e.id === data.message.id ? { ...e, ...data.message } : e)));
        if (selectedEmailDetail?.id === data.message.id) {
          setSelectedEmailDetail((prev) => (prev ? { ...prev, ...data.message } : data.message));
        }
      } else {
        const res = await fetch(`/api/ashista/inquiries/${encodeURIComponent(selectedFeedItem.id)}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: editStatus,
            memo: editMemo,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.inquiry) throw new Error(data.error || '問い合わせの保存に失敗しました。');
        setInquiries((prev) => prev.map((inq) => (inq.id === data.inquiry.id ? data.inquiry : inq)));
      }
      showToast('振り分け・対応ステータス・社内メモを保存しました。');
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || '保存に失敗しました。');
    } finally {
      setSavingMeta(false);
    }
  };

  // Toggle read state
  const handleToggleSingleRead = async (email: AshistaEmailMessage, nextRead: boolean) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/emails/read-state', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [email.id], isRead: nextRead }),
      });
      if (!res.ok) return;
      setEmails((prev) =>
        prev.map((e) => (e.id === email.id ? { ...e, isRead: nextRead } : e)),
      );
      if (selectedEmailDetail?.id === email.id) {
        setSelectedEmailDetail((prev) => (prev ? { ...prev, isRead: nextRead } : prev));
      }
      onSummaryUpdated?.();
    } catch {
      // ignore
    }
  };

  // Batch Email Actions
  const handleBatchReadState = async (isRead: boolean) => {
    if (checkedEmailIds.length === 0) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/emails/read-state', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: checkedEmailIds, isRead }),
      });
      if (!res.ok) throw new Error('既読状態の更新に失敗しました。');
      const idSet = new Set(checkedEmailIds);
      setEmails((prev) => prev.map((e) => (idSet.has(e.id) ? { ...e, isRead } : e)));
      showToast(`${checkedEmailIds.length}件を${isRead ? '既読' : '未読'}にしました。`);
      setCheckedEmailIds([]);
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || '一括既読更新に失敗しました。');
    }
  };

  const handleBatchTriage = async (payload: { category?: AshistaEmailCategory; status?: AshistaItemStatus }) => {
    if (checkedEmailIds.length === 0) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/emails/batch-triage', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: checkedEmailIds, ...payload }),
      });
      if (!res.ok) throw new Error('一括振り分けに失敗しました。');
      const idSet = new Set(checkedEmailIds);
      setEmails((prev) =>
        prev.map((e) =>
          idSet.has(e.id)
            ? {
                ...e,
                ...(payload.category ? { category: payload.category } : {}),
                ...(payload.status ? { status: payload.status } : {}),
              }
            : e,
        ),
      );
      showToast(`${checkedEmailIds.length}件の振り分けを更新しました。`);
      setCheckedEmailIds([]);
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || '一括振り分けに失敗しました。');
    }
  };

  const handleBatchDeleteEmails = async () => {
    if (checkedEmailIds.length === 0) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/emails/delete', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: checkedEmailIds }),
      });
      if (!res.ok) throw new Error('削除に失敗しました。');
      const idSet = new Set(checkedEmailIds);
      setEmails((prev) => prev.filter((e) => !idSet.has(e.id)));
      if (selectedEmailDetail && idSet.has(selectedEmailDetail.id)) {
        setSelectedEmailDetail(null);
        setSelectedFeedKey(null);
      }
      showToast(`${checkedEmailIds.length}件のメールを削除しました。`);
      setCheckedEmailIds([]);
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || '削除に失敗しました。');
    }
  };

  // Reply composer -> Draft / Request Approval / Approve & Send
  const handleReplyWorkflow = async (mode: 'draft' | 'awaiting_approval' | 'approve_and_send') => {
    if (!selectedFeedItem) return;
    const toEmail =
      selectedFeedItem.channel === 'email'
        ? selectedFeedItem.email.fromEmail
        : selectedFeedItem.inquiry.email;
    if (!toEmail) {
      setErrorMsg('返信先のメールアドレスが登録されていません。');
      return;
    }
    if (!replySubject.trim() || !replyBody.trim()) {
      setErrorMsg('返信件名と本文を入力してください。');
      return;
    }

    setReplySubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const createRes = await fetch('/api/ashista/inbox/outbox', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: selectedFeedItem.channel === 'email' ? 'email' : 'inquiry',
          sourceEmailId: selectedFeedItem.channel === 'email' ? selectedFeedItem.id : null,
          sourceInquiryId: selectedFeedItem.channel === 'inquiry' ? selectedFeedItem.id : null,
          recipientName:
            selectedFeedItem.channel === 'inquiry' ? selectedFeedItem.inquiry.name : '',
          toEmail,
          subject: replySubject.trim(),
          bodyText: replyBody.trim(),
          category: editCategory,
          status: mode === 'draft' ? 'draft' : 'awaiting_approval',
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData.item) {
        throw new Error(createData.error || '下書き作成に失敗しました。');
      }

      let finalItem: AshistaOutboxItem = createData.item;
      if (mode === 'approve_and_send') {
        const sendRes = await fetch(
          `/api/ashista/inbox/outbox/${encodeURIComponent(finalItem.id)}/send`,
          {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              approveAndSend: true,
              markSourceStatus: editStatus === 'done' ? 'done' : 'in_progress',
            }),
          },
        );
        const sendData = await sendRes.json().catch(() => ({}));
        if (!sendRes.ok || !sendData.item) {
          throw new Error(sendData.error || '承認・送信処理に失敗しました。');
        }
        finalItem = sendData.item;
        showToast(`${toEmail} 宛に承認して送信しました（From: ${connectedAddress}）。`);
      } else if (mode === 'awaiting_approval') {
        showToast('承認待ち一覧に登録しました（「下書き・承認・送信」タブで確認できます）。');
      } else {
        showToast('返信下書きを保存しました。');
      }

      await loadWorkspaceData();
      setSelectedOutboxId(finalItem.id);
    } catch (err: any) {
      setErrorMsg(err?.message || '返信処理に失敗しました。');
    } finally {
      setReplySubmitting(false);
    }
  };

  // Direct instant inquiry email reply (with signature auto-attached on server)
  const handleDirectInquiryReply = async () => {
    if (!selectedFeedItem || selectedFeedItem.channel !== 'inquiry') return;
    if (!selectedFeedItem.inquiry.email) {
      setErrorMsg('返信先のメールアドレスが登録されていません。');
      return;
    }
    if (!replySubject.trim() || !replyBody.trim()) {
      setErrorMsg('返信件名と本文を入力してください。');
      return;
    }
    setReplySubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/inquiries/${encodeURIComponent(selectedFeedItem.id)}/reply`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: replySubject.trim(),
          body: replyBody.trim(),
          markStatus: editStatus === 'done' ? 'done' : 'in_progress',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '即時メール送信に失敗しました。');
      showToast(`${selectedFeedItem.inquiry.email} 宛にアシスタ署名付きでメール送信しました。`);
      await loadWorkspaceData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'メール送信に失敗しました。');
    } finally {
      setReplySubmitting(false);
    }
  };

  // Outbox Actions (Edit / Submit / Approve / Return / Send / Delete)
  const handleOutboxSaveChanges = async () => {
    if (!selectedOutboxItem) return;
    setOutboxActing(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/outbox', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedOutboxItem.id,
          targetType: selectedOutboxItem.targetType,
          sourceEmailId: selectedOutboxItem.sourceEmailId,
          sourceInquiryId: selectedOutboxItem.sourceInquiryId,
          recipientName: outboxEditName.trim(),
          toEmail: outboxEditTo.trim(),
          subject: outboxEditSubject.trim(),
          bodyText: outboxEditBody.trim(),
          category: selectedOutboxItem.category,
          status: selectedOutboxItem.status === 'awaiting_approval' ? 'awaiting_approval' : 'draft',
          approvalNote: outboxApprovalNote.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) throw new Error(data.error || '更新に失敗しました。');
      setOutboxItems((prev) => prev.map((o) => (o.id === data.item.id ? data.item : o)));
      showToast('下書き内容を更新しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '下書き更新に失敗しました。');
    } finally {
      setOutboxActing(false);
    }
  };

  const handleOutboxTransition = async (
    action: 'submit_for_approval' | 'approve' | 'return_to_draft' | 'cancel',
  ) => {
    if (!selectedOutboxItem) return;
    setOutboxActing(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      // First save text edits if currently editable
      if (selectedOutboxItem.status === 'draft' || selectedOutboxItem.status === 'awaiting_approval' || selectedOutboxItem.status === 'failed') {
        await fetch('/api/ashista/inbox/outbox', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: selectedOutboxItem.id,
            targetType: selectedOutboxItem.targetType,
            sourceEmailId: selectedOutboxItem.sourceEmailId,
            sourceInquiryId: selectedOutboxItem.sourceInquiryId,
            recipientName: outboxEditName.trim(),
            toEmail: outboxEditTo.trim(),
            subject: outboxEditSubject.trim(),
            bodyText: outboxEditBody.trim(),
            category: selectedOutboxItem.category,
            status: selectedOutboxItem.status === 'awaiting_approval' ? 'awaiting_approval' : 'draft',
            approvalNote: outboxApprovalNote.trim(),
          }),
        });
      }

      const res = await fetch(
        `/api/ashista/inbox/outbox/${encodeURIComponent(selectedOutboxItem.id)}`,
        {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            approvalNote: outboxApprovalNote.trim(),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) throw new Error(data.error || 'ステータス変更に失敗しました。');
      setOutboxItems((prev) => prev.map((o) => (o.id === data.item.id ? data.item : o)));
      const msgMap: Record<string, string> = {
        submit_for_approval: '承認待ちステータスへ申請しました。',
        approve: '承認しました。「送信実行」ボタンからメール送信できます。',
        return_to_draft: '下書きへ差し戻しました。',
        cancel: '送信予定を取り消しました。',
      };
      showToast(msgMap[action] || '更新しました。');
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'ステータス更新に失敗しました。');
    } finally {
      setOutboxActing(false);
    }
  };

  const handleOutboxSend = async (approveAndSend = false) => {
    if (!selectedOutboxItem) return;
    setOutboxActing(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/ashista/inbox/outbox/${encodeURIComponent(selectedOutboxItem.id)}/send`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approveAndSend,
            markSourceStatus: 'in_progress',
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) throw new Error(data.error || 'メール送信に失敗しました。');
      await loadWorkspaceData();
      setSelectedOutboxId(data.item.id);
      showToast(`${data.item.toEmail} 宛にメールを送信しました。`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'メール送信に失敗しました。');
    } finally {
      setOutboxActing(false);
    }
  };

  const handleOutboxDelete = async () => {
    if (!selectedOutboxItem) return;
    setOutboxActing(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/ashista/inbox/outbox/${encodeURIComponent(selectedOutboxItem.id)}`,
        { method: 'DELETE', headers },
      );
      if (!res.ok) throw new Error('削除に失敗しました。');
      setOutboxItems((prev) => prev.filter((o) => o.id !== selectedOutboxItem.id));
      setSelectedOutboxId(null);
      showToast('送信予定を削除しました。');
      onSummaryUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || '削除に失敗しました。');
    } finally {
      setOutboxActing(false);
    }
  };

  // Compose New Direct Email
  const handleCreateDirectCompose = async (status: 'draft' | 'awaiting_approval') => {
    if (!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()) {
      setErrorMsg('宛先メールアドレス・件名・本文を入力してください。');
      return;
    }
    setComposeSubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/outbox', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'direct',
          recipientName: composeName.trim(),
          toEmail: composeTo.trim(),
          subject: composeSubject.trim(),
          bodyText: composeBody.trim(),
          category: 'contact',
          status,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) throw new Error(data.error || '新規下書きの作成に失敗しました。');
      setIsComposeOpen(false);
      setComposeName('');
      setComposeTo('');
      setComposeSubject('');
      setComposeBody('');
      await loadWorkspaceData();
      setSubTab('outbox');
      setSelectedOutboxId(data.item.id);
      showToast(status === 'awaiting_approval' ? '新規メールを承認待ちへ登録しました。' : '新規メールを下書き保存しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '新規作成に失敗しました。');
    } finally {
      setComposeSubmitting(false);
    }
  };

  // Blocklist actions
  const handleAddBlocklist = async (pattern: string, matchType: 'exact' | 'domain', reason: string) => {
    const clean = pattern.trim();
    if (!clean) {
      setErrorMsg('拒否するメールアドレスまたはドメインを入力してください。');
      return;
    }
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/blocklist', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pattern: clean, matchType, reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.rule) throw new Error(data.error || '拒否ルールの追加に失敗しました。');
      setBlocklistRules((prev) => [data.rule, ...prev]);
      setNewBlockPattern('');
      setNewBlockReason('');
      showToast(`受信拒否リストに追加しました: ${data.rule.pattern}`);
    } catch (err: any) {
      setErrorMsg(err?.message || '拒否ルールの追加に失敗しました。');
    }
  };

  const handleDeleteBlockRule = async (ruleId: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/inbox/blocklist/${encodeURIComponent(ruleId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error('削除に失敗しました。');
      setBlocklistRules((prev) => prev.filter((r) => r.id !== ruleId));
      showToast('受信拒否ルールを削除しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '削除に失敗しました。');
    }
  };

  const handleSaveBackupSettings = async () => {
    const trimmed = backupAddress.trim();
    if ((backupEnabled || trimmed) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setErrorMsg('控え転送先のメールアドレスを正しく入力してください。');
      return;
    }
    setSavingBackup(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/backup-settings', {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backupForwardAddress: trimmed,
          backupForwardEnabled: backupEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '控え転送設定の保存に失敗しました。');
      const nextAddr = String(data.backupForwardAddress || trimmed);
      const nextEnabled = Boolean(data.backupForwardEnabled);
      setBackupAddress(nextAddr);
      setBackupEnabled(nextEnabled);
      setSavedBackupConfig({ address: nextAddr, enabled: nextEnabled });
      showToast('アシスタ受信箱のGmail控え自動転送設定を保存しました。');
    } catch (err: any) {
      setErrorMsg(err?.message || '控え転送設定の保存に失敗しました。');
    } finally {
      setSavingBackup(false);
    }
  };

  const handleTestBackupForward = async () => {
    const trimmed = backupAddress.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setErrorMsg('テスト送信先のメールアドレスを正しく入力してください。');
      return;
    }
    setTestingBackup(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/test-backup-forward', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupForwardAddress: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '控えテストメールの送信に失敗しました。');
      showToast(`【アシスタ控え・テスト送信】を「${data.targetAddress || trimmed}」宛てに送信しました。Gmailでご確認ください。`);
    } catch (err: any) {
      setErrorMsg(err?.message || '控えテストメールの送信に失敗しました。');
    } finally {
      setTestingBackup(false);
    }
  };

  const handleRetryBackup = async (emailId: string) => {
    setRetryingBackupId(emailId);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ashista/inbox/emails/${encodeURIComponent(emailId)}/retry-backup`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        setEmails((prev) => prev.map((e) => (e.id === data.message.id ? { ...e, ...data.message } : e)));
        if (selectedEmailDetail?.id === data.message.id) {
          setSelectedEmailDetail((prev) => (prev ? { ...prev, ...data.message } : data.message));
        }
      }
      if (!res.ok) throw new Error(data.error || '控え転送の再送に失敗しました。');
      showToast('アシスタ受信メールの控えをGmailへ送信しました（件名先頭: 【アシスタ控え】）。');
    } catch (err: any) {
      setErrorMsg(err?.message || '控え転送の再送に失敗しました。');
    } finally {
      setRetryingBackupId(null);
    }
  };

  const handleSimulateInbound = async () => {
    setSimulatingInbound(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/simulate-inbound', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'テスト受信に失敗しました。');
      await loadWorkspaceData();
      if (data.message?.id) {
        void openEmailItem(data.message.id);
      }
      const backupSuffix = data.backupResult?.success
        ? ` Gmail控え（${backupAddress}）へ【アシスタ控え】としてコピー送信しました。`
        : data.backupResult?.error
          ? `（控え転送エラー: ${data.backupResult.error}）`
          : data.backupDecision?.reason
            ? `（控え転送: ${data.backupDecision.reason}）`
            : '';
      showToast(`${connectedAddress} 宛のテスト受信メールを作成しました（MST側受信箱には混在しません）。${backupSuffix}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'テスト受信に失敗しました。');
    } finally {
      setSimulatingInbound(false);
    }
  };

  const handleSyncFromResend = async () => {
    setSyncingResend(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ashista/inbox/sync-resend', {
        method: 'POST',
        headers,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '外部メールからの受信同期に失敗しました。');
      await loadWorkspaceData();
      if (data.importedCount > 0 && Array.isArray(data.messages) && data.messages[0]?.id) {
        void openEmailItem(data.messages[0].id);
      }
      const fwdText = Number(data.backupForwardedCount || 0) > 0
        ? ` / Gmail控え転送 ${Number(data.backupForwardedCount)}件`
        : '';
      showToast(
        `外部メール受信を確認しました（新着取込 ${Number(data.importedCount || 0)}件 / 確認 ${Number(data.fetchedCount || 0)}件${fwdText}）`,
      );
    } catch (err: any) {
      setErrorMsg(err?.message || '外部メールからの受信同期に失敗しました。');
    } finally {
      setSyncingResend(false);
    }
  };

  const handleCopyWebhookUrl = async () => {
    if (!diagnostics?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(diagnostics.webhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 2500);
    } catch {
      // ignore clipboard error
    }
  };

  const handleDownloadAttachment = async (emailId: string, att: EmailAttachmentMeta) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/ashista/inbox/emails/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(att.id)}`,
        { headers },
      );
      if (!res.ok) throw new Error(`添付ファイルの取得に失敗しました (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err: any) {
      setErrorMsg(err?.message || '添付ファイルのダウンロードに失敗しました。');
    }
  };

  const currentDetailEmail = useMemo(() => {
    if (selectedFeedItem?.channel !== 'email') return null;
    if (selectedEmailDetail && selectedEmailDetail.id === selectedFeedItem.id) {
      return selectedEmailDetail;
    }
    return selectedFeedItem.email;
  }, [selectedFeedItem, selectedEmailDetail]);

  const currentVisibleEmailIds = useMemo(
    () => filteredFeed.filter((item) => item.channel === 'email').map((item) => item.id),
    [filteredFeed],
  );
  const allVisibleEmailsChecked =
    currentVisibleEmailIds.length > 0 &&
    currentVisibleEmailIds.every((id) => checkedEmailIds.includes(id));

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: unifiedFeed.length };
    for (const opt of CATEGORY_OPTIONS) {
      counts[opt.value] = unifiedFeed.filter((item) => item.category === opt.value).length;
    }
    return counts;
  }, [unifiedFeed]);

  const replySignaturePreview = useMemo(
    () => prepareAshistaEmailPayload(replyBody || '', { senderEmail: connectedAddress }),
    [replyBody, connectedAddress],
  );

  const outboxSignaturePreview = useMemo(
    () => prepareAshistaEmailPayload(outboxEditBody || '', { senderEmail: connectedAddress }),
    [outboxEditBody, connectedAddress],
  );

  const connectionTone =
    diagnostics?.connectionStatus === 'connected'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : diagnostics?.connectionStatus === 'partial'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-rose-50 text-rose-800 border-rose-200';

  const connectionBadgeShort =
    diagnostics?.connectionStatus === 'connected'
      ? '接続済み'
      : diagnostics?.connectionStatus === 'partial'
        ? '一部未設定'
        : '未接続';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[19px] font-bold text-slate-900 tracking-tight">アシスタ受信箱</h1>
            <HelpTip title="アシスタ受信箱について">
              <p>アシスタ大垣専用の受信メール（{connectedAddress}）とHPフォームの問い合わせを一元管理します。</p>
            </HelpTip>
            {!(loading && !diagnostics) && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-bold ${connectionTone}`}
                title={diagnostics?.statusLabel || '接続状態'}
              >
                {diagnostics?.connectionStatus === 'connected' ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <WifiOff className="w-3 h-3" />
                )}
                <span>{connectionBadgeShort}</span>
              </span>
            )}
          </div>
          {loading && emails.length === 0 && inquiries.length === 0 ? (
            <div className="mt-1.5">
              <StatPillSkeleton />
            </div>
          ) : (
            <p className="text-xs text-slate-500 mt-1">
              {connectedAddress} 宛てのメールとHPフォーム問い合わせを一元管理します
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadWorkspaceData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-400 ${loading ? 'animate-spin' : ''}`} />
            <span>更新</span>
          </button>
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5 text-slate-500" />
            <span>受信・転送設定</span>
            {isBackupDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="未保存の変更があります" />}
          </button>
          <OverflowMenu
            items={[
              {
                id: 'sync_resend',
                label: syncingResend ? '同期中...' : '外部メールを再同期',
                icon: <CloudDownload className="w-3.5 h-3.5" />,
                disabled: syncingResend || !resendConfigured,
                onClick: () => void handleSyncFromResend(),
              },
              {
                id: 'simulate_inbound',
                label: simulatingInbound ? '受信中...' : 'テスト受信を実行',
                icon: <FlaskConical className="w-3.5 h-3.5" />,
                disabled: simulatingInbound,
                onClick: () => void handleSimulateInbound(),
              },
              {
                id: 'open_blocklist',
                label: `受信拒否リスト (${blocklistRules.length})`,
                icon: <ShieldAlert className="w-3.5 h-3.5" />,
                onClick: () => setIsSettingsOpen(true),
              },
            ]}
          />
          <button
            type="button"
            onClick={() => setIsComposeOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <PenSquare className="w-3.5 h-3.5 text-orange-600" />
            <span>新規作成</span>
          </button>
        </div>
      </div>

      {/* Live Unconnected / Partial Warning Banner */}
      {!loading && diagnostics && diagnostics.connectionStatus !== 'connected' && (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
            diagnostics.connectionStatus === 'unconnected'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="space-y-1 text-xs">
            <div className="font-bold flex items-center gap-1.5">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>メール受信設定の確認が必要です</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              接続設定・手順を見る
            </button>
          </div>
        </div>
      )}

      {!loading && !diagnostics && !resendConfigured && (
        <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>メール送信設定が未完了のため、外部メールの送受信ができません。受信・転送設定から確認してください。</span>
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

      {/* Channel & Workflow Tabs（中立セグメントコントロール） */}
      <div className="border-b border-slate-200 pb-3 space-y-2">
        <div className="inline-flex flex-wrap items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1">
          {(() => {
            const countsReady = !(loading && emails.length === 0 && inquiries.length === 0 && outboxItems.length === 0);
            return (
              [
                {
                  id: 'all',
                  label: countsReady ? `すべて（${unifiedFeed.length}）` : 'すべて（—）',
                  badge: countsReady ? emailUnreadCount + inquiryNewCount : 0,
                },
                {
                  id: 'email',
                  label: countsReady ? `直接メール (${emails.length})` : '直接メール (—)',
                  badge: countsReady ? emailUnreadCount : 0,
                },
                {
                  id: 'inquiry',
                  label: countsReady ? `HP問い合わせ (${inquiries.length})` : 'HP問い合わせ (—)',
                  badge: countsReady ? inquiryNewCount : 0,
                },
                {
                  id: 'outbox',
                  label: countsReady ? `下書き・承認・送信 (${outboxItems.length})` : '下書き・承認・送信 (—)',
                  badge: countsReady ? awaitingApprovalCount + approvedReadyCount : 0,
                },
              ] as const
            ).map((tab) => {
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSubTab(tab.id);
                    if (tab.id !== subTab) {
                      setDetailLoading(false);
                      setSelectedFeedKey(null);
                      setSelectedEmailDetail(null);
                      setCheckedEmailIds([]);
                      setReplySubject('');
                      setReplyBody('');
                    }
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    active
                      ? 'bg-white text-slate-900 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums bg-rose-100 text-rose-700">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            });
          })()}
        </div>
        <p className="text-[11px] text-slate-500">
          件数定義: 各タブの()内＝登録全件数 ／ すべて・受信タブの赤バッジ＝未読メール（迷惑・対象外除く）＋未対応のHP問い合わせ ／ 送信タブバッジ＝承認待ち＋送信待ち件数
        </p>
      </div>

      {/* SubTab: Outbox Approval & Send Queue */}
      {subTab === 'outbox' ? (
        <div className="space-y-4">
          {(outboxItems.length > 0 || outboxStatusFilter !== 'all') && (
          <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs">
            <span className="text-slate-500 font-semibold mr-1">承認・送信状態:</span>
            {(() => {
              const outboxReady = !(loading && outboxItems.length === 0);
              return (
                [
                  ['all', 'すべて'],
                  ['draft', `下書き (${outboxReady ? draftCount : '—'})`],
                  ['awaiting_approval', `承認待ち (${outboxReady ? awaitingApprovalCount : '—'})`],
                  ['approved', `承認済 (${outboxReady ? approvedReadyCount : '—'})`],
                  ['sent', '送信完了'],
                  ['failed', '送信失敗'],
                ] as const
              );
            })().map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setOutboxStatusFilter(val)}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                  outboxStatusFilter === val ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Queue List */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
                {loading && outboxItems.length === 0 ? (
                  <div className="p-4">
                    <ListSkeleton rows={4} compact />
                  </div>
                ) : filteredOutbox.length === 0 ? (
                  <div className="p-10 text-center space-y-2 text-xs text-slate-500">
                    <Send className="w-7 h-7 text-slate-300 mx-auto" />
                    <p className="font-semibold text-slate-700">該当する下書き・送信予定はありません</p>
                    <p className="text-[11px] text-slate-400">
                      「新規作成」または直接メールの返信欄から「下書き保存」「承認申請」を行うとここへ並びます。
                    </p>
                  </div>
                ) : (
                  filteredOutbox.map((item) => {
                    const active = item.id === selectedOutboxId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedOutboxId(item.id)}
                        className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                          active ? 'bg-orange-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                          <span
                            className={`px-2 py-0.5 rounded border font-bold ${outboxStatusColor(item.status)}`}
                          >
                            {outboxStatusLabel(item.status)}
                          </span>
                          <span className="text-slate-500 tabular-nums">
                            {formatDateTimeShort(item.sentAt || item.updatedAt)}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {item.subject || '（件名なし）'}
                        </div>
                        <div className="text-xs text-slate-600 truncate mt-0.5">
                          宛先: {item.recipientName ? `${item.recipientName} <${item.toEmail}>` : item.toEmail}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Outbox Detail + Approval Flow */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
              {!selectedOutboxItem ? (
                <div className="py-16 text-center text-xs text-slate-400">
                  左の一覧から項目を選択すると、内容編集・承認・送信実行が行えます。
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded border text-xs font-bold ${outboxStatusColor(
                          selectedOutboxItem.status,
                        )}`}
                      >
                        {outboxStatusLabel(selectedOutboxItem.status)}
                      </span>
                      <span className="text-xs text-slate-500">From: {connectedAddress}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleOutboxDelete()}
                      disabled={outboxActing}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>削除</span>
                    </button>
                  </div>

                  {selectedOutboxItem.errorMessage && (
                    <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800">
                      <strong>直近の送信エラー：</strong>
                      {selectedOutboxItem.errorMessage}
                    </div>
                  )}

                  {selectedOutboxItem.sentAt && (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 tabular-nums">
                      送信日時: {new Date(selectedOutboxItem.sentAt).toLocaleString('ja-JP')}
                      {selectedOutboxItem.approvedBy ? ` · 承認者: ${selectedOutboxItem.approvedBy}` : ''}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">宛先名</label>
                      <input
                        type="text"
                        value={outboxEditName}
                        disabled={selectedOutboxItem.status === 'sent'}
                        onChange={(e) => setOutboxEditName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">宛先メールアドレス</label>
                      <input
                        type="email"
                        value={outboxEditTo}
                        disabled={selectedOutboxItem.status === 'sent'}
                        onChange={(e) => setOutboxEditTo(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50"
                      />
                    </div>
                  </div>

                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">件名</label>
                    <input
                      type="text"
                      value={outboxEditSubject}
                      disabled={selectedOutboxItem.status === 'sent'}
                      onChange={(e) => setOutboxEditSubject(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50"
                    />
                  </div>

                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">本文（送信時にアシスタ統一署名が自動挿入）</label>
                    <textarea
                      rows={8}
                      value={outboxEditBody}
                      disabled={selectedOutboxItem.status === 'sent'}
                      onChange={(e) => setOutboxEditBody(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed disabled:bg-slate-50"
                    />
                  </div>

                  {/* Unified Ashista Signature Preview */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-600 space-y-1">
                    <div className="font-bold text-slate-700 flex items-center justify-between gap-2">
                      <span>自動付与される統一署名プレビュー（{connectedAddress}）</span>
                      <span className="text-[10px] font-semibold text-emerald-700">
                        {outboxSignaturePreview.shouldIncludeSignature ? '送信時に末尾へ自動挿入' : '本文内の署名と統一済み'}
                      </span>
                    </div>
                    <div className="border-t border-slate-200 pt-2 leading-relaxed">
                      <div className="font-bold text-slate-900">{ASHISTA_SIGNATURE_PROFILE.businessLine}</div>
                      <div>{ASHISTA_SIGNATURE_PROFILE.postalCode} {ASHISTA_SIGNATURE_PROFILE.address}</div>
                      <div>TEL: {ASHISTA_SIGNATURE_PROFILE.phone}（{ASHISTA_SIGNATURE_PROFILE.hours}）</div>
                      <div>HP: {ASHISTA_SIGNATURE_PROFILE.website}</div>
                      <div>Mail: {connectedAddress}</div>
                    </div>
                  </div>

                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">承認メモ・確認コメント</label>
                    <input
                      type="text"
                      value={outboxApprovalNote}
                      disabled={selectedOutboxItem.status === 'sent'}
                      onChange={(e) => setOutboxApprovalNote(e.target.value)}
                      placeholder="上長確認メモ・送信時の注意点など"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50"
                    />
                  </div>

                  {selectedOutboxItem.status !== 'sent' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOutboxSaveChanges()}
                          disabled={outboxActing}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>内容保存</span>
                        </button>
                        {(selectedOutboxItem.status === 'draft' || selectedOutboxItem.status === 'failed') && (
                          <button
                            type="button"
                            onClick={() => void handleOutboxTransition('submit_for_approval')}
                            disabled={outboxActing}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Clock className="w-3.5 h-3.5 text-amber-600" />
                            <span>承認申請</span>
                          </button>
                        )}
                        {(selectedOutboxItem.status === 'awaiting_approval' || selectedOutboxItem.status === 'approved') && (
                          <button
                            type="button"
                            onClick={() => void handleOutboxTransition('return_to_draft')}
                            disabled={outboxActing}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>下書きへ戻す</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedOutboxItem.status === 'awaiting_approval' && (
                          <button
                            type="button"
                            onClick={() => void handleOutboxTransition('approve')}
                            disabled={outboxActing}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Check className="w-3.5 h-3.5 text-blue-600" />
                            <span>承認のみ</span>
                          </button>
                        )}
                        {selectedOutboxItem.status === 'approved' ? (
                          <button
                            type="button"
                            onClick={() => void handleOutboxSend(false)}
                            disabled={outboxActing || !resendConfigured}
                            title={!resendConfigured ? 'メール送信設定が未完了のため送信できません' : undefined}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{outboxActing ? '送信中...' : '承認済メールを送信実行'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleOutboxSend(true)}
                            disabled={outboxActing || !resendConfigured}
                            title={!resendConfigured ? 'メール送信設定が未完了のため送信できません' : undefined}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{outboxActing ? '送信中...' : '承認して送信'}</span>
                          </button>
                        )}
                      </div>
                      {!resendConfigured && (
                        <p className="w-full text-right text-[11px] text-amber-700">
                          ※ メール送信設定が未完了のため、下書き保存と承認まで利用できます。
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* SubTab: All / Direct Email / HP Form Inquiries */
        <div className="space-y-4">
          {/* Search + Category/Status Filter Bar（少数時はシンプル表示） */}
          {(unifiedFeed.length >= 5 || searchQuery.trim() !== '' || unreadOnly || categoryFilter !== 'all' || statusFilter !== 'all' || checkedEmailIds.length > 0) && (
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="差出人・件名・本文を検索..."
                    className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-orange-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={unreadOnly}
                      onChange={(e) => setUnreadOnly(e.target.checked)}
                      className="rounded text-orange-600"
                    />
                    <span>未読・未対応のみ</span>
                  </label>

                  <div className="inline-flex items-center gap-1">
                    <Filter className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value as any)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
                    >
                      <option value="all">すべてのカテゴリ</option>
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label} ({categoryCounts[opt.value] || 0})
                        </option>
                      ))}
                    </select>
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white"
                  >
                    <option value="all">すべての状態</option>
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

            {/* Batch Triage Action Bar for Checked Direct Emails */}
            {checkedEmailIds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 bg-orange-50/70 -mx-3.5 -mb-3.5 px-3.5 py-2.5 rounded-b-xl text-xs">
                <div className="font-bold text-orange-900 tabular-nums">
                  {checkedEmailIds.length}件のメールを選択中
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleBatchReadState(true)}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                  >
                    既読にする
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBatchReadState(false)}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                  >
                    未読にする
                  </button>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const val = e.target.value as AshistaEmailCategory | '';
                      if (val) void handleBatchTriage({ category: val });
                      e.target.value = '';
                    }}
                    className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700"
                  >
                    <option value="">カテゴリ一括振分...</option>
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const val = e.target.value as AshistaItemStatus | '';
                      if (val) void handleBatchTriage({ status: val });
                      e.target.value = '';
                    }}
                    className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700"
                  >
                    <option value="">対応状態一括変更...</option>
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleBatchDeleteEmails()}
                    className="px-2.5 py-1 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 font-semibold text-rose-700 cursor-pointer"
                  >
                    削除
                  </button>
              </div>
            </div>
            )}
            </div>
          )}

          {/* Master-Detail Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Feed List */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              {currentVisibleEmailIds.length > 0 && (
                <div className="px-4 py-2 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between text-[11px] text-slate-600">
                  <button
                    type="button"
                    onClick={() => {
                      if (allVisibleEmailsChecked) {
                        setCheckedEmailIds((prev) => prev.filter((id) => !currentVisibleEmailIds.includes(id)));
                      } else {
                        setCheckedEmailIds((prev) =>
                          Array.from(new Set([...prev, ...currentVisibleEmailIds])),
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 font-semibold hover:text-slate-900 cursor-pointer"
                  >
                    {allVisibleEmailsChecked ? (
                      <CheckSquare className="w-3.5 h-3.5 text-orange-600" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>表示メールを一括選択</span>
                  </button>
                  <span className="tabular-nums">{filteredFeed.length}件表示</span>
                </div>
              )}

              <div className="divide-y divide-slate-100 max-h-[720px] overflow-y-auto">
                {loading && filteredFeed.length === 0 ? (
                  <div className="p-4">
                    <ListSkeleton rows={4} compact />
                  </div>
                ) : filteredFeed.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Inbox className="w-7 h-7 text-slate-300 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600">該当するメッセージはありません</p>
                    <p className="text-[11px] text-slate-400">
                      {connectedAddress} 宛てに届いたメールとHPフォームからの問い合わせがここに一元表示されます。
                    </p>
                  </div>
                ) : (
                  filteredFeed.map((item) => {
                    const selected = item.feedKey === selectedFeedKey;
                    const checked = item.channel === 'email' && checkedEmailIds.includes(item.id);
                    return (
                      <div
                        key={item.feedKey}
                        className={`flex items-start gap-2.5 px-3.5 py-3 transition-colors ${
                          selected
                            ? 'bg-orange-50/80'
                            : item.isUnread
                              ? 'bg-amber-50/35 hover:bg-slate-50'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        {item.channel === 'email' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCheckedEmailIds((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((id) => id !== item.id)
                                  : [...prev, item.id],
                              );
                            }}
                            className="mt-0.5 text-slate-400 hover:text-orange-600 cursor-pointer shrink-0"
                            aria-label="選択"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-orange-600" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        ) : (
                          <div className="w-4 shrink-0" />
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (item.channel === 'email') {
                              void openEmailItem(item.id);
                            } else {
                              setSelectedFeedKey(item.feedKey);
                              setSelectedEmailDetail(null);
                            }
                          }}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`font-bold shrink-0 ${
                                  item.channel === 'email' ? 'text-orange-700' : 'text-teal-700'
                                }`}
                              >
                                {item.channel === 'email' ? 'メール' : 'HPフォーム'}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600 font-medium truncate">
                                {categoryLabel(item.category)}
                              </span>
                              {item.isUnread && (
                                <span className="w-2 h-2 rounded-full bg-orange-600 shrink-0" title="未読・未対応" />
                              )}
                            </div>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              {formatDateTimeShort(item.timestamp)}
                            </span>
                          </div>

                          <div
                            className={`text-xs truncate ${
                              item.isUnread ? 'font-bold text-slate-950' : 'font-semibold text-slate-800'
                            }`}
                          >
                            {item.senderLabel}
                          </div>
                          <div className="text-xs font-medium text-slate-700 truncate mt-0.5">
                            {item.title}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="text-[11px] text-slate-500 line-clamp-1">{item.preview}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {item.hasAttachments && <Paperclip className="w-3 h-3 text-slate-400" />}
                              {item.channel === 'email' && item.email.backupStatus === 'sent' && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  控え済
                                </span>
                              )}
                              {item.channel === 'email' && item.email.backupStatus === 'failed' && (
                                <span
                                  className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                                  title={item.email.backupError || '控え転送に失敗しました'}
                                >
                                  控え失敗
                                </span>
                              )}
                              {item.channel === 'email' && item.email.backupStatus === 'skipped' && (
                                <span
                                  className="px-1.5 py-0.2 rounded text-[10px] text-slate-500 bg-slate-100"
                                  title={item.email.backupError || '控え転送スキップ'}
                                >
                                  控えスキップ
                                </span>
                              )}
                              <span
                                className={`text-[10px] font-bold ${
                                  item.status === 'new'
                                    ? 'text-rose-700'
                                    : item.status === 'in_progress'
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {statusLabel(item.status)}
                              </span>
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Detail + Triage + Draft/Approval Reply */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
              {!selectedFeedItem ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  {subTab === 'inquiry'
                    ? filteredFeed.length === 0
                      ? '現在、表示対象のHP問い合わせはありません。'
                      : '左のHP問い合わせ一覧から選択すると、内容確認・対応状況の更新・メモ保存ができます。'
                    : '左の一覧からメッセージを選択すると、内容確認・振り分け・下書き承認・返信ができます。'}
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Top Summary & Triage Controls */}
                  <div className="pb-4 border-b border-slate-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span
                          className={`font-bold ${
                            selectedFeedItem.channel === 'email' ? 'text-orange-700' : 'text-teal-700'
                          }`}
                        >
                          {selectedFeedItem.channel === 'email'
                            ? `直接受信 (${connectedAddress})`
                            : 'HPフォーム問い合わせ'}
                        </span>
                        <span>·</span>
                        <span className="tabular-nums">
                          {new Date(selectedFeedItem.timestamp).toLocaleString('ja-JP')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedFeedItem.channel === 'email' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleSingleRead(
                                selectedFeedItem.email,
                                !selectedFeedItem.email.isRead,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            {selectedFeedItem.email.isRead ? (
                              <>
                                <Mail className="w-3.5 h-3.5 text-slate-500" />
                                <span>未読に戻す</span>
                              </>
                            ) : (
                              <>
                                <MailOpen className="w-3.5 h-3.5 text-slate-500" />
                                <span>既読にする</span>
                              </>
                            )}
                          </button>
                        )}
                        {selectedFeedItem.channel === 'email' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleAddBlocklist(
                                selectedFeedItem.email.fromEmail,
                                'exact',
                                '受信箱からブロック追加',
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>受信拒否</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <h2 className="text-base font-bold text-slate-900">{selectedFeedItem.title}</h2>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        {selectedFeedItem.senderLabel}
                      </span>
                      {selectedFeedItem.channel === 'inquiry' && (
                        <>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                            {selectedFeedItem.inquiry.phone}
                          </span>
                          {selectedFeedItem.inquiry.email && (
                            <span className="text-slate-600">{selectedFeedItem.inquiry.email}</span>
                          )}
                        </>
                      )}
                    </div>

                    {/* Category / Status Triage Strip */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {selectedFeedItem.channel === 'email' && (
                        <div className="inline-flex items-center gap-1.5 text-xs">
                          <Tag className="w-3.5 h-3.5 text-slate-400" />
                          <select
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value as AshistaEmailCategory)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold bg-white"
                          >
                            {CATEGORY_OPTIONS.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as AshistaItemStatus)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold bg-white"
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSaveDetailMeta()}
                        disabled={savingMeta}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                          subTab === 'inquiry'
                            ? 'bg-orange-600 hover:bg-orange-700'
                            : 'bg-slate-900 hover:bg-slate-800'
                        }`}
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingMeta
                            ? '保存中...'
                            : subTab === 'inquiry'
                              ? '対応状況・メモを保存'
                              : '振り分け・メモ保存'}
                        </span>
                      </button>
                    </div>

                    {/* Ashista Gmail Backup Copy Status Strip */}
                    {selectedFeedItem.channel === 'email' && currentDetailEmail && (
                      <div className="rounded-lg p-2.5 text-xs flex flex-wrap items-center justify-between gap-2 border bg-slate-50/70 border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-700">控え転送ステータス:</span>
                          {currentDetailEmail.backupStatus === 'sent' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span>送信完了（Gmailへ【アシスタ控え】送信済）</span>
                            </span>
                          )}
                          {currentDetailEmail.backupStatus === 'failed' && (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                              <span>転送失敗: {currentDetailEmail.backupError || '送信エラー'}</span>
                            </span>
                          )}
                          {currentDetailEmail.backupStatus === 'skipped' && (
                            <span className="text-slate-500">
                              スキップ（{currentDetailEmail.backupError || '転送無効またはループ防止除外'}）
                            </span>
                          )}
                          {(!currentDetailEmail.backupStatus || currentDetailEmail.backupStatus === 'pending') && (
                            <span className="text-slate-500">
                              未転送（必要に応じて手動でGmailへ控えを送信できます）
                            </span>
                          )}
                        </div>

                        {(currentDetailEmail.backupStatus === 'failed' ||
                          !currentDetailEmail.backupStatus ||
                          currentDetailEmail.backupStatus === 'pending') && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleRetryBackup(currentDetailEmail.id)}
                              disabled={retryingBackupId === currentDetailEmail.id || !resendConfigured}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 ${
                                currentDetailEmail.backupStatus === 'failed'
                                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                  : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-700'
                              }`}
                              title="この受信メールの控えをGmailへ送信します"
                            >
                              {retryingBackupId === currentDetailEmail.id ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {currentDetailEmail.backupStatus === 'failed'
                                  ? '控えを再送する'
                                  : 'Gmailへ控えを送る'}
                              </span>
                            </button>
                            {!resendConfigured && (
                              <span className="text-[11px] text-amber-700">メール送信設定が未完了のため送信できません</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Body Content */}
                  {selectedFeedItem.channel === 'email' ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700">受信メール本文</span>
                        {hasRichEmailHtml(
                          currentDetailEmail?.resolvedHtmlBody || currentDetailEmail?.htmlBody || '',
                        ) && (
                          <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-[11px] font-semibold">
                            <button
                              type="button"
                              onClick={() => setEmailBodyMode('html')}
                              className={`px-2.5 py-1 cursor-pointer ${
                                emailBodyMode === 'html' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'
                              }`}
                            >
                              HTML表示
                            </button>
                            <button
                              type="button"
                              onClick={() => setEmailBodyMode('text')}
                              className={`px-2.5 py-1 cursor-pointer ${
                                emailBodyMode === 'text' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'
                              }`}
                            >
                              テキスト表示
                            </button>
                          </div>
                        )}
                      </div>

                      {detailLoading ? (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-400">
                          本文を読み込み中...
                        </div>
                      ) : emailBodyMode === 'html' &&
                        hasRichEmailHtml(
                          currentDetailEmail?.resolvedHtmlBody || currentDetailEmail?.htmlBody || '',
                        ) ? (
                        <iframe
                          title="Ashista Email Body"
                          sandbox="allow-popups allow-popups-to-escape-sandbox"
                          srcDoc={buildInboundEmailSrcDoc(
                            currentDetailEmail?.resolvedHtmlBody || currentDetailEmail?.htmlBody || '',
                          )}
                          className="w-full min-h-[260px] rounded-lg border border-slate-200 bg-white"
                        />
                      ) : (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[320px] overflow-y-auto">
                          <LinkifiedText text={currentDetailEmail?.textBody || '（本文テキストはありません）'} />
                        </div>
                      )}

                      {currentDetailEmail?.attachments && currentDetailEmail.attachments.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                            <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                            <span>添付ファイル（{currentDetailEmail.attachments.length}件）</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {currentDetailEmail.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => void handleDownloadAttachment(currentDetailEmail.id, att)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-slate-500" />
                                <span>{att.filename || 'attachment'}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="text-xs font-bold text-slate-700">HPフォーム送信内容</div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                          <LinkifiedText text={selectedFeedItem.inquiry.message} />
                        </div>
                      </div>

                      {selectedFeedItem.inquiry.replyHistory && selectedFeedItem.inquiry.replyHistory.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-bold text-slate-700">
                            送信済み返信履歴（{selectedFeedItem.inquiry.replyHistory.length}件）
                          </div>
                          <div className="space-y-2 max-h-48 overflow-y-auto">
                            {selectedFeedItem.inquiry.replyHistory.map((hist) => (
                              <div
                                key={hist.id}
                                className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs space-y-1"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-900">
                                  <span className="font-bold">{hist.subject}</span>
                                  <span className="tabular-nums text-emerald-700">
                                    {formatDateTimeShort(hist.sentAt)} → {hist.toEmail}
                                  </span>
                                </div>
                                <div className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                                  {hist.body}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Internal Memo */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700">対応メモ（社内共有）</div>
                    <textarea
                      rows={2}
                      value={editMemo}
                      onChange={(e) => setEditMemo(e.target.value)}
                      placeholder="引き継ぎメモ・折り返し架電内容・担当者メモ"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                    />
                  </div>

                  {/* Reply Composer: Strictly hidden on HP問い合わせ tab to match tab scope and prevent accidental email sends */}
                  {subTab !== 'inquiry' ? (
                  <div className="pt-4 border-t border-slate-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        返信作成（下書き → 承認 → 送信）
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-500">定型文:</span>
                        {(
                          [
                            ['care_manager', 'ケアマネ'],
                            ['recruit', 'メンバー応募'],
                            ['schedule', '日程調整'],
                            ['contact', '一般回答'],
                          ] as const
                        ).map(([tplKey, tplLabel]) => (
                          <button
                            key={tplKey}
                            type="button"
                            onClick={() => {
                              const recipientName =
                                selectedFeedItem.channel === 'inquiry'
                                  ? selectedFeedItem.inquiry.name
                                  : selectedFeedItem.email.fromEmail.split('@')[0];
                              const tpl = buildAshistaReplyTemplate(
                                tplKey,
                                recipientName,
                                selectedFeedItem.channel === 'email' ? selectedFeedItem.email.subject : undefined,
                              );
                              setReplySubject(tpl.subject);
                              setReplyBody(tpl.body);
                            }}
                            className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                          >
                            {tplLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    {selectedFeedItem.channel === 'inquiry' && !selectedFeedItem.inquiry.email ? (
                      <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600">
                        メールアドレスが未入力のため、お電話（{selectedFeedItem.inquiry.phone}）にてご連絡ください。
                      </div>
                    ) : (
                      <>
                        <input
                          type="text"
                          value={replySubject}
                          onChange={(e) => setReplySubject(e.target.value)}
                          placeholder="返信件名"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-orange-500"
                        />
                        <textarea
                          rows={6}
                          value={replyBody}
                          onChange={(e) => setReplyBody(e.target.value)}
                          placeholder="返信本文"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:border-orange-500"
                        />
                        <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-600 space-y-1">
                          <div className="font-bold text-slate-700 flex items-center justify-between gap-2">
                            <span>自動挿入されるアシスタ統一署名（{connectedAddress}）</span>
                            <span className="text-[10px] font-semibold text-emerald-700">
                              {replySignaturePreview.shouldIncludeSignature ? '送信時に末尾へ自動付与' : '本文内の署名と統一済み'}
                            </span>
                          </div>
                          <div className="border-t border-slate-200 pt-1.5 leading-relaxed">
                            <div className="font-bold text-slate-900">{ASHISTA_SIGNATURE_PROFILE.businessLine}</div>
                            <div>{ASHISTA_SIGNATURE_PROFILE.postalCode} {ASHISTA_SIGNATURE_PROFILE.address}</div>
                            <div>TEL: {ASHISTA_SIGNATURE_PROFILE.phone}（{ASHISTA_SIGNATURE_PROFILE.hours}）</div>
                            <div>HP: {ASHISTA_SIGNATURE_PROFILE.website}</div>
                            <div>Mail: {connectedAddress}</div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500">
                            送信元: {connectedAddress}（毎回自動で署名付与）
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleReplyWorkflow('draft')}
                              disabled={replySubmitting}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>下書き保存</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReplyWorkflow('awaiting_approval')}
                              disabled={replySubmitting}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Clock className="w-3.5 h-3.5 text-amber-600" />
                              <span>承認申請</span>
                            </button>
                            {selectedFeedItem.channel === 'inquiry' && (
                              <button
                                type="button"
                                onClick={() => void handleDirectInquiryReply()}
                                disabled={replySubmitting || !resendConfigured}
                                title={!resendConfigured ? 'メール送信設定が未完了のため送信できません' : undefined}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                              >
                                <Send className="w-3.5 h-3.5 text-orange-600" />
                                <span>メール即送信</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleReplyWorkflow('approve_and_send')}
                              disabled={replySubmitting || !resendConfigured}
                              title={!resendConfigured ? 'メール送信設定が未完了のため送信できません' : undefined}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>{replySubmitting ? '処理中...' : '承認して送信'}</span>
                            </button>
                          </div>
                          {!resendConfigured && (
                            <p className="w-full text-right text-[11px] text-amber-700">
                              ※ メール送信設定が未完了のため、下書き保存と承認申請のみ利用できます。
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                  ) : (
                    <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                      メールで返信を作成・送信する場合は「直接メール」または「すべて」タブから操作してください。
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Compose New Email */}
      {isComposeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-xl w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">新規メール作成（アシスタ専用）</h2>
                <p className="text-[11px] text-slate-500">From: {connectedAddress}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsComposeOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">宛先名（任意）</label>
                <input
                  type="text"
                  value={composeName}
                  onChange={(e) => setComposeName(e.target.value)}
                  placeholder="山田 太郎"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">宛先メールアドレス（必須）</label>
                <input
                  type="email"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="client@example.jp"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-slate-700 mb-1">件名</label>
              <input
                type="text"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="【アシスタ大垣】ご案内"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-slate-700 mb-1">本文</label>
              <textarea
                rows={6}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="送信内容を入力してください"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 leading-relaxed"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-600 space-y-1">
              <div className="font-bold text-slate-700 flex items-center justify-between gap-2">
                <span>送信時に自動挿入される統一署名</span>
                <span className="text-[10px] font-semibold text-emerald-700">末尾へ自動付与</span>
              </div>
              <div className="border-t border-slate-200 pt-1.5 leading-relaxed">
                <div className="font-bold text-slate-900">{ASHISTA_SIGNATURE_PROFILE.businessLine}</div>
                <div>{ASHISTA_SIGNATURE_PROFILE.postalCode} {ASHISTA_SIGNATURE_PROFILE.address}</div>
                <div>TEL: {ASHISTA_SIGNATURE_PROFILE.phone}（{ASHISTA_SIGNATURE_PROFILE.hours}）</div>
                <div>HP: {ASHISTA_SIGNATURE_PROFILE.website}</div>
                <div>Mail: {connectedAddress}</div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => void handleCreateDirectCompose('draft')}
                disabled={composeSubmitting}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                下書き保存
              </button>
              <button
                type="button"
                onClick={() => void handleCreateDirectCompose('awaiting_approval')}
                disabled={composeSubmitting}
                className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold cursor-pointer"
              >
                承認申請へ送る
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Connection Diagnostics, Env Requirements & Ashista Blocklist */}
      {isSettingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full p-5 space-y-5 shadow-xl max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  受信・転送・受信拒否設定（{connectedAddress}）
                </h2>
                <p className="text-[11px] text-slate-500">アシスタ大垣専用のメール設定・控え転送・受信拒否リストを管理します</p>
              </div>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Gmail控え自動転送（設定モーダル内へ格納） */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none font-bold text-slate-900">
                  <input
                    type="checkbox"
                    checked={backupEnabled}
                    onChange={(e) => setBackupEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 accent-orange-600 cursor-pointer"
                  />
                  <span>Gmail控え自動転送（アシスタ分）</span>
                </label>
                {isBackupDirty && (
                  <span className="text-[11px] font-bold text-amber-700">未保存の変更があります</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={backupAddress}
                  onChange={(e) => setBackupAddress(e.target.value)}
                  placeholder="asistaogaki@gmail.com"
                  maxLength={254}
                  disabled={!backupEnabled}
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:border-orange-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => void handleTestBackupForward()}
                  disabled={testingBackup || !resendConfigured}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {testingBackup ? '送信中...' : 'テスト送信'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveBackupSettings()}
                  disabled={savingBackup}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingBackup ? '保存中...' : '控え設定を保存'}</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                送信元「アシスタ大垣 &lt;{connectedAddress}&gt;」・件名「【アシスタ控え】＋元件名」で指定のGmailへ控えを送信します。
              </p>
            </div>

            <details className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
              <summary className="cursor-pointer text-xs font-bold text-slate-800 select-none">
                接続診断・技術設定（詳細）
              </summary>
              <div className="mt-3 space-y-4">
                {diagnostics && (
                  <div className="space-y-4">
                    {/* Connection Diagnostic Card */}
                    <div className={`rounded-xl border p-3.5 text-xs space-y-2 ${connectionTone}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold flex items-center gap-1.5">
                          {diagnostics.connectionStatus === 'connected' ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : (
                            <WifiOff className="w-4 h-4" />
                          )}
                          <span>現在の接続状態：{diagnostics.statusLabel}</span>
                        </div>
                        <span className="text-[11px] font-semibold tabular-nums">
                          外部実メール受信数: {diagnostics.externalInboundCount}件
                        </span>
                      </div>
                      <div className="text-[11px] leading-relaxed">
                        ドメイン <strong>{diagnostics.domain}</strong> のMXレコード：
                        {diagnostics.mxRecords.length > 0
                          ? diagnostics.mxRecords.map((r) => `${r.exchange} (優先度 ${r.priority})`).join(', ')
                          : diagnostics.mxLookupError || '取得できませんでした'}
                      </div>
                      {diagnostics.issues.length > 0 && (
                        <ul className="list-disc pl-5 space-y-1 text-[11px]">
                          {diagnostics.issues.map((issue, idx) => (
                            <li key={idx}>{issue}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Required Environment Variables */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-900">サーバー設定項目一覧</div>
                      <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs bg-white">
                        {diagnostics.envRequirements.map((envItem) => (
                          <div key={envItem.key} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <code className="font-mono font-bold text-slate-900">{envItem.key}</code>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    envItem.required ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {envItem.required ? '必須' : '推奨 / 任意'}
                                </span>
                                <span className="text-[11px] text-slate-500">例: {envItem.exampleValue}</span>
                              </div>
                              <div className="text-[11px] text-slate-600">{envItem.purpose}</div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${
                                envItem.configured
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {envItem.configured ? '設定済' : '未設定'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Auto Receive URL & Setup Steps */}
                    <div className="rounded-lg bg-white border border-slate-200 p-3.5 text-xs space-y-2.5">
                      <div className="font-bold text-slate-900">メール連携 / 転送設定手順</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-600 font-semibold">自動受信URL:</span>
                        <code className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-900 break-all">
                          {diagnostics.webhookUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyWebhookUrl()}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedWebhook ? 'コピー済' : 'コピー'}</span>
                        </button>
                      </div>
                      <ol className="space-y-1 text-[11px] text-slate-700 leading-relaxed">
                        {diagnostics.setupSteps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  </div>
                )}

                <div className="rounded-lg bg-white border border-slate-200 p-3.5 text-xs text-slate-700 space-y-1 leading-relaxed">
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-orange-600" />
                    <span>専用アドレス分離設定</span>
                  </div>
                  <p>
                    宛先または転送ヘッダーに <code className="px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 font-mono">{connectedAddress}</code> を含むメールは同期時に自動分離され、アシスタ受信箱にのみ格納されます。
                  </p>
                </div>
              </div>
            </details>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-slate-800">受信拒否ルールを追加</div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                <select
                  value={newBlockType}
                  onChange={(e) => setNewBlockType(e.target.value === 'domain' ? 'domain' : 'exact')}
                  className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                >
                  <option value="exact">アドレス完全一致</option>
                  <option value="domain">ドメイン全体</option>
                </select>
                <input
                  type="text"
                  value={newBlockPattern}
                  onChange={(e) => setNewBlockPattern(e.target.value)}
                  placeholder={newBlockType === 'domain' ? 'spam-domain.example' : 'spam@example.jp'}
                  className="sm:col-span-4 rounded-lg border border-slate-300 px-3 py-2"
                />
                <input
                  type="text"
                  value={newBlockReason}
                  onChange={(e) => setNewBlockReason(e.target.value)}
                  placeholder="理由（任意）"
                  className="sm:col-span-3 rounded-lg border border-slate-300 px-3 py-2"
                />
                <button
                  type="button"
                  onClick={() => void handleAddBlocklist(newBlockPattern, newBlockType, newBlockReason)}
                  className="sm:col-span-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2 px-3 cursor-pointer"
                >
                  追加
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {blocklistRules.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-400">受信拒否ルールはありません</div>
              ) : (
                blocklistRules.map((rule) => (
                  <div key={rule.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-slate-900">{rule.pattern}</span>
                      <span className="ml-2 text-[11px] text-slate-500">
                        ({rule.matchType === 'domain' ? 'ドメイン' : '完全一致'})
                      </span>
                      {rule.reason && <span className="ml-2 text-[11px] text-slate-500">· {rule.reason}</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBlockRule(rule.id)}
                      className="text-rose-600 hover:underline text-[11px] font-semibold cursor-pointer"
                    >
                      解除
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
