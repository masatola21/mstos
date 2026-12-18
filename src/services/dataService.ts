import { getSupabase, getAuthHeaders } from '../lib/supabaseClient';
import { TableKey, Company, Product, Lead, Prospect, Deal, Customer, Diagnosis, AiReport, DiagnosisStatus } from '../types/database';
import { executeDealWonAutomation } from './dealWonAutomationService';
import { matrixService } from './matrixService';
import { deduceLeadInquiryType } from '../utils/leadClassification';
import { fetchAllDiagnosisSubmissions, summarizeDiagnosisSubmissions } from '../utils/diagnosisCountHelpers';
import {
  resolveNonDowngradingLeadStatus,
  resolveNonDowngradingDealStatus,
  appendUniqueNote,
  getLeadStatusRank,
  getDealStatusRank,
  sortCrmRowsForCanonical,
  buildConsolidatedCrmPatch,
  planDuplicateCrmConsolidations,
} from '../utils/crmPipelineFlow';
import { resolveAutoDocumentTypeForDealStage } from '../utils/pipelineHandoff';

export type ErrorType = 'PERMISSION_DENIED' | 'SCHEMA_MISMATCH' | 'CONNECTION_ERROR' | 'NOT_CONFIGURED' | 'UNKNOWN';

export interface DataFetchError {
  type: ErrorType;
  message: string;
  originalError?: any;
}

export function parseSupabaseError(error: any): DataFetchError {
  if (!error) return { type: 'UNKNOWN', message: '不明なエラーが発生しました。' };
  
  const msg = error.message || String(error);
  const code = error.code || '';

  // RLS / 権限エラー
  if (
    code === '42501' ||
    msg.toLowerCase().includes('row-level security') ||
    msg.toLowerCase().includes('permission denied') ||
    msg.toLowerCase().includes('jwt') ||
    error.status === 401 ||
    error.status === 403
  ) {
    return {
      type: 'PERMISSION_DENIED',
      message: 'データベースのアクセス権限（RLSポリシー）が不足しています。社内ログイン中か、テーブルのRLSポリシーが authenticated に設定されているか確認してください。',
      originalError: error,
    };
  }

  // スキーマ・テーブル不一致
  if (code === '42P01' || code === '42703' || msg.includes('does not exist') || msg.includes('column')) {
    return {
      type: 'SCHEMA_MISMATCH',
      message: `データベースのスキーマ・列名を確認してください: ${msg}`,
      originalError: error,
    };
  }

  // 接続エラー・ネットワーク
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed')) {
    return {
      type: 'CONNECTION_ERROR',
      message: 'Supabaseサーバーへの接続に失敗しました。URLまたはネットワーク環境をご確認ください。',
      originalError: error,
    };
  }

  return {
    type: 'UNKNOWN',
    message: msg,
    originalError: error,
  };
}

export async function fetchTableCounts(): Promise<{ counts: Record<TableKey, number>; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      counts: { companies: 0, contacts: 0, prospects: 0, leads: 0, products: 0, deals: 0, customers: 0 },
      error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' }
    };
  }

  const tables: TableKey[] = ['companies', 'contacts', 'prospects', 'leads', 'products', 'deals', 'customers'];
  const counts: Record<TableKey, number> = { companies: 0, contacts: 0, prospects: 0, leads: 0, products: 0, deals: 0, customers: 0 };
  let detectedError: DataFetchError | undefined;

  for (const table of tables) {
    try {
      if (table === 'products') {
        const sampleIds = matrixService.SAMPLE_RECORD_IDS?.products || new Set(['prd-sys-01', 'prd-ret-02', 'prd-med-04', 'prd-dig-03']);
        const { data: prodRows, error } = await supabase.from('products').select('id');
        if (error) {
          if (!detectedError) detectedError = parseSupabaseError(error);
          counts.products = 0;
        } else {
          counts.products = (prodRows || []).filter((r: any) => !sampleIds.has(String(r?.id || ''))).length;
        }
        continue;
      }
      const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true });
      if (error) {
        if (!detectedError) detectedError = parseSupabaseError(error);
        counts[table] = 0;
      } else {
        counts[table] = count || 0;
      }
    } catch (err) {
      if (!detectedError) detectedError = parseSupabaseError(err);
      counts[table] = 0;
    }
  }

  return { counts, error: detectedError };
}

const LOOKUP_CACHE_TTL_MS = 15_000;
type LookupCacheKey = 'companies' | 'products' | 'leads';
const lookupCache = new Map<LookupCacheKey, { data: any[]; expiresAt: number }>();
const lookupInflight = new Map<LookupCacheKey, Promise<any[]>>();

export function invalidateLookupCache(tableKey?: string) {
  if (!tableKey) {
    lookupCache.clear();
    return;
  }
  if (tableKey === 'companies' || tableKey === 'products' || tableKey === 'leads') {
    lookupCache.delete(tableKey);
  }
}

// 会社マスタ一覧取得（外部キー候補用・15秒キャッシュ＋重複リクエスト集約）
export async function fetchCompaniesList(): Promise<Company[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const now = Date.now();
  const cached = lookupCache.get('companies');
  if (cached && cached.expiresAt > now) {
    return cached.data as Company[];
  }
  const existing = lookupInflight.get('companies');
  if (existing) {
    return (await existing) as Company[];
  }

  const promise = (async () => {
    try {
      let { data, error } = await supabase
        .from('companies')
        .select('id, company_name, industry, contact_name, website, email, phone, social_account, postal_code, address, created_at, updated_at')
        .order('company_name', { ascending: true });
      if (error) {
        const fallback = await supabase.from('companies').select('*').order('company_name', { ascending: true });
        data = fallback.data;
      }
      const list = (data as Company[]) || [];
      lookupCache.set('companies', { data: list, expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS });
      return list;
    } catch {
      return [];
    } finally {
      lookupInflight.delete('companies');
    }
  })();

  lookupInflight.set('companies', promise);
  return (await promise) as Company[];
}

// 商品マスタ一覧取得（外部キー候補用・15秒キャッシュ＋重複リクエスト集約）
export async function fetchProductsList(): Promise<Product[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const now = Date.now();
  const cached = lookupCache.get('products');
  if (cached && cached.expiresAt > now) {
    return cached.data as Product[];
  }
  const existing = lookupInflight.get('products');
  if (existing) {
    return (await existing) as Product[];
  }

  const promise = (async () => {
    try {
      let { data, error } = await supabase
        .from('products')
        .select('id, product_name, product_type, phase, pricing_model, price_range_max, price_note, initial_fee, monthly_fee, description, status, created_at, updated_at')
        .order('product_name', { ascending: true });
      if (error) {
        const fallback = await supabase.from('products').select('*').order('product_name', { ascending: true });
        data = fallback.data;
      }
      if (!data) return [];
      const sampleIds = matrixService.SAMPLE_RECORD_IDS?.products || new Set(['prd-sys-01', 'prd-ret-02', 'prd-med-04', 'prd-dig-03']);
      const localProducts = matrixService.loadProducts();
      const localMap = new Map(localProducts.map(p => [p.id, p]));
      const list = (data as Product[])
        .filter(item => !sampleIds.has(String(item.id)))
        .map(item => {
          const local = localMap.get(String(item.id));
          return {
            ...item,
            pricing_model: item.pricing_model || local?.pricingModel || 'fixed',
            price_range_max: item.price_range_max ?? local?.priceRangeMax ?? null,
            price_note: item.price_note || local?.priceNote || null,
          };
        });
      lookupCache.set('products', { data: list, expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS });
      return list;
    } catch {
      return [];
    } finally {
      lookupInflight.delete('products');
    }
  })();

  lookupInflight.set('products', promise);
  return (await promise) as Product[];
}

// リード一覧取得（外部キー候補用・15秒キャッシュ＋重複リクエスト集約）
export async function fetchLeadsList(): Promise<Lead[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const now = Date.now();
  const cached = lookupCache.get('leads');
  if (cached && cached.expiresAt > now) {
    return cached.data as Lead[];
  }
  const existing = lookupInflight.get('leads');
  if (existing) {
    return (await existing) as Lead[];
  }

  const promise = (async () => {
    try {
      let { data, error } = await supabase
        .from('leads')
        .select('id, company_id, contact_id, line_user_id, source, service_type, inquiry_type, interested_product_id, status, priority_channel, first_registered_at, last_contacted_at, next_action_at, meeting_date, meeting_start_time, report_url, email_step, notes, created_at, updated_at')
        .order('created_at', { ascending: false });
      if (error) {
        const fallback = await supabase.from('leads').select('*').order('created_at', { ascending: false });
        data = fallback.data;
      }
      const list = (data as Lead[]) || [];
      lookupCache.set('leads', { data: list, expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS });
      return list;
    } catch {
      return [];
    } finally {
      lookupInflight.delete('leads');
    }
  })();

  lookupInflight.set('leads', promise);
  return (await promise) as Lead[];
}

