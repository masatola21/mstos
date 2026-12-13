import crypto from 'node:crypto';
import {
  isLineConversationAwaitingReply,
  isLineMessageUnread,
  isLineNoReplyInboundText,
  LINE_RULE_RESOLVED_PREFIX,
} from '../src/utils/inboxReadState.js';
import { dedupeRecordsById } from '../src/utils/operationsDedup.js';
import { getInvoiceAmounts } from '../src/utils/monthlyRevenue.js';
import {
  HP_RELATED_SERVICE_OPTIONS,
  inferRelatedServiceHrefFromText,
  normalizeRelatedServiceHref,
} from '../src/utils/articleRelatedService.js';
import { matchSmallCompanySeoKeywords } from '../src/utils/articleSeoPolicy.js';
import {
  DOCUMENT_TYPE_LABELS,
  filterDocuments,
  getDocumentStatusLabel,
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
} from '../src/utils/documentManagement.js';
import {
  extractDocVarTextFromHtml,
  replacePlaceholderWithDocVar,
} from '../src/utils/documentHtmlSync.js';
import {
  CORE_TEMPLATES,
  getDynamicTemplateHtml,
  getTemplateDefaultValues,
  type InvoiceSubtype,
  type PaymentMode,
} from '../src/components/matrix/documentGenerators.js';
import {
  MULTILINE_KEYS as PROPOSAL_MULTILINE_KEYS,
  PROPOSAL_DOCUMENT_TITLE,
  defaultP5For,
  defaultPaymentTermsFor,
} from '../src/components/matrix/proposalTemplate.js';
import {
  PROPOSAL_VALID_DAYS,
  addDaysToIsoDate,
  kindFromPaymentMode,
} from '../src/constants/proposalChapters.js';
import {
  calcProposalFees,
  formatYen,
  parseYen,
} from '../src/utils/proposalFees.js';
import {
  calculateInstallmentAmounts,
  calculateMilestoneAmounts,
  getEndOfNextMonthDate,
  getOneMonthLaterDate,
} from '../src/utils/billingUtils.js';
import { todayJst } from '../src/utils/date.js';
import {
  INDUSTRY_MESSAGES,
  MONITOR_ONE_SHOT_SCENARIO_ID,
  MONITOR_ONE_SHOT_SCENARIO_NAME,
  ONE_SHOT_SCENARIO_ID,
  ONE_SHOT_SCENARIO_NAME,
  getSalesEmailTemplate,
  resolveMonitorOutreachDraft,
  resolveOneShotOutreachDraft,
  type CustomOneShotConfig,
} from '../src/utils/salesOutreachTemplates.js';

export type MuseKeyScope = 'read' | 'write';

export const MUSE_READ_KEY_PREFIX = 'mst_muse_r_';
export const MUSE_WRITE_KEY_PREFIX = 'mst_muse_w_';

export interface GeneratedMuseApiKey {
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
  scope: MuseKeyScope;
}

