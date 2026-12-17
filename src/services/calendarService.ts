import { getSupabase } from '../lib/supabaseClient';
import type { CalendarItem, CustomCalendarEvent, CalendarEventCategory, GoogleSyncedEvent } from '../types/calendar';
import type { ManagedInvoice, ManagedContract } from '../types/matrix';
import type { TaskItem } from '../types';

const STORAGE_KEY_CUSTOM_EVENTS = 'mst_calendar_custom_events_v1';
const STORAGE_KEY_GOOGLE_ICAL_URL = 'mst_calendar_google_ical_url_v1';
const STORAGE_KEY_GOOGLE_EVENTS_CACHE = 'mst_calendar_google_events_cache_v1';
const STORAGE_KEY_GOOGLE_LAST_SYNC = 'mst_calendar_google_last_sync_v1';
const STORAGE_KEY_GOOGLE_CALENDAR_NAME = 'mst_calendar_google_cal_name_v1';

export function loadCustomCalendarEvents(): CustomCalendarEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_EVENTS);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.warn('Failed to load custom calendar events from localStorage:', err);
    return [];
  }
}

export function saveCustomCalendarEvents(events: CustomCalendarEvent[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_CUSTOM_EVENTS, JSON.stringify(events));
  } catch (err) {
    console.warn('Failed to save custom calendar events to localStorage:', err);
  }
}

export function getStoredGoogleIcalUrl(): string {
  try {
    return localStorage.getItem(STORAGE_KEY_GOOGLE_ICAL_URL) || '';
  } catch {
    return '';
  }
}

export function setStoredGoogleIcalUrl(url: string): void {
  try {
    if (url.trim()) {
      localStorage.setItem(STORAGE_KEY_GOOGLE_ICAL_URL, url.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY_GOOGLE_ICAL_URL);
    }
  } catch (err) {
    console.warn('Failed to save iCal URL to localStorage:', err);
  }
}

export function getStoredGoogleEvents(): GoogleSyncedEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_GOOGLE_EVENTS_CACHE);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.warn('Failed to load Google events cache:', err);
    return [];
  }
}

export function setStoredGoogleEvents(events: GoogleSyncedEvent[], calendarName?: string): void {
  try {
    localStorage.setItem(STORAGE_KEY_GOOGLE_EVENTS_CACHE, JSON.stringify(events));
    localStorage.setItem(STORAGE_KEY_GOOGLE_LAST_SYNC, new Date().toISOString());
    if (calendarName) {
      localStorage.setItem(STORAGE_KEY_GOOGLE_CALENDAR_NAME, calendarName);
    }
  } catch (err) {
    console.warn('Failed to cache Google events:', err);
  }
}

export function getGoogleCalendarSyncInfo(): { lastSync: string | null; calendarName: string } {
  try {
    const lastSync = localStorage.getItem(STORAGE_KEY_GOOGLE_LAST_SYNC);
    const calendarName = localStorage.getItem(STORAGE_KEY_GOOGLE_CALENDAR_NAME) || '事業用Googleカレンダー';
    return { lastSync, calendarName };
  } catch {
    return { lastSync: null, calendarName: '事業用Googleカレンダー' };
  }
}

export function clearGoogleCalendarSync(): void {
  try {
    localStorage.removeItem(STORAGE_KEY_GOOGLE_ICAL_URL);
    localStorage.removeItem(STORAGE_KEY_GOOGLE_EVENTS_CACHE);
    localStorage.removeItem(STORAGE_KEY_GOOGLE_LAST_SYNC);
    localStorage.removeItem(STORAGE_KEY_GOOGLE_CALENDAR_NAME);
  } catch (err) {
    console.warn('Failed to clear Google calendar sync:', err);
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const supabase = getSupabase();
    if (!supabase) return {};
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

/**
 * サーバー経由で事業用GoogleカレンダーのiCal feedを取得・パース
 */
export async function fetchGoogleCalendarFromIcal(icalUrl: string): Promise<{
  success: boolean;
  calendarName: string;
  events: GoogleSyncedEvent[];
  syncedTimeRexCount?: number;
  error?: string;
}> {
  try {
    const authHeaders = await getAuthHeaders();
    const res = await fetch('/api/calendar/fetch-ical', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ icalUrl }),
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      return {
        success: false,
        calendarName: '',
        events: [],
        error: data.error || `HTTP ${res.status} エラーが発生しました。`,
      };
    }

    const events: GoogleSyncedEvent[] = Array.isArray(data.events) ? data.events : [];
    const calendarName = data.calendarName || '事業用Googleカレンダー';

    setStoredGoogleEvents(events, calendarName);
    setStoredGoogleIcalUrl(icalUrl);

    return {
      success: true,
      calendarName,
      events,
      syncedTimeRexCount: Number(data.syncedTimeRexCount || 0),
    };
  } catch (err: any) {
    return {
      success: false,
      calendarName: '',
      events: [],
      error: err.message || '通信エラーによりカレンダーを取得できませんでした。',
    };
  }
}