// 会社IDから既存顧客レコードを取得（重複チェック用）
export async function fetchCustomerByCompanyId(companyId: string): Promise<Customer | null> {
  const supabase = getSupabase();
  if (!supabase || !companyId) return null;
  try {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('company_id', companyId)
      .maybeSingle();
    if (error || !data) return null;
    return data as Customer;
  } catch {
    return null;
  }
}

// テーブルごとに画面表示・編集で必要な主要カラムを定義（全件・全カラム取得の抑制）
const TABLE_SELECT_COLUMNS: Record<TableKey, string> = {
  companies: 'id, company_name, industry, contact_name, website, email, phone, social_account, postal_code, address, created_at, updated_at',
  contacts: 'id, company_id, full_name, email, phone, role_title, preferred_channel, line_user_id, source, notes, created_at, updated_at',
  prospects: 'id, company_id, source, approach_method, recommended_product_id, status, reply_flag, last_reply_at, registered_at, email_step, memo, ai_score, ai_reason, target_flag, created_at, updated_at',
  leads: 'id, company_id, contact_id, line_user_id, source, service_type, inquiry_type, interested_product_id, status, priority_channel, first_registered_at, last_contacted_at, next_action_at, meeting_date, meeting_start_time, report_url, email_step, notes, created_at, updated_at',
  products: 'id, product_name, product_type, phase, pricing_model, price_range_max, price_note, initial_fee, monthly_fee, description, status, created_at, updated_at',
  deals: 'id, company_id, lead_id, product_id, deal_name, proposal_plan_name, total_amount, amount, proposal_status, stage, status, probability, close_date, meeting_date, next_followup_at, memo, created_at, updated_at',
  customers: 'id, company_id, contract_status, monthly_revenue, ltv, started_at, renewal_date, status, memo, created_at, updated_at',
};

// テーブルデータ取得＋外部キーリレーション情報結合
export async function fetchTableData(
  tableKey: TableKey
): Promise<{ data: any[]; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { data: [], error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    // 基本クエリ（画面で必要なカラムのみ指定）
    const columns = TABLE_SELECT_COLUMNS[tableKey] || '*';
    let data: any[] | null = null;
    let error: any = null;

    if (tableKey === 'leads') {
      // ダッシュボードと件数・空状態を揃えるため、反響リードはページ単位で全件取得する。
      const pageSize = 1000;
      const allRows: any[] = [];
      for (let offset = 0; ; offset += pageSize) {
        let page = await supabase.from(tableKey).select(columns)
          .order('created_at', { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (page.error && (page.error.code === '42703' || page.error.message?.includes('column') || page.error.message?.includes('schema cache'))) {
          page = await supabase.from(tableKey).select('*')
            .order('created_at', { ascending: false })
            .range(offset, offset + pageSize - 1);
        }
        if (page.error) {
          error = page.error;
          break;
        }
        const rows = page.data || [];
        allRows.push(...rows);
        if (rows.length < pageSize) break;
      }
      if (!error) data = allRows;
    } else {
      let query = supabase.from(tableKey).select(columns).order('created_at', { ascending: false });
      const result = (await query.limit(1000)) as { data: any[] | null; error: any };
      data = result.data;
      error = result.error;

      // リモートDBに未マイグレーションの列がある場合は select('*') で安全にフォールバック取得
      if (error && (error.code === '42703' || error.message?.includes('column') || error.message?.includes('schema cache'))) {
        const fallback = (await supabase.from(tableKey).select('*').order('created_at', { ascending: false }).limit(1000)) as { data: any[] | null; error: any };
        if (!fallback.error) {
          data = fallback.data;
          error = null;
        }
      }
    }

    if (error) {
      return { data: [], error: parseSupabaseError(error) };
    }

    if (!data || data.length === 0) {
      return { data: [] };
    }

    // 関連テーブルのルックアップを行い、会社名や商品名を人間に見やすい形で付与
    let enrichedData: any[] = [...data];

    if (tableKey === 'products') {
      const sampleIds = matrixService.SAMPLE_RECORD_IDS?.products || new Set(['prd-sys-01', 'prd-ret-02', 'prd-med-04', 'prd-dig-03']);
      const localProducts = matrixService.loadProducts();
      const localMap = new Map(localProducts.map(p => [p.id, p]));
      enrichedData = enrichedData
        .filter(item => !sampleIds.has(String(item.id)))
        .map(item => {
          const local = localMap.get(String(item.id));
          return {
            ...item,
            pricing_model: item.pricing_model || local?.pricingModel || 'fixed',
            price_range_max: item.price_range_max ?? local?.priceRangeMax ?? null,
            price_note: item.price_note || local?.priceNote || null,
          };
        });
    }

    if (['contacts', 'prospects', 'leads', 'deals', 'customers'].includes(tableKey)) {
      const companies = await fetchCompaniesList();
      const compMap = new Map(companies.map(c => [String(c.id), c]));
      enrichedData = enrichedData.map(item => ({
        ...item,
        company: compMap.get(String(item.company_id)),
      }));
    }

    if (tableKey === 'leads') {
      const contactIds = Array.from(new Set(data.map(item => item.contact_id).filter(Boolean)));
      let contactMap = new Map<string, any>();
      if (contactIds.length > 0) {
        try {
          const { data: contactsData } = await supabase
            .from('contacts')
            .select('id, full_name, email, phone, company_id')
            .in('id', contactIds);
          if (contactsData) {
            contactMap = new Map(contactsData.map((c: any) => [String(c.id), c]));
          }
        } catch (e) {
          console.warn('[dataService] Failed to load contacts for leads:', e);
        }
      }

      enrichedData = enrichedData.map(item => {
        const contact = item.contact_id ? contactMap.get(String(item.contact_id)) : undefined;
        const notes = String(item.notes || '');
        const emailMatch = notes.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        const nameMatch = notes.match(/(?:回答者|申込時の氏名|氏名|担当者)[:：]\s*([^\s(（\n]+)/);
        const phoneMatch = notes.match(/(?:0\d{1,4}-?\d{1,4}-?\d{4})/);

        const contactName = contact?.full_name || (nameMatch ? nameMatch[1] : '');
        const email = contact?.email || (emailMatch ? emailMatch[0] : '');
        const rawPhone = contact?.phone || (phoneMatch ? phoneMatch[0] : '');
        // 電話番号バリデーション：数字が7桁以上含まれている場合のみ有効とする（名前等の混入を完全防止）
        const phone = rawPhone && rawPhone.replace(/\D/g, '').length >= 7 ? rawPhone : '';

        // 希望内容（問い合わせ種別）の自動判定・自動反映
        const deducedInquiryType = deduceLeadInquiryType(item);

        return {
          ...item,
          contact,
          contact_name: contactName,
          email,
          phone,
          inquiry_type: deducedInquiryType,
        };
      });
    }

    if (tableKey === 'deals') {
      const [products, leads] = await Promise.all([
        fetchProductsList(),
        fetchLeadsList(),
      ]);
      const prodMap = new Map(products.map(p => [String(p.id), p]));
      const leadMap = new Map(leads.map(l => [String(l.id), l]));

      enrichedData = enrichedData.map(item => ({
        ...item,
        product: item.product_id ? prodMap.get(String(item.product_id)) : undefined,
        lead: item.lead_id ? leadMap.get(String(item.lead_id)) : undefined,
      }));
    }

    return { data: enrichedData };
  } catch (err: any) {
    return { data: [], error: parseSupabaseError(err) };
  }
}

// レコードは参照関係を壊さない場合に限り削除する。参照確認エラー時は安全のため削除を中止する。
const TABLE_REFERENCE_CHECKS: Partial<Record<TableKey, Array<{ table: string; field: string }>>> = {
  companies: [
    { table: 'contacts', field: 'company_id' }, { table: 'prospects', field: 'company_id' },
    { table: 'leads', field: 'company_id' }, { table: 'deals', field: 'company_id' },
    { table: 'customers', field: 'company_id' }, { table: 'diagnoses', field: 'company_id' },
    { table: 'customer_contracts', field: 'company_id' }, { table: 'customer_invoices', field: 'company_id' },
    { table: 'customer_documents', field: 'company_id' }, { table: 'customer_service_engagements', field: 'company_id' },
  ],
  contacts: [{ table: 'communication_outbox', field: 'recipient_contact_id' }],
  prospects: [],
  leads: [{ table: 'deals', field: 'lead_id' }, { table: 'diagnoses', field: 'lead_id' }],
  products: [
    { table: 'deals', field: 'product_id' }, { table: 'customer_contracts', field: 'product_id' },
    { table: 'customer_invoices', field: 'product_id' }, { table: 'prospects', field: 'recommended_product_id' },
    { table: 'leads', field: 'interested_product_id' }, { table: 'ai_reports', field: 'recommended_product_id' },
  ],
  deals: [
    { table: 'customer_contracts', field: 'deal_id' }, { table: 'customer_documents', field: 'deal_id' },
    { table: 'communication_outbox', field: 'deal_id' },
  ],
  customers: [
    { table: 'customer_contracts', field: 'company_id' }, { table: 'customer_invoices', field: 'company_id' },
    { table: 'customer_documents', field: 'company_id' }, { table: 'customer_service_engagements', field: 'company_id' },
  ],
};

// スキーマエラーから未存在の列名を抽出するヘルパー
function extractMissingColumn(error: any): string | null {
  if (!error) return null;
  const msg = error.message || String(error);
  // PostgREST: Could not find the 'xyz' column of 'table' in the schema cache
  const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch) return pgrstMatch[1];

  // PostgreSQL: column "xyz" of relation "table" does not exist
  const pgMatch1 = msg.match(/column "([^"]+)" of relation/i);
  if (pgMatch1) return pgMatch1[1];

  // PostgreSQL: column table.xyz does not exist OR column xyz does not exist
  const pgMatch2 = msg.match(/column (?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+) does not exist/i);
  if (pgMatch2) return pgMatch2[1];

  return null;
}

function emitCrmDataChanged(detail: {
  tableKey?: string;
  deletedContractIds?: string[];
  deletedInvoiceIds?: string[];
  clearedAllOps?: boolean;
}) {
  invalidateLookupCache(detail.clearedAllOps ? undefined : detail.tableKey);
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('mst:crm-data-changed', { detail }));
    window.dispatchEvent(new CustomEvent('mst:documents-changed'));
  } catch {
    // ignore event dispatch errors in non-browser tests
  }
}