export function generateMuseApiKey(scope: MuseKeyScope): GeneratedMuseApiKey {
  const prefix = scope === 'write' ? MUSE_WRITE_KEY_PREFIX : MUSE_READ_KEY_PREFIX;
  const randomPart = crypto.randomBytes(24).toString('hex');
  const rawKey = `${prefix}${randomPart}`;
  const keyHash = hashMuseApiKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 18)}...${rawKey.slice(-4)}`;
  return { rawKey, keyHash, keyPrefix, scope };
}

export function hashMuseApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(String(rawKey || '').trim(), 'utf8').digest('hex');
}

export function inferScopeFromMuseKeyPrefix(rawKey: string): MuseKeyScope | null {
  const trimmed = String(rawKey || '').trim();
  if (trimmed.startsWith(MUSE_WRITE_KEY_PREFIX)) return 'write';
  if (trimmed.startsWith(MUSE_READ_KEY_PREFIX)) return 'read';
  return null;
}

export function extractMuseApiKeyFromHeaders(headers: {
  'x-muse-api-key'?: string | string[] | undefined;
  authorization?: string | string[] | undefined;
}): string {
  const directHeader = headers['x-muse-api-key'];
  if (typeof directHeader === 'string' && directHeader.trim()) {
    return directHeader.trim();
  }
  if (Array.isArray(directHeader) && directHeader[0]?.trim()) {
    return directHeader[0].trim();
  }

  const authHeader = headers.authorization;
  const authStr = typeof authHeader === 'string' ? authHeader : Array.isArray(authHeader) ? authHeader[0] || '' : '';
  if (authStr.startsWith('Bearer ')) {
    const token = authStr.slice(7).trim();
    if (token.startsWith('mst_muse_')) {
      return token;
    }
  }
  return '';
}

export function extractUserJwtFromHeaders(headers: {
  authorization?: string | string[] | undefined;
}): string {
  const authHeader = headers.authorization;
  const authStr = typeof authHeader === 'string' ? authHeader : Array.isArray(authHeader) ? authHeader[0] || '' : '';
  if (authStr.startsWith('Bearer ')) {
    const token = authStr.slice(7).trim();
    if (token && !token.startsWith('mst_muse_')) {
      return token;
    }
  }
  return '';
}

export function assertIsAnonSupabaseKey(key: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = String(key || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'SUPABASE_ANON_KEY が設定されていません。' };
  }
  if (trimmed.startsWith('sb_secret_')) {
    return { ok: false, reason: 'service_role / secret キーは Muse 連携APIでは使用できません。' };
  }
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload?.role === 'service_role') {
        return { ok: false, reason: 'service_role キーは Muse 連携APIでは使用できません。anon / publishable キーのみ設定してください。' };
      }
    } catch {
      // ignore non-JWT publishable keys
    }
  }
  return { ok: true };
}

export function computeElapsedInfo(
  isoTimestamp?: string | null,
  nowMs: number = Date.now(),
): {
  elapsedSeconds: number;
  elapsedMinutes: number;
  elapsedLabel: string;
} {
  if (!isoTimestamp) {
    return { elapsedSeconds: 0, elapsedMinutes: 0, elapsedLabel: '不明' };
  }
  const ts = Date.parse(String(isoTimestamp));
  if (!Number.isFinite(ts)) {
    return { elapsedSeconds: 0, elapsedMinutes: 0, elapsedLabel: '不明' };
  }
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  let elapsedLabel = `${diffSec}秒前`;
  if (diffDays >= 1) {
    const remHours = diffHours % 24;
    elapsedLabel = remHours > 0 ? `${diffDays}日${remHours}時間前` : `${diffDays}日前`;
  } else if (diffHours >= 1) {
    const remMin = diffMin % 60;
    elapsedLabel = remMin > 0 ? `${diffHours}時間${remMin}分前` : `${diffHours}時間前`;
  } else if (diffMin >= 1) {
    elapsedLabel = `${diffMin}分前`;
  }

  return {
    elapsedSeconds: diffSec,
    elapsedMinutes: diffMin,
    elapsedLabel,
  };
}

export function normalizeDismissedMap(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string' && k && v) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getTodayJstDateStr(nowMs: number = Date.now()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date(nowMs));
}

export interface MuseInboxItem {
  id: string;
  threadId: string;
  channel: 'line' | 'email' | 'forms';
  categoryLabel: 'LINE要返信' | 'メール未読' | 'フォーム未対応';
  sender: string;
  senderAddress: string;
  subject: string;
  body: string;
  receivedAt: string;
  elapsedSeconds: number;
  elapsedMinutes: number;
  elapsedLabel: string;
  unreadCount?: number;
  triageCategory?: string | null;
  triageStatus?: string | null;
  triageNote?: string | null;
}

export interface RawMuseInboxPayload {
  line_messages?: any[];
  line_friends?: any[];
  line_dismissed_raw?: string | null;
  email_unread?: any[];
  forms_received?: any[];
}

export function buildInboxItemsFromRaw(
  raw: RawMuseInboxPayload,
  opts: { channel?: 'all' | 'line' | 'email' | 'forms'; limit?: number; nowMs?: number } = {},
): {
  counts: {
    lineAwaitingReply: number;
    lineUnread: number;
    emailUnread: number;
    formsReceived: number;
    totalAttentionCount: number;
  };
  oldestUnresolvedAt: string | null;
  oldestUnresolved: MuseInboxItem | null;
  items: MuseInboxItem[];
} {
  const nowMs = opts.nowMs ?? Date.now();
  const channelFilter = opts.channel || 'all';
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));

  const lineMessages = Array.isArray(raw.line_messages) ? raw.line_messages : [];
  const lineFriends = Array.isArray(raw.line_friends) ? raw.line_friends : [];
  const dismissedMap = normalizeDismissedMap(raw.line_dismissed_raw);
  const emailUnreadRows = Array.isArray(raw.email_unread) ? raw.email_unread : [];
  const formsReceivedRows = Array.isArray(raw.forms_received) ? raw.forms_received : [];

  const friendNames = new Map<string, string>();
  for (const f of lineFriends) {
    if (f?.line_user_id && f?.display_name) {
      friendNames.set(String(f.line_user_id), String(f.display_name));
    }
  }

  let lineUnread = 0;
  const groupedLine = new Map<string, any[]>();
  for (const m of lineMessages) {
    if (isLineMessageUnread(m)) lineUnread += 1;
    if (!m?.line_user_id) continue;
    const luid = String(m.line_user_id);
    const list = groupedLine.get(luid);
    if (list) list.push(m);
    else groupedLine.set(luid, [m]);
  }

  const lineItems: MuseInboxItem[] = [];
  for (const [luid, items] of groupedLine.entries()) {
    if (!isLineConversationAwaitingReply(items, dismissedMap[luid])) continue;

    const sortedAsc = [...items].sort(
      (a, b) => Date.parse(String(a.received_at || '')) - Date.parse(String(b.received_at || '')),
    );
    const ruleResolvedIds = new Set(
      sortedAsc
        .filter(
          (m) =>
            m.direction === 'outbound' &&
            String(m.line_event_id || '').startsWith(LINE_RULE_RESOLVED_PREFIX),
        )
        .map((m) => String(m.line_event_id || '').slice(LINE_RULE_RESOLVED_PREFIX.length))
        .filter(Boolean),
    );
    const reversedInbound = [...sortedAsc].reverse().filter((m) => m.direction === 'inbound');
    const latestInbound =
      reversedInbound.find(
        (m) => !ruleResolvedIds.has(String(m.line_event_id || '')) && !isLineNoReplyInboundText(m.body),
      ) || reversedInbound[0];

    const receivedAt = String(latestInbound?.received_at || '');
    const elapsed = computeElapsedInfo(receivedAt, nowMs);
    const sender = friendNames.get(luid) || `LINE友だち (${luid.slice(0, 8)}...)`;

    lineItems.push({
      id: `line:${luid}`,
      threadId: luid,
      channel: 'line',
      categoryLabel: 'LINE要返信',
      sender,
      senderAddress: luid,
      subject: `LINEトーク (${sender})`,
      body: String(latestInbound?.body || ''),
      receivedAt,
      ...elapsed,
      unreadCount: sortedAsc.filter((m) => isLineMessageUnread(m)).length,
    });
  }

  const emailItems: MuseInboxItem[] = emailUnreadRows
    .filter((em) => em && em.is_read === false)
    .map((em) => {
      const receivedAt = String(em.received_at || '');
      const elapsed = computeElapsedInfo(receivedAt, nowMs);
      const bodyText = String(em.text_body || '').trim() || stripHtmlTags(String(em.html_body || ''));
      return {
        id: String(em.id),
        threadId: String(em.id),
        channel: 'email' as const,
        categoryLabel: 'メール未読' as const,
        sender: String(em.from_email || '差出人不明'),
        senderAddress: String(em.from_email || ''),
        subject: String(em.subject || '(件名なし)'),
        body: bodyText,
        receivedAt,
        ...elapsed,
        triageCategory: em.triage_category || null,
        triageStatus: em.triage_status || null,
        triageNote: em.triage_note || null,
      };
    });

  const formItems: MuseInboxItem[] = formsReceivedRows.map((sub) => {
    const receivedAt = String(sub.submitted_at || '');
    const elapsed = computeElapsedInfo(receivedAt, nowMs);
    const sender =
      [sub.respondent_company_name, sub.respondent_name].filter(Boolean).join(' / ') ||
      String(sub.respondent_email || 'フォーム回答者');
    const answersText =
      sub.answers && typeof sub.answers === 'object' ? JSON.stringify(sub.answers) : String(sub.answers || '');
    return {
      id: String(sub.id),
      threadId: String(sub.id),
      channel: 'forms' as const,
      categoryLabel: 'フォーム未対応' as const,
      sender,
      senderAddress: String(sub.respondent_email || ''),
      subject: String(sub.form_name || 'フォーム回答'),
      body: answersText,
      receivedAt,
      ...elapsed,
      triageStatus: sub.status || null,
      triageNote: sub.reviewer_memo || null,
    };
  });

  const allItems = [...lineItems, ...emailItems, ...formItems].sort((a, b) => {
    const ta = Date.parse(a.receivedAt || '') || Number.MAX_SAFE_INTEGER;
    const tb = Date.parse(b.receivedAt || '') || Number.MAX_SAFE_INTEGER;
    return ta - tb; // 最古の未対応を先頭に（経過時間順）
  });

  const oldestUnresolved = allItems[0] || null;
  const filtered =
    channelFilter === 'all' ? allItems : allItems.filter((item) => item.channel === channelFilter);

  return {
    counts: {
      lineAwaitingReply: lineItems.length,
      lineUnread,
      emailUnread: emailItems.length,
      formsReceived: formItems.length,
      totalAttentionCount: lineItems.length + emailItems.length + formItems.length,
    },
    oldestUnresolvedAt: oldestUnresolved?.receivedAt || null,
    oldestUnresolved,
    items: filtered.slice(0, limit),
  };
}

export interface RawMuseSummaryPayload extends RawMuseInboxPayload {
  deals?: any[];
  leads_count?: number;
  customers_count?: number;
  invoices?: any[];
  tasks?: any[];
  ai_approvals?: any[];
  muse_queue?: any[];
}

export function buildSummaryFromRaw(
  raw: RawMuseSummaryPayload,
  nowMs: number = Date.now(),
) {
  const todayStr = getTodayJstDateStr(nowMs);
  const deals = Array.isArray(raw.deals) ? raw.deals : [];
  const totalLeads = Number(raw.leads_count || 0);
  const customerCount = Number(raw.customers_count || 0);

  let wonAmount = 0;
  let wonCount = 0;
  let pipelineAmount = 0;
  let pipelineCount = 0;
  const pipelineMap = new Map<string, { status: string; count: number; amount: number }>();

  for (const deal of deals) {
    const val = Number(deal?.total_amount ?? deal?.amount ?? 0) || 0;
    const status = String(deal?.proposal_status || deal?.stage || deal?.status || '未設定').trim() || '未設定';
    if (status === '受注') {
      wonAmount += val;
      wonCount += 1;
    } else if (status !== '失注') {
      pipelineAmount += val;
      pipelineCount += 1;
    }
    const bucket = pipelineMap.get(status) || { status, count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += val;
    pipelineMap.set(status, bucket);
  }

  const totalDeals = deals.length;
  const leadToDealRate =
    totalLeads > 0 && totalDeals > 0 ? Number(((totalDeals / totalLeads) * 100).toFixed(1)) : 0;
  const dealToWonRate =
    totalDeals > 0 && wonCount > 0 ? Number(((wonCount / totalDeals) * 100).toFixed(1)) : 0;

  // 請求・回収の健全性（Dashboard.tsx と同一ロジック・同一重複排除）
  const rawInvoices = Array.isArray(raw.invoices) ? raw.invoices : [];
  const dedupedInvoices = dedupeRecordsById(
    rawInvoices.map((inv: any) => ({
      ...inv,
      id: String(inv?.legacy_id || inv?.id || ''),
    })),
  );

  let paidCount = 0;
  let paidTotalWithTax = 0;
  let unpaidCount = 0;
  let unpaidTotalWithTax = 0;
  let overdueCount = 0;
  let overdueTotalWithTax = 0;

  for (const inv of dedupedInvoices) {
    const st = String(inv?.status || '').toLowerCase();
    const { totalWithTax } = getInvoiceAmounts({
      amount: Number(inv?.amount || 0),
      taxAmount: inv?.tax_amount == null ? undefined : Number(inv.tax_amount),
    });
    if (st === 'paid') {
      paidCount += 1;
      paidTotalWithTax += totalWithTax;
    } else if (st === 'overdue') {
      unpaidCount += 1;
      unpaidTotalWithTax += totalWithTax;
      overdueCount += 1;
      overdueTotalWithTax += totalWithTax;
    } else if (st === 'issued') {
      unpaidCount += 1;
      unpaidTotalWithTax += totalWithTax;
    }
  }

  const collectableTotal = paidTotalWithTax + unpaidTotalWithTax;
  const collectionRate =
    collectableTotal > 0 ? Number(((paidTotalWithTax / collectableTotal) * 100).toFixed(1)) : 100;
  const billingHealthStatus = overdueCount === 0 ? 'healthy' : overdueCount <= 2 ? 'caution' : 'alert';

  // 全社タスク・承認
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const totalTasks = tasks.length;
  let completedTasksCount = 0;
  let overdueTasksCount = 0;
  for (const t of tasks) {
    if (t?.status === 'completed') {
      completedTasksCount += 1;
    } else if (t?.due_date && String(t.due_date).slice(0, 10) < todayStr) {
      overdueTasksCount += 1;
    }
  }
  const taskCompletionRate =
    totalTasks > 0 ? Number(((completedTasksCount / totalTasks) * 100).toFixed(1)) : 0;

  const aiApprovals = Array.isArray(raw.ai_approvals) ? raw.ai_approvals : [];
  const aiPendingApprovalsCount = aiApprovals.filter((a) => a?.status === 'pending').length;
  const museQueue = Array.isArray(raw.muse_queue) ? raw.muse_queue : [];
  const musePendingQueueCount = museQueue.filter((q) => q?.status === 'pending').length;
  const pendingApprovalsCount = aiPendingApprovalsCount + musePendingQueueCount;

  // 受信トレイ統合サマリー
  const inboxData = buildInboxItemsFromRaw(raw, { channel: 'all', limit: 20, nowMs });

  const dealPipelineByStatus = Array.from(pipelineMap.values()).sort((a, b) => b.count - a.count);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    todayJst: todayStr,
    dashboardKpis: {
      wonAmount,
      wonCount,
      customerCount,
      pipelineAmount,
      pipelineCount,
      totalDeals,
      totalLeads,
      leadToDealRate,
      dealToWonRate,
      conversionRate: dealToWonRate,
      invoiceHealth: {
        status: billingHealthStatus,
        totalInvoices: dedupedInvoices.length,
        paidCount,
        paidTotalWithTax,
        unpaidCount,
        unpaidTotalWithTax,
        overdueCount,
        overdueTotalWithTax,
        collectionRate,
      },
    },
    tasksAndApprovals: {
      totalTasks,
      completedTasksCount,
      incompleteTasksCount: Math.max(0, totalTasks - completedTasksCount),
      overdueTasksCount,
      pendingApprovalsCount,
      aiPendingApprovalsCount,
      musePendingQueueCount,
      completionRate: taskCompletionRate,
    },
    dealPipelineByStatus,
    inboxSummary: {
      lineAwaitingReply: inboxData.counts.lineAwaitingReply,
      lineUnread: inboxData.counts.lineUnread,
      emailUnread: inboxData.counts.emailUnread,
      formsReceived: inboxData.counts.formsReceived,
      totalAttentionCount: inboxData.counts.totalAttentionCount,
      oldestUnresolvedAt: inboxData.oldestUnresolvedAt,
      oldestUnresolved: inboxData.oldestUnresolved,
    },
  };
}

export interface RawMuseSalesPayload {
  leads?: any[];
  prospects?: any[];
  deals?: any[];
  companies?: any[];
  contacts?: any[];
  outbox_history?: any[];
  automation_jobs?: any[];
}

export function buildSalesDataFromRaw(raw: RawMuseSalesPayload) {
  const companiesMap = new Map<string, any>();
  for (const c of Array.isArray(raw.companies) ? raw.companies : []) {
    if (c?.id) companiesMap.set(String(c.id), c);
  }
  const contactsMap = new Map<string, any>();
  const contactsByEmail = new Map<string, any>();
  const contactsByCompany = new Map<string, any>();
  for (const ct of Array.isArray(raw.contacts) ? raw.contacts : []) {
    if (ct?.id) contactsMap.set(String(ct.id), ct);
    const em = String(ct?.email || '').trim().toLowerCase();
    if (em && !contactsByEmail.has(em)) contactsByEmail.set(em, ct);
    const compId = ct?.company_id ? String(ct.company_id) : '';
    if (compId && !contactsByCompany.has(compId)) contactsByCompany.set(compId, ct);
  }
  const outboxHistory = Array.isArray(raw.outbox_history) ? raw.outbox_history : [];
  const automationJobs = Array.isArray(raw.automation_jobs) ? raw.automation_jobs : [];

  const latestOutboxByContact = new Map<string, string>();
  const outboxByContact = new Map<string, any[]>();
  const latestOutboxByEmail = new Map<string, string>();
  const outboxByEmail = new Map<string, any[]>();
  for (const ob of outboxHistory) {
    const ts = String(ob?.sent_at || ob?.created_at || '');
    const cid = ob?.recipient_contact_id ? String(ob.recipient_contact_id) : '';
    if (cid) {
      const existingTs = latestOutboxByContact.get(cid);
      if (!existingTs || ts > existingTs) latestOutboxByContact.set(cid, ts);
      const arr = outboxByContact.get(cid) || [];
      arr.push(ob);
      outboxByContact.set(cid, arr);
    }
    const addr = String(ob?.recipient_address || '').trim().toLowerCase();
    if (addr) {
      const existingEmailTs = latestOutboxByEmail.get(addr);
      if (!existingEmailTs || ts > existingEmailTs) latestOutboxByEmail.set(addr, ts);
      const arr = outboxByEmail.get(addr) || [];
      arr.push(ob);
      outboxByEmail.set(addr, arr);
    }
  }

  const dealsRaw = Array.isArray(raw.deals) ? raw.deals : [];
  const dealsByCompany = new Map<string, any[]>();
  const dealsByLead = new Map<string, any[]>();
  for (const d of dealsRaw) {
    const enrichedDeal = {
      id: String(d.id),
      companyId: d.company_id || null,
      companyName: d.company_id ? companiesMap.get(String(d.company_id))?.company_name || '未設定' : '未設定',
      leadId: d.lead_id || null,
      dealName: d.deal_name || d.proposal_plan_name || '商談',
      proposalPlanName: d.proposal_plan_name || '',
      amount: Number(d.total_amount ?? d.amount ?? 0) || 0,
      proposalStatus: d.proposal_status || d.stage || d.status || '未設定',
      stage: d.stage || d.proposal_status || d.status || '',
      closeDate: d.close_date || d.proposal_date || null,
      meetingDate: d.meeting_date || null,
      nextFollowupAt: d.next_followup_at || null,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    };
    if (d.company_id) {
      const list = dealsByCompany.get(String(d.company_id)) || [];
      list.push(enrichedDeal);
      dealsByCompany.set(String(d.company_id), list);
    }
    if (d.lead_id) {
      const list = dealsByLead.get(String(d.lead_id)) || [];
      list.push(enrichedDeal);
      dealsByLead.set(String(d.lead_id), list);
    }
  }

  const leads = (Array.isArray(raw.leads) ? raw.leads : []).map((l) => {
    const company = l.company_id ? companiesMap.get(String(l.company_id)) : null;
    const contact = l.contact_id ? contactsMap.get(String(l.contact_id)) : null;
    const contactOutboxTs = l.contact_id ? latestOutboxByContact.get(String(l.contact_id)) : null;
    return {
      id: String(l.id),
      companyId: l.company_id || null,
      companyName: company?.company_name || '反響新規（会社未紐付け）',
      contactId: l.contact_id || null,
      contactName: contact?.full_name || null,
      contactEmail: contact?.email || null,
      status: l.status || '新規',
      source: l.source || l.service_type || '直接反響',
      serviceType: l.service_type || null,
      inquiryType: l.inquiry_type || null,
      priorityChannel: l.priority_channel || null,
      lastContactedAt: contactOutboxTs || l.updated_at || l.created_at || null,
      meetingDate: l.meeting_date || null,
      nextActionAt: l.next_action_at || null,
      createdAt: l.created_at,
    };
  });

  const prospects = (Array.isArray(raw.prospects) ? raw.prospects : []).map((p) => {
    const company = p.company_id ? companiesMap.get(String(p.company_id)) : null;
    const prospectEmailLower = String(p.email || '').trim().toLowerCase();
    const contact =
      (p.contact_id ? contactsMap.get(String(p.contact_id)) : null) ||
      (prospectEmailLower ? contactsByEmail.get(prospectEmailLower) : null) ||
      (p.company_id ? contactsByCompany.get(String(p.company_id)) : null) ||
      null;
    const resolvedContactId = p.contact_id || contact?.id || null;
    const resolvedEmail = contact?.email || p.email || '';
    const resolvedEmailLower = String(resolvedEmail).trim().toLowerCase();
    const sendHistory = resolvedContactId
      ? (outboxByContact.get(String(resolvedContactId)) || []).slice(0, 10)
      : resolvedEmailLower
        ? (outboxByEmail.get(resolvedEmailLower) || []).slice(0, 10)
        : [];
    const dealProgress = p.company_id ? dealsByCompany.get(String(p.company_id)) || [] : [];
    const emailConsentStatus =
      p.opted_out || contact?.email_consent_status === 'opted_out'
        ? 'opted_out'
        : contact?.email_consent_status || 'unknown';
    return {
      id: String(p.id),
      companyId: p.company_id || null,
      companyName: company?.company_name || '見込み企業（会社未設定）',
      industry: company?.industry || null,
      source: p.source || null,
      contactId: resolvedContactId,
      contactName: contact?.full_name || p.contact_person || 'ご担当者様',
      email: resolvedEmail,
      optedOut: Boolean(p.opted_out),
      emailConsentStatus,
      lineUserId: contact?.line_user_id || null,
      approachMethod: p.approach_method || 'メール',
      status: p.status || '新規',
      targetFlag: Boolean(p.target_flag),
      lastContactedAt:
        p.last_contacted_at ||
        (resolvedContactId ? latestOutboxByContact.get(String(resolvedContactId)) : null) ||
        (resolvedEmailLower ? latestOutboxByEmail.get(resolvedEmailLower) : null) ||
        null,
      aiReason: p.ai_reason || '',
      sendHistory,
      dealProgress,
      createdAt: p.created_at,
    };
  });

  const deals = dealsRaw.map((d) => {
    const resolvedStatus = d.proposal_status || d.status || d.stage || '未設定';
    const resolvedMemo = d.memo ?? d.notes ?? d.note ?? null;
    return {
      id: String(d.id),
      dealId: String(d.id),
      companyId: d.company_id || null,
      companyName: d.company_id ? companiesMap.get(String(d.company_id))?.company_name || '未設定' : '未設定',
      leadId: d.lead_id || null,
      dealName: d.deal_name || d.proposal_plan_name || '商談',
      proposalPlanName: d.proposal_plan_name || '',
      amount: Number(d.total_amount ?? d.amount ?? 0) || 0,
      status: resolvedStatus,
      proposalStatus: resolvedStatus,
      stage: d.stage || d.proposal_status || d.status || '',
      memo: resolvedMemo,
      note: resolvedMemo,
      closeDate: d.close_date || d.proposal_date || null,
      meetingDate: d.meeting_date || null,
      nextFollowupAt: d.next_followup_at || null,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    };
  });

  return {
    leads,
    prospects,
    deals,
    sendHistory: outboxHistory,
    automationJobs,
  };
}

export function stripHtmlTags(html: string): string {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HP_ARTICLE_PRESET_IMAGE_PATHS = [
  '/images/service-strategy.jpg',
  '/images/service-it-dx.jpg',
  '/images/service-marketing.jpg',
  '/images/service-system.jpg',
  '/images/consulting-meeting.jpg',
  '/images/system-blueprint.jpg',
  '/images/hero-consulting.jpg',
] as const;

const HP_ARTICLE_PRESET_ALIASES: Record<string, string> = {
  strategy: '/images/service-strategy.jpg',
  'service-strategy': '/images/service-strategy.jpg',
  'service-strategy.jpg': '/images/service-strategy.jpg',
  '経営戦略・ミーティング（標準）': '/images/service-strategy.jpg',
  'it-dx': '/images/service-it-dx.jpg',
  'service-it-dx': '/images/service-it-dx.jpg',
  'service-it-dx.jpg': '/images/service-it-dx.jpg',
  'it・業務改善ワーク': '/images/service-it-dx.jpg',
  marketing: '/images/service-marketing.jpg',
  'service-marketing': '/images/service-marketing.jpg',
  'service-marketing.jpg': '/images/service-marketing.jpg',
  'マーケティング・分析': '/images/service-marketing.jpg',
  system: '/images/service-system.jpg',
  'service-system': '/images/service-system.jpg',
  'service-system.jpg': '/images/service-system.jpg',
  'システム開発・ai設計': '/images/service-system.jpg',
  consulting: '/images/consulting-meeting.jpg',
  'consulting-meeting': '/images/consulting-meeting.jpg',
  'consulting-meeting.jpg': '/images/consulting-meeting.jpg',
  '伴走コンサルティング面談': '/images/consulting-meeting.jpg',
  blueprint: '/images/system-blueprint.jpg',
  'system-blueprint': '/images/system-blueprint.jpg',
  'system-blueprint.jpg': '/images/system-blueprint.jpg',
  '設計図・仕組み化イメージ': '/images/system-blueprint.jpg',
  hero: '/images/hero-consulting.jpg',
  'hero-consulting': '/images/hero-consulting.jpg',
  'hero-consulting.jpg': '/images/hero-consulting.jpg',
  'コーポレートメインビジュアル': '/images/hero-consulting.jpg',
};

function isSafeHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeArticleSlugInput(raw: string): string {
  let cleanSlug = String(raw || '').trim();
  if (!cleanSlug) return '';
  if (/^https?:\/\//i.test(cleanSlug)) {
    try {
      const parsed = new URL(cleanSlug);
      const segments = parsed.pathname.split('/').filter(Boolean);
      cleanSlug = segments[segments.length - 1] || '';
    } catch {
      cleanSlug = cleanSlug.replace(/^https?:\/\/[^/]+/i, '');
    }
  }
  cleanSlug = cleanSlug
    .replace(/^\/+|\/+$/g, '')
    .replace(/^media\//i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleanSlug;
}

export function normalizeArticleEyecatchInput(
  raw: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: true, value: '' };

  const lower = trimmed.toLowerCase();
  if (HP_ARTICLE_PRESET_ALIASES[lower]) {
    return { ok: true, value: HP_ARTICLE_PRESET_ALIASES[lower] };
  }
  if (HP_ARTICLE_PRESET_IMAGE_PATHS.includes(trimmed as (typeof HP_ARTICLE_PRESET_IMAGE_PATHS)[number])) {
    return { ok: true, value: trimmed };
  }
  if (trimmed.startsWith('/images/') && !trimmed.includes('..') && !/[\s<>"'`]/.test(trimmed)) {
    return { ok: true, value: trimmed };
  }
  if (isSafeHttpOrHttpsUrl(trimmed)) {
    return { ok: true, value: trimmed };
  }
  return {
    ok: false,
    error:
      'eyecatchImage は https:// URL、/images/... パス、または標準画像キー（strategy / it-dx / marketing / system / consulting / blueprint / hero）を指定してください。',
  };
}

