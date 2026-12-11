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

  const deals = dealsRaw.map((d) => ({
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
  }));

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
  const mergedKeywords = splitStringList([...keywordsFromArray, ...keywordsFromSingular]);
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