export async function deleteTableRecord(
  tableKey: TableKey,
  record: { id: string | number; company_id?: string | null },
  options?: { force?: boolean; deleteDocuments?: boolean; deleteLinkedCrm?: boolean },
): Promise<{ error?: DataFetchError; blockedBy?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };

  const shouldUseServerCascade = Boolean(options?.deleteDocuments || options?.deleteLinkedCrm);

  try {
    if (shouldUseServerCascade) {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        const params = new URLSearchParams({
          force: options?.force ? 'true' : 'false',
          deleteDocuments: options?.deleteDocuments ? 'true' : 'false',
          deleteLinkedCrm: options?.deleteLinkedCrm ? 'true' : 'false',
        });
        const resp = await fetch(`/api/admin/tables/${encodeURIComponent(tableKey)}/records/${encodeURIComponent(String(record.id))}?${params.toString()}`, {
          method: 'DELETE',
          headers,
        });
        if (resp.ok) {
          const okJson = await resp.json().catch(() => ({}));
          if (tableKey === 'products') {
            const prodId = String(record.id);
            matrixService.deleteProduct(prodId);
            await supabase.from('mst_managed_products').delete().eq('id', prodId);
          }
          emitCrmDataChanged({
            tableKey,
            deletedContractIds: Array.isArray(okJson?.deletedContractIds) ? okJson.deletedContractIds : [],
            deletedInvoiceIds: Array.isArray(okJson?.deletedInvoiceIds) ? okJson.deletedInvoiceIds : [],
          });
          return {};
        } else {
          const errJson = await resp.json().catch(() => null);
          if (errJson?.error) {
            return { error: { type: 'UNKNOWN', message: errJson.error } };
          }
        }
      } catch {
        // fall through to standard path
      }
    }

    if (options?.force && tableKey === 'products') {
      const prodId = String(record.id);
      // 関連テーブルの参照を安全に解除（NULL設定）
      await Promise.allSettled([
        supabase.from('deals').update({ product_id: null }).eq('product_id', prodId),
        supabase.from('customer_contracts').update({ product_id: null }).eq('product_id', prodId),
        supabase.from('customer_invoices').update({ product_id: null }).eq('product_id', prodId),
        supabase.from('prospects').update({ recommended_product_id: null }).eq('recommended_product_id', prodId),
        supabase.from('leads').update({ interested_product_id: null }).eq('interested_product_id', prodId),
        supabase.from('ai_reports').update({ recommended_product_id: null }).eq('recommended_product_id', prodId),
      ]);
    } else if (!options?.force) {
      for (const reference of TABLE_REFERENCE_CHECKS[tableKey] || []) {
        const { data, error } = await supabase
          .from(reference.table)
          .select('id')
          .eq(reference.field, tableKey === 'customers' ? record.company_id || record.id : record.id)
          .limit(1);
        if (error) {
          // リモートスキーマに対象テーブルや列が存在しない場合は参照なしとみなし安全にスキップ
          const errorMsg = (error.message || '').toLowerCase();
          const errorCode = error.code || '';
          if (
            errorCode === '42703' || // undefined_column
            errorCode === '42P01' || // undefined_table
            errorCode === 'PGRST204' ||
            errorCode === 'PGRST205' ||
            errorMsg.includes('does not exist') ||
            errorMsg.includes('could not find the') ||
            errorMsg.includes('schema cache')
          ) {
            continue;
          }
          return { error: parseSupabaseError(error) };
        }
        if (data?.length) {
          return { blockedBy: reference.table };
        }
      }
    }

    // 1. クライアント側からの直接削除を試行（forceなし通常削除時）
    if (!options?.force) {
      const { data, error } = await supabase.from(tableKey).delete().eq('id', record.id).select('id');
      if (!error && data && data.length > 0) {
        if (tableKey === 'products') {
          const prodId = String(record.id);
          matrixService.deleteProduct(prodId);
          await supabase.from('mst_managed_products').delete().eq('id', prodId);
        }
        emitCrmDataChanged({ tableKey });
        return {};
      }

      // 2. 既に削除済みかチェック（存在しない場合は正常終了とする）
      const { data: existingCheck } = await supabase.from(tableKey).select('id').eq('id', record.id).maybeSingle();
      if (!existingCheck) {
        if (tableKey === 'products') {
          const prodId = String(record.id);
          matrixService.deleteProduct(prodId);
          await supabase.from('mst_managed_products').delete().eq('id', prodId);
        }
        emitCrmDataChanged({ tableKey });
        return {};
      }
    }

    // 3. RLSポリシー等でクライアント側から削除できない場合、またはforce削除時のサーバーAPI呼び出し
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const params = new URLSearchParams({
        force: options?.force ? 'true' : 'false',
        deleteDocuments: options?.deleteDocuments ? 'true' : 'false',
        deleteLinkedCrm: options?.deleteLinkedCrm ? 'true' : 'false',
      });
      const resp = await fetch(`/api/admin/tables/${encodeURIComponent(tableKey)}/records/${encodeURIComponent(String(record.id))}?${params.toString()}`, {
        method: 'DELETE',
        headers,
      });
      if (resp.ok) {
        const okJson = await resp.json().catch(() => ({}));
        if (tableKey === 'products') {
          const prodId = String(record.id);
          matrixService.deleteProduct(prodId);
          await supabase.from('mst_managed_products').delete().eq('id', prodId);
        }
        emitCrmDataChanged({
          tableKey,
          deletedContractIds: Array.isArray(okJson?.deletedContractIds) ? okJson.deletedContractIds : [],
          deletedInvoiceIds: Array.isArray(okJson?.deletedInvoiceIds) ? okJson.deletedInvoiceIds : [],
        });
        return {};
      } else {
        const errJson = await resp.json().catch(() => null);
        if (errJson?.error) {
          return { error: { type: 'UNKNOWN', message: errJson.error } };
        }
      }
    } catch {
      // ネットワークエラー時は元の判定へフォールバック
    }

    return { error: { type: 'UNKNOWN', message: '削除対象が見つからないか、削除権限がありません。' } };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