function splitStringList(input: unknown): string[] {
  const values = Array.isArray(input)
    ? input.map((v) => String(v || '').trim())
    : typeof input === 'string'
      ? input.split(/[,、\n]/).map((v) => v.trim())
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export interface NormalizedMuseArticleDraft {
  articleId: string | null;
  mediaId: string;
  productId: string | null;
  title: string;
  content: string;
  body: string;
  outline: string;
  category: string;
  slug: string;
  metaTitle: string;
  metaDescription: string;
  excerpt: string;
  keyword: string;
  keywords: string[];
  tags: string[];
  relatedServiceName: string;
  relatedServiceHref: string;
  eyecatchImage: string;
  heroImage: string;
  thumbnailUrl: string;
  videoUrl: string;
  publishAction: 'draft' | 'publish' | 'schedule';
  scheduledAt: string | null;
  summary: string;
}

export function normalizeMuseArticleDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseArticleDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};

  const title = String(body.title || '').trim();
  const content = String(body.content ?? body.body ?? '').trim();
  const outline = String(body.outline || '').trim();
  const category = String(body.category || '経営改善・利益改善').trim() || '経営改善・利益改善';
  const slug = normalizeArticleSlugInput(String(body.slug || ''));

  if (!title || !content) {
    return { ok: false, error: '記事タイトル（title）と本文（content または body）を指定してください。' };
  }

  const publishAction = String(body.publishAction || 'publish').trim() as 'draft' | 'publish' | 'schedule';
  if (!['draft', 'publish', 'schedule'].includes(publishAction)) {
    return {
      ok: false,
      error: "publishAction は 'draft', 'publish', 'schedule' のいずれかを指定してください。",
    };
  }

  const scheduledAt = body.scheduledAt ? String(body.scheduledAt).trim() : null;
  const articleId = body.articleId ? String(body.articleId).trim() : null;
  const mediaId = String(body.mediaId || 'mst_official_corporate_hp').trim() || 'mst_official_corporate_hp';

  const metaTitle = String(body.metaTitle || '').trim();
  const rawMetaDescription = String(body.metaDescription || '').trim();
  const rawExcerpt = String(body.excerpt || '').trim();
  const metaDescription = rawMetaDescription || rawExcerpt;
  const excerpt = rawExcerpt || rawMetaDescription;

  const keywordsFromArray = splitStringList(body.keywords);
  const keywordsFromSingular = splitStringList(body.keyword);
  const explicitKeywords = splitStringList([...keywordsFromArray, ...keywordsFromSingular]);
  const mergedKeywords =
    explicitKeywords.length > 0
      ? explicitKeywords
      : matchSmallCompanySeoKeywords({
          title,
          category,
          outline,
          body: content,
        });
  const keyword = mergedKeywords.join(', ');

  const tags = splitStringList(body.tags);

  // Eyecatch image resolution (eyecatchImage / heroImage / thumbnailUrl / thumbnail / image)
  const rawImage =
    body.eyecatchImage ?? body.heroImage ?? body.thumbnailUrl ?? body.thumbnail ?? body.image ?? '';
  const imageCheck = normalizeArticleEyecatchInput(rawImage);
  if (!imageCheck.ok) {
    return { ok: false, error: imageCheck.error };
  }
  const eyecatchImage = imageCheck.value;

  // Video URL validation
  const videoUrl = String(body.videoUrl || '').trim();
  if (videoUrl && !isSafeHttpOrHttpsUrl(videoUrl)) {
    return { ok: false, error: 'videoUrl は http:// または https:// で始まるURLを指定してください。' };
  }

  // Related service / product resolution
  const relatedInput = body.relatedService;
  const relatedObj =
    relatedInput && typeof relatedInput === 'object' && !Array.isArray(relatedInput) ? relatedInput : null;
  let productId =
    (body.productId ? String(body.productId).trim() : '') ||
    (relatedObj?.productId ? String(relatedObj.productId).trim() : '') ||
    null;

  let relatedServiceName = String(
    body.relatedServiceName ?? (relatedObj ? relatedObj.name || relatedObj.label || '' : ''),
  ).trim();
  let relatedServiceHref = String(
    body.relatedServiceHref ?? (relatedObj?.href || ''),
  ).trim();

  if (typeof relatedInput === 'string' && relatedInput.trim()) {
    const relStr = relatedInput.trim();
    if (relStr.startsWith('/') || /^https?:\/\//i.test(relStr)) {
      if (!relatedServiceHref) relatedServiceHref = relStr;
    } else if (!relatedServiceName) {
      relatedServiceName = relStr.replace(/\s*\(\/[^)]+\)\s*$/, '').trim();
      const optionMatch = HP_RELATED_SERVICE_OPTIONS.find(
        (opt) =>
          opt.href &&
          (opt.label === relStr ||
            opt.label.startsWith(`${relatedServiceName} (`) ||
            opt.label.replace(/\s*\([^)]+\)\s*$/, '').trim() === relatedServiceName),
      );
      if (optionMatch && !relatedServiceHref) {
        relatedServiceHref = optionMatch.href;
      }
    }
  }

  if (relatedServiceHref) {
    if (relatedServiceHref.startsWith('/')) {
      relatedServiceHref = normalizeRelatedServiceHref(relatedServiceHref);
    } else if (!isSafeHttpOrHttpsUrl(relatedServiceHref)) {
      return { ok: false, error: 'relatedServiceHref のURL形式が不正です。' };
    }
    if (!relatedServiceName) {
      const matchedOpt = HP_RELATED_SERVICE_OPTIONS.find((opt) => opt.href === relatedServiceHref);
      if (matchedOpt) {
        relatedServiceName = matchedOpt.label.replace(/\s*\([^)]+\)\s*$/, '').trim();
      }
    }
  } else if (relatedServiceName) {
    const matchedOpt = HP_RELATED_SERVICE_OPTIONS.find(
      (opt) =>
        opt.href &&
        (opt.label === relatedServiceName ||
          opt.label.replace(/\s*\([^)]+\)\s*$/, '').trim() === relatedServiceName),
    );
    relatedServiceHref = matchedOpt
      ? matchedOpt.href
      : inferRelatedServiceHrefFromText(relatedServiceName, category);
  }

  if (productId === '') productId = null;

  const summary =
    String(body.summary || '').trim() ||
    `カテゴリ「${category}」 / 公開方式: ${publishAction}`;

  return {
    ok: true,
    draft: {
      articleId,
      mediaId,
      productId,
      title,
      content,
      body: content,
      outline,
      category,
      slug,
      metaTitle,
      metaDescription,
      excerpt,
      keyword,
      keywords: mergedKeywords,
      tags,
      relatedServiceName,
      relatedServiceHref,
      eyecatchImage,
      heroImage: eyecatchImage,
      thumbnailUrl: eyecatchImage,
      videoUrl,
      publishAction,
      scheduledAt,
      summary,
    },
  };
}

// =============================================================================
// 重要書類（STEP 1〜5: 提案書・見積書・契約書・請求書・月次報告書）
// =============================================================================

export type MuseDocumentStepType =
  | 'proposal'
  | 'estimate'
  | 'contract'
  | 'invoice'
  | 'monthly_report';

export interface MuseDocumentDealRef {
  id: string;
  proposal_plan_name?: string | null;
  total_amount?: number | null;
  proposal_status?: string | null;
  status?: string | null;
}

export interface RawMuseDocumentsPayload {
  documents?: DocumentRecordLike[];
  companies?: DocumentCompanyRef[];
  contacts?: DocumentContactRef[];
  deals?: MuseDocumentDealRef[];
  outbox_history?: DocumentOutboxLog[];
}

export interface RawMuseDocumentDetailPayload {
  document?: DocumentRecordLike | null;
  company?: DocumentCompanyRef | null;
  contact?: DocumentContactRef | null;
  deal?: MuseDocumentDealRef | null;
  outbox_history?: DocumentOutboxLog[];
}

const DOC_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

const VALID_PAYMENT_MODES = new Set<PaymentMode>([
  'lump_sum',
  'retainer',
  'milestone',
  'installments_3',
  'installments_6',
  'hybrid_setup_retainer',
]);

const VALID_INVOICE_SUBTYPES = new Set<InvoiceSubtype>([
  'lump_sum',
  'retainer',
  'deposit',
  'completion',
  'installment',
  'hybrid_setup_retainer',
]);

const EXTRA_MULTILINE_DOC_KEYS = new Set<string>([
  'monthly_summary',
  'accomplishments',
  'next_actions',
  'bank_account_info',
  'payment_terms',
]);

export function escapeDocumentHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeDocumentBodyHtml(rawHtml: string): string {
  return String(rawHtml || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<(iframe|object|embed|form|base|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|base|meta|link)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src|action)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi, ' $1="#"');
}

export function extractPlainTextFromDocumentHtml(html: string): string {
  if (!html) return '';
  return String(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|blockquote)>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatDocDateJa(iso: string): string {
  return iso ? iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : '';
}

function formatMaybeYen(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return formatYen(Math.max(0, Math.floor(raw)));
  }
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return formatYen(Math.max(0, Math.floor(Number(s))));
  }
  return s;
}

export function resolveMuseDocumentStepType(rawType: unknown): MuseDocumentStepType | null {
  const s = String(rawType || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'proposal' || s === 'step1' || s === 'step_1' || s === 'tpl-proposal-report' || s === '提案書') {
    return 'proposal';
  }
  if (s === 'estimate' || s === 'step2' || s === 'step_2' || s === 'tpl-unified-estimate' || s === '見積書' || s === '御見積書') {
    return 'estimate';
  }
  if (s === 'contract' || s === 'step3' || s === 'step_3' || s === 'tpl-unified-contract' || s === '契約書' || s === '業務委託基本契約書') {
    return 'contract';
  }
  if (s === 'invoice' || s === 'step4' || s === 'step_4' || s === 'tpl-unified-invoice' || s === '請求書' || s === '御請求書') {
    return 'invoice';
  }
  if (
    s === 'monthly_report' ||
    s === 'monthly' ||
    s === 'report' ||
    s === 'step5' ||
    s === 'step_5' ||
    s === 'tpl-monthly-report-01' ||
    s === '月次報告書' ||
    s === '月次業務報告書'
  ) {
    return 'monthly_report';
  }
  return null;
}

function templateIdForStepType(stepType: MuseDocumentStepType): string {
  switch (stepType) {
    case 'proposal':
      return 'tpl-proposal-report';
    case 'estimate':
      return 'tpl-unified-estimate';
    case 'contract':
      return 'tpl-unified-contract';
    case 'invoice':
      return 'tpl-unified-invoice';
    case 'monthly_report':
      return 'tpl-monthly-report-01';
  }
}

function formatDocumentSummaryItem(
  doc: DocumentRecordLike,
  companies: DocumentCompanyRef[],
  contacts: DocumentContactRef[],
  deals: MuseDocumentDealRef[],
  outboxMap: ReturnType<typeof summarizeOutboxByDocument>,
) {
  const effectiveType = resolveEffectiveDocumentType(doc);
  const normStatus = normalizeDocumentStatus(doc.status);
  const isFinalized = normStatus === 'approved' || normStatus === 'sent';
  const company = doc.company_id ? companies.find((c) => c.id === doc.company_id) : undefined;
  const deal = doc.deal_id ? deals.find((d) => d.id === doc.deal_id) : undefined;
  const contactName = resolveDocumentContactName(doc, contacts);
  const outbox = outboxMap[doc.id];

  return {
    id: doc.id,
    title: doc.title || DOCUMENT_TYPE_LABELS[effectiveType] || '書類',
    rawDocumentType: doc.document_type || null,
    documentType: effectiveType,
    documentTypeLabel: DOCUMENT_TYPE_LABELS[effectiveType],
    rawStatus: doc.status || 'draft',
    status: normStatus,
    statusLabel: getDocumentStatusLabel(doc.status),
    isFinalized,
    pdfAvailable: isFinalized,
    pdfPath: isFinalized ? `/api/muse/documents/${doc.id}/pdf` : null,
    companyId: doc.company_id || null,
    companyName: company?.company_name || null,
    contactId: doc.contact_id || null,
    contactName: contactName || null,
    dealId: doc.deal_id || null,
    dealName: deal?.proposal_plan_name || null,
    leadId: doc.lead_id || null,
    createdAt: doc.created_at || null,
    updatedAt: doc.updated_at || doc.created_at || null,
    sendHistorySummary: outbox
      ? {
          totalLogs: outbox.totalLogs,
          sentCount: outbox.sentCount,
          failedCount: outbox.failedCount,
          emailSentCount: outbox.emailSentCount,
          lineSentCount: outbox.lineSentCount,
          lastSentAt: outbox.lastSentAt,
        }
      : {
          totalLogs: 0,
          sentCount: 0,
          failedCount: 0,
          emailSentCount: 0,
          lineSentCount: 0,
          lastSentAt: null,
        },
  };
}

export function buildDocumentsListFromRaw(
  raw: RawMuseDocumentsPayload,
  filters: {
    type?: string;
    status?: string;
    companyName?: string;
    companyId?: string;
    q?: string;
    limit?: number;
  } = {},
) {
  const allDocs = Array.isArray(raw.documents) ? raw.documents : [];
  const companies = Array.isArray(raw.companies) ? raw.companies : [];
  const contacts = Array.isArray(raw.contacts) ? raw.contacts : [];
  const deals = Array.isArray(raw.deals) ? raw.deals : [];
  const outboxHistory = Array.isArray(raw.outbox_history) ? raw.outbox_history : [];
  const outboxMap = summarizeOutboxByDocument(outboxHistory);

  // SalesOperationsWorkspace と同一の全体カウント
  const summaryCounts = {
    total: allDocs.length,
    draft: 0,
    approved: 0,
    sent: 0,
    archived: 0,
  };
  const typeCounts: Record<EffectiveDocumentType, number> = {
    proposal: 0,
    estimate: 0,
    contract: 0,
    invoice: 0,
    monthly_report: 0,
    diagnosis_report: 0,
    other: 0,
  };
  for (const doc of allDocs) {
    summaryCounts[normalizeDocumentStatus(doc.status)] += 1;
    typeCounts[resolveEffectiveDocumentType(doc)] += 1;
  }

  const rawStatus = String(filters.status || 'all').trim().toLowerCase();
  const statusFilter: DocumentStatusFilter =
    rawStatus === 'draft' || rawStatus === 'approved' || rawStatus === 'sent' || rawStatus === 'archived'
      ? rawStatus
      : 'all';

  const rawType = String(filters.type || 'all').trim().toLowerCase();
  const stepAlias = resolveMuseDocumentStepType(rawType);
  const typeFilter: 'all' | EffectiveDocumentType =
    rawType === 'all' || !rawType
      ? 'all'
      : stepAlias
        ? stepAlias
        : rawType === 'diagnosis_report' || rawType === 'other'
          ? rawType
          : 'all';

  const q = String(filters.q || '').trim();
  const companyNameNeedle = String(filters.companyName || '').trim().toLowerCase();
  const companyIdFilter = String(filters.companyId || '').trim();
  const limit = Math.max(1, Math.min(Number(filters.limit || 100) || 100, 300));

  let filtered = filterDocuments(allDocs, companies, contacts, {
    query: q,
    statusFilter,
    typeFilter,
  });

  if (companyIdFilter) {
    filtered = filtered.filter((d) => String(d.company_id || '') === companyIdFilter);
  }
  if (companyNameNeedle) {
    filtered = filtered.filter((d) => {
      const compName = d.company_id
        ? companies.find((c) => c.id === d.company_id)?.company_name || ''
        : '';
      return compName.toLowerCase().includes(companyNameNeedle);
    });
  }

  const mapped = filtered
    .slice(0, limit)
    .map((doc) => formatDocumentSummaryItem(doc, companies, contacts, deals, outboxMap));

  return {
    total: filtered.length,
    summaryCounts,
    typeCounts,
    documents: mapped,
  };
}

export function buildDocumentDetailFromRaw(raw: RawMuseDocumentDetailPayload) {
  const doc = raw.document;
  if (!doc) return null;
  const companies = raw.company ? [raw.company] : [];
  const contacts = raw.contact ? [raw.contact] : [];
  const deals = raw.deal ? [raw.deal] : [];
  const outboxHistory = Array.isArray(raw.outbox_history) ? raw.outbox_history : [];
  const outboxMap = summarizeOutboxByDocument(outboxHistory);

  const base = formatDocumentSummaryItem(doc, companies, contacts, deals, outboxMap);
  const safeHtml = sanitizeDocumentBodyHtml(doc.body_html || '');
  const fields = extractDocVarTextFromHtml(safeHtml);
  const bodyText = extractPlainTextFromDocumentHtml(safeHtml);

  return {
    ...base,
    contactEmail: raw.contact?.email || null,
    bodyHtml: safeHtml,
    bodyText,
    fields,
    sendHistory: outboxHistory.map((ob) => ({
      id: ob.id,
      channel: ob.channel || 'email',
      status: ob.status || 'sent',
      recipientAddress: ob.recipient_address || null,
      subject: ob.subject || null,
      sentAt: ob.sent_at || null,
      createdAt: ob.created_at || null,
      errorMessage: ob.error_message || null,
    })),
  };
}

export interface NormalizedMuseDocumentDraft {
  documentId: string | null;
  documentType: MuseDocumentStepType;
  templateId: string;
  paymentMode: PaymentMode;
  invoiceSubtype: InvoiceSubtype;
  title: string;
  summary: string;
  companyId: string | null;
  contactId: string | null;
  dealId: string | null;
  leadId: string | null;
  fields: Record<string, string>;
  items: Array<{ name: string; amount?: number; description?: string }>;
  bodyHtml: string;
  bodyText: string;
}

export const MUSE_DOCUMENT_STEP_SPECS = CORE_TEMPLATES.map((tpl) => ({
  stepNum: tpl.stepNum,
  type: tpl.type,
  templateId: tpl.id,
  title: tpl.title,
  description: tpl.description,
  variables: tpl.variables.map((v) => ({
    key: v.key,
    label: v.label,
    defaultValue: v.defaultValue,
  })),
}));