export async function syncTimeRexFromInboxHistory(): Promise<{
  success: boolean;
  syncedCount: number;
  skippedCount?: number;
  detectedTimeRexEmails: number;
  failedCount?: number;
  warnings?: string[];
  error?: string;
}> {
  try {
    const authHeaders = await getAuthHeaders();
    const res = await fetch('/api/timerex/sync-inbox-history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { success: false, syncedCount: 0, detectedTimeRexEmails: 0, error: data.error };
    return {
      success: true,
      syncedCount: data.syncedCount || 0,
      skippedCount: data.skippedCount || 0,
      detectedTimeRexEmails: data.detectedTimeRexEmails || 0,
      failedCount: data.failedCount || 0,
      warnings: Array.isArray(data.warnings) ? data.warnings : undefined,
    };
  } catch (err: any) {
    return { success: false, syncedCount: 0, detectedTimeRexEmails: 0, error: err?.message };
  }
}

export async function fetchServerGoogleSyncConfig(): Promise<{
  configured: boolean;
  icalUrl?: string;
  calendarName?: string;
  lastSyncedAt?: string | null;
}> {
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return { configured: false };
    const res = await fetch('/api/calendar/sync-config', {
      method: 'GET',
      headers: { ...authHeaders },
    });
    if (!res.ok) return { configured: false };
    const data = await res.json().catch(() => ({}));
    return {
      configured: Boolean(data.configured && data.icalUrl),
      icalUrl: typeof data.icalUrl === 'string' ? data.icalUrl : undefined,
      calendarName: typeof data.calendarName === 'string' ? data.calendarName : undefined,
      lastSyncedAt: typeof data.lastSyncedAt === 'string' ? data.lastSyncedAt : null,
    };
  } catch {
    return { configured: false };
  }
}

export async function clearServerGoogleSyncConfig(): Promise<void> {
  try {
    const authHeaders = await getAuthHeaders();
    if (!authHeaders.Authorization) return;
    await fetch('/api/calendar/sync-config', {
      method: 'DELETE',
      headers: { ...authHeaders },
    });
  } catch {
    // non-blocking
  }
}

/**
 * Google カレンダー 1-Click 追加用 URL を生成
 * ユーザーの Google カレンダー Web 画面が開き、タイトル・日時・対象企業・アジェンダが自動入力されます。
 */