export interface BulkDeleteResult {
  successCount: number;
  deletedIds: string[];
  failedCount: number;
  failedDetails: Array<{ id: string; reason: string }>;
  deletedContractIds?: string[];
  deletedInvoiceIds?: string[];
  error?: DataFetchError;
}

// 複数レコードの一括削除
export async function bulkDeleteTableRecords(
  tableKey: TableKey,
  ids: (string | number)[],
  options?: { force?: boolean; deleteDocuments?: boolean; deleteLinkedCrm?: boolean }
): Promise<BulkDeleteResult> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      successCount: 0,
      deletedIds: [],
      failedCount: ids.length,
      failedDetails: ids.map((id) => ({ id: String(id), reason: 'Supabaseが初期化されていません。' })),
      error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' },
    };
  }
  if (!ids.length) {
    return { successCount: 0, deletedIds: [], failedCount: 0, failedDetails: [] };
  }

  const stringIds = ids.map(String);

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    // サーバーサイド一括削除APIを直接呼び出し
    const resp = await fetch(`/api/admin/tables/${encodeURIComponent(tableKey)}/bulk-delete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ids: stringIds,
        force: options?.force ?? false,
        deleteDocuments: options?.deleteDocuments ?? false,
        deleteLinkedCrm: options?.deleteLinkedCrm ?? false,
      }),
    });

    if (resp.ok) {
      const resJson = await resp.json().catch(() => null);
      if (resJson && typeof resJson.count === 'number') {
        const deletedIds: string[] = Array.isArray(resJson.deletedIds)
          ? resJson.deletedIds.map(String)
          : stringIds.slice(0, resJson.count);

        if (tableKey === 'products') {
          for (const id of deletedIds) {
            matrixService.deleteProduct(String(id));
          }
        }

        const deletedContractIds = Array.isArray(resJson.deletedContractIds) ? resJson.deletedContractIds.map(String) : [];
        const deletedInvoiceIds = Array.isArray(resJson.deletedInvoiceIds) ? resJson.deletedInvoiceIds.map(String) : [];
        if (deletedIds.length > 0) {
          emitCrmDataChanged({ tableKey, deletedContractIds, deletedInvoiceIds });
        }

        return {
          successCount: resJson.count,
          deletedIds,
          failedCount: resJson.failedCount ?? (stringIds.length - resJson.count),
          failedDetails: resJson.failedDetails || [],
          deletedContractIds,
          deletedInvoiceIds,
        };
      }
    } else {
      const errJson = await resp.json().catch(() => null);
      if (errJson?.error) {
        return {
          successCount: 0,
          deletedIds: [],
          failedCount: stringIds.length,
          failedDetails: stringIds.map((id) => ({ id, reason: errJson.error })),
          error: { type: 'UNKNOWN', message: errJson.error },
        };
      }
    }

    // クライアント側フォールバック
    const { data, error } = await supabase.from(tableKey).delete().in('id', stringIds).select('id');
    if (error) {
      return {
        successCount: 0,
        deletedIds: [],
        failedCount: stringIds.length,
        failedDetails: stringIds.map((id) => ({ id, reason: error.message })),
        error: parseSupabaseError(error),
      };
    }
    const deletedIds = (data || []).map((r: any) => String(r.id));
    if (tableKey === 'products') {
      for (const id of deletedIds) {
        matrixService.deleteProduct(String(id));
      }
    }
    if (deletedIds.length > 0) {
      emitCrmDataChanged({ tableKey });
    }
    const deletedSet = new Set(deletedIds);
    return {
      successCount: deletedIds.length,
      deletedIds,
      failedCount: stringIds.length - deletedIds.length,
      failedDetails: stringIds
        .filter((id) => !deletedSet.has(id))
        .map((id) => ({ id, reason: '対象レコードが存在しないか削除権限がありません' })),
    };
  } catch (err: any) {
    return {
      successCount: 0,
      deletedIds: [],
      failedCount: stringIds.length,
      failedDetails: stringIds.map((id) => ({ id, reason: err?.message || '削除処理中にエラーが発生しました' })),
      error: parseSupabaseError(err),
    };
  }
}

// ダミーデータ一括初期化・全削除（依存関係順）
export async function cleanDummyData(
  targets: string[] = ['prospects', 'leads', 'deals', 'customers', 'companies', 'customer_documents']
): Promise<{
  success: boolean;
  deleted?: Record<string, number>;
  deletedContractIds?: string[];
  deletedInvoiceIds?: string[];
  error?: string;
}> {
  try {
    const supabase = getSupabase();
    const sessionData = await supabase?.auth.getSession();
    const token = sessionData?.data.session?.access_token;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const resp = await fetch('/api/admin/clean-dummy-data', {
      method: 'POST',
      headers,
      body: JSON.stringify({ targets }),
    });

    if (!resp.ok) {
      const errJson = await resp.json().catch(() => null);
      return { success: false, error: errJson?.error || 'データ一括削除に失敗しました。' };
    }

    const json = await resp.json();
    const deletedContractIds = Array.isArray(json.deletedContractIds) ? json.deletedContractIds.map(String) : [];
    const deletedInvoiceIds = Array.isArray(json.deletedInvoiceIds) ? json.deletedInvoiceIds.map(String) : [];
    emitCrmDataChanged({
      deletedContractIds,
      deletedInvoiceIds,
      clearedAllOps: targets.includes('customers') || targets.includes('companies'),
    });
    return {
      success: true,
      deleted: json.deleted,
      deletedContractIds,
      deletedInvoiceIds,
    };
  } catch (err: any) {
    return { success: false, error: err.message || '通信エラーが発生しました。' };
  }
}

export async function findExistingLeadForCompanyOrContact(
  companyId?: string | null,
  contactId?: string | null
): Promise<Lead | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const cleanContactId = contactId ? String(contactId).trim() : '';
  const cleanCompanyId = companyId ? String(companyId).trim() : '';

  if (cleanContactId) {
    const { data: byContact } = await supabase
      .from('leads')
      .select('*')
      .eq('contact_id', cleanContactId)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(10);
    if (byContact && byContact.length > 0) {
      return [...byContact].sort((a: any, b: any) => {
        const r = getLeadStatusRank(b.status) - getLeadStatusRank(a.status);
        if (r !== 0) return r;
        return new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime();
      })[0] as Lead;
    }
  }

  if (cleanCompanyId) {
    const { data: byCompany } = await supabase
      .from('leads')
      .select('*')
      .eq('company_id', cleanCompanyId)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20);
    if (byCompany && byCompany.length > 0) {
      return [...byCompany].sort((a: any, b: any) => {
        const r = getLeadStatusRank(b.status) - getLeadStatusRank(a.status);
        if (r !== 0) return r;
        return new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime();
      })[0] as Lead;
    }
  }

  return null;
}

export async function findExistingDealForCompanyOrLead(
  companyId?: string | null,
  leadId?: string | null
): Promise<Deal | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const cleanLeadId = leadId ? String(leadId).trim() : '';
  const cleanCompanyId = companyId ? String(companyId).trim() : '';

  if (cleanLeadId) {
    const { data: byLead } = await supabase
      .from('deals')
      .select('*')
      .eq('lead_id', cleanLeadId)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(10);
    if (byLead && byLead.length > 0) {
      return [...byLead].sort((a: any, b: any) => {
        const r = getDealStatusRank(b.proposal_status) - getDealStatusRank(a.proposal_status);
        if (r !== 0) return r;
        const wonDiff = (b.won_automation_completed_at ? 1 : 0) - (a.won_automation_completed_at ? 1 : 0);
        if (wonDiff !== 0) return wonDiff;
        return new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime();
      })[0] as Deal;
    }
  }

  if (cleanCompanyId) {
    const { data: byCompany } = await supabase
      .from('deals')
      .select('*')
      .eq('company_id', cleanCompanyId)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20);
    if (byCompany && byCompany.length > 0) {
      return [...byCompany].sort((a: any, b: any) => {
        const r = getDealStatusRank(b.proposal_status) - getDealStatusRank(a.proposal_status);
        if (r !== 0) return r;
        const wonDiff = (b.won_automation_completed_at ? 1 : 0) - (a.won_automation_completed_at ? 1 : 0);
        if (wonDiff !== 0) return wonDiff;
        return new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime();
      })[0] as Deal;
    }
  }

  return null;
}

function isIgnorableClientOptionalSchemaError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the') ||
    msg.includes('schema cache')
  );
}

async function safeClientRelinkChildTable(
  supabase: any,
  table: string,
  column: string,
  canonicalId: string,
  dupIds: string[]
): Promise<{ ok: boolean; reason?: string }> {
  if (!dupIds.length) return { ok: true };
  try {
    const { error } = await supabase.from(table).update({ [column]: canonicalId }).in(column, dupIds);
    if (!error || isIgnorableClientOptionalSchemaError(error)) {
      return { ok: true };
    }
    return { ok: false, reason: `${table}: ${parseSupabaseError(error).message}` };
  } catch (err: any) {
    return { ok: false, reason: `${table}: ${err?.message || '参照付け替えエラー'}` };
  }
}

export async function consolidateDuplicateCrmRows(
  tableKey: 'leads' | 'deals'
): Promise<{
  mergedCompanies: number;
  removedRows: number;
  error?: string;
}> {
  const supabase = getSupabase();
  if (!supabase) {
    return { mergedCompanies: 0, removedRows: 0, error: 'Supabaseが初期化されていません。' };
  }

  try {
    // 1. サーバーサイドの原子統合API（サービスロール権限・全ページ走査・排他制御）を優先実行
    try {
      const authHeaders = await getAuthHeaders();
      const resp = await fetch(`/api/admin/tables/${encodeURIComponent(tableKey)}/consolidate-duplicates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
      });
      if (resp.ok) {
        const resJson = await resp.json().catch(() => null);
        if (resJson && typeof resJson.mergedCompanies === 'number' && typeof resJson.removedRows === 'number') {
          if (resJson.removedRows > 0) {
            emitCrmDataChanged({ tableKey });
          }
          if ((resJson.failedRows || 0) > 0) {
            const reasons = Array.isArray(resJson.failureReasons) && resJson.failureReasons.length > 0
              ? resJson.failureReasons.join(' / ')
              : '一部レコードを削除できませんでした。';
            return {
              mergedCompanies: resJson.mergedCompanies,
              removedRows: resJson.removedRows,
              error: `重複${resJson.failedRows}行を削除できず、画面に残っています。理由: ${reasons}`,
            };
          }
          return {
            mergedCompanies: resJson.mergedCompanies,
            removedRows: resJson.removedRows,
          };
        }
      } else if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
        const errJson = await resp.json().catch(() => null);
        if (errJson?.error) {
          return { mergedCompanies: 0, removedRows: 0, error: errJson.error };
        }
      }
    } catch {
      // ネットワーク未接続・ローカルテスト時はクライアントフォールバックへ進む
    }

    // 2. クライアントフォールバック（全件ページング取得 + エラー検証付き）
    const rows: any[] = [];
    const pageSize = 1000;
    for (let from = 0; from < 10000; from += pageSize) {
      const { data: pageRows, error } = await supabase
        .from(tableKey)
        .select('*')
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) {
        return { mergedCompanies: 0, removedRows: 0, error: parseSupabaseError(error).message };
      }
      if (!pageRows || pageRows.length === 0) break;
      rows.push(...pageRows);
      if (pageRows.length < pageSize) break;
    }

    if (rows.length === 0) {
      return { mergedCompanies: 0, removedRows: 0 };
    }

    const plans = planDuplicateCrmConsolidations(tableKey, rows);
    let mergedCompanies = 0;
    let removedRows = 0;
    let failedRows = 0;
    const failureReasons: string[] = [];

    for (const plan of plans) {
      const { canonical, dupIds, mergedPatch } = plan;

      const updRes = await updateRecord(tableKey, canonical.id, mergedPatch);
      if (updRes.error) {
        failedRows += dupIds.length;
        if (failureReasons.length < 3 && !failureReasons.includes(updRes.error.message)) {
          failureReasons.push(updRes.error.message);
        }
        continue;
      }

      const relinkResults =
        tableKey === 'leads'
          ? await Promise.all([
              safeClientRelinkChildTable(supabase, 'deals', 'lead_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'diagnoses', 'lead_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'customer_documents', 'lead_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'communication_outbox', 'lead_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'diagnosis_submissions', 'lead_id', String(canonical.id), dupIds),
            ])
          : await Promise.all([
              safeClientRelinkChildTable(supabase, 'customer_contracts', 'deal_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'customer_documents', 'deal_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'communication_outbox', 'deal_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'hearing_sheets', 'deal_id', String(canonical.id), dupIds),
              safeClientRelinkChildTable(supabase, 'proposal_drafts', 'deal_id', String(canonical.id), dupIds),
            ]);

      const relinkFailure = relinkResults.find((r) => !r.ok);
      if (relinkFailure) {
        failedRows += dupIds.length;
        if (relinkFailure.reason && failureReasons.length < 3 && !failureReasons.includes(relinkFailure.reason)) {
          failureReasons.push(relinkFailure.reason);
        }
        continue;
      }

      const delRes = await bulkDeleteTableRecords(tableKey, dupIds, {
        force: true,
        deleteDocuments: false,
        deleteLinkedCrm: false,
      });
      let deletedForGroup = delRes.successCount;
      if (deletedForGroup === 0) {
        const { data: directDel } = await supabase.from(tableKey).delete().in('id', dupIds).select('id');
        if (directDel && directDel.length > 0) {
          deletedForGroup = directDel.length;
        }
      }
      if (deletedForGroup > 0) {
        mergedCompanies += 1;
        removedRows += deletedForGroup;
      }
      if (deletedForGroup < dupIds.length) {
        failedRows += dupIds.length - deletedForGroup;
        const reason = delRes.failedDetails?.[0]?.reason || delRes.error?.message || '削除権限がないか、他のデータと紐付いています。';
        if (failureReasons.length < 3 && !failureReasons.includes(reason)) failureReasons.push(reason);
      }
    }

    if (removedRows > 0) {
      emitCrmDataChanged({ tableKey });
    }
    if (failedRows > 0) {
      return {
        mergedCompanies,
        removedRows,
        error: `重複${failedRows}行を削除できず、画面に残っています。理由: ${failureReasons.join(' / ')}`,
      };
    }
    return { mergedCompanies, removedRows };
  } catch (err: any) {
    return { mergedCompanies: 0, removedRows: 0, error: err?.message || '重複統合中にエラーが発生しました。' };
  }
}