export function normalizeMuseDocumentDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseDocumentDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};

  const stepType = resolveMuseDocumentStepType(
    body.type ?? body.documentType ?? body.document_type ?? body.templateId ?? body.step,
  );
  if (!stepType) {
    return {
      ok: false,
      error:
        "type（documentType）は 'proposal'（STEP1）, 'estimate'（STEP2）, 'contract'（STEP3）, 'invoice'（STEP4）, 'monthly_report'（STEP5）のいずれかを指定してください。",
    };
  }

  const templateId = templateIdForStepType(stepType);
  const rawPaymentMode = String(body.paymentMode || 'lump_sum').trim() as PaymentMode;
  const paymentMode: PaymentMode = VALID_PAYMENT_MODES.has(rawPaymentMode) ? rawPaymentMode : 'lump_sum';

  const inferredInvoiceSubtype: InvoiceSubtype =
    paymentMode === 'milestone'
      ? 'deposit'
      : paymentMode === 'installments_3' || paymentMode === 'installments_6'
        ? 'installment'
        : (paymentMode as InvoiceSubtype);
  const rawInvoiceSubtype = String(body.invoiceSubtype || inferredInvoiceSubtype).trim() as InvoiceSubtype;
  const invoiceSubtype: InvoiceSubtype = VALID_INVOICE_SUBTYPES.has(rawInvoiceSubtype)
    ? rawInvoiceSubtype
    : inferredInvoiceSubtype;

  const documentId = body.documentId ? String(body.documentId).trim() : null;
  if (documentId && !DOC_UUID_RE.test(documentId)) {
    return { ok: false, error: 'documentId は有効なUUID形式で指定してください。' };
  }

  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const dealId = body.dealId ? String(body.dealId).trim() : null;
  const leadId = body.leadId ? String(body.leadId).trim() : null;
  if (leadId && !DOC_UUID_RE.test(leadId)) {
    return { ok: false, error: 'leadId は有効なUUID形式で指定してください。' };
  }

  const today = todayJst();
  const baseDefaults = getTemplateDefaultValues(templateId, today, paymentMode, invoiceSubtype);
  // 提案書は「商談で決まった値のみ使用」だが、請求書/見積書等も指定値を優先して上書きする
  const templateMeta = CORE_TEMPLATES.find((t) => t.id === templateId)!;
  const allowedKeys = new Set<string>(templateMeta.variables.map((v) => v.key));
  // テンプレート内部プレースホルダ用派生キーも許可
  for (const extraKey of [
    'initial_fee',
    'initial_fee_tax',
    'initial_fee_tax_included',
    'monthly_fee',
    'monthly_fee_tax',
    'monthly_fee_tax_included',
    'deposit_tax',
    'deposit_total',
    'completion_tax',
    'completion_total',
    'installment_subtotal',
    'installment_tax',
    'installment_total',
    'installment_amount',
    'client_name',
    'sender_company',
    'sender_rep',
    'sender_address',
  ]) {
    allowedKeys.add(extraKey);
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items: Array<{ name: string; amount?: number; description?: string }> = rawItems
    .filter((it: any) => it && typeof it === 'object' && String(it.name || it.title || '').trim())
    .map((it: any) => ({
      name: String(it.name || it.title || '').trim(),
      amount: typeof it.amount === 'number' && Number.isFinite(it.amount) ? Math.floor(it.amount) : undefined,
      description: it.description ? String(it.description).trim() : undefined,
    }));

  const rawFieldsObj: Record<string, any> = {
    ...(body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables) ? body.variables : {}),
    ...(body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : {}),
  };

  // トップレベルの便利指定もマージ（例: clientCompany, projectName, subtotalAmount など）
  for (const key of allowedKeys) {
    if (body[key] !== undefined && body[key] !== null && rawFieldsObj[key] === undefined) {
      rawFieldsObj[key] = body[key];
    }
  }
  const aliasPairs: Array<[string, string]> = [
    ['clientCompany', 'client_company'],
    ['clientName', 'client_name'],
    ['clientRep', 'client_rep'],
    ['clientAddress', 'client_address'],
    ['projectName', 'project_name'],
    ['proposalTitle', 'proposal_title'],
    ['reportTitle', 'report_title'],
    ['targetMonth', 'target_month'],
    ['billingMonth', 'billing_month'],
    ['invoiceNumber', 'invoice_number'],
    ['issueDate', 'issue_date'],
    ['dueDate', 'due_date'],
    ['startDate', 'start_date'],
    ['endDate', 'end_date'],
    ['paymentTerms', 'payment_terms'],
    ['bankAccountInfo', 'bank_account_info'],
    ['subtotalAmount', 'subtotal_amount'],
    ['taxAmount', 'tax_amount'],
    ['totalAmount', 'total_amount'],
    ['initialFee', 'initial_fee'],
    ['monthlyFee', 'monthly_fee'],
    ['monthlySummary', 'monthly_summary'],
    ['nextActions', 'next_actions'],
  ];
  for (const [camel, snake] of aliasPairs) {
    if (body[camel] !== undefined && body[camel] !== null && rawFieldsObj[snake] === undefined) {
      rawFieldsObj[snake] = body[camel];
    }
  }

  // items 配列から project_name / subtotal_amount を補完
  if (items.length > 0) {
    if (!rawFieldsObj.project_name) {
      rawFieldsObj.project_name = items.map((i) => i.name).join('・');
    }
    if (!rawFieldsObj.proposal_title && stepType === 'estimate') {
      rawFieldsObj.proposal_title = `${rawFieldsObj.project_name} 御見積書`;
    }
    const itemsSum = items.reduce((acc, it) => acc + (it.amount && it.amount > 0 ? it.amount : 0), 0);
    if (itemsSum > 0 && rawFieldsObj.subtotal_amount === undefined) {
      rawFieldsObj.subtotal_amount = itemsSum;
    }
  }

  const fields: Record<string, string> = {};
  if (stepType === 'proposal') {
    // STEP 1 (提案書): defaults + 入力値の統合
    const kind = kindFromPaymentMode(paymentMode);
    const p5 = defaultP5For(kind);
    fields.sender_company = '有限会社MST';
    fields.sender_rep = '大橋真人';
    fields.sender_address = '〒503-0981 岐阜県大垣市桧町127番地';
    fields.issue_date = formatDocDateJa(today);
    fields.due_date = formatDocDateJa(addDaysToIsoDate(today, PROPOSAL_VALID_DAYS));
    fields.p5_requests = p5.requests;
    fields.p5_prerequisites = p5.prerequisites;
    fields.p5_exclusions = p5.exclusions;
    fields.p6_payment_terms = defaultPaymentTermsFor(paymentMode);

    for (const [k, v] of Object.entries(rawFieldsObj)) {
      if (v === undefined || v === null) continue;
      fields[k] = String(v);
    }

    // 費用フィールドを自動計算（明示指定がなければ計算値を入れる）
    const initFee = parseYen(fields.p4_initial_fee);
    const monFee = parseYen(fields.p4_monthly_fee);
    const discount = parseYen(fields.p4_discount);
    if (
      fields.p4_initial_fee !== undefined ||
      fields.p4_monthly_fee !== undefined ||
      fields.p4_discount !== undefined
    ) {
      if (fields.p4_initial_fee !== undefined) fields.p4_initial_fee = formatYen(initFee);
      if (fields.p4_monthly_fee !== undefined) fields.p4_monthly_fee = formatYen(monFee);
      fields.p4_discount = formatYen(discount);
      const calc = calcProposalFees({ initialFee: initFee, monthlyFee: monFee, discount });
      if (!fields.p4_subtotal) fields.p4_subtotal = formatYen(calc.subtotal);
      if (!fields.p4_tax) fields.p4_tax = formatYen(calc.tax);
      if (!fields.p4_total) fields.p4_total = formatYen(calc.total);
    }
  } else {
    // STEP 2〜5: テンプレートのデフォルトをベースに指定項目を上書き＆税額自動計算
    Object.assign(fields, baseDefaults);
    if (stepType === 'estimate' || stepType === 'contract' || stepType === 'invoice') {
      // companyId 指定時、宛先企業名が未指定ならサンプル文字列をクリアして解決させる
      if (companyId && !rawFieldsObj.client_company) {
        fields.client_company = '';
      }
      if (contactId && !rawFieldsObj.client_name) {
        fields.client_name = '';
      }
    }
    if (stepType === 'invoice' && !rawFieldsObj.invoice_number) {
      fields.invoice_number = `INV-${today.replace(/-/g, '')}-${String(Math.floor(100 + Math.random() * 900))}`;
    }

    for (const [k, v] of Object.entries(rawFieldsObj)) {
      if (v === undefined || v === null) continue;
      fields[k] = String(v);
    }

    // 金額系が指定されていれば消費税・税込・分割/手付残金を自動計算
    const numericMoneyKeys = [
      'subtotal_amount',
      'tax_amount',
      'total_amount',
      'initial_fee',
      'monthly_fee',
      'deposit_subtotal',
      'deposit_tax',
      'deposit_total',
      'completion_subtotal',
      'completion_tax',
      'completion_total',
      'installment_subtotal',
      'installment_tax',
      'installment_total',
      'installment_amount',
      'total_project_amount',
    ];
    for (const mk of numericMoneyKeys) {
      if (rawFieldsObj[mk] !== undefined) {
        fields[mk] = formatMaybeYen(rawFieldsObj[mk]);
      }
    }

    const hasInitOrMonthly = rawFieldsObj.initial_fee !== undefined || rawFieldsObj.monthly_fee !== undefined;
    const initVal = parseYen(fields.initial_fee);
    const monVal = parseYen(fields.monthly_fee);
    if (rawFieldsObj.initial_fee !== undefined) {
      const initTax = Math.floor(initVal * 0.1);
      if (!rawFieldsObj.initial_fee_tax) fields.initial_fee_tax = formatYen(initTax);
      if (!rawFieldsObj.initial_fee_tax_included) fields.initial_fee_tax_included = formatYen(initVal + initTax);
    }
    if (rawFieldsObj.monthly_fee !== undefined) {
      const monTax = Math.floor(monVal * 0.1);
      if (!rawFieldsObj.monthly_fee_tax) fields.monthly_fee_tax = formatYen(monTax);
      if (!rawFieldsObj.monthly_fee_tax_included) fields.monthly_fee_tax_included = formatYen(monVal + monTax);
    }

    let subVal = parseYen(fields.subtotal_amount);
    if (rawFieldsObj.subtotal_amount === undefined && hasInitOrMonthly) {
      subVal =
        paymentMode === 'hybrid_setup_retainer' || invoiceSubtype === 'hybrid_setup_retainer'
          ? initVal + monVal
          : paymentMode === 'retainer' || invoiceSubtype === 'retainer'
            ? monVal
            : initVal;
      fields.subtotal_amount = formatYen(subVal);
    }

    if (rawFieldsObj.subtotal_amount !== undefined || hasInitOrMonthly) {
      const taxVal = rawFieldsObj.tax_amount !== undefined ? parseYen(fields.tax_amount) : Math.floor(subVal * 0.1);
      const totalVal = rawFieldsObj.total_amount !== undefined ? parseYen(fields.total_amount) : subVal + taxVal;
      fields.tax_amount = formatYen(taxVal);
      fields.total_amount = formatYen(totalVal);
      if (rawFieldsObj.total_project_amount === undefined) {
        fields.total_project_amount = formatYen(subVal);
      }

      if (paymentMode === 'milestone' || invoiceSubtype === 'deposit' || invoiceSubtype === 'completion') {
        const depRatePct = Math.max(10, Math.min(90, Number(fields.deposit_rate || 50) || 50));
        const ms = calculateMilestoneAmounts(subVal, depRatePct / 100);
        if (!rawFieldsObj.deposit_rate) fields.deposit_rate = String(depRatePct);
        if (!rawFieldsObj.completion_rate) fields.completion_rate = String(100 - depRatePct);
        if (!rawFieldsObj.deposit_subtotal) fields.deposit_subtotal = formatYen(ms.depositSubtotal);
        if (!rawFieldsObj.deposit_tax) fields.deposit_tax = formatYen(ms.depositTax);
        if (!rawFieldsObj.deposit_total) fields.deposit_total = formatYen(ms.depositTotalWithTax);
        if (!rawFieldsObj.completion_subtotal) fields.completion_subtotal = formatYen(ms.completionSubtotal);
        if (!rawFieldsObj.completion_tax) fields.completion_tax = formatYen(ms.completionTax);
        if (!rawFieldsObj.completion_total) fields.completion_total = formatYen(ms.completionTotalWithTax);
      }

      if (
        paymentMode === 'installments_3' ||
        paymentMode === 'installments_6' ||
        invoiceSubtype === 'installment'
      ) {
        const count =
          Number(fields.installment_count || (paymentMode === 'installments_6' ? 6 : 3)) || 3;
        const inst = calculateInstallmentAmounts(subVal, count);
        const instNum = Math.max(1, Math.min(count, Number(fields.installment_number || 1) || 1));
        const targetInst = inst.installments[instNum - 1] || inst.installments[0];
        if (!rawFieldsObj.installment_count) fields.installment_count = String(count);
        if (!rawFieldsObj.installment_number) fields.installment_number = String(instNum);
        if (targetInst) {
          if (!rawFieldsObj.installment_subtotal) fields.installment_subtotal = formatYen(targetInst.subtotal);
          if (!rawFieldsObj.installment_tax) fields.installment_tax = formatYen(targetInst.tax);
          if (!rawFieldsObj.installment_total) fields.installment_total = formatYen(targetInst.totalWithTax);
          if (!rawFieldsObj.installment_amount) fields.installment_amount = formatYen(targetInst.totalWithTax);
        }
      }
    }

    if (stepType === 'estimate' && !fields.due_date) {
      fields.due_date = formatDocDateJa(getOneMonthLaterDate(today));
    } else if (!fields.due_date) {
      fields.due_date = formatDocDateJa(getEndOfNextMonthDate(today));
    }
  }

  // 日付フィールドが YYYY-MM-DD で渡された場合も YYYY年MM月DD日 に整形
  for (const dateKey of ['issue_date', 'due_date', 'start_date', 'end_date']) {
    if (fields[dateKey] && /^\d{4}-\d{2}-\d{2}$/.test(fields[dateKey].trim())) {
      fields[dateKey] = formatDocDateJa(fields[dateKey].trim());
    }
  }

  const rawCustomHtml =
    typeof body.bodyHtml === 'string' && body.bodyHtml.trim()
      ? body.bodyHtml
      : typeof body.html === 'string' && body.html.trim()
        ? body.html
        : '';

  let renderedHtml = '';
  if (rawCustomHtml) {
    renderedHtml = sanitizeDocumentBodyHtml(rawCustomHtml);
  } else {
    let tplHtml = getDynamicTemplateHtml(templateId, paymentMode, invoiceSubtype);
    tplHtml = tplHtml.replace(/\{\{apply_url\}\}/g, 'https://corp.mstcorp.info/docs/preview');

    // 変数プレースホルダを data-doc-var 付きで安全に埋め込み
    const allTemplateKeys = Array.from(new Set(Array.from(tplHtml.matchAll(/\{\{(\w+)\}\}/g)).map((m) => m[1])));
    for (const key of allTemplateKeys) {
      let val = fields[key] ?? '';
      if (key === 'client_company' && !val && companyId) {
        val = '__MUSE_COMPANY_NAME__';
      } else if (key === 'client_name' && !val && contactId) {
        val = '__MUSE_CONTACT_NAME__';
      }
      const isMultiline = PROPOSAL_MULTILINE_KEYS.has(key) || EXTRA_MULTILINE_DOC_KEYS.has(key);
      const formattedHtml = isMultiline
        ? escapeDocumentHtml(val).replace(/\n/g, '<br>')
        : escapeDocumentHtml(val);
      tplHtml = replacePlaceholderWithDocVar(tplHtml, key, formattedHtml);
    }
    renderedHtml = sanitizeDocumentBodyHtml(tplHtml);
  }

  const defaultTitle =
    stepType === 'proposal'
      ? fields.proposal_title
        ? `${PROPOSAL_DOCUMENT_TITLE}（${fields.proposal_title}）`
        : PROPOSAL_DOCUMENT_TITLE
      : stepType === 'estimate'
        ? fields.proposal_title || `${fields.project_name || ''} 御見積書`.trim()
        : stepType === 'contract'
          ? fields.project_name
            ? `業務委託基本契約書（${fields.project_name}）`
            : '業務委託基本契約書'
          : stepType === 'invoice'
            ? fields.project_name
              ? `御請求書（${fields.project_name}）`
              : '御請求書'
            : fields.report_title || '月次業務報告書';

  const title = String(body.title || '').trim() || defaultTitle;
  const summary =
    String(body.summary || '').trim() ||
    `${templateMeta.stepNum} ${DOCUMENT_TYPE_LABELS[stepType]}「${title}」の下書き（承認後に確定・PDF化可能）`;

  return {
    ok: true,
    draft: {
      documentId,
      documentType: stepType,
      templateId,
      paymentMode,
      invoiceSubtype,
      title,
      summary,
      companyId,
      contactId,
      dealId,
      leadId,
      fields,
      items,
      bodyHtml: renderedHtml,
      bodyText: extractPlainTextFromDocumentHtml(renderedHtml),
    },
  };
}

export interface NormalizedMuseDocumentSendDraft {
  documentId: string;
  recipientEmail: string | null;
  contactId: string | null;
  companyId: string | null;
  subject: string;
  body: string;
  attachPdf: boolean;
  deliveryFormat: 'pdf_attachment' | 'web_link' | 'both';
  title: string;
  summary: string;
}

export function normalizeMuseDocumentSendDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseDocumentSendDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const documentId = String(body.documentId || '').trim();
  if (!DOC_UUID_RE.test(documentId)) {
    return { ok: false, error: '送信対象の documentId（UUID）を指定してください。' };
  }

  const recipientEmailRaw = String(body.recipientEmail || body.recipientAddress || '').trim();
  if (recipientEmailRaw && !DOC_EMAIL_RE.test(recipientEmailRaw)) {
    return { ok: false, error: 'recipientEmail のメールアドレス形式が不正です。' };
  }

  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const companyId = body.companyId ? String(body.companyId).trim() : null;

  const emailBody = String(body.body || '').trim();
  if (!emailBody) {
    return { ok: false, error: '送信メール本文（body）を指定してください。' };
  }

  const subject = String(body.subject || '').trim();
  const attachPdf = body.attachPdf !== false;
  const rawFormat = String(body.deliveryFormat || (attachPdf ? 'pdf_attachment' : 'web_link')).trim();
  const deliveryFormat: 'pdf_attachment' | 'web_link' | 'both' =
    rawFormat === 'web_link' || rawFormat === 'both' || rawFormat === 'pdf_attachment'
      ? rawFormat
      : attachPdf
        ? 'pdf_attachment'
        : 'web_link';

  const title = String(body.title || '').trim() || `重要書類メール送信案 (${documentId.slice(0, 8)})`;
  const summary =
    String(body.summary || '').trim() ||
    `${recipientEmailRaw || '担当者宛'} への重要書類メール送信案（承認後に送信・履歴記録）`;

  return {
    ok: true,
    draft: {
      documentId,
      recipientEmail: recipientEmailRaw || null,
      contactId,
      companyId,
      subject,
      body: emailBody,
      attachPdf,
      deliveryFormat,
      title,
      summary,
    },
  };
}

export interface NormalizedMuseDealUpdateDraft {
  dealId: string;
  status: string;
  note: string | null;
  hasNote: boolean;
  title: string;
  summary: string;
}

export function normalizeMuseDealUpdateDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseDealUpdateDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const dealId = String(body.dealId ?? body.id ?? '').trim();
  if (!dealId) {
    return { ok: false, error: '更新対象の dealId を指定してください。' };
  }
  if (dealId.length > 120 || /[\r\n]/.test(dealId)) {
    return { ok: false, error: 'dealId の形式が不正です。' };
  }

  const rawStatus = String(
    body.status ?? body.proposalStatus ?? body.proposal_status ?? body.stage ?? '',
  ).trim();
  if (!rawStatus) {
    return { ok: false, error: '更新後の商談ステータス（status）を指定してください。' };
  }
  if (rawStatus.length > 60 || /[\r\n]/.test(rawStatus)) {
    return { ok: false, error: 'status は60文字以内の1行文字列で指定してください。' };
  }

  const hasNoteField = body.note !== undefined || body.memo !== undefined;
  const rawNote = body.note !== undefined ? body.note : body.memo;
  const trimmedNote = rawNote === null || rawNote === undefined ? '' : String(rawNote).trim();
  if (trimmedNote.length > 4000) {
    return { ok: false, error: 'note は4000文字以内で指定してください。' };
  }

  const note = trimmedNote || null;
  const hasNote = hasNoteField && note !== null;
  const customTitle = String(body.title || '').trim();
  const customSummary = String(body.summary || '').trim();

  const title = customTitle || `商談ステータス更新案: ${dealId} → ${rawStatus}`;
  const summary =
    customSummary ||
    `商談（${dealId}）のステータスを「${rawStatus}」に更新` +
      (note ? `（メモ: ${note.slice(0, 60)}${note.length > 60 ? '…' : ''}）` : '');

  return {
    ok: true,
    draft: {
      dealId,
      status: rawStatus,
      note,
      hasNote,
      title,
      summary,
    },
  };
}

export type MuseContractStatus =
  | 'draft'
  | 'under_review'
  | 'sent'
  | 'signed'
  | 'expired'
  | 'canceled';
export type MuseInvoiceStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'issued'
  | 'paid'
  | 'overdue'
  | 'canceled';
export type MuseRetainerStatus =
  | 'planned'
  | 'active'
  | 'paused'
  | 'completed'
  | 'canceled';

const CONTRACT_DRAFT_STATUSES = new Set<MuseContractStatus>(['draft', 'under_review']);
const CONTRACT_CONFIRM_STATUSES = new Set<MuseContractStatus>(['sent', 'signed', 'expired', 'canceled']);
const VALID_CONTRACT_STATUSES = new Set<MuseContractStatus>([
  'draft',
  'under_review',
  'sent',
  'signed',
  'expired',
  'canceled',
]);

const INVOICE_DRAFT_STATUSES = new Set<MuseInvoiceStatus>(['draft', 'awaiting_approval']);
const INVOICE_CONFIRM_STATUSES = new Set<MuseInvoiceStatus>(['issued', 'paid', 'overdue', 'canceled']);
const VALID_INVOICE_STATUSES = new Set<MuseInvoiceStatus>([
  'draft',
  'awaiting_approval',
  'issued',
  'paid',
  'overdue',
  'canceled',
]);

const RETAINER_DRAFT_STATUSES = new Set<MuseRetainerStatus>(['planned']);
const RETAINER_CONFIRM_STATUSES = new Set<MuseRetainerStatus>([
  'active',
  'paused',
  'completed',
  'canceled',
]);
const VALID_RETAINER_STATUSES = new Set<MuseRetainerStatus>([
  'planned',
  'active',
  'paused',
  'completed',
  'canceled',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeOptionalIsoDate(raw: unknown, fieldName: string): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const s = String(raw).trim();
  if (!ISO_DATE_RE.test(s)) {
    return { ok: false, error: `${fieldName} は YYYY-MM-DD 形式で指定してください。` };
  }
  return { ok: true, value: s };
}

function normalizeOptionalIsoTimestamp(raw: unknown, fieldName: string): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const s = String(raw).trim();
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) {
    return { ok: false, error: `${fieldName} の日時形式が不正です。` };
  }
  return { ok: true, value: new Date(ms).toISOString() };
}

function parseNonNegativeNumber(raw: unknown, fieldName: string): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const cleaned = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,円¥\s]/g, ''));
  if (!Number.isFinite(cleaned) || cleaned < 0) {
    return { ok: false, error: `${fieldName} は 0 以上の数値で指定してください。` };
  }
  return { ok: true, value: Math.round(cleaned * 100) / 100 };
}

export interface RawMuseOperationsPayload {
  contracts?: any[];
  invoices?: any[];
  engagements?: any[];
  meetings?: any[];
  customers?: any[];
  companies?: any[];
  contacts?: any[];
  deals?: any[];
}

export function buildOperationsDataFromRaw(
  raw: RawMuseOperationsPayload,
  filters: {
    type?: string;
    status?: string;
    companyId?: string;
    limit?: number;
  } = {},
) {
  const companiesMap = new Map<string, any>();
  for (const c of Array.isArray(raw.companies) ? raw.companies : []) {
    if (c?.id) companiesMap.set(String(c.id), c);
  }
  const contactsMap = new Map<string, any>();
  for (const ct of Array.isArray(raw.contacts) ? raw.contacts : []) {
    if (ct?.id) contactsMap.set(String(ct.id), ct);
  }

  const companyFilter = String(filters.companyId || '').trim();
  const statusFilter = String(filters.status || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(filters.limit || 100) || 100, 300));

  const dedupedContracts = dedupeRecordsById(
    (Array.isArray(raw.contracts) ? raw.contracts : []).map((c: any) => ({
      ...c,
      _canonicalId: String(c?.legacy_id || c?.id || ''),
      id: String(c?.id || ''),
    })),
  );
  const contracts = dedupedContracts
    .filter((c: any) => {
      if (companyFilter && String(c.company_id || '') !== companyFilter) return false;
      if (statusFilter && statusFilter !== 'all' && String(c.status || '').toLowerCase() !== statusFilter) return false;
      return true;
    })
    .slice(0, limit)
    .map((c: any) => ({
      id: String(c.id),
      legacyId: c.legacy_id || null,
      title: String(c.title || ''),
      counterpartyName:
        c.counterparty_name ||
        (c.company_id ? companiesMap.get(String(c.company_id))?.company_name : null) ||
        null,
      contractType: String(c.contract_type || 'service_agreement'),
      status: String(c.status || 'draft'),
      companyId: c.company_id || null,
      companyName: c.company_id ? companiesMap.get(String(c.company_id))?.company_name || null : null,
      contactId: c.contact_id || null,
      contactName: c.contact_id ? contactsMap.get(String(c.contact_id))?.full_name || null : null,
      dealId: c.deal_id || null,
      productId: c.product_id || null,
      documentId: c.document_id || null,
      amount: Number(c.amount || 0) || 0,
      startDate: c.start_date || null,
      endDate: c.end_date || null,
      notes: c.notes || null,
      createdAt: c.created_at || null,
      updatedAt: c.updated_at || null,
    }));

  const dedupedInvoices = dedupeRecordsById(
    (Array.isArray(raw.invoices) ? raw.invoices : []).map((inv: any) => ({
      ...inv,
      id: String(inv?.id || ''),
    })),
  );
  const invoices = dedupedInvoices
    .filter((inv: any) => {
      if (companyFilter && String(inv.company_id || '') !== companyFilter) return false;
      if (statusFilter && statusFilter !== 'all' && String(inv.status || '').toLowerCase() !== statusFilter) return false;
      return true;
    })
    .slice(0, limit)
    .map((inv: any) => {
      const amounts = getInvoiceAmounts({
        amount: Number(inv.amount || 0),
        taxAmount: inv.tax_amount == null ? undefined : Number(inv.tax_amount),
      });
      return {
        id: String(inv.id),
        legacyId: inv.legacy_id || null,
        invoiceNumber: String(inv.invoice_number || ''),
        title: String(inv.title || ''),
        recipientName:
          inv.recipient_name ||
          (inv.company_id ? companiesMap.get(String(inv.company_id))?.company_name : null) ||
          null,
        status: String(inv.status || 'draft'),
        companyId: inv.company_id || null,
        companyName: inv.company_id ? companiesMap.get(String(inv.company_id))?.company_name || null : null,
        contactId: inv.contact_id || null,
        contractId: inv.contract_id || null,
        productId: inv.product_id || null,
        documentId: inv.document_id || null,
        amount: amounts.subtotal,
        taxAmount: amounts.taxAmount,
        totalWithTax: amounts.totalWithTax,
        issueDate: inv.issue_date || null,
        dueDate: inv.due_date || null,
        paidAt: inv.paid_at || null,
        notes: inv.notes || null,
        createdAt: inv.created_at || null,
        updatedAt: inv.updated_at || null,
      };
    });

  const retainers = (Array.isArray(raw.engagements) ? raw.engagements : [])
    .filter((e: any) => {
      if (companyFilter && String(e.company_id || '') !== companyFilter) return false;
      if (statusFilter && statusFilter !== 'all' && String(e.status || '').toLowerCase() !== statusFilter) return false;
      return true;
    })
    .slice(0, limit)
    .map((e: any) => ({
      id: String(e.id),
      companyId: e.company_id || null,
      companyName: e.company_id ? companiesMap.get(String(e.company_id))?.company_name || null : null,
      contactId: e.contact_id || null,
      contactName: e.contact_id ? contactsMap.get(String(e.contact_id))?.full_name || null : null,
      contractId: e.contract_id || null,
      serviceType: String(e.service_type || 'retainer'),
      title: String(e.title || ''),
      status: String(e.status || 'planned'),
      nextMeetingAt: e.next_meeting_at || null,
      milestoneData: Array.isArray(e.milestone_data) ? e.milestone_data : [],
      supportDetails: e.support_details && typeof e.support_details === 'object' ? e.support_details : {},
      notes: e.notes || null,
      createdAt: e.created_at || null,
      updatedAt: e.updated_at || null,
    }));

  const meetings = (Array.isArray(raw.meetings) ? raw.meetings : [])
    .filter((m: any) => !companyFilter || String(m.company_id || '') === companyFilter)
    .slice(0, limit)
    .map((m: any) => ({
      id: String(m.id),
      engagementId: String(m.engagement_id || ''),
      companyId: m.company_id || null,
      companyName: m.company_id ? companiesMap.get(String(m.company_id))?.company_name || null : null,
      occurredAt: m.occurred_at || null,
      purpose: String(m.purpose || ''),
      topic: String(m.topic || ''),
      discussion: String(m.discussion || ''),
      decisions: String(m.decisions || ''),
      unresolvedItems: String(m.unresolved_items || ''),
      clientHomework: String(m.client_homework || ''),
      mstHomework: String(m.mst_homework || ''),
      nextTopic: String(m.next_topic || ''),
      nextMeetingAt: m.next_meeting_at || null,
    }));

  const customers = (Array.isArray(raw.customers) ? raw.customers : [])
    .filter((cu: any) => !companyFilter || String(cu.company_id || '') === companyFilter)
    .slice(0, limit)
    .map((cu: any) => ({
      id: String(cu.id),
      companyId: cu.company_id || null,
      companyName: cu.company_id ? companiesMap.get(String(cu.company_id))?.company_name || null : null,
      contractStatus: cu.contract_status || null,
      contractStartDate: cu.contract_start_date || null,
      memo: cu.memo || null,
      lastUpdatedAt: cu.last_updated_at || null,
    }));

  const typeFilter = String(filters.type || 'all').trim().toLowerCase();
  const isAllTypes = !typeFilter || typeFilter === 'all';
  const includeContracts = isAllTypes || typeFilter === 'contract' || typeFilter === 'contracts';
  const includeInvoices = isAllTypes || typeFilter === 'invoice' || typeFilter === 'invoices';
  const includeRetainers =
    isAllTypes ||
    typeFilter === 'retainer' ||
    typeFilter === 'retainers' ||
    typeFilter === 'engagement' ||
    typeFilter === 'engagements';
  const includeMeetings =
    isAllTypes ||
    typeFilter === 'meeting' ||
    typeFilter === 'meetings' ||
    typeFilter === 'retainer' ||
    typeFilter === 'retainers' ||
    typeFilter === 'engagement' ||
    typeFilter === 'engagements';
  const includeCustomers = isAllTypes || typeFilter === 'customer' || typeFilter === 'customers';

  return {
    summary: {
      contractsCount: contracts.length,
      contractsDraftCount: contracts.filter((c) => CONTRACT_DRAFT_STATUSES.has(c.status as MuseContractStatus)).length,
      contractsSignedCount: contracts.filter((c) => c.status === 'signed').length,
      invoicesCount: invoices.length,
      invoicesDraftCount: invoices.filter((i) => INVOICE_DRAFT_STATUSES.has(i.status as MuseInvoiceStatus)).length,
      invoicesUnpaidCount: invoices.filter((i) => i.status === 'issued' || i.status === 'overdue').length,
      retainersCount: retainers.length,
      retainersActiveCount: retainers.filter((r) => r.status === 'active').length,
      meetingsCount: meetings.length,
      customersCount: customers.length,
    },
    contracts: includeContracts ? contracts : [],
    invoices: includeInvoices ? invoices : [],
    retainers: includeRetainers ? retainers : [],
    meetings: includeMeetings ? meetings : [],
    customers: includeCustomers ? customers : [],
  };
}

// --- 1A. 契約下書き・確定承認 ---
export interface NormalizedMuseContractDraft {
  contractId: string | null;
  operation: 'create' | 'update' | 'confirm';
  requiresConfirmation: boolean;
  title: string;
  companyId: string | null;
  contactId: string | null;
  dealId: string | null;
  productId: string | null;
  documentId: string | null;
  counterpartyName: string | null;
  contractType: string;
  status: MuseContractStatus;
  amount: number | null;
  startDate: string | null;
  endDate: string | null;
  notes: string | null;
  queueTitle: string;
  summary: string;
}

