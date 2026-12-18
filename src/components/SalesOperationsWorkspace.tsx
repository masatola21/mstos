import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSupabase, getAuthHeaders } from '../lib/supabaseClient';
import { getViewCache, setViewCache } from '../utils/viewDataCache';
import { InlineDeleteButton } from './InlineDeleteButton';
import { ManagedContract, ManagedInvoice } from '../types/matrix';
import { FileText, Plus, RefreshCw, Receipt, Wrench, Trash2, Calendar, Sparkles, CheckCircle2, AlertCircle, X, ChevronRight, ChevronDown, Send, Search, Download, History, Mail, MessageSquare, Building2, User, ExternalLink, Eye, Pencil } from 'lucide-react';
import { CustomerSupportWorkspace } from './CustomerSupportWorkspace';
import { ListSkeleton } from './common/LoadingSkeleton';
import { HelpTip } from './common/HelpTip';
import { readUrlSubTab, writeUrlSubTab } from '../utils/workspaceRoutePersistence';
import type { TaskItem } from '../types';
import { formatHumanError } from '../utils/humanErrorMessage';
import {
  fetchRecurringCandidates,
  generateRecurringInvoices,
  getCurrentTargetMonth,
  formatTargetMonthLabel,
  RecurringCandidate,
  RecurringSummary,
} from '../services/recurringInvoiceService';
import { getEndOfNextMonthDate } from '../utils/billingUtils';
import { formatJapaneseDate } from '../utils/date';
import { ensureCustomerRegisteredFromPaidInvoice } from '../services/paidInvoiceCustomerSync';
import { executeDealWonAutomation, reconcilePendingWonDeals } from '../services/dealWonAutomationService';
import { dedupeRecordsById, findOpsDuplicateGroups, normalizeContractUiStatus, normalizeInvoiceUiStatus } from '../utils/operationsDedup';
import {
  DOCUMENT_TYPE_LABELS,
  filterDocuments,
  getDocumentStatusLabel,
  groupDocumentsByCustomer,
  normalizeDocumentStatus,
  resolveDocumentContactName,
  resolveEffectiveDocumentType,
  summarizeOutboxByDocument,
  type DocumentCompanyRef,
  type DocumentContactRef,
  type DocumentOutboxLog,
  type DocumentRecordLike,
  type DocumentStatusFilter,
  type EffectiveDocumentType,
} from '../utils/documentManagement';
import {
  buildPaidInvoicesCsv,
  filterPaidInvoicesByMonth,
  formatYearMonthLabel,
  getInvoiceAmounts,
  getPaidMonthKey,
  getUnpaidMonthKey,
} from '../utils/monthlyRevenue';

type WorkspaceTab = 'segments' | 'documents' | 'operations';
type Segment = { id: string; name: string; entity_type: string; conditions: { field?: string; operator?: string; value?: string } | null; created_at?: string };
type RecordRow = Record<string, any>;

const entityOptions = [
  ['companies', '会社'], ['contacts', '連絡先'], ['prospects', '見込み企業'],
  ['leads', 'リード'], ['deals', '商談'], ['customers', '顧客'],
] as const;
const segmentConditionFields: Record<string, string[]> = {
  contacts: ['source', 'preferred_channel', 'role_title'],
  companies: ['industry'],
  prospects: ['status', 'source', 'approach_method', 'target_flag'],
  leads: ['status', 'inquiry_type', 'source', 'priority_channel'],
  deals: ['proposal_status', 'proposal_type'],
  customers: ['contract_status'],
};
const segmentConditionFieldLabels: Record<string, string> = {
  source: '流入元',
  preferred_channel: '希望する連絡手段',
  role_title: '役職',
  industry: '業種',
  status: '状況',
  inquiry_type: '希望内容（資料請求/相談）',
  approach_method: 'アプローチ方法',
  target_flag: '対象フラグ',
  service_type: '希望サービス',
  priority_channel: '優先する連絡手段',
  proposal_status: '提案状況',
  proposal_type: '提案の種類',
  contract_status: '契約状況',
};
const segmentConditionFieldHelp: Record<string, string> = {
  source: 'どこから問い合わせ・登録したか（例：ウェブサイト、紹介）',
  preferred_channel: '連絡先が希望する連絡方法（例：メール、電話）',
  role_title: '連絡先の役職・担当（例：代表、営業担当）',
  industry: '会社の業種（例：飲食、不動産）',
  status: '現在の対応状況（例：新規、対応中）',
  approach_method: '見込み企業への接触方法（例：電話、メール）',
  target_flag: '対象にするかどうかの設定値',
  service_type: 'リードが希望するサービス（例：集客支援）',
  priority_channel: '優先する連絡方法（例：メール、電話）',
  proposal_status: '提案の進み具合（例：準備中、提出済み）',
  proposal_type: '提案の種類（例：新規提案、更新提案）',
  contract_status: '契約の状態（例：有効、終了）',
};
const opsTabs = [
  { key: 'contracts', label: '契約', table: 'customer_contracts', icon: FileText },
  { key: 'invoices', label: '請求', table: 'customer_invoices', icon: Receipt },
  { key: 'services', label: '顧問・構築支援', table: 'customer_service_engagements', icon: Wrench },
] as const;

const contractStatusLabels: Record<string, string> = {
  draft: '未締結（締結待ち）',
  under_review: '未締結（締結待ち）',
  sent: '未締結（締結待ち）',
  signed: '締結済み',
  active: '締結済み',
  expired: '終了・解約',
  canceled: '終了・解約',
};
const invoiceStatusLabels: Record<string, string> = {
  draft: '未発行（下書き）',
  awaiting_approval: '未発行（下書き）',
  issued: '請求済み（入金待ち）',
  paid: '入金済み',
  overdue: '期限超過（未入金）',
  canceled: '取消',
};

const localDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const defaultInvoiceDueDate = (date = new Date()) => getEndOfNextMonthDate(date);

interface Props { tab: WorkspaceTab; hidePageTitle?: boolean; initialOpsTab?: (typeof opsTabs)[number]['key']; initialSupportSection?: 'overview' | 'meetings' | 'tasks' | 'delivery'; companyId?: string; leadId?: string; dealId?: string; onClearCompanyFilter?: () => void; onOperationalRecordsChange?: (contracts: ManagedContract[], invoices: ManagedInvoice[]) => void; onMilestoneReached?: (event: { engagementId: string; milestoneId: string; milestoneTitle: string; companyId?: string; companyName?: string }) => void; onContractSigned?: (event: { id: string; title: string; companyId?: string; companyName?: string; amount?: number }) => void; onInvoiceOverdue?: (event: { id: string; title: string; invoiceNumber?: string; companyId?: string; companyName?: string; amount?: number; dueDate?: string }) => void; onDeleteContract?: (id: string) => Promise<void>; onDeleteInvoice?: (id: string) => Promise<void>; invoices?: ManagedInvoice[]; tasks?: TaskItem[]; onCreateTask?: (task: Omit<TaskItem, 'id' | 'createdAt' | 'updatedAt'>) => void; onUpdateTask?: (task: TaskItem) => void; onDeleteTask?: (id: string) => Promise<void> | void; onOpenInvoiceDocuments?: (companyId: string, documentId?: string) => void; onNavigateTab?: (tab: string, context?: { companyId?: string; documentId?: string; dealId?: string; sendKind?: 'form' | 'deal' | 'customer_meeting' | 'document' | 'announcement' }) => void; onEditDocument?: (doc: RecordRow) => void; onCreateNewDocument?: () => void; }

interface SalesOpsCacheSnapshot {
  segments?: Segment[];
  documents?: RecordRow[];
  companies?: RecordRow[];
  contacts?: DocumentContactRef[];
  docOutboxLogs?: DocumentOutboxLog[];
  catalogProducts?: RecordRow[];
  deals?: RecordRow[];
  savedContracts?: RecordRow[];
  records?: RecordRow[];
}