// 新規レコード追加
export async function insertRecord(
  tableKey: TableKey,
  payload: Record<string, any>
): Promise<{ data?: any; error?: DataFetchError; mergedExisting?: boolean }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const { __allowDuplicate, ...cleanInputPayload } = payload;
    payload = cleanInputPayload;

    // 会社ごとに1件の重複防止・既存レコードへの統合 (leads / deals)
    if (!__allowDuplicate && tableKey === 'leads' && (payload.company_id || payload.contact_id)) {
      const existingLead = await findExistingLeadForCompanyOrContact(payload.company_id, payload.contact_id);
      if (existingLead?.id) {
        const mergedPatch: Record<string, any> = {
          company_id: existingLead.company_id || payload.company_id || null,
          contact_id: existingLead.contact_id || payload.contact_id || null,
          line_user_id: existingLead.line_user_id || payload.line_user_id || null,
          source: existingLead.source || payload.source || null,
          inquiry_type: payload.inquiry_type || existingLead.inquiry_type || null,
          service_type: payload.service_type || existingLead.service_type || null,
          interested_product_id: payload.interested_product_id || existingLead.interested_product_id || null,
          priority_channel: payload.priority_channel || existingLead.priority_channel || null,
          meeting_date: payload.meeting_date || existingLead.meeting_date || null,
          meeting_start_time: payload.meeting_start_time || existingLead.meeting_start_time || null,
          status: resolveNonDowngradingLeadStatus(existingLead.status, payload.status),
          notes: appendUniqueNote(existingLead.notes, payload.notes) || null,
          last_contacted_at: payload.last_contacted_at || existingLead.last_contacted_at || null,
        };
        const updated = await updateRecord('leads', existingLead.id, mergedPatch);
        return { ...updated, mergedExisting: true };
      }
    }

    if (!__allowDuplicate && tableKey === 'deals' && (payload.company_id || payload.lead_id)) {
      const existingDeal = await findExistingDealForCompanyOrLead(payload.company_id, payload.lead_id);
      if (existingDeal?.id) {
        const mergedPatch: Record<string, any> = {
          company_id: existingDeal.company_id || payload.company_id || null,
          lead_id: existingDeal.lead_id || payload.lead_id || null,
          contact_id: existingDeal.contact_id || payload.contact_id || null,
          proposal_plan_name: payload.proposal_plan_name || existingDeal.proposal_plan_name || null,
          proposal_plan_template_id: payload.proposal_plan_template_id || existingDeal.proposal_plan_template_id || null,
          proposal_type: payload.proposal_type || existingDeal.proposal_type || null,
          proposal_status: resolveNonDowngradingDealStatus(existingDeal.proposal_status, payload.proposal_status),
          product_id: payload.product_id || existingDeal.product_id || null,
          initial_fee: payload.initial_fee ?? existingDeal.initial_fee ?? null,
          monthly_fee: payload.monthly_fee ?? existingDeal.monthly_fee ?? null,
          total_amount: payload.total_amount ?? existingDeal.total_amount ?? null,
          proposal_date: existingDeal.proposal_date || payload.proposal_date || null,
          meeting_date: payload.meeting_date || existingDeal.meeting_date || null,
          meeting_start_time: payload.meeting_start_time || existingDeal.meeting_start_time || null,
          memo: appendUniqueNote(existingDeal.memo, payload.memo) || null,
        };
        const updated = await updateRecord('deals', existingDeal.id, mergedPatch);
        if (['成約', '受注', 'Won'].includes(mergedPatch.proposal_status)) {
          void executeDealWonAutomation(String(existingDeal.id)).catch((err) => {
            console.warn('Auto deal-won automation warning on merged deal:', err);
          });
        }
        return { ...updated, mergedExisting: true };
      }
    }

    // 会社ごとに1件の制約チェック (customers)
    if (tableKey === 'customers' && payload.company_id) {
      const { data: existing } = await supabase
        .from('customers')
        .select('id')
        .eq('company_id', payload.company_id);
      if (existing && existing.length > 0) {
        return {
          error: {
            type: 'UNKNOWN',
            message: 'この会社には既に顧客レコードが存在します（顧客は1会社につき1件のみ登録可能です）。'
          }
        };
      }
    }

    // 自動生成UUIDテーブルの場合、空のidは確実に削除してDB自動採番に任せる
    if (['contacts', 'prospects', 'leads', 'customers'].includes(tableKey)) {
      delete payload.id;
    }

    // 会社テーブルでidが未指定の場合はCID-xxxを自動採番
    if (tableKey === 'companies' && (!payload.id || !String(payload.id).trim())) {
      const { data: existingCids } = await supabase
        .from('companies')
        .select('id')
        .like('id', 'CID-%')
        .limit(2000);
      const maxNum = Math.max(0, ...(existingCids || []).map((row: any) => Number(String(row.id).match(/^CID-(\d+)$/)?.[1] || 0)));
      payload.id = `CID-${String(maxNum + 1).padStart(3, '0')}`;
    }

    // 商談テーブルでidが未指定の場合はDEAL-xxxを自動採番
    if (tableKey === 'deals' && (!payload.id || !String(payload.id).trim())) {
      const { data: existingDeals } = await supabase
        .from('deals')
        .select('id')
        .like('id', 'DEAL-%')
        .limit(2000);
      const maxNum = Math.max(0, ...(existingDeals || []).map((row: any) => Number(String(row.id).match(/^DEAL-(\d+)$/)?.[1] || 0)));
      payload.id = `DEAL-${String(maxNum + 1).padStart(3, '0')}`;
    }

    // 商品テーブルの場合、柔軟価格設定をローカル/matrixServiceに退避保存
    if (tableKey === 'products' && (payload.id || payload.product_name)) {
      const prodId = String(payload.id || payload.code || '');
      if (prodId) {
        matrixService.updateProduct(prodId, {
          pricingModel: payload.pricing_model || undefined,
          priceRangeMax: payload.price_range_max != null ? Number(payload.price_range_max) : undefined,
          priceNote: payload.price_note || undefined,
          name: payload.product_name || undefined,
          price: payload.initial_fee || payload.monthly_fee || undefined,
          description: payload.description || undefined,
        });
      }
    }

    let currentPayload = { ...payload };
    let data: any = null;
    let lastError: any = null;

    // リモートDBのスキーマキャッシュに未反映の列（price_note等）があれば自動で除外して再試行
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await supabase
        .from(tableKey)
        .insert([currentPayload])
        .select()
        .single();

      if (!result.error) {
        data = result.data;
        lastError = null;
        break;
      }

      lastError = result.error;

      // 主キー重複（deals_pkey, companies_pkey, 23505）が発生した場合は番号を繰り上げて再試行。
      // ただし company_id の一意制約違反は別レコード作成ではなく既存行への統合へ切り替える。
      if (
        (tableKey === 'deals' || tableKey === 'companies' || tableKey === 'leads') &&
        (lastError.code === '23505' ||
         lastError.message?.includes('duplicate key') ||
         lastError.message?.includes('unique constraint') ||
         lastError.message?.includes('pkey'))
      ) {
        const errText = `${lastError.message || ''} ${lastError.details || ''}`.toLowerCase();
        if (
          !__allowDuplicate &&
          (tableKey === 'deals' || tableKey === 'leads') &&
          payload.company_id &&
          (errText.includes('company_id') || errText.includes('uq_deals_company') || errText.includes('uq_leads_company'))
        ) {
          const fallbackExisting =
            tableKey === 'deals'
              ? await findExistingDealForCompanyOrLead(payload.company_id, payload.lead_id)
              : await findExistingLeadForCompanyOrContact(payload.company_id, payload.contact_id);
          if (fallbackExisting?.id) {
            const patch = buildConsolidatedCrmPatch(tableKey, fallbackExisting, [payload]);
            const updated = await updateRecord(tableKey, fallbackExisting.id, patch);
            return { ...updated, mergedExisting: true };
          }
        }
        if (tableKey === 'deals' || tableKey === 'companies') {
          const prefix = tableKey === 'deals' ? 'DEAL' : 'CID';
          const regex = tableKey === 'deals' ? /^DEAL-(\d+)$/ : /^CID-(\d+)$/;
          const { data: latestRows } = await supabase
            .from(tableKey)
            .select('id')
            .like('id', `${prefix}-%`)
            .limit(2000);
          const highestNum = Math.max(0, ...(latestRows || []).map((row: any) => Number(String(row.id).match(regex)?.[1] || 0)));
          const currentNum = Number(String(currentPayload.id).match(regex)?.[1] || 0);
          const nextNum = Math.max(highestNum, currentNum) + 1 + attempt;
          currentPayload.id = `${prefix}-${String(nextNum).padStart(3, '0')}`;
          continue;
        }
      }

      const missingCol = extractMissingColumn(lastError);
      if (missingCol && missingCol in currentPayload) {
        delete currentPayload[missingCol];
        continue;
      }

      let stripped = false;
      for (const knownCol of ['price_note', 'price_range_max', 'pricing_model']) {
        if (knownCol in currentPayload && (
          lastError.message?.includes(knownCol) ||
          lastError.message?.includes('schema cache') ||
          lastError.code === 'PGRST204' ||
          lastError.code === '42703'
        )) {
          delete currentPayload[knownCol];
          stripped = true;
        }
      }
      if (stripped) continue;

      break;
    }

    if (lastError) {
      return { error: parseSupabaseError(lastError) };
    }

    // 同時登録競合による同一 company_id の重複を挿入直後に即時解消
    let mergedAfterInsert = false;
    if (!__allowDuplicate && (tableKey === 'deals' || tableKey === 'leads') && data?.company_id) {
      const { data: sameCompanyRows } = await supabase
        .from(tableKey)
        .select('*')
        .eq('company_id', data.company_id)
        .limit(20);
      if (sameCompanyRows && sameCompanyRows.length > 1) {
        const sorted = sortCrmRowsForCanonical(tableKey, sameCompanyRows);
        const canonical = sorted[0];
        const dups = sorted.slice(1);
        const dupIds = dups.map((r: any) => String(r.id)).filter(Boolean);
        if (canonical?.id && dupIds.length > 0) {
          const patch = buildConsolidatedCrmPatch(tableKey, canonical, dups);
          const upd = await updateRecord(tableKey, canonical.id, patch);
          if (!upd.error) {
            if (tableKey === 'leads') {
              await Promise.all([
                safeClientRelinkChildTable(supabase, 'deals', 'lead_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'diagnoses', 'lead_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'customer_documents', 'lead_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'communication_outbox', 'lead_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'diagnosis_submissions', 'lead_id', String(canonical.id), dupIds),
              ]);
            } else {
              await Promise.all([
                safeClientRelinkChildTable(supabase, 'customer_contracts', 'deal_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'customer_documents', 'deal_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'communication_outbox', 'deal_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'hearing_sheets', 'deal_id', String(canonical.id), dupIds),
                safeClientRelinkChildTable(supabase, 'proposal_drafts', 'deal_id', String(canonical.id), dupIds),
              ]);
            }
            const delRes = await bulkDeleteTableRecords(tableKey, dupIds, {
              force: true,
              deleteDocuments: false,
              deleteLinkedCrm: false,
            });
            if (delRes.successCount === 0) {
              await supabase.from(tableKey).delete().in('id', dupIds);
            }
            mergedAfterInsert = String(canonical.id) !== String(data.id);
            data = upd.data || { ...canonical, ...patch };
          }
        }
      }
    }

    if (tableKey === 'products' && data) {
      const localProducts = matrixService.loadProducts();
      const local = localProducts.find(p => p.id === String(data.id));
      if (local) {
        data = {
          ...data,
          pricing_model: data.pricing_model || local.pricingModel || 'fixed',
          price_range_max: data.price_range_max ?? local.priceRangeMax ?? null,
          price_note: data.price_note || local.priceNote || null,
        };
      }
    }

    if (tableKey === 'deals' && data?.id && (data.proposal_status === '成約' || data.proposal_status === 'Won' || payload.proposal_status === '成約' || payload.proposal_status === 'Won')) {
      void executeDealWonAutomation(String(data.id)).catch((err) => {
        console.warn('Auto deal-won automation warning on insert:', err);
      });
    }

    invalidateLookupCache(tableKey);
    return mergedAfterInsert ? { data, mergedExisting: true } : { data };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

// レコード更新（削除操作は一切提供しません）
export async function updateRecord(
  tableKey: TableKey,
  id: string | number,
  payload: Record<string, any>
): Promise<{ data?: any; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    // customersの会社重複チェック (自身を除く)
    if (tableKey === 'customers' && payload.company_id) {
      const { data: existing } = await supabase
        .from('customers')
        .select('id')
        .eq('company_id', payload.company_id)
        .neq('id', id);
      if (existing && existing.length > 0) {
        return {
          error: {
            type: 'UNKNOWN',
            message: '指定された会社には別の顧客レコードが既に存在します。'
          }
        };
      }
    }

    // 主キー id を payload から除外して更新
    const { id: _ignoredId, company, product, lead, ...cleanPayload } = payload;
    if (tableKey === 'customers') {
      cleanPayload.last_updated_at = new Date().toISOString();
    } else {
      cleanPayload.updated_at = new Date().toISOString();
    }

    // ステータス実遷移を検知するため更新前のステータスを取得（leads / deals のみ）
    let previousStatus: string | undefined;
    if (tableKey === 'leads' && 'status' in cleanPayload) {
      const { data: prevRow } = await supabase
        .from('leads')
        .select('status')
        .eq('id', id)
        .maybeSingle();
      previousStatus = String(prevRow?.status || '');
    } else if (tableKey === 'deals' && 'proposal_status' in cleanPayload) {
      const { data: prevRow } = await supabase
        .from('deals')
        .select('proposal_status')
        .eq('id', id)
        .maybeSingle();
      previousStatus = String(prevRow?.proposal_status || '');
    }

    // 商品テーブルの場合、柔軟価格設定をローカル/matrixServiceに退避保存
    if (tableKey === 'products') {
      const prodId = String(id);
      matrixService.updateProduct(prodId, {
        pricingModel: cleanPayload.pricing_model || undefined,
        priceRangeMax: cleanPayload.price_range_max != null ? Number(cleanPayload.price_range_max) : undefined,
        priceNote: cleanPayload.price_note || undefined,
        name: cleanPayload.product_name || undefined,
        price: cleanPayload.initial_fee || cleanPayload.monthly_fee || undefined,
        description: cleanPayload.description || undefined,
      });
    }

    let currentPayload = { ...cleanPayload };
    let data: any = null;
    let lastError: any = null;

    // リモートDBのスキーマキャッシュに未反映の列（price_note等）があれば自動で除外して再試行
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await supabase
        .from(tableKey)
        .update(currentPayload)
        .eq('id', id)
        .select()
        .single();

      if (!result.error) {
        data = result.data;
        lastError = null;
        break;
      }

      lastError = result.error;
      const missingCol = extractMissingColumn(lastError);
      if (missingCol && missingCol in currentPayload) {
        delete currentPayload[missingCol];
        continue;
      }

      let stripped = false;
      for (const knownCol of ['price_note', 'price_range_max', 'pricing_model']) {
        if (knownCol in currentPayload && (
          lastError.message?.includes(knownCol) ||
          lastError.message?.includes('schema cache') ||
          lastError.code === 'PGRST204' ||
          lastError.code === '42703'
        )) {
          delete currentPayload[knownCol];
          stripped = true;
        }
      }
      if (stripped) continue;

      break;
    }

    if (lastError) {
      return { error: parseSupabaseError(lastError) };
    }

    if (tableKey === 'products' && data) {
      const localProducts = matrixService.loadProducts();
      const local = localProducts.find(p => p.id === String(id));
      if (local) {
        data = {
          ...data,
          pricing_model: data.pricing_model || local.pricingModel || 'fixed',
          price_range_max: data.price_range_max ?? local.priceRangeMax ?? null,
          price_note: data.price_note || local.priceNote || null,
        };
      }
    }

    const notifyStageEndpoint = async (path: string, body: Record<string, unknown>) => {
      try {
        const headers = await getAuthHeaders();
        await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(body),
        });
      } catch (err) {
        console.warn(`CRM stage automation (${path}) warning:`, err);
      }
    };

    if (tableKey === 'deals' && (cleanPayload.proposal_status === '成約' || cleanPayload.proposal_status === 'Won')) {
      void executeDealWonAutomation(String(id)).catch((err) => {
        console.warn('Auto deal-won automation warning on update:', err);
      });
    }

    if (tableKey === 'leads' && 'status' in cleanPayload) {
      const nextStatus = String(cleanPayload.status || '').trim();
      if (nextStatus && previousStatus !== nextStatus) {
        if (nextStatus === '面談実施済' || nextStatus === 'ヒアリング済') {
          void notifyStageEndpoint('/api/meetings/complete', {
            leadId: String(id),
            companyId: data?.company_id || cleanPayload.company_id || null,
            contactId: data?.contact_id || cleanPayload.contact_id || null,
            skipStatusUpdate: true,
          });
        } else if (['失注', '見送り', '失注・対象外', '面談予約済', '再調整待ち', '成約'].includes(nextStatus)) {
          void notifyStageEndpoint('/api/crm/stage-transition', {
            tableKey: 'leads',
            recordId: String(id),
            newStatus: nextStatus,
          });
        }
      }
    } else if (tableKey === 'deals' && ('proposal_status' in cleanPayload || 'status' in cleanPayload)) {
      const nextStatus = String(cleanPayload.proposal_status ?? cleanPayload.status ?? '').trim();
      if (nextStatus && previousStatus !== nextStatus) {
        const shouldAutoCreateDoc = resolveAutoDocumentTypeForDealStage(nextStatus) !== null;
        if (nextStatus === '面談完了') {
          void notifyStageEndpoint('/api/meetings/complete', {
            dealId: String(id),
            companyId: data?.company_id || cleanPayload.company_id || null,
            leadId: data?.lead_id || cleanPayload.lead_id || null,
            skipStatusUpdate: true,
          });
        }
        if (
          shouldAutoCreateDoc ||
          ['失注', '見送り', '失注・対象外', 'キャンセル', '日程再調整', '日程確定', '成約', '受注', 'Won'].includes(nextStatus)
        ) {
          void notifyStageEndpoint('/api/crm/stage-transition', {
            tableKey: 'deals',
            recordId: String(id),
            newStatus: nextStatus,
          });
        }
      }
    }

    invalidateLookupCache(tableKey);
    return { data };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

