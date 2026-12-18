import React, { useEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Bell, CheckCircle2, FileText, Mail, Maximize2, Minimize2, RefreshCw, Settings, X } from 'lucide-react';
import { getAuthHeaders, getSupabase, getSessionUserFast } from '../../lib/supabaseClient';
import { getViewCache, setViewCache } from '../../utils/viewDataCache';
import { InlineDeleteButton } from '../InlineDeleteButton';
import { LineMessagePreview } from '../LineMessagePreview';
import { LinkifiedText } from '../common/LinkifiedText';
import { HelpTip } from '../common/HelpTip';
import { ListSkeleton, StatPillSkeleton } from '../common/LoadingSkeleton';
import { useInboxRealtime } from '../../hooks/useInboxRealtime';
import { useSendDrawer } from '../../context/SendDrawerContext';
import {
  newestReceivedAt,
  removeMessages,
  replaceMessagesIfChanged,
  sortByReceivedAtDesc,
  upsertMessages,
} from '../../utils/inboxSync';
import {
  countUnreadLineByUser,
  countUnreadLineMessages,
  getLatestLineInboundAt,
  getLineOutboundSourceLabel,
  isLineConversationAwaitingReply,
  isLineMessageUnread,
  loadDismissedLineAwaitingMap,
  saveDismissedLineAwaitingMap,
} from '../../utils/inboxReadState';
import { resolveLineDisplayBody } from '../../utils/lineMessageDisplay';
import { computeLineFriendStats, deduplicateLineFriends } from '../../utils/lineFriendStats';

type InboxMessage={id:string;line_event_id:string;direction:'inbound'|'outbound';contact_id:string|null;line_user_id:string;body:string;status:string;received_at:string};
// 画面表示に影響しうる項目。これらが変わらなければ一覧を再描画しない。
const LINE_LIST_KEYS = ['body', 'status', 'direction', 'line_user_id'] as const satisfies readonly (keyof InboxMessage)[];
type ReplyRule={id:string;name:string;match_mode:'exact'|'contains';match_text:string;reply_text:string;reply_type?:'text'|'image'|'flex'|'video';reply_payload?:Record<string,unknown>;tag_id:string|null;priority:number;enabled:boolean};
type Tag={id:string;name:string};
type ReplyTemplate={id:string;name:string;reply_type:'text'|'image'|'flex'|'video';payload:Record<string,unknown>};
const LINE_TEMPLATE_BUCKET='mst-line-message-assets';
const MAX_LINE_TEMPLATE_FILE_BYTES=20*1024*1024;
type LineFriend = {
  line_user_id: string;
  display_name: string | null;
  picture_url: string | null;
  contact_id?: string | null;
  status?: string | null;
  consent_status?: string | null;
};
type ChannelIntegration={owner_id:string;bot_user_id:string;auto_reply_enabled:boolean};

export interface MarketingLineInboxViewProps {
  initialLineUserId?: string;
  chatOnly?: boolean;
  onNavigateSettings?: () => void;
  onNavigateContacts?: () => void;
  onUnreadCountChange?: (unreadCount: number) => void;
  onAwaitingReplyCountChange?: (awaitingReplyCount: number) => void;
}

type LineInboxCacheSnapshot = {
  ownerId: string;
  messages: InboxMessage[];
  friends: Record<string, LineFriend>;
  contactsByLineUser: Record<string, string>;
  contactNamesByLineUser?: Record<string, string>;
  rules: ReplyRule[];
  templates: ReplyTemplate[];
  tags: Tag[];
  integration: ChannelIntegration | null;
};

const LINE_INBOX_CACHE_KEY = 'line_inbox_snapshot';

interface OutboxLineRow {
  id: string;
  recipient_contact_id?: string | null;
  recipient_address?: string | null;
  body_text?: string | null;
  line_message_payload?: { type?: string; altText?: string; text?: string } | null;
  source_type?: string | null;
  status?: string | null;
  sent_at?: string | null;
  created_at?: string | null;
}

function buildLineEventIdFromOutbox(row: OutboxLineRow): string {
  const src = String(row.source_type || '').toLowerCase();
  if (src === 'marketing_automation') return `auto-${row.id}`;
  if (src === 'marketing_broadcast' || src === 'marketing_outreach') return `broadcast-${row.id}`;
  if (src === 'marketing_test_send') return `test-${row.id}`;
  return `manual-${row.id}`;
}

function resolveOutboxLineBody(row: OutboxLineRow): string {
  const payload = row.line_message_payload && typeof row.line_message_payload === 'object' ? row.line_message_payload : null;
  const msgType = String(payload?.type || 'text').toLowerCase();
  const body = String(row.body_text || '').trim();
  if (msgType === 'image') return body || '[画像メッセージ]';
  if (msgType === 'video') return body || '[動画メッセージ]';
  if (msgType === 'flex') {
    if (payload?.altText) return `[Flexメッセージ: ${payload.altText}]`;
    return body || '[Flexメッセージ]';
  }
  return body || String(payload?.text || '').trim() || '[送信メッセージ]';
}

function mergeLineInboxWithOutbox(inboxRows: InboxMessage[], outboxMessages: InboxMessage[]): InboxMessage[] {
  if (outboxMessages.length === 0) return sortByReceivedAtDesc(inboxRows);
  const existingEventIds = new Set(inboxRows.map((m) => String(m.line_event_id || '').trim()).filter(Boolean));
  const existingIdSuffixes = new Set<string>();
  for (const m of inboxRows) {
    const ev = String(m.line_event_id || '').trim();
    const match = ev.match(/^(?:auto|manual|broadcast|test)-(.+)$/);
    if (match?.[1]) existingIdSuffixes.add(match[1]);
  }

  const additions: InboxMessage[] = [];
  for (const ob of outboxMessages) {
    const evId = String(ob.line_event_id || '').trim();
    const rawId = ob.id.replace(/^outbox-/, '');
    if (existingEventIds.has(evId) || existingIdSuffixes.has(rawId)) continue;

    const obMs = Date.parse(ob.received_at || '');
    const obBodyNorm = String(ob.body || '').trim();
    const hasNearDuplicate = inboxRows.some((m) => {
      if (m.direction !== 'outbound' || m.line_user_id !== ob.line_user_id) return false;
      const mBodyNorm = String(m.body || '').trim();
      if (!mBodyNorm || !obBodyNorm) return false;
      const sameBody = mBodyNorm === obBodyNorm || mBodyNorm.includes(obBodyNorm) || obBodyNorm.includes(mBodyNorm);
      if (!sameBody) return false;
      const mMs = Date.parse(m.received_at || '');
      return Number.isFinite(obMs) && Number.isFinite(mMs) && Math.abs(obMs - mMs) <= 120_000;
    });
    if (hasNearDuplicate) continue;
    additions.push(ob);
  }

  return sortByReceivedAtDesc([...inboxRows, ...additions]);
}

