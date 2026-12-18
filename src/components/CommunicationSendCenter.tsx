import React, { Suspense, useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  getSalesEmailTemplate,
  resolveOneShotOutreachDraft,
  resolveMonitorOutreachDraft,
  ONE_SHOT_SCENARIO_ID,
  MONITOR_ONE_SHOT_SCENARIO_ID,
  type CustomOneShotConfig,
} from '../utils/salesOutreachTemplates';
import { EmailHtmlPreviewCard } from './common/EmailHtmlPreviewCard';
import { Eye, Save, Send, Users, SendHorizonal, FileText, Library, Mail, MessageSquare, Paperclip, CheckCircle2, X, Inbox, ArrowLeft, AlertTriangle, Maximize2, Minimize2, Eraser, ChevronDown, ChevronUp, Settings2, Filter, Search } from 'lucide-react';
import { getSupabase, getSessionUserFast } from '../lib/supabaseClient';
import { LineMessagePreview } from './LineMessagePreview';
import { renderPlaceholders } from '../utils/placeholders';
import { PlaceholderAssist } from './common/PlaceholderAssist';
import { MarketingBroadcastView } from './marketing/MarketingBroadcastView';
import { CommunicationTemplateLibraryView } from './marketing/CommunicationTemplateLibraryView';
import { CommunicationOutboxHistoryView } from './marketing/CommunicationOutboxHistoryView';
import { DocumentPreviewModal } from './common/DocumentPreviewModal';
import { EmailAttachmentsPicker } from './common/EmailAttachmentsPicker';
import { insertOutboxRowsWithAttachmentFallback } from '../services/outboundEmailAttachmentService';
import { formatAttachmentSize, type OutboundEmailAttachmentMeta } from '../utils/outboundEmailAttachments';
import {
  buildEntityFilterOptions,
  matchesEntityFilter,
} from '../utils/entityFilter';
import {
  buildDirectContactInsertPayload,
  findContactByEmail,
  isValidDirectEmail,
  normalizeDirectEmail,
  resolveDirectContactPreview,
} from '../utils/directEmailRecipient';
import { readUrlSubTab, writeUrlSubTab } from '../utils/workspaceRoutePersistence';

const LazySalesOperationsWorkspace = React.lazy(() =>
  import('./SalesOperationsWorkspace').then((m) => ({ default: m.SalesOperationsWorkspace })),
);

type Kind = 'document' | 'form' | 'diagnosis' | 'deal' | 'customer_meeting' | 'announcement' | 'sales_outreach' | 'freeform';
type Channel = 'email' | 'line' | 'both';
type DeliveryChannel = 'email' | 'line';
type DocumentType = 'estimate' | 'invoice' | 'contract' | 'proposal' | 'diagnosis_report' | 'monthly_report' | 'other';
type DocumentDeliveryFormat = 'web_link' | 'pdf_attachment';
type Contact = { id: string; full_name: string; email?: string | null; line_user_id?: string | null; company_id?: string | null };

type Props = {
  initialKind?: Kind;
  initialCompanyId?: string;
  initialDocumentId?: string;
  initialFormId?: string;
  initialDealId?: string;
  initialContactId?: string;
  initialRecipientEmail?: string;
  initialMode?: 'send' | 'broadcast' | 'templates' | 'history' | 'segments';
  initialBroadcastChannel?: 'email' | 'line';
  initialChannel?: Channel;
  initialSubject?: string;
  initialBody?: string;
  variant?: 'page' | 'drawer';
  onClose?: () => void;
  onSent?: (result: { ok: boolean; summary: string }) => void;
  onDraftChange?: (isDirty: boolean) => void;
  originTab?: string;
  originTabLabel?: string;
  onReturnToOrigin?: () => void;
  onNavigateTab?: (tab: string) => void;
};

const labels: Record<Kind, string> = {
  document: '重要書類の送信（提案書・見積・契約・請求・月次報告）',
  form: 'フォーム案内',
  diagnosis: '診断案内',
  deal: '商談日程案内',
  customer_meeting: '顧客面談日程案内',
  sales_outreach: '新規営業メール（一発提案／ステップ初回）',
  announcement: 'その他の案内',
  freeform: '自由作成（白紙から入力）',
};

const DEFAULT_TIMEREX_URL = 'https://timerex.net/s/mstcorp/c3dd3eea';

const documentCategory = (doc: any): DocumentType => {
  if (!doc || typeof doc !== 'object') return 'other';
  const docType = String(doc.document_type || '');
  const title = String(doc.title || '');
  if ((docType === 'proposal' || docType === 'other') && /見積/.test(title)) return 'estimate';
  if ((docType === 'diagnosis_report' || docType === 'report' || docType === 'proposal' || docType === 'other') && /月次|月報/.test(title)) return 'monthly_report';
  if (docType === 'report' || ((docType === 'proposal' || docType === 'other') && /診断レポート/.test(title))) return 'diagnosis_report';
  return (['diagnosis_report', 'proposal', 'estimate', 'contract', 'invoice', 'monthly_report'].includes(docType) ? docType : 'other') as DocumentType;
};

const documentOrder: Record<string, number> = {
  diagnosis_report: 0,
  proposal: 1,
  estimate: 2,
  contract: 3,
  invoice: 4,
  monthly_report: 5,
  other: 6,
};

const seed = [
  {
    category: 'document',
    channel: 'email',
    subject: '【書類送付】{書類名}｜{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n書類「{書類名}」をお送りいたします。メール本文内の書類内容、または下記のWeb確認ページ・PDFダウンロードURLよりご確認ください。\n\n書類名：{書類名}\nWeb確認・お申し込みURL：{書類URL}\nPDFダウンロードURL：{PDFダウンロードURL}\n\nご不明点やご質問がございましたら、本メールにご返信ください。',
  },
  {
    category: 'document',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n書類「{書類名}」をご確認ください。\n{書類URL}',
  },
  {
    category: 'form',
    channel: 'email',
    subject: '【ご回答のお願い】{フォーム名}｜{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n「{フォーム名}」へのご回答をお願いいたします。下記URLからご利用いただけます。\n{案内URL}\n\nご不明点は本メールにご返信ください。',
  },
  {
    category: 'form',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n「{フォーム名}」へのご回答をお願いいたします。\n{案内URL}',
  },
  {
    category: 'diagnosis',
    channel: 'email',
    subject: '【診断のご案内】{フォーム名}｜{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n「{フォーム名}」をご案内いたします。下記URLから診断を開始してください。\n{案内URL}\n\nご不明点は本メールにご返信ください。',
  },
  {
    category: 'diagnosis',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n「{フォーム名}」をご案内いたします。こちらからご利用ください。\n{案内URL}',
  },
  {
    category: 'deal',
    channel: 'email',
    subject: '【商談日程のご案内】{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n商談の日程調整についてご案内いたします。下記予約ページから、ご都合のよい日時をお選びください。\n{案内URL}\n\n予約確定後、Googleカレンダーに予定が登録され、{ビデオツール名}の情報が案内されます。\nご不明点は本メールにご返信ください。',
  },
  {
    category: 'deal',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n商談の日程はこちらからお選びください。\n{案内URL}\n予約確定後、Googleカレンダーと{ビデオツール名}の情報が案内されます。',
  },
  {
    category: 'customer_meeting',
    channel: 'email',
    subject: '【顧客面談の日程調整】{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n次回のお打ち合わせ日程をご案内いたします。下記予約ページから、ご都合のよい日時をお選びください。\n{案内URL}\n\n予約確定後、Googleカレンダーに予定が登録され、{ビデオツール名}の情報が案内されます。\nご不明点は本メールにご返信ください。',
  },
  {
    category: 'customer_meeting',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n次回のお打ち合わせ日程はこちらからご選択ください。\n{案内URL}',
  },
  {
    category: 'announcement',
    channel: 'email',
    subject: '【ご案内】{会社名} 様',
    body_text: '{お名前} 様\n\nお世話になっております。有限会社MSTです。\n\n{案内URL}\n\nご不明点は本メールにご返信ください。',
  },
  {
    category: 'announcement',
    channel: 'line',
    subject: '',
    body_text: '{お名前} 様\n{案内URL}',
  },
  {
    category: 'freeform',
    channel: 'email',
    subject: '',
    body_text: '',
  },
  {
    category: 'freeform',
    channel: 'line',
    subject: '',
    body_text: '',
  },
];

const documentMessage = (type: string | undefined, channel: DeliveryChannel, deliveryFormat: DocumentDeliveryFormat = 'web_link') => {
  const hi = '{お名前} 様';
  const intro = 'お世話になっております。有限会社MSTです。';
  const isReceiptOnly = type === 'invoice' || type === 'monthly_report';
  const details = isReceiptOnly
    ? '書類名：{書類名}\nWeb確認・受領連絡URL：{書類URL}\nPDFダウンロードURL：{PDFダウンロードURL}'
    : '書類名：{書類名}\nWeb確認・お申し込みURL：{書類URL}\nPDFダウンロードURL：{PDFダウンロードURL}';
  const attachDesc = (label: string) =>
    deliveryFormat === 'pdf_attachment'
      ? `${label}（PDF）を添付いたしましたので、ご確認のほどよろしくお願い申し上げます。\n下記Web確認ページからも${isReceiptOnly ? '内容の確認・受領連絡' : '内容の確認・お申し込み'}が可能です。`
      : `${label}をお送りいたします。本メール末尾の書面プレビュー、または下記のWeb確認ページ・PDFダウンロードURLよりご確認ください。`;
  const messages: Record<string, { subject: string; body: string; line: string }> = {
    proposal: {
      subject: '【ご提案書の送付】{書類名}｜{会社名} 様',
      body: hi + '\n\n' + intro + '\n\n' + attachDesc('診断結果・ご提案書') + '\n\n' + details,
      line: hi + '\n診断結果・ご提案書をお送りします。下記より内容をご確認ください。\n{書類名}\n{書類URL}',
    },
    diagnosis_report: {
      subject: '【診断レポート兼ご提案書のご送付】{書類名}｜{会社名} 様',
      body: hi + '\n\n' + intro + '\n\n' + attachDesc('診断レポート兼ご提案書') + '\n\n' + details,
      line: hi + '\n診断レポート兼ご提案書をお送りします。結果と今後の進め方をご確認ください。\n{書類名}\n{書類URL}',
    },
    contract: {
      subject: '【契約内容のご確認・同意のお願い】{書類名}｜{会社名} 様',
      body:
        hi +
        '\n\n' +
        intro +
        '\n\n' +
        attachDesc('業務委託基本契約書') +
        '\n\n' +
        details +
        '\n\n' +
        '━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
        '■ Webお申し込み・またはメール返信による契約合意\n' +
        '━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
        'Web確認ページ内の「この内容で申し込む」ボタンからお手続きいただくか、契約締結の権限をお持ちの方より本メールへそのままご返信をお願いいたします。\n\n' +
        '【メール返信いただく場合の文面】\n' +
        '「{会社名}を代表して、契約書『{書類名}』の内容を確認し、有限会社MSTとの契約締結に同意します。\n' +
        '氏名：［氏名］\n' +
        '役職：［役職］」\n\n' +
        '※内容に修正希望がある場合は、同意文ではなく修正箇所をご返信ください。\n' +
        '※確認後、契約状態を締結済みに更新し契約記録として保存します。\n\n' +
        'ご確認のほど、何卒よろしくお願い申し上げます。',
      line: hi + '\n契約書をお送りします。内容をご確認のうえ、Web申込ボタンまたは契約権限をお持ちの方からのメール返信にてご承諾ください。\n{書類名}\n{書類URL}',
    },
    estimate: {
      subject: '【お見積書の送付】{書類名}｜{会社名} 様',
      body: hi + '\n\n' + intro + '\n\n' + attachDesc('お見積書') + '\n\n' + details,
      line: hi + '\nお見積書をお送りします。金額・有効期限・内容をご確認ください。\n{書類名}\n{書類URL}',
    },
    invoice: {
      subject: '【請求書のご送付】{書類名}｜{会社名} 様',
      body: hi + '\n\n' + intro + '\n\n' + attachDesc('請求書') + '\n\n' + details,
      line: hi + '\n請求書をお送りします。金額・お支払期日・振込先をご確認のうえ、Web確認ページより受領連絡をお願いいたします。\n{書類名}\n{書類URL}',
    },
    monthly_report: {
      subject: '【月次報告書のご送付】{書類名}｜{会社名} 様',
      body: hi + '\n\n' + intro + '\n\n' + attachDesc('月次報告書') + '\n\n' + details,
      line: hi + '\n月次報告書をお送りします。内容をご確認のうえ、Web確認ページより受領連絡をお願いいたします。\n{書類名}\n{書類URL}',
    },
  };
  const message = messages[type || ''] || {
    subject: '【書類のご送付】{書類名}｜{会社名} 様',
    body: hi + '\n\n' + intro + '\n\n' + attachDesc('書類') + '\n\n' + details,
    line: hi + '\n書類をお送りします。内容をご確認ください。\n{書類名}\n{書類URL}',
  };
  return channel === 'email' ? { category: 'document', channel, subject: message.subject, body_text: message.body } : { category: 'document', channel, subject: '', body_text: message.line };
};

const isStaleLegacyDocumentTemplate = (row: any, deliveryFormat: DocumentDeliveryFormat = 'web_link'): boolean => {
  if (!row || typeof row !== 'object') return false;
  const text = `${String(row.subject || '')}\n${String(row.body_text || '')}`;
  if (/下記リンクよりWeb上でも|添付のHTML書類ファイル|HTML書類（\.html）/.test(text)) return true;
  if (deliveryFormat !== 'pdf_attachment' && /PDFを添付いたしました|同じPDFファイルをご確認いただけます|PDF確認URL：/.test(text)) {
    return true;
  }
  return false;
};

const contractReplySection = '【メール返信による契約合意】\n契約内容に同意いただける場合は、契約締結の権限をお持ちの方から、このメールへの返信で次の文面をお送りください。\n\n「{会社名}を代表して、契約書『{書類名}』の内容を確認し、有限会社MSTとの契約締結に同意します。氏名：［氏名］　役職：［役職］」\n\n内容に修正希望がある場合は、同意文ではなく修正箇所をご返信ください。返信を確認後、契約状態を締結済みに更新します。ご返信いただいたメールと契約書は契約記録として保存してください。';
const ensureContractReplySection = (body: string) =>
  body.includes('契約締結に同意します') || body.includes('メール返信による契約合意')
    ? body
    : body.trimEnd() + '\n\n' + contractReplySection;