// ============================================================================
// Phase 1-C: 診断（diagnoses）＆ AIレポート（ai_reports）サービス関数
// ============================================================================

// 診断一覧取得（会社情報・リード情報・最新AIレポート情報を結合）
export async function fetchDiagnosesList(): Promise<{ data: Diagnosis[]; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { data: [], error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const { data: diagnoses, error } = await supabase
      .from('diagnoses')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return { data: [], error: parseSupabaseError(error) };
    }

    if (!diagnoses || diagnoses.length === 0) {
      return { data: [] };
    }

    // 会社マスタ・リード・最新レポートを解決
    const [companies, leads] = await Promise.all([
      fetchCompaniesList(),
      fetchLeadsList(),
    ]);
    const compMap = new Map(companies.map(c => [String(c.id), c]));
    const leadMap = new Map(leads.map(l => [String(l.id), l]));

    // 最新のai_reportsも取得
    let latestReportMap = new Map<string, AiReport>();
    try {
      const { data: reports } = await supabase
        .from('ai_reports')
        .select('*')
        .eq('is_latest', true);
      if (reports) {
        latestReportMap = new Map(reports.map(r => [String(r.diagnosis_id), r as AiReport]));
      }
    } catch (e) {
      console.warn('Failed to fetch latest reports', e);
    }

    const enriched: Diagnosis[] = diagnoses.map(item => ({
      ...item,
      company: compMap.get(String(item.company_id)),
      lead: item.lead_id ? leadMap.get(String(item.lead_id)) : undefined,
      latest_report: latestReportMap.get(String(item.id)) || null,
    }));

    return { data: enriched };
  } catch (err: any) {
    return { data: [], error: parseSupabaseError(err) };
  }
}