export function buildGoogleCalendarUrl(event: {
  title: string;
  date: string;
  startTime?: string;
  endTime?: string;
  isAllDay?: boolean;
  location?: string;
  meetUrl?: string;
  notes?: string;
  companyName?: string;
}): string {
  const cleanDate = event.date.replace(/-/g, '');
  let datesParam = '';

  if (event.startTime && !event.isAllDay) {
    const startHour = event.startTime.replace(':', '');
    let endHour = '';
    if (event.endTime) {
      endHour = event.endTime.replace(':', '');
    } else {
      const [h, m] = event.startTime.split(':').map(Number);
      const endH = (h + 1) % 24;
      endHour = `${String(endH).padStart(2, '0')}${String(m || 0).padStart(2, '0')}`;
    }
    datesParam = `${cleanDate}T${startHour.padEnd(4, '0')}00/${cleanDate}T${endHour.padEnd(4, '0')}00`;
  } else {
    // 終日イベント: 翌日日付を終了とする
    try {
      const parts = event.date.split('-').map(Number);
      const d = new Date(parts[0], parts[1] - 1, parts[2]);
      d.setDate(d.getDate() + 1);
      const nextY = d.getFullYear();
      const nextM = String(d.getMonth() + 1).padStart(2, '0');
      const nextD = String(d.getDate()).padStart(2, '0');
      datesParam = `${cleanDate}/${nextY}${nextM}${nextD}`;
    } catch {
      datesParam = `${cleanDate}/${cleanDate}`;
    }
  }

  const detailsParts: string[] = [];
  if (event.companyName) detailsParts.push(`【対象企業】: ${event.companyName}`);
  if (event.meetUrl) detailsParts.push(`【面談/MTG URL】: ${event.meetUrl}`);
  if (event.notes) detailsParts.push(`【アジェンダ・詳細】:\n${event.notes}`);
  detailsParts.push('------------------------\nMST AI経営OS 統合カレンダー連携');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: datesParam,
    details: detailsParts.join('\n\n'),
    location: event.location || (event.meetUrl ? 'オンライン面談' : ''),
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export interface CalendarDataPayload {
  companies: Array<{ id: string; company_name: string }>;
  deals: Array<any>;
  leads: Array<any>;
  engagements: Array<any>;
  supportMeetings: Array<any>;
  invoices: ManagedInvoice[];
  contracts: ManagedContract[];
  tasks: TaskItem[];
  customEvents: CustomCalendarEvent[];
  googleEvents?: GoogleSyncedEvent[];
}

/**
 * データベースおよびメモリ上の各エンティティから統合カレンダーアイテムリストを生成
 */
function dedupeByKey<T>(list: T[], getKey: (item: T, index: number) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  list.forEach((item, index) => {
    const key = getKey(item, index);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  });
  return out;
}

export function buildAggregatedCalendarItems(payload: CalendarDataPayload): CalendarItem[] {
  const items: CalendarItem[] = [];
  const companyMap = new Map<string, string>();
  payload.companies.forEach((c) => companyMap.set(c.id, c.company_name));

  const uniqueDeals = dedupeByKey(payload.deals || [], (d, i) => String(d?.id || `deal-${i}`));
  const uniqueLeads = dedupeByKey(payload.leads || [], (l, i) => String(l?.id || `lead-${i}`));
  const uniqueEngagements = dedupeByKey(payload.engagements || [], (e, i) => String(e?.id || `eng-${i}`));
  const uniqueSupportMeetings = dedupeByKey(payload.supportMeetings || [], (m, i) => String(m?.id || `mtg-${i}`));
  const uniqueInvoices = dedupeByKey(payload.invoices || [], (inv, i) => String(inv?.id || inv?.invoiceNumber || `inv-${i}`));
  const uniqueContracts = dedupeByKey(payload.contracts || [], (c, i) => String(c?.id || `contract-${i}`));

  const dealMeetingDatesByLeadId = new Map<string, Set<string>>();

  // 1. Deals (商談面談・フォロー期日)
  uniqueDeals.forEach((deal) => {
    const compName = deal.company?.company_name || companyMap.get(deal.company_id) || '企業未設定';
    const baseAmt = typeof deal.total_amount === 'number' ? Math.max(0, deal.total_amount) : undefined;
    const taxAmt = baseAmt !== undefined ? Math.floor(baseAmt * 0.1) : undefined;
    const totalAmt = baseAmt !== undefined ? baseAmt + (taxAmt || 0) : undefined;

    if (deal.meeting_date) {
      const datePart = deal.meeting_date.slice(0, 10);
      const timePart = deal.meeting_date.includes('T') ? deal.meeting_date.slice(11, 16) : undefined;
      if (deal.lead_id) {
        const set = dealMeetingDatesByLeadId.get(String(deal.lead_id)) || new Set<string>();
        set.add(datePart);
        dealMeetingDatesByLeadId.set(String(deal.lead_id), set);
      }
      items.push({
        id: `deal-meeting-${deal.id}`,
        source: 'deal',
        category: 'deal',
        title: `【商談面談】${compName} - ${deal.proposal_plan_name || '提案面談'}`,
        date: datePart,
        startTime: timePart,
        isAllDay: !timePart,
        companyId: deal.company_id,
        companyName: compName,
        status: deal.proposal_status,
        statusLabel: deal.proposal_status || '進行中',
        amount: baseAmt,
        taxAmount: taxAmt,
        totalAmount: totalAmt,
        isTaxExclusive: true,
        notes: deal.memo || undefined,
        linkTab: 'deals',
        linkContext: { companyId: deal.company_id, dealId: deal.id },
        meta: { deal },
      });
    }

    if (deal.next_followup_at) {
      const datePart = deal.next_followup_at.slice(0, 10);
      items.push({
        id: `deal-followup-${deal.id}`,
        source: 'deal',
        category: 'deal',
        title: `【フォロー期日】${compName} - ${deal.proposal_plan_name || '商談検討'}`,
        date: datePart,
        isAllDay: true,
        companyId: deal.company_id,
        companyName: compName,
        status: deal.proposal_status,
        statusLabel: 'フォローアップ',
        amount: baseAmt,
        taxAmount: taxAmt,
        totalAmount: totalAmt,
        isTaxExclusive: true,
        notes: deal.memo || undefined,
        linkTab: 'deals',
        linkContext: { companyId: deal.company_id, dealId: deal.id },
      });
    }
  });

  // 2. Leads (リード面談・初回ヒアリング)
  uniqueLeads.forEach((lead) => {
    const compName = lead.company?.company_name || (lead.company_id ? companyMap.get(lead.company_id) : undefined) || 'リード企業';
    if (lead.meeting_date) {
      const datePart = lead.meeting_date.slice(0, 10);
      const alreadyRepresentedByDeal = dealMeetingDatesByLeadId.get(String(lead.id))?.has(datePart);
      if (!alreadyRepresentedByDeal) {
        const timePart = lead.meeting_start_time || (lead.meeting_date.includes('T') ? lead.meeting_date.slice(11, 16) : undefined);
        items.push({
          id: `lead-meeting-${lead.id}`,
          source: 'lead',
          category: 'deal',
          title: `【初回面談】${compName} - 反響リードヒアリング`,
          date: datePart,
          startTime: timePart,
          isAllDay: !timePart,
          companyId: lead.company_id || undefined,
          companyName: compName,
          status: lead.status,
          statusLabel: lead.status || '新規リード',
          notes: lead.notes || undefined,
          linkTab: 'leads',
          linkContext: { leadId: lead.id, companyId: lead.company_id || undefined },
        });
      }
    }

    if (lead.next_action_at) {
      const datePart = lead.next_action_at.slice(0, 10);
      items.push({
        id: `lead-nextaction-${lead.id}`,
        source: 'lead',
        category: 'deal',
        title: `【次回対応】${compName} - リードアクション`,
        date: datePart,
        isAllDay: true,
        companyId: lead.company_id || undefined,
        companyName: compName,
        status: lead.status,
        statusLabel: 'リード対応',
        notes: lead.notes || undefined,
        linkTab: 'leads',
        linkContext: { leadId: lead.id, companyId: lead.company_id || undefined },
      });
    }
  });

  // 3. Customer Support Engagements (支援案件次回面談)
  const engagementNextMeetingKeys = new Set<string>();
  uniqueEngagements.forEach((eng) => {
    const compName = companyMap.get(eng.company_id) || '支援先企業';
    if (eng.next_meeting_at) {
      const datePart = eng.next_meeting_at.slice(0, 10);
      const timePart = eng.next_meeting_at.includes('T') ? eng.next_meeting_at.slice(11, 16) : undefined;
      engagementNextMeetingKeys.add(`${eng.id}::${datePart}`);
      const details = eng.support_details && typeof eng.support_details === 'object' ? eng.support_details : {};
      items.push({
        id: `support-nextmtg-${eng.id}`,
        source: 'support_engagement',
        category: 'support',
        title: `【定期面談】${compName} - ${eng.title || '顧客支援ミーティング'}`,
        date: datePart,
        startTime: timePart,
        isAllDay: !timePart,
        companyId: eng.company_id,
        companyName: compName,
        status: eng.status,
        statusLabel: details.phase || '支援中',
        notes: [
          details.nextTheme ? `次回テーマ: ${details.nextTheme}` : '',
          details.currentTheme ? `現行テーマ: ${details.currentTheme}` : '',
          details.keyIssue ? `課題: ${details.keyIssue}` : '',
        ].filter(Boolean).join('\n'),
        linkTab: 'customer_operations',
        linkContext: { companyId: eng.company_id, engagementId: eng.id },
      });
    }
  });

  // 4. Customer Support Meetings (個別ミーティング履歴・予定)
  uniqueSupportMeetings.forEach((meeting) => {
    const eng = uniqueEngagements.find((e) => e.id === meeting.engagement_id);
    const compName = eng ? companyMap.get(eng.company_id) || '支援先企業' : '支援先企業';

    if (meeting.next_meeting_at) {
      const datePart = meeting.next_meeting_at.slice(0, 10);
      const dedupeKey = `${meeting.engagement_id}::${datePart}`;
      if (engagementNextMeetingKeys.has(dedupeKey)) {
        return;
      }
      engagementNextMeetingKeys.add(dedupeKey);
      const timePart = meeting.next_meeting_at.includes('T') ? meeting.next_meeting_at.slice(11, 16) : undefined;
      items.push({
        id: `support-meeting-next-${meeting.id}`,
        source: 'support_meeting',
        category: 'support',
        title: `【次回支援面談】${compName} - ${meeting.next_topic || meeting.topic || 'フォローアップ'}`,
        date: datePart,
        startTime: timePart,
        isAllDay: !timePart,
        companyId: eng?.company_id,
        companyName: compName,
        status: 'scheduled',
        statusLabel: '支援面談予定',
        notes: [
          meeting.next_topic ? `次回テーマ: ${meeting.next_topic}` : '',
          meeting.client_homework ? `先方宿題: ${meeting.client_homework}` : '',
          meeting.mst_homework ? `MST宿題: ${meeting.mst_homework}` : '',
        ].filter(Boolean).join('\n'),
        linkTab: 'customer_operations',
        linkContext: { companyId: eng?.company_id, engagementId: meeting.engagement_id },
      });
    }
  });

  // 5. Invoices (請求・入金期日)
  uniqueInvoices.forEach((inv) => {
    if (inv.dueDate) {
      const compName = inv.recipientName || (inv.companyId ? companyMap.get(inv.companyId) : undefined) || '請求先';
      const baseAmt = Math.max(0, Number(inv.amount) || 0);
      const taxAmt = inv.taxAmount != null ? Math.max(0, Number(inv.taxAmount) || 0) : Math.floor(baseAmt * 0.1);
      const totalAmt = baseAmt + taxAmt;

      const statusMap: Record<string, string> = {
        draft: '下書き',
        issued: '請求済（入金待ち）',
        paid: '入金完了',
        overdue: '期限超過・督促',
        canceled: '取消',
      };

      items.push({
        id: `invoice-due-${inv.id}`,
        source: 'invoice',
        category: 'finance',
        title: `【請求期日】${compName} - ${inv.title || inv.invoiceNumber}`,
        date: inv.dueDate.slice(0, 10),
        isAllDay: true,
        companyId: inv.companyId,
        companyName: compName,
        status: inv.status,
        statusLabel: statusMap[inv.status] || inv.status,
        amount: baseAmt,
        taxAmount: taxAmt,
        totalAmount: totalAmt,
        isTaxExclusive: true,
        notes: inv.notes || undefined,
        linkTab: 'document_templates',
        linkContext: { companyId: inv.companyId, documentId: inv.id },
      });
    }
  });

  // 6. Contracts (契約開始日・満了日)
  uniqueContracts.forEach((contract) => {
    const compName = contract.counterpartyName || (contract.companyId ? companyMap.get(contract.companyId) : undefined) || '契約先';
    if (contract.startDate) {
      items.push({
        id: `contract-start-${contract.id}`,
        source: 'contract',
        category: 'finance',
        title: `【契約開始】${compName} - ${contract.title}`,
        date: contract.startDate.slice(0, 10),
        isAllDay: true,
        companyId: contract.companyId,
        companyName: compName,
        status: contract.status,
        statusLabel: '契約開始',
        amount: contract.amount,
        notes: contract.notes || undefined,
        linkTab: 'customer_operations',
        linkContext: { companyId: contract.companyId },
      });
    }
    if (contract.endDate) {
      items.push({
        id: `contract-end-${contract.id}`,
        source: 'contract',
        category: 'finance',
        title: `【契約満了/更新】${compName} - ${contract.title}`,
        date: contract.endDate.slice(0, 10),
        isAllDay: true,
        companyId: contract.companyId,
        companyName: compName,
        status: contract.status,
        statusLabel: '契約更新期日',
        amount: contract.amount,
        notes: contract.notes || undefined,
        linkTab: 'customer_operations',
        linkContext: { companyId: contract.companyId },
      });
    }
  });

  // 7. Tasks (業務タスク期限)
  payload.tasks.forEach((task) => {
    if (task.dueDate && task.status !== 'completed') {
      const priorityLabel = task.priority === 'high' ? '【重要】' : '';
      items.push({
        id: `task-due-${task.id}`,
        source: 'task',
        category: 'task',
        title: `【タスク期限】${priorityLabel}${task.title}`,
        date: task.dueDate.slice(0, 10),
        isAllDay: true,
        priority: task.priority,
        status: task.status,
        statusLabel: task.status === 'in_progress' ? '進行中' : '未着手',
        assignee: task.assignee?.name || undefined,
        notes: task.description || undefined,
        linkTab: 'ai_tasks',
        linkContext: { taskId: task.id },
      });
    }
  });

  // 8. Custom Calendar Events (直接登録した予定)
  const uniqueCustomEvents = dedupeByKey(payload.customEvents || [], (evt, i) => String(evt?.id || `custom-${evt?.date}-${evt?.title}-${i}`));
  uniqueCustomEvents.forEach((evt) => {
    items.push({
      id: `custom-event-${evt.id}`,
      source: 'custom',
      category: evt.category || 'custom',
      title: evt.title,
      date: evt.date,
      startTime: evt.startTime,
      endTime: evt.endTime,
      isAllDay: evt.isAllDay,
      companyId: evt.companyId,
      companyName: evt.companyName,
      location: evt.location,
      meetUrl: evt.meetUrl,
      notes: evt.notes,
      assignee: evt.attendees,
      statusLabel: '登録予定',
      meta: { customEvent: evt },
    });
  });

  // 9. Google Calendar Synced Events (事業用Googleカレンダーから同期された予定)
  const uniqueGoogleEvents = dedupeByKey(
    payload.googleEvents || [],
    (gEvt, i) => `${gEvt?.rawUid || gEvt?.id || i}::${gEvt?.date || ''}::${gEvt?.startTime || ''}::${gEvt?.title || ''}`,
  );
  const crmMeetingKeys = new Map<string, CalendarItem>();
  items.forEach((it) => {
    if ((it.source === 'deal' || it.source === 'lead') && it.startTime) {
      crmMeetingKeys.set(`${it.date}::${it.startTime}`, it);
    }
  });

  uniqueGoogleEvents.forEach((gEvt) => {
    const slotKey = gEvt.startTime ? `${gEvt.date}::${gEvt.startTime}` : '';
    const existingCrmMeeting = slotKey ? crmMeetingKeys.get(slotKey) : undefined;
    const isTimeRexOrConsult = /timerex|面談|相談|ヒアリング|mtg/i.test(`${gEvt.title} ${gEvt.notes || ''}`);
    if (existingCrmMeeting && isTimeRexOrConsult) {
      if (!existingCrmMeeting.meetUrl && gEvt.meetUrl) existingCrmMeeting.meetUrl = gEvt.meetUrl;
      if (!existingCrmMeeting.location && gEvt.location) existingCrmMeeting.location = gEvt.location;
      return;
    }

    items.push({
      id: gEvt.id,
      source: 'google',
      category: 'google',
      title: `【Google】${gEvt.title}`,
      date: gEvt.date,
      startTime: gEvt.startTime,
      endTime: gEvt.endTime,
      isAllDay: gEvt.isAllDay,
      location: gEvt.location,
      meetUrl: gEvt.meetUrl,
      notes: gEvt.notes,
      statusLabel: gEvt.calendarName || 'Googleカレンダー',
      meta: { googleEvent: gEvt },
    });
  });

  // 同一日時・カテゴリ・タイトルの重複表示を1件に統合（データは削除しない）
  const dedupedItems = dedupeByKey(
    items,
    (it) => `${it.category}::${it.date}::${it.startTime || ''}::${it.title}::${it.companyId || ''}`,
  );

  // 日付・時間順でソート
  dedupedItems.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const timeA = a.startTime || '99:99';
    const timeB = b.startTime || '99:99';
    return timeA.localeCompare(timeB);
  });

  return dedupedItems;
}