export function normalizeMuseContractDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseContractDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const contractId = body.contractId ? String(body.contractId).trim() : null;
  if (contractId && !DOC_UUID_RE.test(contractId)) {
    return { ok: false, error: 'contractId は有効なUUID形式で指定してください。' };
  }

  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const documentId = body.documentId ? String(body.documentId).trim() : null;
  if (documentId && !DOC_UUID_RE.test(documentId)) {
    return { ok: false, error: 'documentId は有効なUUID形式で指定してください。' };
  }
  const dealId = body.dealId ? String(body.dealId).trim() : null;
  const productId = body.productId ? String(body.productId).trim() : null;
  const counterpartyName = body.counterpartyName ? String(body.counterpartyName).trim() : null;
  const contractType = String(body.contractType || 'service_agreement').trim() || 'service_agreement';

  const rawConfirmFlag = body.confirm === true || String(body.operation || '').trim().toLowerCase() === 'confirm';
  const rawStatus = String(body.status || (rawConfirmFlag ? 'signed' : 'draft')).trim().toLowerCase() as MuseContractStatus;
  if (!VALID_CONTRACT_STATUSES.has(rawStatus)) {
    return {
      ok: false,
      error: "status は 'draft' | 'under_review' | 'sent' | 'signed' | 'expired' | 'canceled' のいずれかを指定してください。",
    };
  }
  if (!contractId && CONTRACT_CONFIRM_STATUSES.has(rawStatus) && body.confirm !== true) {
    return {
      ok: false,
      error:
        "契約は原則「下書き（draft / under_review）」で作成してください。確定ステータス（signed / sent 等）を提案する場合は既存 contractId を指定するか confirm: true を明示してください。",
    };
  }

  const requiresConfirmation = CONTRACT_CONFIRM_STATUSES.has(rawStatus);
  const operation: 'create' | 'update' | 'confirm' = requiresConfirmation
    ? 'confirm'
    : contractId
      ? 'update'
      : 'create';

  const title = String(body.title || '').trim();
  if (!contractId && !title) {
    return { ok: false, error: '新規契約下書きを作成する場合は title を指定してください。' };
  }

  const amountRes = parseNonNegativeNumber(body.amount, 'amount');
  if (!amountRes.ok) return amountRes;
  const startDateRes = normalizeOptionalIsoDate(body.startDate, 'startDate');
  if (!startDateRes.ok) return startDateRes;
  const endDateRes = normalizeOptionalIsoDate(body.endDate, 'endDate');
  if (!endDateRes.ok) return endDateRes;
  const notes = body.notes === undefined || body.notes === null ? null : String(body.notes).trim() || null;

  const displayLabel = title || counterpartyName || contractId || '契約';
  const queueTitle = requiresConfirmation
    ? `【契約確定承認】${displayLabel} → ${rawStatus}`
    : contractId
      ? `契約下書き更新案: ${displayLabel}`
      : `契約下書き作成案: ${displayLabel}`;
  const summary =
    String(body.summary || '').trim() ||
    (requiresConfirmation
      ? `契約「${displayLabel}」をステータス「${rawStatus}」へ確定変更（OS承認必須）`
      : `契約「${displayLabel}」を下書き（${rawStatus}）として登録・更新`);

  return {
    ok: true,
    draft: {
      contractId,
      operation,
      requiresConfirmation,
      title: displayLabel,
      companyId,
      contactId,
      dealId,
      productId,
      documentId,
      counterpartyName,
      contractType,
      status: rawStatus,
      amount: amountRes.value,
      startDate: startDateRes.value,
      endDate: endDateRes.value,
      notes,
      queueTitle,
      summary,
    },
  };
}

// --- 1B. 請求下書き・確定承認 ---
export interface NormalizedMuseInvoiceDraft {
  invoiceId: string | null;
  operation: 'create' | 'update' | 'confirm';
  requiresConfirmation: boolean;
  invoiceNumber: string | null;
  title: string;
  companyId: string | null;
  contactId: string | null;
  contractId: string | null;
  productId: string | null;
  documentId: string | null;
  recipientName: string | null;
  status: MuseInvoiceStatus;
  amount: number | null;
  taxAmount: number | null;
  issueDate: string | null;
  dueDate: string | null;
  paidAt: string | null;
  notes: string | null;
  queueTitle: string;
  summary: string;
}

export function normalizeMuseInvoiceDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseInvoiceDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const invoiceId = body.invoiceId ? String(body.invoiceId).trim() : null;
  if (invoiceId && !DOC_UUID_RE.test(invoiceId)) {
    return { ok: false, error: 'invoiceId は有効なUUID形式で指定してください。' };
  }

  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const contractId = body.contractId ? String(body.contractId).trim() : null;
  if (contractId && !DOC_UUID_RE.test(contractId)) {
    return { ok: false, error: 'contractId は有効なUUID形式で指定してください。' };
  }
  const documentId = body.documentId ? String(body.documentId).trim() : null;
  if (documentId && !DOC_UUID_RE.test(documentId)) {
    return { ok: false, error: 'documentId は有効なUUID形式で指定してください。' };
  }
  const productId = body.productId ? String(body.productId).trim() : null;
  const recipientName = body.recipientName ? String(body.recipientName).trim() : null;
  const invoiceNumber = body.invoiceNumber ? String(body.invoiceNumber).trim() : null;
  if (invoiceNumber && (invoiceNumber.length > 80 || /[\r\n]/.test(invoiceNumber))) {
    return { ok: false, error: 'invoiceNumber の形式が不正です。' };
  }

  const rawConfirmFlag = body.confirm === true || String(body.operation || '').trim().toLowerCase() === 'confirm';
  const rawStatus = String(body.status || (rawConfirmFlag ? 'issued' : 'draft')).trim().toLowerCase() as MuseInvoiceStatus;
  if (!VALID_INVOICE_STATUSES.has(rawStatus)) {
    return {
      ok: false,
      error: "status は 'draft' | 'awaiting_approval' | 'issued' | 'paid' | 'overdue' | 'canceled' のいずれかを指定してください。",
    };
  }
  if (!invoiceId && INVOICE_CONFIRM_STATUSES.has(rawStatus) && body.confirm !== true) {
    return {
      ok: false,
      error:
        "請求は原則「下書き（draft / awaiting_approval）」で作成してください。発行・入金確定（issued / paid 等）を提案する場合は既存 invoiceId を指定するか confirm: true を明示してください。",
    };
  }

  const requiresConfirmation = INVOICE_CONFIRM_STATUSES.has(rawStatus);
  const operation: 'create' | 'update' | 'confirm' = requiresConfirmation
    ? 'confirm'
    : invoiceId
      ? 'update'
      : 'create';

  const title = String(body.title || '').trim();
  if (!invoiceId && !title) {
    return { ok: false, error: '新規請求下書きを作成する場合は title を指定してください。' };
  }

  const amountRes = parseNonNegativeNumber(body.amount, 'amount');
  if (!amountRes.ok) return amountRes;
  const taxRes = parseNonNegativeNumber(body.taxAmount, 'taxAmount');
  if (!taxRes.ok) return taxRes;
  const computedTax =
    taxRes.value !== null ? taxRes.value : amountRes.value !== null ? Math.floor(amountRes.value * 0.1) : null;

  const issueDateRes = normalizeOptionalIsoDate(body.issueDate, 'issueDate');
  if (!issueDateRes.ok) return issueDateRes;
  const dueDateRes = normalizeOptionalIsoDate(body.dueDate, 'dueDate');
  if (!dueDateRes.ok) return dueDateRes;
  const paidAtRes = normalizeOptionalIsoDate(body.paidAt, 'paidAt');
  if (!paidAtRes.ok) return paidAtRes;
  const notes = body.notes === undefined || body.notes === null ? null : String(body.notes).trim() || null;

  const displayLabel = title || invoiceNumber || recipientName || invoiceId || '請求';
  const queueTitle = requiresConfirmation
    ? `【請求確定承認】${displayLabel} → ${rawStatus}`
    : invoiceId
      ? `請求下書き更新案: ${displayLabel}`
      : `請求下書き作成案: ${displayLabel}`;
  const summary =
    String(body.summary || '').trim() ||
    (requiresConfirmation
      ? `請求「${displayLabel}」をステータス「${rawStatus}」へ確定変更（OS承認必須）`
      : `請求「${displayLabel}」を下書き（${rawStatus}）として登録・更新`);

  return {
    ok: true,
    draft: {
      invoiceId,
      operation,
      requiresConfirmation,
      invoiceNumber,
      title: displayLabel,
      companyId,
      contactId,
      contractId,
      productId,
      documentId,
      recipientName,
      status: rawStatus,
      amount: amountRes.value,
      taxAmount: computedTax,
      issueDate: issueDateRes.value,
      dueDate: dueDateRes.value,
      paidAt: paidAtRes.value,
      notes,
      queueTitle,
      summary,
    },
  };
}

// --- 1C. 顧問支援（リテイナー・伴走支援）下書き・確定承認 ---
export interface NormalizedMuseRetainerMeetingInput {
  occurredAt: string;
  purpose: string;
  topic: string;
  discussion: string;
  decisions: string;
  unresolvedItems: string;
  clientHomework: string;
  mstHomework: string;
  nextTopic: string;
  nextMeetingAt: string | null;
}

export interface NormalizedMuseRetainerDraft {
  engagementId: string | null;
  operation: 'create' | 'update' | 'confirm' | 'add_meeting';
  requiresConfirmation: boolean;
  companyId: string | null;
  contactId: string | null;
  contractId: string | null;
  serviceType: 'retainer' | 'implementation_support';
  title: string;
  status: MuseRetainerStatus;
  nextMeetingAt: string | null;
  supportDetails: Record<string, any> | null;
  milestones: any[] | null;
  meeting: NormalizedMuseRetainerMeetingInput | null;
  notes: string | null;
  queueTitle: string;
  summary: string;
}

export function normalizeMuseRetainerDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseRetainerDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const engagementId = body.engagementId ? String(body.engagementId).trim() : null;
  if (engagementId && !DOC_UUID_RE.test(engagementId)) {
    return { ok: false, error: 'engagementId は有効なUUID形式で指定してください。' };
  }

  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const contractId = body.contractId ? String(body.contractId).trim() : null;
  if (contractId && !DOC_UUID_RE.test(contractId)) {
    return { ok: false, error: 'contractId は有効なUUID形式で指定してください。' };
  }

  const rawServiceType = String(body.serviceType || 'retainer').trim();
  const serviceType: 'retainer' | 'implementation_support' =
    rawServiceType === 'implementation_support' ? 'implementation_support' : 'retainer';

  const rawConfirmFlag = body.confirm === true || String(body.operation || '').trim().toLowerCase() === 'confirm';
  const rawStatus = String(body.status || (rawConfirmFlag ? 'active' : 'planned')).trim().toLowerCase() as MuseRetainerStatus;
  if (!VALID_RETAINER_STATUSES.has(rawStatus)) {
    return {
      ok: false,
      error: "status は 'planned' | 'active' | 'paused' | 'completed' | 'canceled' のいずれかを指定してください。",
    };
  }
  if (!engagementId && RETAINER_CONFIRM_STATUSES.has(rawStatus) && body.confirm !== true) {
    return {
      ok: false,
      error:
        "顧問支援・伴走支援は原則「計画中（planned）」で下書き作成してください。稼働開始・完了（active / completed 等）を提案する場合は既存 engagementId を指定するか confirm: true を明示してください。",
    };
  }

  const requiresConfirmation = RETAINER_CONFIRM_STATUSES.has(rawStatus);
  const nextMeetingRes = normalizeOptionalIsoTimestamp(body.nextMeetingAt, 'nextMeetingAt');
  if (!nextMeetingRes.ok) return nextMeetingRes;

  let meeting: NormalizedMuseRetainerMeetingInput | null = null;
  if (body.meeting && typeof body.meeting === 'object' && !Array.isArray(body.meeting)) {
    const m = body.meeting;
    const topic = String(m.topic || '').trim();
    if (!topic) {
      return { ok: false, error: 'meeting を指定する場合は meeting.topic を入力してください。' };
    }
    const occurredRes = normalizeOptionalIsoTimestamp(m.occurredAt || new Date().toISOString(), 'meeting.occurredAt');
    if (!occurredRes.ok || !occurredRes.value) {
      return { ok: false, error: 'meeting.occurredAt の日時形式が不正です。' };
    }
    const mNextRes = normalizeOptionalIsoTimestamp(m.nextMeetingAt, 'meeting.nextMeetingAt');
    if (!mNextRes.ok) return mNextRes;
    meeting = {
      occurredAt: occurredRes.value,
      purpose: String(m.purpose || '').trim(),
      topic,
      discussion: String(m.discussion || '').trim(),
      decisions: String(m.decisions || '').trim(),
      unresolvedItems: String(m.unresolvedItems || '').trim(),
      clientHomework: String(m.clientHomework || '').trim(),
      mstHomework: String(m.mstHomework || '').trim(),
      nextTopic: String(m.nextTopic || '').trim(),
      nextMeetingAt: mNextRes.value,
    };
  }

  const operation: 'create' | 'update' | 'confirm' | 'add_meeting' = requiresConfirmation
    ? 'confirm'
    : meeting && engagementId
      ? 'add_meeting'
      : engagementId
        ? 'update'
        : 'create';

  const title = String(body.title || '').trim();
  if (!engagementId && !title) {
    return { ok: false, error: '新規の顧問支援下書きを作成する場合は title を指定してください。' };
  }

  const supportDetails =
    body.supportDetails && typeof body.supportDetails === 'object' && !Array.isArray(body.supportDetails)
      ? body.supportDetails
      : null;
  const milestones = Array.isArray(body.milestones) ? body.milestones : null;
  const notes = body.notes === undefined || body.notes === null ? null : String(body.notes).trim() || null;

  const displayLabel = title || engagementId || '顧問支援';
  const queueTitle = requiresConfirmation
    ? `【顧問支援確定承認】${displayLabel} → ${rawStatus}`
    : meeting
      ? `顧問支援・議事下書き案: ${displayLabel}`
      : engagementId
        ? `顧問支援下書き更新案: ${displayLabel}`
        : `顧問支援下書き作成案: ${displayLabel}`;
  const summary =
    String(body.summary || '').trim() ||
    (requiresConfirmation
      ? `顧問支援「${displayLabel}」をステータス「${rawStatus}」へ確定変更（OS承認必須）`
      : meeting
        ? `顧問支援「${displayLabel}」の打ち合わせ記録案（${meeting.topic}）`
        : `顧問支援「${displayLabel}」を下書き（${rawStatus}）として登録・更新`);

  return {
    ok: true,
    draft: {
      engagementId,
      operation,
      requiresConfirmation,
      companyId,
      contactId,
      contractId,
      serviceType,
      title: displayLabel,
      status: rawStatus,
      nextMeetingAt: nextMeetingRes.value,
      supportDetails,
      milestones,
      meeting,
      notes,
      queueTitle,
      summary,
    },
  };
}

// --- 2. タスク管理（読み取り＋作成・更新下書き） ---
export type MuseTaskStatus = 'waiting' | 'in_progress' | 'pending_approval' | 'completed' | 'blocked';
export type MuseTaskPriority = 'high' | 'medium' | 'low';

const VALID_TASK_STATUSES = new Set<MuseTaskStatus>([
  'waiting',
  'in_progress',
  'pending_approval',
  'completed',
  'blocked',
]);
const VALID_TASK_PRIORITIES = new Set<MuseTaskPriority>(['high', 'medium', 'low']);

export interface RawMuseTasksPayload {
  tasks?: any[];
  projects?: any[];
}