// 診断詳細取得（ID指定）
export async function fetchDiagnosisById(id: string): Promise<{ data?: Diagnosis; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const { data: diagnosis, error } = await supabase
      .from('diagnoses')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      return { error: parseSupabaseError(error) };
    }

    if (!diagnosis) {
      return { error: { type: 'UNKNOWN', message: '診断レコードが見つかりません。' } };
    }

    // 会社・リード取得
    const [companies, leads] = await Promise.all([
      fetchCompaniesList(),
      fetchLeadsList(),
    ]);
    const compMap = new Map(companies.map(c => [String(c.id), c]));
    const leadMap = new Map(leads.map(l => [String(l.id), l]));

    // 最新レポート取得
    let latestReport: AiReport | null = null;
    try {
      const { data: report } = await supabase
        .from('ai_reports')
        .select('*')
        .eq('diagnosis_id', id)
        .eq('is_latest', true)
        .maybeSingle();
      if (report) latestReport = report as AiReport;
    } catch (e) {
      console.warn('Failed to fetch latest report for diagnosis', e);
    }

    const enriched: Diagnosis = {
      ...diagnosis,
      company: compMap.get(String(diagnosis.company_id)),
      lead: diagnosis.lead_id ? leadMap.get(String(diagnosis.lead_id)) : undefined,
      latest_report: latestReport,
    };

    return { data: enriched };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