/**
 * クライアント側で.icsファイルテキストをパース（ファイル直接ドロップ対応）
 */
export function parseIcalStringClient(
  icsString: string,
  referenceNowMs: number = Date.now(),
): { calendarName: string; events: GoogleSyncedEvent[] } {
  const unfolded = icsString.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const unescapeText = (t: string) =>
    t.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim();

  const fmtJst = (utcMs: number) => {
    const jst = new Date(utcMs + JST_OFFSET_MS);
    return {
      date: `${jst.getUTCFullYear()}-${pad2(jst.getUTCMonth() + 1)}-${pad2(jst.getUTCDate())}`,
      time: `${pad2(jst.getUTCHours())}:${pad2(jst.getUTCMinutes())}`,
    };
  };

  const extractParam = (keyPart: string, paramName: string): string | undefined => {
    const upper = `${paramName.toUpperCase()}=`;
    for (const seg of keyPart.split(';').slice(1)) {
      if (seg.toUpperCase().startsWith(upper)) {
        return seg.slice(upper.length).replace(/^["']|["']$/g, '').trim();
      }
    }
    return undefined;
  };

  const parseDt = (val: string, tzid?: string): { date: string; time?: string; isAllDay: boolean } => {
    const clean = val.trim();
    if (/^\d{8}$/.test(clean)) {
      return { date: `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`, isAllDay: true };
    }
    if (/^\d{8}T\d{6}Z$/i.test(clean)) {
      const utcMs = Date.UTC(+clean.slice(0, 4), +clean.slice(4, 6) - 1, +clean.slice(6, 8), +clean.slice(9, 11), +clean.slice(11, 13), +clean.slice(13, 15));
      const jst = fmtJst(utcMs);
      return { date: jst.date, time: jst.time, isAllDay: false };
    }
    if (/^\d{8}T\d{6}/.test(clean)) {
      const y = +clean.slice(0, 4);
      const m = +clean.slice(4, 6);
      const d = +clean.slice(6, 8);
      const hh = +clean.slice(9, 11);
      const mm = +clean.slice(11, 13);
      const ss = +clean.slice(13, 15) || 0;
      if (tzid && tzid !== 'Asia/Tokyo' && tzid !== 'JST') {
        try {
          const naive = Date.UTC(y, m - 1, d, hh, mm, ss);
          if (tzid === 'UTC' || tzid === 'Etc/UTC' || tzid === 'GMT') {
            const jst = fmtJst(naive);
            return { date: jst.date, time: jst.time, isAllDay: false };
          }
          const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: tzid,
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
          }).formatToParts(new Date(naive));
          const getN = (k: string) => Number(parts.find((p) => p.type === k)?.value || 0);
          const wall = Date.UTC(getN('year'), getN('month') - 1, getN('day'), getN('hour') === 24 ? 0 : getN('hour'), getN('minute'), getN('second'));
          const jst = fmtJst(naive - (wall - naive));
          return { date: jst.date, time: jst.time, isAllDay: false };
        } catch {
          // fallback local
        }
      }
      return {
        date: `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`,
        time: `${clean.slice(9, 11)}:${clean.slice(11, 13)}`,
        isAllDay: false,
      };
    }
    return { date: clean.slice(0, 10), isAllDay: true };
  };

  const addDays = (ymd: string, delta: number) => {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  };
  const dowOf = (ymd: string) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  };
  const DAY_IDX: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

  const expandRrule = (startYmd: string, rruleStr: string, winStart: string, winEnd: string): string[] => {
    const map: Record<string, string> = {};
    for (const tok of rruleStr.split(';')) {
      const idx = tok.indexOf('=');
      if (idx > 0) map[tok.slice(0, idx).toUpperCase().trim()] = tok.slice(idx + 1).trim();
    }
    const freq = map.FREQ?.toUpperCase();
    if (!freq) return [startYmd];
    const interval = Math.max(1, parseInt(map.INTERVAL || '1', 10) || 1);
    const countLimit = map.COUNT ? Math.max(1, parseInt(map.COUNT, 10) || 1) : 365;
    let until = winEnd;
    if (map.UNTIL) {
      const u = parseDt(map.UNTIL).date;
      if (u < until) until = u;
    }
    const byDays = map.BYDAY
      ? map.BYDAY.split(',').map((s) => s.replace(/^[-+]?\d+/, '').trim().toUpperCase()).filter((s) => s in DAY_IDX)
      : [];
    const out: string[] = [];
    let cnt = 0;

    if (freq === 'DAILY') {
      let cur = startYmd;
      for (let i = 0; i < 1500 && cur <= until && cnt < countLimit; i++) {
        cnt++;
        if (cur >= winStart && cur <= winEnd) out.push(cur);
        cur = addDays(cur, interval);
      }
      return out;
    }
    if (freq === 'WEEKLY') {
      const dows = [...new Set(byDays.length > 0 ? byDays.map((d) => DAY_IDX[d]) : [dowOf(startYmd)])].sort((a, b) => a - b);
      const sun = addDays(startYmd, -dowOf(startYmd));
      for (let w = 0; w < 400 && cnt < countLimit; w++) {
        const base = addDays(sun, w * 7 * interval);
        if (base > until) break;
        for (const dow of dows) {
          const cand = addDays(base, dow);
          if (cand < startYmd) continue;
          if (cand > until || cnt >= countLimit) break;
          cnt++;
          if (cand >= winStart && cand <= winEnd) out.push(cand);
        }
      }
      return out;
    }
    if (freq === 'MONTHLY') {
      const [sy, sm, sd] = startYmd.split('-').map(Number);
      const md = map.BYMONTHDAY ? parseInt(map.BYMONTHDAY, 10) : sd;
      for (let i = 0; i < 240 && cnt < countLimit; i++) {
        const tm = sm - 1 + i * interval;
        const y = sy + Math.floor(tm / 12);
        const m = (tm % 12) + 1;
        const maxD = new Date(Date.UTC(y, m, 0)).getUTCDate();
        if (md > maxD || md < 1) continue;
        const cand = `${y}-${pad2(m)}-${pad2(md)}`;
        if (cand < startYmd) continue;
        if (cand > until) break;
        cnt++;
        if (cand >= winStart && cand <= winEnd) out.push(cand);
      }
      return out;
    }
    if (freq === 'YEARLY') {
      const [sy, sm, sd] = startYmd.split('-').map(Number);
      for (let i = 0; i < 60 && cnt < countLimit; i++) {
        const y = sy + i * interval;
        if (sd > new Date(Date.UTC(y, sm, 0)).getUTCDate()) continue;
        const cand = `${y}-${pad2(sm)}-${pad2(sd)}`;
        if (cand < startYmd) continue;
        if (cand > until) break;
        cnt++;
        if (cand >= winStart && cand <= winEnd) out.push(cand);
      }
      return out;
    }
    return [startYmd];
  };

  let calendarName = '事業用Googleカレンダー';
  type RawClientEvt = Partial<GoogleSyncedEvent> & {
    status?: string;
    rrule?: string;
    exdates: string[];
    recurrenceIdDate?: string;
  };
  const rawEvents: RawClientEvt[] = [];
  let inEvent = false;
  let depthOther = 0;
  let current: RawClientEvt = { exdates: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!inEvent && trimmed.startsWith('X-WR-CALNAME:')) {
      calendarName = unescapeText(trimmed.slice('X-WR-CALNAME:'.length)) || calendarName;
      continue;
    }

    if (trimmed === 'BEGIN:VEVENT') {
      inEvent = true;
      depthOther = 0;
      current = { exdates: [] };
      continue;
    }

    if (trimmed === 'END:VEVENT') {
      if (inEvent) rawEvents.push(current);
      inEvent = false;
      depthOther = 0;
      current = { exdates: [] };
      continue;
    }

    if (!inEvent) continue;
    if (trimmed.startsWith('BEGIN:')) { depthOther++; continue; }
    if (trimmed.startsWith('END:')) { depthOther = Math.max(0, depthOther - 1); continue; }
    if (depthOther > 0) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const keyPart = trimmed.slice(0, colonIdx);
    const key = keyPart.split(';')[0].toUpperCase();
    const tzid = extractParam(keyPart, 'TZID');
    const val = trimmed.slice(colonIdx + 1);

    if (key === 'UID') {
      current.rawUid = val;
      current.id = `google-${val.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}`;
    } else if (key === 'STATUS') {
      current.status = unescapeText(val).toUpperCase();
    } else if (key === 'SUMMARY') {
      current.title = unescapeText(val);
    } else if (key === 'DESCRIPTION') {
      const desc = unescapeText(val);
      current.notes = desc;
      const meet = desc.match(/https:\/\/(meet\.google\.com\/[a-z0-9-]+|zoom\.us\/j\/[0-9]+[^\s]*)/i);
      if (meet && !current.meetUrl) current.meetUrl = meet[0];
    } else if (key === 'LOCATION') {
      const loc = unescapeText(val);
      current.location = loc;
      if (loc.includes('meet.google.com') || loc.includes('zoom.us')) current.meetUrl = loc;
    } else if (key === 'DTSTART') {
      const parsed = parseDt(val, tzid);
      current.date = parsed.date;
      current.startTime = parsed.time;
      current.isAllDay = parsed.isAllDay;
    } else if (key === 'DTEND') {
      const parsed = parseDt(val, tzid);
      current.endTime = parsed.time;
    } else if (key === 'RRULE') {
      current.rrule = val.trim();
    } else if (key === 'RECURRENCE-ID') {
      current.recurrenceIdDate = parseDt(val, tzid).date;
    } else if (key === 'EXDATE') {
      for (const piece of val.split(',')) {
        if (piece.trim()) current.exdates.push(parseDt(piece.trim(), tzid).date);
      }
    }
  }

  const overrides = new Map<string, Set<string>>();
  for (const ev of rawEvents) {
    if (ev.rawUid && ev.recurrenceIdDate) {
      const s = overrides.get(ev.rawUid) || new Set<string>();
      s.add(ev.recurrenceIdDate);
      overrides.set(ev.rawUid, s);
    }
  }

  const winStart = fmtJst(referenceNowMs - 60 * 86400_000).date;
  const winEnd = fmtJst(referenceNowMs + 365 * 86400_000).date;
  const events: GoogleSyncedEvent[] = [];

  for (const ev of rawEvents) {
    if (ev.status === 'CANCELLED') continue;
    if (!ev.date || !ev.title) continue;
    const baseId = ev.id || `google-file-${events.length + 1}-${referenceNowMs}`;
    if (ev.rrule && !ev.recurrenceIdDate) {
      const ex = new Set(ev.exdates);
      const ov = ev.rawUid ? overrides.get(ev.rawUid) : undefined;
      for (const occ of expandRrule(ev.date, ev.rrule, winStart, winEnd)) {
        if (ex.has(occ) || ov?.has(occ)) continue;
        events.push({
          id: `${baseId}__${occ}`,
          title: ev.title,
          date: occ,
          startTime: ev.startTime,
          endTime: ev.endTime,
          isAllDay: ev.isAllDay ?? false,
          location: ev.location,
          meetUrl: ev.meetUrl,
          notes: ev.notes,
          calendarName,
          rawUid: ev.rawUid,
        });
      }
    } else {
      events.push({
        id: ev.recurrenceIdDate ? `${baseId}__override_${ev.recurrenceIdDate}` : baseId,
        title: ev.title,
        date: ev.date,
        startTime: ev.startTime,
        endTime: ev.endTime,
        isAllDay: ev.isAllDay ?? false,
        location: ev.location,
        meetUrl: ev.meetUrl,
        notes: ev.notes,
        calendarName,
        rawUid: ev.rawUid,
      });
    }
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
  });

  return { calendarName, events };
}