export const MarketingLineInboxView: React.FC<MarketingLineInboxViewProps> = ({
  initialLineUserId,
  chatOnly = false,
  onNavigateSettings,
  onNavigateContacts,
  onUnreadCountChange,
  onAwaitingReplyCountChange,
}) => {
  const db=getSupabase();
  const { openSendDrawer } = useSendDrawer();
  const initialCacheRef = useRef<LineInboxCacheSnapshot | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = getViewCache<LineInboxCacheSnapshot>(LINE_INBOX_CACHE_KEY);
  }
  const initialCache = initialCacheRef.current;

  const [messages,setMessages]=useState<InboxMessage[]>(() => initialCache?.messages || []);
  const [friends,setFriends]=useState<Record<string,LineFriend>>(() => initialCache?.friends || {});
  const [contactsByLineUser,setContactsByLineUser]=useState<Record<string,string>>(() => initialCache?.contactsByLineUser || {});
  const [contactNamesByLineUser,setContactNamesByLineUser]=useState<Record<string,string>>(() => initialCache?.contactNamesByLineUser || {});
  const [rules,setRules]=useState<ReplyRule[]>(() => initialCache?.rules || []);
  const [templates,setTemplates]=useState<ReplyTemplate[]>(() => initialCache?.templates || []);
  const [activeView,setActiveView]=useState<'inbox'|'templates'>('inbox');
  const [templateName,setTemplateName]=useState('');
  const [editingTemplateId,setEditingTemplateId]=useState('');
  const [templateType,setTemplateType]=useState<'text'|'image'|'flex'|'video'>('text');
  const [templateText,setTemplateText]=useState('');
  const [templateImageUrl,setTemplateImageUrl]=useState('');
  const [templateImagePath,setTemplateImagePath]=useState('');
  const [templatePreviewUrl,setTemplatePreviewUrl]=useState('');
  const [templatePreviewPath,setTemplatePreviewPath]=useState('');
  const [templateVideoUrl,setTemplateVideoUrl]=useState('');
  const [templateVideoPath,setTemplateVideoPath]=useState('');
  const [templateAltText,setTemplateAltText]=useState('');
  const [templateFlexJson,setTemplateFlexJson]=useState('');
  const [selectedTemplateId,setSelectedTemplateId]=useState('');
  const [replyType,setReplyType]=useState<'text'|'image'|'flex'|'video'>('text');
  const [replyPayload,setReplyPayload]=useState<Record<string,unknown>>({});
  const [tags,setTags]=useState<Tag[]>(() => initialCache?.tags || []);
  const [integration,setIntegration]=useState<ChannelIntegration|null>(() => initialCache?.integration ?? null);
  const [serverLineConfigured,setServerLineConfigured]=useState<boolean|null>(null);
  const [serverLineBotUserId,setServerLineBotUserId]=useState<string>('');
  const [serverLineFriendsCount,setServerLineFriendsCount]=useState<number>(0);
  const [ownerId,setOwnerId]=useState(() => initialCache?.ownerId || '');
  const [botUserId,setBotUserId]=useState('');
  const [matchText,setMatchText]=useState('');
  const [replyText,setReplyText]=useState('');
  const [ruleName,setRuleName]=useState('');
  const [matchMode,setMatchMode]=useState<'exact'|'contains'>('exact');
  const [tagId,setTagId]=useState('');
  const [selectedLineUserId,setSelectedLineUserId]=useState('');
  const [replyDraft,setReplyDraft]=useState('');
  const [isChatExpanded,setIsChatExpanded]=useState(false);

  useEffect(() => {
    if (!isChatExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsChatExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isChatExpanded]);
  useEffect(()=>{if(initialLineUserId)setSelectedLineUserId(initialLineUserId)},[initialLineUserId]);
  const [loadingData,setLoadingData]=useState<boolean>(() => !Boolean(initialCache));
  const [busy,setBusy]=useState(false);
  const [linkingFormUser,setLinkingFormUser]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [conversationFilter, setConversationFilter] = useState<'all' | 'awaiting' | 'unread'>('all');
  const [prioritizeAwaiting, setPrioritizeAwaiting] = useState(true);
  const [dismissedAwaitingMap, setDismissedAwaitingMap] = useState<Record<string, string>>(() => loadDismissedLineAwaitingMap());
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [hasLoadedData, setHasLoadedData] = useState<boolean>(() => Boolean(initialCache));
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [alertEmail, setAlertEmail] = useState('');
  const [alertMode, setAlertMode] = useState<'all' | 'unmatched_only'>('all');
  const [alertLoading, setAlertLoading] = useState(false);
  const [alertTesting, setAlertTesting] = useState(false);
  const [alertResendReady, setAlertResendReady] = useState(true);

  const notifyGlobalInboxUpdated = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mst_inbox_counts_updated'));
    }
  };

  const loadAlertSettings = async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/line/alert-settings', { headers });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.settings) {
        setAlertEnabled(Boolean(data.settings.enabled));
        setAlertEmail(String(data.settings.email || data.resolvedDefaultEmail || ''));
        setAlertMode(data.settings.mode === 'unmatched_only' ? 'unmatched_only' : 'all');
      }
      if (typeof data?.resendConfigured === 'boolean') {
        setAlertResendReady(data.resendConfigured);
      }
    } catch {
      // ignore non-blocking settings fetch errors
    }
  };

  const saveAlertSettings = async () => {
    setAlertLoading(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/line/alert-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          enabled: alertEnabled,
          email: alertEmail.trim().toLowerCase(),
          mode: alertMode,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || '通知設定を保存できませんでした。');
      if (payload.settings) {
        setAlertEnabled(Boolean(payload.settings.enabled));
        setAlertEmail(String(payload.settings.email || ''));
        setAlertMode(payload.settings.mode === 'unmatched_only' ? 'unmatched_only' : 'all');
      }
      setNotice(
        alertEnabled
          ? `LINE受信時の即時メール通知を「${payload?.settings?.email || alertEmail}」宛てに保存しました。`
          : 'LINE受信時の即時メール通知を停止しました。',
      );
    } catch (err: any) {
      setError(err?.message || 'LINE通知設定の保存に失敗しました。');
    } finally {
      setAlertLoading(false);
    }
  };

  const sendTestAlert = async () => {
    setAlertTesting(true);
    setError('');
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/line/test-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ email: alertEmail.trim().toLowerCase() }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'テスト通知を送信できませんでした。');
      setNotice(`LINE受信通知のテストメールを「${payload.targetEmail || alertEmail}」へ送信しました。`);
    } catch (err: any) {
      setError(err?.message || 'テスト通知の送信に失敗しました。');
    } finally {
      setAlertTesting(false);
    }
  };

  const load=async()=>{
    if(!db)return;
    setError('');
    if (!hasLoadedRef.current) setLoadingData(true);
    try {
    const currentUser = await getSessionUserFast(db);
    if(!currentUser){setError('ログインしてください。');return}
    setOwnerId(currentUser.id);
    const headersPromise = getAuthHeaders().catch(() => ({}));
    const [m,lineApiRes,r,t,i,templateResult,fResult,contactsRes,dismissedRes,summaryStatusRes,outboxHistoryRes]=await Promise.all([
      db.from('line_inbox_messages').select('*').order('received_at',{ascending:false}).limit(500),
      headersPromise.then((headers) =>
        fetch('/api/inbox/line/messages', { headers })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ),
      db.from('line_auto_reply_rules').select('*').order('priority',{ascending:true}),
      db.from('contact_tags').select('id,name').order('name'),
      db.from('line_channel_integrations').select('owner_id,bot_user_id,auto_reply_enabled').maybeSingle(),
      db.from('line_auto_reply_templates').select('*').order('created_at',{ascending:false}),
      db.from('line_friends').select('line_user_id,display_name,picture_url,contact_id,status,consent_status'),
      db.from('contacts').select('id,line_user_id,full_name').not('line_user_id','is',null),
      headersPromise.then((headers) =>
        fetch('/api/line/awaiting-dismissed', { headers })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ),
      headersPromise.then((headers) =>
        fetch('/api/inbox/summary', { headers })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ),
      headersPromise.then((headers) =>
        fetch('/api/line/inbox/outbound-history', { headers })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ),
    ]);
    const missing=[m,r,i,templateResult].find(x=>x.error&&x.error.code==='PGRST205');
    if(missing){setError('受信箱・自動返信用のDBマイグレーションが未適用です。supabase/migrations/20261019130000_line_inbox_autoreply.sql、20261020140000_line_auto_reply_rich_messages.sql、20261020150000_line_auto_reply_templates.sql を適用してください。');return}
    const failed=[m,r,t,i,templateResult].find(x=>x.error)?.error;
    if(failed){setError(failed.message);return}
    const outboxRows = Array.isArray(outboxHistoryRes?.items) ? (outboxHistoryRes.items as OutboxLineRow[]) : [];
    const convertedOutbox: InboxMessage[] = outboxRows
      .filter((row) => Boolean(row.recipient_address))
      .map((row) => ({
        id: `outbox-${row.id}`,
        line_event_id: buildLineEventIdFromOutbox(row),
        direction: 'outbound' as const,
        contact_id: row.recipient_contact_id || null,
        line_user_id: String(row.recipient_address || ''),
        body: resolveOutboxLineBody(row),
        status: String(row.status || 'sent'),
        received_at: String(row.sent_at || row.created_at || new Date().toISOString()),
      }));
    outboxMessagesRef.current = convertedOutbox;
    const rawLineMessages = Array.isArray(lineApiRes?.messages) && lineApiRes.messages.length >= (m.data?.length || 0)
      ? (lineApiRes.messages as InboxMessage[])
      : ((m.data||[]) as InboxMessage[]);
    const mergedInboxRows = mergeLineInboxWithOutbox(rawLineMessages, convertedOutbox);
    const nextMessages = replaceMessagesIfChanged(messagesRef.current,mergedInboxRows,LINE_LIST_KEYS);
    setMessages(nextMessages);
    hasLoadedRef.current = true;
    const nextRules = (r.data||[]) as ReplyRule[];
    const nextTemplates = (templateResult.data||[]) as ReplyTemplate[];
    const nextTags = (t.data||[]) as Tag[];
    const nextIntegration = (i.data||null) as ChannelIntegration|null;
    setRules(nextRules);
    setTemplates(nextTemplates);
    setTags(nextTags);
    setIntegration(nextIntegration);
    let nextFriends: Record<string, LineFriend> = friends;
    if(fResult?.data){
      const map:Record<string,LineFriend>={};
      for(const item of deduplicateLineFriends(fResult.data as LineFriend[])){
        if(item.line_user_id) map[item.line_user_id]=item;
      }
      nextFriends = map;
      setFriends(map);
    }
    let nextContactsByLineUser: Record<string, string> = contactsByLineUser;
    let nextContactNamesByLineUser: Record<string, string> = contactNamesByLineUser;
    if(contactsRes?.data){
      const cMap:Record<string,string>={};
      const nameMap:Record<string,string>={};
      for(const c of contactsRes.data as {id:string;line_user_id:string;full_name?:string|null}[]){
        if(c.line_user_id) {
          cMap[c.line_user_id]=c.id;
          if (c.full_name && String(c.full_name).trim()) {
            nameMap[c.line_user_id] = String(c.full_name).trim();
          }
        }
      }
      nextContactsByLineUser = cMap;
      nextContactNamesByLineUser = nameMap;
      setContactsByLineUser(cMap);
      setContactNamesByLineUser(nameMap);
    }
    if (dismissedRes?.dismissedMap && typeof dismissedRes.dismissedMap === 'object') {
      const serverMap = dismissedRes.dismissedMap as Record<string, string>;
      const localMap = loadDismissedLineAwaitingMap();
      const mergedMap = { ...localMap, ...serverMap };
      setDismissedAwaitingMap(mergedMap);
      saveDismissedLineAwaitingMap(mergedMap);
    }
    if (summaryStatusRes && typeof summaryStatusRes === 'object') {
      if (typeof summaryStatusRes.lineConfigured === 'boolean') {
        setServerLineConfigured(summaryStatusRes.lineConfigured);
      }
      if (typeof summaryStatusRes.lineBotUserId === 'string' && summaryStatusRes.lineBotUserId) {
        setServerLineBotUserId(summaryStatusRes.lineBotUserId);
      }
      if (typeof summaryStatusRes.lineFriendsCount === 'number') {
        setServerLineFriendsCount(summaryStatusRes.lineFriendsCount);
      }
    }
    setViewCache<LineInboxCacheSnapshot>(LINE_INBOX_CACHE_KEY, {
      ownerId: currentUser.id,
      messages: nextMessages,
      friends: nextFriends,
      contactsByLineUser: nextContactsByLineUser,
      contactNamesByLineUser: nextContactNamesByLineUser,
      rules: nextRules,
      templates: nextTemplates,
      tags: nextTags,
      integration: nextIntegration,
    });
    } finally {
      setLoadingData(false);
      setHasLoadedData(true);
    }
  };

  // 差分取得の起点（最新の受信日時）を求めるため、最新の一覧を ref でも保持
  const messagesRef = useRef<InboxMessage[]>(messages);
  const outboxMessagesRef = useRef<InboxMessage[]>([]);
  const hasLoadedRef = useRef(Boolean(initialCache));
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // メッセージのみの同期。
  //   full=false: 最新の受信日時より新しいものだけ取得（差分）
  //   full=true : 最新500件を取得し直す（削除・ステータス変化も反映）
  // 内容が変わらなければ画面は再描画しない。
  const syncMessages = async (full: boolean) => {
    if (!db) return;
    try {
      const since = full ? null : newestReceivedAt(messagesRef.current);
      let query = db.from('line_inbox_messages').select('*');
      if (since) query = query.gte('received_at', since);
      const m = await query.order('received_at', { ascending: false }).limit(500);
      if (!m.data) return;
      const incoming = m.data as InboxMessage[];
      setMessages((prev) =>
        since
          ? upsertMessages(prev, incoming, LINE_LIST_KEYS)
          : replaceMessagesIfChanged(prev, mergeLineInboxWithOutbox(incoming, outboxMessagesRef.current), LINE_LIST_KEYS)
      );
    } catch {
      // quiet
    }
  };

  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void load();
    void loadAlertSettings();
  }, [db]);

  // 自動更新: Supabase Realtime を主役にし、接続できないときだけ30秒間隔の差分ポーリングに切り替える。
  // タブが非表示の間は止まり、表示に戻ったときに1回だけ同期する。
  useInboxRealtime({
    db,
    channelName: 'line_inbox_realtime_sync',
    table: 'line_inbox_messages',
    onInsert: (row) => {
      setMessages((prev) => upsertMessages(prev, [row as InboxMessage], LINE_LIST_KEYS));
    },
    onUpdate: (row) => {
      setMessages((prev) => upsertMessages(prev, [row as InboxMessage], LINE_LIST_KEYS));
    },
    onDelete: (row) => {
      const id = row?.id ? String(row.id) : '';
      if (!id) {
        void syncMessages(true);
        return;
      }
      setMessages((prev) => removeMessages(prev, [id]));
    },
    onSync: syncMessages,
  });

  // 新規メッセージまたは友だち選択時にチャット末尾へ自動スクロール
  useEffect(() => {
    if (selectedLineUserId && chatBottomRef.current) {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [selectedLineUserId, messages.length]);

  const friendsRef = useRef(friends);
  friendsRef.current = friends;
  const profileFetchedRef = useRef<Set<string>>(new Set());

  useEffect(()=>{
    if(!selectedLineUserId||!db)return;
    const current=friendsRef.current[selectedLineUserId];
    if(current&&current.display_name&&current.picture_url)return;
    if (profileFetchedRef.current.has(selectedLineUserId)) return;
    profileFetchedRef.current.add(selectedLineUserId);
    (async()=>{
      try{
        const {data:authSession}=await db.auth.getSession();
        const token=authSession.session?.access_token;
        if(!token)return;
        const res=await fetch(`/api/line/profile/${encodeURIComponent(selectedLineUserId)}`,{headers:{Authorization:'Bearer '+token}});
        if(res.ok){
          const p=await res.json();
          if(p.displayName||p.pictureUrl){
            setFriends(prev=>({
              ...prev,
              [selectedLineUserId]:{
                line_user_id:selectedLineUserId,
                display_name:p.displayName||prev[selectedLineUserId]?.display_name||null,
                picture_url:p.pictureUrl||prev[selectedLineUserId]?.picture_url||null,
              }
            }));
          }
        }
      }catch{
        // Non-blocking background fetch
      }
    })();
  },[selectedLineUserId,db]);

  const unreadByUser = useMemo(() => countUnreadLineByUser(messages), [messages]);
  const totalUnread = useMemo(() => countUnreadLineMessages(messages), [messages]);

  const onUnreadCountChangeRef = useRef(onUnreadCountChange);
  onUnreadCountChangeRef.current = onUnreadCountChange;
  useEffect(() => {
    if (hasLoadedRef.current) {
      onUnreadCountChangeRef.current?.(totalUnread);
    }
  }, [totalUnread]);

  const markConversationRead = async (lineUserId: string) => {
    if (!db || !lineUserId) return;
    const hasUnread = messagesRef.current.some(
      (m) => m.line_user_id === lineUserId && isLineMessageUnread(m),
    );
    if (!hasUnread) return;

    setMessages((prev) =>
      prev.map((m) =>
        m.line_user_id === lineUserId && isLineMessageUnread(m)
          ? { ...m, status: 'read' }
          : m,
      ),
    );

    try {
      const headers = await getAuthHeaders().catch(() => ({} as Record<string, string>));
      await Promise.allSettled([
        fetch('/api/inbox/line/read-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ lineUserId }),
        }),
        db
          .from('line_inbox_messages')
          .update({ status: 'read' })
          .eq('line_user_id', lineUserId)
          .eq('direction', 'inbound')
          .or('status.neq.read,status.is.null'),
      ]);
      notifyGlobalInboxUpdated();
    } catch {
      // non-blocking
    }
  };

  const markAllAsRead = async () => {
    if (!db) return;
    if (totalUnread > 0) {
      setMessages((prev) =>
        prev.map((m) => (isLineMessageUnread(m) ? { ...m, status: 'read' } : m)),
      );
    }
    try {
      const headers = await getAuthHeaders().catch(() => ({} as Record<string, string>));
      await Promise.allSettled([
        fetch('/api/inbox/line/read-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ markAll: true }),
        }),
        db
          .from('line_inbox_messages')
          .update({ status: 'read' })
          .eq('direction', 'inbound')
          .or('status.neq.read,status.is.null'),
      ]);
      notifyGlobalInboxUpdated();
    } catch {
      // non-blocking
    }
  };

  useEffect(() => {
    if (!selectedLineUserId || document.hidden) return;
    if ((unreadByUser.get(selectedLineUserId) || 0) > 0) {
      void markConversationRead(selectedLineUserId);
    }
  }, [selectedLineUserId, unreadByUser]);

  const conversations=useMemo(()=>{
    const grouped=new Map<string,InboxMessage[]>();
    messages.forEach(message=>{
      const list=grouped.get(message.line_user_id);
      if(list)list.push(message);else grouped.set(message.line_user_id,[message]);
    });
    return [...grouped.entries()].map(([lineUserId,items])=>{
      const sortedItems = items.sort((a,b)=>Date.parse(a.received_at)-Date.parse(b.received_at));
      const latestInboundAt = getLatestLineInboundAt(sortedItems);
      const dismissedUntil = dismissedAwaitingMap[lineUserId];
      const awaitingReply = isLineConversationAwaitingReply(sortedItems, dismissedUntil);
      const awaitingRaw = isLineConversationAwaitingReply(sortedItems);
      return {
        lineUserId,
        unreadCount: unreadByUser.get(lineUserId) || 0,
        awaitingReply,
        awaitingDismissed: awaitingRaw && !awaitingReply,
        latestInboundAt,
        items: sortedItems,
      };
    }).sort((a,b)=>{
      if (prioritizeAwaiting && a.awaitingReply !== b.awaitingReply) {
        return a.awaitingReply ? -1 : 1;
      }
      return Date.parse(b.items[b.items.length-1]?.received_at||'')-Date.parse(a.items[a.items.length-1]?.received_at||'');
    });
  },[messages, unreadByUser, dismissedAwaitingMap, prioritizeAwaiting]);

  const awaitingReplyCount = useMemo(
    () => conversations.filter((c) => c.awaitingReply).length,
    [conversations],
  );

  const visibleConversations = useMemo(() => {
    if (conversationFilter === 'awaiting') {
      return conversations.filter((c) => c.awaitingReply);
    }
    if (conversationFilter === 'unread') {
      return conversations.filter((c) => c.unreadCount > 0);
    }
    return conversations;
  }, [conversations, conversationFilter]);

  const onAwaitingReplyCountChangeRef = useRef(onAwaitingReplyCountChange);
  onAwaitingReplyCountChangeRef.current = onAwaitingReplyCountChange;
  useEffect(() => {
    if (hasLoadedRef.current) {
      onAwaitingReplyCountChangeRef.current?.(awaitingReplyCount);
    }
  }, [awaitingReplyCount]);

  const syncDismissedAwaitingToServer = async (lineUserId: string, dismissedUntil: string | null) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/line/awaiting-dismissed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ lineUserId, dismissedUntil }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.dismissedMap && typeof data.dismissedMap === 'object') {
          setDismissedAwaitingMap(data.dismissedMap);
          saveDismissedLineAwaitingMap(data.dismissedMap);
        }
      }
    } catch {
      // non-blocking fallback to local state
    } finally {
      notifyGlobalInboxUpdated();
    }
  };

  const dismissAwaitingReply = async (lineUserId: string, _latestInboundAt?: string | null) => {
    // 現在時刻より1秒未来のスタンプにし、直前の受信日時とのミリ秒誤差による復活を確実に防止
    const stamp = new Date(Date.now() + 1000).toISOString();
    const next = { ...dismissedAwaitingMap, [lineUserId]: stamp };
    setDismissedAwaitingMap(next);
    saveDismissedLineAwaitingMap(next);

    // ローカルステート上の受信メッセージも status = 'read' に更新して二重防御
    setMessages((prev) =>
      prev.map((m) =>
        m.line_user_id === lineUserId && m.direction === 'inbound' && m.status !== 'read'
          ? { ...m, status: 'read' }
          : m
      )
    );

    // DB上の受信メッセージも status = 'read' に永続化
    if (db && lineUserId) {
      void db
        .from('line_inbox_messages')
        .update({ status: 'read' })
        .eq('line_user_id', lineUserId)
        .eq('direction', 'inbound');
    }

    setNotice('このトークを「対応済み（返信不要）」にしました。新しい受信があれば自動で要返信に戻ります。');
    await syncDismissedAwaitingToServer(lineUserId, stamp);
  };

  const restoreAwaitingReply = async (lineUserId: string) => {
    const next = { ...dismissedAwaitingMap };
    delete next[lineUserId];
    setDismissedAwaitingMap(next);
    saveDismissedLineAwaitingMap(next);
    await syncDismissedAwaitingToServer(lineUserId, null);
  };

  const connect=async()=>{
    if(!db)return;
    setBusy(true);setError('');setNotice('');
    try{
      const {data}=await db.auth.getSession();
      const token=data.session?.access_token;
      if(!token)throw new Error('ログインしてください。');
      const response=await fetch('/api/line/account',{headers:{Authorization:'Bearer '+token}});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok||!payload.userId)throw new Error(payload.error||'LINE公式アカウントを確認できません。');
      setBotUserId(payload.userId);
      const {error:e}=await db.from('line_channel_integrations').upsert({owner_id:ownerId,bot_user_id:payload.userId,updated_at:new Date().toISOString()},{onConflict:'owner_id'});
      if(e)throw e;
      setNotice('LINEアカウントをこの画面に紐づけました。LINEから届くメッセージの送信先も一致した場合に、受信箱へ表示します。');
      await load();
    }catch(e:any){setError(e.message||'LINE連携を確認できませんでした。')}
    finally{setBusy(false)}
  };

  const toggleAutoReply=async()=>{
    if(!db||!integration)return;
    const enabled=!integration.auto_reply_enabled;
    const {error:e}=await db.from('line_channel_integrations').update({auto_reply_enabled:enabled,updated_at:new Date().toISOString()}).eq('owner_id',ownerId);
    if(e)setError(e.message);else{setIntegration({...integration,auto_reply_enabled:enabled});setNotice(enabled?'自動返信を有効にしました。':'自動返信を停止しました。')}
  };

  const resetTemplateEditor=()=>{
    setTemplateName('');setEditingTemplateId('');setTemplateType('text');setTemplateText('');
    setTemplateImageUrl('');setTemplateImagePath('');setTemplatePreviewUrl('');setTemplatePreviewPath('');
    setTemplateVideoUrl('');setTemplateVideoPath('');setTemplateAltText('');setTemplateFlexJson('');
  };
  const uploadLineTemplateAsset=async(file:File,kind:'image'|'video')=>{
    if(!db||!ownerId)throw new Error('ログイン状態を確認してください。');
    if(file.size>MAX_LINE_TEMPLATE_FILE_BYTES)throw new Error('ファイルは20MB以下にしてください。');
    const allowed=kind==='video'?['video/mp4']:['image/jpeg','image/png'];
    if(!allowed.includes(file.type))throw new Error(kind==='video'?'動画はMP4形式を選択してください。':'画像はJPEGまたはPNG形式を選択してください。');
    const safeName=file.name.replace(/[\\/:*?"<>|]/g,'_').slice(0,120)||'asset';
    const path=`${ownerId}/${crypto.randomUUID()}-${safeName}`;
    const {error:e}=await db.storage.from(LINE_TEMPLATE_BUCKET).upload(path,file,{contentType:file.type,upsert:false});
    if(e)throw new Error(`素材をアップロードできませんでした: ${e.message}`);
    const {data}=db.storage.from(LINE_TEMPLATE_BUCKET).getPublicUrl(path);
    return {path,url:data.publicUrl};
  };
  const templatePayload=():Record<string,unknown>=>{
    if(templateType==='text'){
      if(!templateText.trim())throw new Error('返信テキストを入力してください。');
      return {text:templateText.trim()};
    }
    if(templateType==='image'){
      if(!templateImageUrl||!templatePreviewUrl||!templateImagePath||!templatePreviewPath)throw new Error('画像本体とプレビュー画像をアップロードしてください。');
      return {originalContentUrl:templateImageUrl,previewImageUrl:templatePreviewUrl,storagePaths:[templateImagePath,templatePreviewPath]};
    }
    if(templateType==='video'){
      if(!templateVideoUrl||!templatePreviewUrl||!templateVideoPath||!templatePreviewPath)throw new Error('動画本体とプレビュー画像をアップロードしてください。');
      if(!templateAltText.trim())throw new Error('動画の代替テキストを入力してください。');
      return {originalContentUrl:templateVideoUrl,previewImageUrl:templatePreviewUrl,altText:templateAltText.trim(),storagePaths:[templateVideoPath,templatePreviewPath]};
    }
    if(!templateAltText.trim())throw new Error('Flexメッセージの代替テキストを入力してください。');
    try{
      const contents=JSON.parse(templateFlexJson);
      if(!contents||typeof contents!=='object'||!['bubble','carousel'].includes(contents.type))throw new Error();
      return {altText:templateAltText.trim(),contents};
    }catch{throw new Error('Flex本文はbubbleまたはcarousel形式の正しいJSONで入力してください。');}
  };
  const saveTemplate=async(event:React.FormEvent)=>{
    event.preventDefault();
    if(!db||!templateName.trim())return;
    setError('');setNotice('');
    let payload:Record<string,unknown>;
    try{payload=templatePayload()}catch(e:any){setError(e.message);return}
    setBusy(true);
    const existing=templates.find(item=>item.id===editingTemplateId);
    const saved=existing
      ? await db.from('line_auto_reply_templates').update({name:templateName.trim(),reply_type:templateType,payload,updated_at:new Date().toISOString()}).eq('id',editingTemplateId)
      : await db.from('line_auto_reply_templates').insert({owner_id:ownerId,name:templateName.trim(),reply_type:templateType,payload});
    if(saved.error)setError(saved.error.message);
    else{
      if(existing){
        const oldPaths=Array.isArray(existing.payload.storagePaths)?existing.payload.storagePaths.filter((p):p is string=>typeof p==='string'):[];
        const newPaths=Array.isArray(payload.storagePaths)?payload.storagePaths.filter((p):p is string=>typeof p==='string'):[];
        const removed=oldPaths.filter(p=>!newPaths.includes(p));
        if(removed.length){const {error:storageError}=await db.storage.from(LINE_TEMPLATE_BUCKET).remove(removed);if(storageError)setError('テンプレートは更新しましたが、古い素材を削除できませんでした: '+storageError.message);}
      }
      setNotice('テンプレートを保存しました。');resetTemplateEditor();await load();
    }
    setBusy(false);
  };
  const editTemplate=(template:ReplyTemplate)=>{
    const payload=template.payload||{};
    setEditingTemplateId(template.id);setTemplateName(template.name);setTemplateType(template.reply_type);
    setTemplateText(String(payload.text||''));
    setTemplateImageUrl(template.reply_type==='image'?String(payload.originalContentUrl||''):template.reply_type==='video'?'': '');
    setTemplateImagePath(template.reply_type==='image'?String((payload.storagePaths as string[]|undefined)?.[0]||''):'');
    setTemplatePreviewUrl(String(payload.previewImageUrl||''));
    setTemplatePreviewPath(String((payload.storagePaths as string[]|undefined)?.[template.reply_type==='video'?1:1]||''));
    setTemplateVideoUrl(String(template.reply_type==='video'?payload.originalContentUrl||'':''));
    setTemplateVideoPath(String(template.reply_type==='video'?((payload.storagePaths as string[]|undefined)?.[0]||''):''));
    setTemplateAltText(String(payload.altText||''));
    setTemplateFlexJson(payload.contents?JSON.stringify(payload.contents,null,2):'');
    setActiveView('templates');window.scrollTo({top:0,behavior:'smooth'});
  };
  const deleteTemplate=async(template:ReplyTemplate)=>{
    if(!db)return;
    const {error:e}=await db.from('line_auto_reply_templates').delete().eq('id',template.id);
    if(e){setError(e.message);return}
    const paths=Array.isArray(template.payload.storagePaths)?template.payload.storagePaths.filter((p):p is string=>typeof p==='string'):[];
    if(paths.length){const {error:storageError}=await db.storage.from(LINE_TEMPLATE_BUCKET).remove(paths);if(storageError){setError('テンプレートを削除しましたが、保存素材の削除に失敗しました: '+storageError.message);return}}
    setNotice('テンプレートを削除しました。');await load();
  };
  const applyTemplate=(template:ReplyTemplate)=>{
    setSelectedTemplateId(template.id);setReplyType(template.reply_type);setReplyPayload(template.payload||{});
    setNotice('テンプレートを返信ルールに設定しました。');
  };
  const saveRule=async(event:React.FormEvent)=>{
    event.preventDefault();
    if(!db||!ruleName.trim()||!matchText.trim())return;
    if(!selectedTemplateId){setError('返信テンプレートを選択してください。');return;}
    setBusy(true);setError('');setNotice('');
    let {error:e}=await db.from('line_auto_reply_rules').insert({owner_id:ownerId,name:ruleName.trim(),match_mode:matchMode,match_text:matchText.trim(),reply_text:replyType==='text'?String(replyPayload.text||''):JSON.stringify(replyPayload),reply_type:replyType,reply_payload:replyPayload,tag_id:tagId||null,priority:rules.length*10+100,enabled:true});
    if(e && (e.message?.includes('reply_payload') || e.code === 'PGRST204' || e.message?.includes('schema cache'))){
      const fb = await db.from('line_auto_reply_rules').insert({owner_id:ownerId,name:ruleName.trim(),match_mode:matchMode,match_text:matchText.trim(),reply_text:replyType==='text'?String(replyPayload.text||''):JSON.stringify(replyPayload),tag_id:tagId||null,priority:rules.length*10+100,enabled:true});
      e = fb.error;
    }
    if(e)setError(e.message);else{setRuleName('');setMatchText('');setTagId('');setSelectedTemplateId('');setReplyPayload({});setNotice('自動返信ルールを保存しました。');await load()}
    setBusy(false);
  };

  const toggleRule=async(rule:ReplyRule)=>{
    if(!db)return;
    const {error:e}=await db.from('line_auto_reply_rules').update({enabled:!rule.enabled,updated_at:new Date().toISOString()}).eq('id',rule.id);
    if(e)setError(e.message);else await load();
  };
  const deleteRule=async(rule:ReplyRule)=>{
    if(!db)return;
    const {data:deleted,error:e}=await db.from('line_auto_reply_rules').delete().eq('id',rule.id).select('id').maybeSingle();
    if(e)setError(e.message);else if(!deleted)setError('削除対象が見つからないか、削除権限がありません。');else await load();
  };

  const activeConversation=conversations.find(x=>x.lineUserId===selectedLineUserId);
  const activeFriendRecord = selectedLineUserId ? friends[selectedLineUserId] : undefined;
  const conversationContactId =
    activeConversation?.items.find((m) => Boolean(m.contact_id))?.contact_id ||
    activeFriendRecord?.contact_id ||
    (selectedLineUserId ? contactsByLineUser[selectedLineUserId] : undefined) ||
    undefined;
  const isFriendSendStopped = Boolean(
    activeFriendRecord &&
    (activeFriendRecord.status === 'blocked' ||
      activeFriendRecord.status === 'unfollowed' ||
      activeFriendRecord.consent_status === 'opted_out'),
  );

  const ensureLineFriendContact = async (lineUserId: string) => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/line/friends/ensure-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ lineUserId }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.error || 'LINE友だちと連絡先の紐付けに失敗しました。');
    }
    if (payload.contactId) {
      setContactsByLineUser((prev) => ({ ...prev, [lineUserId]: String(payload.contactId) }));
      setFriends((prev) => ({
        ...prev,
        [lineUserId]: {
          line_user_id: lineUserId,
          display_name: payload.displayName ?? prev[lineUserId]?.display_name ?? null,
          picture_url: payload.pictureUrl ?? prev[lineUserId]?.picture_url ?? null,
          contact_id: String(payload.contactId),
          status: payload.friendStatus ?? prev[lineUserId]?.status ?? null,
          consent_status: payload.consentStatus ?? prev[lineUserId]?.consent_status ?? null,
        },
      }));
    }
    return payload as {
      contactId?: string;
      friendStatus?: string;
      consentStatus?: string;
      canSendLine?: boolean;
    };
  };

  const ensureContactAndOpenForm = async (lineUserId: string, closeExpanded = false) => {
    setError('');
    const currentFriend = friends[lineUserId];
    const existingContactId =
      activeConversation?.items.find((m) => Boolean(m.contact_id))?.contact_id ||
      currentFriend?.contact_id ||
      contactsByLineUser[lineUserId];

    if (
      existingContactId &&
      currentFriend?.status === 'active' &&
      currentFriend?.consent_status === 'opted_in'
    ) {
      if (closeExpanded) setIsChatExpanded(false);
      openSendDrawer({ channel: 'line', kind: 'form', contactId: existingContactId });
      return;
    }

    setLinkingFormUser(true);
    try {
      const ensured = await ensureLineFriendContact(lineUserId);
      if (!ensured.canSendLine) {
        setError('この友だちはブロックまたは配信停止状態のため、LINEからフォームを送信できません。');
        return;
      }
      if (!ensured.contactId) {
        setError('CRM連絡先の紐付けを確認できませんでした。');
        return;
      }
      if (closeExpanded) setIsChatExpanded(false);
      openSendDrawer({ channel: 'line', kind: 'form', contactId: ensured.contactId });
    } catch (err: any) {
      setError(err?.message || 'フォーム送信の準備に失敗しました。');
    } finally {
      setLinkingFormUser(false);
    }
  };

  const sendReply=async()=>{
    if(!db||!selectedLineUserId||!replyDraft.trim())return;
    setBusy(true);setError('');setNotice('');
    try{
      const {data:session}=await db.auth.getSession();
      const token=session.session?.access_token;
      if(!token)throw new Error('ログイン状態を確認できません。');

      let contactId = conversationContactId;
      const currentFriend = friends[selectedLineUserId];
      if (!contactId || currentFriend?.status !== 'active' || currentFriend?.consent_status !== 'opted_in') {
        const ensured = await ensureLineFriendContact(selectedLineUserId);
        contactId = ensured.contactId;
        if (!ensured.canSendLine) {
          throw new Error('この友だちはブロックまたは配信停止状態のため返信できません。');
        }
      }
      if(!contactId)throw new Error('CRM連絡先に紐づかないLINEユーザーには返信できません。');

      const {data:friend,error:friendError}=await db.from('line_friends').select('status,consent_status').eq('line_user_id',selectedLineUserId).maybeSingle();
      if(friendError)throw friendError;
      if(!friend||friend.status!=='active'||friend.consent_status!=='opted_in')throw new Error('LINE友だち状態と配信同意を確認できないため返信できません。');
      const {data:outbox,error:outboxError}=await db.from('communication_outbox').insert({
        channel:'line',recipient_contact_id:contactId,recipient_address:selectedLineUserId,body_text:replyDraft.trim(),
        source_type:'line_reply',status:'queued',consent_confirmed_at:new Date().toISOString(),
        consent_basis:'ユーザーから届いたメッセージへの返信',
      }).select('id').single();
      if(outboxError||!outbox)throw outboxError||new Error('送信記録を作成できませんでした。');
      const response=await fetch('/api/communications/send',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({outboxId:outbox.id})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.status!=='sent')throw new Error(result.error||'返信を送信できませんでした。');
      const resolvedBodyToSave =
        typeof result.resolvedBodyText === 'string' && result.resolvedBodyText.trim()
          ? result.resolvedBodyText
          : resolveLineDisplayBody(replyDraft.trim(), {
              friendDisplayName: currentFriend?.display_name,
              contactFullName: contactNamesByLineUser[selectedLineUserId],
              isAlreadySent: true,
            });
      const {error:saveError}=await db.from('line_inbox_messages').upsert({
        owner_id:ownerId,line_event_id:'manual-'+outbox.id,direction:'outbound',contact_id:contactId,
        line_user_id:selectedLineUserId,message_type:'text',body:resolvedBodyToSave,status:'sent',received_at:new Date().toISOString(),
      },{onConflict:'owner_id,line_event_id,direction',ignoreDuplicates:false});
      if(saveError)throw saveError;
      if(dismissedAwaitingMap[selectedLineUserId]){
        const nextMap={...dismissedAwaitingMap};
        delete nextMap[selectedLineUserId];
        setDismissedAwaitingMap(nextMap);
        saveDismissedLineAwaitingMap(nextMap);
        await syncDismissedAwaitingToServer(selectedLineUserId, null);
      } else {
        notifyGlobalInboxUpdated();
      }
      setReplyDraft('');setNotice('返信を送信しました。');await load();
    }catch(e:any){setError(e.message||'返信に失敗しました。')}
    finally{setBusy(false)}
  };

  const expandedChatPortal =
    isChatExpanded &&
    activeConversation &&
    typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="LINEチャット全画面表示"
            className="fixed inset-0 z-[75] bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 flex flex-col"
          >
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full h-full flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {friends[selectedLineUserId]?.picture_url ? (
                    <img
                      src={friends[selectedLineUserId].picture_url!}
                      alt={friends[selectedLineUserId]?.display_name || selectedLineUserId}
                      className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center shrink-0">
                      {((friends[selectedLineUserId]?.display_name || selectedLineUserId)[0] || 'L').toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">
                      {friends[selectedLineUserId]?.display_name || contactNamesByLineUser[selectedLineUserId] || 'LINE友だち（名前未取得）'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!selectedLineUserId || linkingFormUser || isFriendSendStopped}
                    title={
                      isFriendSendStopped
                        ? 'ブロックまたは配信停止状態のためフォームを送れません'
                        : 'このLINE友だちにフォーム案内を送信します'
                    }
                    onClick={() => {
                      if (selectedLineUserId) {
                        void ensureContactAndOpenForm(selectedLineUserId, true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <FileText className="h-3.5 w-3.5 text-emerald-600" />
                    <span>{linkingFormUser ? '準備中…' : 'フォームを送る'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsChatExpanded(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    <span>元に戻す（Esc）</span>
                  </button>
                </div>
              </div>

              {activeConversation.awaitingReply && (
                <div className="px-5 py-2 border-b border-rose-200 bg-rose-50 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                  <span className="font-semibold text-rose-800">
                    お客様からのメッセージ後にまだ手動返信がありません（要返信）
                  </span>
                  <button
                    type="button"
                    onClick={() => void dismissAwaitingReply(activeConversation.lineUserId, activeConversation.latestInboundAt)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800 transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>返信不要・対応済みにする</span>
                  </button>
                </div>
              )}
              {activeConversation.awaitingDismissed && (
                <div className="px-5 py-1.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
                  <span>返信不要として対応済みにしています</span>
                  <button
                    type="button"
                    onClick={() => void restoreAwaitingReply(activeConversation.lineUserId)}
                    className="font-semibold text-rose-700 hover:underline cursor-pointer"
                  >
                    要返信に戻す
                  </button>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-4 sm:p-6 space-y-3">
                {activeConversation.items.map((message) => {
                  const activeFriend = friends[selectedLineUserId];
                  const isOutbound = message.direction === 'outbound';
                  const outboundSourceLabel = isOutbound ? getLineOutboundSourceLabel(message.line_event_id) : '';
                  const isAutomatedOutbound = isOutbound && outboundSourceLabel !== '手動返信';
                  return (
                    <div
                      key={message.id}
                      className={`flex items-start gap-2.5 ${isOutbound ? 'justify-end' : 'justify-start'}`}
                    >
                      {!isOutbound && (
                        <div className="shrink-0 mt-0.5">
                          {activeFriend?.picture_url ? (
                            <img
                              src={activeFriend.picture_url}
                              alt="LINE Friend"
                              className="w-7 h-7 rounded-full object-cover border border-slate-200"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center">
                              L
                            </div>
                          )}
                        </div>
                      )}
                      <div
                        className={`max-w-[75%] rounded-2xl px-4 py-3 text-sm shadow-xs ${
                          isOutbound
                            ? isAutomatedOutbound
                              ? 'bg-teal-700 text-white rounded-br-none'
                              : 'bg-emerald-600 text-white rounded-br-none'
                            : 'bg-white text-slate-900 rounded-tl-none border border-slate-200'
                        }`}
                      >
                        <div className="whitespace-pre-wrap leading-relaxed">
                          <LinkifiedText
                            text={resolveLineDisplayBody(message.body, {
                              friendDisplayName: activeFriend?.display_name,
                              contactFullName: contactNamesByLineUser[selectedLineUserId],
                              isAlreadySent: true,
                            })}
                            linkClassName={
                              isOutbound
                                ? 'underline text-white hover:text-emerald-100 break-all'
                                : 'underline text-emerald-700 hover:text-emerald-800 break-all'
                            }
                          />
                        </div>
                        <div className={`mt-1.5 flex items-center justify-end gap-1.5 text-[11px] ${isOutbound ? 'text-emerald-100' : 'text-slate-400'}`}>
                          {isOutbound && outboundSourceLabel && (
                            <span className="px-1.5 py-0.2 rounded bg-white/20 text-white text-[10px] font-semibold">
                              {outboundSourceLabel}
                            </span>
                          )}
                          <span>{new Date(message.received_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-4 border-t border-slate-200 bg-white flex items-end gap-2.5 shrink-0">
                <textarea
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  rows={3}
                  maxLength={5000}
                  placeholder="LINE返信メッセージを入力…"
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-emerald-500"
                />
                <button
                  disabled={busy || !replyDraft.trim()}
                  type="button"
                  onClick={() => void sendReply()}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-3 text-sm font-bold text-white shadow-xs transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {busy ? '送信中…' : '返信'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  if (chatOnly) {
    const friendStats = computeLineFriendStats(Object.values(friends));
    const effectiveFriendsCount = Math.max(friendStats.total, serverLineFriendsCount, conversations.length);
    const isLineEffectivelyLinked = Boolean(
      integration ||
      serverLineConfigured ||
      serverLineBotUserId ||
      messages.length > 0 ||
      effectiveFriendsCount > 0
    );
    const effectiveBotId = integration?.bot_user_id || serverLineBotUserId;
    return (
      <div className="space-y-4">
        {/* すっきりとした単一のツールバー */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 sm:px-4 rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <span className={`inline-block w-2 h-2 rounded-full ${!hasLoadedData && !isLineEffectivelyLinked ? 'bg-slate-300' : isLineEffectivelyLinked ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>{!hasLoadedData && !isLineEffectivelyLinked ? '確認中…' : isLineEffectivelyLinked ? 'LINE公式連携済' : 'LINE公式未連携'}</span>
              <HelpTip title="LINE連携状態について">
                <p>公式LINEアカウントからの受信メッセージを表示しています。</p>
                {effectiveBotId && <p className="mt-1 text-slate-500">公式アカウント接続中</p>}
              </HelpTip>
            </div>
            <span className="text-slate-300">·</span>
            {!hasLoadedData && conversations.length === 0 ? (
              <StatPillSkeleton />
            ) : (
              <>
                <span className="text-slate-500 font-medium tabular-nums">
                  友だち <span className="font-semibold text-slate-800">{effectiveFriendsCount}名</span>
                  <span className="text-slate-400 mx-1">/</span>
                  会話 <span className="font-semibold text-slate-800">{conversations.length}名</span>
                </span>
                <span className="text-slate-300">·</span>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                  totalUnread > 0
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                }`}>
                  <span>未読 {totalUnread}件</span>
                </span>
                {awaitingReplyCount > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-rose-100 text-rose-800 border border-rose-300">
                      <span>要返信 {awaitingReplyCount}名</span>
                    </span>
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 shadow-xs transition cursor-pointer"
              title="最新メッセージを再読み込み"
            >
              <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
              <span>更新</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium shadow-xs transition cursor-pointer"
              title="LINE受信時の通知設定や自動返信設定を開きます"
            >
              <Settings className="w-3.5 h-3.5 text-slate-500" />
              <span>受信設定</span>
              {alertEnabled && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="メール通知ON" />}
            </button>
          </div>
        </div>

        {error && <p role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{notice}</p>}

        <div className="grid gap-4 xl:grid-cols-[310px_1fr]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900 text-xs flex items-center gap-1.5 flex-wrap tabular-nums">
                <span>受信した友だち ({!hasLoadedData && conversations.length === 0 ? '—' : `${visibleConversations.length}/${conversations.length}名`})</span>
              </h3>
              {totalUnread > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllAsRead()}
                  className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer shrink-0"
                  title="すべての未読LINEメッセージを既読にします"
                >
                  すべて既読
                </button>
              )}
            </div>

            {/* 要返信・未読フィルタ＆並び替えバー */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-slate-100">
              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 gap-0.5">
                <button
                  type="button"
                  onClick={() => setConversationFilter('all')}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer tabular-nums ${
                    conversationFilter === 'all'
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  すべて ({!hasLoadedData && conversations.length === 0 ? '—' : conversations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConversationFilter('awaiting')}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer tabular-nums ${
                    conversationFilter === 'awaiting'
                      ? 'bg-white text-rose-700 font-bold shadow-2xs'
                      : awaitingReplyCount > 0
                        ? 'text-rose-700 font-semibold hover:text-rose-900'
                        : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  要返信 ({!hasLoadedData && conversations.length === 0 ? '—' : awaitingReplyCount})
                </button>
                <button
                  type="button"
                  onClick={() => setConversationFilter('unread')}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer tabular-nums ${
                    conversationFilter === 'unread'
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  未読 ({!hasLoadedData && conversations.length === 0 ? '—' : conversations.filter((c) => c.unreadCount > 0).length})
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPrioritizeAwaiting((v) => !v)}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition cursor-pointer ${
                  prioritizeAwaiting
                    ? 'bg-slate-100 border-slate-300 text-slate-800'
                    : 'bg-white border-slate-200 text-slate-500'
                }`}
                title="要返信の相手を一覧の最上部に優先表示します"
              >
                {prioritizeAwaiting ? '↑ 要返信優先' : '新着順'}
              </button>
            </div>

            <div className="mt-2.5 max-h-[540px] space-y-1.5 overflow-auto">
              {(!hasLoadedData || loadingData) && visibleConversations.length === 0 ? (
                <ListSkeleton rows={3} compact />
              ) : visibleConversations.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  {conversationFilter === 'awaiting'
                    ? '現在「要返信」の相手はいません。すべて対応済みです！'
                    : conversationFilter === 'unread'
                      ? '未読メッセージはありません。'
                      : 'メッセージ履歴はありません。'}
                </p>
              ) : (
                visibleConversations.map((conversation) => {
                  const lastMsg = conversation.items[conversation.items.length - 1];
                  const isSelected = selectedLineUserId === conversation.lineUserId;
                  const friend = friends[conversation.lineUserId];
                  const resolvedName = friend?.display_name || contactNamesByLineUser[conversation.lineUserId] || '';
                  const displayName = resolvedName || 'LINE友だち（名前未取得）';
                  const unreadCount = conversation.unreadCount;

                  return (
                    <button
                      key={conversation.lineUserId}
                      type="button"
                      onClick={() => {
                        setSelectedLineUserId(conversation.lineUserId);
                        void markConversationRead(conversation.lineUserId);
                      }}
                      className={`w-full rounded-xl p-3 text-left transition cursor-pointer border flex items-start gap-3 ${
                        isSelected
                          ? 'bg-emerald-50 border-emerald-300 shadow-xs ring-1 ring-emerald-300/40'
                          : conversation.awaitingReply
                            ? 'bg-rose-50/40 border-rose-200 hover:bg-rose-50 shadow-2xs'
                            : unreadCount > 0
                              ? 'bg-white border-emerald-200 hover:bg-emerald-50/40 shadow-2xs'
                              : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100/80 hover:border-slate-300'
                      }`}
                    >
                      <div className="shrink-0 mt-0.5">
                        {friend?.picture_url ? (
                          <img
                            src={friend.picture_url}
                            alt={displayName}
                            className="w-9 h-9 rounded-full object-cover border border-slate-200 shadow-2xs"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 font-bold text-xs flex items-center justify-center border border-emerald-200 shadow-2xs">
                            {(displayName[0] || 'L').toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className={`truncate text-xs ${unreadCount > 0 || conversation.awaitingReply ? 'font-bold text-slate-950' : 'font-bold text-slate-800'}`}>
                              {displayName}
                            </span>
                            {conversation.awaitingReply && (
                              <span className="shrink-0 px-1.5 py-0.2 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[9px] font-extrabold">
                                要返信
                              </span>
                            )}
                          </div>
                          <span className={`text-[10px] shrink-0 ${unreadCount > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}>
                            {new Date(lastMsg?.received_at || '').toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <div className={`truncate text-xs ${unreadCount > 0 || conversation.awaitingReply ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
                            {lastMsg?.body
                              ? resolveLineDisplayBody(lastMsg.body, {
                                  friendDisplayName: friend?.display_name,
                                  contactFullName: contactNamesByLineUser[conversation.lineUserId],
                                  isAlreadySent: true,
                                })
                              : '（本文なし）'}
                          </div>
                          {unreadCount > 0 && (
                            <span
                              aria-label={`未読 ${unreadCount}件`}
                              className="shrink-0 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold shadow-2xs"
                            >
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col min-h-[460px] shadow-xs">
            <h3 className="font-bold text-slate-900 text-xs border-b border-slate-200 pb-2.5 flex items-center justify-between">
              <span className="text-slate-600">チャット履歴</span>
              {selectedLineUserId && (() => {
                const activeFriend = friends[selectedLineUserId];
                const activeName = activeFriend?.display_name || contactNamesByLineUser[selectedLineUserId] || 'LINE友だち（名前未取得）';
                return (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-2 max-w-[240px]">
                      {activeFriend?.picture_url ? (
                        <img
                          src={activeFriend.picture_url}
                          alt={activeName}
                          className="w-6 h-6 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold flex items-center justify-center shrink-0">
                          {(activeName[0] || 'L').toUpperCase()}
                        </div>
                      )}
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {activeName}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={!selectedLineUserId || linkingFormUser || isFriendSendStopped}
                      title={
                        isFriendSendStopped
                          ? 'ブロックまたは配信停止状態のためフォームを送れません'
                          : 'このLINE友だちにフォーム案内を送信します'
                      }
                      onClick={() => {
                        if (selectedLineUserId) {
                          void ensureContactAndOpenForm(selectedLineUserId, false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-2xs transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="h-3.5 w-3.5 text-emerald-600" />
                      <span>{linkingFormUser ? '準備中…' : 'フォームを送る'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsChatExpanded(true)}
                      title="LINEチャットを全画面で大きく表示します"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Maximize2 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>全画面表示</span>
                    </button>
                  </div>
                );
              })()}
            </h3>

            {!activeConversation ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-400">
                左の一覧から友だちを選択して会話を表示してください。
              </div>
            ) : (
              <>
                {activeConversation.awaitingReply && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-rose-800">
                      お客様からのメッセージ後にまだ手動返信がありません（要返信）
                    </span>
                    <button
                      type="button"
                      onClick={() => void dismissAwaitingReply(activeConversation.lineUserId, activeConversation.latestInboundAt)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800 transition cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>返信不要・対応済みにする</span>
                    </button>
                  </div>
                )}
                {activeConversation.awaitingDismissed && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                    <span>返信不要として対応済みにしています</span>
                    <button
                      type="button"
                      onClick={() => void restoreAwaitingReply(activeConversation.lineUserId)}
                      className="font-semibold text-rose-700 hover:underline cursor-pointer"
                    >
                      要返信に戻す
                    </button>
                  </div>
                )}
                <div className="mt-3 flex-1 max-h-[460px] space-y-2.5 overflow-auto rounded-xl bg-slate-50 p-4 border border-slate-200">
                  {activeConversation.items.map((message) => {
                    const activeFriend = friends[selectedLineUserId];
                    const isOutbound = message.direction === 'outbound';
                    const outboundSourceLabel = isOutbound ? getLineOutboundSourceLabel(message.line_event_id) : '';
                    const isAutomatedOutbound = isOutbound && outboundSourceLabel !== '手動返信';
                    return (
                      <div
                        key={message.id}
                        className={`flex items-start gap-2 ${isOutbound ? 'justify-end' : 'justify-start'}`}
                      >
                        {!isOutbound && (
                          <div className="shrink-0 mt-0.5">
                            {activeFriend?.picture_url ? (
                              <img
                                src={activeFriend.picture_url}
                                alt="LINE Friend"
                                className="w-6 h-6 rounded-full object-cover border border-slate-200"
                              />
                            ) : (
                              <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold flex items-center justify-center">
                                L
                              </div>
                            )}
                          </div>
                        )}
                        <div
                          className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-xs shadow-xs ${
                            isOutbound
                              ? isAutomatedOutbound
                                ? 'bg-teal-700 text-white rounded-br-none'
                                : 'bg-emerald-600 text-white rounded-br-none'
                              : 'bg-white text-slate-900 rounded-tl-none border border-slate-200'
                          }`}
                        >
                          <div className="whitespace-pre-wrap leading-relaxed">
                            <LinkifiedText
                              text={resolveLineDisplayBody(message.body, {
                                friendDisplayName: activeFriend?.display_name,
                                contactFullName: contactNamesByLineUser[selectedLineUserId],
                                isAlreadySent: true,
                              })}
                              linkClassName={
                                isOutbound
                                  ? 'underline text-white hover:text-emerald-100 break-all'
                                  : 'underline text-emerald-700 hover:text-emerald-800 break-all'
                              }
                            />
                          </div>
                          <div className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${isOutbound ? 'text-emerald-100' : 'text-slate-400'}`}>
                            {isOutbound && outboundSourceLabel && (
                              <span className="px-1.5 py-0.2 rounded bg-white/20 text-white text-[9px] font-semibold">
                                {outboundSourceLabel}
                              </span>
                            )}
                            <span>{new Date(message.received_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={chatBottomRef} />
                </div>

                <div className="mt-3 flex items-end gap-2 pt-2 border-t border-slate-200">
                  <textarea
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    rows={2}
                    maxLength={5000}
                    placeholder="LINE返信メッセージを入力…"
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-500 shadow-xs"
                  />
                  <button
                    disabled={busy || !replyDraft.trim()}
                    type="button"
                    onClick={() => void sendReply()}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition disabled:opacity-40 cursor-pointer"
                  >
                    {busy ? '送信中…' : '返信'}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>

        {expandedChatPortal}

        {showSettingsModal &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="LINE受信設定"
              className="fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowSettingsModal(false);
              }}
            >
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                  <div className="flex items-center gap-2">
                    <Settings className="w-4 h-4 text-slate-600" />
                    <h3 className="text-sm font-bold text-slate-900">LINE受信・通知設定</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSettingsModal(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-5 text-xs">
                  {/* 通知メール設定 */}
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <Bell className="w-4 h-4 text-amber-600" />
                        <span>LINE受信時の即時メール通知</span>
                      </div>
                      {!alertResendReady && (
                        <span className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                          メール送信設定が未完了のため通知を送れません
                        </span>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={alertEnabled}
                        onChange={(e) => setAlertEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-purple-600 cursor-pointer"
                      />
                      <span>受信時にすぐ通知メールを送る</span>
                    </label>
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">通知先メールアドレス</label>
                        <input
                          type="email"
                          value={alertEmail}
                          onChange={(e) => setAlertEmail(e.target.value)}
                          disabled={!alertEnabled}
                          placeholder="mst.shikumikaizen@gmail.com"
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-purple-500 disabled:opacity-50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">通知対象</label>
                        <select
                          value={alertMode}
                          onChange={(e) => setAlertMode(e.target.value as 'all' | 'unmatched_only')}
                          disabled={!alertEnabled}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-purple-500 disabled:opacity-50"
                        >
                          <option value="all">すべての受信メッセージを通知（推奨）</option>
                          <option value="unmatched_only">自動返信ルールに一致しない自由入力のみ通知</option>
                        </select>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={alertTesting || !alertEmail.trim()}
                        onClick={() => void sendTestAlert()}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        {alertTesting ? '送信中…' : 'テスト通知を送る'}
                      </button>
                      <button
                        type="button"
                        disabled={alertLoading}
                        onClick={() => void saveAlertSettings()}
                        className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
                      >
                        {alertLoading ? '保存中…' : '通知設定を保存'}
                      </button>
                    </div>
                  </div>

                  {/* 公式LINE連携同期・関連画面リンク */}
                  <div className="space-y-2.5 pt-1">
                    <div className="font-bold text-slate-800">連携管理・関連メニュー</div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!integration && (
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => void connect()}
                          className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          {isLineEffectivelyLinked ? '連携同期確認' : '連携を再確認'}
                        </button>
                      )}
                      {onNavigateContacts && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowSettingsModal(false);
                            onNavigateContacts();
                          }}
                          className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          見込み企業・友だち管理を開く
                        </button>
                      )}
                      {onNavigateSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowSettingsModal(false);
                            onNavigateSettings();
                          }}
                          className="rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          自動返信・ステップ配信設定
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">LINE運用</h2>
            <p className="mt-1 text-sm text-slate-500">受信箱・自動返信と、テキスト・画像・Flex・動画テンプレートを管理します。</p>
          </div>
          <button onClick={() => void load()} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 shadow-xs transition cursor-pointer">
            更新
          </button>
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{notice}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <span className="text-sm font-medium text-slate-700">
            {(integration || serverLineConfigured || serverLineBotUserId || messages.length > 0)
              ? 'LINE公式連携済'
              : 'LINEアカウント未関連付け'}
          </span>
          <button disabled={busy} onClick={() => void connect()} className="rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer">
            {integration ? '接続を更新' : 'LINEアカウントを接続'}
          </button>
          {integration && (
            <button onClick={() => void toggleAutoReply()} className={'rounded px-3 py-1.5 text-xs font-semibold cursor-pointer ' + (integration.auto_reply_enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700')}>
              自動返信：{integration.auto_reply_enabled ? '有効' : '停止中'}
            </button>
          )}
        </div>
      </section>

      <nav className="border-b border-slate-200 pb-3">
        <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1">
          <button
            type="button"
            onClick={() => setActiveView('inbox')}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium transition cursor-pointer ${activeView === 'inbox' ? 'bg-white text-slate-900 font-bold shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
          >
            受信箱・自動返信
          </button>
          <button
            type="button"
            onClick={() => setActiveView('templates')}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium transition cursor-pointer tabular-nums ${activeView === 'templates' ? 'bg-white text-slate-900 font-bold shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
          >
            テンプレート管理（{!hasLoadedData && templates.length === 0 ? '—' : templates.length}）
          </button>
        </div>
      </nav>

      {activeView === 'inbox' && (
        <>
          <div className="grid gap-5 xl:grid-cols-[280px_1fr]">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                  <span>受信した相手</span>
                  {awaitingReplyCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[11px] font-bold">
                      要返信 {awaitingReplyCount}名
                    </span>
                  )}
                  {totalUnread > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[11px] font-bold">
                      未読 {totalUnread}件
                    </span>
                  )}
                </h3>
                {totalUnread > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllAsRead()}
                    className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                  >
                    すべて既読
                  </button>
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConversationFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    conversationFilter === 'all' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  すべて
                </button>
                <button
                  type="button"
                  onClick={() => setConversationFilter('awaiting')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer tabular-nums ${
                    conversationFilter === 'awaiting'
                      ? 'bg-rose-600 text-white'
                      : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                  }`}
                >
                  要返信 ({!hasLoadedData && conversations.length === 0 ? '—' : awaitingReplyCount})
                </button>
              </div>
              <div className="mt-3 max-h-[560px] space-y-1 overflow-auto">
                {(!hasLoadedData || loadingData) && visibleConversations.length === 0 ? (
                  <ListSkeleton rows={3} compact />
                ) : visibleConversations.length === 0 ? (
                  <p className="text-sm text-slate-400 py-4 text-center">
                    {conversationFilter === 'awaiting'
                      ? '現在「要返信」の相手はいません。'
                      : 'LINEから受信したメッセージがここに表示されます。'}
                  </p>
                ) : (
                  visibleConversations.map((conversation) => {
                    const friend = friends[conversation.lineUserId];
                    const displayName = friend?.display_name || contactNamesByLineUser[conversation.lineUserId] || 'LINE友だち（名前未取得）';
                    const unreadCount = conversation.unreadCount;
                    return (
                      <button
                        key={conversation.lineUserId}
                        onClick={() => {
                          setSelectedLineUserId(conversation.lineUserId);
                          void markConversationRead(conversation.lineUserId);
                        }}
                        className={'w-full rounded-lg p-3 text-left transition cursor-pointer border ' + (selectedLineUserId === conversation.lineUserId ? 'bg-purple-50 border-purple-200 shadow-xs' : conversation.awaitingReply ? 'border-rose-200 bg-rose-50/40 hover:bg-rose-50' : 'border-transparent hover:bg-slate-50')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-xs font-semibold text-slate-700">{displayName}</span>
                            {conversation.awaitingReply && (
                              <span className="shrink-0 px-1.5 py-0.2 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[10px] font-bold">
                                要返信
                              </span>
                            )}
                          </div>
                          {unreadCount > 0 && (
                            <span
                              aria-label={`未読 ${unreadCount}件`}
                              className="shrink-0 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold"
                            >
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </div>
                        <div className={`truncate text-sm mt-0.5 ${unreadCount > 0 || conversation.awaitingReply ? 'font-bold text-slate-950' : 'font-medium text-slate-800'}`}>
                          {(() => {
                            const lastItem = conversation.items[conversation.items.length - 1];
                            return lastItem?.body
                              ? resolveLineDisplayBody(lastItem.body, {
                                  friendDisplayName: friend?.display_name,
                                  contactFullName: contactNamesByLineUser[conversation.lineUserId],
                                  isAlreadySent: true,
                                })
                              : '（本文なし）';
                          })()}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">{new Date(conversation.items[conversation.items.length - 1]?.received_at || '').toLocaleString()}</div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <h3 className="font-bold text-slate-900">会話</h3>
                {activeConversation && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!selectedLineUserId || linkingFormUser || isFriendSendStopped}
                      title={
                        isFriendSendStopped
                          ? 'ブロックまたは配信停止状態のためフォームを送れません'
                          : 'このLINE友だちにフォーム案内を送信します'
                      }
                      onClick={() => {
                        if (selectedLineUserId) {
                          void ensureContactAndOpenForm(selectedLineUserId, false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold shadow-2xs transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileText className="h-3.5 w-3.5 text-emerald-600" />
                      <span>{linkingFormUser ? '準備中…' : 'フォームを送る'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsChatExpanded(true)}
                      title="LINEチャットを全画面で大きく表示します"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Maximize2 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>全画面表示</span>
                    </button>
                  </div>
                )}
              </div>
              {!activeConversation ? (
                <p className="mt-4 text-sm text-slate-400">左から相手を選択してください。</p>
              ) : (
                <>
                  {activeConversation.awaitingReply && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs">
                      <span className="font-semibold text-rose-800">
                        お客様からのメッセージ後にまだ手動返信がありません（要返信）
                      </span>
                      <button
                        type="button"
                        onClick={() => void dismissAwaitingReply(activeConversation.lineUserId, activeConversation.latestInboundAt)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800 transition cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>返信不要・対応済みにする</span>
                      </button>
                    </div>
                  )}
                  {activeConversation.awaitingDismissed && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                      <span>返信不要として対応済みにしています</span>
                      <button
                        type="button"
                        onClick={() => void restoreAwaitingReply(activeConversation.lineUserId)}
                        className="font-semibold text-rose-700 hover:underline cursor-pointer"
                      >
                        要返信に戻す
                      </button>
                    </div>
                  )}
                  <div className="mt-3 max-h-[420px] space-y-2 overflow-auto rounded-xl bg-slate-50 p-4 border border-slate-200">
                    {activeConversation.items.map((message) => {
                      const activeFriend = friends[selectedLineUserId];
                      const isOutbound = message.direction === 'outbound';
                      const outboundSourceLabel = isOutbound ? getLineOutboundSourceLabel(message.line_event_id) : '';
                      const isAutomatedOutbound = isOutbound && outboundSourceLabel !== '手動返信';
                      return (
                        <div
                          key={message.id}
                          className={'max-w-[85%] rounded-xl px-4 py-2 text-sm ' + (isOutbound ? (isAutomatedOutbound ? 'ml-auto bg-teal-700 text-white' : 'ml-auto bg-emerald-600 text-white') : 'bg-white text-slate-900 border border-slate-200 shadow-xs')}
                        >
                          <div className="whitespace-pre-wrap leading-relaxed">
                            {resolveLineDisplayBody(message.body, {
                              friendDisplayName: activeFriend?.display_name,
                              contactFullName: contactNamesByLineUser[selectedLineUserId],
                              isAlreadySent: true,
                            })}
                          </div>
                          <div className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${isOutbound ? 'text-emerald-100' : 'text-slate-400'}`}>
                            {isOutbound && outboundSourceLabel && (
                              <span className="px-1.5 py-0.2 rounded bg-white/20 text-white text-[9px] font-semibold">
                                {outboundSourceLabel}
                              </span>
                            )}
                            <span>{new Date(message.received_at).toLocaleString()}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <textarea
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      rows={2}
                      maxLength={5000}
                      placeholder="LINE返信を入力"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white p-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-purple-500 shadow-xs"
                    />
                    <button
                      disabled={busy || !replyDraft.trim()}
                      onClick={() => void sendReply()}
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-40 shadow-xs transition cursor-pointer"
                    >
                      返信
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h3 className="font-bold text-slate-900">回答に応じたタグ付け・自動返信</h3>
            <p className="mt-1 text-xs text-slate-500">Flex Messageのボタンをメッセージアクションにすると、押された選択文字を条件にできます。最初に一致したルールの返信とタグを適用します。</p>
            <form onSubmit={saveRule} className="mt-4 grid gap-3 md:grid-cols-2">
              <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="ルール名（例：経営改善の相談）" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none" />
              <select value={matchMode} onChange={(e) => setMatchMode(e.target.value as 'exact' | 'contains')} className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none">
                <option value="exact">完全一致</option>
                <option value="contains">含む</option>
              </select>
              <input value={matchText} onChange={(e) => setMatchText(e.target.value)} placeholder="ボタンから届く選択文字" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none" />
              <select value={tagId} onChange={(e) => setTagId(e.target.value)} className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none">
                <option value="">タグを付けない</option>
                {tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
              </select>
              <select
                value={selectedTemplateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedTemplateId(id);
                  const selected = templates.find((item) => item.id === id);
                  if (selected) {
                    setReplyType(selected.reply_type);
                    setReplyPayload(selected.payload || {});
                  }
                }}
                className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 md:col-span-2 focus:border-purple-500 focus:outline-none"
              >
                <option value="">返信テンプレートを選択</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.reply_type === 'text' ? 'テキスト' : template.reply_type === 'image' ? '画像' : template.reply_type === 'video' ? '動画' : 'Flex'}：{template.name}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 md:col-span-2">テンプレートは「テンプレート管理」タブで作成・アップロードできます。</p>
              <div className="md:col-span-2">
                <LineMessagePreview type={replyType} title="返信ルールの送信内容" payload={replyPayload} text={replyText} />
              </div>
              <button disabled={busy || !integration} className="rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 md:col-span-2 shadow-xs transition cursor-pointer">
                {busy ? '保存中…' : '自動返信ルールを保存'}
              </button>
              {!integration && <p className="text-xs text-amber-700 md:col-span-2">LINEアカウントを接続すると保存できます。上部の「LINEアカウントを接続」を先に実行してください。</p>}
            </form>
            <div className="mt-4 divide-y divide-slate-100">
              {rules.map((rule) => (
                <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-semibold text-slate-900">{rule.name}</div>
                    <div className="text-xs text-slate-500">{rule.match_mode === 'exact' ? '完全一致' : '含む'}：「{rule.match_text}」 · {tags.find((tag) => tag.id === rule.tag_id)?.name || 'タグなし'}</div>
                    <div className="whitespace-pre-wrap text-xs text-slate-600 mt-1">{rule.reply_type === 'image' ? '画像メッセージ' : rule.reply_type === 'video' ? '動画メッセージ' : rule.reply_type === 'flex' ? 'Flexメッセージ' : rule.reply_text}</div>
                    <LineMessagePreview type={rule.reply_type || 'text'} title={rule.name} payload={rule.reply_payload || { text: rule.reply_text }} />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => void toggleRule(rule)} className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer">
                      {rule.enabled ? '停止' : '有効化'}
                    </button>
                    <InlineDeleteButton onConfirm={() => void deleteRule(rule)} warning={`「${rule.name}」を削除しますか？`}>
                      削除
                    </InlineDeleteButton>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {activeView === 'templates' && (
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div>
            <h3 className="font-bold text-slate-900">返信テンプレートの管理</h3>
            <p className="mt-1 text-xs text-slate-500">テキスト・画像・Flex・動画のテンプレートを作成し、自動返信ルールから選択できます。画像・動画ファイルはここからアップロードします（各20MBまで）。</p>
          </div>
          <form onSubmit={saveTemplate} className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <input required value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="テンプレート名" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none" />
              <select value={templateType} onChange={(e) => setTemplateType(e.target.value as 'text' | 'image' | 'flex' | 'video')} className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none">
                <option value="text">テキスト</option>
                <option value="image">画像</option>
                <option value="flex">Flex</option>
                <option value="video">動画</option>
              </select>
              {templateType === 'text' && <textarea value={templateText} onChange={(e) => setTemplateText(e.target.value)} rows={4} placeholder="返信テキスト" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 md:col-span-2 focus:border-purple-500 focus:outline-none" />}
              {templateType === 'image' && (
                <div className="grid gap-3 md:col-span-2 md:grid-cols-2">
                  <label className="space-y-1.5 text-xs text-slate-700 font-medium">画像本体（JPEG / PNG）<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (!file) return; setBusy(true); setError(''); try { const asset = await uploadLineTemplateAsset(file, 'image'); setTemplateImageUrl(asset.url); setTemplateImagePath(asset.path); setNotice('画像をアップロードしました。'); } catch (err: any) { setError(err.message); } finally { setBusy(false); input.value = ''; } }} className="block w-full rounded-lg border border-slate-200 bg-white p-2 text-xs" /></label>
                  <label className="space-y-1.5 text-xs text-slate-700 font-medium">プレビュー画像（JPEG / PNG）<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (!file) return; setBusy(true); setError(''); try { const asset = await uploadLineTemplateAsset(file, 'image'); setTemplatePreviewUrl(asset.url); setTemplatePreviewPath(asset.path); setNotice('プレビュー画像をアップロードしました。'); } catch (err: any) { setError(err.message); } finally { setBusy(false); input.value = ''; } }} className="block w-full rounded-lg border border-slate-200 bg-white p-2 text-xs" /></label>
                  {(templateImageUrl || templatePreviewUrl) && (
                    <div className="flex gap-3 md:col-span-2">
                      {templateImageUrl && <img src={templateImageUrl} alt="画像本体のプレビュー" className="h-24 rounded border border-slate-200 object-contain bg-white" />}
                      {templatePreviewUrl && <img src={templatePreviewUrl} alt="プレビュー画像" className="h-24 rounded border border-slate-200 object-contain bg-white" />}
                    </div>
                  )}
                </div>
              )}
              {templateType === 'video' && (
                <div className="grid gap-3 md:col-span-2 md:grid-cols-2">
                  <label className="space-y-1.5 text-xs text-slate-700 font-medium">動画本体（MP4）<input type="file" accept="video/mp4" disabled={busy} onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (!file) return; setBusy(true); setError(''); try { const asset = await uploadLineTemplateAsset(file, 'video'); setTemplateVideoUrl(asset.url); setTemplateVideoPath(asset.path); setNotice('動画をアップロードしました。'); } catch (err: any) { setError(err.message); } finally { setBusy(false); input.value = ''; } }} className="block w-full rounded-lg border border-slate-200 bg-white p-2 text-xs" /></label>
                  <label className="space-y-1.5 text-xs text-slate-700 font-medium">動画プレビュー画像（JPEG / PNG）<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (!file) return; setBusy(true); setError(''); try { const asset = await uploadLineTemplateAsset(file, 'image'); setTemplatePreviewUrl(asset.url); setTemplatePreviewPath(asset.path); setNotice('プレビュー画像をアップロードしました。'); } catch (err: any) { setError(err.message); } finally { setBusy(false); input.value = ''; } }} className="block w-full rounded-lg border border-slate-200 bg-white p-2 text-xs" /></label>
                  {templateVideoUrl && <video src={templateVideoUrl} controls className="h-32 rounded border border-slate-200 md:col-span-2 bg-black" />}
                  <input value={templateAltText} onChange={(e) => setTemplateAltText(e.target.value)} maxLength={400} placeholder="通知に表示する動画の代替テキスト" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 md:col-span-2 focus:border-purple-500 focus:outline-none" />
                </div>
              )}
              {templateType === 'flex' && (
                <div className="grid gap-3 md:col-span-2">
                  <input value={templateAltText} onChange={(e) => setTemplateAltText(e.target.value)} maxLength={1500} placeholder="通知に表示する代替テキスト" className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 focus:border-purple-500 focus:outline-none" />
                  <textarea value={templateFlexJson} onChange={(e) => setTemplateFlexJson(e.target.value)} rows={10} placeholder='Flex本文 JSON（bubble / carousel）' className="rounded-lg border border-slate-200 bg-white p-2 font-mono text-xs text-slate-900 focus:border-purple-500 focus:outline-none" />
                  <p className="text-xs text-slate-500">ボタンでルールにつなぐ場合は action.type を message にしてください。</p>
                </div>
              )}
            </div>
            <LineMessagePreview type={templateType} title={templateName || '自動返信テンプレート'} payload={templateType === 'text' ? { text: templateText } : templateType === 'image' ? { originalContentUrl: templateImageUrl, previewImageUrl: templatePreviewUrl } : templateType === 'video' ? { originalContentUrl: templateVideoUrl, previewImageUrl: templatePreviewUrl, altText: templateAltText } : { altText: templateAltText, contents: templateFlexJson }} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={resetTemplateEditor} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer">
                新規作成に戻す
              </button>
              <button type="submit" disabled={busy || !ownerId} className="rounded-lg bg-purple-600 hover:bg-purple-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 shadow-xs transition cursor-pointer">
                {busy ? '保存中…' : editingTemplateId ? 'テンプレートを更新' : 'テンプレートを保存'}
              </button>
            </div>
          </form>
          <div className="divide-y divide-slate-100">
            {templates.length === 0 ? (
              <p className="py-4 text-sm text-slate-400">テンプレートはまだありません。</p>
            ) : (
              templates.map((template) => (
                <div key={template.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-semibold text-slate-900">{template.name}</div>
                    <div className="text-xs text-slate-500">{template.reply_type === 'text' ? 'テキスト' : template.reply_type === 'image' ? '画像' : template.reply_type === 'video' ? '動画' : 'Flex'}</div>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => editTemplate(template)} className="rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer">
                      編集
                    </button>
                    <InlineDeleteButton onConfirm={() => deleteTemplate(template)} warning={`テンプレート「${template.name}」を削除しますか？素材ファイルも削除されます。`}>
                      削除
                    </InlineDeleteButton>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}
      {expandedChatPortal}
    </div>
  );
};