// 診断新規作成
// 【重要】status は DB側の列権限で INSERT 権限が付与されていないため、payload に status を含めず
// テーブル既定値 ('draft') で作成されます。
export async function createDiagnosis(params: {
  company_id: string;
  lead_id?: string | null;
  diagnosis_type?: string;
  questionnaire_version?: string;
  memo?: string | null;
  answers?: Record<string, unknown>;
}): Promise<{ data?: Diagnosis; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const insertPayload: Record<string, unknown> = {
      company_id: params.company_id,
      lead_id: params.lead_id || null,
      diagnosis_type: params.diagnosis_type || 'standard',
      questionnaire_version: params.questionnaire_version || 'v1.0',
      answers: params.answers || {},
      memo: params.memo || null,
    };

    const { data, error } = await supabase
      .from('diagnoses')
      .insert([insertPayload])
      .select()
      .single();

    if (error) {
      return { error: parseSupabaseError(error) };
    }

    return { data: data as Diagnosis };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

// 診断の回答保存（回答内容の変更）
// 【重要】status 列は直接更新不可。answers, memo, category_scores, score 等のみを更新。
// completed / reported の場合はDB側トリガーで直接編集が拒否されます。
export async function saveDiagnosisAnswers(
  diagnosisId: string,
  answers: Record<string, unknown>,
  options?: {
    memo?: string | null;
    diagnosis_type?: string;
    score?: number | null;
    category_scores?: Record<string, number> | null;
    conducted_at?: string | null;
  }
): Promise<{ data?: Diagnosis; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const updatePayload: Record<string, unknown> = {
      answers,
      updated_at: new Date().toISOString(),
    };

    if (options?.memo !== undefined) updatePayload.memo = options.memo;
    if (options?.diagnosis_type !== undefined) updatePayload.diagnosis_type = options.diagnosis_type;
    if (options?.score !== undefined) updatePayload.score = options.score;
    if (options?.category_scores !== undefined) updatePayload.category_scores = options.category_scores;
    if (options?.conducted_at !== undefined) updatePayload.conducted_at = options.conducted_at;

    const { data, error } = await supabase
      .from('diagnoses')
      .update(updatePayload)
      .eq('id', diagnosisId)
      .select()
      .single();

    if (error) {
      return { error: parseSupabaseError(error) };
    }

    return { data: data as Diagnosis };
  } catch (err: any) {
    return { error: parseSupabaseError(err) };
  }
}

// 診断ステータス変更 RPC 呼び出し
// 【重要】statusの更新は update_diagnosis_status RPC 経由に限定。
// 許可ステータス: 'received' | 'completed'
// completed 遷移時は必須設問の回答を確認します。
export async function updateDiagnosisStatus(
  diagnosisId: string,
  newStatus: DiagnosisStatus
): Promise<{ success: boolean; data?: any; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { success: false, error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const { data, error } = await supabase.rpc('update_diagnosis_status', {
      p_diagnosis_id: diagnosisId,
      p_status: newStatus,
    });

    if (error) {
      return { success: false, error: parseSupabaseError(error) };
    }

    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: parseSupabaseError(err) };
  }
}

// 診断に紐づくAIレポート一覧取得
export async function fetchAiReportsByDiagnosisId(
  diagnosisId: string
): Promise<{ data: AiReport[]; error?: DataFetchError }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { data: [], error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' } };
  }

  try {
    const { data, error } = await supabase
      .from('ai_reports')
      .select('*')
      .eq('diagnosis_id', diagnosisId)
      .order('version', { ascending: false });

    if (error) {
      return { data: [], error: parseSupabaseError(error) };
    }

    return { data: (data as AiReport[]) || [] };
  } catch (err: any) {
    return { data: [], error: parseSupabaseError(err) };
  }
}

// フォーム・無料診断回答件数およびステータス別集計（統合受信トレイの diagnosis_submissions と同期）
export async function fetchDiagnosisCounts(): Promise<{
  total: number;
  byStatus: Record<string, number>;
  error?: DataFetchError;
}> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      total: 0,
      byStatus: { received: 0, reviewing: 0, reviewed: 0, invited: 0, completed: 0, archived: 0, rejected: 0 },
      error: { type: 'NOT_CONFIGURED', message: 'Supabaseが初期化されていません。' }
    };
  }

  try {
    const { data, exactCount, error } = await fetchAllDiagnosisSubmissions<{ status?: string | null }>(supabase, 'status');
    if (error) {
      return {
        total: 0,
        byStatus: { received: 0, reviewing: 0, reviewed: 0, invited: 0, completed: 0, archived: 0, rejected: 0 },
        error: parseSupabaseError(error)
      };
    }

    const summary = summarizeDiagnosisSubmissions(data, exactCount);
    return {
      total: summary.total,
      byStatus: summary.byStatus,
    };
  } catch (err: any) {
    return {
      total: 0,
      byStatus: { received: 0, reviewing: 0, reviewed: 0, invited: 0, completed: 0, archived: 0, rejected: 0 },
      error: parseSupabaseError(err)
    };
  }
}


