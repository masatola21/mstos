import express, { type Request, type Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { prepareEmailPayloadContent } from './emailFooter.js';
import { generateDocumentPdf } from './pdfService.js';
import { normalizeDocumentStatus } from '../src/utils/documentManagement.js';
import {
  assertIsAnonSupabaseKey,
  buildDocumentDetailFromRaw,
  buildDocumentsListFromRaw,
  buildInboxItemsFromRaw,
  buildMaterialsListFromRaw,
  buildOperationsDataFromRaw,
  buildOsOutreachTemplatesCatalog,
  buildSalesDataFromRaw,
  buildSummaryFromRaw,
  buildTasksDataFromRaw,
  escapeDocumentHtml,
  extractMuseApiKeyFromHeaders,
  extractUserJwtFromHeaders,
  formatMuseDbError,
  generateMuseApiKey,
  hashMuseApiKey,
  inferScopeFromMuseKeyPrefix,
  normalizeMuseArticleDraftInput,
  normalizeMuseContractDraftInput,
  normalizeMuseDealUpdateDraftInput,
  normalizeMuseDocumentDraftInput,
  normalizeMuseDocumentSendDraftInput,
  normalizeMuseInboxTriageDraftInput,
  normalizeMuseInvoiceDraftInput,
  normalizeMuseMaterialInput,
  normalizeMusePersonalizedOutreachDraftInput,
  normalizeMuseProspectCompanyDraftInput,
  normalizeMuseQueueCleanupStatuses,
  normalizeMuseRetainerDraftInput,
  normalizeMuseSupabaseUrl,
  normalizeMuseTaskDraftInput,
  renderPersonalizedOutreachFromOsTemplate,
  sanitizeDocumentBodyHtml,
  isMuseQueueStatusDeletable,
  type MuseKeyScope,
  type RawMuseDocumentDetailPayload,
  type RawMuseDocumentsPayload,
  type RawMuseInboxPayload,
  type RawMuseOperationsPayload,
  type RawMuseSalesPayload,
  type RawMuseSummaryPayload,
  type RawMuseTasksPayload,
} from './museHelpers.js';

export interface MuseRouterDeps {
  createEmailUnsubscribeUrl?: (contactId: string) => string;
  onManualEmailSent?: (params: {
    ownerId?: string | null;
    contactId?: string | null;
    recipientAddress: string;
    sourceType: string;
    sentAtIso: string;
  }) => Promise<void> | void;
  onContractSigned?: (params: {
    ownerId?: string | null;
    contactId?: string | null;
    contractId: string;
  }) => Promise<void> | void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

function resolveAnonSupabaseConfig():
  | { ok: true; url: string; anonKey: string }
  | { ok: false; error: string } {
  const url = normalizeMuseSupabaseUrl(
    process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      '',
  );
  const anonKey = String(
    process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      '',
  ).trim();

  if (!url) {
    return { ok: false, error: 'SUPABASE_URL が設定されていません。' };
  }
  const keyCheck = assertIsAnonSupabaseKey(anonKey);
  if (!keyCheck.ok) {
    return { ok: false, error: keyCheck.reason };
  }
  return { ok: true, url, anonKey };
}

function createAnonClient(url: string, anonKey: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createUserClient(url: string, anonKey: string, userJwt: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${userJwt}`,
      },
    },
  });
}

function handleMuseError(res: Response, err: unknown, fallbackMessage: string) {
  const msg = formatMuseDbError(err, String((err as any)?.message || err || fallbackMessage));
  if (msg.includes('MUSE_UNAUTHORIZED:')) {
    return res.status(401).json({ error: msg.replace(/^.*MUSE_UNAUTHORIZED:\s*/u, '') });
  }
  if (msg.includes('MUSE_FORBIDDEN:')) {
    return res.status(403).json({ error: msg.replace(/^.*MUSE_FORBIDDEN:\s*/u, '') });
  }
  if (msg.includes('MUSE_NOT_FOUND:')) {
    return res.status(404).json({ error: msg.replace(/^.*MUSE_NOT_FOUND:\s*/u, '') });
  }
  if (msg.includes('MUSE_NOT_APPROVED:')) {
    return res.status(409).json({ error: msg.replace(/^.*MUSE_NOT_APPROVED:\s*/u, '') });
  }
  if (msg.includes('MUSE_BAD_REQUEST:')) {
    return res.status(400).json({ error: msg.replace(/^.*MUSE_BAD_REQUEST:\s*/u, '') });
  }
  return res.status(500).json({ error: msg || fallbackMessage });
}

async function requireAuthenticatedUser(
  req: Request,
  res: Response,
): Promise<{ user: { id: string; email?: string }; userClient: SupabaseClient } | null> {
  const museKey = extractMuseApiKeyFromHeaders(req.headers);
  if (museKey) {
    res.status(403).json({
      error: 'この操作はMST経営OSのログインユーザーのみ実行できます。Muse APIキーでは実行できません。',
    });
    return null;
  }

  const cfg = resolveAnonSupabaseConfig();
  if (!cfg.ok) {
    res.status(503).json({ error: cfg.error });
    return null;
  }

  const jwt = extractUserJwtFromHeaders(req.headers);
  if (!jwt) {
    res.status(401).json({ error: '認証トークンが必要です。' });
    return null;
  }

  const userClient = createUserClient(cfg.url, cfg.anonKey, jwt);
  const { data, error } = await userClient.auth.getUser(jwt);
  if (error || !data?.user) {
    res.status(401).json({ error: 'ログイン状態を確認できません。' });
    return null;
  }

  return { user: { id: data.user.id, email: data.user.email }, userClient };
}

type ReadAuthContext =
  | { mode: 'muse_key'; keyHash: string; anonClient: SupabaseClient }
  | { mode: 'user_jwt'; user: { id: string; email?: string }; userClient: SupabaseClient };

async function resolveReadAuth(req: Request, res: Response): Promise<ReadAuthContext | null> {
  const cfg = resolveAnonSupabaseConfig();
  if (!cfg.ok) {
    res.status(503).json({ error: cfg.error });
    return null;
  }

  const museKey = extractMuseApiKeyFromHeaders(req.headers);
  if (museKey) {
    const inferredScope = inferScopeFromMuseKeyPrefix(museKey);
    if (inferredScope === 'write') {
      res.status(403).json({
        error: '読み取り用APIキーが必要です。書き込み用APIキーでは読み取りエンドポイントにアクセスできません。',
      });
      return null;
    }
    return {
      mode: 'muse_key',
      keyHash: hashMuseApiKey(museKey),
      anonClient: createAnonClient(cfg.url, cfg.anonKey),
    };
  }

  const jwt = extractUserJwtFromHeaders(req.headers);
  if (!jwt) {
    res.status(401).json({ error: 'APIキー（X-Muse-Api-Key）またはログイン認証が必要です。' });
    return null;
  }

  const userClient = createUserClient(cfg.url, cfg.anonKey, jwt);
  const { data, error } = await userClient.auth.getUser(jwt);
  if (error || !data?.user) {
    res.status(401).json({ error: 'ログイン状態を確認できません。' });
    return null;
  }

  return {
    mode: 'user_jwt',
    user: { id: data.user.id, email: data.user.email },
    userClient,
  };
}

type WriteAuthContext =
  | { mode: 'muse_key'; keyHash: string; anonClient: SupabaseClient }
  | { mode: 'user_jwt'; user: { id: string; email?: string }; userClient: SupabaseClient };

async function resolveWriteAuth(
  req: Request,
  res: Response,
  options: { requireMuseKey?: boolean } = {},
): Promise<WriteAuthContext | null> {
  const cfg = resolveAnonSupabaseConfig();
  if (!cfg.ok) {
    res.status(503).json({ error: cfg.error });
    return null;
  }

  const museKey = extractMuseApiKeyFromHeaders(req.headers);
  if (museKey) {
    const inferredScope = inferScopeFromMuseKeyPrefix(museKey);
    if (inferredScope === 'read') {
      res.status(403).json({
        error: '書き込み用APIキーが必要です。読み取り用APIキーでは書き込み・下書き・実行操作はできません。',
      });
      return null;
    }
    return {
      mode: 'muse_key',
      keyHash: hashMuseApiKey(museKey),
      anonClient: createAnonClient(cfg.url, cfg.anonKey),
    };
  }

  if (options.requireMuseKey) {
    res.status(401).json({ error: '書き込み用APIキー（X-Muse-Api-Key）が必要です。' });
    return null;
  }

  const jwt = extractUserJwtFromHeaders(req.headers);
  if (!jwt) {
    res.status(401).json({ error: '書き込み用APIキー（X-Muse-Api-Key）またはログイン認証が必要です。' });
    return null;
  }

  const userClient = createUserClient(cfg.url, cfg.anonKey, jwt);
  const { data, error } = await userClient.auth.getUser(jwt);
  if (error || !data?.user) {
    res.status(401).json({ error: 'ログイン状態を確認できません。' });
    return null;
  }

  return {
    mode: 'user_jwt',
    user: { id: data.user.id, email: data.user.email },
    userClient,
  };
}

function isMissingColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return code === '42703' || code === 'PGRST204' || /column|schema cache/i.test(msg);
}

async function runSchemaResilientList(
  primary: () => PromiseLike<{ data: any[] | null; error: any }>,
  fallback: () => PromiseLike<{ data: any[] | null; error: any }>,
): Promise<any[]> {
  const res = await primary();
  if (!res.error) return res.data || [];
  if (isMissingColumnError(res.error)) {
    const fb = await fallback();
    if (!fb.error) return fb.data || [];
    throw fb.error;
  }
  throw res.error;
}

async function fetchUserSummaryRaw(
  userClient: SupabaseClient,
  ownerId: string,
): Promise<RawMuseSummaryPayload> {
  const [
    dealsData,
    leadsCountRes,
    customersCountRes,
    invoicesRes,
    tasksRes,
    aiApprovalsRes,
    museQueueRes,
    lineMsgRes,
    lineFriendsRes,
    emailUnreadData,
    formsData,
    dismissedRes,
  ] = await Promise.all([
    runSchemaResilientList(
      () => userClient.from('deals').select('id,proposal_plan_name,total_amount,proposal_status,status'),
      () => userClient.from('deals').select('*'),
    ),
    userClient.from('leads').select('id', { count: 'exact', head: true }),
    userClient.from('customers').select('id', { count: 'exact', head: true }),
    userClient
      .from('customer_invoices')
      .select('id,legacy_id,status,amount,tax_amount,issue_date,due_date,paid_at')
      .eq('owner_id', ownerId),
    userClient.from('mst_ai_tasks').select('id,title,status,priority,due_date').eq('user_id', ownerId),
    userClient.from('mst_ai_approvals').select('id,status').eq('user_id', ownerId),
    userClient.from('muse_approval_queue').select('id,status,action_type').eq('owner_id', ownerId),
    userClient
      .from('line_inbox_messages')
      .select('id,line_event_id,direction,line_user_id,body,status,received_at')
      .eq('owner_id', ownerId)
      .order('received_at', { ascending: false })
      .limit(400),
    userClient.from('line_friends').select('line_user_id,display_name'),
    (async () => {
      const res = await userClient
        .from('email_inbox_messages')
        .select('id,from_email,subject,received_at,is_read')
        .eq('owner_id', ownerId)
        .eq('is_read', false)
        .order('received_at', { ascending: false })
        .limit(200);
      if (res.error && isMissingColumnError(res.error)) return [];
      if (res.error) throw res.error;
      return res.data || [];
    })(),
    runSchemaResilientList(
      () =>
        userClient
          .from('diagnosis_submissions')
          .select('id,respondent_name,respondent_email,respondent_company_name,submitted_at,diagnosis_forms(name)')
          .eq('status', 'received')
          .order('submitted_at', { ascending: true })
          .limit(200),
      () =>
        userClient
          .from('diagnosis_submissions')
          .select('id,respondent_name,respondent_email,submitted_at,diagnosis_forms(name)')
          .eq('status', 'received')
          .order('submitted_at', { ascending: true })
          .limit(200),
    ),
    userClient
      .from('automation_controls')
      .select('reason')
      .eq('id', `line_awaiting_dismissed_${ownerId}`)
      .maybeSingle(),
  ]);

  const formsReceived = formsData.map((s: any) => ({
    ...s,
    form_name: Array.isArray(s.diagnosis_forms) ? s.diagnosis_forms[0]?.name : s.diagnosis_forms?.name || null,
  }));

  return {
    deals: dealsData,
    leads_count: Number(leadsCountRes.count || 0),
    customers_count: Number(customersCountRes.count || 0),
    invoices: invoicesRes.data || [],
    tasks: tasksRes.data || [],
    ai_approvals: aiApprovalsRes.data || [],
    muse_queue: museQueueRes.data || [],
    line_messages: lineMsgRes.data || [],
    line_friends: lineFriendsRes.data || [],
    line_dismissed_raw: dismissedRes.data?.reason || null,
    email_unread: emailUnreadData,
    forms_received: formsReceived,
  };
}

async function fetchUserInboxRaw(
  userClient: SupabaseClient,
  ownerId: string,
  limit: number,
): Promise<RawMuseInboxPayload> {
  const [lineMsgRes, lineFriendsRes, emailUnreadData, formsData, dismissedRes] = await Promise.all([
    userClient
      .from('line_inbox_messages')
      .select('id,line_event_id,direction,contact_id,line_user_id,body,status,received_at')
      .eq('owner_id', ownerId)
      .order('received_at', { ascending: false })
      .limit(400),
    userClient.from('line_friends').select('line_user_id,display_name,contact_id,status,consent_status'),
    runSchemaResilientList(
      () =>
        userClient
          .from('email_inbox_messages')
          .select(
            'id,from_email,to_emails,subject,text_body,html_body,received_at,is_read,triage_category,triage_status,triage_note',
          )
          .eq('owner_id', ownerId)
          .eq('is_read', false)
          .order('received_at', { ascending: true })
          .limit(limit),
      async () => {
        const fb = await userClient
          .from('email_inbox_messages')
          .select('id,from_email,to_emails,subject,text_body,html_body,received_at,is_read')
          .eq('owner_id', ownerId)
          .eq('is_read', false)
          .order('received_at', { ascending: true })
          .limit(limit);
        if (fb.error && isMissingColumnError(fb.error)) return { data: [], error: null };
        return fb;
      },
    ),
    runSchemaResilientList(
      () =>
        userClient
          .from('diagnosis_submissions')
          .select(
            'id,form_id,contact_id,company_id,lead_id,respondent_name,respondent_email,respondent_company_name,answers,submitted_at,status,reviewer_memo,diagnosis_forms(name,form_type)',
          )
          .eq('status', 'received')
          .order('submitted_at', { ascending: true })
          .limit(limit),
      () =>
        userClient
          .from('diagnosis_submissions')
          .select('*,diagnosis_forms(name)')
          .eq('status', 'received')
          .order('submitted_at', { ascending: true })
          .limit(limit),
    ),
    userClient
      .from('automation_controls')
      .select('reason')
      .eq('id', `line_awaiting_dismissed_${ownerId}`)
      .maybeSingle(),
  ]);

  const formsReceived = formsData.map((s: any) => ({
    ...s,
    form_name: Array.isArray(s.diagnosis_forms) ? s.diagnosis_forms[0]?.name : s.diagnosis_forms?.name || null,
    form_type: Array.isArray(s.diagnosis_forms)
      ? s.diagnosis_forms[0]?.form_type
      : s.diagnosis_forms?.form_type || null,
  }));

  return {
    line_messages: lineMsgRes.data || [],
    line_friends: lineFriendsRes.data || [],
    line_dismissed_raw: dismissedRes.data?.reason || null,
    email_unread: emailUnreadData,
    forms_received: formsReceived,
  };
}

async function fetchUserSalesRaw(
  userClient: SupabaseClient,
  ownerId: string,
  limit: number,
): Promise<RawMuseSalesPayload> {
  const [leadsData, prospectsData, dealsData, companiesData, contactsData, outboxRes, jobsRes] = await Promise.all([
    runSchemaResilientList(
      () =>
        userClient
          .from('leads')
          .select(
            'id,company_id,contact_id,line_user_id,source,service_type,inquiry_type,status,priority_channel,meeting_date,next_action_at,created_at,updated_at',
          )
          .order('created_at', { ascending: false })
          .limit(limit),
      () => userClient.from('leads').select('*').order('created_at', { ascending: false }).limit(limit),
    ),
    runSchemaResilientList(
      () =>
        userClient
          .from('prospects')
          .select(
            'id,company_id,source,approach_method,status,email,opted_out,contact_person,target_flag,last_contacted_at,ai_reason,created_at,updated_at',
          )
          .order('created_at', { ascending: false })
          .limit(limit),
      () => userClient.from('prospects').select('*').order('created_at', { ascending: false }).limit(limit),
    ),
    runSchemaResilientList(
      () =>
        userClient
          .from('deals')
          .select(
            'id,company_id,lead_id,product_id,proposal_plan_name,total_amount,proposal_status,status,proposal_date,meeting_date,next_followup_at,memo,created_at,updated_at',
          )
          .order('created_at', { ascending: false })
          .limit(limit),
      () => userClient.from('deals').select('*').order('created_at', { ascending: false }).limit(limit),
    ),
    runSchemaResilientList(
      () => userClient.from('companies').select('id,company_name,industry,status'),
      () => userClient.from('companies').select('id,company_name,industry'),
    ),
    runSchemaResilientList(
      () => userClient.from('contacts').select('id,company_id,full_name,email,line_user_id,email_consent_status,source'),
      () => userClient.from('contacts').select('id,company_id,full_name,email,line_user_id,source'),
    ),
    userClient
      .from('communication_outbox')
      .select('id,recipient_contact_id,channel,source_type,recipient_address,subject,status,sent_at,created_at')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false })
      .limit(200),
    userClient
      .from('marketing_automation_jobs')
      .select('id,scenario_id,contact_id,channel,subject,status,due_at,created_at,updated_at')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  return {
    leads: leadsData,
    prospects: prospectsData,
    deals: dealsData,
    companies: companiesData,
    contacts: contactsData,
    outbox_history: outboxRes.data || [],
    automation_jobs: jobsRes.data || [],
  };
}

async function fetchUserDocumentsRaw(
  userClient: SupabaseClient,
  ownerId: string,
  limit: number,
): Promise<RawMuseDocumentsPayload> {
  const [docsRes, companiesData, contactsData, dealsData, outboxRes] = await Promise.all([
    userClient
      .from('customer_documents')
      .select('id,title,document_type,status,body_html,company_id,contact_id,lead_id,deal_id,diagnosis_id,created_at,updated_at')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false })
      .limit(limit),
    runSchemaResilientList(
      () => userClient.from('companies').select('id,company_name').limit(1000),
      () => userClient.from('companies').select('id,company_name'),
    ),
    runSchemaResilientList(
      () => userClient.from('contacts').select('id,company_id,full_name,email,line_user_id').limit(2000),
      () => userClient.from('contacts').select('id,company_id,full_name,email,line_user_id'),
    ),
    runSchemaResilientList(
      () => userClient.from('deals').select('id,proposal_plan_name,total_amount,proposal_status,status').limit(500),
      () => userClient.from('deals').select('id,proposal_plan_name,total_amount,proposal_status'),
    ),
    userClient
      .from('communication_outbox')
      .select('id,document_id,channel,status,recipient_address,subject,sent_at,created_at,error_message')
      .eq('owner_id', ownerId)
      .not('document_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  if (docsRes.error) {
    throw docsRes.error;
  }

  return {
    documents: docsRes.data || [],
    companies: companiesData,
    contacts: contactsData,
    deals: dealsData,
    outbox_history: outboxRes.data || [],
  };
}

async function fetchUserDocumentDetailRaw(
  userClient: SupabaseClient,
  ownerId: string,
  docId: string,
): Promise<RawMuseDocumentDetailPayload | null> {
  const { data: doc, error } = await userClient
    .from('customer_documents')
    .select('id,title,document_type,status,body_html,company_id,contact_id,lead_id,deal_id,diagnosis_id,created_at,updated_at')
    .eq('id', docId)
    .eq('owner_id', ownerId)
    .maybeSingle();
  if (error) throw error;
  if (!doc) return null;

  const [compRes, contactRes, dealRes, outboxRes] = await Promise.all([
    doc.company_id
      ? userClient.from('companies').select('id,company_name').eq('id', doc.company_id).maybeSingle()
      : Promise.resolve({ data: null }),
    doc.contact_id
      ? userClient.from('contacts').select('id,company_id,full_name,email,line_user_id').eq('id', doc.contact_id).maybeSingle()
      : Promise.resolve({ data: null }),
    doc.deal_id
      ? userClient.from('deals').select('id,proposal_plan_name,total_amount,proposal_status,status').eq('id', doc.deal_id).maybeSingle()
      : Promise.resolve({ data: null }),
    userClient
      .from('communication_outbox')
      .select('id,document_id,channel,status,recipient_address,subject,sent_at,created_at,error_message')
      .eq('owner_id', ownerId)
      .eq('document_id', doc.id)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  return {
    document: doc,
    company: (compRes as any)?.data || null,
    contact: (contactRes as any)?.data || null,
    deal: (dealRes as any)?.data || null,
    outbox_history: outboxRes.data || [],
  };
}

async function fetchUserOperationsRaw(
  userClient: SupabaseClient,
  ownerId: string,
  limit: number,
): Promise<RawMuseOperationsPayload> {
  const [contractsRes, invoicesRes, engagementsRes, meetingsRes, customersRes, companiesData, contactsData] =
    await Promise.all([
      userClient
        .from('customer_contracts')
        .select('*')
        .eq('owner_id', ownerId)
        .order('updated_at', { ascending: false })
        .limit(limit),
      userClient
        .from('customer_invoices')
        .select('*')
        .eq('owner_id', ownerId)
        .order('updated_at', { ascending: false })
        .limit(limit),
      userClient
        .from('customer_service_engagements')
        .select('*')
        .eq('owner_id', ownerId)
        .order('updated_at', { ascending: false })
        .limit(limit),
      userClient
        .from('customer_service_meetings')
        .select('*')
        .eq('owner_id', ownerId)
        .order('occurred_at', { ascending: false })
        .limit(limit),
      userClient
        .from('customers')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit),
      runSchemaResilientList(
        () => userClient.from('companies').select('id,company_name').limit(1000),
        () => userClient.from('companies').select('id,company_name'),
      ),
      runSchemaResilientList(
        () => userClient.from('contacts').select('id,company_id,full_name,email').limit(2000),
        () => userClient.from('contacts').select('id,company_id,full_name,email'),
      ),
    ]);

  return {
    contracts: contractsRes.data || [],
    invoices: invoicesRes.data || [],
    engagements: engagementsRes.data || [],
    meetings: meetingsRes.data || [],
    customers: customersRes.data || [],
    companies: companiesData,
    contacts: contactsData,
  };
}

async function fetchUserTasksRaw(
  userClient: SupabaseClient,
  ownerId: string,
  limit: number,
): Promise<RawMuseTasksPayload> {
  const [tasksRes, projectsRes] = await Promise.all([
    userClient
      .from('mst_ai_tasks')
      .select('id,project_id,title,status,priority,due_date,related_record,created_at,updated_at,payload')
      .eq('user_id', ownerId)
      .order('updated_at', { ascending: false })
      .limit(limit),
    userClient
      .from('mst_ai_projects')
      .select('id,name,status,priority,due_date,payload')
      .eq('user_id', ownerId)
      .order('updated_at', { ascending: false })
      .limit(200),
  ]);

  if (tasksRes.error) throw tasksRes.error;
  return {
    tasks: tasksRes.data || [],
    projects: projectsRes.data || [],
  };
}

async function fetchUserOutreachTemplatesRaw(userClient: SupabaseClient, ownerId: string) {
  const [scenariosRes, formsRes] = await Promise.all([
    userClient
      .from('marketing_automation_scenarios')
      .select('scenario_id,config,updated_at')
      .eq('owner_id', ownerId),
    userClient
      .from('diagnosis_forms')
      .select('id,name,public_slug,form_type')
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  return {
    scenarios: scenariosRes.data || [],
    forms: formsRes.data || [],
  };
}

async function sendSingleResendEmail(params: {
  to: string;
  subject: string;
  bodyText: string;
  contactId?: string | null;
  isTransactional?: boolean;
  emailSettings?: { sender_name?: string; sender_email?: string; reply_to_email?: string } | null;
  createEmailUnsubscribeUrl?: (contactId: string) => string;
  embeddedHtmlSection?: string;
  attachments?: Array<{ filename: string; content: string; content_type?: string }>;
}): Promise<{
  providerMessageId: string;
  sentBodyText: string;
  senderName: string;
  senderEmail: string;
  replyToEmail: string;
}> {
  const emailKey = String(process.env.RESEND_API_KEY || '').trim();
  const configuredFrom = String(process.env.RESEND_FROM_EMAIL || '').trim();
  if (!emailKey || !configuredFrom) {
    throw new Error('メール送信設定（RESEND_API_KEY / RESEND_FROM_EMAIL）が未設定のため送信できません。');
  }
  if (!EMAIL_RE.test(params.to)) {
    throw new Error(`宛先メールアドレスの形式が不正です (${params.to})`);
  }

  const configuredAddress = configuredFrom.match(/<([^<>]+)>/)?.[1] || configuredFrom;
  const configuredDomain = configuredAddress.split('@').pop()?.toLowerCase() || '';
  const fromEmail = String(params.emailSettings?.sender_email || configuredAddress || 'contact@mstcorp.info').trim();
  const replyTo =
    typeof params.emailSettings?.reply_to_email === 'string' && params.emailSettings.reply_to_email.trim()
      ? params.emailSettings.reply_to_email.trim()
      : fromEmail;
  const fromName = String(params.emailSettings?.sender_name || '有限会社MST｜経営・業務改善支援').trim();

  const resolvedFrom =
    configuredDomain && fromEmail.split('@').pop()?.toLowerCase() === configuredDomain
      ? fromEmail
      : configuredAddress;
  const emailFrom = `${fromName.replace(/"/g, '')} <${resolvedFrom}>`;

  let unsubscribeUrl = '';
  if (!params.isTransactional && params.contactId && params.createEmailUnsubscribeUrl) {
    try {
      unsubscribeUrl = params.createEmailUnsubscribeUrl(params.contactId);
    } catch {
      unsubscribeUrl = '';
    }
  }

  const payloadContent = prepareEmailPayloadContent(params.bodyText, {
    senderEmail: resolvedFrom,
    unsubscribeUrl,
    logoUrl: process.env.EMAIL_SIGNATURE_LOGO_URL,
    embeddedHtmlSection: params.embeddedHtmlSection,
  });

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${emailKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: emailFrom,
      to: [params.to],
      subject: params.subject,
      text: payloadContent.text,
      html: payloadContent.html,
      ...(params.attachments && params.attachments.length > 0 ? { attachments: params.attachments } : {}),
      ...(unsubscribeUrl
        ? {
            headers: {
              'List-Unsubscribe': `<${unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }
        : {}),
      ...(replyTo && EMAIL_RE.test(replyTo) ? { reply_to: replyTo } : {}),
    }),
  });

  const json = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!response.ok || !json.id) {
    throw new Error(json.message || 'メール配信サービス（Resend）が送信を拒否しました。');
  }
  return {
    providerMessageId: json.id,
    sentBodyText: payloadContent.text,
    senderName: fromName.replace(/"/g, ''),
    senderEmail: resolvedFrom,
    replyToEmail: replyTo && EMAIL_RE.test(replyTo) ? replyTo : resolvedFrom,
  };
}

interface MuseRecordSendArtifactsArgs {
  p_key_hash: string | null;
  p_channel: string;
  p_contact_id: string | null;
  p_company_id: string | null;
  p_recipient_address: string;
  p_subject: string;
  p_body_text: string;
  p_source_type: string;
  p_provider_message_id: string;
  p_prospect_id: string | null;
  p_sender_name?: string | null;
  p_sender_email?: string | null;
  p_reply_to_email?: string | null;
  p_document_id?: string | null;
}

function isRpcNotFoundError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '').trim();
  return code === 'PGRST202' || msg.includes('Could not find the function');
}

function isRpcAmbiguousError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '').trim();
  return code === 'PGRST203' || msg.includes('Could not choose the best candidate function');
}

async function recordMuseSendArtifactsViaUserClient(
  userClient: SupabaseClient,
  ownerId: string,
  args: MuseRecordSendArtifactsArgs,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const baseRow: Record<string, any> = {
    owner_id: ownerId,
    recipient_contact_id: args.p_contact_id,
    channel: args.p_channel,
    source_type: args.p_source_type || 'muse_approved_send',
    recipient_address: args.p_recipient_address,
    subject: args.p_subject,
    body_text: args.p_body_text,
    status: 'sent',
    provider_message_id: args.p_provider_message_id,
    sent_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };
  const optionalCols: Record<string, any> = {
    document_id: args.p_document_id ?? null,
    sender_name: args.p_sender_name ? String(args.p_sender_name).trim() || null : null,
    sender_email: args.p_sender_email ? String(args.p_sender_email).trim() || null : null,
    reply_to_email: args.p_reply_to_email ? String(args.p_reply_to_email).trim() || null : null,
    consent_basis: 'ユーザー承認済みMuse送信',
    consent_confirmed_at: nowIso,
  };

  let rowToInsert: Record<string, any> = { ...baseRow, ...optionalCols };
  let insertErr: any = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const { error } = await userClient.from('communication_outbox').insert(rowToInsert);
    if (!error) {
      insertErr = null;
      break;
    }
    insertErr = error;
    if (!isMissingColumnError(error)) break;
    const msg = String(error.message || '');
    const missingKey = Object.keys(optionalCols).find((k) => msg.includes(k));
    if (missingKey && missingKey in rowToInsert) {
      const next = { ...rowToInsert };
      delete next[missingKey];
      rowToInsert = next;
    } else if (Object.keys(rowToInsert).some((k) => k in optionalCols)) {
      rowToInsert = { ...baseRow };
    } else {
      break;
    }
  }
  if (insertErr) throw insertErr;

  if (args.p_channel === 'line' && args.p_recipient_address) {
    const lineEventId = `muse-${args.p_provider_message_id || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;
    const { error: lineErr } = await userClient.from('line_inbox_messages').upsert(
      {
        owner_id: ownerId,
        line_event_id: lineEventId,
        direction: 'outbound',
        contact_id: args.p_contact_id,
        line_user_id: args.p_recipient_address,
        message_type: 'text',
        body: args.p_body_text,
        status: 'sent',
        received_at: nowIso,
      },
      { onConflict: 'owner_id,line_event_id,direction', ignoreDuplicates: true },
    );
    if (lineErr) throw lineErr;
  }

  if (args.p_prospect_id && String(args.p_prospect_id).trim()) {
    const pid = String(args.p_prospect_id).trim();
    const { data: prospectRow } = await userClient
      .from('prospects')
      .select('status')
      .eq('id', pid)
      .eq('owner_id', ownerId)
      .maybeSingle();
    const curStatus = String(prospectRow?.status || '');
    const nextStatus = ['', '新規', '未アプローチ'].includes(curStatus) ? 'アプローチ済' : curStatus;
    await userClient
      .from('prospects')
      .update({
        last_contacted_at: nowIso,
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq('id', pid)
      .eq('owner_id', ownerId);
  }
}

async function recordMuseSendArtifacts(
  client: any,
  args: MuseRecordSendArtifactsArgs,
  userCtx?: { ownerId: string; userClient: SupabaseClient },
): Promise<void> {
  // Always include all 14 named parameters first so PostgREST/PostgreSQL
  // unambiguously selects the 14-arg signature even if an older 10-arg overload lingers.
  const full14Args = {
    p_key_hash: args.p_key_hash,
    p_channel: args.p_channel,
    p_contact_id: args.p_contact_id,
    p_company_id: args.p_company_id,
    p_recipient_address: args.p_recipient_address,
    p_subject: args.p_subject,
    p_body_text: args.p_body_text,
    p_source_type: args.p_source_type,
    p_provider_message_id: args.p_provider_message_id,
    p_prospect_id: args.p_prospect_id,
    p_sender_name: args.p_sender_name ?? null,
    p_sender_email: args.p_sender_email ?? null,
    p_reply_to_email: args.p_reply_to_email ?? null,
    p_document_id: args.p_document_id ?? null,
  };

  let lastErr: any = null;
  const { error } = await client.rpc('muse_api_record_send_artifacts', full14Args);
  if (!error) return;
  lastErr = error;

  if (isRpcNotFoundError(lastErr)) {
    const { p_document_id: _di, ...args13 } = full14Args;
    const { error: err13 } = await client.rpc('muse_api_record_send_artifacts', args13);
    if (!err13) return;
    lastErr = err13;

    if (isRpcNotFoundError(lastErr)) {
      const {
        p_sender_name: _sn,
        p_sender_email: _se,
        p_reply_to_email: _rt,
        ...legacy10Args
      } = args13;
      const { error: err10 } = await client.rpc('muse_api_record_send_artifacts', legacy10Args);
      if (!err10) return;
      lastErr = err10;
    }
  }

  const lastMsg = String(lastErr?.message || '');
  const isSchemaOrOverloadIssue =
    isRpcAmbiguousError(lastErr) ||
    isMissingColumnError(lastErr) ||
    lastMsg.includes('sender_name') ||
    lastMsg.includes('sender_email') ||
    lastMsg.includes('reply_to_email') ||
    lastMsg.includes('document_id');

  if (isSchemaOrOverloadIssue && userCtx) {
    await recordMuseSendArtifactsViaUserClient(userCtx.userClient, userCtx.ownerId, args);
    return;
  }

  if (
    !isRpcAmbiguousError(lastErr) &&
    (lastMsg.includes('sender_name') || lastMsg.includes('document_id'))
  ) {
    const {
      p_sender_name: _sn,
      p_sender_email: _se,
      p_reply_to_email: _rt,
      p_document_id: _di,
      ...legacy10Args
    } = full14Args;
    const { error: fallbackErr } = await client.rpc('muse_api_record_send_artifacts', legacy10Args);
    if (!fallbackErr) return;
    if (isRpcAmbiguousError(fallbackErr) && userCtx) {
      await recordMuseSendArtifactsViaUserClient(userCtx.userClient, userCtx.ownerId, args);
      return;
    }
    throw fallbackErr;
  }

  throw lastErr;
}

async function sendSingleLinePush(params: {
  lineUserId: string;
  bodyText: string;
  retryKey: string;
}): Promise<{ providerMessageId: string }> {
  const token = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new Error('LINE送信トークン（LINE_CHANNEL_ACCESS_TOKEN）が未設定のため送信できません。');
  }
  if (!params.lineUserId) {
    throw new Error('送信先のLINEユーザーIDが指定されていません。');
  }
  if (params.bodyText.length > 5000) {
    throw new Error('LINEメッセージは5000文字以内にしてください。');
  }
  const unresolvedMatch = params.bodyText.match(
    /\{\{\s*[a-z_]+\s*\}\}|\{(?:お名前|氏名|宛名|会社名|企業名|法人名|面談予約URL|予約URL|日程調整URL|案内URL|リンクURL|診断URL|フォームURL|資料URL|配布資料URL|書類URL|レポートURL|共有URL|ビデオツール名|[a-z_]+)\}/
  );
  if (unresolvedMatch) {
    throw new Error(`未解決の差し込み項目「${unresolvedMatch[0]}」が残っているためLINE送信できません。`);
  }

  const response = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Line-Retry-Key': params.retryKey,
    },
    body: JSON.stringify({
      to: params.lineUserId,
      messages: [{ type: 'text', text: params.bodyText }],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(detail || 'LINE Messaging APIが送信を拒否しました。');
  }
  return { providerMessageId: params.retryKey };
}

export function createMuseApiRouter(deps: MuseRouterDeps = {}) {
  const router = express.Router();

  // ===========================================================================
  // 0. APIキー管理（OSログインユーザー専用・読み取り用 / 書き込み用の分離・失効・再発行）
  // ===========================================================================
  router.get('/api/muse/keys', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const { data, error } = await auth.userClient
      .from('muse_api_keys')
      .select('id,name,scope,key_prefix,created_at,last_used_at,revoked_at,replaced_by_id')
      .eq('owner_id', auth.user.id)
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: formatMuseDbError(error, 'APIキー一覧を取得できませんでした。') });
    return res.json({ keys: data || [] });
  });

  router.post('/api/muse/keys', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const rawScope = String(req.body?.scope || '').trim();
    if (rawScope !== 'read' && rawScope !== 'write') {
      return res.status(400).json({ error: "scope には 'read' または 'write' を指定してください。" });
    }
    const scope: MuseKeyScope = rawScope;
    const name = String(req.body?.name || '').trim() || (scope === 'read' ? 'Muse 読み取り専用キー' : 'Muse 書き込み実行キー');
    if (name.length > 80) {
      return res.status(400).json({ error: 'キー名は80文字以内にしてください。' });
    }

    const generated = generateMuseApiKey(scope);
    const { data, error } = await auth.userClient
      .from('muse_api_keys')
      .insert({
        owner_id: auth.user.id,
        name,
        scope: generated.scope,
        key_prefix: generated.keyPrefix,
        key_hash: generated.keyHash,
      })
      .select('id,name,scope,key_prefix,created_at,last_used_at,revoked_at,replaced_by_id')
      .single();

    if (error || !data) {
      return res.status(500).json({ error: formatMuseDbError(error, 'APIキーを発行できませんでした。') });
    }

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: 'api_key',
      operation: 'key_issued',
      target_summary: `${data.name} (${data.scope})`,
      details: { keyId: data.id, scope: data.scope, keyPrefix: data.key_prefix },
    });

    return res.status(201).json({
      key: data,
      rawKey: generated.rawKey,
    });
  });

  router.post('/api/muse/keys/:id/revoke', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const keyId = String(req.params.id || '').trim();
    if (!UUID_RE.test(keyId)) {
      return res.status(400).json({ error: 'APIキーIDが不正です。' });
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await auth.userClient
      .from('muse_api_keys')
      .update({ revoked_at: nowIso })
      .eq('id', keyId)
      .eq('owner_id', auth.user.id)
      .is('revoked_at', null)
      .select('id,name,scope,key_prefix,created_at,last_used_at,revoked_at,replaced_by_id')
      .maybeSingle();

    if (error) return res.status(500).json({ error: formatMuseDbError(error, 'APIキーの失効に失敗しました。') });
    if (!data) return res.status(404).json({ error: '有効なAPIキーが見つかりません。' });

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: 'api_key',
      operation: 'key_revoked',
      target_summary: `${data.name} (${data.scope})`,
      details: { keyId: data.id, scope: data.scope, keyPrefix: data.key_prefix },
    });

    return res.json({ key: data });
  });

  router.post('/api/muse/keys/:id/reissue', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const oldKeyId = String(req.params.id || '').trim();
    if (!UUID_RE.test(oldKeyId)) {
      return res.status(400).json({ error: 'APIキーIDが不正です。' });
    }

    const { data: existing, error: fetchErr } = await auth.userClient
      .from('muse_api_keys')
      .select('id,name,scope,key_prefix,revoked_at')
      .eq('id', oldKeyId)
      .eq('owner_id', auth.user.id)
      .maybeSingle();

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!existing) return res.status(404).json({ error: '対象のAPIキーが見つかりません。' });

    const scope: MuseKeyScope = existing.scope === 'write' ? 'write' : 'read';
    const generated = generateMuseApiKey(scope);
    const nextName = String(req.body?.name || existing.name || '').trim() || existing.name;

    const { data: created, error: createErr } = await auth.userClient
      .from('muse_api_keys')
      .insert({
        owner_id: auth.user.id,
        name: nextName,
        scope,
        key_prefix: generated.keyPrefix,
        key_hash: generated.keyHash,
      })
      .select('id,name,scope,key_prefix,created_at,last_used_at,revoked_at,replaced_by_id')
      .single();

    if (createErr || !created) {
      return res.status(500).json({ error: createErr?.message || '新しいAPIキーを作成できませんでした。' });
    }

    const nowIso = new Date().toISOString();
    await auth.userClient
      .from('muse_api_keys')
      .update({
        revoked_at: existing.revoked_at || nowIso,
        replaced_by_id: created.id,
      })
      .eq('id', oldKeyId)
      .eq('owner_id', auth.user.id);

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: 'api_key',
      operation: 'key_reissued',
      target_summary: `${created.name} (${scope})`,
      details: {
        previousKeyId: oldKeyId,
        previousKeyPrefix: existing.key_prefix,
        newKeyId: created.id,
        newKeyPrefix: created.key_prefix,
        scope,
      },
    });

    return res.status(201).json({
      key: created,
      rawKey: generated.rawKey,
      replacedKeyId: oldKeyId,
    });
  });

  router.delete('/api/muse/keys/:id', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const keyId = String(req.params.id || '').trim();
    if (!UUID_RE.test(keyId)) {
      return res.status(400).json({ error: 'APIキーIDが不正です。' });
    }

    const { data: existing, error: fetchErr } = await auth.userClient
      .from('muse_api_keys')
      .select('id,name,scope,key_prefix,revoked_at')
      .eq('id', keyId)
      .eq('owner_id', auth.user.id)
      .maybeSingle();

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!existing) return res.status(404).json({ error: '対象のAPIキーが見つかりません。' });
    if (!existing.revoked_at) {
      return res.status(409).json({ error: '有効なAPIキーは直接削除できません。先に失効させてから削除してください。' });
    }

    const { error: deleteErr } = await auth.userClient
      .from('muse_api_keys')
      .delete()
      .eq('id', keyId)
      .eq('owner_id', auth.user.id)
      .not('revoked_at', 'is', null);

    if (deleteErr) return res.status(500).json({ error: deleteErr.message });

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: 'api_key',
      operation: 'key_deleted',
      target_summary: `${existing.name} (${existing.scope})`,
      details: {
        keyId: existing.id,
        scope: existing.scope,
        keyPrefix: existing.key_prefix,
        revokedAt: existing.revoked_at,
      },
    });

    return res.json({ deletedId: keyId });
  });

  // ===========================================================================
  // 1. フェーズ1：読み取りエンドポイント（read専用キー または OSユーザーJWT）
  // ===========================================================================
  const handleGetSummary = async (req: Request, res: Response) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    try {
      let raw: RawMuseSummaryPayload;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_summary', {
          p_key_hash: auth.keyHash,
        });
        if (error) return handleMuseError(res, error, 'サマリーの取得に失敗しました。');
        raw = (data || {}) as RawMuseSummaryPayload;
      } else {
        raw = await fetchUserSummaryRaw(auth.userClient, auth.user.id);
      }

      const summary = buildSummaryFromRaw(raw);
      return res.json(summary);
    } catch (err) {
      return handleMuseError(res, err, 'サマリーの取得に失敗しました。');
    }
  };

  router.get('/api/claude/summary', handleGetSummary);
  router.get('/api/muse/summary', handleGetSummary);

  router.get('/api/muse/inbox', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const channelParam = String(req.query?.channel || 'all').toLowerCase();
    const channel: 'all' | 'line' | 'email' | 'forms' =
      channelParam === 'line' || channelParam === 'email' || channelParam === 'forms' ? channelParam : 'all';
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 50) || 50, 200));

    try {
      let raw: RawMuseInboxPayload;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_inbox', {
          p_key_hash: auth.keyHash,
          p_limit: limit,
        });
        if (error) return handleMuseError(res, error, '受信トレイの取得に失敗しました。');
        raw = (data || {}) as RawMuseInboxPayload;
      } else {
        raw = await fetchUserInboxRaw(auth.userClient, auth.user.id, limit);
      }

      const result = buildInboxItemsFromRaw(raw, { channel, limit });
      return res.json(result);
    } catch (err) {
      return handleMuseError(res, err, '受信トレイの取得に失敗しました。');
    }
  });

  const handleGetInboxThread = async (req: Request, res: Response) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const channel = String(req.params.channel || req.query?.channel || '').trim().toLowerCase();
    const threadId = String(req.params.threadId || req.query?.threadId || '').trim();
    if (!channel || !threadId) {
      return res.status(400).json({ error: 'channel と threadId を指定してください。' });
    }
    if (!['line', 'email', 'forms'].includes(channel)) {
      return res.status(400).json({ error: "channel は 'line', 'email', 'forms' のいずれかを指定してください。" });
    }

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_inbox_thread', {
          p_key_hash: auth.keyHash,
          p_channel: channel,
          p_thread_id: threadId,
        });
        if (error) return handleMuseError(res, error, 'スレッド履歴の取得に失敗しました。');
        return res.json(data);
      }

      if (channel === 'line') {
        const [friendRes, contactRes, msgsRes] = await Promise.all([
          auth.userClient
            .from('line_friends')
            .select('line_user_id,display_name,contact_id,status,consent_status')
            .eq('line_user_id', threadId)
            .maybeSingle(),
          auth.userClient
            .from('contacts')
            .select('id,full_name,email,company_id')
            .eq('line_user_id', threadId)
            .maybeSingle(),
          auth.userClient
            .from('line_inbox_messages')
            .select('id,line_event_id,direction,message_type,body,status,received_at')
            .eq('owner_id', auth.user.id)
            .eq('line_user_id', threadId)
            .order('received_at', { ascending: true })
            .limit(100),
        ]);
        return res.json({
          channel: 'line',
          thread_id: threadId,
          friend: friendRes.data || null,
          contact: contactRes.data || null,
          messages: msgsRes.data || [],
        });
      }

      if (channel === 'email') {
        let fromEmail = threadId;
        let anchor: any = null;
        if (UUID_RE.test(threadId)) {
          let { data, error } = await auth.userClient
            .from('email_inbox_messages')
            .select('id,from_email,to_emails,subject,text_body,html_body,received_at,is_read')
            .eq('id', threadId)
            .maybeSingle();
          if (error && isMissingColumnError(error)) {
            const fb = await auth.userClient
              .from('email_inbox_messages')
              .select('id,from_email,to_emails,subject,text_body,html_body,received_at')
              .eq('id', threadId)
              .maybeSingle();
            data = fb.data as any;
          }
          if (data) {
            anchor = data;
            fromEmail = String(data.from_email || '');
          }
        }
        const [inboundList, outboundRes, contactRes] = await Promise.all([
          fromEmail
            ? runSchemaResilientList(
                () =>
                  auth.userClient
                    .from('email_inbox_messages')
                    .select('id,from_email,subject,text_body,html_body,is_read,received_at')
                    .ilike('from_email', fromEmail)
                    .order('received_at', { ascending: true }),
                () =>
                  auth.userClient
                    .from('email_inbox_messages')
                    .select('id,from_email,subject,text_body,html_body,received_at')
                    .ilike('from_email', fromEmail)
                    .order('received_at', { ascending: true }),
              )
            : Promise.resolve([]),
          fromEmail
            ? auth.userClient
                .from('communication_outbox')
                .select('id,recipient_address,subject,body_text,status,sent_at,created_at')
                .eq('owner_id', auth.user.id)
                .eq('channel', 'email')
                .ilike('recipient_address', fromEmail)
            : Promise.resolve({ data: [] }),
          fromEmail
            ? auth.userClient
                .from('contacts')
                .select('id,full_name,email,company_id')
                .ilike('email', fromEmail)
                .maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        const messages = [
          ...inboundList.map((em: any) => ({
            id: em.id,
            direction: 'inbound',
            sender: em.from_email,
            subject: em.subject,
            body: em.text_body || em.html_body || '',
            is_read: em.is_read ?? null,
            timestamp: em.received_at,
          })),
          ...(outboundRes.data || []).map((ob: any) => ({
            id: ob.id,
            direction: 'outbound',
            sender: 'MST経営OS',
            recipient: ob.recipient_address,
            subject: ob.subject,
            body: ob.body_text,
            status: ob.status,
            timestamp: ob.sent_at || ob.created_at,
          })),
        ].sort((a, b) => Date.parse(String(a.timestamp || '')) - Date.parse(String(b.timestamp || '')));

        return res.json({
          channel: 'email',
          thread_id: threadId,
          anchor,
          contact: contactRes.data || null,
          messages,
        });
      }

      const { data: sub } = await auth.userClient
        .from('diagnosis_submissions')
        .select(
          'id,form_id,contact_id,company_id,lead_id,respondent_name,respondent_email,respondent_company_name,answers,submitted_at,status,reviewer_memo,diagnosis_forms(name,form_type)',
        )
        .eq('id', threadId)
        .maybeSingle();

      if (!sub) {
        return res.json({ channel: 'forms', thread_id: threadId, messages: [] });
      }

      const outboxQuery = sub.contact_id
        ? auth.userClient
            .from('communication_outbox')
            .select('id,channel,subject,body_text,status,sent_at,created_at')
            .eq('owner_id', auth.user.id)
            .eq('recipient_contact_id', sub.contact_id)
        : sub.respondent_email
          ? auth.userClient
              .from('communication_outbox')
              .select('id,channel,subject,body_text,status,sent_at,created_at')
              .eq('owner_id', auth.user.id)
              .ilike('recipient_address', sub.respondent_email)
          : null;

      const outboxRes = outboxQuery ? await outboxQuery : { data: [] };
      const formName = Array.isArray((sub as any).diagnosis_forms)
        ? (sub as any).diagnosis_forms[0]?.name
        : (sub as any).diagnosis_forms?.name;

      const messages = [
        {
          id: sub.id,
          direction: 'inbound',
          sender: sub.respondent_name || sub.respondent_email || 'フォーム回答者',
          subject: formName || 'フォーム回答',
          answers: sub.answers,
          status: sub.status,
          timestamp: sub.submitted_at,
        },
        ...(outboxRes.data || []).map((ob: any) => ({
          id: ob.id,
          direction: 'outbound',
          sender: 'MST経営OS',
          channel: ob.channel,
          subject: ob.subject,
          body: ob.body_text,
          status: ob.status,
          timestamp: ob.sent_at || ob.created_at,
        })),
      ].sort((a, b) => Date.parse(String(a.timestamp || '')) - Date.parse(String(b.timestamp || '')));

      return res.json({
        channel: 'forms',
        thread_id: threadId,
        submission: sub,
        messages,
      });
    } catch (err) {
      return handleMuseError(res, err, 'スレッド履歴の取得に失敗しました。');
    }
  };

  router.get('/api/muse/inbox/threads/:channel/:threadId', handleGetInboxThread);
  router.get('/api/muse/inbox/thread', handleGetInboxThread);

  const loadSalesPayload = async (auth: ReadAuthContext, limit: number) => {
    let raw: RawMuseSalesPayload;
    if (auth.mode === 'muse_key') {
      const { data, error } = await auth.anonClient.rpc('muse_api_get_sales_data', {
        p_key_hash: auth.keyHash,
        p_limit: limit,
      });
      if (error) throw error;
      raw = (data || {}) as RawMuseSalesPayload;
    } else {
      raw = await fetchUserSalesRaw(auth.userClient, auth.user.id, limit);
    }
    return buildSalesDataFromRaw(raw);
  };

  router.get('/api/muse/sales/leads', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));
    const statusFilter = String(req.query?.status || '').trim();
    const sourceFilter = String(req.query?.source || '').trim();
    const q = String(req.query?.q || '').trim().toLowerCase();

    try {
      const sales = await loadSalesPayload(auth, limit);
      const leads = sales.leads.filter((item) => {
        if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (sourceFilter && sourceFilter !== 'all' && item.source !== sourceFilter) return false;
        if (
          q &&
          ![item.companyName, item.contactName, item.source, item.status]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      });
      return res.json({ total: leads.length, leads });
    } catch (err) {
      return handleMuseError(res, err, 'リード一覧の取得に失敗しました。');
    }
  });

  router.get('/api/muse/sales/prospects', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));
    const statusFilter = String(req.query?.status || '').trim();
    const q = String(req.query?.q || '').trim().toLowerCase();

    try {
      const sales = await loadSalesPayload(auth, limit);
      const prospects = sales.prospects.filter((item) => {
        if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (
          q &&
          ![item.companyName, item.contactName, item.email, item.status, item.approachMethod]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      });
      return res.json({
        total: prospects.length,
        prospects,
        sendHistory: sales.sendHistory,
        automationJobs: sales.automationJobs,
      });
    } catch (err) {
      return handleMuseError(res, err, '開拓リストと送信履歴の取得に失敗しました。');
    }
  });

  router.get('/api/muse/sales/deals', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));
    const statusFilter = String(req.query?.status || '').trim();

    try {
      const sales = await loadSalesPayload(auth, limit);
      const deals = sales.deals.filter((d) => {
        if (
          statusFilter &&
          statusFilter !== 'all' &&
          d.status !== statusFilter &&
          d.proposalStatus !== statusFilter
        ) {
          return false;
        }
        return true;
      });
      return res.json({ total: deals.length, deals });
    } catch (err) {
      return handleMuseError(res, err, '商談進捗の取得に失敗しました。');
    }
  });

  // 1-4. 契約・請求・顧問支援の一覧取得（下書き含む）
  router.get('/api/muse/operations', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const type = String(req.query?.type || 'all').trim().toLowerCase();
    const status = String(req.query?.status || 'all').trim().toLowerCase();
    const companyId = String(req.query?.companyId || '').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));

    try {
      let raw: RawMuseOperationsPayload;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_operations', {
          p_key_hash: auth.keyHash,
          p_limit: 300,
        });
        if (error) return handleMuseError(res, error, '契約・請求・顧問支援データの取得に失敗しました。');
        raw = (data || {}) as RawMuseOperationsPayload;
      } else {
        raw = await fetchUserOperationsRaw(auth.userClient, auth.user.id, 300);
      }

      const ops = buildOperationsDataFromRaw(raw, { type, status, companyId, limit });
      return res.json(ops);
    } catch (err) {
      return handleMuseError(res, err, '契約・請求・顧問支援データの取得に失敗しました。');
    }
  });

  // 1-5. タスク・プロジェクト一覧取得
  router.get('/api/muse/tasks', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const status = String(req.query?.status || 'all').trim();
    const priority = String(req.query?.priority || 'all').trim();
    const projectId = String(req.query?.projectId || 'all').trim();
    const q = String(req.query?.q || '').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));

    try {
      let raw: RawMuseTasksPayload;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_tasks', {
          p_key_hash: auth.keyHash,
          p_limit: 300,
        });
        if (error) return handleMuseError(res, error, 'タスク一覧の取得に失敗しました。');
        raw = (data || {}) as RawMuseTasksPayload;
      } else {
        raw = await fetchUserTasksRaw(auth.userClient, auth.user.id, 300);
      }

      return res.json(buildTasksDataFromRaw(raw, { status, priority, projectId, q, limit }));
    } catch (err) {
      return handleMuseError(res, err, 'タスク一覧の取得に失敗しました。');
    }
  });

  // 1-6. OSセット営業メールテンプレート一覧取得（カスタマイズ反映済）
  router.get('/api/muse/sales/outreach-templates', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    try {
      let raw: { scenarios?: any[]; forms?: any[] };
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_outreach_templates', {
          p_key_hash: auth.keyHash,
        });
        if (error) return handleMuseError(res, error, '営業メールテンプレートの取得に失敗しました。');
        raw = (data || {}) as { scenarios?: any[]; forms?: any[] };
      } else {
        raw = await fetchUserOutreachTemplatesRaw(auth.userClient, auth.user.id);
      }

      return res.json(buildOsOutreachTemplatesCatalog(raw));
    } catch (err) {
      return handleMuseError(res, err, '営業メールテンプレートの取得に失敗しました。');
    }
  });

  router.get('/api/muse/rules', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_rules', {
          p_key_hash: auth.keyHash,
        });
        if (error) return handleMuseError(res, error, '自動送信ルールの取得に失敗しました。');
        return res.json(data);
      }

      const [scenariosRes, aiRulesRes, lineRulesRes, historyRes] = await Promise.all([
        auth.userClient
          .from('marketing_automation_scenarios')
          .select('id,scenario_id,config,updated_at')
          .eq('owner_id', auth.user.id)
          .order('updated_at', { ascending: false }),
        auth.userClient
          .from('mst_ai_automation_rules')
          .select('id,trigger_event,is_enabled,ai_mode,approval_policy,task_due_in_days,updated_at,payload')
          .eq('user_id', auth.user.id)
          .order('updated_at', { ascending: false }),
        auth.userClient
          .from('line_auto_reply_rules')
          .select('id,name,match_mode,match_text,reply_text,reply_type,priority,enabled,updated_at')
          .eq('owner_id', auth.user.id)
          .order('priority', { ascending: true }),
        auth.userClient
          .from('muse_rule_change_history')
          .select('id,queue_item_id,rule_source,rule_id,rule_name,change_type,before_state,after_state,applied_by,applied_at')
          .eq('owner_id', auth.user.id)
          .order('applied_at', { ascending: false })
          .limit(50),
      ]);

      return res.json({
        marketing_automation_scenarios: scenariosRes.data || [],
        ai_automation_rules: aiRulesRes.data || [],
        line_auto_reply_rules: lineRulesRes.data || [],
        change_history: historyRes.data || [],
      });
    } catch (err) {
      return handleMuseError(res, err, '自動送信ルールの取得に失敗しました。');
    }
  });

  // 社内ナレッジ読み取り（検索・一覧・本文取得）
  router.get('/api/muse/knowledge', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const q = String(req.query?.q || '').trim();
    const category = String(req.query?.category || 'all').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 50) || 50, 200));

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_knowledge', {
          p_key_hash: auth.keyHash,
          p_query: q,
          p_category: category,
          p_id: null,
          p_limit: limit,
        });
        if (error) return handleMuseError(res, error, '社内ナレッジの取得に失敗しました。');
        return res.json(data);
      }

      const [itemsRes, historyRes] = await Promise.all([
        auth.userClient
          .from('mst_ai_knowledge_items')
          .select('id,title,category,content,tags,created_at,updated_at')
          .eq('user_id', auth.user.id)
          .order('updated_at', { ascending: false })
          .limit(200),
        auth.userClient
          .from('muse_knowledge_history')
          .select('id,queue_item_id,knowledge_id,operation,before_state,after_state,changed_by,changed_at')
          .eq('owner_id', auth.user.id)
          .order('changed_at', { ascending: false })
          .limit(30),
      ]);

      const lowerQ = q.toLowerCase();
      const filtered = (itemsRes.data || [])
        .filter((item: any) => {
          if (category && category !== 'all' && item.category !== category) return false;
          if (!lowerQ) return true;
          const haystack = `${item.title || ''} ${item.content || ''} ${JSON.stringify(item.tags || [])}`.toLowerCase();
          return haystack.includes(lowerQ);
        })
        .slice(0, limit);

      return res.json({ items: filtered, history: historyRes.data || [] });
    } catch (err) {
      return handleMuseError(res, err, '社内ナレッジの取得に失敗しました。');
    }
  });

  router.get('/api/muse/knowledge/:id', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'ナレッジIDを指定してください。' });

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_knowledge', {
          p_key_hash: auth.keyHash,
          p_query: '',
          p_category: 'all',
          p_id: id,
          p_limit: 1,
        });
        if (error) return handleMuseError(res, error, 'ナレッジ本文の取得に失敗しました。');
        const items = Array.isArray((data as any)?.items) ? (data as any).items : [];
        if (items.length === 0) return res.status(404).json({ error: '対象のナレッジが見つかりません。' });
        return res.json({ item: items[0], history: (data as any)?.history || [] });
      }

      const [itemRes, historyRes] = await Promise.all([
        auth.userClient
          .from('mst_ai_knowledge_items')
          .select('id,title,category,content,tags,created_at,updated_at,payload')
          .eq('user_id', auth.user.id)
          .eq('id', id)
          .maybeSingle(),
        auth.userClient
          .from('muse_knowledge_history')
          .select('id,queue_item_id,knowledge_id,operation,before_state,after_state,changed_by,changed_at')
          .eq('owner_id', auth.user.id)
          .eq('knowledge_id', id)
          .order('changed_at', { ascending: false })
          .limit(30),
      ]);

      if (!itemRes.data) return res.status(404).json({ error: '対象のナレッジが見つかりません。' });
      return res.json({ item: itemRes.data, history: historyRes.data || [] });
    } catch (err) {
      return handleMuseError(res, err, 'ナレッジ本文の取得に失敗しました。');
    }
  });

  // 資料・成果物保管庫一覧の読み取り（Muse成果物 / 手動資料の横断確認）
  router.get('/api/muse/materials', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const q = String(req.query?.q || '').trim();
    const category = String(req.query?.category || 'all').trim();
    const sourceType = String(req.query?.sourceType ?? req.query?.source_type ?? 'all').trim();
    const itemType = String(req.query?.itemType ?? req.query?.item_type ?? 'all').trim();
    const productId = String(req.query?.productId ?? req.query?.product_id ?? 'all').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 50) || 50, 200));

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_materials', {
          p_key_hash: auth.keyHash,
          p_query: q,
          p_category: category,
          p_item_type: itemType,
          p_source_type: sourceType,
          p_id: null,
          p_limit: 200,
        });
        if (error) return handleMuseError(res, error, '成果物保管庫の取得に失敗しました。');
        return res.json(
          buildMaterialsListFromRaw((data as any)?.items || [], {
            category,
            sourceType,
            productId,
            q,
            limit,
          }),
        );
      }

      const { data: rows, error } = await auth.userClient
        .from('materials')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(200);
      if (error) return handleMuseError(res, error, '成果物保管庫の取得に失敗しました。');

      return res.json(
        buildMaterialsListFromRaw(rows || [], {
          category,
          sourceType,
          productId,
          q,
          limit,
        }),
      );
    } catch (err) {
      return handleMuseError(res, err, '成果物保管庫の取得に失敗しました。');
    }
  });

  // Muse が作成した成果物・資料を保管庫（public.materials）へ直接登録（冪等対応）
  router.post('/api/muse/materials', async (req, res) => {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: false });
    if (!auth) return;

    const normalized = normalizeMuseMaterialInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const m = normalized.material;

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_register_material', {
          p_key_hash: auth.keyHash,
          p_title: m.title,
          p_category: m.category,
          p_item_type: m.itemType,
          p_external_url: m.externalUrl,
          p_content_text: m.contentText,
          p_status: m.status,
          p_product_id: m.productId,
          p_notes: m.notes,
          p_external_key: m.externalKey,
          p_strategy_record_id: m.strategyRecordId,
          p_tool_record_id: m.toolRecordId,
          p_actor: null,
        });
        if (error) return handleMuseError(res, error, '成果物の保管庫登録に失敗しました。');
        return res.status(201).json({
          item: buildMaterialsListFromRaw([data], { limit: 1 }).items[0] || data,
          message: '成果物を保管庫に登録しました。',
        });
      }

      const legacyId = m.externalKey
        ? `muse:ext:${auth.user.id.slice(0, 8)}:${m.externalKey.replace(/^muse:/, '')}`
        : null;
      const nowIso = new Date().toISOString();

      let savedRow: any = null;
      if (legacyId) {
        const { data: updated, error: updErr } = await auth.userClient
          .from('materials')
          .update({
            title: m.title,
            category: m.category,
            notes: m.notes,
            item_type: m.itemType,
            external_url: m.itemType === 'link' ? m.externalUrl : null,
            content_text: m.contentText,
            file_name: m.fileName,
            mime_type: m.mimeType,
            status: m.status,
            source_type: m.sourceType,
            product_id: m.productId,
            strategy_record_id: m.strategyRecordId,
            tool_record_id: m.toolRecordId,
            updated_at: nowIso,
          })
          .eq('legacy_local_id', legacyId)
          .select('*')
          .maybeSingle();
        if (updErr) return handleMuseError(res, updErr, '成果物の保管庫更新に失敗しました。');
        savedRow = updated;
      }

      if (!savedRow) {
        const { data: inserted, error: insErr } = await auth.userClient
          .from('materials')
          .insert({
            user_id: auth.user.id,
            title: m.title,
            category: m.category,
            notes: m.notes,
            item_type: m.itemType,
            external_url: m.itemType === 'link' ? m.externalUrl : null,
            content_text: m.contentText,
            file_name: m.fileName,
            mime_type: m.mimeType,
            status: m.status,
            source_type: m.sourceType,
            product_id: m.productId,
            strategy_record_id: m.strategyRecordId,
            tool_record_id: m.toolRecordId,
            legacy_local_id: legacyId,
            updated_at: nowIso,
          })
          .select('*')
          .single();
        if (insErr) return handleMuseError(res, insErr, '成果物の保管庫登録に失敗しました。');
        savedRow = inserted;
      }

      await auth.userClient
        .from('muse_execution_logs')
        .insert({
          owner_id: auth.user.id,
          queue_item_id: null,
          actor: auth.user.email || auth.user.id,
          actor_type: 'user',
          action_type: 'material_register',
          operation: 'registered',
          target_summary: m.title,
          details: {
            materialId: savedRow.id,
            itemType: savedRow.item_type,
            category: savedRow.category,
            sourceType: savedRow.source_type,
          },
        })
        .then(() => undefined, () => undefined);

      return res.status(201).json({
        item: buildMaterialsListFromRaw([savedRow], { limit: 1 }).items[0] || savedRow,
        message: '成果物を保管庫に登録しました。',
      });
    } catch (err) {
      return handleMuseError(res, err, '成果物の保管庫登録に失敗しました。');
    }
  });

  // 重要書類一覧（種別・ステータス・会社名で絞り込み）
  router.get('/api/muse/documents', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const type = String(req.query?.type || 'all').trim();
    const status = String(req.query?.status || 'all').trim();
    const companyName = String(req.query?.companyName ?? req.query?.company ?? '').trim();
    const companyId = String(req.query?.companyId || '').trim();
    const q = String(req.query?.q || '').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));

    try {
      let raw: RawMuseDocumentsPayload;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_documents', {
          p_key_hash: auth.keyHash,
          p_limit: 300,
        });
        if (error) return handleMuseError(res, error, '重要書類一覧の取得に失敗しました。');
        raw = (data || {}) as RawMuseDocumentsPayload;
      } else {
        raw = await fetchUserDocumentsRaw(auth.userClient, auth.user.id, 300);
      }

      return res.json(
        buildDocumentsListFromRaw(raw, {
          type,
          status,
          companyName,
          companyId,
          q,
          limit,
        }),
      );
    } catch (err) {
      return handleMuseError(res, err, '重要書類一覧の取得に失敗しました。');
    }
  });

  // 重要書類詳細（本文・構造化項目・紐付け先・ステータス・送信履歴）
  router.get('/api/muse/documents/:id', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const docId = String(req.params.id || '').trim();
    if (!UUID_RE.test(docId)) {
      return res.status(400).json({ error: '書類IDは有効なUUID形式で指定してください。' });
    }

    try {
      let raw: RawMuseDocumentDetailPayload | null = null;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_document', {
          p_key_hash: auth.keyHash,
          p_document_id: docId,
        });
        if (error) return handleMuseError(res, error, '重要書類の取得に失敗しました。');
        raw = (data || null) as RawMuseDocumentDetailPayload | null;
      } else {
        raw = await fetchUserDocumentDetailRaw(auth.userClient, auth.user.id, docId);
      }

      if (!raw || !raw.document) {
        return res.status(404).json({ error: '対象の重要書類が見つかりません。' });
      }
      return res.json({ document: buildDocumentDetailFromRaw(raw) });
    } catch (err) {
      return handleMuseError(res, err, '重要書類の取得に失敗しました。');
    }
  });

  // 確定済み重要書類のPDF取得（approved / sent のみ許可）
  router.get('/api/muse/documents/:id/pdf', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const docId = String(req.params.id || '').trim();
    if (!UUID_RE.test(docId)) {
      return res.status(400).json({ error: '書類IDは有効なUUID形式で指定してください。' });
    }

    try {
      let raw: RawMuseDocumentDetailPayload | null = null;
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_document', {
          p_key_hash: auth.keyHash,
          p_document_id: docId,
        });
        if (error) return handleMuseError(res, error, 'PDF対象の重要書類を取得できませんでした。');
        raw = (data || null) as RawMuseDocumentDetailPayload | null;
      } else {
        raw = await fetchUserDocumentDetailRaw(auth.userClient, auth.user.id, docId);
      }

      if (!raw || !raw.document) {
        return res.status(404).json({ error: '対象の重要書類が見つかりません。' });
      }

      const normStatus = normalizeDocumentStatus(raw.document.status);
      if (normStatus !== 'approved' && normStatus !== 'sent') {
        return res.status(409).json({
          error: '確定済み（approved / sent）の書類のみPDFを取得できます。下書きは承認・確定後にPDF化してください。',
          status: normStatus,
        });
      }

      const companyName = String(raw.company?.company_name || '').trim();
      const pdfBuffer = await generateDocumentPdf(
        {
          id: raw.document.id,
          title: raw.document.title || '書類',
          document_type: raw.document.document_type ?? undefined,
          body_html: raw.document.body_html || '',
          created_at: raw.document.created_at,
        },
        companyName,
      );

      const safeTitle =
        String(raw.document.title || 'document')
          .replace(/[\r\n/\\:*?"<>|]/g, '_')
          .trim() || 'document';
      const encodedFilename = encodeURIComponent(`${safeTitle}.pdf`);

      if (String(req.query?.format || '').trim().toLowerCase() === 'base64') {
        return res.json({
          documentId: raw.document.id,
          title: raw.document.title || '書類',
          status: normStatus,
          filename: `${safeTitle}.pdf`,
          contentType: 'application/pdf',
          sizeBytes: pdfBuffer.length,
          base64: pdfBuffer.toString('base64'),
        });
      }

      const isDownload = req.query?.download === '1' || req.query?.download === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="document.pdf"; filename*=UTF-8''${encodedFilename}`,
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.send(pdfBuffer);
    } catch (err) {
      return handleMuseError(res, err, 'PDFの生成に失敗しました。');
    }
  });

  router.get('/api/muse/queue', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const status = String(req.query?.status || 'all').trim();
    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 200));

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_queue', {
          p_key_hash: auth.keyHash,
          p_status: status,
          p_limit: limit,
        });
        if (error) return handleMuseError(res, error, '承認キューの取得に失敗しました。');
        return res.json(data);
      }

      let query = auth.userClient
        .from('muse_approval_queue')
        .select(
          'id,action_type,title,summary,target_ref,draft_payload,status,requested_by,resolution_note,approved_at,rejected_at,executed_at,execution_result,error_message,created_at,updated_at',
        )
        .eq('owner_id', auth.user.id)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }

      const { data, error } = await query;
      if (error) return res.status(500).json({ error: formatMuseDbError(error, '承認キューの取得に失敗しました。') });
      return res.json({ items: data || [] });
    } catch (err) {
      return handleMuseError(res, err, '承認キューの取得に失敗しました。');
    }
  });

  router.get('/api/muse/logs', async (req, res) => {
    const auth = await resolveReadAuth(req, res);
    if (!auth) return;

    const limit = Math.max(1, Math.min(Number(req.query?.limit || 100) || 100, 300));

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_get_logs', {
          p_key_hash: auth.keyHash,
          p_limit: limit,
        });
        if (error) return handleMuseError(res, error, '実行ログの取得に失敗しました。');
        return res.json(data);
      }

      const [logsRes, ruleHistRes, knowledgeHistRes, dealHistRes] = await Promise.all([
        auth.userClient
          .from('muse_execution_logs')
          .select('id,queue_item_id,actor,actor_type,action_type,operation,target_summary,details,created_at')
          .eq('owner_id', auth.user.id)
          .order('created_at', { ascending: false })
          .limit(limit),
        auth.userClient
          .from('muse_rule_change_history')
          .select('id,queue_item_id,rule_source,rule_id,rule_name,change_type,before_state,after_state,applied_by,applied_at')
          .eq('owner_id', auth.user.id)
          .order('applied_at', { ascending: false })
          .limit(100),
        auth.userClient
          .from('muse_knowledge_history')
          .select('id,queue_item_id,knowledge_id,operation,before_state,after_state,changed_by,changed_at')
          .eq('owner_id', auth.user.id)
          .order('changed_at', { ascending: false })
          .limit(100),
        auth.userClient
          .from('muse_deal_update_history')
          .select('id,queue_item_id,deal_id,before_status,after_status,before_note,after_note,before_state,after_state,note,changed_by,changed_at')
          .eq('owner_id', auth.user.id)
          .order('changed_at', { ascending: false })
          .limit(100),
      ]);

      if (logsRes.error) {
        return res.status(500).json({ error: formatMuseDbError(logsRes.error, '実行ログの取得に失敗しました。') });
      }

      return res.json({
        logs: logsRes.data || [],
        ruleChangeHistory: ruleHistRes.data || [],
        knowledgeHistory: knowledgeHistRes.data || [],
        dealUpdateHistory: dealHistRes.error ? [] : (dealHistRes.data || []),
      });
    } catch (err) {
      return handleMuseError(res, err, '実行ログの取得に失敗しました。');
    }
  });

  // ===========================================================================
  // 2. フェーズ2：下書き・変更案の作成（write専用キー必須・承認なしでは絶対実行不可）
  // ===========================================================================
  type MuseDraftActionType =
    | 'inbox_reply'
    | 'sales_outreach'
    | 'automation_rule_change'
    | 'article_publish'
    | 'knowledge_create'
    | 'knowledge_update'
    | 'document_create'
    | 'document_send'
    | 'deal_update'
    | 'contract_draft'
    | 'invoice_draft'
    | 'retainer_draft'
    | 'task_upsert'
    | 'inbox_triage'
    | 'prospect_company_register'
    | 'personalized_sales_outreach';

  async function submitDraftQueueRpc(
    auth: Extract<WriteAuthContext, { mode: 'muse_key' }>,
    res: Response,
    params: {
      actionType: MuseDraftActionType;
      title: string;
      summary: string;
      targetRef: Record<string, any>;
      draftPayload: Record<string, any>;
    },
  ) {
    try {
      const { data, error } = await auth.anonClient.rpc('muse_api_create_draft', {
        p_key_hash: auth.keyHash,
        p_action_type: params.actionType,
        p_title: params.title,
        p_summary: params.summary,
        p_target_ref: params.targetRef,
        p_draft_payload: params.draftPayload,
      });
      if (error) return handleMuseError(res, error, '下書きの登録に失敗しました。');
      return res.status(201).json({
        queueItem: data,
        message: '承認待ちキューに登録しました。ユーザー承認後に実行できます。',
      });
    } catch (err) {
      return handleMuseError(res, err, '下書きの登録に失敗しました。');
    }
  }

  async function createDraftQueueItem(
    req: Request,
    res: Response,
    params: {
      actionType: MuseDraftActionType;
      title: string;
      summary: string;
      targetRef: Record<string, any>;
      draftPayload: Record<string, any>;
    },
  ) {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: true });
    if (!auth) return;

    if (auth.mode !== 'muse_key') {
      return res.status(401).json({ error: '書き込み用APIキーが必要です。' });
    }

    return submitDraftQueueRpc(auth, res, params);
  }

  // 2-1. 受信トレイ返信（LINE・メール）の下書き作成
  router.post('/api/muse/drafts/reply', async (req, res) => {
    const channel = String(req.body?.channel || '').trim().toLowerCase();
    const threadId = String(req.body?.threadId || '').trim();
    const recipientAddress = String(req.body?.recipientAddress || threadId || '').trim();
    const contactId = req.body?.contactId ? String(req.body.contactId).trim() : null;
    const companyId = req.body?.companyId ? String(req.body.companyId).trim() : null;
    const subject = String(req.body?.subject || '').trim();
    const body = String(req.body?.body || '').trim();

    if (channel !== 'line' && channel !== 'email') {
      return res.status(400).json({ error: "channel は 'line' または 'email' を指定してください。" });
    }
    if (!recipientAddress) {
      return res.status(400).json({ error: '返信先（threadId または recipientAddress）を指定してください。' });
    }
    if (!body) {
      return res.status(400).json({ error: '返信本文を指定してください。' });
    }
    if (channel === 'email' && !EMAIL_RE.test(recipientAddress)) {
      return res.status(400).json({ error: 'メール返信先のメールアドレス形式が不正です。' });
    }

    const title =
      String(req.body?.title || '').trim() ||
      `${channel === 'line' ? 'LINE' : 'メール'}返信下書き: ${subject || recipientAddress}`;
    const summary =
      String(req.body?.summary || '').trim() ||
      `${recipientAddress} 宛ての${channel === 'line' ? 'LINE' : 'メール'}返信案`;

    return createDraftQueueItem(req, res, {
      actionType: 'inbox_reply',
      title,
      summary,
      targetRef: { channel, threadId: threadId || recipientAddress, recipientAddress, contactId, companyId },
      draftPayload: {
        channel,
        threadId: threadId || recipientAddress,
        recipientAddress,
        contactId,
        companyId,
        subject: subject || (channel === 'email' ? 'Re: お問い合わせありがとうございます' : ''),
        body,
      },
    });
  });

  // 2-2. 営業送信アプローチの下書き作成（送信先リスト確認を含む）
  router.post('/api/muse/drafts/sales-outreach', async (req, res) => {
    const channel = String(req.body?.channel || 'email').trim().toLowerCase();
    const mode = String(req.body?.mode || 'approach').trim();
    const subject = String(req.body?.subject || '').trim();
    const body = String(req.body?.body || '').trim();
    const prospectIds = Array.isArray(req.body?.prospectIds)
      ? req.body.prospectIds.map((v: any) => String(v || '').trim()).filter(Boolean)
      : [];
    const explicitRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    const sendTiming = String(req.body?.sendTiming || 'immediate_after_approval').trim();

    if (channel !== 'email' && channel !== 'line') {
      return res.status(400).json({ error: "channel は 'email' または 'line' を指定してください。" });
    }
    if (!body) {
      return res.status(400).json({ error: '営業アプローチ本文を指定してください。' });
    }
    if (channel === 'email' && !subject) {
      return res.status(400).json({ error: 'メール送信の件名を指定してください。' });
    }
    if (prospectIds.length === 0 && explicitRecipients.length === 0) {
      return res.status(400).json({ error: 'prospectIds または recipients（送信先リスト）を指定してください。' });
    }

    const title =
      String(req.body?.title || '').trim() ||
      `営業アプローチ下書き（対象 ${prospectIds.length || explicitRecipients.length}件）`;
    const summary =
      String(req.body?.summary || '').trim() ||
      `${channel === 'email' ? 'メール' : 'LINE'}営業アプローチ（送信先リスト確認後に承認実行）`;

    return createDraftQueueItem(req, res, {
      actionType: 'sales_outreach',
      title,
      summary,
      targetRef: { channel, mode, prospectIds },
      draftPayload: {
        channel,
        mode,
        prospectIds,
        recipients: explicitRecipients,
        subject,
        body,
        sendTiming,
      },
    });
  });

  // 2-3. 自動送信ルールの組み換え案作成
  router.post('/api/muse/drafts/rule-change', async (req, res) => {
    const ruleSource = String(req.body?.ruleSource || 'marketing_automation_scenarios').trim();
    const ruleId = String(req.body?.ruleId || '').trim();
    const changeType = String(req.body?.changeType || 'update').trim();
    const proposedRule = req.body?.proposedRule && typeof req.body.proposedRule === 'object' ? req.body.proposedRule : {};
    const reason = String(req.body?.reason || '').trim();

    if (!['marketing_automation_scenarios', 'mst_ai_automation_rules', 'line_auto_reply_rules'].includes(ruleSource)) {
      return res.status(400).json({ error: '未対応の ruleSource です。' });
    }
    if (!['create', 'update', 'toggle', 'delete'].includes(changeType)) {
      return res.status(400).json({ error: '未対応の changeType です。' });
    }
    if (changeType !== 'create' && !ruleId) {
      return res.status(400).json({ error: '変更対象の ruleId を指定してください。' });
    }

    const ruleLabel = String(proposedRule.name || proposedRule.title || ruleId || '新規ルール');
    const title = String(req.body?.title || '').trim() || `自動ルール変更案: ${ruleLabel} (${changeType})`;
    const summary = String(req.body?.summary || '').trim() || reason || `${ruleSource} のルール変更案`;

    return createDraftQueueItem(req, res, {
      actionType: 'automation_rule_change',
      title,
      summary,
      targetRef: { ruleSource, ruleId },
      draftPayload: {
        ruleSource,
        ruleId,
        changeType,
        proposedRule,
        reason,
      },
    });
  });

  // 2-4. 記事投稿の下書き作成
  router.post('/api/muse/drafts/article', async (req, res) => {
    const normalized = normalizeMuseArticleDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'article_publish',
      title: `記事投稿案: ${draft.title}`,
      summary: draft.summary,
      targetRef: {
        articleId: draft.articleId,
        mediaId: draft.mediaId,
        productId: draft.productId,
        category: draft.category,
        slug: draft.slug,
        publishAction: draft.publishAction,
      },
      draftPayload: {
        articleId: draft.articleId,
        mediaId: draft.mediaId,
        productId: draft.productId,
        title: draft.title,
        content: draft.content,
        body: draft.body,
        outline: draft.outline,
        category: draft.category,
        slug: draft.slug,
        metaTitle: draft.metaTitle,
        metaDescription: draft.metaDescription,
        excerpt: draft.excerpt,
        keyword: draft.keyword,
        keywords: draft.keywords,
        tags: draft.tags,
        relatedServiceName: draft.relatedServiceName,
        relatedServiceHref: draft.relatedServiceHref,
        eyecatchImage: draft.eyecatchImage,
        heroImage: draft.heroImage,
        thumbnailUrl: draft.thumbnailUrl,
        videoUrl: draft.videoUrl,
        publishAction: draft.publishAction,
        scheduledAt: draft.scheduledAt,
      },
    });
  });

  // 2-5. 社内ナレッジ追加・更新の下書き作成
  router.post('/api/muse/drafts/knowledge', async (req, res) => {
    const operation = String(req.body?.operation || (req.body?.knowledgeId ? 'update' : 'create')).trim();
    const knowledgeId = req.body?.knowledgeId ? String(req.body.knowledgeId).trim() : null;
    const itemTitle = String(req.body?.title || '').trim();
    const category = String(req.body?.category || 'business').trim();
    const content = String(req.body?.content || '').trim();
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map((t: any) => String(t)).filter(Boolean) : [];
    const reason = String(req.body?.reason || '').trim();

    if (operation !== 'create' && operation !== 'update') {
      return res.status(400).json({ error: "operation は 'create' または 'update' を指定してください。" });
    }
    if (operation === 'update' && !knowledgeId) {
      return res.status(400).json({ error: '既存ナレッジを更新する場合は knowledgeId を指定してください。' });
    }
    if (operation === 'create' && (!itemTitle || !content)) {
      return res.status(400).json({ error: '新規ナレッジのタイトル（title）と本文（content）を指定してください。' });
    }

    const actionType = operation === 'update' ? 'knowledge_update' : 'knowledge_create';
    const queueTitle =
      operation === 'update'
        ? `社内ナレッジ更新案: ${itemTitle || knowledgeId}`
        : `社内ナレッジ追加案: ${itemTitle}`;

    return createDraftQueueItem(req, res, {
      actionType,
      title: queueTitle,
      summary: String(req.body?.summary || '').trim() || reason || `${category} カテゴリの社内ナレッジ${operation === 'update' ? '更新' : '追加'}案`,
      targetRef: { knowledgeId, category, operation },
      draftPayload: {
        operation,
        knowledgeId,
        title: itemTitle,
        category,
        content,
        tags,
        reason,
      },
    });
  });

  // 2-6. 重要書類の下書き作成（承認後に確定・PDF化可能）
  router.post('/api/muse/drafts/document', async (req, res) => {
    const normalized = normalizeMuseDocumentDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;
    const actionLabel = draft.documentId ? '重要書類更新案' : '重要書類作成案';

    return createDraftQueueItem(req, res, {
      actionType: 'document_create',
      title: `${actionLabel}: ${draft.title}`,
      summary: draft.summary,
      targetRef: {
        documentId: draft.documentId,
        documentType: draft.documentType,
        templateId: draft.templateId,
        companyId: draft.companyId,
        contactId: draft.contactId,
        dealId: draft.dealId,
        leadId: draft.leadId,
      },
      draftPayload: {
        documentId: draft.documentId,
        documentType: draft.documentType,
        templateId: draft.templateId,
        paymentMode: draft.paymentMode,
        invoiceSubtype: draft.invoiceSubtype,
        title: draft.title,
        companyId: draft.companyId,
        contactId: draft.contactId,
        dealId: draft.dealId,
        leadId: draft.leadId,
        fields: draft.fields,
        items: draft.items,
        bodyHtml: draft.bodyHtml,
        bodyText: draft.bodyText,
      },
    });
  });

  // 2-7. 確定済み重要書類のメール送信下書き作成（承認後にPDF添付メール送信＋履歴記録）
  router.post('/api/muse/drafts/document-send', async (req, res) => {
    const normalized = normalizeMuseDocumentSendDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'document_send',
      title: draft.title,
      summary: draft.summary,
      targetRef: {
        documentId: draft.documentId,
        companyId: draft.companyId,
        contactId: draft.contactId,
        recipientEmail: draft.recipientEmail,
      },
      draftPayload: {
        documentId: draft.documentId,
        recipientEmail: draft.recipientEmail,
        contactId: draft.contactId,
        companyId: draft.companyId,
        subject: draft.subject,
        body: draft.body,
        attachPdf: draft.attachPdf,
        deliveryFormat: draft.deliveryFormat,
      },
    });
  });

  // 2-8. 商談パイプライン（deals）ステータス・メモ更新の下書き作成
  router.post('/api/muse/drafts/deal-update', async (req, res) => {
    const normalized = normalizeMuseDealUpdateDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'deal_update',
      title: draft.title,
      summary: draft.summary,
      targetRef: {
        dealId: draft.dealId,
        status: draft.status,
      },
      draftPayload: {
        dealId: draft.dealId,
        status: draft.status,
        note: draft.note,
        hasNote: draft.hasNote,
      },
    });
  });

  // 2-9. 契約の下書き作成・更新・確定承認提案
  router.post('/api/muse/drafts/contract', async (req, res) => {
    const normalized = normalizeMuseContractDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'contract_draft',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        contractId: draft.contractId,
        companyId: draft.companyId,
        contactId: draft.contactId,
        dealId: draft.dealId,
        status: draft.status,
        requiresConfirmation: draft.requiresConfirmation,
      },
      draftPayload: {
        contractId: draft.contractId,
        operation: draft.operation,
        requiresConfirmation: draft.requiresConfirmation,
        title: draft.title,
        companyId: draft.companyId,
        contactId: draft.contactId,
        dealId: draft.dealId,
        productId: draft.productId,
        documentId: draft.documentId,
        counterpartyName: draft.counterpartyName,
        contractType: draft.contractType,
        status: draft.status,
        amount: draft.amount,
        startDate: draft.startDate,
        endDate: draft.endDate,
        notes: draft.notes,
      },
    });
  });

  // 2-10. 請求の下書き作成・更新・確定承認提案
  router.post('/api/muse/drafts/invoice', async (req, res) => {
    const normalized = normalizeMuseInvoiceDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'invoice_draft',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        invoiceId: draft.invoiceId,
        invoiceNumber: draft.invoiceNumber,
        companyId: draft.companyId,
        contractId: draft.contractId,
        status: draft.status,
        requiresConfirmation: draft.requiresConfirmation,
      },
      draftPayload: {
        invoiceId: draft.invoiceId,
        operation: draft.operation,
        requiresConfirmation: draft.requiresConfirmation,
        invoiceNumber: draft.invoiceNumber,
        title: draft.title,
        companyId: draft.companyId,
        contactId: draft.contactId,
        contractId: draft.contractId,
        productId: draft.productId,
        documentId: draft.documentId,
        recipientName: draft.recipientName,
        status: draft.status,
        amount: draft.amount,
        taxAmount: draft.taxAmount,
        issueDate: draft.issueDate,
        dueDate: draft.dueDate,
        paidAt: draft.paidAt,
        notes: draft.notes,
      },
    });
  });

  // 2-11. 顧問支援（リテイナー・伴走支援）の下書き作成・更新・確定承認提案
  router.post('/api/muse/drafts/retainer', async (req, res) => {
    const normalized = normalizeMuseRetainerDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'retainer_draft',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        engagementId: draft.engagementId,
        companyId: draft.companyId,
        contractId: draft.contractId,
        serviceType: draft.serviceType,
        status: draft.status,
        requiresConfirmation: draft.requiresConfirmation,
      },
      draftPayload: {
        engagementId: draft.engagementId,
        operation: draft.operation,
        requiresConfirmation: draft.requiresConfirmation,
        companyId: draft.companyId,
        contactId: draft.contactId,
        contractId: draft.contractId,
        serviceType: draft.serviceType,
        title: draft.title,
        status: draft.status,
        nextMeetingAt: draft.nextMeetingAt,
        supportDetails: draft.supportDetails,
        milestones: draft.milestones,
        meeting: draft.meeting,
        notes: draft.notes,
      },
    });
  });

  // 2-12. タスク管理の作成・更新下書き
  router.post('/api/muse/drafts/task', async (req, res) => {
    const normalized = normalizeMuseTaskDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'task_upsert',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        taskId: draft.taskId,
        projectId: draft.projectId,
        operation: draft.operation,
        status: draft.status,
      },
      draftPayload: {
        taskId: draft.taskId,
        operation: draft.operation,
        title: draft.title,
        status: draft.status,
        priority: draft.priority,
        dueDate: draft.dueDate,
        hasDueDate: draft.hasDueDate,
        projectId: draft.projectId,
        description: draft.description,
        assigneeType: draft.assigneeType,
        workArea: draft.workArea,
        sourceCategory: draft.sourceCategory,
        taskKind: draft.taskKind,
        relatedRecord: draft.relatedRecord,
        completionCriteria: draft.completionCriteria,
        resultNotes: draft.resultNotes,
      },
    });
  });

  // 2-13. 受信トレイ振り分け（分類・既読化・対応済み/非表示・メモ付与）の下書き作成
  router.post('/api/muse/drafts/inbox-triage', async (req, res) => {
    const normalized = normalizeMuseInboxTriageDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'inbox_triage',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        channel: draft.channel,
        itemId: draft.itemId,
        action: draft.action,
        status: draft.status,
      },
      draftPayload: {
        channel: draft.channel,
        itemId: draft.itemId,
        action: draft.action,
        triageCategory: draft.triageCategory,
        status: draft.status,
        markRead: draft.markRead,
        dismiss: draft.dismiss,
        memo: draft.memo,
        contactId: draft.contactId,
        companyId: draft.companyId,
      },
    });
  });

  // 2-14. 見込み企業・担当者・開拓リスト登録の下書き作成
  router.post('/api/muse/drafts/prospect-company', async (req, res) => {
    const normalized = normalizeMuseProspectCompanyDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const draft = normalized.draft;

    return createDraftQueueItem(req, res, {
      actionType: 'prospect_company_register',
      title: draft.queueTitle,
      summary: draft.summary,
      targetRef: {
        companyId: draft.companyId,
        companyName: draft.companyName,
        industry: draft.industry,
        registerProspect: draft.registerProspect,
      },
      draftPayload: {
        companyId: draft.companyId,
        companyName: draft.companyName,
        industry: draft.industry,
        website: draft.website,
        phone: draft.phone,
        email: draft.email,
        postalCode: draft.postalCode,
        address: draft.address,
        companyStatus: draft.companyStatus,
        contactName: draft.contactName,
        contactEmail: draft.contactEmail,
        contactPhone: draft.contactPhone,
        contactRoleTitle: draft.contactRoleTitle,
        registerProspect: draft.registerProspect,
        source: draft.source,
        approachMethod: draft.approachMethod,
        prospectStatus: draft.prospectStatus,
        aiScore: draft.aiScore,
        aiReason: draft.aiReason,
        targetFlag: draft.targetFlag,
        memo: draft.memo,
      },
    });
  });

  // 2-15. OSセット文面ベースの個別化営業メール下書き作成
  router.post('/api/muse/drafts/personalized-outreach', async (req, res) => {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: true });
    if (!auth) return;
    if (auth.mode !== 'muse_key') {
      return res.status(401).json({ error: '書き込み用APIキーが必要です。' });
    }

    const normalized = normalizeMusePersonalizedOutreachDraftInput(req.body);
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const input = normalized.input;

    try {
      const { data: ctxData, error: ctxErr } = await auth.anonClient.rpc('muse_api_resolve_outreach_context', {
        p_key_hash: auth.keyHash,
        p_prospect_id: input.prospectId,
        p_company_id: input.companyId,
        p_contact_id: input.contactId,
      });
      if (ctxErr) {
        return handleMuseError(res, ctxErr, '送信対象の解決に失敗しました。');
      }

      const ctx = (ctxData || {}) as Record<string, any>;
      const scenarios: Array<{ scenario_id?: string; config?: Record<string, any> }> = Array.isArray(ctx.scenarios)
        ? ctx.scenarios
        : [];
      const customOneShot = scenarios.find((s) => s.scenario_id === 'prospect-one-shot')?.config || null;
      const customMonitor = scenarios.find((s) => s.scenario_id === 'prospect-monitor-one-shot')?.config || null;

      const rendered = renderPersonalizedOutreachFromOsTemplate({
        input,
        resolvedContext: {
          prospectId: ctx.prospect?.id || null,
          companyId: ctx.company?.id || null,
          companyName: ctx.company?.company_name || null,
          industry: ctx.company?.industry || null,
          contactId: ctx.contact?.id || null,
          contactName: ctx.contact?.full_name || ctx.prospect?.contact_person || null,
          email: ctx.contact?.email || ctx.prospect?.email || ctx.company?.email || null,
          emailConsentStatus:
            ctx.prospect?.opted_out || ctx.contact?.email_consent_status === 'opted_out'
              ? 'opted_out'
              : ctx.contact?.email_consent_status || 'unknown',
          customOneShotConfig: customOneShot,
          customMonitorConfig: customMonitor,
          defaultDiagnosticUrl: ctx.default_diagnostic_url || 'https://corp.mstcorp.info/diagnosis',
        },
      });

      if (!rendered.recipientEmail || !EMAIL_RE.test(rendered.recipientEmail)) {
        return res.status(400).json({
          error: '送信先メールアドレスが特定できません。recipientEmail またはメール登録済みの prospectId / contactId を指定してください。',
        });
      }
      if (rendered.emailConsentStatus === 'opted_out') {
        return res.status(400).json({
          error: '指定された宛先は配信停止（opted_out）状態のため送信下書きを作成できません。',
        });
      }
      if (/\{\{[^}]+\}\}/.test(`${rendered.subject}\n${rendered.body}`)) {
        return res.status(400).json({
          error: '未置換のテンプレート変数（{{...}}）が残っています。必要な項目を指定してください。',
        });
      }

      return submitDraftQueueRpc(auth, res, {
        actionType: 'personalized_sales_outreach',
        title: rendered.title,
        summary: rendered.summary,
        targetRef: {
          templateKey: rendered.templateKey,
          prospectId: rendered.prospectId,
          companyId: rendered.companyId,
          contactId: rendered.contactId,
          recipientEmail: rendered.recipientEmail,
        },
        draftPayload: {
          channel: 'email',
          templateKey: rendered.templateKey,
          baseTemplateName: rendered.baseTemplateName,
          baseTemplateSubject: rendered.baseTemplateSubject,
          prospectId: rendered.prospectId,
          companyId: rendered.companyId,
          contactId: rendered.contactId,
          companyName: rendered.companyName,
          contactName: rendered.contactName,
          industry: rendered.industry,
          recipientEmail: rendered.recipientEmail,
          emailConsentStatus: rendered.emailConsentStatus,
          openingHook: rendered.openingHook,
          customParagraph: rendered.customParagraph,
          diagnosticUrl: rendered.diagnosticUrl,
          subject: rendered.subject,
          body: rendered.body,
          sendTiming: rendered.sendTiming,
        },
      });
    } catch (err) {
      return handleMuseError(res, err, '個別化営業メール下書きの作成に失敗しました。');
    }
  });

  // ===========================================================================
  // 3. 承認・却下エンドポイント（OSログインユーザー専用・APIキーでは承認不可）
  // ===========================================================================
  async function executeApprovedQueueItem(params: {
    auth: WriteAuthContext;
    queueId: string;
  }) {
    const { auth, queueId } = params;
    const client = auth.mode === 'muse_key' ? auth.anonClient : auth.userClient;
    const keyHashArg = auth.mode === 'muse_key' ? auth.keyHash : null;
    const userCtx =
      auth.mode === 'user_jwt' ? { ownerId: auth.user.id, userClient: auth.userClient } : undefined;

    let actorLabel = '';
    let actorType: 'muse_api' | 'user' = 'muse_api';

    if (auth.mode === 'muse_key') {
      const { data: claimData, error: claimErr } = await auth.anonClient.rpc('muse_api_claim_approved', {
        p_key_hash: auth.keyHash,
        p_queue_id: queueId,
      });
      if (claimErr) throw claimErr;
      actorLabel = String((claimData as any)?.actor || 'Muse');
      actorType = 'muse_api';
    } else {
      const { data: existing, error: fetchErr } = await auth.userClient
        .from('muse_approval_queue')
        .select('*')
        .eq('id', queueId)
        .eq('owner_id', auth.user.id)
        .maybeSingle();
      if (fetchErr) throw fetchErr;
      if (!existing) throw new Error('MUSE_NOT_FOUND: 対象の承認キューアイテムが見つかりません');
      if (existing.status !== 'approved') {
        throw new Error(`MUSE_NOT_APPROVED: 承認されていないアイテムは実行できません（現在の状態: ${existing.status}）`);
      }

      const { data: claimed, error: claimErr } = await auth.userClient
        .from('muse_approval_queue')
        .update({ status: 'executing', updated_at: new Date().toISOString() })
        .eq('id', queueId)
        .eq('owner_id', auth.user.id)
        .eq('status', 'approved')
        .select('*')
        .maybeSingle();
      if (claimErr) throw claimErr;
      if (!claimed) {
        throw new Error('MUSE_NOT_APPROVED: すでに実行中または承認されていません。');
      }
      actorLabel = auth.user.email || auth.user.id;
      actorType = 'user';
    }

    // 2. 外部送信が伴う場合は事前検証＆送信処理
    let externalResult: Record<string, any> = {};
    let externalError: string | null = null;

    try {
      const { data: prepData, error: prepErr } = await client.rpc('muse_api_prepare_send_execution', {
        p_key_hash: keyHashArg,
        p_queue_id: queueId,
      });
      if (prepErr) throw prepErr;

      const queueItem = (prepData as any)?.queue_item;
      const killSwitchPaused = Boolean((prepData as any)?.kill_switch_paused);
      const killSwitchReason = String((prepData as any)?.kill_switch_reason || '');
      const emailSettings = (prepData as any)?.email_settings || null;
      const resolvedRecipients: any[] = Array.isArray((prepData as any)?.recipients) ? (prepData as any).recipients : [];
      const payload = (queueItem?.draft_payload || {}) as Record<string, any>;

      if (queueItem?.action_type === 'inbox_reply') {
        if (killSwitchPaused) {
          throw new Error(`自動配信・送信の緊急停止（キルスイッチ）が有効のため送信を中止しました: ${killSwitchReason}`);
        }
        const channel = String(payload.channel || '').toLowerCase();
        const bodyText = String(payload.body || '');
        const recipientAddress = String(payload.recipientAddress || payload.threadId || '').trim();
        const contactId = payload.contactId && UUID_RE.test(String(payload.contactId)) ? String(payload.contactId) : null;
        const companyId = payload.companyId && UUID_RE.test(String(payload.companyId)) ? String(payload.companyId) : null;

        if (channel === 'email') {
          const subject = String(payload.subject || 'Re: お問い合わせありがとうございます');
          const { providerMessageId, sentBodyText, senderName, senderEmail, replyToEmail } = await sendSingleResendEmail({
            to: recipientAddress,
            subject,
            bodyText,
            contactId,
            isTransactional: true,
            emailSettings,
            createEmailUnsubscribeUrl: deps.createEmailUnsubscribeUrl,
          });
          await recordMuseSendArtifacts(
            client,
            {
              p_key_hash: keyHashArg,
              p_channel: 'email',
              p_contact_id: contactId,
              p_company_id: companyId,
              p_recipient_address: recipientAddress,
              p_subject: subject,
              p_body_text: sentBodyText,
              p_source_type: 'muse_inbox_reply',
              p_provider_message_id: providerMessageId,
              p_prospect_id: null,
              p_sender_name: senderName,
              p_sender_email: senderEmail,
              p_reply_to_email: replyToEmail,
            },
            userCtx,
          );
          try {
            await deps.onManualEmailSent?.({
              ownerId: queueItem?.owner_id || userCtx?.ownerId || null,
              contactId,
              recipientAddress,
              sourceType: 'muse_inbox_reply',
              sentAtIso: new Date().toISOString(),
            });
          } catch (stopErr) {
            console.warn('[Muse] Post-reply auto-education stop warning:', stopErr);
          }
          externalResult = { channel: 'email', recipientAddress, providerMessageId };
        } else if (channel === 'line') {
          const { providerMessageId } = await sendSingleLinePush({
            lineUserId: recipientAddress,
            bodyText,
            retryKey: `muse-reply-${queueId}`,
          });
          await recordMuseSendArtifacts(
            client,
            {
              p_key_hash: keyHashArg,
              p_channel: 'line',
              p_contact_id: contactId,
              p_company_id: companyId,
              p_recipient_address: recipientAddress,
              p_subject: '',
              p_body_text: bodyText,
              p_source_type: 'muse_inbox_reply',
              p_provider_message_id: providerMessageId,
              p_prospect_id: null,
            },
            userCtx,
          );
          externalResult = { channel: 'line', recipientAddress, providerMessageId };
        } else {
          throw new Error(`未対応の返信チャネルです (${channel})`);
        }
      } else if (queueItem?.action_type === 'sales_outreach') {
        if (killSwitchPaused) {
          throw new Error(`自動配信・送信の緊急停止（キルスイッチ）が有効のため営業送信を中止しました: ${killSwitchReason}`);
        }
        const channel = String(payload.channel || 'email').toLowerCase();
        const subject = String(payload.subject || '');
        const bodyTemplate = String(payload.body || '');

        const recipients =
          resolvedRecipients.length > 0
            ? resolvedRecipients
            : Array.isArray(payload.recipients)
              ? payload.recipients
              : [];

        if (recipients.length === 0) {
          throw new Error('送信対象の受信者リストが空のため送信できません。');
        }

        let sentCount = 0;
        let skippedCount = 0;
        const details: Array<{ target: string; status: string; message?: string }> = [];

        for (let i = 0; i < recipients.length; i++) {
          const rec = recipients[i] || {};
          const companyName = String(rec.companyName || '').trim() || '貴社';
          const contactName = String(rec.contactName || '').trim() || 'ご担当者様';
          const bodyText = bodyTemplate
            .replace(/\{\{\s*company_name\s*\}\}|\{(?:company_name|会社名|企業名|法人名)\}/g, companyName)
            .replace(/\{\{\s*(?:contact_name|recipient_name)\s*\}\}|\{(?:contact_name|recipient_name|name|お名前|氏名|宛名)\}/g, contactName);

          const contactId = rec.contactId && UUID_RE.test(String(rec.contactId)) ? String(rec.contactId) : null;
          const companyId = rec.companyId && UUID_RE.test(String(rec.companyId)) ? String(rec.companyId) : null;
          const prospectId = rec.prospectId ? String(rec.prospectId) : null;

          if (channel === 'email') {
            const toEmail = String(rec.email || '').trim();
            if (!toEmail || rec.emailConsentStatus === 'opted_out') {
              skippedCount += 1;
              details.push({
                target: toEmail || companyName || `recipient_${i}`,
                status: 'skipped',
                message: rec.emailConsentStatus === 'opted_out' ? '配信停止済み' : 'メールアドレス未設定',
              });
              continue;
            }
            const { providerMessageId, sentBodyText, senderName, senderEmail, replyToEmail } = await sendSingleResendEmail({
              to: toEmail,
              subject,
              bodyText,
              contactId,
              isTransactional: false,
              emailSettings,
              createEmailUnsubscribeUrl: deps.createEmailUnsubscribeUrl,
            });
            await recordMuseSendArtifacts(
              client,
              {
                p_key_hash: keyHashArg,
                p_channel: 'email',
                p_contact_id: contactId,
                p_company_id: companyId,
                p_recipient_address: toEmail,
                p_subject: subject,
                p_body_text: sentBodyText,
                p_source_type: 'muse_sales_outreach',
                p_provider_message_id: providerMessageId,
                p_prospect_id: prospectId,
                p_sender_name: senderName,
                p_sender_email: senderEmail,
                p_reply_to_email: replyToEmail,
              },
              userCtx,
            );
            sentCount += 1;
            details.push({ target: toEmail, status: 'sent', message: providerMessageId });
          } else if (channel === 'line') {
            const luid = String(rec.lineUserId || '').trim();
            if (!luid) {
              skippedCount += 1;
              details.push({ target: companyName || `recipient_${i}`, status: 'skipped', message: 'LINE ID未紐付け' });
              continue;
            }
            const { providerMessageId } = await sendSingleLinePush({
              lineUserId: luid,
              bodyText,
              retryKey: `muse-outreach-${queueId}-${i}`,
            });
            await recordMuseSendArtifacts(
              client,
              {
                p_key_hash: keyHashArg,
                p_channel: 'line',
                p_contact_id: contactId,
                p_company_id: companyId,
                p_recipient_address: luid,
                p_subject: '',
                p_body_text: bodyText,
                p_source_type: 'muse_sales_outreach',
                p_provider_message_id: providerMessageId,
                p_prospect_id: prospectId,
              },
              userCtx,
            );
            sentCount += 1;
            details.push({ target: luid, status: 'sent', message: providerMessageId });
          }
        }

        if (sentCount === 0) {
          throw new Error('送信可能な宛先が0件でした（配信停止済みまたは連絡先未設定）。');
        }
        externalResult = { channel, sentCount, skippedCount, details };
      } else if (queueItem?.action_type === 'document_send') {
        if (killSwitchPaused) {
          throw new Error(`自動配信・送信の緊急停止（キルスイッチ）が有効のため書類送信を中止しました: ${killSwitchReason}`);
        }
        const doc = ((prepData as any)?.document || null) as Record<string, any> | null;
        const docCompanyName = String((prepData as any)?.document_company_name || '').trim();
        const docContact = ((prepData as any)?.document_contact || null) as Record<string, any> | null;

        if (!doc || !doc.id) {
          throw new Error('送信対象の重要書類が見つかりません。');
        }
        const docNormStatus = normalizeDocumentStatus(doc.status);
        if (docNormStatus !== 'approved' && docNormStatus !== 'sent') {
          throw new Error('確定済み（approved / sent）の重要書類のみ送信できます。下書きは先に承認・確定してください。');
        }

        const toEmail = String(payload.recipientEmail || payload.recipientAddress || docContact?.email || '').trim();
        if (!EMAIL_RE.test(toEmail)) {
          throw new Error(`送信先メールアドレスが未設定または不正です (${toEmail || '空'})`);
        }

        const resolvedContactId =
          payload.contactId && UUID_RE.test(String(payload.contactId))
            ? String(payload.contactId)
            : doc.contact_id && UUID_RE.test(String(doc.contact_id))
              ? String(doc.contact_id)
              : null;
        const resolvedCompanyId =
          payload.companyId && UUID_RE.test(String(payload.companyId))
            ? String(payload.companyId)
            : doc.company_id && UUID_RE.test(String(doc.company_id))
              ? String(doc.company_id)
              : null;

        const subject = String(payload.subject || '').trim() || `【重要書類のご案内】${doc.title || '書類'}`;
        const bodyText = String(payload.body || '').trim();
        if (!bodyText) {
          throw new Error('送信メール本文が空のため送信できません。');
        }

        const attachPdf = payload.attachPdf !== false;
        const deliveryFormat = String(
          payload.deliveryFormat || (attachPdf ? 'pdf_attachment' : 'web_link'),
        ).trim();

        const attachments: Array<{ filename: string; content: string; content_type?: string }> = [];
        const safeTitle =
          String(doc.title || 'document')
            .replace(/[\r\n/\\:*?"<>|]/g, '_')
            .trim() || 'document';
        if (attachPdf || deliveryFormat === 'pdf_attachment' || deliveryFormat === 'both') {
          const pdfBuffer = await generateDocumentPdf(
            {
              id: String(doc.id),
              title: String(doc.title || '書類'),
              document_type: doc.document_type,
              body_html: doc.body_html || '',
              created_at: doc.created_at,
            },
            docCompanyName,
          );
          attachments.push({
            filename: `${safeTitle}.pdf`,
            content: pdfBuffer.toString('base64'),
            content_type: 'application/pdf',
          });
        }

        let embeddedHtmlSection = '';
        if (deliveryFormat === 'web_link' || deliveryFormat === 'both') {
          let docBaseUrl = 'https://corp.mstcorp.info';
          const candidateBase = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim();
          if (candidateBase) {
            try {
              const parsed = new URL(candidateBase);
              if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                docBaseUrl = parsed.origin;
              }
            } catch {
              // ignore invalid env URL and keep canonical base URL
            }
          }
          const docIdEnc = encodeURIComponent(String(doc.id));
          const viewUrl = `${docBaseUrl}/docs/${docIdEnc}`;
          const pdfDlUrl = `${docBaseUrl}/api/public/documents/${docIdEnc}/pdf?download=1`;
          const escapedTitle = escapeDocumentHtml(String(doc.title || '書類'));
          const safeDocBodyHtml = sanitizeDocumentBodyHtml(String(doc.body_html || ''))
            .replace(/https?:\/\/[^"'\s]+\/(?:apply|docs)\/preview|\/(?:apply|docs)\/preview/g, `${viewUrl}#apply-cta-section`);

          embeddedHtmlSection = [
            '<div style="margin:24px 0 12px 0;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;background-color:#ffffff;">',
            '  <div style="background-color:#f8fafc;border-bottom:1px solid #e2e8f0;padding:14px 18px;">',
            `    <div style="font-size:13px;font-weight:700;color:#0f172a;margin:0 0 10px 0;">送付書類：${escapedTitle}</div>`,
            '    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">',
            '      <tr>',
            '        <td style="padding:0 8px 0 0;">',
            `          <a href="${viewUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 16px;border-radius:7px;background-color:#059669;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;">Web上で内容を確認</a>`,
            '        </td>',
            '        <td style="padding:0;">',
            `          <a href="${pdfDlUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 16px;border-radius:7px;background-color:#ffffff;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-size:12px;font-weight:700;">PDFをダウンロード</a>`,
            '        </td>',
            '      </tr>',
            '    </table>',
            '  </div>',
            `  <div style="padding:20px;background-color:#ffffff;color:#0f172a;font-size:13px;line-height:1.7;">${safeDocBodyHtml}</div>`,
            '</div>',
          ].join('\n');
        }

        const { providerMessageId, sentBodyText, senderName, senderEmail, replyToEmail } = await sendSingleResendEmail({
          to: toEmail,
          subject,
          bodyText,
          contactId: resolvedContactId,
          isTransactional: true,
          emailSettings,
          embeddedHtmlSection: embeddedHtmlSection || undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
          createEmailUnsubscribeUrl: deps.createEmailUnsubscribeUrl,
        });

        await recordMuseSendArtifacts(
          client,
          {
            p_key_hash: keyHashArg,
            p_channel: 'email',
            p_contact_id: resolvedContactId,
            p_company_id: resolvedCompanyId,
            p_recipient_address: toEmail,
            p_subject: subject,
            p_body_text: sentBodyText,
            p_source_type: 'customer_document',
            p_provider_message_id: providerMessageId,
            p_prospect_id: null,
            p_sender_name: senderName,
            p_sender_email: senderEmail,
            p_reply_to_email: replyToEmail,
            p_document_id: String(doc.id),
          },
          userCtx,
        );
        try {
          await deps.onManualEmailSent?.({
            ownerId: queueItem?.owner_id || userCtx?.ownerId || null,
            contactId: resolvedContactId,
            recipientAddress: toEmail,
            sourceType: 'customer_document',
            sentAtIso: new Date().toISOString(),
          });
        } catch (stopErr) {
          console.warn('[Muse] Post-document-send auto-education stop warning:', stopErr);
        }

        externalResult = {
          channel: 'email',
          documentId: String(doc.id),
          title: String(doc.title || ''),
          recipientAddress: toEmail,
          providerMessageId,
          pdfAttached: attachments.length > 0,
          deliveryFormat,
        };
      } else if (queueItem?.action_type === 'personalized_sales_outreach') {
        if (killSwitchPaused) {
          throw new Error(
            `自動配信・送信の緊急停止（キルスイッチ）が有効のため個別化営業メール送信を中止しました: ${killSwitchReason}`,
          );
        }
        const resolvedTarget = resolvedRecipients[0] || {};
        const toEmail = String(
          resolvedTarget.email || payload.recipientEmail || payload.recipientAddress || '',
        ).trim();
        const consentStatus = String(
          resolvedTarget.emailConsentStatus || payload.emailConsentStatus || 'unknown',
        ).trim();
        if (!EMAIL_RE.test(toEmail)) {
          throw new Error(`送信先メールアドレスが未設定または不正です (${toEmail || '空'})`);
        }
        if (consentStatus === 'opted_out') {
          throw new Error(`宛先 (${toEmail}) は配信停止済みのため送信を中止しました。`);
        }

        const subject = String(payload.subject || '').trim();
        const bodyText = String(payload.body || '').trim();
        if (!subject || !bodyText) {
          throw new Error('送信メールの件名または本文が空のため送信できません。');
        }

        const resolvedContactId =
          resolvedTarget.contactId && UUID_RE.test(String(resolvedTarget.contactId))
            ? String(resolvedTarget.contactId)
            : payload.contactId && UUID_RE.test(String(payload.contactId))
              ? String(payload.contactId)
              : null;
        const resolvedCompanyId = resolvedTarget.companyId || payload.companyId || null;
        const resolvedProspectId = resolvedTarget.prospectId || payload.prospectId || null;

        const { providerMessageId, sentBodyText, senderName, senderEmail, replyToEmail } =
          await sendSingleResendEmail({
            to: toEmail,
            subject,
            bodyText,
            contactId: resolvedContactId,
            isTransactional: false,
            emailSettings,
            createEmailUnsubscribeUrl: deps.createEmailUnsubscribeUrl,
          });

        await recordMuseSendArtifacts(
          client,
          {
            p_key_hash: keyHashArg,
            p_channel: 'email',
            p_contact_id: resolvedContactId,
            p_company_id: resolvedCompanyId && UUID_RE.test(String(resolvedCompanyId)) ? String(resolvedCompanyId) : null,
            p_recipient_address: toEmail,
            p_subject: subject,
            p_body_text: sentBodyText,
            p_source_type: 'muse_sales_outreach',
            p_provider_message_id: providerMessageId,
            p_prospect_id: resolvedProspectId ? String(resolvedProspectId) : null,
            p_sender_name: senderName,
            p_sender_email: senderEmail,
            p_reply_to_email: replyToEmail,
          },
          userCtx,
        );

        externalResult = {
          channel: 'email',
          templateKey: payload.templateKey || null,
          recipientAddress: toEmail,
          prospectId: resolvedProspectId,
          contactId: resolvedContactId,
          companyId: resolvedCompanyId,
          providerMessageId,
        };
      }
    } catch (sendErr: any) {
      externalError = sendErr?.message || '送信処理でエラーが発生しました。';
    }

    // 3. DB適用・キュー完了/失敗確定・監査ログ・変更履歴の記録
    const { data: finalItem, error: completeErr } = await client.rpc('muse_api_apply_and_complete', {
      p_key_hash: keyHashArg,
      p_queue_id: queueId,
      p_actor: actorLabel,
      p_actor_type: actorType,
      p_external_result: externalResult,
      p_external_error: externalError,
    });

    if (completeErr) throw completeErr;

    const completedItem = (finalItem && typeof finalItem === 'object' ? finalItem : null) as Record<string, any> | null;
    if (
      !externalError &&
      completedItem?.action_type === 'contract_draft' &&
      String(completedItem?.execution_result?.status || '') === 'signed'
    ) {
      const contractId = String(completedItem?.execution_result?.contractId || '').trim();
      const resolvedContactId = String(completedItem?.execution_result?.contactId || '').trim() || null;
      if (contractId) {
        try {
          await deps.onContractSigned?.({
            ownerId: completedItem?.owner_id || userCtx?.ownerId || null,
            contactId: resolvedContactId,
            contractId,
          });
        } catch (hookErr) {
          console.warn('[Muse] Post-contract-signed automation warning:', hookErr);
        }
      }
    }

    return { queueItem: finalItem, externalError };
  }

  router.post('/api/muse/queue/:id/approve', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const queueId = String(req.params.id || '').trim();
    if (!UUID_RE.test(queueId)) {
      return res.status(400).json({ error: 'キューIDが不正です。' });
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const executeNow = Boolean(req.body?.executeNow);

    const { data: existing, error: fetchErr } = await auth.userClient
      .from('muse_approval_queue')
      .select('id,action_type,title,status')
      .eq('id', queueId)
      .eq('owner_id', auth.user.id)
      .maybeSingle();

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!existing) return res.status(404).json({ error: '対象の承認キューアイテムが見つかりません。' });
    if (existing.status !== 'pending' && existing.status !== 'failed') {
      return res.status(409).json({
        error: `このアイテムは現在の状態（${existing.status}）からは承認できません。`,
      });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await auth.userClient
      .from('muse_approval_queue')
      .update({
        status: 'approved',
        approved_by: auth.user.id,
        approved_at: nowIso,
        resolution_note: note || null,
        error_message: null,
        updated_at: nowIso,
      })
      .eq('id', queueId)
      .eq('owner_id', auth.user.id)
      .select('*')
      .single();

    if (updateErr || !updated) {
      return res.status(500).json({ error: updateErr?.message || '承認の更新に失敗しました。' });
    }

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      queue_item_id: queueId,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: existing.action_type,
      operation: 'approved',
      target_summary: existing.title,
      details: { note: note || null, executeNow },
    });

    if (executeNow) {
      try {
        const result = await executeApprovedQueueItem({
          auth: { mode: 'user_jwt', user: auth.user, userClient: auth.userClient },
          queueId,
        });
        if (result.externalError) {
          return res.status(502).json({
            queueItem: result.queueItem,
            error: result.externalError,
          });
        }
        return res.json({ queueItem: result.queueItem, executed: true });
      } catch (execErr) {
        return handleMuseError(res, execErr, '承認後の実行に失敗しました。');
      }
    }

    return res.json({ queueItem: updated, executed: false });
  });

  router.post('/api/muse/queue/:id/reject', async (req, res) => {
    const auth = await requireAuthenticatedUser(req, res);
    if (!auth) return;

    const queueId = String(req.params.id || '').trim();
    if (!UUID_RE.test(queueId)) {
      return res.status(400).json({ error: 'キューIDが不正です。' });
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

    const { data: existing, error: fetchErr } = await auth.userClient
      .from('muse_approval_queue')
      .select('id,action_type,title,status')
      .eq('id', queueId)
      .eq('owner_id', auth.user.id)
      .maybeSingle();

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!existing) return res.status(404).json({ error: '対象の承認キューアイテムが見つかりません。' });
    if (existing.status === 'executed') {
      return res.status(409).json({ error: '実行済みのアイテムは却下できません。' });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await auth.userClient
      .from('muse_approval_queue')
      .update({
        status: 'rejected',
        rejected_by: auth.user.id,
        rejected_at: nowIso,
        resolution_note: note || null,
        updated_at: nowIso,
      })
      .eq('id', queueId)
      .eq('owner_id', auth.user.id)
      .select('*')
      .single();

    if (updateErr || !updated) {
      return res.status(500).json({ error: updateErr?.message || '却下の更新に失敗しました。' });
    }

    await auth.userClient.from('muse_execution_logs').insert({
      owner_id: auth.user.id,
      queue_item_id: queueId,
      actor: auth.user.email || auth.user.id,
      actor_type: 'user',
      action_type: existing.action_type,
      operation: 'rejected',
      target_summary: existing.title,
      details: { note: note || null },
    });

    return res.json({ queueItem: updated });
  });

  // ===========================================================================
  // 4. 承認済みアイテムの実行（write専用キー または OSユーザーJWT、approved必須）
  // ===========================================================================
  const handleExecuteQueueItem = async (req: Request, res: Response) => {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: false });
    if (!auth) return;

    const queueId = String(req.params.id || '').trim();
    if (!UUID_RE.test(queueId)) {
      return res.status(400).json({ error: '実行対象のキューIDが不正です。' });
    }

    try {
      const result = await executeApprovedQueueItem({ auth, queueId });
      if (result.externalError) {
        return res.status(502).json({
          queueItem: result.queueItem,
          error: result.externalError,
        });
      }
      return res.json({ queueItem: result.queueItem, executed: true });
    } catch (err) {
      return handleMuseError(res, err, '承認済みアイテムの実行に失敗しました。');
    }
  };

  router.post('/api/muse/execute/:id', handleExecuteQueueItem);
  router.post('/api/muse/queue/:id/execute', handleExecuteQueueItem);

  // ===========================================================================
  // 5. キュー項目の削除・一括整理（executed / failed / rejected のみ削除可、pending等は不可）
  // ===========================================================================
  const handleBulkCleanupQueue = async (req: Request, res: Response) => {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: false });
    if (!auth) return;

    const rawStatuses = req.body?.statuses ?? req.query?.statuses;
    const norm = normalizeMuseQueueCleanupStatuses(rawStatuses);
    if (!norm.ok) {
      return res.status(400).json({ error: norm.error });
    }

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_cleanup_queue', {
          p_key_hash: auth.keyHash,
          p_statuses: norm.statuses,
        });
        if (error) return handleMuseError(res, error, '承認キューの一括削除に失敗しました。');
        return res.json(data);
      }

      const { data: deletedRows, error: delErr } = await auth.userClient
        .from('muse_approval_queue')
        .delete()
        .eq('owner_id', auth.user.id)
        .in('status', norm.statuses)
        .select('id,action_type,title,status');

      if (delErr) {
        return res.status(500).json({ error: formatMuseDbError(delErr, '承認キューの一括削除に失敗しました。') });
      }

      const items = Array.isArray(deletedRows) ? deletedRows : [];
      const deletedIds = items.map((row: any) => row.id);
      const byStatus: Record<string, number> = {};
      for (const s of norm.statuses) {
        byStatus[s] = 0;
      }
      for (const row of items) {
        const st = String((row as any).status || '');
        if (st) byStatus[st] = (byStatus[st] || 0) + 1;
      }

      if (items.length > 0) {
        await auth.userClient.from('muse_execution_logs').insert({
          owner_id: auth.user.id,
          queue_item_id: null,
          actor: auth.user.email || auth.user.id,
          actor_type: 'user',
          action_type: 'queue_cleanup',
          operation: 'queue_bulk_deleted',
          target_summary: `承認キュー一括整理（${items.length}件削除）`,
          details: {
            deletedCount: items.length,
            statuses: norm.statuses,
            byStatus,
            deletedIds,
          },
        });
      }

      return res.json({
        deletedCount: items.length,
        deletedIds,
        statuses: norm.statuses,
        byStatus,
      });
    } catch (err) {
      return handleMuseError(res, err, '承認キューの一括削除に失敗しました。');
    }
  };

  router.post('/api/muse/queue/cleanup', handleBulkCleanupQueue);
  router.delete('/api/muse/queue', handleBulkCleanupQueue);

  router.delete('/api/muse/queue/:id', async (req, res) => {
    const auth = await resolveWriteAuth(req, res, { requireMuseKey: false });
    if (!auth) return;

    const queueId = String(req.params.id || '').trim();
    if (!UUID_RE.test(queueId)) {
      return res.status(400).json({ error: '削除対象のキューIDが不正です。' });
    }

    try {
      if (auth.mode === 'muse_key') {
        const { data, error } = await auth.anonClient.rpc('muse_api_delete_queue_item', {
          p_key_hash: auth.keyHash,
          p_queue_id: queueId,
        });
        if (error) return handleMuseError(res, error, 'キュー項目の削除に失敗しました。');
        return res.json(data);
      }

      const { data: existing, error: fetchErr } = await auth.userClient
        .from('muse_approval_queue')
        .select('id,action_type,title,status')
        .eq('id', queueId)
        .eq('owner_id', auth.user.id)
        .maybeSingle();

      if (fetchErr) {
        return res.status(500).json({ error: formatMuseDbError(fetchErr, 'キュー項目の取得に失敗しました。') });
      }
      if (!existing) {
        return res.status(404).json({ error: '対象のキュー項目が見つかりません。' });
      }

      if (!isMuseQueueStatusDeletable(existing.status)) {
        const msg =
          existing.status === 'pending'
            ? '承認待ちの項目は削除できません。先に承認または却下してください。'
            : `この状態（${existing.status}）の項目は削除できません。実行済み・実行失敗・却下の項目のみ削除できます。`;
        return res.status(409).json({ error: msg });
      }

      const { data: deleted, error: delErr } = await auth.userClient
        .from('muse_approval_queue')
        .delete()
        .eq('id', queueId)
        .eq('owner_id', auth.user.id)
        .in('status', ['executed', 'failed', 'rejected'])
        .select('id,action_type,title,status')
        .maybeSingle();

      if (delErr) {
        return res.status(500).json({ error: formatMuseDbError(delErr, 'キュー項目の削除に失敗しました。') });
      }
      if (!deleted) {
        return res.status(409).json({ error: '項目を削除できませんでした。最新の状態を再読み込みしてください。' });
      }

      await auth.userClient.from('muse_execution_logs').insert({
        owner_id: auth.user.id,
        queue_item_id: null,
        actor: auth.user.email || auth.user.id,
        actor_type: 'user',
        action_type: existing.action_type,
        operation: 'queue_deleted',
        target_summary: existing.title,
        details: {
          queueItemId: existing.id,
          status: existing.status,
        },
      });

      return res.json({
        deletedId: deleted.id,
        status: deleted.status,
        title: deleted.title,
      });
    } catch (err) {
      return handleMuseError(res, err, 'キュー項目の削除に失敗しました。');
    }
  });

  return router;
}