export const SalesOperationsWorkspace: React.FC<Props> = ({ tab, hidePageTitle = false, initialOpsTab, initialSupportSection, companyId, leadId, dealId, onClearCompanyFilter, onOperationalRecordsChange, onMilestoneReached, onContractSigned, onInvoiceOverdue, onDeleteContract, onDeleteInvoice, invoices = [], tasks = [], onCreateTask, onUpdateTask, onDeleteTask, onOpenInvoiceDocuments, onNavigateTab, onEditDocument, onCreateNewDocument }) => {
  const initialOpsTabValue: (typeof opsTabs)[number]['key'] =
    initialOpsTab || readUrlSubTab<(typeof opsTabs)[number]['key']>('opsTab', ['contracts', 'invoices', 'services'], 'contracts');
  const buildScopeKey = (opsTabVal: string) =>
    `sales_ops:${tab}:${opsTabVal}:${companyId || ''}:${leadId || ''}:${dealId || ''}`;
  const initialCacheRef = useRef<SalesOpsCacheSnapshot | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = getViewCache<SalesOpsCacheSnapshot>(buildScopeKey(initialOpsTabValue));
  }
  const initialCache = initialCacheRef.current;

  const [segments, setSegments] = useState<Segment[]>(() => initialCache?.segments || []);
  const [documents, setDocuments] = useState<RecordRow[]>(() => initialCache?.documents || []);
  const [companies, setCompanies] = useState<RecordRow[]>(() => initialCache?.companies || []);
  const [catalogProducts, setCatalogProducts] = useState<RecordRow[]>(() => initialCache?.catalogProducts || []);
  const [deals, setDeals] = useState<RecordRow[]>(() => initialCache?.deals || []);
  const [savedContracts, setSavedContracts] = useState<RecordRow[]>(() => initialCache?.savedContracts || []);
  const [recordProductId, setRecordProductId] = useState('');
  const [recordDealId, setRecordDealId] = useState('');
  const [recordContractId, setRecordContractId] = useState('');
  const [previewModalDoc, setPreviewModalDoc] = useState<RecordRow | null>(null);
  const [pendingDeleteDocumentId, setPendingDeleteDocumentId] = useState('');
  const [records, setRecords] = useState<RecordRow[]>(() => initialCache?.records || []);
  const [activeOpsTab, setActiveOpsTab] = useState<(typeof opsTabs)[number]['key']>(initialOpsTabValue);

  useEffect(() => {
    if (initialOpsTab) setActiveOpsTab(initialOpsTab);
  }, [initialOpsTab]);
  useEffect(() => {
    if (tab === 'operations') {
      writeUrlSubTab('opsTab', activeOpsTab);
    }
  }, [tab, activeOpsTab]);
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedOpsRecordId, setSelectedOpsRecordId] = useState<string | null>(null);
  const [confirmDeleteOps, setConfirmDeleteOps] = useState<{ recordId: string; step: 1 | 2 } | null>(null);

  useEffect(() => {
    setSelectedOpsRecordId(null);
    setConfirmDeleteOps(null);
  }, [activeOpsTab, tab]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [segmentName, setSegmentName] = useState('');
  const [entityType, setEntityType] = useState<string>('contacts');
  const [filterField, setFilterField] = useState('source');
  const [filterValue, setFilterValue] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [recordTitle, setRecordTitle] = useState('');
  const [recordCompany, setRecordCompany] = useState('');
  const [recordAmount, setRecordAmount] = useState('');
  const [recordDate, setRecordDate] = useState('');
  const [serviceType, setServiceType] = useState<'retainer'|'implementation_support'>('retainer');
  const [recordBillingType, setRecordBillingType] = useState<'recurring'|'initial'|'one_time'>('recurring');
  const [contractType, setContractType] = useState<'service_agreement'|'retainer'|'nda'|'other'>('service_agreement');
  const [creatingDocumentId, setCreatingDocumentId] = useState<string | null>(null);
  const [milestoneDrafts, setMilestoneDrafts] = useState<Record<string, string>>({});
  const [previewSegmentId, setPreviewSegmentId] = useState('');
  const [previewRows, setPreviewRows] = useState<RecordRow[]>([]);

  // ─── 月次定期請求（MRR自動起票）State ───
  const [recurringMonth, setRecurringMonth] = useState<string>(getCurrentTargetMonth());
  const [recurringCandidates, setRecurringCandidates] = useState<RecurringCandidate[]>([]);
  const [recurringSummary, setRecurringSummary] = useState<RecurringSummary | null>(null);
  const [recurringModalOpen, setRecurringModalOpen] = useState(false);
  const [selectedContractIds, setSelectedContractIds] = useState<string[]>([]);
  const [recurringIssueDate, setRecurringIssueDate] = useState<string>('');
  const [recurringDueDate, setRecurringDueDate] = useState<string>('');
  const [isGeneratingRecurring, setIsGeneratingRecurring] = useState(false);
  const [loadingRecurring, setLoadingRecurring] = useState(false);
  const [isMergingDuplicates, setIsMergingDuplicates] = useState(false);

  // ─── 書類管理（顧客別・検索・ステータス・隅の送信状況）State ───
  const [contacts, setContacts] = useState<DocumentContactRef[]>(() => initialCache?.contacts || []);
  const [docOutboxLogs, setDocOutboxLogs] = useState<DocumentOutboxLog[]>(() => initialCache?.docOutboxLogs || []);
  const [docSearchQuery, setDocSearchQuery] = useState('');
  const [docStatusFilter, setDocStatusFilter] = useState<DocumentStatusFilter>('all');
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | EffectiveDocumentType>('all');
  const [groupDocsByCustMode, setGroupDocsByCustMode] = useState<boolean>(true);
  const [collapsedCustomerGroups, setCollapsedCustomerGroups] = useState<Record<string, boolean>>({});
  const [openOutboxDocId, setOpenOutboxDocId] = useState<string>('');

  // ─── 請求経理（月次入金集計・入金日編集・CSV出力）State ───
  const [accountingMonth, setAccountingMonth] = useState<string>('all');
  const [invoiceScopeFilter, setInvoiceScopeFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [updatingPaidDateId, setUpdatingPaidDateId] = useState<string>('');

  const selectedOps = opsTabs.find((item) => item.key === activeOpsTab) || opsTabs[0];
  const opsDuplicateGroups = useMemo(
    () => findOpsDuplicateGroups(activeOpsTab, records),
    [activeOpsTab, records],
  );
  const totalExtraDuplicateRows = useMemo(
    () => opsDuplicateGroups.reduce((sum, g) => sum + g.duplicates.length, 0),
    [opsDuplicateGroups],
  );

  const loadRecurringCandidates = async (month: string) => {
    setLoadingRecurring(true);
    try {
      const res = await fetchRecurringCandidates(month);
      setRecurringSummary(res.summary);
      setRecurringCandidates(res.candidates);
      // 未請求のものを初期選択
      const unbilledIds = res.candidates.filter((c) => !c.alreadyBilled).map((c) => c.contractId);
      setSelectedContractIds(unbilledIds);
      // 日付の初期化（発行日は当月1日、支払期日は翌月末日）
      const issueDateStr = `${month}-01`;
      setRecurringIssueDate(issueDateStr);
      setRecurringDueDate(getEndOfNextMonthDate(issueDateStr));
    } catch (err: any) {
      console.warn('loadRecurringCandidates error:', err);
    } finally {
      setLoadingRecurring(false);
    }
  };

  useEffect(() => {
    if (tab === 'operations' && activeOpsTab === 'invoices') {
      void loadRecurringCandidates(recurringMonth);
    }
  }, [tab, activeOpsTab, recurringMonth]);

  const handleGenerateRecurring = async () => {
    if (selectedContractIds.length === 0) {
      setError('発行対象の契約を1件以上選択してください。');
      return;
    }
    setIsGeneratingRecurring(true);
    setError('');
    try {
      const res = await generateRecurringInvoices({
        targetMonth: recurringMonth,
        contractIds: selectedContractIds,
        issueDate: recurringIssueDate,
        dueDate: recurringDueDate,
      });
      setNotice(`【${formatTargetMonthLabel(recurringMonth)}】定期請求書を ${res.generatedCount}件 一括生成しました。（スキップ: ${res.skippedCount}件）`);
      setRecurringModalOpen(false);
      await Promise.all([load(), loadRecurringCandidates(recurringMonth)]);
    } catch (err: any) {
      setError(err.message || '定期請求書の生成に失敗しました。');
    } finally {
      setIsGeneratingRecurring(false);
    }
  };

  useEffect(() => {
    if (!formOpen || activeOpsTab === 'services') return;
    const supabase = getSupabase();
    setRecordCompany(companyId || '');
    setRecordDate(activeOpsTab === 'invoices' ? defaultInvoiceDueDate() : localDateString());
    setRecordTitle(activeOpsTab === 'invoices' ? '請求書' : '契約書');
    setRecordDealId(dealId || '');
    setRecordProductId('');
    setRecordContractId('');
    if (!dealId || !supabase) { setRecordAmount(''); return; }
    let cancelled = false;
    void supabase.from('deals').select('*').eq('id', dealId).maybeSingle().then(({data}) => {
      if (cancelled || !data) return;
      setRecordTitle(data.proposal_plan_name || (activeOpsTab === 'invoices' ? '請求書' : '契約書'));
      setRecordAmount(data.total_amount == null ? '' : String(data.total_amount));
      setRecordProductId(data.product_id || '');
      setRecordCompany(data.company_id || '');
    });
    return () => { cancelled = true; };
  }, [formOpen, activeOpsTab, dealId]);

  const loadSeqRef = useRef(0);

  const executeLoad = async (opts?: { silent?: boolean }) => {
    const supabase = getSupabase();
    if (!supabase) { setError('データベースに接続できません。'); return; }
    const scopeKey = buildScopeKey(activeOpsTab);
    const seq = ++loadSeqRef.current;
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    setError('');
    try {
      if (tab === 'segments') {
        const { data, error: queryError } = await supabase.from('crm_segments').select('*').order('created_at', { ascending: false });
        if (seq !== loadSeqRef.current) return;
        if (queryError) throw queryError;
        const nextSegments = (data || []) as Segment[];
        setSegments(nextSegments);
        setViewCache<SalesOpsCacheSnapshot>(scopeKey, { segments: nextSegments });
      } else if (tab === 'documents') {
        let documentsQuery = supabase.from('customer_documents').select('*').order('created_at', { ascending: false }).limit(300);
        if (leadId) documentsQuery = documentsQuery.or(`lead_id.eq.${leadId},and(lead_id.is.null,deal_id.is.null,company_id.eq.${companyId})`);
        else if (dealId) documentsQuery = documentsQuery.or(`deal_id.eq.${dealId},and(deal_id.is.null,company_id.eq.${companyId})`);
        else if (companyId) documentsQuery = documentsQuery.eq('company_id', companyId);
        const [docs, companyResult, contactResult, outboxResult] = await Promise.all([
          documentsQuery,
          supabase.from('companies').select('id,company_name').order('company_name'),
          supabase.from('contacts').select('id,full_name,company_id,email,line_user_id').order('full_name'),
          supabase
            .from('communication_outbox')
            .select('id,document_id,channel,status,recipient_address,subject,sent_at,created_at,error_message')
            .not('document_id', 'is', null)
            .order('created_at', { ascending: false })
            .limit(500),
        ]);
        if (seq !== loadSeqRef.current) return;
        if (docs.error) throw docs.error;
        const nextCompanies = !companyResult.error ? (companyResult.data || []) : companies;
        const nextContacts = !contactResult.error ? ((contactResult.data || []) as DocumentContactRef[]) : contacts;
        const nextOutbox = !outboxResult.error ? ((outboxResult.data || []) as DocumentOutboxLog[]) : docOutboxLogs;
        const nextDocs = docs.data || [];
        if (!companyResult.error) setCompanies(nextCompanies);
        if (!contactResult.error) setContacts(nextContacts);
        if (!outboxResult.error) setDocOutboxLogs(nextOutbox);
        setDocuments(nextDocs);
        setViewCache<SalesOpsCacheSnapshot>(scopeKey, {
          documents: nextDocs,
          companies: nextCompanies,
          contacts: nextContacts,
          docOutboxLogs: nextOutbox,
        });
      } else {
        const reconciled = await reconcilePendingWonDeals(supabase, { companyId: companyId || undefined, limit: 20 });
        if (seq !== loadSeqRef.current) return;
        if (reconciled.completedCount > 0) {
          setNotice((prev) => prev || `未連携だった成約商談（${reconciled.completedCount}件）の契約・請求・顧問構築支援データを自動反映しました。`);
        }
        let recordsQuery = supabase.from(selectedOps.table).select('*').order('created_at', { ascending: false });
        if (companyId) recordsQuery = recordsQuery.eq('company_id', companyId);
        const [recordsResult, companyResult, contractsResult, invoicesResult, productsResult, dealsResult, documentsResult] = await Promise.all([
          recordsQuery,
          supabase.from('companies').select('id,company_name').order('company_name'),
          supabase.from('customer_contracts').select('*').order('created_at', { ascending: false }),
          supabase.from('customer_invoices').select('*').order('created_at', { ascending: false }),
          supabase.from('products').select('id,product_name,product_type,status').order('product_name'),
          supabase.from('deals').select('id,company_id,product_id,proposal_plan_name,total_amount,proposal_status').order('created_at', { ascending: false }),
          supabase.from('customer_documents').select('id,title,document_type,status,company_id,deal_id,lead_id,created_at,updated_at').order('created_at', { ascending: false }).limit(200),
        ]);
        if (seq !== loadSeqRef.current) return;
        if (recordsResult.error) throw recordsResult.error;
        if (companyResult.error) throw companyResult.error;
        if (contractsResult.error) throw contractsResult.error;
        if (invoicesResult.error) throw invoicesResult.error;
        if (productsResult.error) throw productsResult.error;
        if (dealsResult.error) throw dealsResult.error;
        const dedupedRecords = dedupeRecordsById(recordsResult.data || []);
        const dedupedContracts = dedupeRecordsById(contractsResult.data || []);
        const dedupedInvoices = dedupeRecordsById(invoicesResult.data || []);
        const nextCompanies = companyResult.data || [];
        const nextProducts = productsResult.data || [];
        const nextDeals = dealsResult.data || [];
        const nextDocs = documentsResult.data || [];
        setRecords(dedupedRecords); setCompanies(nextCompanies);
        setCatalogProducts(nextProducts); setDeals(nextDeals); setSavedContracts(dedupedContracts);
        setDocuments(nextDocs);
        setViewCache<SalesOpsCacheSnapshot>(scopeKey, {
          records: dedupedRecords,
          companies: nextCompanies,
          catalogProducts: nextProducts,
          deals: nextDeals,
          savedContracts: dedupedContracts,
          documents: nextDocs,
        });
        const asTime = (value:string|null|undefined) => value ? (Date.parse(value)||Date.now()) : Date.now();
        onOperationalRecordsChange?.(
          dedupedContracts.map((row:any)=>({id:row.legacy_id||row.id,title:row.title,type:row.contract_type,productId:row.product_id||undefined,companyId:row.company_id||undefined,counterpartyName:row.counterparty_name||'',status:row.status,startDate:row.start_date||undefined,endDate:row.end_date||undefined,amount:Number(row.amount||0),notes:row.notes||undefined,createdAt:asTime(row.created_at),updatedAt:asTime(row.updated_at)})) as ManagedContract[],
          dedupedInvoices.map((row:any)=>({id:row.legacy_id||row.id,invoiceNumber:row.invoice_number,title:row.title,productId:row.product_id||undefined,companyId:row.company_id||undefined,recipientName:row.recipient_name||'',amount:Number(row.amount||0),taxAmount:row.tax_amount==null?undefined:Number(row.tax_amount),status:row.status,issueDate:row.issue_date||'',dueDate:row.due_date||'',paidDate:row.paid_at||undefined,notes:row.notes||undefined,createdAt:asTime(row.created_at),updatedAt:asTime(row.updated_at)})) as ManagedInvoice[]
        );
      }
    } catch (e: any) {
      if (seq === loadSeqRef.current && !silent) setError(e?.message || 'データを読み込めませんでした。');
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  const load = () => executeLoad({ silent: false });

  useEffect(() => {
    const cached = getViewCache<SalesOpsCacheSnapshot>(buildScopeKey(activeOpsTab));
    const hasSegmentsCache = tab !== 'segments' || cached?.segments !== undefined;
    if (cached && hasSegmentsCache) {
      if (cached.segments) setSegments(cached.segments);
      if (cached.documents) setDocuments(cached.documents);
      if (cached.companies) setCompanies(cached.companies);
      if (cached.contacts) setContacts(cached.contacts);
      if (cached.docOutboxLogs) setDocOutboxLogs(cached.docOutboxLogs);
      if (cached.catalogProducts) setCatalogProducts(cached.catalogProducts);
      if (cached.deals) setDeals(cached.deals);
      if (cached.savedContracts) setSavedContracts(cached.savedContracts);
      if (cached.records) setRecords(cached.records);
      setLoading(false);
      void executeLoad({ silent: true });
    } else {
      void executeLoad({ silent: false });
    }
  }, [tab, activeOpsTab, companyId, leadId, dealId]);
  // 送信センターで書類を送ったり、商談パイプラインやデータ管理でレコード・契約・請求を削除した際に一覧を読み直す
  useEffect(() => {
    const reload = () => { void executeLoad({ silent: true }); };
    window.addEventListener('mst:documents-changed', reload);
    window.addEventListener('mst:crm-data-changed', reload);
    return () => {
      window.removeEventListener('mst:documents-changed', reload);
      window.removeEventListener('mst:crm-data-changed', reload);
    };
  }, [tab, activeOpsTab, companyId, leadId, dealId]);

  const startEditSegment = (segment: Segment) => {
    setEditingSegmentId(segment.id);
    setSegmentName(segment.name || '');
    const nextEntity = segmentConditionFields[segment.entity_type] ? segment.entity_type : 'contacts';
    setEntityType(nextEntity);
    const condField = typeof segment.conditions?.field === 'string' && segment.conditions.field.trim()
      ? segment.conditions.field.trim()
      : (segmentConditionFields[nextEntity]?.[0] || 'source');
    setFilterField(condField);
    setFilterValue(String(segment.conditions?.value || ''));
    setError('');
    setNotice('');
  };

  const cancelEditSegment = () => {
    setEditingSegmentId(null);
    setSegmentName('');
    setEntityType('contacts');
    setFilterField('source');
    setFilterValue('');
  };

  const saveSegment = async (event: React.FormEvent) => {
    event.preventDefault();
    const supabase = getSupabase();
    if (!filterField.trim() || !filterValue.trim()) { setError('項目と含む値を入力してください。'); return; }
    if (!supabase || !segmentName.trim()) return;
    setError(''); setNotice('');
    if (editingSegmentId) {
      const targetId = editingSegmentId;
      const { error: updateError } = await supabase
        .from('crm_segments')
        .update({
          name: segmentName.trim(),
          entity_type: entityType,
          conditions: { field: filterField, operator: 'contains', value: filterValue.trim() },
        })
        .eq('id', targetId);
      if (updateError) { setError(updateError.message); return; }
      const existingSeg = segments.find((s) => s.id === targetId);
      const updatedPreviewSegment: Segment = {
        id: targetId,
        name: segmentName.trim(),
        entity_type: entityType,
        conditions: { field: filterField, operator: 'contains', value: filterValue.trim() },
        created_at: existingSeg?.created_at,
      };
      setEditingSegmentId(null);
      setSegmentName('');
      setFilterValue('');
      setNotice('対象リストを更新しました。既存の自動配信シナリオの参照も維持されます。');
      await load();
      if (previewSegmentId === targetId) {
        void previewSegment(updatedPreviewSegment);
      }
      return;
    }
    const { error: insertError } = await supabase.from('crm_segments').insert({
      name: segmentName.trim(), entity_type: entityType,
      conditions: { field: filterField, operator: 'contains', value: filterValue.trim() },
    });
    if (insertError) { setError(insertError.message); return; }
    setSegmentName(''); setFilterValue(''); setNotice('対象リスト（配信条件）を登録しました。対象CRMデータは複製していません。');
    await load();
  };

  const updateDocumentStatus = async (documentId: string, status: string) => {
    const supabase = getSupabase(); if (!supabase) return;
    setError(''); setNotice('');
    const { error: updateError } = await supabase.from('customer_documents').update({ status, updated_at: new Date().toISOString() }).eq('id', documentId);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    if (status === 'approved') {
      setNotice('書類を確定（送付可能）にしました。「送信パネルで送る」から顧客へ送付できます。');
    } else if (status === 'sent') {
      setNotice('書類を「送信済み」に更新しました。');
    } else if (status === 'archived') {
      setNotice('書類を「保管」に移動しました。');
    } else if (status === 'draft') {
      setNotice('書類を「作成中（下書き）」に戻しました。');
    }
    window.dispatchEvent(new CustomEvent('mst:documents-changed'));
    await load();
  };

  const deleteDocumentDraft = async (doc: RecordRow) => {
    const supabase = getSupabase();
    if (!supabase) { setError('データベースに接続できません。'); return; }
    setError(''); setNotice('');
    try {
      const [outboxResult, contractResult, invoiceResult] = await Promise.all([
        supabase.from('communication_outbox').select('id').eq('document_id', doc.id).limit(1),
        supabase.from('customer_contracts').select('id').eq('document_id', doc.id).limit(1),
        supabase.from('customer_invoices').select('id').eq('document_id', doc.id).limit(1),
      ]);
      const referenceError = outboxResult.error || contractResult.error || invoiceResult.error;
      if (referenceError) { setError(`関連データを確認できず削除を中止しました: ${referenceError.message}`); return; }
      if (outboxResult.data?.length) { setError('送信履歴がある書類は削除できません。'); return; }
      if (contractResult.data?.length || invoiceResult.data?.length) { setError('契約または請求に紐づく書類は削除できません。'); return; }
      const { data: deleted, error: deleteError } = await supabase.from('customer_documents')
        .delete().eq('id', doc.id).select('id').maybeSingle();
      if (deleteError) { setError(`削除できませんでした: ${deleteError.message}`); return; }
      if (!deleted) { setError('削除対象が見つからないか、削除権限がありません。画面を再読み込みしてください。'); return; }
      setPendingDeleteDocumentId('');
      setNotice('未送信の書類を削除しました。');
      if (previewModalDoc?.id === doc.id) { setPreviewModalDoc(null); }
      await load();
    } catch (error) {
      setError(error instanceof Error ? `削除できませんでした: ${error.message}` : '書類を削除できませんでした。');
    }
  };

  const executeDeleteOperationRecord = async (record: RecordRow) => {
    const isContract = activeOpsTab === 'contracts';
    if (!isContract && activeOpsTab !== 'invoices') return;
    const deleteHandler = isContract ? onDeleteContract : onDeleteInvoice;
    if (!deleteHandler) { setError('削除処理が接続されていません。'); return; }
    setError('');
    setNotice('');
    setConfirmDeleteOps(null);
    setSelectedOpsRecordId(null);
    setRecords((current) => current.filter((item) => item.id !== record.id));
    try {
      const supabase = getSupabase();
      if (supabase) {
        try {
          if (isContract) {
            await supabase.from('customer_service_engagements').update({ contract_id: null }).eq('contract_id', record.id);
          }
          await supabase.from(selectedOps.table).delete().eq('id', record.id);
          if (record.legacy_id) {
            await supabase.from(selectedOps.table).delete().eq('legacy_id', record.legacy_id);
          }
        } catch {
          // ignore
        }
      }
      await deleteHandler(String(record.legacy_id || record.id));
      setNotice(`${isContract ? '契約' : '請求'}を削除しました。`);
      await load();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '削除の保存に失敗しました。');
    }
  };

  const updateOperationStatus = async (record: RecordRow, status: string) => {
    const supabase=getSupabase(); if(!supabase)return;
    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, any> = { status, updated_at: nowIso };
    if (activeOpsTab === 'invoices' && status === 'paid' && !record.paid_at) {
      updatePayload.paid_at = localDateString();
    }
    const {error:updateError}=await supabase.from(selectedOps.table).update(updatePayload).eq('id',record.id);
    if(updateError){setError(updateError.message);return;}
    const sourceId = String(record.legacy_id || record.id);
    const companyName = companies.find((item)=>item.id===record.company_id)?.company_name || record.counterparty_name || record.recipient_name || undefined;
    if(activeOpsTab==='contracts' && status==='signed') {
      if(record.status!=='signed') {
        onContractSigned?.({id:sourceId,title:record.title||'契約書',companyId:record.company_id||undefined,companyName,amount:record.amount==null?undefined:Number(record.amount)});
      }
      if (record.company_id) {
        const { data: existingCust } = await supabase
          .from('customers')
          .select('id, contract_status')
          .eq('company_id', record.company_id)
          .maybeSingle();
        if (!existingCust) {
          await supabase.from('customers').insert({
            company_id: record.company_id,
            contract_status: '契約中',
            contract_start_date: record.start_date || localDateString(),
            memo: `契約「${record.title || '契約書'}」締結に伴い自動登録`,
            last_updated_at: nowIso,
          });
        } else if (!existingCust.contract_status || existingCust.contract_status === '申込済み') {
          await supabase.from('customers').update({
            contract_status: '契約中',
            last_updated_at: nowIso,
          }).eq('id', existingCust.id);
        }
      }
      if (record.deal_id) {
        await supabase.from('deals')
          .update({ proposal_status: '成約', updated_at: nowIso })
          .eq('id', record.deal_id)
          .neq('proposal_status', '成約');
        await executeDealWonAutomation(String(record.deal_id));
      } else if(record.company_id) {
        const { data: updatedDeals } = await supabase.from('deals')
          .update({ proposal_status: '成約', updated_at: nowIso })
          .eq('company_id', record.company_id)
          .neq('proposal_status', '成約')
          .select('id');
        for (const d of updatedDeals || []) {
          await executeDealWonAutomation(String(d.id));
        }
      }
      try {
        const headers = await getAuthHeaders();
        await fetch('/api/crm/stage-transition', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            tableKey: 'customer_contracts',
            recordId: String(record.id),
            newStatus: 'signed',
          }),
        });
      } catch (transitionErr) {
        console.warn('Contract signed downstream transition warning:', transitionErr);
      }
      setNotice('契約ステータスを「締結済み」に更新し、顧客台帳・請求下書き・顧問支援・契約後自動配信を連携しました。');
    }
    if(activeOpsTab==='invoices' && status==='paid') {
      const paidDate = updatePayload.paid_at || record.paid_at || localDateString();
      const custSync = await ensureCustomerRegisteredFromPaidInvoice(supabase, {
        invoiceId: record.id,
        companyId: record.company_id,
        recipientName: record.recipient_name || companyName,
        invoiceTitle: record.title,
        invoiceNumber: record.invoice_number,
        paidDate,
      });
      const resolvedCompanyId = custSync.companyId || record.company_id;
      const linkedDealIds = new Set<string>();
      const linkedDealId = record.deal_id || record.payload?.deal_id;
      if (linkedDealId) linkedDealIds.add(String(linkedDealId));
      if(resolvedCompanyId) {
        const { data: updatedDeals } = await supabase.from('deals')
          .update({ proposal_status: '成約', updated_at: nowIso })
          .eq('company_id', resolvedCompanyId)
          .neq('proposal_status', '成約')
          .select('id');
        for (const d of updatedDeals || []) linkedDealIds.add(String(d.id));
      }
      if (linkedDealId) {
        await supabase.from('deals')
          .update({ proposal_status: '成約', updated_at: nowIso })
          .eq('id', linkedDealId)
          .neq('proposal_status', '成約');
      }
      for (const wonDealId of linkedDealIds) {
        await executeDealWonAutomation(wonDealId);
      }
      if (custSync.status === 'created') {
        setNotice('入金済みに更新し、未登録だった顧客を顧客台帳へ「契約中」として自動登録しました。');
      } else if (custSync.status === 'error') {
        setNotice(`入金済みに更新しました（顧客台帳の自動登録エラー: ${custSync.message}）。`);
      } else {
        setNotice('入金済みに更新しました。');
      }
    }
    if(activeOpsTab==='invoices' && status==='overdue' && record.status!=='overdue') {
      onInvoiceOverdue?.({id:sourceId,title:record.title||'請求書',invoiceNumber:record.invoice_number||undefined,companyId:record.company_id||undefined,companyName,amount:record.amount==null?undefined:Number(record.amount),dueDate:record.due_date||undefined});
    }
    await load();
  };

  const updateInvoicePaidDate = async (record: RecordRow, nextPaidDate: string) => {
    if (!nextPaidDate) return;
    const supabase = getSupabase();
    if (!supabase) return;
    setUpdatingPaidDateId(String(record.id));
    setError('');
    setNotice('');
    try {
      const nowIso = new Date().toISOString();
      const { error: updateErr } = await supabase
        .from('customer_invoices')
        .update({ paid_at: nextPaidDate, updated_at: nowIso })
        .eq('id', record.id);
      if (updateErr) throw updateErr;
      setNotice(`請求書「${record.title || record.invoice_number}」の入金日を ${formatJapaneseDate(nextPaidDate)} に更新しました。`);
      await load();
    } catch (err: any) {
      setError(err?.message || '入金日の更新に失敗しました。');
    } finally {
      setUpdatingPaidDateId('');
    }
  };

  const readMilestones = (record: RecordRow): RecordRow[] => {
    if (!Array.isArray(record.milestone_data)) return [];
    return record.milestone_data.map((item, idx) => ({
      ...item,
      id: item.id || `ms_${String(record.id).slice(0, 8)}_${idx}`,
      status: item.status || 'pending',
    }));
  };

  const addServiceMilestone = async (record: RecordRow, titleOverride?: string, dueDate?: string) => {
    const title = (titleOverride || milestoneDrafts[record.id] || '').trim();
    const supabase = getSupabase();
    if (!supabase || !title) return;
    const milestones = readMilestones(record);
    const milestone = { id: crypto.randomUUID(), title, status: 'pending', due_date: dueDate || null, created_at: new Date().toISOString() };
    const { error: updateError } = await supabase.from('customer_service_engagements')
      .update({ milestone_data: [...milestones, milestone], updated_at: new Date().toISOString() }).eq('id', record.id);
    if (updateError) { setError(updateError.message); return; }
    setMilestoneDrafts((current) => ({ ...current, [record.id]: '' }));
    setNotice('支援マイルストーンを登録しました。');
    await load();
  };

  const toggleServiceMilestone = async (record: RecordRow, milestoneId: string, nextStatus?: 'pending' | 'completed') => {
    const supabase = getSupabase();
    if (!supabase) return;
    const milestones = readMilestones(record);
    const target = milestones.find((item) => item.id === milestoneId);
    if (!target) return;
    const targetStatus = nextStatus || (target.status === 'completed' ? 'pending' : 'completed');
    const completedAt = targetStatus === 'completed' ? new Date().toISOString() : null;
    const updatedMilestones = milestones.map((item) =>
      item.id === milestoneId ? { ...item, status: targetStatus, completed_at: completedAt } : item
    );
    const { error: updateError } = await supabase.from('customer_service_engagements')
      .update({ milestone_data: updatedMilestones, updated_at: new Date().toISOString() }).eq('id', record.id);
    if (updateError) { setError(updateError.message); return; }
    if (targetStatus === 'completed') {
      const companyName = companies.find((item) => item.id === record.company_id)?.company_name;
      onMilestoneReached?.({ engagementId: record.id, milestoneId, milestoneTitle: target.title, companyId: record.company_id || undefined, companyName });
      setNotice('マイルストーンの完了を記録しました。');
    } else {
      setNotice('マイルストーンを未完了に戻しました。');
    }
    await load();
  };

  const deleteServiceMilestone = async (record: RecordRow, milestoneId: string) => {
    const supabase = getSupabase();
    if (!supabase) return;
    const milestones = readMilestones(record);
    const updatedMilestones = milestones.filter((item) => item.id !== milestoneId);
    const { error: updateError } = await supabase.from('customer_service_engagements')
      .update({ milestone_data: updatedMilestones, updated_at: new Date().toISOString() }).eq('id', record.id);
    if (updateError) { setError(updateError.message); return; }
    setNotice('マイルストーンを削除しました。');
    await load();
  };

  const reachServiceMilestone = async (record: RecordRow, milestoneId: string) => {
    await toggleServiceMilestone(record, milestoneId, 'completed');
  };

  const mergeOpsDuplicates = async () => {
    if (opsDuplicateGroups.length === 0) return;
    const supabase = getSupabase();
    if (!supabase) return;
    setIsMergingDuplicates(true);
    setError('');
    setNotice('');
    try {
      let mergedGroupCount = 0;
      let removedCount = 0;
      const nowIso = new Date().toISOString();

      for (const group of opsDuplicateGroups) {
        const keeper = group.keeper;
        const dupIds = group.duplicates.map((d) => String(d.id)).filter(Boolean);
        if (dupIds.length === 0) continue;

        const patch: Record<string, any> = {};
        for (const dup of group.duplicates) {
          if (!keeper.document_id && !patch.document_id && dup.document_id) patch.document_id = dup.document_id;
          if (!keeper.deal_id && !patch.deal_id && dup.deal_id) patch.deal_id = dup.deal_id;
          if (!keeper.contract_id && !patch.contract_id && dup.contract_id) patch.contract_id = dup.contract_id;
          if (!keeper.product_id && !patch.product_id && dup.product_id) patch.product_id = dup.product_id;
        }

        if (activeOpsTab === 'contracts') {
          await supabase.from('customer_invoices').update({ contract_id: keeper.id }).in('contract_id', dupIds);
          await supabase.from('customer_service_engagements').update({ contract_id: keeper.id }).in('contract_id', dupIds);
          if (Object.keys(patch).length > 0) {
            await supabase.from('customer_contracts').update({ ...patch, updated_at: nowIso }).eq('id', keeper.id);
          }
          for (const dup of group.duplicates) {
            if (onDeleteContract) await onDeleteContract(dup.legacy_id || dup.id).catch(() => undefined);
          }
          const { error: delErr } = await supabase.from('customer_contracts').delete().in('id', dupIds);
          if (delErr) throw delErr;
        } else if (activeOpsTab === 'invoices') {
          if (Object.keys(patch).length > 0) {
            await supabase.from('customer_invoices').update({ ...patch, updated_at: nowIso }).eq('id', keeper.id);
          }
          for (const dup of group.duplicates) {
            if (onDeleteInvoice) await onDeleteInvoice(dup.legacy_id || dup.id).catch(() => undefined);
          }
          const { error: delErr } = await supabase.from('customer_invoices').delete().in('id', dupIds);
          if (delErr) throw delErr;
        } else {
          await supabase.from('customer_service_meetings').update({ engagement_id: keeper.id }).in('engagement_id', dupIds);
          const dupIdSet = new Set(dupIds);
          for (const t of tasks) {
            if (t.supportEngagementId && dupIdSet.has(String(t.supportEngagementId)) && onUpdateTask) {
              onUpdateTask({ ...t, supportEngagementId: String(keeper.id) });
            }
          }
          const keeperMs = Array.isArray(keeper.milestone_data) ? keeper.milestone_data : [];
          if (keeperMs.length === 0) {
            const richer = group.duplicates.find((d) => Array.isArray(d.milestone_data) && d.milestone_data.length > 0);
            if (richer) patch.milestone_data = richer.milestone_data;
          }
          if (Object.keys(patch).length > 0) {
            await supabase.from('customer_service_engagements').update({ ...patch, updated_at: nowIso }).eq('id', keeper.id);
          }
          const { error: delErr } = await supabase.from('customer_service_engagements').delete().in('id', dupIds);
          if (delErr) throw delErr;
        }

        mergedGroupCount += 1;
        removedCount += dupIds.length;
      }

      setNotice(`同じ商談・書類・契約に紐付いて重複していた ${mergedGroupCount}件（余剰 ${removedCount}行）を1件に統合し、関連データも引き継ぎました。`);
      await load();
      window.dispatchEvent(new CustomEvent('mst:crm-data-changed'));
    } catch (err: any) {
      setError(`重複統合中にエラーが発生しました: ${err?.message || '不明なエラー'}`);
    } finally {
      setIsMergingDuplicates(false);
    }
  };

  const previewSegment = async (segment: Segment) => {
    const field=segment.conditions?.field?.trim()||'';
    if(!field){setError('条件が未設定のため配信対象に使えません');setPreviewSegmentId(segment.id);setPreviewRows([]);return;}
    const supabase=getSupabase(); if(!supabase)return;
    setError('');setPreviewSegmentId(segment.id);
    const {data,error:queryError}=await supabase.from(segment.entity_type).select('*');
    if(queryError){setError(queryError.message);return;}
    const value=String(segment.conditions?.value||'').toLowerCase();
    setPreviewRows((data||[]).filter((row:RecordRow)=>String(row[field]??'').toLowerCase().includes(value)));
  };

  const generateInvoiceDocumentRecord = async (params: {
    companyId: string;
    recipientName: string;
    title: string;
    invoiceNumber: string;
    amount: number;
    issueDate?: string;
    dueDate?: string;
    dealId?: string;
    billingType?: string;
  }) => {
    const supabase = getSupabase();
    if (!supabase || !params.companyId) return null;
    const taxAmount = Math.floor(params.amount * 0.1);
    const totalAmount = params.amount + taxAmount;
    const billingTypeLabel =
      params.billingType === 'initial'
        ? '初回着手金・初期導入費用'
        : params.billingType === 'one_time'
          ? '単発スポット・構築支援費用'
          : '定期顧問料';

    const invoiceHtml = `
      <div style="font-family: sans-serif; max-width: 700px; margin: 0 auto; padding: 20px; color: #1e293b;">
        <div style="text-align: right; font-size: 13px; color: #64748b; margin-bottom: 16px;">
          請求番号: ${params.invoiceNumber}<br>
          発行日: ${params.issueDate || localDateString()}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px;">
          <div>
            <h2 style="font-size: 18px; font-weight: bold; margin: 0 0 4px 0; border-bottom: 2px solid #334155; padding-bottom: 4px;">
              ${params.recipientName || 'お客様'} 御中
            </h2>
            <p style="font-size: 13px; color: #64748b; margin: 4px 0 0 0;">下記の通りご請求申し上げます。</p>
          </div>
          <div style="text-align: right; font-size: 12px; line-height: 1.6;">
            <strong>有限会社MST</strong><br>
            〒238-0014 神奈川県横須賀市三春町3-8<br>
            代表取締役 大橋真人
          </div>
        </div>
        <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; margin-bottom: 24px; text-align: center;">
          <span style="font-size: 14px; color: #64748b;">ご請求金額（税込）</span>
          <div style="font-size: 28px; font-weight: bold; color: #6b21a8; margin-top: 4px;">
            ¥${totalAmount.toLocaleString('ja-JP')}
          </div>
          <div style="font-size: 12px; color: #64748b; margin-top: 4px;">
            お支払期日: ${params.dueDate || '翌月末日'}
          </div>
        </div>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 13px;">
          <thead>
            <tr style="border-bottom: 2px solid #cbd5e1; background-color: #f1f5f9;">
              <th style="padding: 10px; text-align: left;">品名・項目</th>
              <th style="padding: 10px; text-align: center; width: 60px;">数量</th>
              <th style="padding: 10px; text-align: right; width: 100px;">単価（税抜）</th>
              <th style="padding: 10px; text-align: right; width: 120px;">金額（税抜）</th>
            </tr>
          </thead>
          <tbody>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 12px 10px;">
                <strong>${params.title}</strong>
                <div style="font-size: 11px; color: #64748b; margin-top: 2px;">区分: ${billingTypeLabel}</div>
              </td>
              <td style="padding: 12px 10px; text-align: center;">1</td>
              <td style="padding: 12px 10px; text-align: right;">¥${params.amount.toLocaleString('ja-JP')}</td>
              <td style="padding: 12px 10px; text-align: right;">¥${params.amount.toLocaleString('ja-JP')}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr style="border-top: 1px solid #cbd5e1;">
              <td colspan="3" style="padding: 8px 10px; text-align: right; color: #64748b;">小計 (税抜):</td>
              <td style="padding: 8px 10px; text-align: right; font-weight: bold;">¥${params.amount.toLocaleString('ja-JP')}</td>
            </tr>
            <tr>
              <td colspan="3" style="padding: 8px 10px; text-align: right; color: #64748b;">消費税 (10%):</td>
              <td style="padding: 8px 10px; text-align: right; font-weight: bold;">¥${taxAmount.toLocaleString('ja-JP')}</td>
            </tr>
            <tr style="font-size: 15px; background-color: #f8fafc;">
              <td colspan="3" style="padding: 10px; text-align: right; font-weight: bold;">合計金額 (税込):</td>
              <td style="padding: 10px; text-align: right; font-weight: bold; color: #6b21a8;">¥${totalAmount.toLocaleString('ja-JP')}</td>
            </tr>
          </tfoot>
        </table>
        <div style="background-color: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 8px; padding: 14px; font-size: 12px; line-height: 1.7; color: #4c1d95;">
          <strong>【お振込先口座】</strong><br>
          ドコモSMTBネット銀行 法人第一支店 普通 2223730<br>
          口座名義: 有限会社MST<br>
          ※ お振込手数料は貴社にてご負担願います。
        </div>
      </div>
    `;

    const { data: docData, error: docError } = await supabase
      .from('customer_documents')
      .insert({
        title: `${params.title} (${params.invoiceNumber})`,
        document_type: 'invoice',
        body_html: invoiceHtml,
        company_id: params.companyId,
        deal_id: params.dealId || null,
        status: 'draft',
      })
      .select('id')
      .single();

    if (docError) throw docError;
    return docData?.id || null;
  };

  const createInvoiceDocumentForRecord = async (record: RecordRow) => {
    setCreatingDocumentId(record.id);
    setError('');
    setNotice('');
    try {
      const docId = await generateInvoiceDocumentRecord({
        companyId: record.company_id,
        recipientName: record.recipient_name || companies.find((c) => c.id === record.company_id)?.company_name || 'お客様',
        title: record.title || 'ご請求書',
        invoiceNumber: record.invoice_number || `INV-${localDateString().replaceAll('-', '')}`,
        amount: Number(record.amount) || 0,
        issueDate: record.issue_date,
        dueDate: record.due_date,
        dealId: record.deal_id,
        billingType: record.payload?.billing_type,
      });

      if (docId) {
        const supabase = getSupabase();
        if (supabase) {
          await supabase.from('customer_invoices').update({ document_id: docId }).eq('id', record.id);
        }
        setNotice(`請求書「${record.title}」の書類を作成しました。「送信パネルで送る」から送付可能です。`);
        await load();
      }
    } catch (err: any) {
      setError(err?.message || '請求書類の作成に失敗しました。');
    } finally {
      setCreatingDocumentId(null);
    }
  };

  const createOperation = async (event: React.FormEvent) => {
    event.preventDefault();
    const supabase = getSupabase();
    if (!supabase || !recordTitle.trim()) return;
    const selectedDeal = deals.find((deal) => deal.id === recordDealId);
    const selectedContract = savedContracts.find((contract) => contract.id === recordContractId);
    const operationCompanyId = companyId || recordCompany || selectedDeal?.company_id || selectedContract?.company_id;
    const operationProductId = activeOpsTab === 'invoices' ? (selectedContract?.product_id || recordProductId) : recordProductId;
    const recipientName = companies.find((company) => company.id === operationCompanyId)?.company_name || null;
    const payload: RecordRow = { title: recordTitle.trim(), company_id: operationCompanyId || null, product_id: operationProductId || null };

    if (activeOpsTab === 'contracts') {
      payload.amount = Number(recordAmount) || 0;
      payload.counterparty_name = recipientName;
      payload.start_date = recordDate || null;
      payload.status = 'draft';
      payload.contract_type = contractType || 'service_agreement';
      payload.deal_id = recordDealId || null;
    } else if (activeOpsTab === 'invoices') {
      const invNumber = `INV-${localDateString().replaceAll('-', '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      payload.invoice_number = invNumber;
      payload.amount = Number(recordAmount) || 0;
      payload.recipient_name = recipientName;
      payload.due_date = recordDate || null;
      payload.issue_date = localDateString();
      payload.contract_id = recordContractId || null;
      payload.status = 'draft';
      payload.payload = {
        billing_type: recordBillingType,
        deal_id: recordDealId || selectedContract?.deal_id || null,
      };

      // 自動で customer_documents に請求書ドラフトを起票して連携
      if (operationCompanyId) {
        try {
          const docId = await generateInvoiceDocumentRecord({
            companyId: operationCompanyId,
            recipientName: recipientName || 'お客様',
            title: recordTitle.trim(),
            invoiceNumber: invNumber,
            amount: Number(recordAmount) || 0,
            issueDate: payload.issue_date,
            dueDate: payload.due_date,
            dealId: recordDealId || selectedContract?.deal_id || undefined,
            billingType: recordBillingType,
          });
          if (docId) {
            payload.document_id = docId;
          }
        } catch (docErr) {
          console.warn('Document draft auto-generation skipped:', docErr);
        }
      }
    } else {
      payload.service_type = serviceType;
      payload.status = 'planned';
      payload.next_meeting_at = recordDate ? new Date(recordDate).toISOString() : null;
    }
    const { error: insertError } = await supabase.from(selectedOps.table).insert(payload);
    if (insertError) { setError(insertError.message); return; }
    setRecordTitle(''); setRecordCompany(''); setRecordAmount(''); setRecordDate('');
    setRecordProductId(''); setRecordDealId(''); setRecordContractId('');
    setFormOpen(false); setNotice('記録を追加しました。書類と商談の連携が完了しています。');
    await load();
  };

  const title = tab === 'segments' ? '対象リスト' : tab === 'documents' ? '見積・契約・書類' : '契約・請求・支援';
  const description = tab === 'segments'
    ? '一斉配信や自動配信で、この条件に合う人だけに送るために使います。CRMレコードを条件で抽出します。会社・連絡先の複製は作りません。'
    : tab === 'documents'
      ? '生成済み書類と送信履歴を同じ顧客・商談に紐付けて追跡します。'
      : '契約・請求・顧問・構築支援の状態を管理します。顧客への連絡は送信管理・履歴へ渡します。';

  return <div className="space-y-5">
    {!hidePageTitle && (
      <div className="flex items-center justify-between gap-3 mb-2">
        <h1 className="text-[19px] font-bold text-slate-800 tracking-tight">{title}</h1>
        <button onClick={() => void load()} className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition cursor-pointer"><RefreshCw className="h-3.5 w-3.5" />更新</button>
      </div>
    )}
    {error && (() => {
      const formatted = formatHumanError(error, '処理中にエラーが発生しました。入力内容や接続をご確認ください。');
      return (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 shadow-2xs flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="font-semibold">{formatted.summary}</div>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="エラーを閉じる"
            className="p-1 text-rose-700 hover:text-rose-900 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    })()}
    {notice && (
      <div role="status" className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs text-purple-800 shadow-2xs flex items-center justify-between gap-2">
        <span>{notice}</span>
        <button
          type="button"
          onClick={() => setNotice('')}
          aria-label="通知を閉じる"
          className="p-1 text-purple-700 hover:text-purple-900 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    )}

    {tab === 'segments' && <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            対象リスト<span className="ml-1.5 text-xs font-normal text-slate-500">（旧：配信セグメント）</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">一斉配信・自動配信で共通利用できる配信対象の抽出条件です。</p>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.15fr)]">
      <form onSubmit={saveSegment} className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900 text-sm">{editingSegmentId ? '対象リストを編集' : '対象リストを作成'}</h3>
          {editingSegmentId && (
            <button type="button" onClick={cancelEditSegment} className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer">キャンセル</button>
          )}
        </div>
        <label className="block text-xs font-semibold text-slate-600">表示名<input value={segmentName} onChange={(e) => setSegmentName(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-purple-500 shadow-2xs" placeholder="例：診断済みのリード" /></label>
        <label className="block text-xs font-semibold text-slate-600">対象<select value={entityType} onChange={(e) => { setEntityType(e.target.value); setFilterField(segmentConditionFields[e.target.value]?.[0] || ''); }} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-purple-500 shadow-2xs cursor-pointer">{entityOptions.map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="block text-xs font-semibold text-slate-600">条件に使う項目<select value={filterField} onChange={(e) => setFilterField(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-purple-500 shadow-2xs cursor-pointer">{(segmentConditionFields[entityType] || []).map((field) => <option key={field} value={field}>{segmentConditionFieldLabels[field] || field}</option>)}</select><span className="mt-1 block text-[11px] leading-relaxed text-slate-400">{segmentConditionFieldHelp[filterField] || '選んだ項目に、次の値が含まれるレコードを対象にします。'}</span></label>
        <label className="block text-xs font-semibold text-slate-600">含む値<input value={filterValue} onChange={(e) => setFilterValue(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-purple-500 shadow-2xs" placeholder="例: Webフォーム、成約、集客支援..." /></label>
        <button disabled={loading} className="flex items-center justify-center gap-2 rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition cursor-pointer disabled:opacity-50 w-full"><Plus className="h-4 w-4" />{editingSegmentId ? '変更を保存' : '条件を保存'}</button>
      </form>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900 text-sm">保存した対象リスト<span className="ml-1.5 text-[11px] font-normal text-slate-500">（旧：配信セグメント）</span></h3>
          <span className="text-xs text-slate-500 tabular-nums">{loading ? '読み込み中…' : `${segments.length}件`}</span>
        </div>
        {loading ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500">読み込み中…</p>
            <ListSkeleton rows={3} />
          </div>
        ) : segments.length === 0 ? (
          <p className="text-xs text-slate-600 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            対象リストはまだありません。左のフォームに「表示名・対象・条件」を入力して「条件を保存」を押すと作成できます。
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">{segments.map((segment) => <li key={segment.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><div className="font-bold text-xs text-slate-900">{segment.name}</div><div className="text-[11px] text-slate-500 mt-0.5">{entityOptions.find(([key]) => key === segment.entity_type)?.[1] || segment.entity_type} · {segment.conditions?.field?.trim() ? <>{segmentConditionFieldLabels[segment.conditions?.field || ''] || segment.conditions?.field} に「<span className="font-semibold text-purple-700">{segment.conditions?.value}</span>」を含む</> : <span className="text-amber-600">条件が未設定のため配信対象に使えません</span>}</div></div><div className="flex items-center gap-2"><button type="button" onClick={()=>void previewSegment(segment)} className="rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-xs font-semibold text-purple-700 hover:bg-purple-100 transition cursor-pointer shadow-2xs whitespace-nowrap">対象を確認</button><button type="button" onClick={()=>startEditSegment(segment)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer shadow-2xs whitespace-nowrap">編集</button><InlineDeleteButton warning={`「${segment.name}」を削除しますか？`} onConfirm={async () => { const db=getSupabase(); if(!db){setError('データベースに接続できません。');return;} const {data:deleted,error:deleteError}=await db.from('crm_segments').delete().eq('id',segment.id).select('id').maybeSingle(); if(deleteError){setError(deleteError.message);return;} if(!deleted){setError('削除対象が見つからないか、削除権限がありません。');return;} if(previewSegmentId===segment.id){setPreviewSegmentId('');setPreviewRows([]);} if(editingSegmentId===segment.id){cancelEditSegment();} setNotice('対象リストを削除しました。'); await load(); }}>削除</InlineDeleteButton></div></li>)}</ul>
        )}
        {previewSegmentId&&<div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2"><div className="font-bold text-xs text-slate-800">抽出対象レコード: <span className="font-mono text-purple-700 tabular-nums">{previewRows.length}</span> 件</div><ul className="max-h-48 space-y-1 overflow-auto text-xs text-slate-600 divide-y divide-slate-100">{previewRows.slice(0,50).map((row,index)=><li key={String(row.id||index)} className="py-1">{row.full_name||row.company_name||row.proposal_plan_name||row.id||'レコード'}</li>)}</ul></div>}
        <p className="text-[11px] text-slate-400">配信直前に条件から対象を自動抽出します。一斉配信・自動配信の実行時に、送信時点の宛先スナップショットと配信同意状態を送信履歴へ自動記録します。</p>
      </section>
      </div>
    </div>}

    {tab === 'documents' && (() => {
      const outboxByDoc = summarizeOutboxByDocument(docOutboxLogs);
      const filteredDocs = filterDocuments(documents as DocumentRecordLike[], companies as DocumentCompanyRef[], contacts, {
        query: docSearchQuery,
        statusFilter: docStatusFilter,
        typeFilter: docTypeFilter,
      });
      const customerGroups = groupDocumentsByCustomer(filteredDocs, companies as DocumentCompanyRef[], contacts);
      const statusCounts = {
        all: documents.length,
        draft: documents.filter((d) => normalizeDocumentStatus(d.status) === 'draft').length,
        approved: documents.filter((d) => normalizeDocumentStatus(d.status) === 'approved').length,
        sent: documents.filter((d) => normalizeDocumentStatus(d.status) === 'sent').length,
        archived: documents.filter((d) => normalizeDocumentStatus(d.status) === 'archived').length,
      };

      const renderDocumentRow = (doc: RecordRow, showCompanyInline: boolean) => {
        const linkedCompany = doc.company_id ? companies.find((c) => c.id === doc.company_id) : undefined;
        const contactName = resolveDocumentContactName(doc, contacts);
        const effType = resolveEffectiveDocumentType(doc);
        const typeLabel = DOCUMENT_TYPE_LABELS[effType] || String(doc.document_type || '書類');
        const normStatus = normalizeDocumentStatus(doc.status);
        const outboxSummary = outboxByDoc[doc.id];
        const isOutboxOpen = openOutboxDocId === doc.id;
        const canEditBody = ['draft', 'awaiting_approval', 'approved'].includes(String(doc.status || ''));

        return (
          <li key={doc.id} className="p-4 space-y-2.5 bg-white hover:bg-slate-50/40 transition-colors">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{doc.title}</span>
                  <span className={`text-[11px] font-semibold ${
                    normStatus === 'sent'
                      ? 'text-emerald-700'
                      : normStatus === 'approved'
                        ? 'text-purple-700'
                        : normStatus === 'archived'
                          ? 'text-slate-500'
                          : 'text-amber-700'
                  }`}>
                    · {getDocumentStatusLabel(doc.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">{typeLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{new Date(doc.updated_at || doc.created_at).toLocaleString('ja-JP')}</span>
                  {showCompanyInline && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={linkedCompany ? 'text-slate-800 font-semibold' : 'text-slate-400'}>
                        会社: {linkedCompany ? linkedCompany.company_name : '未紐付け'}
                      </span>
                    </>
                  )}
                  {contactName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-700">担当: {contactName}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label={`${doc.title}の状態`}
                  value={normStatus}
                  onChange={(e) => void updateDocumentStatus(doc.id, e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-purple-600 focus:outline-none cursor-pointer"
                >
                  <option value="draft">作成中（下書き）</option>
                  <option value="approved">確定（送付可能）</option>
                  <option value="sent">送信済み</option>
                  <option value="archived">保管</option>
                </select>

                {pendingDeleteDocumentId === doc.id ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void deleteDocumentDraft(doc)}
                      className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs text-white font-semibold cursor-pointer"
                    >
                      削除確定
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteDocumentId('')}
                      className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 cursor-pointer"
                    >
                      取消
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => { setError(''); setPendingDeleteDocumentId(doc.id); }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 cursor-pointer"
                    title="未送信かつ契約・請求未紐付けの書類を削除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>削除</span>
                  </button>
                )}
              </div>
            </div>

            {/* Footer actions + compact corner send-history button */}
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {onEditDocument && (
                  <button
                    type="button"
                    onClick={() => onEditDocument(doc)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      canEditBody
                        ? 'border-purple-300 bg-purple-50 text-purple-800 hover:bg-purple-100'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                    title={canEditBody ? '書類作成・編集エディタで本文やレイアウトを調整します' : '保存内容を確認し、必要に応じて複製して編集します'}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{canEditBody ? '編集する' : '内容確認・複製'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewModalDoc(doc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                  title="書類の仕上がりをプレビュー表示します"
                >
                  <Eye className="h-3.5 w-3.5 text-slate-500" />
                  <span>プレビュー</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!['approved', 'sent'].includes(doc.status)) {
                      await updateDocumentStatus(doc.id, 'approved');
                    }
                    onOpenInvoiceDocuments?.(doc.company_id || '', doc.id);
                  }}
                  disabled={!onOpenInvoiceDocuments}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  title="右側の送信パネルで宛先・テンプレート・プレビューを確認して送付します"
                >
                  <Send className="h-3.5 w-3.5 text-purple-600" />
                  <span>{normStatus === 'sent' ? '再送・別宛先へ送る' : '送信パネルで送る'}</span>
                </button>
                {normStatus === 'draft' && (
                  <span className="text-[11px] text-slate-500">
                    送信時に「確定」へ自動更新されます
                  </span>
                )}
              </div>

              {/* Compact corner button: inline send confirmation / outbox history */}
              <button
                type="button"
                onClick={() => setOpenOutboxDocId(isOutboxOpen ? '' : doc.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  outboxSummary?.sentCount
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : outboxSummary?.failedCount
                      ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                      : normStatus === 'sent'
                        ? 'border-emerald-200 bg-emerald-50/60 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
                title="この書類のメール・LINE送信履歴を確認"
              >
                <History className="h-3 w-3" />
                <span>
                  {outboxSummary?.sentCount
                    ? `送信ログ (${outboxSummary.emailSentCount > 0 ? `メール${outboxSummary.emailSentCount}` : ''}${outboxSummary.emailSentCount > 0 && outboxSummary.lineSentCount > 0 ? '・' : ''}${outboxSummary.lineSentCount > 0 ? `LINE${outboxSummary.lineSentCount}` : ''})`
                    : outboxSummary?.failedCount
                      ? `送信失敗 (${outboxSummary.failedCount}件)`
                      : normStatus === 'sent'
                        ? '送信済み（手動／履歴なし）'
                        : '送信確認（未送信）'}
                </span>
              </button>
            </div>

            {isOutboxOpen && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">この書類のメール・LINE送信状況</span>
                  <div className="flex items-center gap-2">
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('communication_send')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer"
                      >
                        <span>送信管理全体を開く</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenOutboxDocId('')}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label="履歴を閉じる"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {!outboxSummary || outboxSummary.logs.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    システム経由のメール・LINE送信履歴はまだありません。{normStatus === 'sent' ? '（手動で「送信済み」に変更されています）' : ''}
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 bg-white rounded-lg border border-slate-200">
                    {outboxSummary.logs.map((log) => (
                      <li key={log.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {log.channel === 'line' ? (
                            <MessageSquare className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <Mail className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                          )}
                          <span className="font-semibold text-slate-800">
                            {log.channel === 'line' ? 'LINE' : 'メール'}
                          </span>
                          <span className="text-slate-600 truncate max-w-[240px]" title={log.recipient_address || ''}>
                            宛先: {log.recipient_address || '不明'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 tabular-nums">
                          <span className={`font-semibold ${
                            log.status === 'sent' ? 'text-emerald-700' : log.status === 'failed' ? 'text-rose-700' : 'text-amber-700'
                          }`}>
                            {log.status === 'sent' ? '送信完了' : log.status === 'failed' ? '送信失敗' : log.status}
                          </span>
                          <span className="text-slate-400">
                            {new Date(log.sent_at || log.created_at || '').toLocaleString('ja-JP')}
                          </span>
                        </div>
                        {log.error_message && (
                          <div className="w-full text-[11px] text-rose-700">{log.error_message}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      };

      return (
        <div className="space-y-4">
          {companyId && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2.5 text-xs">
              <span className="text-purple-900 font-semibold">
                {leadId
                  ? 'この反響リードに関連する書類を表示中'
                  : dealId
                  ? 'この商談に関連する書類を表示中'
                  : `この顧客に関連する書類を表示中（会社: ${companies.find((c) => c.id === companyId)?.company_name || '選択中'}）`}
              </span>
              {onClearCompanyFilter && (
                <button
                  type="button"
                  onClick={onClearCompanyFilter}
                  className="rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-purple-800 font-semibold hover:bg-purple-100 cursor-pointer shadow-2xs"
                >
                  全顧客を表示
                </button>
              )}
            </div>
          )}

          {/* Full-width customer document management workspace */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-slate-900 text-sm">
                  {hidePageTitle ? '顧客別の書類一覧' : '顧客別 書類管理（生成済み書類）'}
                </h2>
                {!hidePageTitle && (
                  <p className="mt-0.5 text-xs text-slate-500">
                    会社名・担当者名で絞り込み、顧客ごとに書類の状態管理（作成中／確定／送信済み／保管）と送信ログ確認を行えます。
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onCreateNewDocument && (
                  <button
                    type="button"
                    onClick={onCreateNewDocument}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新規書類を作成</span>
                  </button>
                )}
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setGroupDocsByCustMode(true)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      groupDocsByCustMode ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    顧客ごとにまとめる
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupDocsByCustMode(false)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      !groupDocsByCustMode ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    時系列一覧
                  </button>
                </div>
              </div>
            </div>

            {/* Search & Filter Toolbar */}
            {(documents.length > 0 || Boolean(docSearchQuery) || docStatusFilter !== 'all' || docTypeFilter !== 'all') && (
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={docSearchQuery}
                    onChange={(e) => setDocSearchQuery(e.target.value)}
                    placeholder="会社名・担当者名・書類名で検索..."
                    className="w-full pl-8 pr-8 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:border-purple-600 focus:outline-none"
                  />
                  {docSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDocSearchQuery('')}
                      aria-label="検索クリア"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="書類種別で絞り込み"
                  value={docTypeFilter}
                  onChange={(e) => setDocTypeFilter(e.target.value as any)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:bg-white focus:border-purple-600 focus:outline-none cursor-pointer"
                >
                  <option value="all">すべての書類種別</option>
                  <option value="proposal">提案書（診断＋提案）</option>
                  <option value="estimate">見積書</option>
                  <option value="contract">契約書</option>
                  <option value="invoice">請求書</option>
                  <option value="monthly_report">月次報告書</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {(
                  [
                    { key: 'all', label: `すべて (${statusCounts.all})` },
                    { key: 'draft', label: `作成中 (${statusCounts.draft})` },
                    { key: 'approved', label: `確定 (${statusCounts.approved})` },
                    { key: 'sent', label: `送信済み (${statusCounts.sent})` },
                    { key: 'archived', label: `保管 (${statusCounts.archived})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setDocStatusFilter(item.key)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      docStatusFilter === item.key
                        ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            )}

            {loading ? (
              <ListSkeleton rows={4} />
            ) : filteredDocs.length === 0 ? (
              <div className="py-10 text-center space-y-2.5">
                <p className="text-xs font-semibold text-slate-600">
                  {documents.length === 0
                    ? 'まだ生成済みの書類はありません。右上の「新規書類を作成」から作成・保存するとここに表示されます。'
                    : '条件に一致する書類が見つかりませんでした。'}
                </p>
                {(docSearchQuery || docStatusFilter !== 'all' || docTypeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDocSearchQuery('');
                      setDocStatusFilter('all');
                      setDocTypeFilter('all');
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    絞り込みをリセット
                  </button>
                )}
              </div>
            ) : groupDocsByCustMode ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="tabular-nums">
                    {customerGroups.length} 社 / 全 {filteredDocs.length} 件
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setCollapsedCustomerGroups({})}
                      className="text-purple-700 font-semibold hover:underline cursor-pointer"
                    >
                      すべて展開
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        customerGroups.forEach((g) => { next[g.groupKey] = true; });
                        setCollapsedCustomerGroups(next);
                      }}
                      className="text-slate-600 hover:underline cursor-pointer"
                    >
                      すべて折りたたむ
                    </button>
                  </div>
                </div>

                {customerGroups.map((group) => {
                  const isCollapsed = Boolean(collapsedCustomerGroups[group.groupKey]);
                  return (
                    <div key={group.groupKey} className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedCustomerGroups((prev) => ({
                            ...prev,
                            [group.groupKey]: !prev[group.groupKey],
                          }))
                        }
                        className="w-full px-4 py-3 bg-slate-50 hover:bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                          <Building2 className="w-4 h-4 text-purple-600 shrink-0" />
                          <span className="font-bold text-sm text-slate-900">{group.companyName}</span>
                          {group.contactNames.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                              <User className="w-3 h-3 text-slate-400" />
                              <span>担当: {group.contactNames.slice(0, 3).join('、')}{group.contactNames.length > 3 ? ` 他${group.contactNames.length - 3}名` : ''}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                          <span className="font-semibold text-slate-900">全{group.counts.total}件</span>
                          <span aria-hidden="true">·</span>
                          <span>作成中 {group.counts.draft}</span>
                          <span aria-hidden="true">·</span>
                          <span>確定 {group.counts.approved}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-semibold">送信済 {group.counts.sent}</span>
                        </div>
                      </button>

                      {!isCollapsed && (
                        <ul className="divide-y divide-slate-100">
                          {group.documents.map((doc) => renderDocumentRow(doc, false))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 overflow-hidden">
                {filteredDocs.map((doc) => renderDocumentRow(doc, true))}
              </ul>
            )}
          </section>
        </div>
      );
    })()}


    {tab === 'operations' && <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      {companyId && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2.5 text-xs">
        <span className="text-purple-900 font-semibold">顧客に関連する契約・請求・支援を表示中：{companies.find((company)=>company.id===companyId)?.company_name || '選択中の会社'}</span>
        {onClearCompanyFilter && <button type="button" onClick={onClearCompanyFilter} className="rounded-lg border border-purple-300 bg-white px-2.5 py-1 text-purple-800 font-semibold hover:bg-purple-100 cursor-pointer shadow-2xs">全顧客を表示</button>}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
            {opsTabs.map(({key,label,icon:Icon}) => (
              <button
                key={key}
                onClick={() => setActiveOpsTab(key)}
                className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  activeOpsTab === key
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 text-slate-500" />
                {label}
              </button>
            ))}
          </div>
          {activeOpsTab === 'contracts' && (
            <HelpTip title="契約ステータスについて">
              <p>未締結（締結待ち）→ 締結済み → 終了・解約 の3段階で管理します。「締結済み」にすると顧客台帳が契約中になり、月次定期請求の対象になります。</p>
            </HelpTip>
          )}
          {activeOpsTab === 'invoices' && (
            <HelpTip title="請求ステータスについて">
              <p>未発行（下書き）→ 請求済み（入金待ち）→ 入金済み ／ 取消 で管理します。入金日（通帳着金日）を登録すると月次入金明細CSVを出力できます。</p>
            </HelpTip>
          )}
        </div>
        {activeOpsTab !== 'services' && (
          <button
            onClick={() => setFormOpen((value) => !value)}
            className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
              activeOpsTab === 'invoices'
                ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                : 'bg-purple-600 hover:bg-purple-700 text-white shadow-xs shadow-purple-600/20'
            }`}
          >
            <Plus className="h-4 w-4" />
            新規登録
          </button>
        )}
      </div>

      {opsDuplicateGroups.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong>{selectedOps.label}</strong> に、同じ商談・書類・契約に紐付く重複が <strong>{opsDuplicateGroups.length}組（余剰 {totalExtraDuplicateRows}件）</strong> 見つかりました。関連データ（請求・打ち合わせ・タスク）を引き継いで1件に統合できます。
            </span>
          </div>
          <button
            type="button"
            onClick={() => void mergeOpsDuplicates()}
            disabled={isMergingDuplicates}
            className="rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            {isMergingDuplicates ? '統合中...' : '同じ商談・書類・契約の重複を1件に統合'}
          </button>
        </div>
      )}

      {activeOpsTab === 'services' ? (
        loading && records.length === 0 ? (
          <ListSkeleton rows={4} />
        ) : (
          <CustomerSupportWorkspace
            companyId={companyId}
            initialSection={initialSupportSection}
            companies={companies}
            engagements={records}
            invoices={invoices}
            tasks={tasks}
            parentLoading={loading}
            onCreateTask={(task) => onCreateTask?.(task)}
            onUpdateTask={(task) => onUpdateTask?.(task)}
            onDeleteTask={(id) => onDeleteTask?.(id)}
            onRefresh={load}
            onAddMilestone={addServiceMilestone}
            onCompleteMilestone={reachServiceMilestone}
            onDeleteMilestone={deleteServiceMilestone}
            onToggleMilestone={toggleServiceMilestone}
          />
        )
      ) : <>
      {formOpen && <form onSubmit={createOperation} className="grid gap-3.5 rounded-xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
        <label className="text-xs font-semibold text-slate-700">名称（初期入力済み・必要な場合のみ修正）<input required value={recordTitle} onChange={(e)=>setRecordTitle(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs" /></label>
        <label className="text-xs font-semibold text-slate-700">会社<select value={companyId || recordCompany} disabled={Boolean(companyId)} onChange={(e)=>setRecordCompany(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 focus:border-purple-600 focus:outline-none shadow-2xs"><option value="">会社を選択</option>{companies.map(company=><option key={company.id} value={company.id}>{company.company_name}</option>)}</select></label>

        {activeOpsTab === 'contracts' && (
          <>
            <label className="text-xs font-semibold text-slate-700">
              契約種別
              <select
                value={contractType}
                onChange={(e) => setContractType(e.target.value as any)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs cursor-pointer"
              >
                <option value="service_agreement">構築・業務支援契約（単発・期間）</option>
                <option value="retainer">顧問契約（月次継続・MRR）</option>
                <option value="nda">秘密保持契約（NDA）</option>
                <option value="other">その他契約</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-700">関連商談（任意）<select value={recordDealId} onChange={(e)=>{ const id=e.target.value; setRecordDealId(id); const deal=deals.find((item)=>item.id===id); if (deal) { setRecordCompany(deal.company_id || ''); setRecordProductId(deal.product_id || ''); if (deal.proposal_plan_name) setRecordTitle(deal.proposal_plan_name); if (deal.total_amount != null) setRecordAmount(String(deal.total_amount)); } }} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"><option value="">商談を選択しない</option>{deals.filter((deal)=>!(companyId || recordCompany) || deal.company_id===(companyId || recordCompany)).map((deal)=><option key={deal.id} value={deal.id}>{deal.proposal_plan_name || deal.id}</option>)}</select></label>
          </>
        )}

        {activeOpsTab === 'invoices' && (
          <>
            <label className="text-xs font-semibold text-slate-700">
              請求区分（初回 / 単発 / 定期）
              <select
                value={recordBillingType}
                onChange={(e) => {
                  const val = e.target.value as any;
                  setRecordBillingType(val);
                  if (val === 'recurring' && !recordTitle.includes('定期')) {
                    setRecordTitle(recordTitle ? `${recordTitle} (月次定期)` : '月次定期顧問料');
                  } else if (val === 'initial' && !recordTitle.includes('初回')) {
                    setRecordTitle(recordTitle ? `${recordTitle} (初回着手金)` : '初期導入着手金');
                  }
                }}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs cursor-pointer"
              >
                <option value="recurring">定期請求（月次顧問料・継続）</option>
                <option value="initial">初回請求（着手金・初期費用）</option>
                <option value="one_time">単発請求（スポット開発・構築支援）</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-700">関連商談（任意・初回/単発発行用）<select value={recordDealId} onChange={(e)=>{ const id=e.target.value; setRecordDealId(id); const deal=deals.find((item)=>item.id===id); if (deal) { setRecordCompany(deal.company_id || ''); setRecordProductId(deal.product_id || ''); if (deal.proposal_plan_name) setRecordTitle(deal.proposal_plan_name); if (deal.total_amount != null) setRecordAmount(String(deal.total_amount)); } }} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"><option value="">商談を選択しない</option>{deals.filter((deal)=>!(companyId || recordCompany) || deal.company_id===(companyId || recordCompany)).map((deal)=><option key={deal.id} value={deal.id}>{deal.proposal_plan_name || deal.id}</option>)}</select></label>
            <label className="text-xs font-semibold text-slate-700">関連契約（任意）<select value={recordContractId} onChange={(e)=>{ const id=e.target.value; setRecordContractId(id); const contract=savedContracts.find((item)=>item.id===id); if(contract){ setRecordCompany(contract.company_id || ''); setRecordProductId(contract.product_id || ''); if (contract.amount != null) setRecordAmount(String(contract.amount)); } }} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"><option value="">契約を選択しない</option>{savedContracts.filter((contract)=>!(companyId || recordCompany) || contract.company_id===(companyId || recordCompany)).map((contract)=><option key={contract.id} value={contract.id}>{contract.title}</option>)}</select></label>
          </>
        )}

        <label className="text-xs font-semibold text-slate-700">関連商品（任意）<select value={recordProductId} onChange={(e)=>setRecordProductId(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs"><option value="">商品を選択しない</option>{catalogProducts.filter((product)=>product.status!=='inactive'||product.id===recordProductId).map((product)=><option key={product.id} value={product.id}>{product.product_name}{product.status==='inactive'?'（取扱停止・既存記録）':''}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-700">金額（税抜・円 / 商談から初期入力）
          <input type="number" min="0" value={recordAmount} onChange={(e)=>setRecordAmount(e.target.value)} placeholder="0" className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs" />
          {recordAmount !== '' && !isNaN(Number(recordAmount)) && (
            <span className="mt-1 block text-[11px] font-semibold text-purple-700">
              消費税 (10%): ¥{Math.floor(Number(recordAmount) * 0.1).toLocaleString('ja-JP')} ｜ 税込合計: ¥{Math.floor(Number(recordAmount) * 1.1).toLocaleString('ja-JP')}
            </span>
          )}
        </label>
        <label className="text-xs font-semibold text-slate-700">{activeOpsTab==='contracts'?'開始日':'支払期限（当月25日／25日以降は翌月25日）'}<input type="date" value={recordDate} onChange={(e)=>setRecordDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-purple-600 focus:outline-none shadow-2xs" /></label>
        <div className="md:col-span-2"><button className="rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs shadow-purple-600/20 cursor-pointer">保存する（書類ドラフトも自動連携）</button></div>
      </form>}

      {/* ─── 月次定期請求（MRR）コントロールパネル ─── */}
      {activeOpsTab === 'invoices' && (
        <div className="rounded-2xl border border-purple-200 bg-purple-50/50 p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-bold text-purple-800 border border-purple-200">
                  <Sparkles className="h-3 w-3" /> 月次定期請求・MRR自動化
                </span>
                <span className="text-xs text-slate-500">対象月:</span>
                <span className="font-bold text-slate-900">{formatTargetMonthLabel(recurringMonth)}</span>
                <div className="inline-flex items-center gap-1 ml-1">
                  {[-1, 0, 1].map((offset) => {
                    const m = getCurrentTargetMonth(offset);
                    const label = offset === -1 ? '先月' : offset === 0 ? '今月' : '翌月';
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setRecurringMonth(m)}
                        className={`rounded-lg px-2.5 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                          recurringMonth === m
                            ? 'bg-purple-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs pt-1 tabular-nums">
                {loadingRecurring || !recurringSummary ? (
                  <span className="text-slate-500">継続契約: — 社 ／ 月額売上見込: —</span>
                ) : (
                  <>
                    <div className="text-slate-600">
                      継続契約: <strong className="text-slate-900 text-sm">{recurringSummary.totalCandidates}</strong> 社
                    </div>
                    <div className="text-slate-600">
                      月額売上見込: <strong className="text-purple-700 text-sm">¥{recurringSummary.estimatedMonthlyRevenue.toLocaleString('ja-JP')}</strong> <span className="text-[10px] text-slate-500">(税抜)</span>
                    </div>
                    <div className="text-slate-600">
                      請求状況: <span className="text-emerald-700 font-semibold">{recurringSummary.alreadyBilledCount}社 発行済</span> / <span className="text-amber-700 font-semibold">{recurringSummary.readyToBillCount}社 未請求</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setRecurringModalOpen(true);
                  void loadRecurringCandidates(recurringMonth);
                }}
                className="flex items-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs shadow-purple-600/20 transition-all cursor-pointer"
              >
                <Receipt className="h-4 w-4" />
                <span>定期請求書を一括生成</span>
                {(recurringSummary?.readyToBillCount ?? 0) > 0 && (
                  <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-900">
                    {recurringSummary?.readyToBillCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── 定期請求一括生成モーダル ─── */}
      {recurringModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Receipt className="h-5 w-5 text-purple-600" />
                  【{formatTargetMonthLabel(recurringMonth)}】月次定期請求書の一括生成
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  締結・有効な顧問契約から、当月分の請求書と請求書類（振込先: 有限会社MST）を一括起票します。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecurringModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* 日付・対象月設定 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <label className="block text-slate-600 font-semibold mb-1">対象月</label>
                <input
                  type="month"
                  value={recurringMonth}
                  onChange={(e) => {
                    if (e.target.value) setRecurringMonth(e.target.value);
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-purple-600 shadow-2xs"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-semibold mb-1">発行日 (起票日)</label>
                <input
                  type="date"
                  value={recurringIssueDate}
                  onChange={(e) => setRecurringIssueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-purple-600 shadow-2xs"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-semibold mb-1">支払期日</label>
                <input
                  type="date"
                  value={recurringDueDate}
                  onChange={(e) => setRecurringDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-purple-600 shadow-2xs"
                />
              </div>
            </div>

            {/* 候補者一覧 */}
            <div className="flex-1 overflow-y-auto space-y-2 min-h-48 border border-slate-200 rounded-xl bg-slate-50 p-2.5">
              <div className="flex items-center justify-between px-2 py-1 text-xs text-slate-500 border-b border-slate-200/80">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const unbilled = recurringCandidates.filter((c) => !c.alreadyBilled).map((c) => c.contractId);
                      setSelectedContractIds(unbilled);
                    }}
                    className="text-purple-700 font-semibold hover:underline cursor-pointer"
                  >
                    未請求のみ全選択 ({recurringCandidates.filter((c) => !c.alreadyBilled).length}件)
                  </button>
                  <span>｜</span>
                  <button
                    type="button"
                    onClick={() => setSelectedContractIds([])}
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    選択解除
                  </button>
                </div>
                <span>選択中: <strong className="text-purple-700 font-bold">{selectedContractIds.length}</strong> 件</span>
              </div>

              {loadingRecurring ? (
                <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                  <RefreshCw className="h-4 w-4 animate-spin text-purple-600" />
                  定期請求対象の契約を確認中…
                </div>
              ) : recurringCandidates.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  有効な顧問契約または月次費用が設定された契約が見つかりませんでした。「契約」タブから顧問契約を登録・締結してください。
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {recurringCandidates.map((c) => {
                    const isChecked = selectedContractIds.includes(c.contractId);
                    return (
                      <div
                        key={c.contractId}
                        className={`flex items-center justify-between p-2.5 rounded-xl text-xs transition-colors ${
                          c.alreadyBilled
                            ? 'opacity-60 bg-slate-100/60'
                            : isChecked
                            ? 'bg-purple-50/80 border border-purple-200'
                            : 'hover:bg-white'
                        }`}
                      >
                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            disabled={c.alreadyBilled || isGeneratingRecurring}
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedContractIds((prev) => [...prev, c.contractId]);
                              } else {
                                setSelectedContractIds((prev) => prev.filter((id) => id !== c.contractId));
                              }
                            }}
                            className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 disabled:opacity-40"
                          />
                          <div>
                            <div className="font-bold text-slate-900 flex items-center gap-2">
                              {c.companyName}
                              {c.alreadyBilled ? (
                                <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700 font-medium">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-600" /> {c.existingInvoiceNumber || '今月発行済'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] text-emerald-700 font-bold">
                                  未請求・発行可能
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {c.contractTitle} {c.productName ? `· ${c.productName}` : ''}
                            </div>
                          </div>
                        </label>

                        <div className="text-right pl-3">
                          <div className="font-bold text-slate-900 text-sm">
                            ¥{c.monthlyFee.toLocaleString('ja-JP')} <span className="text-[10px] text-slate-500 font-sans">(税抜)</span>
                          </div>
                          <div className="text-[11px] text-purple-700 font-semibold">
                            ¥{c.totalWithTax.toLocaleString('ja-JP')} <span className="text-[10px] text-slate-500 font-sans">(税込)</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* モーダル下部・振込先案内 & 実行ボタン */}
            <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-slate-500">
                振込先口座: ドコモSMTBネット銀行 法人第一支店 普通 2223730（有限会社MST）
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRecurringModalOpen(false)}
                  disabled={isGeneratingRecurring}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  閉じる
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateRecurring()}
                  disabled={isGeneratingRecurring || selectedContractIds.length === 0}
                  className="flex items-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-bold text-white shadow-xs shadow-purple-600/20 disabled:opacity-50 cursor-pointer"
                >
                  {isGeneratingRecurring ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      <span>一括起票中…</span>
                    </>
                  ) : (
                    <>
                      <Receipt className="h-3.5 w-3.5" />
                      <span>選択した {selectedContractIds.length}件 を一括生成する</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeOpsTab === 'invoices' && (
        <div className="space-y-3">

          {/* 経理用・月次入金サマリー & CSVエクスポートバー */}
          {(() => {
            const managedInvoices = records.map((row) => ({
              id: String(row.legacy_id || row.id),
              invoiceNumber: String(row.invoice_number || ''),
              title: String(row.title || ''),
              companyId: row.company_id || undefined,
              recipientName: String(row.recipient_name || ''),
              amount: Number(row.amount || 0),
              taxAmount: row.tax_amount == null ? undefined : Number(row.tax_amount),
              status: row.status,
              issueDate: String(row.issue_date || ''),
              dueDate: String(row.due_date || ''),
              paidDate: row.paid_at || undefined,
              createdAt: 0,
              updatedAt: 0,
            }));
            const availableMonths = Array.from(
              new Set(
                managedInvoices
                  .map((inv) => (inv.status === 'paid' ? getPaidMonthKey(inv) : getUnpaidMonthKey(inv)))
                  .filter(Boolean)
                  .concat([getCurrentTargetMonth()]),
              ),
            ).sort((a, b) => b.localeCompare(a));

            const paidInMonth = filterPaidInvoicesByMonth(managedInvoices, accountingMonth);
            const paidSummary = paidInMonth.reduce(
              (acc, inv) => {
                const a = getInvoiceAmounts(inv);
                acc.subtotal += a.subtotal;
                acc.tax += a.taxAmount;
                acc.total += a.totalWithTax;
                return acc;
              },
              { subtotal: 0, tax: 0, total: 0 },
            );

            const handleExportPaidCsv = () => {
              const csv = buildPaidInvoicesCsv(paidInMonth, (compId, fallback) => {
                const comp = compId ? companies.find((c) => c.id === compId) : undefined;
                return comp?.company_name || fallback || '未設定';
              });
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `mst_paid_invoices_${accountingMonth === 'all' ? 'all' : accountingMonth}.csv`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            };

            return (records.length > 0 || accountingMonth !== 'all' || invoiceScopeFilter !== 'all') ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-bold text-slate-700">経理・対象月:</span>
                    <select
                      aria-label="経理・月別絞り込み"
                      value={accountingMonth}
                      onChange={(e) => setAccountingMonth(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-purple-600 focus:outline-none cursor-pointer"
                    >
                      <option value="all">全期間</option>
                      {availableMonths.map((ym) => (
                        <option key={ym} value={ym}>
                          {formatYearMonthLabel(ym)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg text-xs">
                    {(
                      [
                        { key: 'all', label: 'すべて' },
                        { key: 'paid', label: '入金済み' },
                        { key: 'unpaid', label: '未入金・請求中' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setInvoiceScopeFilter(s.key)}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                          invoiceScopeFilter === s.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                  <div className="text-slate-600">
                    {accountingMonth === 'all' ? '累計' : formatYearMonthLabel(accountingMonth)} 確定入金:
                    <strong className="ml-1.5 text-emerald-700 text-sm font-mono">
                      ¥{paidSummary.total.toLocaleString('ja-JP')}
                    </strong>
                    <span className="ml-1 text-[11px] text-slate-500">
                      (税抜 ¥{paidSummary.subtotal.toLocaleString('ja-JP')} / 税 ¥{paidSummary.tax.toLocaleString('ja-JP')} · {paidInMonth.length}件)
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={paidInMonth.length === 0}
                    onClick={handleExportPaidCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    title="表示対象月の入金済み明細をCSVダウンロード（会計ソフト・税理士共有用）"
                  >
                    <Download className="h-3.5 w-3.5 text-purple-600" />
                    <span>入金明細CSV出力 ({paidInMonth.length}件)</span>
                  </button>
                </div>
              </div>
            ) : null;
          })()}
        </div>
      )}

      {(() => {
        // 同一内容のカード/行が二重表示されないように安全に表示用重複を折りたたむ（既存データは削除しない）
        const seenDisplaySignatures = new Set<string>();
        const uniqueDisplayRecords = records.filter((rec) => {
          const uiStatus = activeOpsTab === 'contracts'
            ? normalizeContractUiStatus(rec.status)
            : normalizeInvoiceUiStatus(rec.status);
          const signature = [
            rec.company_id || rec.counterparty_name || rec.recipient_name || '',
            rec.title || '',
            activeOpsTab === 'invoices' ? (rec.invoice_number || '') : (rec.contract_type || ''),
            Number(rec.amount || 0),
            String(rec.due_date || rec.start_date || '').slice(0, 10),
            uiStatus,
          ].join('::');
          if (seenDisplaySignatures.has(signature)) return false;
          seenDisplaySignatures.add(signature);
          return true;
        });

        const displayedRecords =
          activeOpsTab !== 'invoices'
            ? uniqueDisplayRecords
            : uniqueDisplayRecords.filter((rec) => {
                const st = normalizeInvoiceUiStatus(rec.status);
                if (invoiceScopeFilter === 'paid' && st !== 'paid') return false;
                if (invoiceScopeFilter === 'unpaid' && st !== 'issued' && st !== 'overdue') return false;
                if (accountingMonth !== 'all') {
                  const key =
                    st === 'paid'
                      ? String(rec.paid_at || rec.issue_date || rec.due_date || '').slice(0, 7)
                      : String(rec.due_date || rec.issue_date || '').slice(0, 7);
                  if (key !== accountingMonth) return false;
                }
                return true;
              });

        const signedContractCount = activeOpsTab === 'contracts'
          ? displayedRecords.filter((rec) => normalizeContractUiStatus(rec.status) === 'signed').length
          : 0;
        const draftContractCount = activeOpsTab === 'contracts'
          ? displayedRecords.filter((rec) => normalizeContractUiStatus(rec.status) === 'draft').length
          : 0;
        const canceledContractCount = activeOpsTab === 'contracts'
          ? displayedRecords.filter((rec) => normalizeContractUiStatus(rec.status) === 'canceled').length
          : 0;

        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[11px] text-slate-600 tabular-nums">
              {activeOpsTab === 'contracts' ? (
                <span>
                  表示契約数: <strong className="text-slate-900">{loading && records.length === 0 ? '—' : `${displayedRecords.length}件`}</strong>
                  （重複統合済み一覧の実数
                  {!(loading && records.length === 0) && ` ／ 締結済み ${signedContractCount}件・未締結 ${draftContractCount}件・終了 ${canceledContractCount}件`}）
                </span>
              ) : (
                <span>
                  表示請求数: <strong className="text-slate-900">{loading && records.length === 0 ? '—' : `${displayedRecords.length}件`}</strong>
                  （重複統合済み・対象月および入金区分での絞り込み後実数）
                </span>
              )}
            </div>
            {loading ? (
        <ListSkeleton rows={4} />
      ) : displayedRecords.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-400">
          {records.length === 0 ? '登録データはありません。' : '選択した月・条件に該当する請求データはありません。'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                <th className="p-3">名称 / 区分</th>
                <th className="p-3">顧客会社</th>
                <th className="p-3">ステータス</th>
                <th className="p-3">金額（税抜 / 税込）</th>
                <th className="p-3">{activeOpsTab === 'contracts' ? '開始日' : '支払期日'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {displayedRecords.map((record) => {
                const linkedCompany = companies.find((c) => c.id === record.company_id);
                const linkedProduct = catalogProducts.find((p) => p.id === record.product_id);

                // 請求種別の判定
                const rawBillingType = record.payload?.billing_type;
                const isRecurring = rawBillingType === 'recurring' || record.contract_id || record.title?.includes('定期') || record.title?.includes('月分') || record.title?.includes('顧問');
                const isInitial = rawBillingType === 'initial' || record.title?.includes('初回') || record.title?.includes('着手金');
                const billingLabel = isInitial ? '初回着手金' : isRecurring ? '定期顧問' : '単発スポット';
                const billingBadgeClass = isInitial ? 'bg-amber-50 text-amber-800 border-amber-200' : isRecurring ? 'bg-purple-50 text-purple-800 border-purple-200' : 'bg-blue-50 text-blue-800 border-blue-200';

                // 契約種別の判定
                const contractTypeLabel = record.contract_type === 'retainer' ? '顧問契約' : record.contract_type === 'nda' ? '秘密保持' : '構築支援契約';
                const contractBadgeClass = record.contract_type === 'retainer' ? 'bg-purple-50 text-purple-800 border-purple-200' : 'bg-slate-100 text-slate-700 border-slate-200';
                const isSelected = selectedOpsRecordId === String(record.id);

                return (
                  <tr
                    key={record.id}
                    onClick={() => setSelectedOpsRecordId(String(record.id))}
                    className={`cursor-pointer transition-colors group ${
                      isSelected ? 'bg-purple-50/70 text-slate-900' : 'text-slate-800 hover:bg-slate-50/80'
                    }`}
                  >
                    {/* 名称 / 区分 */}
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900 text-xs group-hover:text-purple-700 transition-colors">
                          {record.title || record.invoice_number}
                        </span>
                        {activeOpsTab === 'invoices' ? (
                          <span className={`rounded px-1.5 py-0.2 text-[9px] font-bold border ${billingBadgeClass}`}>
                            {billingLabel}
                          </span>
                        ) : (
                          <span className={`rounded px-1.5 py-0.2 text-[9px] font-bold border ${contractBadgeClass}`}>
                            {contractTypeLabel}
                          </span>
                        )}
                      </div>
                      {record.invoice_number && record.title && record.title !== record.invoice_number && (
                        <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                          {record.invoice_number}
                        </div>
                      )}
                    </td>

                    {/* 顧客会社 */}
                    <td className="p-3">
                      <div className="font-semibold text-slate-900">
                        {linkedCompany?.company_name || record.counterparty_name || record.recipient_name || '会社未設定'}
                      </div>
                      {linkedProduct && (
                        <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[160px]">
                          {linkedProduct.product_name}
                        </div>
                      )}
                    </td>

                    {/* ステータス */}
                    <td className="p-3" onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const uiStatus = activeOpsTab === 'contracts'
                          ? normalizeContractUiStatus(record.status)
                          : normalizeInvoiceUiStatus(record.status);
                        const statusChoices = activeOpsTab === 'contracts'
                          ? (['draft', 'signed', 'canceled'] as const)
                          : (uiStatus === 'overdue'
                              ? (['draft', 'issued', 'overdue', 'paid', 'canceled'] as const)
                              : (['draft', 'issued', 'paid', 'canceled'] as const));
                        return (
                          <select
                            aria-label={`${record.title || record.invoice_number}の状態`}
                            value={uiStatus}
                            onChange={(e) => void updateOperationStatus(record, e.target.value)}
                            className={`rounded-lg border px-2 py-1 text-xs font-semibold focus:outline-none focus:border-purple-600 shadow-2xs cursor-pointer ${
                              uiStatus === 'signed' || uiStatus === 'paid'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : uiStatus === 'overdue'
                                  ? 'border-rose-300 bg-rose-50 text-rose-900'
                                  : uiStatus === 'canceled'
                                    ? 'border-slate-200 bg-slate-100 text-slate-500'
                                    : 'border-slate-200 bg-white text-slate-800'
                            }`}
                          >
                            {statusChoices.map((status) => (
                              <option key={status} value={status}>
                                {(activeOpsTab === 'contracts' ? contractStatusLabels : invoiceStatusLabels)[status] || status}
                              </option>
                            ))}
                          </select>
                        );
                      })()}
                    </td>

                    {/* 金額 */}
                    <td className="p-3 whitespace-nowrap tabular-nums">
                      {record.amount == null ? (
                        '—'
                      ) : (() => {
                        const amounts = getInvoiceAmounts({
                          amount: record.amount,
                          taxAmount: record.tax_amount,
                        });
                        return (
                          <div>
                            <div className="font-bold text-slate-900 text-xs">
                              ¥{amounts.subtotal.toLocaleString('ja-JP')}{' '}
                              <span className="text-[10px] text-slate-500 font-sans">(税抜)</span>
                            </div>
                            <div className="text-[11px] text-purple-700 font-semibold">
                              ¥{amounts.totalWithTax.toLocaleString('ja-JP')}{' '}
                              <span className="text-[10px] text-slate-500 font-sans">(税込)</span>
                            </div>
                          </div>
                        );
                      })()}
                    </td>

                    {/* 日付 + 右パネル導線 */}
                    <td className="p-3 text-slate-700 font-mono whitespace-nowrap text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          {record.due_date || record.start_date
                            ? formatJapaneseDate(record.due_date || record.start_date)
                            : '—'}
                        </span>
                        <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-purple-600 transition-colors shrink-0" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
          </div>
        );
      })()}
      </>}
    </section>}

    {/* Read-only Document Preview Modal */}
    {previewModalDoc && (() => {
      const previewCompany = previewModalDoc.company_id ? companies.find((c) => c.id === previewModalDoc.company_id) : undefined;
      const previewContactName = resolveDocumentContactName(previewModalDoc, contacts);
      const previewEffType = resolveEffectiveDocumentType(previewModalDoc);
      const previewTypeLabel = DOCUMENT_TYPE_LABELS[previewEffType] || String(previewModalDoc.document_type || '書類');
      const previewNormStatus = normalizeDocumentStatus(previewModalDoc.status);
      const canEditPreviewDoc = ['draft', 'awaiting_approval', 'approved'].includes(String(previewModalDoc.status || ''));

      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${previewModalDoc.title}のプレビュー`}
          onClick={() => setPreviewModalDoc(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-purple-700">{previewTypeLabel}</span>
                  <span className="text-slate-300">/</span>
                  <h3 className="font-bold text-sm text-slate-900 truncate">{previewModalDoc.title}</h3>
                  <span className={`text-[11px] font-semibold ${
                    previewNormStatus === 'sent'
                      ? 'text-emerald-700'
                      : previewNormStatus === 'approved'
                        ? 'text-purple-700'
                        : previewNormStatus === 'archived'
                          ? 'text-slate-500'
                          : 'text-amber-700'
                  }`}>
                    · {getDocumentStatusLabel(previewModalDoc.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>顧客: {previewCompany?.company_name || '未紐付け'}</span>
                  {previewContactName && <span>· 担当: {previewContactName}</span>}
                  <span className="tabular-nums">· 更新: {new Date(previewModalDoc.updated_at || previewModalDoc.created_at).toLocaleString('ja-JP')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalDoc(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                aria-label="プレビューを閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-8">
              <div
                className="mx-auto max-w-[820px] rounded-xl border border-slate-200 bg-white p-6 sm:p-10 shadow-sm text-sm leading-7 text-slate-900"
                dangerouslySetInnerHTML={{ __html: previewModalDoc.body_html || '<p class="text-slate-400">本文がありません。</p>' }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setPreviewModalDoc(null)}
                className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                閉じる
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {onEditDocument && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = previewModalDoc;
                      setPreviewModalDoc(null);
                      onEditDocument(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 hover:bg-purple-100 px-3.5 py-1.5 text-xs font-semibold text-purple-800 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{canEditPreviewDoc ? 'この書類を編集する' : '複製して新規作成'}</span>
                  </button>
                )}
                {onOpenInvoiceDocuments && (
                  <button
                    type="button"
                    onClick={async () => {
                      const target = previewModalDoc;
                      if (!['approved', 'sent'].includes(target.status)) {
                        await updateDocumentStatus(target.id, 'approved');
                      }
                      setPreviewModalDoc(null);
                      onOpenInvoiceDocuments(target.company_id || '', target.id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{previewNormStatus === 'sent' ? '再送・別宛先へ送る' : '送信パネルで送る'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    })()}

    {/* Right Slide-Over Detail Drawer for Contracts / Invoices */}
    {selectedOpsRecordId && (() => {
      const record = records.find((r) => String(r.id) === selectedOpsRecordId);
      if (!record) return null;
      const linkedCompany = companies.find((c) => c.id === record.company_id);
      const linkedProduct = catalogProducts.find((p) => p.id === record.product_id);
      const linkedDeal = deals.find((d) => d.id === record.deal_id) || (record.company_id ? deals.find((d) => d.company_id === record.company_id) : undefined);
      const linkedContract = savedContracts.find((c) => c.id === record.contract_id);
      const linkedDoc = documents.find((d) => d.id === record.document_id) ||
        documents.find((d) => d.company_id === record.company_id && (
          activeOpsTab === 'invoices' ? d.document_type === 'invoice' : d.document_type === 'contract'
        ));
      const uiStatus = activeOpsTab === 'contracts'
        ? normalizeContractUiStatus(record.status)
        : normalizeInvoiceUiStatus(record.status);
      const statusChoices = activeOpsTab === 'contracts'
        ? (['draft', 'signed', 'canceled'] as const)
        : (uiStatus === 'overdue'
            ? (['draft', 'issued', 'overdue', 'paid', 'canceled'] as const)
            : (['draft', 'issued', 'paid', 'canceled'] as const));

      return (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
          onClick={() => setSelectedOpsRecordId(null)}
        >
          <aside
            className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
            role="dialog"
            aria-modal="true"
            aria-label={`${record.title || record.invoice_number}の詳細`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold text-purple-700">
                  {activeOpsTab === 'contracts' ? '契約詳細' : '請求詳細'}
                </span>
                <h3 className="text-base font-bold text-slate-900 break-words mt-0.5">
                  {record.title || record.invoice_number}
                </h3>
                {record.invoice_number && record.title !== record.invoice_number && (
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">{record.invoice_number}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedOpsRecordId(null)}
                aria-label="詳細を閉じる"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <div>
                  <span className="text-[11px] text-slate-500 block">顧客会社</span>
                  <span className="font-bold text-slate-900">
                    {linkedCompany?.company_name || record.counterparty_name || record.recipient_name || '会社未設定'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">関連商品</span>
                  <span className="font-semibold text-slate-800">{linkedProduct?.product_name || '—'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">金額（税抜 / 税込）</span>
                  {record.amount == null ? (
                    <span className="text-slate-400">—</span>
                  ) : (() => {
                    const amounts = getInvoiceAmounts({
                      amount: record.amount,
                      taxAmount: record.tax_amount,
                    });
                    return (
                      <div className="tabular-nums">
                        <span className="font-bold text-slate-900">¥{amounts.subtotal.toLocaleString('ja-JP')}</span>
                        <span className="block text-[11px] text-purple-700 font-semibold">
                          税込 ¥{amounts.totalWithTax.toLocaleString('ja-JP')}
                        </span>
                      </div>
                    );
                  })()}
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">
                    {activeOpsTab === 'contracts' ? '開始日' : '支払期日'}
                  </span>
                  <span className="font-mono font-semibold text-slate-800">
                    {record.due_date || record.start_date
                      ? formatJapaneseDate(record.due_date || record.start_date)
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                <label className="block text-[11px] font-semibold text-slate-600">ステータス</label>
                <select
                  aria-label="詳細ステータス変更"
                  value={uiStatus}
                  onChange={(e) => void updateOperationStatus(record, e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-purple-600 focus:outline-none cursor-pointer"
                >
                  {statusChoices.map((status) => (
                    <option key={status} value={status}>
                      {(activeOpsTab === 'contracts' ? contractStatusLabels : invoiceStatusLabels)[status] || status}
                    </option>
                  ))}
                </select>

                {activeOpsTab === 'invoices' && uiStatus === 'paid' && (
                  <div className="pt-2">
                    <label className="block text-[11px] font-semibold text-emerald-700 mb-1">入金日</label>
                    <input
                      type="date"
                      aria-label="入金日"
                      value={record.paid_at ? String(record.paid_at).slice(0, 10) : ''}
                      disabled={updatingPaidDateId === String(record.id)}
                      onChange={(e) => void updateInvoicePaidDate(record, e.target.value)}
                      className="w-full rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-mono text-emerald-900 focus:bg-white focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                <span className="text-[11px] font-semibold text-slate-600 block">関連商談・契約</span>
                {linkedDeal ? (
                  <div className="text-xs text-slate-800">
                    商談: <span className="font-semibold">{linkedDeal.proposal_plan_name || '商談'}</span>
                    <span className="ml-1.5 text-[11px] text-slate-500">({linkedDeal.proposal_status || '進行中'})</span>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400">紐づく商談はありません</div>
                )}
                {activeOpsTab === 'invoices' && linkedContract && (
                  <div className="text-xs text-slate-800">
                    契約: <span className="font-semibold">{linkedContract.title}</span>
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-600">書類・送付状況</span>
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => {
                        const cid = record.company_id ? String(record.company_id) : undefined;
                        const docId = record.document_id ? String(record.document_id) : linkedDoc?.id ? String(linkedDoc.id) : undefined;
                        const did = linkedDeal?.id ? String(linkedDeal.id) : record.deal_id ? String(record.deal_id) : undefined;
                        setSelectedOpsRecordId(null);
                        onNavigateTab('communication_send', {
                          companyId: cid,
                          documentId: docId,
                          dealId: did,
                          sendKind: docId ? 'document' : undefined,
                        });
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 hover:underline cursor-pointer"
                    >
                      <span>送信履歴を見る</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {linkedDoc ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      {linkedDoc.status === 'sent' ? '送付済み' : linkedDoc.status === 'approved' ? '承認済・未送付' : '下書き作成中'}
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      更新: {new Date(linkedDoc.updated_at || linkedDoc.created_at).toLocaleDateString('ja-JP')}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-amber-800 font-semibold">書類未起票</span>
                    {activeOpsTab === 'invoices' && (
                      <button
                        type="button"
                        disabled={creatingDocumentId === record.id}
                        onClick={() => void createInvoiceDocumentForRecord(record)}
                        className="rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 text-[11px] font-bold text-purple-700 cursor-pointer disabled:opacity-50"
                      >
                        {creatingDocumentId === record.id ? '起票中…' : '＋書類を起票'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 bg-white">
              {(() => {
                const isConfirmed = (activeOpsTab === 'contracts'
                  ? ['signed', 'active', 'effective', 'in_force']
                  : ['issued', 'paid', 'overdue']
                ).includes(String(record.status).toLowerCase());
                const deleteState = confirmDeleteOps?.recordId === String(record.id) ? confirmDeleteOps : null;

                if (deleteState) {
                  return (
                    <div className="w-full rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-2 text-xs">
                      <p className="font-semibold text-rose-900">
                        {deleteState.step === 2
                          ? '確定済みの記録です。履歴として残す場合は削除ではなく「取消」をご検討ください。本当に削除しますか？'
                          : `この${activeOpsTab === 'contracts' ? '契約' : '請求'}を削除しますか？`}
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteOps(null)}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          キャンセル
                        </button>
                        {deleteState.step === 1 && isConfirmed ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOps({ recordId: String(record.id), step: 2 })}
                            className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            次へ進む
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void executeDeleteOperationRecord(record)}
                            className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            削除を実行
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOps({ recordId: String(record.id), step: 1 })}
                      className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      削除
                    </button>
                    <div className="flex items-center gap-2">
                      {record.company_id && onOpenInvoiceDocuments && (
                        <button
                          type="button"
                          onClick={() => {
                            const cid = record.company_id;
                            const docId = record.document_id || linkedDoc?.id;
                            setSelectedOpsRecordId(null);
                            onOpenInvoiceDocuments(cid, docId);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{linkedDoc?.status === 'sent' ? '書類確認' : '送る'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedOpsRecordId(null)}
                        className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        閉じる
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </aside>
        </div>
      );
    })()}
  </div>;
};