const fill = (s: string, v: Record<string, string>) => renderPlaceholders(s, v);
const htmlToText = (html: string) => {
  const withBreaks = html.replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n').replace(/<\/td>/gi, '  ');
  return new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent?.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() || '';
};

export const CommunicationSendCenter: React.FC<Props> = ({
  initialKind = 'announcement',
  initialCompanyId,
  initialDocumentId,
  initialFormId,
  initialDealId,
  initialContactId,
  initialRecipientEmail,
  initialMode,
  initialBroadcastChannel = 'email',
  initialChannel,
  initialSubject,
  initialBody,
  variant = 'page',
  onClose,
  onSent,
  onDraftChange,
  originTab,
  originTabLabel,
  onReturnToOrigin,
  onNavigateTab,
}) => {
  const defaultMode =
    initialMode ??
    (variant === 'page'
      ? readUrlSubTab<'send' | 'broadcast' | 'segments' | 'templates' | 'history'>(
          'sendTab',
          ['send', 'broadcast', 'segments', 'templates', 'history'] as const,
          'history',
        )
      : 'send');
  const [screen, setScreen] = useState<'send' | 'broadcast' | 'segments' | 'templates' | 'history'>(defaultMode);
  useEffect(() => {
    if (initialMode) {
      setScreen(initialMode);
    }
  }, [initialMode]);
  useEffect(() => {
    if (variant === 'page') {
      writeUrlSubTab('sendTab', screen);
    }
  }, [screen, variant]);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [channel, setChannel] = useState<Channel>(initialChannel || 'email');
  const [templateChannel, setTemplateChannel] = useState<DeliveryChannel>(initialChannel === 'line' ? 'line' : 'email');
  const [documentType, setDocumentType] = useState<DocumentType>('estimate');
  const [documentDeliveryFormat, setDocumentDeliveryFormat] = useState<DocumentDeliveryFormat>('web_link');
  const [previewDocModal, setPreviewDocModal] = useState<any | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [forms, setForms] = useState<any[]>([]);
  const [bookingUrl, setBookingUrl] = useState('');
  const [videoTool, setVideoTool] = useState<'google_meet' | 'zoom'>(() => {
    try {
      const saved = localStorage.getItem('mst_video_tool');
      if (saved === 'zoom' || saved === 'google_meet') return saved;
    } catch {}
    return 'google_meet';
  });
  const [companies, setCompanies] = useState<Record<string, string>>({});
  const [companyIndustries, setCompanyIndustries] = useState<Record<string, string>>({});
  const [salesStep, setSalesStep] = useState<number>(0);
  // 第1通を手動で送ったあと、第2〜5通を自動で予約するか（初期はOFF。送るたびにOFFへ戻す）
  const [autoFollowups, setAutoFollowups] = useState(false);
  const [contactId, setContactId] = useState(initialContactId || '');
  const [recipientInputMode, setRecipientInputMode] = useState<'select' | 'direct'>('select');
  const [directEmail, setDirectEmail] = useState('');
  const [directName, setDirectName] = useState('');
  const [unregisteredEmailWarning, setUnregisteredEmailWarning] = useState<string | null>(null);
  const userInteractedContactRef = useRef(false);
  const userInteractedDocumentRef = useRef(false);
  const [docId, setDocId] = useState(initialDocumentId || '');
  const [formId, setFormId] = useState(initialFormId || '');
  const [url, setUrl] = useState(() => (initialKind === 'deal' || initialKind === 'customer_meeting' ? DEFAULT_TIMEREX_URL : ''));
  const [subject, setSubject] = useState(initialSubject || '');
  const [body, setBody] = useState(initialBody || '');
  const hasCustomInitialContentRef = useRef(Boolean(initialSubject || initialBody));
  const [templates, setTemplates] = useState<any[]>(seed);
  const [emailTemplates, setEmailTemplates] = useState<any[]>([]);
  const [lineTemplates, setLineTemplates] = useState<any[]>([]);
  const [selectedEmailTemplateId, setSelectedEmailTemplateId] = useState('');
  const [selectedLineTemplateId, setSelectedLineTemplateId] = useState('');
  const [basis, setBasis] = useState('顧客からの依頼・業務連絡');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [templateDocumentType, setTemplateDocumentType] = useState<DocumentType>('contract');
  const [senderSettings, setSenderSettings] = useState<{ fromName: string; fromEmail: string; replyTo: string }>({
    fromName: '有限会社MST｜経営・業務改善支援',
    fromEmail: 'contact@mstcorp.info',
    replyTo: 'contact@mstcorp.info',
  });
  const [savingSenderSettings, setSavingSenderSettings] = useState(false);
  const [customOneShotConfig, setCustomOneShotConfig] = useState<CustomOneShotConfig | null>(null);
  const [customMonitorOneShotConfig, setCustomMonitorOneShotConfig] = useState<CustomOneShotConfig | null>(null);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [showDrawerSettings, setShowDrawerSettings] = useState(false);
  const [recipientEntityFilter, setRecipientEntityFilter] = useState('all');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [attachments, setAttachments] = useState<OutboundEmailAttachmentMeta[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);

  useEffect(() => {
    if (!isComposerExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') {
          e.stopImmediatePropagation();
        }
        setIsComposerExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isComposerExpanded]);

  const db = getSupabase();
  const contact = contacts.find((x) => x.id === contactId);
  const isDirectEmailMode = recipientInputMode === 'direct' && channel === 'email';
  const directEmailTrimmed = directEmail.trim();
  const isDirectEmailValid = isValidDirectEmail(directEmailTrimmed);
  const directPreviewResolution = resolveDirectContactPreview({
    contacts,
    email: directEmailTrimmed,
    recipientName: directName,
    companyId: initialCompanyId || null,
  });
  const matchedDirectContact =
    isDirectEmailMode && directEmailTrimmed && directPreviewResolution.isExisting
      ? (directPreviewResolution.contact as Contact)
      : undefined;
  const effectiveContact: Contact | undefined = isDirectEmailMode
    ? directEmailTrimmed
      ? (directPreviewResolution.contact as Contact)
      : undefined
    : contact;
  const doc = docs.find((x) => x.id === docId);
  const form = forms.find((x) => x.id === formId);

  const recipientEntityOptions = React.useMemo(
    () =>
      buildEntityFilterOptions(
        contacts.map((x) => ({
          companyName: x.company_id ? companies[x.company_id] || null : null,
          personName: x.full_name || null,
        })),
      ),
    [contacts, companies],
  );
  const filteredContacts = React.useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    return contacts.filter((x) => {
      if (x.id === contactId) return true;
      const compName = x.company_id ? companies[x.company_id] || null : null;
      if (!matchesEntityFilter(recipientEntityFilter, compName, x.full_name || null)) {
        return false;
      }
      if (q) {
        const name = (x.full_name || '').toLowerCase();
        const comp = (compName || '').toLowerCase();
        const email = (x.email || '').toLowerCase();
        if (!name.includes(q) && !comp.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  }, [contacts, contactId, recipientEntityFilter, recipientSearch, companies]);

  const activeDocumentType = screen === 'templates' ? templateDocumentType : doc ? documentCategory(doc) : 'other';
  const templateKeyFor = (deliveryChannel: DeliveryChannel) =>
    (kind === 'form' || kind === 'diagnosis') && form
      ? `${kind}_${form.id}_${deliveryChannel}`
      : kind === 'document' && screen === 'templates'
      ? `document_${templateDocumentType}_${deliveryChannel}`
      : kind === 'document' && doc
      ? `document_${doc.id}_${deliveryChannel}`
      : `${kind}_${deliveryChannel}`;

  const templateKey = templateKeyFor(templateChannel);
  const resolveTemplate = (deliveryChannel: DeliveryChannel) => {
    const key = templateKeyFor(deliveryChannel);
    const savedForItem = [...templates].reverse().find((x) => x.template_key === key && !isStaleLegacyDocumentTemplate(x, documentDeliveryFormat));
    if (savedForItem) return savedForItem;
    if (kind === 'document') {
      const savedByType = [...templates].reverse().find((x) => x.template_key === 'document_' + activeDocumentType + '_' + deliveryChannel && !isStaleLegacyDocumentTemplate(x, documentDeliveryFormat));
      if (savedByType) return savedByType;
      return documentMessage(activeDocumentType, deliveryChannel, documentDeliveryFormat);
    }
    return [...templates].reverse().find((x) => x.template_key === kind + '_' + deliveryChannel || (x.category === kind && x.channel === deliveryChannel)) || seed.find((x) => x.category === kind && x.channel === deliveryChannel);
  };

  const tmpl = resolveTemplate(templateChannel);
  const selectedEmailTemplate = emailTemplates.find((x) => x.id === selectedEmailTemplateId);
  const selectedLineTemplate = lineTemplates.find((x) => x.id === selectedLineTemplateId);

  const fillPayload = (value: any): any =>
    Array.isArray(value)
      ? value.map(fillPayload)
      : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'storagePaths').map(([key, item]) => [key, fillPayload(item)]))
      : typeof value === 'string'
      ? fill(value, vals)
      : value;

  const chooseEmailTemplate = (id: string) => {
    setSelectedEmailTemplateId(id);
    const item = emailTemplates.find((x) => x.id === id);
    if (item) {
      setSubject(item.subject || '');
      setBody(item.body_text || '');
    } else if (tmpl) {
      setSubject(tmpl.subject || '');
      setBody(tmpl.body_text || '');
    }
  };

  const chooseLineTemplate = (id: string) => {
    setSelectedLineTemplateId(id);
    const item = lineTemplates.find((x) => x.id === id);
    if (!item) return;
    const payload = item.payload || {};
    setBody(item.reply_type === 'text' ? String(payload.text || '') : '');
  };

  const handleKindChange = (newKind: Kind) => {
    setKind(newKind);
    if (newKind === 'deal' || newKind === 'customer_meeting') {
      if (!url || url === DEFAULT_TIMEREX_URL || (bookingUrl && url === bookingUrl)) {
        setUrl(bookingUrl || DEFAULT_TIMEREX_URL);
      }
    } else if ((kind === 'deal' || kind === 'customer_meeting') && (url === DEFAULT_TIMEREX_URL || (bookingUrl && url === bookingUrl))) {
      setUrl('');
    }
  };

  const buildLinkUrlForContact = (targetContact?: Partial<Contact>) =>
    (kind === 'form' || kind === 'diagnosis') && form
      ? window.location.origin +
        '/f/' +
        encodeURIComponent(form.public_slug) +
        (targetContact?.id
          ? `?cid=${encodeURIComponent(targetContact.id)}` +
            (targetContact.line_user_id ? `&luid=${encodeURIComponent(targetContact.line_user_id)}` : '')
          : '')
      : kind === 'deal' || kind === 'customer_meeting'
      ? url.trim() || bookingUrl || DEFAULT_TIMEREX_URL
      : url.trim();

  const currentLinkUrl = buildLinkUrlForContact(effectiveContact);

  const docViewUrl = doc ? window.location.origin + '/docs/' + encodeURIComponent(doc.id) : '';
  const safeCustomDocUrl = kind === 'document' && url.trim() && /\/(?:docs|apply|api\/public\/documents)\//.test(url.trim()) ? url.trim() : '';

  const buildValsForContact = (targetContact?: Partial<Contact>): Record<string, string> => {
    const linkUrlForTarget = buildLinkUrlForContact(targetContact);
    const contactName = targetContact?.full_name || 'ご担当者';
    const companyLabel = companies[targetContact?.company_id || ''] || '貴社';
    return {
      ビデオツール名: videoTool === 'zoom' ? 'Zoom' : 'Google Meet',
      video_tool_name: videoTool === 'zoom' ? 'Zoom' : 'Google Meet',
      お名前: contactName,
      会社名: companyLabel,
      フォーム名: form?.name || 'フォーム',
      書類名: doc?.title || '書類',
      書類URL: safeCustomDocUrl || docViewUrl,
      PDFダウンロードURL: doc ? window.location.origin + '/api/public/documents/' + encodeURIComponent(doc.id) + '/pdf?download=1' : '',
      書類本文: '',
      面談予約URL: bookingUrl || DEFAULT_TIMEREX_URL,
      案内URL: linkUrlForTarget,

      // 英語キー互換
      recipient_name: contactName,
      name: contactName,
      company_name: companyLabel,
      form_title: form?.name || 'フォーム',
      document_title: doc?.title || '書類',
      document_url: safeCustomDocUrl || docViewUrl,
      pdf_download_url: doc ? window.location.origin + '/api/public/documents/' + encodeURIComponent(doc.id) + '/pdf?download=1' : '',
      document_content: '',
      booking_url: bookingUrl || DEFAULT_TIMEREX_URL,
      link_url: linkUrlForTarget,
    };
  };

  const vals: Record<string, string> = buildValsForContact(effectiveContact);

  const selectedCompanyId = effectiveContact?.company_id || initialCompanyId;
  const availableDocs = docs
    .filter((x) => (!selectedCompanyId || x.company_id === selectedCompanyId || x.id === docId || x.id === initialDocumentId) && (documentCategory(x) === documentType || x.id === docId || x.id === initialDocumentId))
    .sort((a, b) => documentOrder[documentCategory(a)] - documentOrder[documentCategory(b)]);

  const handleDocumentTypeChange = (newType: DocumentType) => {
    setDocumentType(newType);
    const matchingDocs = docs.filter(
      (x) =>
        (!selectedCompanyId || x.company_id === selectedCompanyId) &&
        documentCategory(x) === newType
    );
    if (matchingDocs.length > 0) {
      if (!doc || documentCategory(doc) !== newType) {
        setDocId(matchingDocs[0].id);
      }
    } else {
      setDocId('');
    }
  };

  useEffect(() => {
    if (docId && docs.length > 0 && !availableDocs.some((x) => x.id === docId)) {
      setDocId('');
    }
  }, [docId, contact?.company_id, initialCompanyId, docs, documentType]);

  useEffect(() => {
    if (initialMode) {
      setScreen(initialMode);
    }
  }, [initialMode]);

  useEffect(() => {
    if (initialDocumentId) {
      setDocId(initialDocumentId);
      setKind('document');
      const targetDoc = docs.find((x) => x.id === initialDocumentId);
      if (targetDoc) {
        setDocumentType(documentCategory(targetDoc));
      }
    }
  }, [initialDocumentId, docs]);

  useEffect(() => {
    let ok = true;
    if (!db) return;
    Promise.all([
      db.from('contacts').select('id,full_name,email,line_user_id,company_id').order('full_name'),
      db.from('customer_documents').select('id,title,status,document_type,company_id,contact_id,body_html,created_at,updated_at').order('updated_at', { ascending: false }).order('created_at', { ascending: false }).limit(1000),
      db.from('communication_templates').select('*'),
      db.from('companies').select('id,company_name,industry'),
      db.from('diagnosis_forms').select('id,name,public_slug,form_type,status').eq('status', 'published').order('created_at', { ascending: false }),
      db.from('sales_workspace_settings').select('booking_page_url').maybeSingle(),
      db.from('email_send_settings').select('sender_name,sender_email,reply_to_email').maybeSingle(),
      db.from('line_auto_reply_templates').select('*').order('created_at', { ascending: false }),
      db.from('marketing_automation_scenarios').select('scenario_id,config'),
    ])
      .then(([c, d, t, co, f, settings, emailSettings, lineTemplateResult, scenarioResult]) => {
        if (!ok) return;
        if (c.error) throw c.error;
        if (d.error) throw d.error;
        if (f.error) throw f.error;
        if (settings.error) throw settings.error;
        if (emailSettings.error) throw emailSettings.error;
        setForms(f.data || []);
        const fetchedBookingUrl = settings.data?.booking_page_url || DEFAULT_TIMEREX_URL;
        setBookingUrl(settings.data?.booking_page_url || '');
        if ((kind === 'deal' || kind === 'customer_meeting') && (!url || url === DEFAULT_TIMEREX_URL)) {
          setUrl(fetchedBookingUrl);
        }
        try {
          const savedVt = localStorage.getItem('mst_video_tool');
          if (savedVt === 'zoom' || savedVt === 'google_meet') {
            setVideoTool(savedVt);
          }
        } catch {}
        setSenderSettings({
          fromName: emailSettings.data?.sender_name || '有限会社MST｜経営・業務改善支援',
          fromEmail: emailSettings.data?.sender_email || 'contact@mstcorp.info',
          replyTo: emailSettings.data?.reply_to_email || emailSettings.data?.sender_email || 'contact@mstcorp.info',
        });
        if (!co.error) {
          setCompanies(Object.fromEntries((co.data || []).map((x: any) => [x.id, x.company_name])));
          setCompanyIndustries(Object.fromEntries((co.data || []).map((x: any) => [x.id, x.industry || ''])));
        }
        const fetchedContacts = (c.data || []).filter((x: Contact) => !initialCompanyId || x.company_id === initialCompanyId);
        setContacts(fetchedContacts);
        const fetchedDocs = (d.data || []).filter((x: any) => !initialCompanyId || x.company_id === initialCompanyId || x.id === initialDocumentId);
        setDocs(fetchedDocs);
        if (initialFormId) setFormId(initialFormId);
        let resolvedContactId = initialContactId || '';
        if (initialContactId) {
          setContactId(initialContactId);
          setRecipientInputMode('select');
          setUnregisteredEmailWarning(null);
        } else if (initialRecipientEmail && !userInteractedContactRef.current) {
          const cleanEmail = normalizeDirectEmail(initialRecipientEmail);
          const matched = fetchedContacts.find((ct: Contact) => normalizeDirectEmail(ct.email) === cleanEmail);
          if (matched) {
            resolvedContactId = matched.id;
            setContactId(matched.id);
            setRecipientInputMode('select');
            setDirectEmail('');
            setUnregisteredEmailWarning(null);
          } else if (channel === 'email') {
            setRecipientInputMode('direct');
            setDirectEmail(initialRecipientEmail.trim());
            setUnregisteredEmailWarning(null);
          } else {
            setUnregisteredEmailWarning(initialRecipientEmail);
          }
        }
        if (initialDocumentId) {
          setDocId(initialDocumentId);
          setKind('document');
          const targetDoc = (d.data || []).find((x: any) => x.id === initialDocumentId);
          if (targetDoc) {
            setDocumentType(documentCategory(targetDoc));
            if (targetDoc.contact_id && !initialContactId && !initialRecipientEmail && !userInteractedContactRef.current) {
              setContactId(targetDoc.contact_id);
            } else if (targetDoc.company_id && !initialContactId && !initialRecipientEmail && !userInteractedContactRef.current) {
              const matchingContact = (c.data || []).find((ct: any) => ct.company_id === targetDoc.company_id);
              if (matchingContact) setContactId(matchingContact.id);
            }
          }
        } else if (initialKind === 'document' && !userInteractedDocumentRef.current) {
          const resolvedContact = fetchedContacts.find((ct: Contact) => ct.id === resolvedContactId);
          const targetCompanyId = resolvedContact?.company_id || initialCompanyId;
          const companyDocs = targetCompanyId ? fetchedDocs.filter((x: any) => x.company_id === targetCompanyId) : fetchedDocs;
          if (companyDocs.length > 0 && !companyDocs.some((x: any) => documentCategory(x) === documentType)) {
            const priority: DocumentType[] = ['proposal', 'diagnosis_report', 'estimate', 'contract', 'invoice', 'monthly_report', 'other'];
            const bestCat = priority.find((cat) => companyDocs.some((x: any) => documentCategory(x) === cat));
            if (bestCat) {
              const bestDoc = companyDocs.find((x: any) => documentCategory(x) === bestCat);
              setDocumentType(bestCat);
              if (bestDoc) setDocId(bestDoc.id);
            }
          }
        }
        if (!t.error) {
          setEmailTemplates((t.data || []) as any[]);
          if (t.data?.length) setTemplates([...seed.filter((x) => !t.data.some((row: any) => row.template_key === x.category + '_' + x.channel)), ...t.data]);
        }
        if (!lineTemplateResult.error) setLineTemplates((lineTemplateResult.data || []) as any[]);
        if (!scenarioResult.error && Array.isArray(scenarioResult.data)) {
          const matchedOneShot = scenarioResult.data.find(
            (row: any) => row.scenario_id === ONE_SHOT_SCENARIO_ID || String(row?.config?.name || '').includes('一発直球')
          );
          if (matchedOneShot?.config) {
            setCustomOneShotConfig({
              emailSubject: matchedOneShot.config.emailSubject || '',
              emailBody: matchedOneShot.config.emailBody || '',
            });
          }
          const matchedMonitor = scenarioResult.data.find(
            (row: any) => row.scenario_id === MONITOR_ONE_SHOT_SCENARIO_ID || String(row?.config?.name || '').includes('モニター提案')
          );
          if (matchedMonitor?.config) {
            setCustomMonitorOneShotConfig({
              emailSubject: matchedMonitor.config.emailSubject || '',
              emailBody: matchedMonitor.config.emailBody || '',
            });
          }
        }
      })
      .catch((e) => ok && setError(e.message || '読み込みに失敗しました。'));
    return () => {
      ok = false;
    };
  }, [initialCompanyId, initialFormId, initialContactId, initialDocumentId, initialRecipientEmail]);

  useEffect(() => {
    if (variant === 'drawer') {
      const isDirty = Boolean(
        subject.trim() ||
          body.trim() ||
          directEmail.trim() ||
          directName.trim() ||
          attachments.length > 0 ||
          (contactId && contactId !== initialContactId) ||
          (docId && docId !== initialDocumentId),
      );
      onDraftChange?.(isDirty);
    }
  }, [subject, body, directEmail, directName, attachments.length, contactId, docId, variant, onDraftChange, initialContactId, initialDocumentId]);

  useEffect(() => {
    if (hasCustomInitialContentRef.current) {
      hasCustomInitialContentRef.current = false;
      return;
    }
    if (tmpl) {
      setSubject(tmpl.subject || '');
      const templateBody = tmpl.body_text || '';
      if (templateChannel === 'email' && selectedEmailTemplate) {
        setSubject(selectedEmailTemplate.subject || '');
        setBody(selectedEmailTemplate.body_text || '');
        return;
      }
      if (templateChannel === 'line' && selectedLineTemplate) {
        setBody(selectedLineTemplate.reply_type === 'text' ? String(selectedLineTemplate.payload?.text || '') : '');
        return;
      }
      setSubject(tmpl.subject || '');
      setBody(kind === 'document' && activeDocumentType === 'contract' && templateChannel === 'email' ? ensureContractReplySection(templateBody) : templateBody);
    }
  }, [kind, channel, templateKey, templates, doc?.id, templateChannel, documentDeliveryFormat]);

  const applySalesStep = (
    stepNum: number,
    c = contact,
    oneShotOverride = customOneShotConfig,
    monitorOverride = customMonitorOneShotConfig
  ) => {
    const compName = c?.company_id ? companies[c.company_id] || '貴社' : '貴社';
    const compInd = c?.company_id ? companyIndustries[c.company_id] || '' : '';
    const diagForm = forms.find((f: any) => f.form_type === 'diagnosis') || forms[0];
    const diagUrl = diagForm ? `${window.location.origin}/f/${encodeURIComponent(diagForm.public_slug)}${c ? `?cid=${encodeURIComponent(c.id)}` : ''}` : bookingUrl || url.trim();
    const outreach =
      stepNum === -1
        ? resolveMonitorOutreachDraft(monitorOverride, compName, c?.full_name, compInd, diagUrl)
        : stepNum === 0
        ? resolveOneShotOutreachDraft(oneShotOverride, compName, c?.full_name, compInd, diagUrl)
        : getSalesEmailTemplate(stepNum, compName, c?.full_name, compInd, diagUrl);
    setSubject(outreach.subject);
    setBody(outreach.body);
    if (diagUrl && diagUrl !== '{{diagnostic_url}}') setUrl(diagUrl);
    setBasis('特定電子メール法に基づく業務改善情報の提供（オプトアウト明記）');
  };

  useEffect(() => {
    if (kind === 'sales_outreach') {
      applySalesStep(salesStep, effectiveContact, customOneShotConfig, customMonitorOneShotConfig);
    }
  }, [kind, salesStep, effectiveContact?.id, effectiveContact?.company_id, customOneShotConfig, customMonitorOneShotConfig]);

  useEffect(() => {
    if ((kind === 'form' || kind === 'diagnosis') && form) {
      const tracking = effectiveContact?.id ? `?cid=${encodeURIComponent(effectiveContact.id)}` + (effectiveContact.line_user_id ? `&luid=${encodeURIComponent(effectiveContact.line_user_id)}` : '') : '';
      setUrl(window.location.origin + '/f/' + encodeURIComponent(form.public_slug) + tracking);
    } else if (kind === 'document' && doc) {
      setUrl(window.location.origin + '/docs/' + encodeURIComponent(doc.id));
    }
  }, [kind, formId, form?.public_slug, effectiveContact?.id, effectiveContact?.line_user_id, docId, doc?.id]);

  const save = async () => {
    if (!db) return;
    const user = await getSessionUserFast(db);
    if (!user) {
      setError('ログインしてください。');
      return;
    }
    const row = { owner_id: user.id, template_key: templateKey, category: kind, channel: templateChannel, subject, body_text: body };
    const { data: saved, error: e } = await db.from('communication_templates').upsert(row, { onConflict: 'owner_id,template_key' }).select('*').single();
    if (e) setError(e.message);
    else {
      const savedRow = saved || row;
      setTemplates((x) => [...x.filter((y) => y.template_key !== row.template_key), savedRow]);
      setEmailTemplates((x) => [...x.filter((y) => y.template_key !== row.template_key), savedRow]);
      setNotice('テンプレートを保存しました。');
    }
  };

  const saveSenderSettings = async () => {
    if (!db) return;
    const user = await getSessionUserFast(db);
    if (!user) {
      setError('ログインしてください。');
      return;
    }
    const senderName = senderSettings.fromName.trim();
    const senderEmail = senderSettings.fromEmail.trim().toLowerCase();
    const replyTo = senderSettings.replyTo.trim().toLowerCase();
    const emailPattern = /^\S+@\S+\.\S+$/;
    if (!senderName || senderName.length > 100 || /[\r\n<>]/.test(senderName) || !emailPattern.test(senderEmail) || (replyTo && !emailPattern.test(replyTo))) {
      setError('差出人名・差出人メールアドレス・返信先の入力を確認してください。');
      return;
    }
    setSavingSenderSettings(true);
    setError('');
    setNotice('');
    try {
      const { error: e } = await db.from('email_send_settings').upsert(
        { owner_id: user.id, sender_name: senderName, sender_email: senderEmail, reply_to_email: replyTo || null, updated_at: new Date().toISOString() },
        { onConflict: 'owner_id' },
      );
      if (e) throw e;
      setSenderSettings({ fromName: senderName, fromEmail: senderEmail, replyTo });
      setNotice('メール送信の既定値を保存しました。全端末で共通して使われます。');
    } catch (e: any) {
      setError(e?.message || 'メール送信設定を保存できませんでした。');
    } finally {
      setSavingSenderSettings(false);
    }
  };

  const send = async () => {
    if (!db) return;
    setError('');
    const targets: DeliveryChannel[] = channel === 'both' ? ['email', 'line'] : [channel];
    if (targets.includes('email') && (!senderSettings.fromName.trim() || !senderSettings.fromEmail.trim())) {
      setError('送信時の差出人設定を入力して保存してください。');
      return;
    }
    const hasDocUrl = Boolean(url.trim() || vals.document_url?.trim() || (doc ? window.location.origin + '/docs/' + encodeURIComponent(doc.id) : ''));
    if (isDirectEmailMode) {
      if (!isDirectEmailValid) {
        setError('直接送信するメールアドレスを正しく入力してください（例: taro@example.com）。');
        return;
      }
    } else {
      if (!contact) {
        setError('送信先の連絡先を選択してください。');
        return;
      }
      if (targets.includes('email') && !contact.email) {
        setError(`「${contact.full_name} 様」にはメールアドレスが登録されていません。連絡先設定でメールアドレスを登録するか、LINE送信を選択してください。`);
        return;
      }
      if (targets.includes('line') && !contact.line_user_id) {
        setError(`「${contact.full_name} 様」はLINE公式アカウントと連携されていません（LINE送信不可）。メール送信を選択してください。`);
        return;
      }
    }
    if (kind === 'document' && (!doc || !hasDocUrl)) {
      setError('送信対象の書類を選択してください。上の詳細設定から書類を選択できます。');
      return;
    }
    if ((kind === 'form' || kind === 'diagnosis') && !vals.link_url.trim()) {
      setError('送信対象のフォーム・診断を選択してください（案内URLが未設定です）。上の詳細設定からフォームを選択できます。');
      return;
    }
    if ((kind === 'deal' || kind === 'customer_meeting') && !vals.link_url.trim()) {
      setError('予約ページURLが設定されていません。URLを入力してください。');
      return;
    }
    if (!basis.trim()) {
      setError('送信根拠（法規・同意記録）を入力してください。');
      return;
    }
    if (kind === 'freeform' && !body.trim() && !(targets.includes('line') && selectedLineTemplate)) {
      setError('自由作成モードでは本文を入力してください。');
      return;
    }
    if (!isDirectEmailMode && initialCompanyId && contact?.company_id && contact.company_id !== initialCompanyId) {
      setError('会社に紐づく連絡先を選択してください。');
      return;
    }
    if (uploadingAttachments) {
      setError('添付ファイルのアップロード完了をお待ちください。');
      return;
    }
    setBusy(true);
    try {
      let targetContact: Contact | undefined = contact;
      let autoCreatedContact = false;

      if (isDirectEmailMode) {
        const existingLocal = findContactByEmail(contacts, directEmailTrimmed);
        if (existingLocal) {
          targetContact = existingLocal;
        } else {
          const { data: existingRemote, error: lookupError } = await db
            .from('contacts')
            .select('id,full_name,email,line_user_id,company_id')
            .ilike('email', normalizeDirectEmail(directEmailTrimmed))
            .limit(1)
            .maybeSingle();
          if (lookupError) throw lookupError;
          if (existingRemote) {
            targetContact = existingRemote as Contact;
            setContacts((prev) => [targetContact!, ...prev.filter((x) => x.id !== targetContact!.id)]);
          } else {
            const insertPayload = buildDirectContactInsertPayload({
              email: directEmailTrimmed,
              recipientName: directName,
              companyId: initialCompanyId || null,
            });
            const { data: createdContact, error: createError } = await db
              .from('contacts')
              .insert(insertPayload)
              .select('id,full_name,email,line_user_id,company_id')
              .single();
            if (createError || !createdContact) {
              throw createError || new Error('連絡先の自動登録に失敗しました。');
            }
            targetContact = createdContact as Contact;
            autoCreatedContact = true;
            setContacts((prev) => [targetContact!, ...prev.filter((x) => x.id !== targetContact!.id)]);
          }
        }
        setContactId(targetContact.id);
      }

      if (!targetContact) {
        throw new Error('送信先の連絡先を確定できませんでした。');
      }
      if (initialCompanyId && targetContact.company_id && targetContact.company_id !== initialCompanyId) {
        throw new Error('会社に紐づく連絡先を選択してください。');
      }

      const sendVals = buildValsForContact(targetContact);
      const fillForTarget = (text: string) => fill(text, sendVals);
      const fillPayloadForTarget = (value: any): any =>
        Array.isArray(value)
          ? value.map(fillPayloadForTarget)
          : value && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([key]) => key !== 'storagePaths')
                .map(([key, item]) => [key, fillPayloadForTarget(item)]),
            )
          : typeof value === 'string'
          ? fillForTarget(value)
          : value;

      if (doc && !['approved', 'sent'].includes(doc.status)) {
        await db.from('customer_documents').update({ status: 'approved' }).eq('id', doc.id);
        doc.status = 'approved';
      }
      const { data: sessionData } = await db.auth.getSession();
      if (!sessionData.session?.access_token) throw Error('ログイン状態を確認できません。');
      if (targets.includes('line')) {
        const { data: friend, error: friendError } = await db.from('line_friends').select('status,consent_status').eq('line_user_id', targetContact.line_user_id).maybeSingle();
        if (friendError) throw friendError;
        const isStopped =
          friend &&
          (friend.status === 'blocked' ||
            friend.status === 'unfollowed' ||
            friend.consent_status === 'opted_out');
        if (isStopped) {
          throw Error('この連絡先はブロックまたは配信停止状態のためLINE送信できません。');
        }
        if (!friend || friend.status !== 'active' || friend.consent_status !== 'opted_in') {
          const ensureRes = await fetch('/api/line/friends/ensure-contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionData.session.access_token },
            body: JSON.stringify({ lineUserId: targetContact.line_user_id }),
          });
          const ensured = await ensureRes.json().catch(() => ({}));
          if (!ensureRes.ok || !ensured.canSendLine) {
            throw Error(ensured.error || 'LINEの友だち状態と配信同意を確認できません。');
          }
        }
      }
      const rows = targets.map((target) => {
        const targetTemplate = target === 'email' && selectedEmailTemplate ? selectedEmailTemplate : resolveTemplate(target);
        const targetSubject = target === templateChannel ? subject : targetTemplate?.subject || '';
        const rawTargetBody = target === templateChannel ? body : targetTemplate?.body_text || '';
        const targetBody = kind === 'document' && activeDocumentType === 'contract' && target === 'email' ? ensureContractReplySection(rawTargetBody) : rawTargetBody;
        const targetLineTemplate = target === 'line' ? selectedLineTemplate : null;
        const linePayload = targetLineTemplate && targetLineTemplate.reply_type !== 'text' ? { type: targetLineTemplate.reply_type, ...fillPayloadForTarget(targetLineTemplate.payload || {}) } : null;
        const finalBody = targetLineTemplate?.reply_type === 'text' ? String(targetLineTemplate.payload?.text || '') : linePayload ? `[${targetLineTemplate.reply_type === 'image' ? '画像' : targetLineTemplate.reply_type === 'video' ? '動画' : 'Flex'}メッセージ]` : targetBody;
        return {
          channel: target,
          recipient_contact_id: targetContact!.id,
          recipient_address: target === 'email' ? targetContact!.email : targetContact!.line_user_id,
          subject: target === 'email' ? fillForTarget(targetSubject) : null,
          body_text: fillForTarget(finalBody),
          line_message_payload: linePayload,
          document_id: kind === 'document' ? (doc?.id || null) : null,
          company_id: targetContact!.company_id || null,
          deal_id: initialDealId || null,
          source_type: kind === 'document' ? 'customer_document' : kind === 'deal' ? 'deal_invitation' : kind === 'customer_meeting' ? 'customer_meeting_invitation' : kind + '_announcement',
          status: 'queued',
          consent_confirmed_at: new Date().toISOString(),
          consent_basis: basis,
        };
      });
      const emailAttachmentsSnapshot = targets.includes('email') ? [...attachments] : [];
      const { data: outboxRows, error: insertError } = await insertOutboxRowsWithAttachmentFallback(
        rows,
        emailAttachmentsSnapshot,
        'id,channel',
      );
      if (insertError) throw insertError;
      const outcomes = await Promise.all(
        (outboxRows || []).map(async (row: any) => {
          const response = await fetch('/api/communications/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionData.session!.access_token },
            body: JSON.stringify({
              outboxId: row.id,
              ...(kind === 'document' && row.channel === 'email' ? { documentDeliveryFormat } : {}),
              ...(row.channel === 'email' && emailAttachmentsSnapshot.length > 0 ? { attachments: emailAttachmentsSnapshot } : {}),
            }),
          });
          const result = await response.json().catch(() => ({}));
          return { channel: row.channel, ok: response.ok && result.status === 'sent', message: result.error || '' };
        }),
      );
      const baseSummary = outcomes
        .map((x) => (x.channel === 'email' ? 'メール' : 'LINE'))
        .map((label, i) => {
          const outcome = outcomes[i];
          return label + (outcome.ok ? '送信済み' : '失敗') + (outcome.message ? '（' + outcome.message + '）' : '');
        })
        .join(' / ');
      const summary = autoCreatedContact
        ? `${baseSummary}（新規連絡先「${targetContact.full_name} <${targetContact.email}>」を自動登録しました）`
        : baseSummary;
      setNotice(summary);
      setPreview(false);
      const allOk = outcomes.length > 0 && outcomes.every((x) => x.ok);
      if (allOk && emailAttachmentsSnapshot.length > 0) {
        setAttachments([]);
      }
      if (autoCreatedContact && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mst:contacts-changed'));
      }
      if (allOk && isDirectEmailMode) {
        setRecipientInputMode('select');
        setDirectEmail('');
        setDirectName('');
      }
      // 書類を送れたら、書類の状態を「送信済み」にする(提案書は、対応する下書きの記録も「送付済み」にする)
      if (allOk && doc) {
        try {
          if (doc.status !== 'sent') {
            await db.from('customer_documents').update({ status: 'sent' }).eq('id', doc.id);
            doc.status = 'sent';
          }
          await db.from('proposal_drafts').update({ status: 'sent' }).eq('document_id', doc.id).eq('status', 'approved');
          // この書類に紐づく契約・請求の状態も進める(契約: メール送付済み / 請求: 発行済み)。取消・締結済み・入金済みなど先の状態は動かさない。
          await db.from('customer_contracts').update({ status: 'sent' }).eq('document_id', doc.id).in('status', ['draft', 'under_review']);
          await db.from('customer_invoices').update({ status: 'issued' }).eq('document_id', doc.id).in('status', ['draft', 'awaiting_approval']);
          window.dispatchEvent(new CustomEvent('mst:documents-changed'));
        } catch {
          // 状態の更新に失敗しても、送信そのものは成功しているため通知は変えない
        }
      }
      if (allOk && kind === 'sales_outreach' && salesStep === 1 && autoFollowups && targets.includes('email')) {
        try {
          const followRes = await fetch('/api/marketing/outreach-followups', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionData.session!.access_token },
            body: JSON.stringify({ contactId: targetContact.id }),
          });
          const followBody = await followRes.json().catch(() => ({}));
          if (followRes.ok && followBody.scheduled > 0) {
            setNotice(`${summary} / 第2〜5通の自動送信を予約しました（${followBody.scheduled}件）`);
          } else {
            setNotice(`${summary} / 2通目以降の予約: ${followBody.error || followBody.message || '予約できませんでした'}`);
          }
        } catch {
          setNotice(`${summary} / 2通目以降の予約に失敗しました。もう一度お試しください。`);
        }
      }
      if (allOk && kind === 'sales_outreach') setAutoFollowups(false);
      if (allOk) {
        if (targets.includes('line') && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
        }
        onDraftChange?.(false);
        onSent?.({ ok: true, summary });
      } else {
        const failedOutcomes = outcomes.filter((x) => !x.ok);
        setError(failedOutcomes.map((x) => `${x.channel === 'email' ? 'メール' : 'LINE'}送信エラー: ${x.message || '配信先の設定をご確認ください'}`).join(' / '));
      }
    } catch (e: any) {
      setError(e.message || '送信に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* ── Return to origin button (when opened as full page from another screen) ── */}
      {variant === 'page' && originTab && onReturnToOrigin && (
        <div className="flex items-center justify-between bg-purple-50/70 border border-purple-200/80 rounded-xl px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs text-purple-900">
            <span className="font-semibold">遷移元の画面:</span>
            <span className="font-bold">{originTabLabel || originTab}</span>
          </div>
          <button
            type="button"
            onClick={onReturnToOrigin}
            className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-white px-3 py-1.5 text-xs font-bold text-purple-700 hover:bg-purple-100 transition cursor-pointer shadow-2xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>元の画面に戻る</span>
          </button>
        </div>
      )}

      {/* ── Top Header (Only on standalone page) ── */}
      {variant === 'page' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
          <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">送信管理・履歴</h1>

          {/* 画面切り替えタブ（使う順：個別送信 / 一斉配信 / 対象リスト / 文例・素材 / 送信履歴） */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 border border-slate-200 p-1">
            <button
              type="button"
              onClick={() => {
                setScreen('send');
                setPreview(false);
                setError('');
                setNotice('');
              }}
              aria-pressed={screen === 'send'}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                screen === 'send'
                  ? 'bg-white text-purple-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SendHorizonal className="h-3.5 w-3.5" />
              <span>個別送信</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScreen('broadcast');
                setPreview(false);
                setError('');
                setNotice('');
              }}
              aria-pressed={screen === 'broadcast'}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                screen === 'broadcast'
                  ? 'bg-white text-purple-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>一斉配信</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScreen('segments');
                setPreview(false);
                setError('');
                setNotice('');
              }}
              aria-pressed={screen === 'segments'}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                screen === 'segments'
                  ? 'bg-white text-purple-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>対象リスト</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScreen('templates');
                setPreview(false);
                setError('');
                setNotice('');
              }}
              aria-pressed={screen === 'templates'}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                screen === 'templates'
                  ? 'bg-white text-purple-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Library className="h-3.5 w-3.5" />
              <span>文例・素材</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScreen('history');
                setPreview(false);
                setError('');
                setNotice('');
              }}
              aria-pressed={screen === 'history'}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                screen === 'history'
                  ? 'bg-white text-purple-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Inbox className="h-3.5 w-3.5" />
              <span>送信履歴</span>
            </button>
          </div>
        </div>
      )}

      {/* Drawer Mode Top Summary Badge */}
      {variant === 'drawer' && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-md bg-purple-100 text-purple-800 font-bold px-2 py-0.5 border border-purple-200">
              {labels[kind] || kind}
            </span>
            {effectiveContact && (
              <span className="text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-md font-medium">
                宛先: <strong className="text-slate-900">{effectiveContact.full_name} 様</strong>{' '}
                {effectiveContact.company_id && companies[effectiveContact.company_id]
                  ? `(${companies[effectiveContact.company_id]})`
                  : isDirectEmailMode && effectiveContact.email
                  ? `<${effectiveContact.email}>`
                  : ''}
              </span>
            )}
            {kind === 'document' && doc && (
              <span className="text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-md font-medium">
                書類: <strong className="text-purple-700">{doc.title}</strong>
              </span>
            )}
            {(kind === 'form' || kind === 'diagnosis') && form && (
              <span className="text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-md font-medium">
                フォーム: <strong className="text-purple-700">{form.name}</strong>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowDrawerSettings((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer shadow-2xs transition-colors shrink-0"
            title="宛先・書類・差出人・文例などの詳細設定を表示/非表示"
          >
            <Settings2 className="h-3.5 w-3.5 text-purple-600" />
            <span>{showDrawerSettings ? '詳細設定を閉じる' : '宛先・詳細設定'}</span>
            {showDrawerSettings ? <ChevronUp className="h-3.5 w-3.5 text-slate-400" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-400" />}
          </button>
        </div>
      )}

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 shadow-2xs font-medium">{error}</p>}
      {notice && (
        <div role="status" className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs text-purple-900 shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">{notice}</span>
          {variant === 'page' && originTab && onReturnToOrigin && (
            <button
              type="button"
              onClick={onReturnToOrigin}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1 text-xs font-bold text-white shadow-2xs cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>元の画面に戻る（{originTabLabel || originTab}）</span>
            </button>
          )}
        </div>
      )}

      {/* 画面1: 一斉配信（1対N） */}
      {screen === 'broadcast' && (
        <MarketingBroadcastView initialChannel={initialBroadcastChannel} />
      )}

      {/* 画面2: 個別送信（1対1） */}
      {screen === 'send' && (
        <>
          {/* ドロワー表示時（variant === 'drawer'）: 詳細設定（上部アコーディオン）→ 件名・本文 → 送信ボタン の順で配置 */}
          {variant === 'drawer' && (
            <div className="space-y-4">

              {/* ① 詳細設定トグルボタン（最上部）＆ アコーディオンエリア */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowDrawerSettings((prev) => !prev)}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-xs font-bold text-slate-700 transition cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Settings2 className="h-4 w-4 text-purple-600" />
                    <span>宛先・書類・送信方法・差出人の変更（詳細設定）</span>
                  </span>
                  {showDrawerSettings ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
                </button>
                {/* アコーディオン展開エリア（トグルの直下） */}
                {showDrawerSettings && (
                  <div className="mt-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 grid gap-4 md:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-700">
                      送信内容
                      <select
                        value={kind}
                        onChange={(e) => handleKindChange(e.target.value as Kind)}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                      >
                        {Object.entries(labels).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-700">
                      送信方法
                      <select
                        value={channel}
                        onChange={(e) => {
                          const next = e.target.value as Channel;
                          setChannel(next);
                          if (next !== 'both') setTemplateChannel(next);
                          if (next !== 'email' && recipientInputMode === 'direct') {
                            if (matchedDirectContact) setContactId(matchedDirectContact.id);
                            setRecipientInputMode('select');
                          }
                        }}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                      >
                        <option value="email">メール</option>
                        <option value="line">LINE</option>
                        <option value="both">メール ＋ LINE（同時送信）</option>
                      </select>
                    </label>
                    <div className="md:col-span-2 space-y-2 text-xs font-semibold text-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>
                            {isDirectEmailMode
                              ? '送信先（メールアドレス直接入力 → 自動登録）'
                              : `送信先（表示 ${filteredContacts.length} / ${contacts.length}件）`}
                          </span>
                          {channel === 'email' && (
                            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 font-semibold">
                              <button
                                type="button"
                                onClick={() => setRecipientInputMode('select')}
                                className={`rounded-md px-2 py-0.5 text-[11px] transition cursor-pointer ${
                                  recipientInputMode === 'select'
                                    ? 'bg-purple-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                連絡先から選ぶ
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRecipientInputMode('direct');
                                  setUnregisteredEmailWarning(null);
                                }}
                                className={`rounded-md px-2 py-0.5 text-[11px] transition cursor-pointer ${
                                  recipientInputMode === 'direct'
                                    ? 'bg-purple-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                メールアドレスを直接入力
                              </button>
                            </div>
                          )}
                        </div>
                        {!isDirectEmailMode && (
                          <div className="flex flex-wrap items-center gap-1.5 font-normal">
                            <div className="relative">
                              <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={recipientSearch}
                                onChange={(e) => setRecipientSearch(e.target.value)}
                                placeholder="会社名・担当者名検索..."
                                className="w-36 rounded-lg border border-slate-200 bg-white pl-6 pr-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-purple-500"
                              />
                            </div>
                            <Filter className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                            <select
                              aria-label="会社名・担当者名で絞り込み"
                              value={recipientEntityFilter}
                              onChange={(e) => setRecipientEntityFilter(e.target.value)}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-purple-500 max-w-[220px]"
                            >
                              <option value="all">すべての会社・担当者</option>
                              {recipientEntityOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                      {isDirectEmailMode ? (
                        <div className="space-y-2 font-normal">
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              送信先メールアドレス <span className="text-rose-600">*</span>
                              <input
                                type="email"
                                value={directEmail}
                                onChange={(e) => setDirectEmail(e.target.value)}
                                placeholder="例: taro@example.com"
                                className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                              />
                            </label>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              宛名（お名前・任意）
                              <input
                                type="text"
                                value={directName}
                                onChange={(e) => setDirectName(e.target.value)}
                                placeholder="例: 山田 太郎（空欄時は「ご担当者」）"
                                className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                              />
                            </label>
                          </div>
                          {directEmailTrimmed ? (
                            !isDirectEmailValid ? (
                              <p className="text-[11px] font-semibold text-rose-600">
                                有効なメールアドレス形式で入力してください（例: name@example.com）。
                              </p>
                            ) : matchedDirectContact ? (
                              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800">
                                既存の連絡先が見つかりました：「{matchedDirectContact.full_name} 様」として送信します（重複登録はされません）。
                              </p>
                            ) : (
                              <p className="rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1.5 text-[11px] font-semibold text-purple-800">
                                未登録のメールアドレスです。送信時に連絡先へ自動登録して送信します。
                              </p>
                            )
                          ) : (
                            <p className="text-[11px] text-slate-500">
                              アドレスを直接入力すると、そのまま送信して連絡先リストにも自動登録します。
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          <select
                            value={contactId}
                            onChange={(e) => {
                              userInteractedContactRef.current = true;
                              setContactId(e.target.value);
                            }}
                            className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                          >
                            <option value="">連絡先を選択してください</option>
                            {filteredContacts.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.full_name} · {companies[x.company_id || ''] || '未設定'} ·{' '}
                                {channel === 'both'
                                  ? `${x.email ? 'メールあり' : 'メール未登録'} · ${x.line_user_id ? 'LINE連携' : 'LINE未連携'}`
                                  : channel === 'email'
                                  ? x.email || 'メール未登録'
                                  : x.line_user_id ? 'LINE連携' : 'LINE未連携'}
                              </option>
                            ))}
                          </select>
                          {unregisteredEmailWarning && !contactId && (
                            <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs font-semibold text-amber-900 shadow-2xs">
                              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                              <span>このメールアドレスは連絡先に未登録です。先に連絡先を登録するか、「メール」を選んで直接入力してください。</span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                    {/* 文例ストック */}
                    {templateChannel === 'email' && (
                      <div className="md:col-span-2 space-y-1.5">
                        <label className="text-xs font-semibold text-slate-700">メール文例ストック（任意引用）</label>
                        <select
                          value={selectedEmailTemplateId}
                          onChange={(e) => chooseEmailTemplate(e.target.value)}
                          className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        >
                          <option value="">現在の送信種別（{labels[kind]}）の標準初期文面</option>
                          {emailTemplates
                            .filter((x) => {
                              if (x.channel !== 'email') return false;
                              const key = String(x.template_key || '').trim();
                              const trimmedName = String(x.name || '').trim();
                              return key.startsWith('tpl_') || Boolean(trimmedName && trimmedName !== key);
                            })
                            .map((x: any) => (
                              <option key={x.id} value={x.id}>{x.name?.trim() || x.template_key}</option>
                            ))}
                        </select>
                      </div>
                    )}
                    {templateChannel === 'line' && (
                      <div className="md:col-span-2 space-y-1.5">
                        <label className="text-xs font-semibold text-slate-700">LINE文例・素材ストック（任意引用）</label>
                        <select
                          value={selectedLineTemplateId}
                          onChange={(e) => chooseLineTemplate(e.target.value)}
                          className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        >
                          <option value="">現在の送信種別（{labels[kind]}）の標準テキスト</option>
                          {lineTemplates.map((x: any) => (
                            <option key={x.id} value={x.id}>
                              {x.name}（{x.reply_type === 'text' ? 'テキスト' : x.reply_type === 'image' ? '画像' : x.reply_type === 'video' ? '動画' : 'Flex'}）
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {kind === 'sales_outreach' && (
                      <div className="md:col-span-2 space-y-2 rounded-xl border border-purple-200 bg-purple-50/50 p-3.5">
                        <label className="block text-xs font-bold text-purple-900">
                          営業メール種別（{contact?.company_id ? (companies[contact.company_id] || '選択中') + (' · 業種: ' + (companyIndustries[contact.company_id] || '一般・未設定')) : '送信先を選ぶと業種・社名を自動反映'}）
                          <select
                            value={salesStep}
                            onChange={(e) => {
                              const s = Number(e.target.value);
                              setSalesStep(Number.isFinite(s) ? s : 0);
                              applySalesStep(Number.isFinite(s) ? s : 0);
                            }}
                            className="mt-1 block w-full bg-white p-2.5 text-xs text-slate-900 rounded-lg border border-purple-200 focus:outline-none focus:border-purple-600"
                          >
                            <option value={0}>【一発直球提案】IT担当＋経営サポート「社外右腕」のご提案（単発メール）</option>
                            <option value={-1}>【モニター提案】1業種1社限定・特別モニター価格のご提案（単発メール）</option>
                            <option value={1}>【5ステップ初回】業界急所提起 ＆ 3分無料診断ギフト（送信後2〜5通目の自動追客可）</option>
                          </select>
                        </label>
                        {salesStep === 1 && channel !== 'line' && (
                          <label className="flex items-start gap-2 rounded-lg border border-purple-200 bg-white p-2.5 text-xs text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={autoFollowups}
                              onChange={(e) => setAutoFollowups(e.target.checked)}
                              className="mt-0.5 h-4 w-4 accent-purple-600"
                            />
                            <span>
                              <strong className="text-purple-900">2通目以降も自動で送る</strong>
                              （第1通の3日・6日・9日・12日後、9〜18時に送信）
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                    {/* 書類関連 */}
                    {kind === 'document' && (
                      <>
                        <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                          書類の種類
                          <select
                            value={documentType}
                            onChange={(e) => {
                              userInteractedDocumentRef.current = true;
                              handleDocumentTypeChange(e.target.value as DocumentType);
                            }}
                            className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                          >
                            <option value="proposal">提案書（診断結果＋ご提案）</option>
                            <option value="estimate">見積書</option>
                            <option value="invoice">請求書</option>
                            <option value="contract">契約書</option>
                            <option value="monthly_report">月次報告書</option>
                            {(documentType === 'diagnosis_report' || docs.some((x) => documentCategory(x) === 'diagnosis_report')) && (
                              <option value="diagnosis_report">診断レポート（旧単体・互換）</option>
                            )}
                            <option value="other">その他</option>
                          </select>
                        </label>
                        <div className="md:col-span-2 space-y-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            書類（確定書類のみ送信可能）
                            <select
                              value={docId}
                              onChange={(e) => {
                                userInteractedDocumentRef.current = true;
                                setDocId(e.target.value);
                              }}
                              className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                            >
                              <option value="">書類を選択してください</option>
                              {availableDocs.map((x) => (
                                <option key={x.id} value={x.id}>
                                  {x.title} · {({ draft: '作成中', awaiting_approval: '作成中', approved: '確定（送付可能）', queued: '送信待ち', sent: '送信済み', failed: '送信失敗', archived: '保管' } as Record<string, string>)[x.status] || x.status}
                                </option>
                              ))}
                            </select>
                          </label>
                          {availableDocs.length === 0 && (
                            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                              <span>選択した会社には、この種類の書類がまだありません。</span>
                              {onNavigateTab && (
                                <button
                                  type="button"
                                  onClick={() => onNavigateTab('document_templates')}
                                  className="font-bold text-purple-700 hover:underline shrink-0 cursor-pointer"
                                >
                                  書類作成へ
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                    {(kind === 'form' || kind === 'diagnosis') && (
                      <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                        公開フォーム
                        <select
                          value={formId}
                          onChange={(e) => {
                            setFormId(e.target.value);
                            const f = forms.find((x: any) => x.id === e.target.value);
                            if (f) setUrl(window.location.origin + '/f/' + encodeURIComponent(f.public_slug));
                          }}
                          className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        >
                          <option value="">公開フォームを選択してください</option>
                          {forms.map((f: any) => (
                            <option key={f.id} value={f.id}>
                              {f.name} · {f.form_type === 'diagnosis' ? '診断フォーム' : f.form_type === 'consultation' ? '相談フォーム' : f.form_type === 'survey' ? 'アンケート' : 'フォーム'}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                      {kind === 'document' ? '共有可能な書類URL' : kind === 'deal' || kind === 'customer_meeting' ? '面談案内URL（TimeRex予約URL）' : 'フォーム・案内URL'}
                      <input value={url} onChange={(e) => setUrl(e.target.value)} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs" placeholder="https://..." />
                    </label>

                    {/* 面談案内時のビデオ会議ツール切り替え（Google Meet / Zoom） */}
                    {(kind === 'deal' || kind === 'customer_meeting') && (
                      <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-purple-50/70 border border-purple-200">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-purple-900">面談ビデオツール:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setVideoTool('google_meet');
                              try { localStorage.setItem('mst_video_tool', 'google_meet'); } catch {}
                              setBody((prev) => prev.replace(/Zoom/g, 'Google Meet'));
                            }}
                            className={`px-3 py-1 rounded-lg border text-xs font-bold transition cursor-pointer ${
                              videoTool === 'google_meet'
                                ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            Google Meet
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setVideoTool('zoom');
                              try { localStorage.setItem('mst_video_tool', 'zoom'); } catch {}
                              setBody((prev) => prev.replace(/Google Meet|Meet/g, 'Zoom'));
                            }}
                            className={`px-3 py-1 rounded-lg border text-xs font-bold transition cursor-pointer ${
                              videoTool === 'zoom'
                                ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            Zoom
                          </button>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          予約URL: <span className="font-mono text-purple-700 font-semibold">{bookingUrl || 'https://timerex.net/s/mstcorp/c3dd3eea'}</span>
                          {!bookingUrl && <span className="text-[10px] text-slate-400 ml-1">（標準TimeRex）</span>}
                        </span>
                      </div>
                    )}
                    {/* 差出人設定 */}
                    {(channel === 'email' || channel === 'both') && (
                      <>
                        <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                          差出人名
                          <input
                            value={senderSettings.fromName}
                            onChange={(e) => setSenderSettings((x) => ({ ...x, fromName: e.target.value }))}
                            maxLength={100}
                            className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                            placeholder="有限会社MST"
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">
                          差出人メールアドレス
                          <input
                            type="email"
                            value={senderSettings.fromEmail}
                            onChange={(e) => setSenderSettings((x) => ({ ...x, fromEmail: e.target.value }))}
                            className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">
                          返信先（Reply-To）
                          <div className="flex gap-1.5 mt-1">
                            {senderSettings.fromEmail && senderSettings.replyTo !== senderSettings.fromEmail && (
                              <button type="button" onClick={() => setSenderSettings((x) => ({ ...x, replyTo: x.fromEmail }))}
                                className="text-[10px] bg-purple-50 text-purple-700 hover:bg-purple-100 px-2 py-0.5 rounded font-semibold cursor-pointer border border-purple-200">
                                公式ドメインに戻す
                              </button>
                            )}
                            {senderSettings.replyTo !== 'mst.shikumikaizen@gmail.com' && (
                              <button type="button" onClick={() => setSenderSettings((x) => ({ ...x, replyTo: 'mst.shikumikaizen@gmail.com' }))}
                                className="text-[10px] bg-slate-100 text-slate-700 hover:bg-slate-200 px-2 py-0.5 rounded font-medium cursor-pointer border border-slate-300">
                                緊急用Gmailに切替
                              </button>
                            )}
                          </div>
                          <input
                            type="email"
                            value={senderSettings.replyTo}
                            onChange={(e) => setSenderSettings((x) => ({ ...x, replyTo: e.target.value }))}
                            className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                          />
                        </label>
                        <div className="md:col-span-2">
                          <button
                            type="button"
                            disabled={savingSenderSettings}
                            onClick={() => void saveSenderSettings()}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingSenderSettings ? '保存中…' : '差出人既定値を保存'}
                          </button>
                        </div>
                      </>
                    )}
                    <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                      送信根拠（法規・同意記録）
                      <input
                        value={basis}
                        onChange={(e) => setBasis(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* ② 件名入力 (メールの場合) */}
              {templateChannel === 'email' && (
                <div>
                  <label className="text-xs font-bold text-slate-800">件名</label>
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs font-medium"
                    placeholder="件名を入力..."
                  />
                  <PlaceholderAssist text={subject} onInsert={(token) => setSubject((curr) => curr + token)} />
                </div>
              )}

              {/* メール+LINE同時送信時の切替タブ */}
              {channel === 'both' && (
                <div className="flex items-center gap-2 rounded-xl bg-purple-50/50 p-2 text-xs text-slate-700 border border-purple-200">
                  <span className="font-semibold text-purple-900 text-[11px]">編集対象:</span>
                  <button
                    type="button"
                    onClick={() => setTemplateChannel('email')}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition cursor-pointer text-xs ${templateChannel === 'email' ? 'bg-purple-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}
                  >
                    メール文面
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplateChannel('line')}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition cursor-pointer text-xs ${templateChannel === 'line' ? 'bg-purple-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}
                  >
                    LINE文面
                  </button>
                </div>
              )}

              {/* ③ 本文入力エリア */}
              {(templateChannel !== 'line' || !selectedLineTemplate || selectedLineTemplate.reply_type === 'text') && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-bold text-slate-800">本文</label>
                      {(kind === 'document' || kind === 'form' || kind === 'diagnosis') && (
                        <span className="text-[11px] font-medium text-purple-700">
                          {kind === 'document' ? doc?.title || '書類テンプレート' : form?.name || 'フォーム'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEmailTemplateId('');
                          setSelectedLineTemplateId('');
                          if (templateChannel === 'email') setSubject('');
                          setBody('');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                        title="現在の件名・本文を白紙状態にクリア"
                      >
                        <Eraser className="h-3 w-3 text-slate-500" />
                        <span>白紙化</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsComposerExpanded(true)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                        title="文面作成エリアを全画面表示"
                      >
                        <Maximize2 className="h-3 w-3 text-purple-600" />
                        <span>全画面</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={10}
                    className="mt-1 block w-full min-h-[200px] resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 font-sans leading-relaxed focus:border-purple-600 focus:outline-none shadow-2xs"
                    placeholder="本文を入力してください..."
                  />
                  {templateChannel === 'email' && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      ※ メール送信時は末尾に統一署名（有限会社MST・住所・HP・Mail）が自動付与されます。
                    </p>
                  )}
                  <PlaceholderAssist text={body} onInsert={(token) => setBody((curr) => curr + token)} />
                </div>
              )}

              {/* ④ 添付書類サマリー（ドロワー表示用） */}
              {kind === 'document' && doc && (
                <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-2.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="w-4 h-4 text-purple-600 shrink-0" />
                      <span className="font-bold text-purple-950 truncate">{doc.title}</span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-white border border-purple-200 text-purple-700 shrink-0">
                        {documentDeliveryFormat === 'web_link'
                          ? 'メール内表示＋Web/PDFリンク'
                          : 'PDF直接添付'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={`/api/documents/${encodeURIComponent(doc.id)}/pdf?download=1`}
                        download
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer shadow-2xs"
                      >
                        <FileText className="w-3.5 h-3.5 text-slate-500" />
                        <span>PDF保存</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => setPreviewDocModal(doc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-purple-300 text-purple-800 hover:bg-purple-100/80 text-xs font-bold cursor-pointer shadow-2xs"
                      >
                        <Eye className="w-3.5 h-3.5 text-purple-600" />
                        <span>書類プレビュー</span>
                      </button>
                    </div>
                  </div>
                  {channel !== 'line' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-purple-200/70">
                      <span className="text-[11px] font-bold text-purple-900">送付形式:</span>
                      <select
                        value={documentDeliveryFormat}
                        onChange={(e) => setDocumentDeliveryFormat(e.target.value as DocumentDeliveryFormat)}
                        className="rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 focus:border-purple-600 focus:outline-none"
                      >
                        <option value="web_link">メール本文に書類表示＋Web確認・PDFダウンロードURL（Drive電子署名なし／推奨）</option>
                        <option value="pdf_attachment">PDF（.pdf）をメール直接添付（※Gmail側でDrive署名表示が出る場合あり）</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* 任意添付ファイル（メール送信時） */}
              {(channel === 'email' || channel === 'both') && (
                <EmailAttachmentsPicker
                  attachments={attachments}
                  onChange={setAttachments}
                  onUploadingChange={setUploadingAttachments}
                  availableCustomerDocs={docs.filter((d) => !selectedCompanyId || d.company_id === selectedCompanyId)}
                  excludedDocId={kind === 'document' && documentDeliveryFormat === 'pdf_attachment' ? doc?.id || null : null}
                  compact
                  isEmailAndLineBoth={channel === 'both'}
                />
              )}

              {/* ⑤ プレビュー・送信ボタン */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {!preview ? (
                  <button
                    type="button"
                    disabled={uploadingAttachments}
                    onClick={() => {
                      setError('');
                      if (isDirectEmailMode) {
                        if (!isDirectEmailValid) {
                          setError('直接送信するメールアドレスを正しく入力してください（例: taro@example.com）。');
                          setShowDrawerSettings(true);
                          return;
                        }
                      } else if (!contact) {
                        setError('送信先を選択してください。上の「詳細設定」から選択できます。');
                        setShowDrawerSettings(true);
                        return;
                      }
                      if (kind === 'document' && !doc) {
                        setError('送信する書類を選択してください。上の「詳細設定」から選択できます。');
                        setShowDrawerSettings(true);
                        return;
                      }
                      if ((kind === 'form' || kind === 'diagnosis') && !form) {
                        setError('フォームを選択してください。上の「詳細設定」から選択できます。');
                        setShowDrawerSettings(true);
                        return;
                      }
                      setPreview(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-purple-700 shadow-xs shadow-purple-600/20 cursor-pointer disabled:opacity-50"
                  >
                    <Eye className="h-4 w-4" />
                    {uploadingAttachments ? '添付アップロード中…' : '送信プレビューを確認'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy || uploadingAttachments}
                    onClick={() => void send()}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    {busy ? '送信中…' : uploadingAttachments ? '添付アップロード中…' : '確定して送信する'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void save()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs"
                  title="文面をテンプレートとして保存"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>テンプレート保存</span>
                </button>
                {uploadingAttachments && (
                  <span className="text-[11px] text-amber-700">
                    ※ 添付ファイルのアップロードが完了すると押せます
                  </span>
                )}
              </div>
            </div>
          )}

          {/* フォーム設定欄: ページ表示時のみ常時表示（ドロワー表示時は上部アコーディオンで対応） */}
          {variant === 'page' && (
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                送信内容
                <select
                  value={kind}
                  onChange={(e) => handleKindChange(e.target.value as Kind)}
                  className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                >
                  {Object.entries(labels).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-700">
                送信方法
                <select
                  value={channel}
                  onChange={(e) => {
                    const next = e.target.value as Channel;
                    setChannel(next);
                    if (next !== 'both') setTemplateChannel(next);
                    if (next !== 'email' && recipientInputMode === 'direct') {
                      if (matchedDirectContact) setContactId(matchedDirectContact.id);
                      setRecipientInputMode('select');
                    }
                  }}
                  className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                >
                  <option value="email">メール</option>
                  <option value="line">LINE</option>
                  <option value="both">メール ＋ LINE（同時送信）</option>
                </select>
              </label>
              <div className="md:col-span-2 space-y-2 text-xs font-semibold text-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {isDirectEmailMode
                        ? '送信先（メールアドレス直接入力 → 自動登録）'
                        : `送信先（表示 ${filteredContacts.length} / ${contacts.length}件）`}
                    </span>
                    {channel === 'email' && (
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 font-semibold">
                        <button
                          type="button"
                          onClick={() => setRecipientInputMode('select')}
                          className={`rounded-md px-2.5 py-1 text-[11px] transition cursor-pointer ${
                            recipientInputMode === 'select'
                              ? 'bg-purple-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          連絡先から選ぶ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRecipientInputMode('direct');
                            setUnregisteredEmailWarning(null);
                          }}
                          className={`rounded-md px-2.5 py-1 text-[11px] transition cursor-pointer ${
                            recipientInputMode === 'direct'
                              ? 'bg-purple-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          メールアドレスを直接入力
                        </button>
                      </div>
                    )}
                  </div>
                  {!isDirectEmailMode && (
                    <div className="flex flex-wrap items-center gap-1.5 font-normal">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={recipientSearch}
                          onChange={(e) => setRecipientSearch(e.target.value)}
                          placeholder="会社名・担当者名・メール検索..."
                          className="w-48 rounded-lg border border-slate-200 bg-white pl-7 pr-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:border-purple-500"
                        />
                      </div>
                      <Filter className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                      <select
                        aria-label="会社名・担当者名で絞り込み"
                        value={recipientEntityFilter}
                        onChange={(e) => setRecipientEntityFilter(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:border-purple-500 max-w-[260px]"
                      >
                        <option value="all">すべての会社・担当者</option>
                        {recipientEntityOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                      {(recipientEntityFilter !== 'all' || recipientSearch.trim() !== '') && (
                        <button
                          type="button"
                          onClick={() => {
                            setRecipientEntityFilter('all');
                            setRecipientSearch('');
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 cursor-pointer"
                        >
                          解除
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {isDirectEmailMode ? (
                  <div className="space-y-2 font-normal">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        送信先メールアドレス <span className="text-rose-600">*</span>
                        <input
                          type="email"
                          value={directEmail}
                          onChange={(e) => setDirectEmail(e.target.value)}
                          placeholder="例: taro@example.com"
                          className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        宛名（お名前・任意）
                        <input
                          type="text"
                          value={directName}
                          onChange={(e) => setDirectName(e.target.value)}
                          placeholder="例: 山田 太郎（空欄時は「ご担当者」）"
                          className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        />
                      </label>
                    </div>
                    {directEmailTrimmed ? (
                      !isDirectEmailValid ? (
                        <p className="text-xs font-semibold text-rose-600">
                          有効なメールアドレス形式で入力してください（例: name@example.com）。
                        </p>
                      ) : matchedDirectContact ? (
                        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                          既存の連絡先が見つかりました：「{matchedDirectContact.full_name} 様」として送信します（重複登録はされません）。
                        </p>
                      ) : (
                        <p className="rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800">
                          未登録のメールアドレスです。送信時に連絡先へ自動登録して送信します。
                        </p>
                      )
                    ) : (
                      <p className="text-xs text-slate-500">
                        アドレスを直接入力すると、そのまま送信して連絡先リストにも自動登録します。
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <select
                      value={contactId}
                      onChange={(e) => {
                        userInteractedContactRef.current = true;
                        setContactId(e.target.value);
                      }}
                      className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                    >
                      <option value="">連絡先を選択してください</option>
                      {filteredContacts.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.full_name} · {companies[x.company_id || ''] || '未設定'} ·{' '}
                          {channel === 'both'
                            ? `${x.email ? 'メールあり' : 'メール未登録'} · ${x.line_user_id ? 'LINE連携' : 'LINE未連携'}`
                            : channel === 'email'
                            ? x.email || 'メール未登録'
                            : x.line_user_id
                            ? 'LINE連携'
                            : 'LINE未連携'}
                        </option>
                      ))}
                    </select>
                    {unregisteredEmailWarning && !contactId && (
                      <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs font-semibold text-amber-900 shadow-2xs">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>このメールアドレスは連絡先に未登録です。先に連絡先を登録するか、「メール」を選んで直接入力してください。</span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {kind === 'sales_outreach' && (
                <div className="md:col-span-2 space-y-2 rounded-xl border border-purple-200 bg-purple-50/50 p-3.5">
                  <label className="block text-xs font-bold text-purple-900">
                    営業メール種別（{contact?.company_id ? (companies[contact.company_id] || '選択中') + (' · 業種: ' + (companyIndustries[contact.company_id] || '一般・未設定')) : '送信先を選ぶと業種・社名を自動反映'}）
                    <select
                      value={salesStep}
                      onChange={(e) => {
                        const s = Number(e.target.value);
                        setSalesStep(Number.isFinite(s) ? s : 0);
                        applySalesStep(Number.isFinite(s) ? s : 0);
                      }}
                      className="mt-1 block w-full bg-white p-2.5 text-xs text-slate-900 rounded-lg border border-purple-200 focus:outline-none focus:border-purple-600"
                    >
                      <option value={0}>【一発直球提案】IT担当＋経営サポート「社外右腕」のご提案（単発メール）</option>
                      <option value={-1}>【モニター提案】1業種1社限定・特別モニター価格のご提案（単発メール）</option>
                      <option value={1}>【5ステップ初回】業界急所提起 ＆ 3分無料診断ギフト（送信後2〜5通目の自動追客可）</option>
                    </select>
                  </label>
                  <p className="text-[11px] text-purple-800">
                    ※ 送信時に署名（社名・住所・HP・Mail）と配信停止リンクが自動で付きます。見込み企業リストから一括・予約トリガー発火することもできます。
                  </p>
                  {salesStep === 1 && channel !== 'line' && (
                    <label className="flex items-start gap-2 rounded-lg border border-purple-200 bg-white p-2.5 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoFollowups}
                        onChange={(e) => setAutoFollowups(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-purple-600"
                      />
                      <span>
                        <strong className="text-purple-900">2通目以降も自動で送る</strong>
                        （第1通の3日・6日・9日・12日後、9〜18時に送信）
                        <span className="block text-[11px] text-slate-500">
                          返信・診断の回答・面談の予約・配信停止・不達があれば、残りは自動で止まります。1通だけ送る場合はチェックしないでください。
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              )}

              {(kind === 'form' || kind === 'diagnosis') && (
                <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                  公開フォーム
                  <select
                    value={formId}
                    onChange={(e) => {
                      setFormId(e.target.value);
                      const f = forms.find((x: any) => x.id === e.target.value);
                      if (f) setUrl(window.location.origin + '/f/' + encodeURIComponent(f.public_slug));
                    }}
                    className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                  >
                    <option value="">公開フォームを選択してください</option>
                    {forms.map((f: any) => (
                      <option key={f.id} value={f.id}>
                        {f.name} · {f.form_type === 'diagnosis' ? '診断フォーム' : f.form_type === 'consultation' ? '相談フォーム' : f.form_type === 'survey' ? 'アンケート' : 'フォーム'}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {kind === 'document' && (
                <>
                  <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                    書類の種類
                    <select
                      value={documentType}
                      onChange={(e) => {
                        userInteractedDocumentRef.current = true;
                        handleDocumentTypeChange(e.target.value as DocumentType);
                      }}
                      className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                    >
                      <option value="proposal">提案書（診断結果＋ご提案）</option>
                      <option value="estimate">見積書</option>
                      <option value="invoice">請求書</option>
                      <option value="contract">契約書</option>
                      <option value="monthly_report">月次報告書</option>
                      {(documentType === 'diagnosis_report' || docs.some((x) => documentCategory(x) === 'diagnosis_report')) && (
                        <option value="diagnosis_report">診断レポート（旧単体・互換）</option>
                      )}
                      <option value="other">その他</option>
                    </select>
                  </label>
                  <div className="md:col-span-2 space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      書類（{contact?.company_id ? (companies[contact.company_id] || '選択した会社') + 'の書類' : initialCompanyId ? (companies[initialCompanyId] || 'この会社') + 'の書類' : '送信先を選ぶと会社の書類で絞り込み'}・確定書類のみ送信可能）
                      <select
                        value={docId}
                        onChange={(e) => {
                          userInteractedDocumentRef.current = true;
                          setDocId(e.target.value);
                        }}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                      >
                        <option value="">書類を選択してください</option>
                        {availableDocs.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.title} · {({ draft: '作成中', awaiting_approval: '作成中', approved: '確定（送付可能）', queued: '送信待ち', sent: '送信済み', failed: '送信失敗', archived: '保管' } as Record<string, string>)[x.status] || x.status}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* 添付書類プレビューカード & アクション */}
                    {doc ? (
                      <div className="space-y-2">
                        <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <Paperclip className="w-4 h-4 text-purple-600 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-purple-950 truncate">{doc.title}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-white border border-purple-200 text-purple-700">
                                  {({ draft: '作成中', awaiting_approval: '作成中', approved: '確定（送付可能）', queued: '送信待ち', sent: '送信済み' } as Record<string, string>)[doc.status] || doc.status}
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-500 block truncate">
                                {contact?.company_id && companies[contact.company_id] ? `${companies[contact.company_id]} 宛` : ''} ·{' '}
                                {documentDeliveryFormat === 'web_link'
                                  ? 'メール内書類プレビュー ＋ Web確認URL ＋ PDFダウンロードURL送付'
                                  : 'PDFファイル直接添付 ＋ Web確認URL送付'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <a
                              href={`/api/documents/${encodeURIComponent(doc.id)}/pdf?download=1`}
                              download
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                              title="PDFファイルを直接ダウンロード確認"
                            >
                              <FileText className="w-3.5 h-3.5 text-slate-500" />
                              <span>PDF保存</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => setPreviewDocModal(doc)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-purple-300 text-purple-800 hover:bg-purple-100/80 text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                            >
                              <Eye className="w-3.5 h-3.5 text-purple-600" />
                              <span>書類をプレビュー</span>
                            </button>
                          </div>
                        </div>
                        {channel !== 'line' && (
                          <div className="rounded-xl border border-purple-200 bg-white p-3 space-y-1.5">
                            <label className="block text-[11px] font-bold text-slate-800">
                              メール送付形式
                              <select
                                value={documentDeliveryFormat}
                                onChange={(e) => setDocumentDeliveryFormat(e.target.value as DocumentDeliveryFormat)}
                                className="mt-1 block w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-purple-600 focus:bg-white focus:outline-none"
                              >
                                <option value="web_link">メール本文に書類表示 ＋ Web確認・PDFダウンロードURL（推奨）</option>
                                <option value="pdf_attachment">PDF（.pdf）をメール直接添付</option>
                              </select>
                            </label>
                          </div>
                        )}
                      </div>
                    ) : availableDocs.length === 0 ? (
                      <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                        <span>選択した会社には、この種類の書類がまだありません。</span>
                        {onNavigateTab && (
                          <button
                            type="button"
                            onClick={() => onNavigateTab('document_templates')}
                            className="font-bold text-purple-700 hover:underline shrink-0 cursor-pointer"
                          >
                            書類作成へ
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">
                        ※ 上記で書類を選択すると、内容のプレビュー確認ができます。
                      </div>
                    )}
                  </div>
                </>
              )}

              <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                {kind === 'document' ? '共有可能な書類URL' : kind === 'deal' || kind === 'customer_meeting' ? '面談案内URL（TimeRex予約URL）' : 'フォーム・案内URL'}
                <input value={url} onChange={(e) => setUrl(e.target.value)} className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs" placeholder="https://..." />
              </label>

              {(channel === 'email' || channel === 'both') && (
                <details className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <summary className="cursor-pointer text-xs font-bold text-slate-700 select-none">
                    差出人・返信先・詳細設定（現在: {senderSettings.fromName || '有限会社MST'} / {senderSettings.fromEmail || 'contact@mstcorp.info'}）
                  </summary>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <label className="md:col-span-2 text-xs font-semibold text-slate-700">
                      差出人名
                      <input
                        value={senderSettings.fromName}
                        onChange={(e) => setSenderSettings((x) => ({ ...x, fromName: e.target.value }))}
                        maxLength={100}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        placeholder="有限会社MST"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-700">
                      差出人メールアドレス
                      <input
                        type="email"
                        value={senderSettings.fromEmail}
                        onChange={(e) => setSenderSettings((x) => ({ ...x, fromEmail: e.target.value }))}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        placeholder="info@example.co.jp"
                      />
                      <span className="mt-1 block text-[11px] text-slate-500">送信元として認証済みのドメインを指定してください。</span>
                    </label>
                    <label className="text-xs font-semibold text-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="flex items-center gap-1.5">
                          返信先メールアドレス
                          {senderSettings.replyTo.trim() === (senderSettings.fromEmail || 'contact@mstcorp.info').trim() ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                              企業ドメイン（推奨）
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                              個別・緊急用
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {senderSettings.fromEmail && senderSettings.replyTo !== senderSettings.fromEmail && (
                            <button
                              type="button"
                              onClick={() => setSenderSettings((x) => ({ ...x, replyTo: x.fromEmail }))}
                              className="text-[10px] bg-purple-50 text-purple-700 hover:bg-purple-100 px-2 py-0.5 rounded font-semibold cursor-pointer border border-purple-200 transition-colors"
                            >
                              公式ドメインに戻す
                            </button>
                          )}
                          {senderSettings.replyTo !== 'mst.shikumikaizen@gmail.com' && (
                            <button
                              type="button"
                              onClick={() => setSenderSettings((x) => ({ ...x, replyTo: 'mst.shikumikaizen@gmail.com' }))}
                              className="text-[10px] bg-slate-100 text-slate-700 hover:bg-slate-200 px-2 py-0.5 rounded font-medium cursor-pointer border border-slate-300 transition-colors"
                            >
                              緊急用：個人Gmailに切替
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="email"
                        value={senderSettings.replyTo}
                        onChange={(e) => setSenderSettings((x) => ({ ...x, replyTo: e.target.value }))}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                        placeholder="返信先を変更する場合に入力（任意）"
                      />
                    </label>
                    <div className="md:col-span-2">
                      <button
                        type="button"
                        disabled={savingSenderSettings}
                        onClick={() => void saveSenderSettings()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingSenderSettings ? '保存中…' : '差出人既定値を保存'}
                      </button>
                    </div>
                  </div>
                </details>
              )}

              {templateChannel === 'email' && (
                <div className="md:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      メール文例ストック（任意引用）
                    </label>
                    <button
                      type="button"
                      onClick={() => setScreen('templates')}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 hover:text-purple-800 cursor-pointer"
                    >
                      <Library className="h-3.5 w-3.5" />
                      <span>文例・LINE素材ストックを開く</span>
                    </button>
                  </div>
                  <select
                    value={selectedEmailTemplateId}
                    onChange={(e) => chooseEmailTemplate(e.target.value)}
                    className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                  >
                    <option value="">現在の送信種別（{labels[kind]}）の標準初期文面</option>
                    {emailTemplates
                      .filter((x) => {
                        if (x.channel !== 'email') return false;
                        const key = String(x.template_key || '').trim();
                        const trimmedName = String(x.name || '').trim();
                        return key.startsWith('tpl_') || Boolean(trimmedName && trimmedName !== key);
                      })
                      .map((x: any) => (
                        <option key={x.id} value={x.id}>
                          {x.name?.trim() || x.template_key}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {templateChannel === 'line' && (
                <div className="md:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      LINE文例・素材ストック（任意引用）
                    </label>
                    <button
                      type="button"
                      onClick={() => setScreen('templates')}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 hover:text-purple-800 cursor-pointer"
                    >
                      <Library className="h-3.5 w-3.5" />
                      <span>文例・LINE素材ストックを開く</span>
                    </button>
                  </div>
                  <select
                    value={selectedLineTemplateId}
                    onChange={(e) => chooseLineTemplate(e.target.value)}
                    className="block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                  >
                    <option value="">現在の送信種別（{labels[kind]}）の標準テキスト</option>
                    {lineTemplates.map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {x.name}（{x.reply_type === 'text' ? 'テキスト' : x.reply_type === 'image' ? '画像' : x.reply_type === 'video' ? '動画' : 'Flex'}）
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* ページ表示時の件名・本文欄（ドロワー表示時は上部に既に配置されているため非表示） */}
              {variant === 'page' && (
                <>
                  {templateChannel === 'email' && (
                    <div className="md:col-span-2">
                      <label className="text-xs font-semibold text-slate-700">件名</label>
                      <input
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 focus:bg-white focus:border-purple-600 focus:outline-none shadow-2xs"
                        placeholder="件名を入力..."
                      />
                      <PlaceholderAssist text={subject} onInsert={(token) => setSubject((curr) => curr + token)} />
                    </div>
                  )}

                  {(kind === 'deal' || kind === 'customer_meeting') && (
                    <div className="md:col-span-2 flex flex-wrap items-center gap-3">
                      <p className="text-xs text-slate-500">
                        予約ページURL: <span className="text-purple-700 font-mono font-medium">{bookingUrl || 'https://timerex.net/s/mstcorp/c3dd3eea'}</span>
                        {!bookingUrl && <span className="text-[10px] text-slate-400 ml-1">（標準TimeRex）</span>}
                      </p>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-slate-500 font-medium">ビデオ会議:</span>
                        <button
                          type="button"
                          onClick={() => setVideoTool('google_meet')}
                          className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                            videoTool === 'google_meet'
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          Google Meet
                        </button>
                        <button
                          type="button"
                          onClick={() => setVideoTool('zoom')}
                          className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                            videoTool === 'zoom'
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          Zoom
                        </button>
                        <span className="text-slate-400 text-[11px]">（TimeRex側の設定と合わせてください）</span>
                      </div>
                    </div>
                  )}

                  {channel === 'both' && (
                    <div className="md:col-span-2 flex items-center gap-2 rounded-xl bg-purple-50/50 p-2.5 text-xs text-slate-700 border border-purple-200">
                      <span className="font-semibold text-purple-900">編集対象:</span>
                      <button
                        type="button"
                        onClick={() => setTemplateChannel('email')}
                        className={`rounded-lg px-3 py-1 font-semibold transition cursor-pointer text-xs ${templateChannel === 'email' ? 'bg-purple-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}
                      >
                        メール文面
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateChannel('line')}
                        className={`rounded-lg px-3 py-1 font-semibold transition cursor-pointer text-xs ${templateChannel === 'line' ? 'bg-purple-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}
                      >
                        LINE文面
                      </button>
                      <span className="text-slate-500 text-[11px]">※メールとLINEで別々の文面を設定・送信できます</span>
                    </div>
                  )}

                  {(templateChannel !== 'line' || !selectedLineTemplate || selectedLineTemplate.reply_type === 'text') && (
                    <div className="md:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label className="text-xs font-semibold text-slate-700">本文</label>
                          {(kind === 'document' || kind === 'form' || kind === 'diagnosis') && (
                            <span className="text-xs font-medium text-purple-700">
                              保存対象: {kind === 'document' ? doc?.title || '共通書類テンプレート' : form?.name || '共通テンプレート'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEmailTemplateId('');
                              setSelectedLineTemplateId('');
                              if (templateChannel === 'email') setSubject('');
                              setBody('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                            title="現在の件名・本文を真っさらな白紙状態にクリアします"
                          >
                            <Eraser className="h-3.5 w-3.5 text-slate-500" />
                            <span>白紙に戻す</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsComposerExpanded(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                            title="文面作成エリアを画面全体へ大きく広げて入力します"
                          >
                            <Maximize2 className="h-3.5 w-3.5 text-purple-600" />
                            <span>全画面で入力</span>
                          </button>
                        </div>
                      </div>
                      <textarea
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        rows={12}
                        className="mt-1 block w-full min-h-[260px] resize-y rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-900 font-sans leading-relaxed focus:bg-white focus:border-purple-600 focus:outline-none shadow-2xs"
                        placeholder="本文を入力してください（白紙から入力する場合は「自由作成」または上の「白紙に戻す」をご利用ください）..."
                      />
                      <PlaceholderAssist text={body} onInsert={(token) => setBody((curr) => curr + token)} />
                    </div>
                  )}
                </>
              )}

              {(channel === 'email' || channel === 'both') && (
                <div className="md:col-span-2">
                  <EmailAttachmentsPicker
                    attachments={attachments}
                    onChange={setAttachments}
                    onUploadingChange={setUploadingAttachments}
                    availableCustomerDocs={docs.filter((d) => !selectedCompanyId || d.company_id === selectedCompanyId)}
                    excludedDocId={kind === 'document' && documentDeliveryFormat === 'pdf_attachment' ? doc?.id || null : null}
                    isEmailAndLineBoth={channel === 'both'}
                  />
                </div>
              )}

              <details className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <summary className="cursor-pointer text-xs font-semibold text-slate-600 select-none">
                  送信根拠・署名についての補足
                </summary>
                <div className="mt-2.5 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    送信根拠（同意・業務連絡記録）
                    <input
                      value={basis}
                      onChange={(e) => setBasis(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"
                    />
                  </label>
                  {templateChannel === 'email' && (
                    <p className="text-[11px] text-slate-500">
                      ※ メール送信時は末尾に統一署名（有限会社MST）が自動付与されます。
                    </p>
                  )}
                </div>
              </details>
            </div>
          )}

          {/* ページ表示時の下部アクションボタン（ドロワー表示時は上部に既に配置されているため非表示） */}
          {variant === 'page' && (
            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void save()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shadow-2xs"
              >
                <Save className="h-4 w-4" />
                テンプレート保存（{templateChannel === 'email' ? 'メール' : 'LINE'}）
              </button>
              {!preview ? (
                <button
                  type="button"
                  disabled={uploadingAttachments}
                  onClick={() => {
                    setError('');
                    if (isDirectEmailMode) {
                      if (!isDirectEmailValid) {
                        setError('直接送信するメールアドレスを正しく入力してください（例: taro@example.com）。');
                        return;
                      }
                    } else if (!contact) {
                      setError('送信先を選択してください。');
                      return;
                    }
                    if (kind === 'document' && !doc) {
                      setError('送信する書類を選択してください。');
                      return;
                    }
                    if ((kind === 'form' || kind === 'diagnosis') && !form) {
                      setError('フォームを選択してください。');
                      return;
                    }
                    setPreview(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-purple-700 shadow-xs shadow-purple-600/20 cursor-pointer disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  {uploadingAttachments ? '添付アップロード中…' : '送信プレビューを確認'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || uploadingAttachments}
                  onClick={() => void send()}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{busy ? '送信中…' : uploadingAttachments ? '添付アップロード中…' : '確定して送信する'}</span>
                </button>
              )}
              {uploadingAttachments && (
                <span className="text-[11px] text-amber-700 self-center">
                  ※ 添付ファイルのアップロードが完了すると押せます
                </span>
              )}
            </div>
          )}

          {preview && (
            <div className="rounded-2xl border-2 border-slate-300 bg-white p-5 space-y-4 shadow-md">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-600 text-white shadow-2xs">
                    <Eye className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm">送信直前プレビュー（差込変数反映済み）</h3>
                    <p className="text-xs text-slate-600">
                      変数（お名前・会社名・書類名・URL等）がすべて実データに置き換わった実際の表示です
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreview(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-950 cursor-pointer shadow-2xs"
                  >
                    <X className="h-3.5 w-3.5" />
                    プレビューを閉じる
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void send()}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {busy ? '送信中…' : '確定して送信する'}
                  </button>
                </div>
              </div>

              {(channel === 'email' || channel === 'both') && (
                <div className="rounded-xl border border-slate-300 bg-white shadow-xs overflow-hidden">
                  {/* メールクライアント風ヘッダー */}
                  <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-slate-800">
                        <Mail className="h-4 w-4 text-blue-600 shrink-0" />
                        <span className="font-bold text-slate-900">メール送信プレビュー</span>
                      </div>
                      <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-blue-700 font-bold text-[10px]">
                        公式メール送信
                      </span>
                    </div>

                    <div className="grid gap-1.5 text-xs text-slate-700 pt-1">
                      <div className="flex items-baseline gap-2">
                        <span className="w-16 shrink-0 font-bold text-slate-700">差出人:</span>
                        <span className="text-slate-900 font-medium">
                          <strong className="font-bold text-slate-950">{senderSettings.fromName}</strong> &lt;{senderSettings.fromEmail || '未設定'}&gt;
                          {senderSettings.replyTo.trim() && (
                            <span className="text-slate-600 ml-2">（返信先: {senderSettings.replyTo}）</span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="w-16 shrink-0 font-bold text-slate-700">宛先:</span>
                        <span className="text-slate-900 font-medium">
                          <strong className="font-bold text-slate-950">{effectiveContact?.full_name || 'ご担当者'} 様</strong>
                          {effectiveContact?.email ? (
                            <span className="text-slate-700 font-mono ml-1.5">&lt;{effectiveContact.email}&gt;</span>
                          ) : (
                            <span className="ml-1.5 text-rose-600 font-bold">⚠️ メールアドレス未登録</span>
                          )}
                          {isDirectEmailMode && !matchedDirectContact && isDirectEmailValid && (
                            <span className="ml-2 rounded-md border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700">
                              送信時に連絡先へ自動登録
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 pt-1 border-t border-slate-200">
                        <span className="w-16 shrink-0 font-bold text-slate-700">件名:</span>
                        <span className="text-[14px] font-bold text-slate-950">
                          {fill(selectedEmailTemplate?.subject || (templateChannel === 'email' ? subject : resolveTemplate('email')?.subject || ''), vals)}
                        </span>
                      </div>
                    </div>

                    {/* 添付書類表示 */}
                    {kind === 'document' && doc && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-purple-200 bg-purple-50/70 px-3 py-2 text-xs text-slate-800">
                        <div className="flex items-center gap-2 min-w-0">
                          <Paperclip className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                          <span className="font-bold text-slate-900 shrink-0">送付書類:</span>
                          <span className="font-semibold text-purple-900 truncate">{doc.title}</span>
                          <span className="inline-block px-1.5 py-0.5 rounded bg-purple-200 text-purple-900 font-bold text-[10px]">
                            {documentDeliveryFormat === 'web_link'
                              ? 'メール内書類表示＋Web/PDFリンク'
                              : 'PDF直接添付'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`/api/documents/${encodeURIComponent(doc.id)}/pdf?download=1`}
                            download
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer shadow-2xs transition-colors"
                            title="PDFファイルの事前保存確認"
                          >
                            <FileText className="w-3.5 h-3.5 text-slate-500" />
                            <span>PDF保存</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => setPreviewDocModal(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-purple-300 text-purple-700 hover:bg-purple-100 text-xs font-bold cursor-pointer shadow-2xs transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>書類プレビュー</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* ユーザー添付ファイル一覧 */}
                    {attachments.length > 0 && (
                      <div className="mt-2 rounded-lg border border-purple-200 bg-purple-50/70 px-3 py-2 text-xs text-slate-800 space-y-1.5">
                        <div className="flex items-center gap-1.5 font-bold text-purple-950">
                          <Paperclip className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                          <span>メール添付ファイル（{attachments.length}件）</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {attachments.map((att) => (
                            <span
                              key={att.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-purple-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800"
                            >
                              <FileText className="w-3 h-3 text-purple-600 shrink-0" />
                              <span className="truncate max-w-[200px]">{att.filename}</span>
                              <span className="text-[10px] text-slate-400">
                                {att.document_id ? 'PDF生成' : formatAttachmentSize(att.size)}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* メール本文プレビュー（サーバーと同一のロゴ入りHTML署名プレビューを含む） */}
                  <div className="p-6 bg-white">
                    <div className="font-sans text-sm leading-relaxed text-slate-900 selection:bg-purple-100">
                      {(() => {
                        const rawPreview = fill(
                          kind === 'document' && documentCategory(doc) === 'contract'
                            ? ensureContractReplySection(selectedEmailTemplate?.body_text || (templateChannel === 'email' ? body : resolveTemplate('email')?.body_text || ''))
                            : selectedEmailTemplate?.body_text || (templateChannel === 'email' ? body : resolveTemplate('email')?.body_text || ''),
                          vals,
                        );
                        const isTransactionalPreview = ['document', 'diagnosis', 'form', 'deal', 'customer_meeting'].includes(kind);
                        return (
                          <EmailHtmlPreviewCard
                            body={rawPreview}
                            senderEmail={senderSettings.fromEmail || 'contact@mstcorp.info'}
                            unsubscribeUrl={isTransactionalPreview ? undefined : '（送信時に連絡先専用の配信停止URLを自動付与）'}
                            embeddedDocument={
                              kind === 'document' && doc && documentDeliveryFormat === 'web_link'
                                ? {
                                    title: doc.title,
                                    documentType: documentCategory(doc),
                                    bodyHtml: doc.body_html,
                                    docUrl: vals.document_url,
                                    pdfUrl: vals.pdf_download_url || vals.PDFダウンロードURL,
                                  }
                                : null
                            }
                          />
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}

              {(channel === 'line' || channel === 'both') && (
                <div className="rounded-xl border border-slate-300 bg-white shadow-xs overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <MessageSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-900">LINE送信プレビュー</span>
                      <span className="text-slate-600 text-xs">（宛先: {effectiveContact?.full_name || 'ご担当者'} 様）</span>
                    </div>
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-emerald-700 font-bold text-[10px]">
                      LINE Messaging API 送信
                    </span>
                  </div>

                  <div className="p-4 bg-slate-50">
                    <LineMessagePreview
                      type={selectedLineTemplate?.reply_type || 'text'}
                      title={selectedLineTemplate?.name || 'LINE送信内容'}
                      payload={
                        selectedLineTemplate
                          ? fillPayload(selectedLineTemplate.payload)
                          : { text: fill(templateChannel === 'line' ? body : resolveTemplate('line')?.body_text || '', vals) }
                      }
                    />
                  </div>
                </div>
              )}

              {/* 下部アクション */}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setPreview(false)}
                  className="text-xs text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                >
                  ← プレビューを閉じて編集に戻る
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void send()}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {busy ? '送信中…' : '確定して送信する'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* 画面3: テンプレート保管庫（全社マスター） */}
      {screen === 'templates' && (
        <CommunicationTemplateLibraryView />
      )}

      {/* 画面4: 全社送信履歴 */}
      {screen === 'history' && <CommunicationOutboxHistoryView />}

      {/* 画面5: 対象リスト（配信セグメント） */}
      {screen === 'segments' && (
        <Suspense
          fallback={
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              対象リストを読み込み中…
            </div>
          }
        >
          <LazySalesOperationsWorkspace tab="segments" hidePageTitle />
        </Suspense>
      )}

      {/* 添付書類プレビューモーダル */}
      {previewDocModal && (
        <DocumentPreviewModal
          document={previewDocModal}
          companyName={previewDocModal.company_id ? companies[previewDocModal.company_id] : undefined}
          onClose={() => setPreviewDocModal(null)}
        />
      )}

      {/* 全画面コンポーザー（Portal経由でドロワー幅に制約されず展開） */}
      {isComposerExpanded &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="メッセージ全画面入力"
            className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 flex flex-col"
          >
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full h-full flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-900">
                      メッセージ全画面エディタ（{templateChannel === 'email' ? 'メール' : 'LINE'}）
                    </span>
                    {contact && (
                      <span className="text-xs text-slate-600">
                        宛先: <strong className="text-slate-900">{contact.full_name} 様</strong>
                        {companies[contact.company_id || ''] ? `（${companies[contact.company_id || '']}）` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEmailTemplateId('');
                      setSelectedLineTemplateId('');
                      if (templateChannel === 'email') setSubject('');
                      setBody('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Eraser className="h-3.5 w-3.5 text-slate-500" />
                    <span>白紙に戻す</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsComposerExpanded(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                    title="元の入力画面に戻ります（Esc）"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    <span>元に戻す（Esc）</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col gap-3 p-5 overflow-hidden">
                {templateChannel === 'email' && (
                  <div className="shrink-0">
                    <label className="text-xs font-semibold text-slate-700 block mb-1">件名</label>
                    <input
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:bg-white focus:border-purple-600 focus:outline-none"
                      placeholder="件名を入力..."
                    />
                  </div>
                )}

                <div className="flex-1 min-h-0 flex flex-col">
                  <label className="text-xs font-semibold text-slate-700 block mb-1 shrink-0">本文</label>
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className="flex-1 min-h-0 w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-900 font-sans leading-relaxed focus:bg-white focus:border-purple-600 focus:outline-none"
                    placeholder="本文を入力してください..."
                  />
                </div>

                <div className="shrink-0 space-y-1.5">
                  <PlaceholderAssist text={body} onInsert={(token) => setBody((curr) => curr + token)} />
                  {templateChannel === 'email' && (
                    <p className="text-[11px] text-slate-500">
                      ※ メール送信時は末尾に統一署名（有限会社MST・住所・HP・Mail）が自動付与されます。
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};