export function buildTasksDataFromRaw(
  raw: RawMuseTasksPayload,
  filters: {
    status?: string;
    priority?: string;
    projectId?: string;
    q?: string;
    limit?: number;
  } = {},
) {
  const projects = (Array.isArray(raw.projects) ? raw.projects : []).map((p: any) => ({
    id: String(p.id),
    name: String(p.name || ''),
    status: String(p.status || 'planning'),
    priority: String(p.priority || 'medium'),
    dueDate: p.due_date || p.payload?.dueDate || null,
    description: p.payload?.description || null,
  }));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const statusFilter = String(filters.status || '').trim();
  const priorityFilter = String(filters.priority || '').trim();
  const projectFilter = String(filters.projectId || '').trim();
  const q = String(filters.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(filters.limit || 100) || 100, 300));

  const allTasks = (Array.isArray(raw.tasks) ? raw.tasks : []).map((t: any) => {
    const payload = t?.payload && typeof t.payload === 'object' ? t.payload : {};
    const projectId = t.project_id || payload.projectId || null;
    return {
      id: String(t.id),
      projectId,
      projectName: projectId ? projectMap.get(String(projectId))?.name || null : null,
      title: String(t.title || payload.title || ''),
      description: String(payload.description || ''),
      status: String(t.status || payload.status || 'waiting'),
      priority: String(t.priority || payload.priority || 'medium'),
      dueDate: t.due_date || payload.dueDate || null,
      assigneeType: String(payload.assigneeType || 'user'),
      workArea: payload.workArea || null,
      sourceCategory: payload.sourceCategory || null,
      taskKind: payload.taskKind || null,
      relatedRecord: t.related_record || payload.relatedRecord || null,
      completionCriteria: payload.completionCriteria || null,
      resultNotes: payload.resultNotes || null,
      createdAt: t.created_at || null,
      updatedAt: t.updated_at || null,
    };
  });

  const summaryCounts = {
    total: allTasks.length,
    waiting: allTasks.filter((t) => t.status === 'waiting').length,
    in_progress: allTasks.filter((t) => t.status === 'in_progress').length,
    pending_approval: allTasks.filter((t) => t.status === 'pending_approval').length,
    completed: allTasks.filter((t) => t.status === 'completed').length,
    blocked: allTasks.filter((t) => t.status === 'blocked').length,
  };

  const filtered = allTasks
    .filter((t) => {
      if (statusFilter && statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter && priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (projectFilter && projectFilter !== 'all' && String(t.projectId || '') !== projectFilter) return false;
      if (q && !`${t.title} ${t.description} ${t.projectName || ''}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .slice(0, limit);

  return {
    total: filtered.length,
    summaryCounts,
    tasks: filtered,
    projects,
  };
}

export interface NormalizedMuseTaskDraft {
  taskId: string | null;
  operation: 'create' | 'update';
  title: string | null;
  status: MuseTaskStatus | null;
  priority: MuseTaskPriority | null;
  dueDate: string | null;
  hasDueDate: boolean;
  projectId: string | null;
  description: string | null;
  assigneeType: 'ai' | 'user' | null;
  workArea: string | null;
  sourceCategory: string | null;
  taskKind: string | null;
  relatedRecord: Record<string, any> | null;
  completionCriteria: string | null;
  resultNotes: string | null;
  queueTitle: string;
  summary: string;
}

export function normalizeMuseTaskDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseTaskDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const taskId = body.taskId ? String(body.taskId).trim() : null;
  if (taskId && (taskId.length > 120 || /[\r\n]/.test(taskId))) {
    return { ok: false, error: 'taskId の形式が不正です。' };
  }

  const rawOp = String(body.operation || (taskId ? 'update' : 'create')).trim().toLowerCase();
  const operation: 'create' | 'update' = rawOp === 'update' || taskId ? 'update' : 'create';

  const title = body.title !== undefined && body.title !== null ? String(body.title).trim() : null;
  if (operation === 'create' && !title) {
    return { ok: false, error: '新規タスク作成時は title を指定してください。' };
  }

  let status: MuseTaskStatus | null = null;
  if (body.status !== undefined && body.status !== null && String(body.status).trim() !== '') {
    const s = String(body.status).trim() as MuseTaskStatus;
    if (!VALID_TASK_STATUSES.has(s)) {
      return {
        ok: false,
        error: "status は 'waiting' | 'in_progress' | 'pending_approval' | 'completed' | 'blocked' のいずれかを指定してください。",
      };
    }
    status = s;
  } else if (operation === 'create') {
    status = 'waiting';
  }

  let priority: MuseTaskPriority | null = null;
  if (body.priority !== undefined && body.priority !== null && String(body.priority).trim() !== '') {
    const p = String(body.priority).trim() as MuseTaskPriority;
    if (!VALID_TASK_PRIORITIES.has(p)) {
      return { ok: false, error: "priority は 'high' | 'medium' | 'low' のいずれかを指定してください。" };
    }
    priority = p;
  } else if (operation === 'create') {
    priority = 'medium';
  }

  const hasDueDate = body.dueDate !== undefined;
  const dueDateRes = normalizeOptionalIsoDate(body.dueDate, 'dueDate');
  if (!dueDateRes.ok) return dueDateRes;

  const projectId = body.projectId ? String(body.projectId).trim() : null;
  const description =
    body.description !== undefined && body.description !== null ? String(body.description).trim() : null;
  const rawAssignee = body.assigneeType ? String(body.assigneeType).trim() : null;
  const assigneeType: 'ai' | 'user' | null =
    rawAssignee === 'ai' || rawAssignee === 'user' ? rawAssignee : operation === 'create' ? 'user' : null;

  const workArea = body.workArea ? String(body.workArea).trim() : null;
  const sourceCategory = body.sourceCategory ? String(body.sourceCategory).trim() : null;
  const taskKind = body.taskKind ? String(body.taskKind).trim() : null;
  const completionCriteria =
    body.completionCriteria !== undefined && body.completionCriteria !== null
      ? String(body.completionCriteria).trim()
      : null;
  const resultNotes =
    body.resultNotes !== undefined && body.resultNotes !== null ? String(body.resultNotes).trim() : null;

  const relatedRecord =
    body.relatedRecord && typeof body.relatedRecord === 'object' && !Array.isArray(body.relatedRecord)
      ? body.relatedRecord
      : null;

  const displayLabel = title || taskId || 'タスク';
  const queueTitle =
    operation === 'update' ? `タスク更新案: ${displayLabel}` : `タスク作成案: ${displayLabel}`;
  const summary =
    String(body.summary || '').trim() ||
    (operation === 'update'
      ? `タスク「${displayLabel}」の更新（${status ? `status=${status}` : '内容更新'}）`
      : `新規タスク「${displayLabel}」の作成（優先度: ${priority}）`);

  return {
    ok: true,
    draft: {
      taskId,
      operation,
      title,
      status,
      priority,
      dueDate: dueDateRes.value,
      hasDueDate,
      projectId,
      description,
      assigneeType,
      workArea,
      sourceCategory,
      taskKind,
      relatedRecord,
      completionCriteria,
      resultNotes,
      queueTitle,
      summary,
    },
  };
}

// --- 3. 受信トレイ振り分け ---
export interface NormalizedMuseInboxTriageDraft {
  channel: 'email' | 'line' | 'forms';
  itemId: string;
  action: 'classify' | 'mark_read' | 'dismiss' | 'update_status' | 'assign_memo';
  triageCategory: string | null;
  status: string | null;
  markRead: boolean;
  dismiss: boolean;
  memo: string | null;
  contactId: string | null;
  companyId: string | null;
  queueTitle: string;
  summary: string;
}

const VALID_FORM_TRIAGE_STATUSES = new Set(['received', 'reviewing', 'converted', 'rejected']);
const VALID_EMAIL_TRIAGE_STATUSES = new Set(['unread', 'triaged', 'action_needed', 'resolved', 'archived']);
const VALID_LINE_TRIAGE_STATUSES = new Set(['read', 'dismissed', 'triaged']);

export function normalizeMuseInboxTriageDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseInboxTriageDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const channel = String(body.channel || '').trim().toLowerCase() as 'email' | 'line' | 'forms';
  if (channel !== 'email' && channel !== 'line' && channel !== 'forms') {
    return { ok: false, error: "channel は 'email' | 'line' | 'forms' のいずれかを指定してください。" };
  }

  const itemId = String(
    body.itemId ?? body.threadId ?? body.submissionId ?? body.messageId ?? body.lineUserId ?? '',
  ).trim();
  if (!itemId) {
    return { ok: false, error: '振り分け対象の itemId（または threadId）を指定してください。' };
  }
  if (itemId.length > 160 || /[\r\n]/.test(itemId)) {
    return { ok: false, error: 'itemId の形式が不正です。' };
  }

  const rawAction = String(body.action || 'classify').trim().toLowerCase();
  const action: NormalizedMuseInboxTriageDraft['action'] =
    rawAction === 'mark_read' || rawAction === 'dismiss' || rawAction === 'update_status' || rawAction === 'assign_memo'
      ? rawAction
      : 'classify';

  const triageCategory = body.triageCategory
    ? String(body.triageCategory).trim()
    : body.category
      ? String(body.category).trim()
      : null;
  if (triageCategory && triageCategory.length > 60) {
    return { ok: false, error: 'triageCategory は60文字以内で指定してください。' };
  }

  let status = body.status ? String(body.status).trim().toLowerCase() : null;
  if (status) {
    if (channel === 'forms' && !VALID_FORM_TRIAGE_STATUSES.has(status)) {
      return {
        ok: false,
        error: "forms の status は 'received' | 'reviewing' | 'converted' | 'rejected' のいずれかを指定してください。",
      };
    }
    if (channel === 'email' && !VALID_EMAIL_TRIAGE_STATUSES.has(status)) {
      return {
        ok: false,
        error: "email の status は 'unread' | 'triaged' | 'action_needed' | 'resolved' | 'archived' のいずれかを指定してください。",
      };
    }
    if (channel === 'line' && !VALID_LINE_TRIAGE_STATUSES.has(status)) {
      return { ok: false, error: "line の status は 'read' | 'dismissed' | 'triaged' のいずれかを指定してください。" };
    }
  } else if (channel === 'forms' && action === 'dismiss') {
    status = 'reviewing';
  } else if (channel === 'email' && (action === 'mark_read' || action === 'dismiss')) {
    status = action === 'dismiss' ? 'resolved' : 'triaged';
  }

  const markRead =
    body.markRead === true ||
    action === 'mark_read' ||
    action === 'dismiss' ||
    status === 'resolved' ||
    status === 'triaged' ||
    status === 'read' ||
    status === 'dismissed';
  const dismiss = body.dismiss === true || action === 'dismiss' || status === 'dismissed';

  const rawMemo = body.memo !== undefined ? body.memo : body.note;
  const memo = rawMemo !== undefined && rawMemo !== null ? String(rawMemo).trim() || null : null;
  if (memo && memo.length > 2000) {
    return { ok: false, error: 'memo は2000文字以内で指定してください。' };
  }

  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const companyId = body.companyId ? String(body.companyId).trim() : null;

  const chLabel = channel === 'email' ? 'メール' : channel === 'line' ? 'LINE' : 'フォーム';
  const queueTitle = `受信トレイ振り分け案 (${chLabel}): ${triageCategory || status || action}`;
  const summary =
    String(body.summary || '').trim() ||
    `${chLabel}（${itemId}）を振り分け（${[
      triageCategory ? `分類: ${triageCategory}` : null,
      status ? `状態: ${status}` : null,
      markRead ? '既読化' : null,
      dismiss ? '対応済み/非表示' : null,
    ]
      .filter(Boolean)
      .join(' / ') || action}）`;

  return {
    ok: true,
    draft: {
      channel,
      itemId,
      action,
      triageCategory,
      status,
      markRead,
      dismiss,
      memo,
      contactId,
      companyId,
      queueTitle,
      summary,
    },
  };
}

// --- 4. 見込み企業登録（企業情報の登録） ---
export interface NormalizedMuseProspectCompanyDraft {
  companyId: string | null;
  companyName: string | null;
  industry: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  postalCode: string | null;
  address: string | null;
  companyStatus: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contactRoleTitle: string | null;
  registerProspect: boolean;
  source: string;
  approachMethod: string;
  prospectStatus: string;
  aiScore: number | null;
  aiReason: string | null;
  targetFlag: boolean;
  memo: string | null;
  queueTitle: string;
  summary: string;
}

export function normalizeMuseProspectCompanyDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; draft: NormalizedMuseProspectCompanyDraft } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const companyName = body.companyName ? String(body.companyName).trim() : null;
  if (!companyId && !companyName) {
    return { ok: false, error: '見込み企業の登録には companyName（または既存 companyId）を指定してください。' };
  }
  if (companyName && companyName.length > 200) {
    return { ok: false, error: 'companyName は200文字以内で指定してください。' };
  }

  const email = body.email ? String(body.email).trim() : null;
  if (email && !DOC_EMAIL_RE.test(email)) {
    return { ok: false, error: 'email のメールアドレス形式が不正です。' };
  }
  const contactEmail = body.contactEmail ? String(body.contactEmail).trim() : email;
  if (contactEmail && !DOC_EMAIL_RE.test(contactEmail)) {
    return { ok: false, error: 'contactEmail のメールアドレス形式が不正です。' };
  }

  let aiScore: number | null = null;
  if (body.aiScore !== undefined && body.aiScore !== null && String(body.aiScore).trim() !== '') {
    const parsedScore = Number(body.aiScore);
    if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) {
      return { ok: false, error: 'aiScore は 0〜100 の数値で指定してください。' };
    }
    aiScore = Math.round(parsedScore);
  }

  const registerProspect = body.registerProspect !== false;
  const source = String(body.source || 'Muse登録').trim() || 'Muse登録';
  const approachMethod = String(body.approachMethod || 'メール').trim() || 'メール';
  const prospectStatus = String(body.prospectStatus || '新規').trim() || '新規';
  const targetFlag = body.targetFlag !== false;
  const displayName = companyName || companyId || '企業';

  const queueTitle = `見込み企業登録案: ${displayName}`;
  const summary =
    String(body.summary || '').trim() ||
    `${displayName}${body.industry ? `（${String(body.industry).trim()}）` : ''} の企業情報${registerProspect ? '・開拓リスト' : ''}登録案`;

  return {
    ok: true,
    draft: {
      companyId,
      companyName,
      industry: body.industry ? String(body.industry).trim() : null,
      website: body.website ? String(body.website).trim() : null,
      phone: body.phone ? String(body.phone).trim() : null,
      email,
      postalCode: body.postalCode ? String(body.postalCode).trim() : null,
      address: body.address ? String(body.address).trim() : null,
      companyStatus: body.status ? String(body.status).trim() : '見込み',
      contactName: body.contactName ? String(body.contactName).trim() : null,
      contactEmail,
      contactPhone: body.contactPhone ? String(body.contactPhone).trim() : null,
      contactRoleTitle: body.contactRoleTitle ? String(body.contactRoleTitle).trim() : null,
      registerProspect,
      source,
      approachMethod,
      prospectStatus,
      aiScore,
      aiReason: body.aiReason ? String(body.aiReason).trim() : null,
      targetFlag,
      memo: body.memo ? String(body.memo).trim() : null,
      queueTitle,
      summary,
    },
  };
}

// --- 5. 営業メール：OSセット文面ベースの個別化下書き ---
export type MuseOutreachTemplateKey =
  | 'one_shot'
  | 'monitor'
  | 'step_1'
  | 'step_2'
  | 'step_3'
  | 'step_4'
  | 'step_5';

export function resolveMuseOutreachTemplateKey(raw: unknown): MuseOutreachTemplateKey | null {
  const s = String(raw ?? 'one_shot').trim().toLowerCase();
  if (!s || s === 'one_shot' || s === 'oneshot' || s === '0' || s === ONE_SHOT_SCENARIO_ID) {
    return 'one_shot';
  }
  if (s === 'monitor' || s === '-1' || s === MONITOR_ONE_SHOT_SCENARIO_ID) {
    return 'monitor';
  }
  const m = s.match(/^(?:step_?)?([1-5])$/);
  if (m && m[1]) {
    return `step_${m[1]}` as MuseOutreachTemplateKey;
  }
  return null;
}

export function buildOsOutreachTemplatesCatalog(raw?: {
  scenarios?: Array<{ scenario_id?: string; config?: Record<string, any>; updated_at?: string }>;
  forms?: Array<{ id?: string; name?: string; public_slug?: string; form_type?: string }>;
}) {
  const scenarioMap = new Map<string, { config?: Record<string, any>; updated_at?: string }>();
  for (const s of Array.isArray(raw?.scenarios) ? raw!.scenarios : []) {
    if (s?.scenario_id) scenarioMap.set(String(s.scenario_id), s);
  }

  const oneShotRow = scenarioMap.get(ONE_SHOT_SCENARIO_ID);
  const monitorRow = scenarioMap.get(MONITOR_ONE_SHOT_SCENARIO_ID);
  const oneShotPreview = resolveOneShotOutreachDraft(
    (oneShotRow?.config || null) as CustomOneShotConfig | null,
    '{{company_name}}',
    '{{contact_name}}',
    '{{industry}}',
    'https://corp.mstcorp.info/diagnosis',
  );
  const monitorPreview = resolveMonitorOutreachDraft(
    (monitorRow?.config || null) as CustomOneShotConfig | null,
    '{{company_name}}',
    '{{contact_name}}',
    '{{industry}}',
    'https://corp.mstcorp.info/diagnosis',
  );

  const templates = [
    {
      templateKey: 'one_shot' as const,
      scenarioId: ONE_SHOT_SCENARIO_ID,
      name: ONE_SHOT_SCENARIO_NAME,
      customized: Boolean(oneShotRow?.config?.emailSubject || oneShotRow?.config?.emailBody),
      subject: oneShotPreview.subject,
      body: oneShotPreview.body,
    },
    {
      templateKey: 'monitor' as const,
      scenarioId: MONITOR_ONE_SHOT_SCENARIO_ID,
      name: MONITOR_ONE_SHOT_SCENARIO_NAME,
      customized: Boolean(monitorRow?.config?.emailSubject || monitorRow?.config?.emailBody),
      subject: monitorPreview.subject,
      body: monitorPreview.body,
    },
    ...[1, 2, 3, 4, 5].map((step) => {
      const tpl = getSalesEmailTemplate(
        step,
        '{{company_name}}',
        '{{contact_name}}',
        undefined,
        'https://corp.mstcorp.info/diagnosis',
      );
      return {
        templateKey: `step_${step}` as MuseOutreachTemplateKey,
        scenarioId: `prospect-step-${step}`,
        name: tpl.name,
        customized: false,
        subject: tpl.subject,
        body: tpl.body,
      };
    }),
  ];

  const publishedForms = (Array.isArray(raw?.forms) ? raw!.forms : []).map((f) => ({
    id: String(f.id || ''),
    name: String(f.name || ''),
    publicSlug: String(f.public_slug || ''),
    url: f.public_slug ? `https://corp.mstcorp.info/f/${f.public_slug}` : 'https://corp.mstcorp.info/diagnosis',
  }));

  return {
    templates,
    industries: Object.keys(INDUSTRY_MESSAGES),
    publishedForms,
    defaultDiagnosticUrl: publishedForms[0]?.url || 'https://corp.mstcorp.info/diagnosis',
  };
}

export interface NormalizedMusePersonalizedOutreachInput {
  templateKey: MuseOutreachTemplateKey;
  prospectId: string | null;
  companyId: string | null;
  contactId: string | null;
  recipientEmail: string | null;
  companyName: string | null;
  contactName: string | null;
  industry: string | null;
  openingHook: string | null;
  customParagraph: string | null;
  subjectOverride: string | null;
  bodyOverride: string | null;
  diagnosticUrl: string | null;
  sendTiming: string;
  customTitle: string | null;
  customSummary: string | null;
}

export function normalizeMusePersonalizedOutreachDraftInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; input: NormalizedMusePersonalizedOutreachInput } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const templateKey = resolveMuseOutreachTemplateKey(
    body.templateKey ?? body.templateId ?? body.scenarioId ?? body.step ?? 'one_shot',
  );
  if (!templateKey) {
    return {
      ok: false,
      error: "templateKey は 'one_shot' | 'monitor' | 'step_1'〜'step_5' のいずれかを指定してください。",
    };
  }

  const prospectId = body.prospectId ? String(body.prospectId).trim() : null;
  if (prospectId && !DOC_UUID_RE.test(prospectId)) {
    return { ok: false, error: 'prospectId は有効なUUID形式で指定してください。' };
  }
  const contactId = body.contactId ? String(body.contactId).trim() : null;
  if (contactId && !DOC_UUID_RE.test(contactId)) {
    return { ok: false, error: 'contactId は有効なUUID形式で指定してください。' };
  }
  const companyId = body.companyId ? String(body.companyId).trim() : null;

  const recipientEmail = body.recipientEmail
    ? String(body.recipientEmail).trim()
    : body.recipientAddress
      ? String(body.recipientAddress).trim()
      : null;
  if (recipientEmail && !DOC_EMAIL_RE.test(recipientEmail)) {
    return { ok: false, error: 'recipientEmail のメールアドレス形式が不正です。' };
  }

  if (!prospectId && !contactId && !companyId && !recipientEmail) {
    return {
      ok: false,
      error: '宛先を特定するため prospectId / contactId / companyId / recipientEmail のいずれかを指定してください。',
    };
  }

  const openingHookRaw = body.openingHook ?? body.personalizationNote ?? null;
  const openingHook = openingHookRaw ? String(openingHookRaw).trim() : null;
  if (openingHook && openingHook.length > 1500) {
    return { ok: false, error: 'openingHook は1500文字以内で指定してください。' };
  }
  const customParagraph = body.customParagraph ? String(body.customParagraph).trim() : null;
  if (customParagraph && customParagraph.length > 2000) {
    return { ok: false, error: 'customParagraph は2000文字以内で指定してください。' };
  }

  return {
    ok: true,
    input: {
      templateKey,
      prospectId,
      companyId,
      contactId,
      recipientEmail,
      companyName: body.companyName ? String(body.companyName).trim() : null,
      contactName: body.contactName ? String(body.contactName).trim() : null,
      industry: body.industry ? String(body.industry).trim() : null,
      openingHook,
      customParagraph,
      subjectOverride: body.subject ? String(body.subject).trim() : null,
      bodyOverride: body.body ? String(body.body).trim() : null,
      diagnosticUrl: body.diagnosticUrl ? String(body.diagnosticUrl).trim() : null,
      sendTiming: String(body.sendTiming || 'immediate_after_approval').trim() || 'immediate_after_approval',
      customTitle: body.title ? String(body.title).trim() : null,
      customSummary: body.summary ? String(body.summary).trim() : null,
    },
  };
}

export function renderPersonalizedOutreachFromOsTemplate(params: {
  input: NormalizedMusePersonalizedOutreachInput;
  resolvedContext?: {
    prospectId?: string | null;
    companyId?: string | null;
    companyName?: string | null;
    industry?: string | null;
    contactId?: string | null;
    contactName?: string | null;
    email?: string | null;
    emailConsentStatus?: string | null;
    customOneShotConfig?: CustomOneShotConfig | null;
    customMonitorConfig?: CustomOneShotConfig | null;
    defaultDiagnosticUrl?: string | null;
  };
}) {
  const { input, resolvedContext } = params;
  const companyName = input.companyName || resolvedContext?.companyName || '貴社';
  const contactName = input.contactName || resolvedContext?.contactName || '';
  const industry = input.industry || resolvedContext?.industry || undefined;
  const diagnosticUrl =
    input.diagnosticUrl || resolvedContext?.defaultDiagnosticUrl || 'https://corp.mstcorp.info/diagnosis';

  const baseDraft =
    input.templateKey === 'one_shot'
      ? resolveOneShotOutreachDraft(
          resolvedContext?.customOneShotConfig || null,
          companyName,
          contactName || undefined,
          industry,
          diagnosticUrl,
        )
      : input.templateKey === 'monitor'
        ? resolveMonitorOutreachDraft(
            resolvedContext?.customMonitorConfig || null,
            companyName,
            contactName || undefined,
            industry,
            diagnosticUrl,
          )
        : getSalesEmailTemplate(
            Number(input.templateKey.replace('step_', '')) || 1,
            companyName,
            contactName || undefined,
            industry,
            diagnosticUrl,
          );

  const applyRemainingPlaceholders = (text: string) =>
    text
      .replace(/\{\{\s*diagnostic_url\s*\}\}/g, diagnosticUrl)
      .replace(/\{\{\s*company_name\s*\}\}|\{(?:company_name|会社名|企業名|法人名)\}/g, companyName)
      .replace(
        /\{\{\s*(?:contact_name|recipient_name)\s*\}\}|\{(?:contact_name|recipient_name|name|お名前|氏名|宛名)\}/g,
        contactName || `${companyName} ご担当者`,
      )
      .replace(/\{(?:link_url|案内URL|診断URL|リンクURL|booking_url|面談予約URL|予約URL)\}/g, diagnosticUrl)
      .replace(/\{(?:industry|業種)\}/g, industry || '中小・小規模法人');

  let subject = applyRemainingPlaceholders(input.subjectOverride || baseDraft.subject);
  let body = applyRemainingPlaceholders(input.bodyOverride || baseDraft.body);

  if (!input.bodyOverride && (input.openingHook || input.customParagraph)) {
    const lines = body.split('\n');
    const firstNonEmptyIdx = lines.findIndex((l) => l.trim() !== '');
    if (input.openingHook) {
      const insertPos = firstNonEmptyIdx >= 0 ? firstNonEmptyIdx + 1 : 0;
      lines.splice(insertPos, 0, '', input.openingHook);
    }
    if (input.customParagraph) {
      const diagIdx = lines.findIndex((l) => l.includes('▼'));
      if (diagIdx > 0) {
        lines.splice(diagIdx, 0, input.customParagraph, '');
      } else {
        lines.push('', input.customParagraph);
      }
    }
    body = lines.join('\n');
  }

  const recipientEmail = input.recipientEmail || resolvedContext?.email || null;
  const emailConsentStatus = resolvedContext?.emailConsentStatus || 'unknown';
  const prospectId = input.prospectId || resolvedContext?.prospectId || null;
  const companyId = input.companyId || resolvedContext?.companyId || null;
  const contactId = input.contactId || resolvedContext?.contactId || null;

  const title = input.customTitle || `個別化営業メール案 (${companyName} / ${input.templateKey})`;
  const summary =
    input.customSummary ||
    `OS標準テンプレート「${baseDraft.name}」を基に ${companyName}（${recipientEmail || '宛先未解決'}）向けに個別化`;

  return {
    templateKey: input.templateKey,
    baseTemplateName: baseDraft.name,
    baseTemplateSubject: baseDraft.subject,
    prospectId,
    companyId,
    contactId,
    companyName,
    contactName: contactName || null,
    industry: industry || null,
    recipientEmail,
    emailConsentStatus,
    openingHook: input.openingHook,
    customParagraph: input.customParagraph,
    diagnosticUrl,
    subject,
    body,
    sendTiming: input.sendTiming,
    title,
    summary,
  };
}

export function normalizeMuseSupabaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const dashboardMatch = trimmed.match(/supabase\.com\/dashboard\/project\/([a-zA-Z0-9_-]+)/);
  if (dashboardMatch && dashboardMatch[1]) {
    return `https://${dashboardMatch[1]}.supabase.co`;
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function formatMuseDbError(err: any, fallbackMessage: string): string {
  if (!err) return fallbackMessage;
  const code = String(err.code || '').trim();
  const rawMsg = String(err.message || err.details || err.hint || '').trim();
  if (
    code === 'PGRST205' ||
    code === '42P01' ||
    /Could not find the table.*muse_|relation .*muse_.* does not exist/i.test(rawMsg)
  ) {
    return 'Muse連携用テーブルが未作成です。Supabase SQL Editor で Muse連携マイグレーション（20261211000000_muse_integration_api.sql 〜 20261218000000_muse_extended_operations_api.sql）を適用してください。';
  }
  if (
    code === 'PGRST203' ||
    /Could not choose the best candidate function.*muse_api_record_send_artifacts/i.test(rawMsg)
  ) {
    return 'Muse送信記録関数（muse_api_record_send_artifacts）の重複オーバーロードが検出されました。Supabase SQL Editor でマイグレーション（20261215000000_fix_muse_record_send_artifacts_overload.sql）を適用してください。';
  }
  return rawMsg || fallbackMessage;
}

export const MUSE_DELETABLE_QUEUE_STATUSES = ['executed', 'failed', 'rejected'] as const;
export type MuseDeletableQueueStatus = (typeof MUSE_DELETABLE_QUEUE_STATUSES)[number];

export function isMuseQueueStatusDeletable(status: string): status is MuseDeletableQueueStatus {
  const normalized = String(status || '').trim().toLowerCase();
  return (
    normalized === 'executed' ||
    normalized === 'failed' ||
    normalized === 'rejected'
  );
}

export function normalizeMuseQueueCleanupStatuses(
  rawStatuses: unknown,
):
  | { ok: true; statuses: MuseDeletableQueueStatus[] }
  | { ok: false; error: string } {
  if (rawStatuses === undefined || rawStatuses === null || rawStatuses === '') {
    return { ok: true, statuses: [...MUSE_DELETABLE_QUEUE_STATUSES] };
  }

  let items: string[] = [];
  if (Array.isArray(rawStatuses)) {
    items = rawStatuses.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
  } else if (typeof rawStatuses === 'string') {
    items = rawStatuses
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
  } else {
    return {
      ok: false,
      error: 'statuses には配列またはカンマ区切り文字列（executed, failed, rejected）を指定してください。',
    };
  }

  if (items.length === 0) {
    return { ok: true, statuses: [...MUSE_DELETABLE_QUEUE_STATUSES] };
  }

  const invalid = items.filter((s) => !isMuseQueueStatusDeletable(s));
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `承認待ち（pending）・承認済み（approved）・実行中（executing）などの項目は削除できません（指定不可: ${invalid.join(', ')}）。削除可能なのは executed / failed / rejected のみです。`,
    };
  }

  return {
    ok: true,
    statuses: Array.from(new Set(items)) as MuseDeletableQueueStatus[],
  };
}

export const VALID_MUSE_MATERIAL_CATEGORIES = [
  'draft',
  'website',
  'landing_page',
  'image',
  'video',
  'document',
  'other',
] as const;
export type MuseMaterialCategory = (typeof VALID_MUSE_MATERIAL_CATEGORIES)[number];

export const VALID_MUSE_MATERIAL_STATUSES = [
  'draft',
  'review',
  'approved',
  'published',
  'archived',
] as const;
export type MuseMaterialStatus = (typeof VALID_MUSE_MATERIAL_STATUSES)[number];

export interface NormalizedMuseMaterialInput {
  title: string;
  category: MuseMaterialCategory;
  itemType: 'link' | 'text';
  externalUrl: string | null;
  contentText: string | null;
  fileName: string | null;
  mimeType: string | null;
  productId: string | null;
  notes: string;
  status: MuseMaterialStatus;
  sourceType: 'muse' | 'manual' | 'system';
  externalKey: string | null;
  strategyRecordId: string | null;
  toolRecordId: string | null;
}

export function normalizeMuseMaterialInput(
  rawBody: Record<string, any> | null | undefined,
): { ok: true; material: NormalizedMuseMaterialInput } | { ok: false; error: string } {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const title = String(body.title || '').trim();
  if (!title) {
    return { ok: false, error: '成果物・資料のタイトル（title）を指定してください。' };
  }

  const rawCategory = String(body.category || body.assetType || 'document').trim().toLowerCase();
  const category: MuseMaterialCategory = (VALID_MUSE_MATERIAL_CATEGORIES as readonly string[]).includes(rawCategory)
    ? (rawCategory as MuseMaterialCategory)
    : 'document';

  const rawStatus = String(body.status || 'published').trim().toLowerCase();
  const status: MuseMaterialStatus = (VALID_MUSE_MATERIAL_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as MuseMaterialStatus)
    : 'published';

  const rawSourceType = String(body.sourceType || 'muse').trim().toLowerCase();
  const sourceType: 'muse' | 'manual' | 'system' =
    rawSourceType === 'manual' || rawSourceType === 'system' ? rawSourceType : 'muse';

  const externalUrlRaw = String(body.externalUrl ?? body.external_url ?? body.url ?? '').trim();
  const contentTextRaw = String(
    body.contentText ?? body.content_text ?? body.content ?? body.body ?? '',
  ).trim();

  let itemType: 'link' | 'text';
  const requestedItemType = String(body.itemType ?? body.item_type ?? '').trim().toLowerCase();
  if (requestedItemType === 'link') {
    itemType = 'link';
  } else if (requestedItemType === 'text') {
    itemType = 'text';
  } else if (externalUrlRaw) {
    itemType = 'link';
  } else {
    itemType = 'text';
  }

  let externalUrl: string | null = null;
  let contentText: string | null = null;

  if (itemType === 'link') {
    if (!externalUrlRaw || !isSafeHttpOrHttpsUrl(externalUrlRaw)) {
      return {
        ok: false,
        error: 'itemType="link" の場合は http:// または https:// で始まる有効な externalUrl を指定してください。',
      };
    }
    externalUrl = externalUrlRaw;
    contentText = contentTextRaw || null;
  } else {
    if (!contentTextRaw) {
      return {
        ok: false,
        error: 'itemType="text" の場合は本文（contentText または content）または有効な externalUrl を指定してください。',
      };
    }
    contentText = contentTextRaw;
  }

  const fileNameRaw = String(body.fileName ?? body.file_name ?? '').trim();
  const mimeTypeRaw = String(body.mimeType ?? body.mime_type ?? '').trim();
  const externalKeyRaw = String(body.externalKey ?? body.external_key ?? body.legacyLocalId ?? '').trim();
  const productIdRaw = String(body.productId ?? body.product_id ?? '').trim();
  const strategyRecordIdRaw = String(body.strategyRecordId ?? body.strategy_record_id ?? '').trim();
  const toolRecordIdRaw = String(body.toolRecordId ?? body.tool_record_id ?? '').trim();
  const notes = String(body.notes ?? body.summary ?? '').trim();

  return {
    ok: true,
    material: {
      title,
      category,
      itemType,
      externalUrl,
      contentText,
      fileName: fileNameRaw || (itemType === 'text' ? `${title.slice(0, 60)}.md` : null),
      mimeType: mimeTypeRaw || (itemType === 'text' ? 'text/markdown' : null),
      productId: productIdRaw || null,
      notes,
      status,
      sourceType,
      externalKey: externalKeyRaw ? `muse:${externalKeyRaw.replace(/^muse:/, '')}` : null,
      strategyRecordId: strategyRecordIdRaw || null,
      toolRecordId: toolRecordIdRaw || null,
    },
  };
}

export function buildMaterialsListFromRaw(
  rawRows: any[],
  filters: {
    category?: string;
    sourceType?: string;
    productId?: string;
    q?: string;
    limit?: number;
  } = {},
) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const categoryFilter = String(filters.category || 'all').trim().toLowerCase();
  const sourceFilter = String(filters.sourceType || 'all').trim().toLowerCase();
  const productFilter = String(filters.productId || 'all').trim();
  const q = String(filters.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(filters.limit || 50) || 50, 200));

  const counts = {
    total: rows.length,
    muse: rows.filter((r) => String(r?.source_type || 'manual') === 'muse').length,
    manual: rows.filter((r) => String(r?.source_type || 'manual') !== 'muse').length,
  };

  const filtered = rows
    .filter((row) => {
      if (categoryFilter && categoryFilter !== 'all' && String(row?.category || '') !== categoryFilter) {
        return false;
      }
      if (sourceFilter && sourceFilter !== 'all' && String(row?.source_type || 'manual') !== sourceFilter) {
        return false;
      }
      if (productFilter && productFilter !== 'all' && String(row?.product_id || '') !== productFilter) {
        return false;
      }
      if (q) {
        const hay = [row?.title, row?.notes, row?.file_name, row?.external_url, row?.content_text]
          .map((v) => String(v || '').toLowerCase())
          .join(' ');
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit)
    .map((row) => ({
      id: String(row.id),
      title: String(row.title || '無題の資料'),
      category: String(row.category || 'document'),
      itemType: String(row.item_type || 'link'),
      status: String(row.status || 'published'),
      sourceType: String(row.source_type || 'manual'),
      externalUrl: row.external_url ?? null,
      contentText: row.content_text ?? null,
      fileName: row.file_name ?? null,
      mimeType: row.mime_type ?? null,
      productId: row.product_id ?? null,
      notes: String(row.notes || ''),
      externalKey: row.legacy_local_id ?? null,
      createdAt: row.created_at ?? null,
      updatedAt: row.updated_at ?? null,
    }));

  return {
    counts,
    items: filtered,
  };
}





