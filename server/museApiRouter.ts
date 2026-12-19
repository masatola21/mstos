import express from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildReadableArticleSlug } from '../src/utils/articleSlug.js';
import { syncArticleKeywordsPayload, splitKeywordList } from '../src/utils/articleSeoPolicy.js';
import { resolveArticleRelatedServicePayload } from '../src/utils/articleRelatedService.js';
import { parseVideoEmbed } from '../src/utils/mediaVideoEmbed.js';
import { prepareEmailPayloadContent } from './emailFooter.js';
import {
  ASHISTA_ARTICLE_CATEGORIES,
  ASHISTA_ARTICLE_RECORD_TYPE,
  ASHISTA_BUSINESS_RULES,
  ASHISTA_SITE_URL,
  getAshistaLineSettings,
  listAshistaArticles,
  listAshistaEmails,
  listAshistaInquiries,
  markAshistaEmailsReadState,
  replyToAshistaInquiry,
  saveAndDeployAshistaRichMenu,
  saveAshistaLineAutoReplySettings,
  saveAshistaOutboxDraft,
  sendAshistaOutboxItem,
  updateAshistaEmail,
  updateAshistaInquiry,
  upsertAshistaArticle,
} from './ashistaService.js';

export type MuseActionType =
  | 'article_publish'
  | 'ashista_article_publish'
  | 'knowledge_create'
  | 'knowledge_update'
  | 'email_send'
  | 'ashista_email_send'
  | 'task_upsert'
  | 'reminder_upsert'
  | 'inbox_confirm'
  | 'prospect_upsert'
  | 'automation_rule_change';

export interface MuseApiRouterOptions {
  supabase?: SupabaseClient | null;
  requireAuth?: express.RequestHandler;
  resolveSystemOwnerId?: (fallbackOwnerId?: string | null) => Promise<string | null>;
  resolveWorkspaceOwnerIds?: (userId: string) => Promise<string[]>;
  isSafePublicHttpsUrl?: (urlStr: string) => { safe: boolean; reason?: string };
  env?: Record<string, string | undefined>;
  createEmailUnsubscribeUrl?: (contactId: string) => string;
  onManualEmailSent?: (params: {
    ownerId?: string | null;
    contactId: string;
    recipientAddress: string;
    sourceType?: string | null;
    sentAtIso?: string | null;
  }) => Promise<void> | void;
  onContractSigned?: (params: {
    ownerId?: string | null;
    contactId: string;
  }) => Promise<void> | void;
  onTriggerAutomationScenario?: (params: {
    ownerId: string;
    scenarioId: string;
    contactId?: string;
  }) => Promise<{ queued?: number } | void>;
}

const DEFAULT_MEDIA_ID = 'mst_official_corporate_hp';
const DEFAULT_SITE_URL = 'https://corp.mstcorp.info';
const VALID_KNOWLEDGE_CATEGORIES = new Set([
  'business',
  'product',
  'customer',
  'decision',
  'research',
  'deliverable',
]);

const MUSE_CONFIG_RECORD_ID = 'muse_integration_config';
const MUSE_READ_KEY_RECORD_ID = 'muse_integration_key_read';
const MUSE_WRITE_KEY_RECORD_ID = 'muse_integration_key_write';
const MUSE_USAGE_META_RECORD_ID = 'muse_integration_usage_meta';
const MUSE_CONFIG_RECORD_TYPE = 'muse_config';

export type MuseKeyScope = 'read' | 'write' | 'legacy';

function getRecordIdForScope(scope?: string | null): string {
  if (scope === 'read') return MUSE_READ_KEY_RECORD_ID;
  if (scope === 'write') return MUSE_WRITE_KEY_RECORD_ID;
  return MUSE_CONFIG_RECORD_ID;
}

function getScopeForRecordId(recordId: string, payloadScope?: unknown): MuseKeyScope {
  if (recordId === MUSE_READ_KEY_RECORD_ID || payloadScope === 'read') return 'read';
  if (recordId === MUSE_WRITE_KEY_RECORD_ID || payloadScope === 'write') return 'write';
  return 'legacy';
}

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function maskTokenHint(token: string): string {
  const tail = token.slice(-4);
  return `****${tail}`;
}

function getConfiguredMuseTokens(env: Record<string, string | undefined>): string[] {
  const candidates = [
    env.MUSE_API_TOKEN,
    env.MUSE_API_KEY,
    env.MUSE_WEBHOOK_SECRET,
  ];
  return Array.from(
    new Set(
      candidates
        .map((v) => String(v || '').trim())
        .filter((v) => v.length > 0),
    ),
  );
}

function extractMuseTokenFromRequest(req: express.Request): string {
  const xMuseKey = String(req.header('x-muse-api-key') || '').trim();
  if (xMuseKey) return xMuseKey;
  const authHeader = String(req.header('authorization') || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const xApiKey = String(req.header('x-api-key') || '').trim();
  if (xApiKey) return xApiKey;
  return '';
}

function isTokenMatch(provided: string, expectedTokens: string[]): boolean {
  if (!provided || expectedTokens.length === 0) return false;
  const providedDigest = sha256Digest(provided);
  let matched = false;
  for (const expected of expectedTokens) {
    const expectedDigest = sha256Digest(expected);
    if (timingSafeEqual(providedDigest, expectedDigest)) {
      matched = true;
    }
  }
  return matched;
}

function isTokenHashMatch(provided: string, expectedSha256Hex: string): boolean {
  if (!provided || !/^[a-f0-9]{64}$/i.test(expectedSha256Hex)) return false;
  const providedDigest = sha256Digest(provided);
  const expectedDigest = Buffer.from(expectedSha256Hex.toLowerCase(), 'hex');
  if (providedDigest.length !== expectedDigest.length) return false;
  return timingSafeEqual(providedDigest, expectedDigest);
}

function defaultIsSafePublicHttpsUrl(urlStr: string): { safe: boolean; reason?: string } {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') {
      return { safe: false, reason: 'プロトコルは https: のみ許可されています。' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.arpa') ||
      hostname === '169.254.169.254' ||
      hostname === 'metadata.google.internal'
    ) {
      return { safe: false, reason: 'ローカルおよび内部ホスト宛ての送信は拒否されます。' };
    }
    const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = ipv4Match.slice(1).map((n) => parseInt(n, 10));
      if (a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) {
        return { safe: false, reason: 'プライベートIPアドレス宛ての送信は拒否されます。' };
      }
    }
    if (hostname === '[::1]' || hostname === '::1' || hostname.startsWith('[fc') || hostname.startsWith('[fd') || hostname.startsWith('[fe80')) {
      return { safe: false, reason: 'IPv6ローカルアドレス宛ての送信は拒否されます。' };
    }
    return { safe: true };
  } catch {
    return { safe: false, reason: '無効なURL形式です。' };
  }
}

function sanitizeMediaUrl(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) {
    return s;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function normalizeKnowledgeCategory(raw?: unknown): string {
  const val = String(raw || '').trim().toLowerCase();
  if (VALID_KNOWLEDGE_CATEGORIES.has(val)) return val;
  if (val.includes('prod') || val.includes('商品')) return 'product';
  if (val.includes('cust') || val.includes('顧客')) return 'customer';
  if (val.includes('decis') || val.includes('意思')) return 'decision';
  if (val.includes('res') || val.includes('調査')) return 'research';
  if (val.includes('deliv') || val.includes('成果')) return 'deliverable';
  return 'business';
}

function isPublishedStatus(status?: unknown, publishStatus?: unknown): boolean {
  const s1 = String(status || '').trim();
  const s2 = String(publishStatus || '').trim();
  return ['公開', 'published', '公開済み'].includes(s1) || ['公開', 'published', '公開済み'].includes(s2);
}

async function resolveTargetMediaConfig(db: SupabaseClient, ownerId: string, preferredMediaId?: string) {
  const { data: mediaRows } = await db
    .from('mst_ai_acquisition_records')
    .select('id, title, payload')
    .eq('user_id', ownerId)
    .eq('record_type', 'media')
    .limit(20);

  const list = Array.isArray(mediaRows) ? mediaRows : [];
  const preferred = preferredMediaId ? list.find((m: any) => m.id === preferredMediaId) : undefined;
  const official =
    preferred ||
    list.find(
      (m: any) =>
        m.id === DEFAULT_MEDIA_ID ||
        String(m.payload?.cms || '').includes('Astro') ||
        String(m.payload?.url || '').includes('mstcorp.info'),
    ) ||
    list[0];

  const siteUrl = String(official?.payload?.url || DEFAULT_SITE_URL).replace(/\/$/, '');
  const baseMediaUrl = String(official?.payload?.mediaUrl || `${siteUrl}/media`).replace(/\/$/, '');
  const vercelDeployHook = String(official?.payload?.vercelDeployHook || '').trim();
  return {
    mediaId: String(official?.id || preferredMediaId || DEFAULT_MEDIA_ID),
    baseMediaUrl,
    vercelDeployHook,
  };
}

async function appendActivityLog(
  db: SupabaseClient,
  ownerId: string,
  params: {
    actionType: string;
    actor: string;
    summary: string;
    details?: string;
  },
) {
  const nowMs = Date.now();
  const logId = `log-muse-${nowMs}-${randomUUID().slice(0, 8)}`;
  const payload = {
    id: logId,
    timestamp: nowMs,
    actionType: params.actionType,
    actor: params.actor,
    summary: params.summary,
    details: params.details || '',
  };
  await db
    .from('mst_ai_activity_logs')
    .upsert(
      {
        user_id: ownerId,
        id: logId,
        occurred_at: new Date(nowMs).toISOString(),
        action_type: params.actionType,
        actor: params.actor,
        summary: params.summary,
        payload,
      },
      { onConflict: 'user_id,id' },
    )
    .then(() => undefined, () => undefined);
}

export function createMuseApiRouter(options: MuseApiRouterOptions = {}): express.Router {
  const router = express.Router();
  const env = options.env || process.env;
  const safeHttpsChecker = options.isSafePublicHttpsUrl || defaultIsSafePublicHttpsUrl;
  let lastEnvTokenUsedAt: string | null = null;

  const getDb = (): SupabaseClient | null => options.supabase || null;

  const resolveOwnerId = async (fallbackOwnerId?: string | null): Promise<string | null> => {
    if (fallbackOwnerId) return fallbackOwnerId;
    if (options.resolveSystemOwnerId) {
      return options.resolveSystemOwnerId(fallbackOwnerId);
    }
    const db = getDb();
    if (!db) return null;
    try {
      const { data: userData } = await db.auth.admin.listUsers({ perPage: 1 });
      return userData?.users?.[0]?.id || null;
    } catch {
      return null;
    }
  };

  interface DbMuseTokenRecord {
    recordId: string;
    userId: string;
    scope: MuseKeyScope;
    tokenHash: string;
    tokenHint: string;
    updatedAt: string | null;
    lastUsedAt: string | null;
    rawPayload: Record<string, any>;
  }

  const getDbMuseTokenRecords = async (preferredOwnerId?: string | null): Promise<DbMuseTokenRecord[]> => {
    const db = getDb();
    if (!db) return [];
    try {
      let query = db
        .from('mst_ai_acquisition_records')
        .select('id, user_id, status, payload, updated_at')
        .eq('record_type', MUSE_CONFIG_RECORD_TYPE)
        .eq('status', 'active')
        .limit(20);
      if (preferredOwnerId) {
        query = query.eq('user_id', preferredOwnerId);
      }
      const { data, error } = await query;
      if (error || !Array.isArray(data)) return [];
      return data
        .map((row: any) => {
          const recordId = String(row?.id || '');
          const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
          const tokenHash = String(payload.tokenHash || '').trim();
          if (!/^[a-f0-9]{64}$/i.test(tokenHash)) return null;
          const scope = getScopeForRecordId(recordId, payload.scope);
          return {
            recordId,
            userId: String(row.user_id || ''),
            scope,
            tokenHash,
            tokenHint: String(payload.tokenHint || '****'),
            updatedAt: row.updated_at ? String(row.updated_at) : (payload.updatedAt ? String(payload.updatedAt) : null),
            lastUsedAt: payload.lastUsedAt ? String(payload.lastUsedAt) : null,
            rawPayload: payload,
          };
        })
        .filter((r): r is DbMuseTokenRecord => Boolean(r && r.userId));
    } catch {
      return [];
    }
  };

  const getUsageMetaLastUsedAt = async (preferredOwnerId?: string | null): Promise<string | null> => {
    const db = getDb();
    if (!db) return lastEnvTokenUsedAt;
    try {
      let query = db
        .from('mst_ai_acquisition_records')
        .select('payload')
        .eq('record_type', MUSE_CONFIG_RECORD_TYPE)
        .eq('id', MUSE_USAGE_META_RECORD_ID)
        .limit(5);
      if (preferredOwnerId) {
        query = query.eq('user_id', preferredOwnerId);
      }
      const { data } = await query;
      const rowTime = Array.isArray(data)
        ? data
            .map((r: any) => (r?.payload?.lastUsedAt ? String(r.payload.lastUsedAt) : null))
            .filter((t): t is string => Boolean(t))
            .sort()
            .pop() || null
        : null;
      if (rowTime && lastEnvTokenUsedAt) {
        return rowTime > lastEnvTokenUsedAt ? rowTime : lastEnvTokenUsedAt;
      }
      return rowTime || lastEnvTokenUsedAt;
    } catch {
      return lastEnvTokenUsedAt;
    }
  };

  const recordMuseKeyUsage = async (matchedRecord: DbMuseTokenRecord | null, requestedOwnerId?: string | null) => {
    const nowIso = new Date().toISOString();
    const db = getDb();
    if (!matchedRecord) {
      lastEnvTokenUsedAt = nowIso;
      if (!db) return;
      try {
        const ownerId = await resolveOwnerId(requestedOwnerId);
        if (!ownerId) return;
        await db.from('mst_ai_acquisition_records').upsert(
          {
            user_id: ownerId,
            id: MUSE_USAGE_META_RECORD_ID,
            record_type: MUSE_CONFIG_RECORD_TYPE,
            title: 'Muse連携最終利用メタ',
            status: 'meta',
            payload: { lastUsedAt: nowIso },
            updated_at: nowIso,
          },
          { onConflict: 'user_id,id' },
        );
      } catch {
        // non-fatal
      }
      return;
    }
    if (!db) return;
    try {
      await db
        .from('mst_ai_acquisition_records')
        .update({
          payload: {
            ...matchedRecord.rawPayload,
            lastUsedAt: nowIso,
          },
        })
        .eq('user_id', matchedRecord.userId)
        .eq('id', matchedRecord.recordId);
    } catch {
      // non-fatal
    }
  };

  const summarizeKeys = async (preferredOwnerId?: string | null) => {
    const envTokens = getConfiguredMuseTokens(env);
    const hasEnvToken = envTokens.length > 0;
    const dbTokenRecords = await getDbMuseTokenRecords(preferredOwnerId);
    const readRec = dbTokenRecords.find((r) => r.scope === 'read') || null;
    const writeRec = dbTokenRecords.find((r) => r.scope === 'write') || null;
    const legacyRec = dbTokenRecords.find((r) => r.scope === 'legacy') || null;
    const metaLastUsedAt = await getUsageMetaLastUsedAt(preferredOwnerId);

    const candidateTimestamps = [
      readRec?.lastUsedAt,
      writeRec?.lastUsedAt,
      legacyRec?.lastUsedAt,
      metaLastUsedAt,
    ].filter((v): v is string => Boolean(v));
    const lastUsedAt = candidateTimestamps.length > 0 ? candidateTimestamps.sort().pop() || null : null;

    return {
      hasEnvToken,
      hasDbToken: dbTokenRecords.length > 0,
      hasReadKey: Boolean(readRec),
      hasWriteKey: Boolean(writeRec),
      hasLegacyKey: Boolean(legacyRec),
      readRec,
      writeRec,
      legacyRec,
      lastUsedAt,
    };
  };

  type MuseAuthVerifyResult =
    | { ok: true; scope: MuseKeyScope; matchedRecord: DbMuseTokenRecord | null; resolvedOwnerId: string | null }
    | { ok: false; status: 401 | 403 | 503; error: string };

  const verifyMuseTokenAccess = async (params: {
    token: string;
    requiredScope: 'read' | 'write';
    preferredOwnerId?: string;
  }): Promise<MuseAuthVerifyResult> => {
    const expectedTokens = getConfiguredMuseTokens(env);
    const dbTokenRecords = await getDbMuseTokenRecords(params.preferredOwnerId);

    if (expectedTokens.length === 0 && dbTokenRecords.length === 0) {
      return {
        ok: false,
        status: 503,
        error: 'Muse API認証キーが未設定です。OS画面の「APIキー管理（読み取り／書き込み）」から発行してください。',
      };
    }

    if (isTokenMatch(params.token, expectedTokens)) {
      return {
        ok: true,
        scope: 'legacy',
        matchedRecord: null,
        resolvedOwnerId: params.preferredOwnerId || null,
      };
    }

    let matchedRecord: DbMuseTokenRecord | null = null;
    for (const rec of dbTokenRecords) {
      if (isTokenHashMatch(params.token, rec.tokenHash)) {
        matchedRecord = rec;
        break;
      }
    }

    if (!matchedRecord) {
      return {
        ok: false,
        status: 401,
        error: 'Muse API認証に失敗しました。X-Muse-Api-Key ヘッダーを確認してください。',
      };
    }

    if (params.requiredScope === 'write' && matchedRecord.scope === 'read') {
      return {
        ok: false,
        status: 403,
        error: '読み取り専用キーでは書き込み操作を実行できません。書き込み用キーを X-Muse-Api-Key に指定してください。',
      };
    }

    return {
      ok: true,
      scope: matchedRecord.scope,
      matchedRecord,
      resolvedOwnerId: matchedRecord.userId,
    };
  };

  const requireMuseAuth = (requiredScope: 'read' | 'write' = 'read'): express.RequestHandler => async (req, res, next) => {
    const preferredOwnerId =
      typeof req.query?.ownerId === 'string'
        ? req.query.ownerId
        : typeof (req.body as any)?.ownerId === 'string'
          ? (req.body as any).ownerId
          : undefined;
    const provided = extractMuseTokenFromRequest(req);
    const authRes = await verifyMuseTokenAccess({
      token: provided,
      requiredScope,
      preferredOwnerId,
    });

    if (!authRes.ok) {
      return res.status(authRes.status).json({
        success: false,
        error: authRes.error,
      });
    }

    if (authRes.resolvedOwnerId) {
      (req as any).museResolvedOwnerId = authRes.resolvedOwnerId;
    }
    (req as any).museKeyScope = authRes.scope;
    await recordMuseKeyUsage(authRes.matchedRecord, authRes.resolvedOwnerId || preferredOwnerId);
    return next();
  };

  const requireUserSession: express.RequestHandler = (req, res, next) => {
    if (options.requireAuth) {
      return options.requireAuth(req, res, next);
    }
    const user = (req as any).user;
    if (user?.id) {
      return next();
    }
    return res.status(401).json({ error: 'ログインが必要です。' });
  };

  async function publishArticleRecord(params: {
    db: SupabaseClient;
    ownerId: string;
    articleId: string;
    overrideData?: Record<string, any>;
    triggerDeploy?: boolean;
  }) {
    const { db, ownerId, articleId, overrideData, triggerDeploy = true } = params;
    const { data: existingRow, error: existingErr } = await db
      .from('mst_ai_acquisition_records')
      .select('id, user_id, record_type, title, product_id, status, payload, created_at, updated_at')
      .eq('user_id', ownerId)
      .eq('record_type', 'article')
      .eq('id', articleId)
      .maybeSingle();
    if (existingErr) throw existingErr;
    if (!existingRow) throw new Error('公開対象の記事が見つかりません。');

    const basePayload: Record<string, any> = {
      ...(existingRow.payload && typeof existingRow.payload === 'object' ? existingRow.payload : {}),
      ...(overrideData?.payload && typeof overrideData.payload === 'object' ? overrideData.payload : {}),
    };
    const title = String(overrideData?.title || existingRow.title || basePayload.title || '').trim();
    if (!title) throw new Error('公開対象の記事タイトルが見つかりません。');

    const [{ data: masterProducts }, { data: hpProducts }] = await Promise.all([
      db.from('products').select('*').limit(100),
      db
        .from('mst_ai_acquisition_records')
        .select('id, title, payload')
        .eq('user_id', ownerId)
        .eq('record_type', 'product')
        .limit(100),
    ]);

    const normalizedMasterProducts = (Array.isArray(masterProducts) ? masterProducts : [])
      .filter((p: any) => !p.owner_id || p.owner_id === ownerId)
      .map((p: any) => ({
        id: String(p.id),
        product_name: String(p.product_name || p.name || ''),
        product_type: p.product_type || p.archetype || null,
      }));

    const productId = (overrideData?.productId ?? existingRow.product_id ?? basePayload.productId ?? null) as string | null;
    const bodyText = String(basePayload.body || basePayload.content || overrideData?.body || '').trim();
    const metaDesc = String(basePayload.metaDescription || basePayload.excerpt || overrideData?.metaDescription || '').trim();
    const category = String(basePayload.category || overrideData?.category || '経営改善・利益改善').trim();
    const cleanVideo = sanitizeMediaUrl(basePayload.videoUrl);
    const videoMeta = parseVideoEmbed(cleanVideo);
    const autoYoutubeThumb = videoMeta?.provider === 'youtube' ? sanitizeMediaUrl(videoMeta.thumbnailUrl) : '';
    const cleanThumbnail =
      sanitizeMediaUrl(
        basePayload.thumbnailUrl || basePayload.heroImage || basePayload.eyecatchImage || basePayload.image,
      ) || autoYoutubeThumb;
    const contentFingerprint = sha256Hex(
      [title.trim().toLowerCase(), category.trim().toLowerCase(), bodyText.trim(), metaDesc, cleanVideo, cleanThumbnail].join('\n'),
    );

    const cleanSlug = buildReadableArticleSlug({
      title,
      slug: basePayload.slug || overrideData?.slug,
      existingId: articleId,
      keyword: basePayload.keyword,
      keywords: basePayload.keywords,
      category,
    });

    const mediaConfig = await resolveTargetMediaConfig(db, ownerId, String(basePayload.mediaId || ''));
    const hpUrl = `${mediaConfig.baseMediaUrl}/${cleanSlug}/`;
    const related = resolveArticleRelatedServicePayload({
      productId,
      products: normalizedMasterProducts,
      hpProducts: Array.isArray(hpProducts) ? (hpProducts as any[]) : [],
      category,
      currentRelatedServiceName: basePayload.relatedServiceName,
      currentRelatedServiceHref: basePayload.relatedServiceHref,
    });
    const keywordSync = syncArticleKeywordsPayload({
      title,
      keyword: basePayload.keyword,
      keywords: basePayload.keywords,
      category,
      outline: basePayload.outline,
      body: bodyText,
      sourceMemo: basePayload.sourceMemo,
    });

    const alreadyPublished =
      isPublishedStatus(existingRow.status, existingRow.payload?.publishStatus) &&
      String(existingRow.payload?.publishedUrl || '') === hpUrl &&
      String(existingRow.payload?.contentFingerprint || '') === contentFingerprint &&
      Boolean(existingRow.payload?.deploymentVerifiedAt);
    if (!overrideData && alreadyPublished) {
      return {
        articleId,
        title: String(existingRow.title || title),
        slug: cleanSlug,
        publishedUrl: hpUrl,
        publishedDate: String(existingRow.payload?.publishedDate || ''),
        deployTriggered: false,
        deploymentVerified: true,
        payload: existingRow.payload,
      };
    }

    const priorExecutionAt = Date.parse(String(basePayload.publishExecutionStartedAt || ''));
    if (
      basePayload.publishExecutionStatus === 'publishing' &&
      Number.isFinite(priorExecutionAt) &&
      Date.now() - priorExecutionAt < 120000
    ) {
      throw new Error('この記事はすでに公開処理中です。完了後に一覧を更新してください。');
    }

    let safeDeployHook = '';
    if (triggerDeploy) {
      if (!mediaConfig.vercelDeployHook) {
        throw new Error('公式HPの公開反映設定がありません。自社メディアの連携設定を確認してください。');
      }
      const safety = safeHttpsChecker(mediaConfig.vercelDeployHook);
      if (!safety.safe) {
        throw new Error(`公式HPの公開反映先を確認できません。${safety.reason ? ` ${safety.reason}` : ''}`);
      }
      safeDeployHook = mediaConfig.vercelDeployHook;
    }

    const publishedDate = String(basePayload.publishedDate || new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
    const nowIso = new Date().toISOString();
    const updatedPayload = {
      ...basePayload,
      source: basePayload.source || 'muse',
      mediaId: mediaConfig.mediaId,
      category,
      body: bodyText,
      content: bodyText,
      metaTitle: String(basePayload.metaTitle || title).trim(),
      metaDescription: metaDesc,
      excerpt: metaDesc,
      keyword: keywordSync.keyword,
      keywords: keywordSync.keywords,
      slug: cleanSlug,
      thumbnailUrl: cleanThumbnail,
      heroImage: cleanThumbnail,
      videoUrl: cleanVideo,
      relatedServiceName: related.relatedServiceName,
      relatedServiceHref: related.relatedServiceHref,
      publishedUrl: hpUrl,
      publishStatus: '公開',
      publishedDate,
      contentFingerprint,
      deploymentVerifiedAt: null,
      deploymentError: null,
    };

    const savePublishedRow = async (payload: Record<string, any>) => {
      const { error } = await db.from('mst_ai_acquisition_records').upsert(
        {
          user_id: ownerId,
          id: articleId,
          record_type: 'article',
          title,
          product_id: productId || null,
          status: '公開',
          payload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,id' },
      );
      if (error) throw error;
    };

    const executionId = randomUUID();
    const claimedPayload = {
      ...basePayload,
      publishExecutionStatus: 'publishing',
      publishExecutionStartedAt: nowIso,
      publishExecutionId: executionId,
    };
    const { data: claimRow, error: claimErr } = await db
      .from('mst_ai_acquisition_records')
      .update({ payload: claimedPayload, updated_at: nowIso })
      .eq('user_id', ownerId)
      .eq('id', articleId)
      .eq('updated_at', existingRow.updated_at)
      .select('id')
      .maybeSingle();
    if (claimErr) throw claimErr;
    if (!claimRow) {
      const { data: latestRow } = await db
        .from('mst_ai_acquisition_records')
        .select('status, payload')
        .eq('user_id', ownerId)
        .eq('id', articleId)
        .maybeSingle();
      if (
        latestRow &&
        isPublishedStatus(latestRow.status, latestRow.payload?.publishStatus) &&
        String(latestRow.payload?.contentFingerprint || '') === contentFingerprint &&
        Boolean(latestRow.payload?.deploymentVerifiedAt)
      ) {
        return {
          articleId,
          title,
          slug: cleanSlug,
          publishedUrl: hpUrl,
          publishedDate: String(latestRow.payload?.publishedDate || ''),
          deployTriggered: false,
          deploymentVerified: true,
          payload: latestRow.payload,
        };
      }
      throw new Error('この記事の公開処理が別の操作で開始されました。完了後に一覧を更新してください。');
    }

    const payloadWithClaim = { ...updatedPayload, publishExecutionStatus: 'publishing', publishExecutionStartedAt: nowIso, publishExecutionId: executionId };
    let articleSaved = false;
    try {
      await savePublishedRow(payloadWithClaim);
      articleSaved = true;

      let deployTriggered = false;
      if (triggerDeploy) {
        const deployRes = await fetch(safeDeployHook, {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
        });
        if (!deployRes.ok) {
          throw new Error(`公式HPの更新反映を開始できませんでした（HTTP ${deployRes.status}）。`);
        }
        deployTriggered = true;

        // The hook only queues a deployment. Wait until the article URL is actually served before
        // reporting success, so an accepted hook response cannot leave a false "published" state.
        const checkUrl = new URL(hpUrl);
        checkUrl.searchParams.set('_mst_publish_check', String(Date.now()));
        let pageReady = false;
        for (let attempt = 0; attempt < 14; attempt += 1) {
          try {
            const pageRes = await fetch(checkUrl.toString(), {
              method: 'GET',
              cache: 'no-store',
              headers: { 'cache-control': 'no-cache' },
              signal: AbortSignal.timeout(2500),
            });
            if (pageRes.ok) {
              pageReady = true;
              break;
            }
          } catch {
            // The deployment may still be building; retry within the serverless request window.
          }
          if (attempt < 13) await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        if (!pageReady) {
          throw new Error(`公開先に記事がまだ反映されていません。公開URL: ${hpUrl}。時間をおいて再試行してください。`);
        }
      }

      const verifiedPayload = {
        ...updatedPayload,
        publishExecutionStatus: 'completed',
        publishExecutionId: null,
        deploymentVerifiedAt: triggerDeploy ? new Date().toISOString() : null,
        deploymentError: null,
      };
      await savePublishedRow(verifiedPayload);

      return {
        articleId,
        title,
        slug: cleanSlug,
        publishedUrl: hpUrl,
        publishedDate,
        deployTriggered,
        deploymentVerified: Boolean(verifiedPayload.deploymentVerifiedAt),
        payload: verifiedPayload,
      };
    } catch (err) {
      if (articleSaved || claimRow) {
        const { error: restoreErr } = await db
          .from('mst_ai_acquisition_records')
          .update({
            status: existingRow.status,
            payload: existingRow.payload,
            updated_at: existingRow.updated_at,
          })
          .eq('user_id', ownerId)
          .eq('id', articleId)
          .eq('payload->>publishExecutionId', executionId);
        if (restoreErr) console.error('[Muse API] Failed to restore article after publish error:', restoreErr);
      }
      throw err;
    }
  }

  // 1. Public Status Endpoint (never exposes secret values or hints)
  router.get('/api/muse/status', async (_req, res) => {
    const keySummary = await summarizeKeys();
    const tokenConfigured = keySummary.hasEnvToken || keySummary.hasDbToken;
    const dbConnected = Boolean(getDb());
    return res.json({
      success: true,
      enabled: tokenConfigured,
      mode: tokenConfigured ? 'configured' : 'standby',
      hasEnvToken: keySummary.hasEnvToken,
      hasDbToken: keySummary.hasDbToken,
      hasReadKey: keySummary.hasReadKey,
      hasWriteKey: keySummary.hasWriteKey,
      lastUsedAt: keySummary.lastUsedAt,
      readKey: {
        configured: keySummary.hasReadKey,
        updatedAt: keySummary.readRec?.updatedAt || null,
        lastUsedAt: keySummary.readRec?.lastUsedAt || null,
      },
      writeKey: {
        configured: keySummary.hasWriteKey,
        updatedAt: keySummary.writeRec?.updatedAt || null,
        lastUsedAt: keySummary.writeRec?.lastUsedAt || null,
      },
      dbConnected,
      authHeaders: ['X-Muse-Api-Key'],
      endpoints: [
        { method: 'GET', path: '/api/muse/status', description: '連携ステータス確認（認証不要・機密値非公開）' },
        { method: 'POST', path: '/api/muse/test', description: 'Muse連携の接続テスト（OS認証または X-Muse-Api-Key）' },
        { method: 'GET', path: '/api/muse/summary', description: '事業KPI・商品・記事・タスク・承認履歴サマリー取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/email/send', description: 'チャット承認済みメール送信（書き込み用キー・OS履歴記録）' },
        { method: 'GET', path: '/api/muse/tasks', description: 'タスク一覧取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/tasks', description: 'チャット承認済みタスク登録（書き込み用キー・即時反映）' },
        { method: 'PATCH', path: '/api/muse/tasks/:id', description: 'チャット承認済みタスク更新・完了（書き込み用キー・即時反映）' },
        { method: 'GET', path: '/api/muse/reminders', description: 'リマインド一覧取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/reminders', description: 'チャット承認済みリマインド登録（書き込み用キー・即時反映）' },
        { method: 'PATCH', path: '/api/muse/reminders/:id', description: 'チャット承認済みリマインド更新・完了（書き込み用キー・即時反映）' },
        { method: 'GET', path: '/api/muse/inbox', description: '受信箱（メール・LINE・フォーム・アシスタ）未読／一覧確認（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/inbox/confirm', description: 'チャット承認済み受信確認（既読・ステータス更新・OS履歴記録）' },
        { method: 'GET', path: '/api/muse/prospects', description: '見込み企業一覧取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/prospects', description: 'チャット承認済み見込み企業登録・更新（書き込み用キー・即時反映）' },
        { method: 'GET', path: '/api/muse/automations', description: 'LINE・メール自動配信シナリオ・自動返信設定一覧取得（読み取り用キー）' },
        { method: 'PATCH', path: '/api/muse/automations/:id', description: 'LINE・メール自動配信シナリオの修正・稼働切替（書き込み用キー・即時反映）' },
        { method: 'GET', path: '/api/muse/knowledge', description: '社内ナレッジ一覧取得（読み取り用キー）' },
        { method: 'GET', path: '/api/knowledge', description: '社内ナレッジ一覧取得（互換URL）' },
        { method: 'GET', path: '/api/muse/knowledge/:id', description: '社内ナレッジ詳細取得（読み取り用キー）' },
        { method: 'GET', path: '/api/knowledge/:id', description: '社内ナレッジ詳細取得（互換URL）' },
        { method: 'POST', path: '/api/muse/knowledge', description: '社内ナレッジ登録（チャット承認／自動承認で即時反映・下書き承認待ちも可）' },
        { method: 'POST', path: '/api/muse/knowledge/drafts', description: '社内ナレッジ作成（チャット承認で即時反映・下書き承認待ちも可）' },
        { method: 'POST', path: '/api/knowledge', description: '社内ナレッジ登録（互換URL）' },
        { method: 'POST', path: '/api/knowledge/drafts', description: '社内ナレッジ作成（互換URL）' },
        { method: 'PUT', path: '/api/muse/knowledge/:id', description: '社内ナレッジ更新（チャット承認で即時反映）' },
        { method: 'PATCH', path: '/api/muse/knowledge/:id', description: '社内ナレッジ更新（チャット承認で即時反映）' },
        { method: 'PUT', path: '/api/knowledge/:id', description: '社内ナレッジ更新（互換URL）' },
        { method: 'PATCH', path: '/api/knowledge/:id', description: '社内ナレッジ更新（互換URL）' },
        { method: 'POST', path: '/api/muse/drafts/article', description: '公式HP記事作成（チャット承認フラグで即時公開・未指定時は下書き承認待ち）' },
        { method: 'POST', path: '/api/muse/articles', description: '公式HP記事作成／公開（チャット承認フラグで即時公開）' },
        { method: 'PATCH', path: '/api/muse/articles/:id', description: '公式HP記事更新・公開（書き込み用キー）' },
        { method: 'GET', path: '/api/muse/articles', description: '登録済み記事一覧（下書き・公開）の取得（読み取り用キー）' },
        { method: 'GET', path: '/api/muse/ashista/summary', description: 'アシスタ大垣の事業ルール・ブログ・LINE・問い合わせサマリー取得（読み取り用キー）' },
        { method: 'GET', path: '/api/muse/ashista/articles', description: 'アシスタブログ記事一覧の取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/ashista/drafts/article', description: 'アシスタブログ記事作成（チャット承認フラグで即時公開・未指定時は下書き承認待ち）' },
        { method: 'POST', path: '/api/muse/ashista/articles', description: 'アシスタブログ記事作成／公開（チャット承認フラグで即時公開）' },
        { method: 'PATCH', path: '/api/muse/ashista/articles/:id', description: 'アシスタブログ記事更新・公開（書き込み用キー）' },
        { method: 'GET', path: '/api/muse/ashista/line', description: 'アシスタ公式LINE（@436zbvpf）のリッチメニュー・自動返信ルール取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/chat-approvals/draft', description: 'チャット提示用の一時承認トークン発行（対象・内容ハッシュ紐付け・有効期限付き・二重実行防止）' },
        { method: 'GET', path: '/api/muse/segments', description: '対象リスト（旧：配信セグメント）一覧取得（読み取り用キー）' },
        { method: 'PUT', path: '/api/muse/ashista/line/auto-reply', description: 'アシスタ公式LINEの挨拶・時間外・キーワード自動返信ルール更新（書き込み用キー）' },
        { method: 'POST', path: '/api/muse/ashista/line/rich-menu', description: 'アシスタ公式LINEの4枠リッチメニュー更新・反映（公開変更のため事前確認必須・書き込み用キー）' },
        { method: 'GET', path: '/api/muse/ashista/inquiries', description: 'アシスタ問い合わせ・応募一覧の取得（読み取り用キー）' },
      ],
    });
  });

  // 2. External Muse API: Business & Media Summary
  router.get('/api/muse/summary', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) {
        return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      }

      const [
        productsRes,
        contractsRes,
        invoicesRes,
        tasksRes,
        approvalsRes,
        prefsRes,
        articlesRes,
        knowledgeCountRes,
      ] = await Promise.all([
        db.from('products').select('*').limit(100),
        db.from('customer_contracts').select('id, status, product_id, company_id').eq('owner_id', ownerId).limit(500),
        db.from('customer_invoices').select('id, status, amount, tax_amount, product_id').eq('owner_id', ownerId).limit(500),
        db.from('mst_ai_tasks').select('id, title, status, priority, due_date, updated_at').eq('user_id', ownerId).order('updated_at', { ascending: false }).limit(50),
        db.from('mst_ai_approvals').select('id, status, action_title, requested_by, created_at, payload').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(50),
        db.from('mst_ai_user_preferences').select('top_goal, user_profile').eq('user_id', ownerId).maybeSingle(),
        db.from('mst_ai_acquisition_records').select('id, title, product_id, status, payload, updated_at').eq('user_id', ownerId).eq('record_type', 'article').order('updated_at', { ascending: false }).limit(100),
        db.from('mst_ai_knowledge_items').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
      ]);

      const products = (productsRes.data || []).filter(
        (p: any) => (!p.owner_id || p.owner_id === ownerId) && p.status !== 'archived',
      );
      const contracts = contractsRes.data || [];
      const invoices = invoicesRes.data || [];
      const tasks = tasksRes.data || [];
      const approvals = approvalsRes.data || [];
      const articles = articlesRes.data || [];

      let paidRevenue = 0;
      let unpaidBilled = 0;
      for (const inv of invoices as any[]) {
        const amount = Number(inv.amount || 0);
        const tax = inv.tax_amount !== null && inv.tax_amount !== undefined ? Number(inv.tax_amount) : Math.floor(amount * 0.1);
        if (inv.status === 'paid') paidRevenue += amount + tax;
        else if (inv.status === 'issued' || inv.status === 'overdue') unpaidBilled += amount + tax;
      }

      const signedContractsCount = (contracts as any[]).filter((c) => c.status === 'signed').length;
      const publishedArticles = (articles as any[]).filter((a) => isPublishedStatus(a.status, a.payload?.publishStatus));
      const draftArticles = (articles as any[]).filter((a) => !isPublishedStatus(a.status, a.payload?.publishStatus));
      const pendingApprovals = (approvals as any[]).filter((a) => a.status === 'pending');

      const companyProfile = (prefsRes.data?.user_profile as any)?.companyProfile || {};

      return res.json({
        success: true,
        generatedAt: new Date().toISOString(),
        business: {
          companyName: String(companyProfile.companyName || 'MSTコンサルティング'),
          websiteUrl: String(companyProfile.websiteUrl || DEFAULT_SITE_URL),
          topGoal: String(prefsRes.data?.top_goal || ''),
          businessSummary: String(companyProfile.businessSummary || ''),
        },
        kpis: {
          activeProductsCount: products.length,
          signedContractsCount,
          paidRevenueJpy: paidRevenue,
          unpaidBilledJpy: unpaidBilled,
          knowledgeItemsCount: Number(knowledgeCountRes.count || 0),
          pendingApprovalsCount: pendingApprovals.length,
          publishedArticlesCount: publishedArticles.length,
          draftArticlesCount: draftArticles.length,
        },
        products: products.map((p: any) => ({
          id: p.id,
          name: p.product_name || p.name || '',
          archetype: p.product_type || p.archetype || null,
          price: p.price ?? p.monthly_fee ?? p.initial_fee ?? null,
          salesInitialFee: p.sales_initial_fee ?? p.initial_fee ?? null,
          salesMonthlyFee: p.sales_monthly_fee ?? p.monthly_fee ?? null,
          summary: p.summary ?? p.description ?? '',
        })),
        media: {
          publishedCount: publishedArticles.length,
          draftCount: draftArticles.length,
          recentArticles: (articles as any[]).slice(0, 30).map((a) => ({
            id: a.id,
            title: a.title,
            status: isPublishedStatus(a.status, a.payload?.publishStatus) ? '公開' : '下書き',
            slug: a.payload?.slug || '',
            category: a.payload?.category || '',
            keyword: a.payload?.keyword || '',
            publishedUrl: a.payload?.publishedUrl || '',
            source: a.payload?.source || 'manual',
            updatedAt: a.updated_at,
          })),
        },
        tasks: {
          total: tasks.length,
          pendingApproval: tasks.filter((t: any) => t.status === 'pending_approval').length,
          inProgress: tasks.filter((t: any) => t.status === 'in_progress').length,
          waiting: tasks.filter((t: any) => t.status === 'waiting').length,
        },
        pendingApprovals: pendingApprovals.slice(0, 20).map((a: any) => ({
          id: a.id,
          actionTitle: a.action_title,
          actionType: a.payload?.actionType || '',
          articleId: a.payload?.articleId || null,
          requestedBy: a.requested_by,
          createdAt: a.created_at,
        })),
      });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/summary error:', err);
      return res.status(500).json({ success: false, error: err?.message || 'サマリー情報の取得に失敗しました。' });
    }
  });

  // 3. External Muse API: Knowledge List & Search
  const handleKnowledgeList: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) {
        return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      }

      const categoryFilter = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));

      let query = db
        .from('mst_ai_knowledge_items')
        .select('id, title, category, content, tags, source_task_id, source_role_id, created_at, updated_at, payload')
        .eq('user_id', ownerId)
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (categoryFilter && VALID_KNOWLEDGE_CATEGORIES.has(categoryFilter)) {
        query = query.eq('category', categoryFilter);
      }

      const { data, error } = await query;
      if (error) throw error;

      const items = (data || [])
        .map((row: any) => {
          const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
          return {
            id: String(row.id),
            title: String(row.title || payload.title || ''),
            category: String(row.category || payload.category || 'business'),
            content: String(row.content ?? payload.content ?? ''),
            tags: Array.isArray(row.tags) ? row.tags : Array.isArray(payload.tags) ? payload.tags : [],
            sourceRoleId: row.source_role_id || payload.sourceRoleId || null,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        })
        .filter((item) => {
          if (!q) return true;
          const haystack = `${item.title} ${item.content} ${item.tags.join(' ')}`.toLowerCase();
          return haystack.includes(q);
        });

      return res.json({
        success: true,
        count: items.length,
        items,
      });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/knowledge error:', err);
      return res.status(500).json({ success: false, error: err?.message || 'ナレッジ取得に失敗しました。' });
    }
  };
  router.get('/api/muse/knowledge', requireMuseAuth('read'), handleKnowledgeList);
  router.get('/api/knowledge', requireMuseAuth('read'), handleKnowledgeList);

  // Retrieve one registered knowledge item by id.
  const handleKnowledgeGet: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const requestedOwnerId = typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const { data, error } = await db.from('mst_ai_knowledge_items')
        .select('id, title, category, content, tags, source_role_id, created_at, updated_at, payload')
        .eq('user_id', ownerId).eq('id', req.params.id).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ success: false, error: '指定された社内ナレッジが見つかりません。' });
      const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
      return res.json({ success: true, item: {
        id: String(data.id), title: String(data.title || payload.title || ''),
        category: String(data.category || payload.category || 'business'),
        content: String(data.content ?? payload.content ?? ''),
        tags: Array.isArray(data.tags) ? data.tags : Array.isArray(payload.tags) ? payload.tags : [],
        sourceRoleId: data.source_role_id || payload.sourceRoleId || null,
        createdAt: data.created_at, updatedAt: data.updated_at,
      } });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/knowledge/:id error:', err);
      return res.status(500).json({ success: false, error: err?.message || 'ナレッジ取得に失敗しました。' });
    }
  };
  router.get('/api/muse/knowledge/:id', requireMuseAuth('read'), handleKnowledgeGet);
  router.get('/api/knowledge/:id', requireMuseAuth('read'), handleKnowledgeGet);
  // 4. External Muse API: Knowledge Submission (approval-queued by default; write-scoped key always requires approval)
  const handleKnowledgeSubmission: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const routeKnowledgeId = String(req.params.id || '').trim();
      const requestedKnowledgeId = routeKnowledgeId || String(body.id || '').trim();
      let existingItem: any = null;
      if (routeKnowledgeId) {
        const { data, error } = await db.from('mst_ai_knowledge_items')
          .select('id, title, category, content, tags').eq('user_id', (req as any).museResolvedOwnerId).eq('id', routeKnowledgeId).maybeSingle();
        if (error) throw error;
        existingItem = data;
        if (!existingItem) return res.status(404).json({ success: false, error: '更新対象の社内ナレッジが見つかりません。' });
      }
      const title = String(body.title ?? existingItem?.title ?? '').trim();
      const content = String(body.content ?? existingItem?.content ?? '').trim();
      if (!title || !content) {
        return res.status(400).json({ success: false, error: 'title と content は必須です。' });
      }
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) {
        return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      }

      const category = normalizeKnowledgeCategory(body.category ?? existingItem?.category);
      const tags = body.tags === undefined && existingItem ? splitKeywordList(existingItem.tags) : splitKeywordList(body.tags);
      const knowledgeId = requestedKnowledgeId || `muse-know-${Date.now()}-${randomUUID().slice(0, 6)}`;
      const { data: prefRow } = await db
        .from('mst_ai_user_preferences')
        .select('ai_model_settings')
        .eq('user_id', ownerId)
        .maybeSingle();
      const knowledgeAutoApprove = Boolean((prefRow?.ai_model_settings as Record<string, unknown> | null)?.knowledgeAutoApprove);
      const explicitChatApproved =
        body.chatApproved === true ||
        body.approvedInChat === true ||
        body.approvedByChat === true ||
        body.approvalSource === 'chat' ||
        body.autoApprove === true ||
        body.autoApply === true ||
        body.execute === true ||
        body.executeNow === true ||
        String(body.status || '').trim().toLowerCase() === 'applied' ||
        String(body.status || '').trim().toLowerCase() === 'approved';
      const isDraftKnowledgePath = req.path.includes('/drafts');
      const forcePending =
        body.requireApproval === true ||
        body.requireOsApproval === true ||
        body.draftOnly === true ||
        body.approvalMode === 'pending' ||
        body.approvalMode === 'os_pending' ||
        body.chatApproved === false;
      const autoApply =
        !forcePending &&
        (!isDraftKnowledgePath ||
          knowledgeAutoApprove ||
          explicitChatApproved ||
          Boolean(routeKnowledgeId) ||
          Boolean(body.approvalToken || body.chatApprovalToken || body.chatApprovalId || req.header('x-muse-approval-token')));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (autoApply) {
        const descriptor = buildCanonicalActionDescriptor(
          requestedKnowledgeId ? 'knowledge_update' : 'knowledge_create',
          { ...body, id: routeKnowledgeId || body.id || '' },
          routeKnowledgeId || undefined,
        );
        let verification: VerifiedChatApprovalResult | null = null;
        try {
          verification = await verifyAndConsumeChatApprovalOrIdempotency({
            db,
            ownerId,
            req,
            actionType: requestedKnowledgeId ? 'knowledge_update' : 'knowledge_create',
            body,
            targetKey: descriptor.targetKey,
            canonicalPayload: descriptor.canonicalPayload,
          });
          const knowledgePayload = {
            id: knowledgeId,
            title,
            category,
            content,
            tags,
            source: 'muse',
            createdAt: nowMs,
            updatedAt: nowMs,
          };
          const { error } = await db.from('mst_ai_knowledge_items').upsert(
            {
              user_id: ownerId,
              id: knowledgeId,
              title,
              category,
              content,
              tags,
              created_at: nowIso,
              updated_at: nowIso,
              payload: knowledgePayload,
            },
            { onConflict: 'user_id,id' },
          );
          if (error) throw error;

          const approvedVia = verification?.approvalId
            ? 'chat'
            : explicitChatApproved
              ? 'chat'
              : knowledgeAutoApprove
                ? 'auto_setting'
                : 'chat';
          const actionType: MuseActionType = requestedKnowledgeId ? 'knowledge_update' : 'knowledge_create';
          const actionTitle = requestedKnowledgeId
            ? `社内ナレッジ更新（チャット承認済み）: ${title}`
            : `社内ナレッジ登録（チャット承認済み）: ${title}`;
          const approvalId = await recordChatApprovedHistory({
            db,
            ownerId,
            existingApprovalId: verification?.approvalId,
            actionType,
            actionTitle,
            taskTitle: `Museナレッジ反映: ${title}`,
            reason: String(body.reason || (approvedVia === 'auto_setting' ? '自動承認設定によりナレッジへ即時反映しました' : 'チャット承認によりナレッジへ即時反映しました')),
            requestedBy: String(body.requestedBy || 'Muse AI'),
            targetLabel: title,
            resolutionNote: approvedVia === 'auto_setting' ? '自動承認設定により反映' : 'チャット承認で実行',
            approvedVia,
            reviewArtifact: {
              title,
              category,
              content,
              tags,
              createdAt: nowMs,
            },
            extraPayload: {
              knowledgeId,
              contentHash: descriptor.contentHash,
              ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
            },
          });

          await appendActivityLog(db, ownerId, {
            actionType: 'task_updated',
            actor: approvedVia === 'auto_setting' ? 'Muse API' : 'チャット承認 (Muse)',
            summary: knowledgeAutoApprove && !explicitChatApproved && !verification?.approvalId
              ? `Muse連携（自動承認設定）によりナレッジ「${title}」を登録しました`
              : `チャット承認によりナレッジ「${title}」を登録・反映しました`,
          });
          return res.status(201).json({
            success: true,
            knowledgeId,
            approvalId,
            status: 'applied',
            approvalStatus: 'approved',
            approvedVia,
            autoApproved: knowledgeAutoApprove,
          });
        } catch (execErr: any) {
          if (execErr?.isGuardError) {
            return res.status(execErr.statusCode || 409).json({
              success: false,
              code: execErr.code,
              requiresReapproval: execErr.code === 'REAPPROVAL_REQUIRED' || execErr.code === 'APPROVAL_EXPIRED',
              requiresConfirmation: execErr.code === 'CONFIRMATION_REQUIRED',
              error: execErr.message,
            });
          }
          await recordChatExecutionFailure({
            db,
            ownerId,
            existingApprovalId: verification?.approvalId,
            actionType: requestedKnowledgeId ? 'knowledge_update' : 'knowledge_create',
            actionTitle: `社内ナレッジ登録（実行失敗）: ${title}`,
            targetLabel: title,
            requestedBy: String(body.requestedBy || 'Muse AI'),
            errorMessage: execErr?.message || 'ナレッジ登録に失敗しました。',
            contentHash: descriptor.contentHash,
            idempotencyKey: verification?.idempotencyKey,
          });
          throw execErr;
        }
      }

      const approvalId = `muse-appr-know-${Date.now()}-${randomUUID().slice(0, 6)}`;
      const actionType: MuseActionType = requestedKnowledgeId ? 'knowledge_update' : 'knowledge_create';
      const approvalPayload = {
        id: approvalId,
        source: 'muse',
        actionType,
        knowledgeId,
        taskTitle: `Museナレッジ提案: ${title}`,
        actionTitle: `社内ナレッジ登録の承認: ${title}`,
        reason: String(body.reason || 'Museからのナレッジ追加・更新リクエスト'),
        status: 'pending',
        requestedBy: String(body.requestedBy || 'Muse AI'),
        createdAt: nowMs,
        reviewArtifact: {
          title,
          category,
          content,
          tags,
          createdAt: nowMs,
        },
        knowledgeDraft: {
          id: knowledgeId,
          title,
          category,
          content,
          tags,
        },
      };

      const { error: apprErr } = await db.from('mst_ai_approvals').upsert(
        {
          user_id: ownerId,
          id: approvalId,
          task_id: null,
          status: approvalPayload.status,
          action_title: approvalPayload.actionTitle,
          requested_by: approvalPayload.requestedBy,
          source_automation_id: 'muse_api',
          created_at: nowIso,
          payload: approvalPayload,
        },
        { onConflict: 'user_id,id' },
      );
      if (apprErr) throw apprErr;

      return res.status(201).json({
        success: true,
        knowledgeId,
        approvalId,
        status: 'pending_approval',
        actionType,
      });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/knowledge error:', err);
      return res.status(500).json({ success: false, error: err?.message || 'ナレッジ登録に失敗しました。' });
    }
  };
  const handleKnowledgeDelete: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const routeKnowledgeId = String(req.params.id || '').trim();
    const body = { ...(req.body && typeof req.body === 'object' ? req.body : {}), id: routeKnowledgeId, delete: true };
    const descriptor = buildCanonicalActionDescriptor('knowledge_update', body, routeKnowledgeId || undefined);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      if (!routeKnowledgeId) return res.status(400).json({ success: false, error: '削除対象のナレッジIDを指定してください。' });

      const { data: existingItem, error: findErr } = await db
        .from('mst_ai_knowledge_items')
        .select('id, title')
        .eq('user_id', ownerId)
        .eq('id', routeKnowledgeId)
        .maybeSingle();
      if (findErr) throw findErr;
      if (!existingItem) return res.status(404).json({ success: false, error: '削除対象の社内ナレッジが見つかりません。' });

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'knowledge_update',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
        highImpactReason: '社内ナレッジの削除は取り消しにくいため、実行前にチャットでユーザーの確認（confirmedInChat: true または承認トークン）を取得してください。',
      });

      const { error: delErr } = await db
        .from('mst_ai_knowledge_items')
        .delete()
        .eq('user_id', ownerId)
        .eq('id', routeKnowledgeId);
      if (delErr) throw delErr;

      const title = String(existingItem.title || routeKnowledgeId);
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'knowledge_update',
        actionTitle: `社内ナレッジ削除（チャット承認済み）: ${title}`,
        taskTitle: `Museナレッジ削除: ${title}`,
        reason: String(body.reason || 'チャット承認により社内ナレッジを削除しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        targetLabel: title,
        extraPayload: {
          knowledgeId: routeKnowledgeId,
          deleted: true,
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認によりナレッジ「${title}」を削除しました`,
      });
      return res.json({ success: true, knowledgeId: routeKnowledgeId, status: 'deleted', approvalStatus: 'approved', approvedVia: 'chat', approvalId });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'knowledge_update',
          actionTitle: `社内ナレッジ削除（実行失敗）: ${routeKnowledgeId}`,
          targetLabel: routeKnowledgeId,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          errorMessage: err?.message || 'ナレッジ削除に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      return res.status(500).json({ success: false, error: err?.message || 'ナレッジ削除に失敗しました。' });
    }
  };
  router.post('/api/muse/knowledge', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.post('/api/muse/knowledge/drafts', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.put('/api/muse/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.patch('/api/muse/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.delete('/api/muse/knowledge/:id', requireMuseAuth('write'), handleKnowledgeDelete);
  // Compatibility aliases for clients configured against the earlier /api/knowledge base path.
  router.post('/api/knowledge', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.post('/api/knowledge/drafts', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.put('/api/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.patch('/api/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.delete('/api/knowledge/:id', requireMuseAuth('write'), handleKnowledgeDelete);

  // 5. External Muse API: List Articles (Drafts & Published)
  router.get('/api/muse/articles', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) {
        return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      }
      const { data, error } = await db
        .from('mst_ai_acquisition_records')
        .select('id, title, product_id, status, payload, created_at, updated_at')
        .eq('user_id', ownerId)
        .eq('record_type', 'article')
        .order('updated_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      const items = (data || []).map((row: any) => ({
        id: row.id,
        title: row.title,
        productId: row.product_id,
        status: isPublishedStatus(row.status, row.payload?.publishStatus) ? '公開' : '下書き',
        slug: row.payload?.slug || '',
        category: row.payload?.category || '',
        keyword: row.payload?.keyword || '',
        publishedUrl: row.payload?.publishedUrl || '',
        source: row.payload?.source || 'manual',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/articles error:', err);
      return res.status(500).json({ success: false, error: err?.message || '記事一覧の取得に失敗しました。' });
    }
  });

  // 6. External Muse API: Create / Update Article Draft (+ Queue Publish Approval)
  async function handleCreateArticleDraft(req: express.Request, res: express.Response) {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const title = String(body.title || body.articleTitle || '').trim();
      const rawBody = String(body.body || body.content || body.markdown || body.html || '').trim();
      const outline = String(body.outline || '').trim();

      if (!title) {
        return res.status(400).json({ success: false, error: '記事タイトル（title）は必須です。' });
      }
      if (!rawBody && !outline) {
        return res.status(400).json({ success: false, error: '記事本文（body または content）は必須です。' });
      }

      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) {
        return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      }

      const idempotencyKey = String(body.idempotencyKey || req.header('Idempotency-Key') || '').trim();
      const stableArticleKey = idempotencyKey || sha256Hex(
        [title.toLowerCase(), rawBody, outline, String(body.mediaId || ''), String(body.category || '')].join('\n'),
      ).slice(0, 32);
      const articleId = String(body.id || body.articleId || `muse-article-${stableArticleKey}`).trim();
      const category = String(body.category || '経営改善・利益改善').trim();
      const metaDescription = String(body.metaDescription || body.excerpt || body.description || '').trim();
      const metaTitle = String(body.metaTitle || title).trim();
      const productId = body.productId ? String(body.productId).trim() : null;
      const videoUrl = sanitizeMediaUrl(body.videoUrl);
      const videoMeta = parseVideoEmbed(videoUrl);
      const autoYoutubeThumb = videoMeta?.provider === 'youtube' ? sanitizeMediaUrl(videoMeta.thumbnailUrl) : '';
      const thumbnailUrl =
        sanitizeMediaUrl(body.thumbnailUrl || body.heroImage || body.eyecatchImage || body.image) || autoYoutubeThumb;

      const cleanSlug = buildReadableArticleSlug({
        title,
        slug: body.slug ? String(body.slug) : undefined,
        existingId: articleId,
        keyword: body.keyword ? String(body.keyword) : undefined,
        keywords: body.keywords,
        category,
      });

      const [{ data: masterProducts }, { data: hpProducts }, mediaConfig] = await Promise.all([
        db.from('products').select('*').limit(100),
        db.from('mst_ai_acquisition_records').select('id, title, payload').eq('user_id', ownerId).eq('record_type', 'product').limit(100),
        resolveTargetMediaConfig(db, ownerId, body.mediaId ? String(body.mediaId) : undefined),
      ]);

      const normalizedMasterProducts = (Array.isArray(masterProducts) ? masterProducts : [])
        .filter((p: any) => !p.owner_id || p.owner_id === ownerId)
        .map((p: any) => ({
          id: String(p.id),
          product_name: String(p.product_name || p.name || ''),
          product_type: p.product_type || p.archetype || null,
        }));

      const related = resolveArticleRelatedServicePayload({
        productId,
        products: normalizedMasterProducts,
        hpProducts: Array.isArray(hpProducts) ? (hpProducts as any[]) : [],
        category,
        currentRelatedServiceName: body.relatedServiceName ? String(body.relatedServiceName) : undefined,
        currentRelatedServiceHref: body.relatedServiceHref ? String(body.relatedServiceHref) : undefined,
      });

      const keywordSync = syncArticleKeywordsPayload({
        title,
        keyword: body.keyword ? String(body.keyword) : undefined,
        keywords: body.keywords,
        category,
        outline,
        body: rawBody,
        sourceMemo: body.sourceMemo ? String(body.sourceMemo) : undefined,
      });

      const previewUrl = `${mediaConfig.baseMediaUrl}/${cleanSlug}/`;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const articlePayload = {
        source: 'muse',
        mediaId: mediaConfig.mediaId,
        category,
        outline,
        body: rawBody,
        content: rawBody,
        metaTitle,
        metaDescription,
        excerpt: metaDescription,
        keyword: keywordSync.keyword,
        keywords: keywordSync.keywords,
        slug: cleanSlug,
        thumbnailUrl,
        heroImage: thumbnailUrl,
        videoUrl,
        relatedServiceName: related.relatedServiceName,
        relatedServiceHref: related.relatedServiceHref,
        publishedUrl: '',
        publishStatus: '下書き',
        publishedDate: '',
        sourceMemo: String(body.sourceMemo || body.reason || 'Muse API経由で下書き作成'),
      };

      const { data: priorArticle, error: priorArticleErr } = await db
        .from('mst_ai_acquisition_records')
        .select('id, title, status, payload')
        .eq('user_id', ownerId)
        .eq('record_type', 'article')
        .eq('id', articleId)
        .maybeSingle();
      if (priorArticleErr) throw priorArticleErr;
      if (
        priorArticle &&
        isPublishedStatus(priorArticle.status, priorArticle.payload?.publishStatus) &&
        String(priorArticle.payload?.publishedUrl || '')
      ) {
        return res.status(200).json({
          success: true,
          id: priorArticle.id,
          articleId: priorArticle.id,
          status: '公開',
          publishStatus: '公開',
          approvalStatus: 'approved',
          slug: String(priorArticle.payload?.slug || cleanSlug),
          publishedUrl: String(priorArticle.payload?.publishedUrl),
          deployTriggered: false,
          alreadyPublished: true,
        });
      }

      const { error: upsertArticleErr } = await db.from('mst_ai_acquisition_records').upsert(
        {
          user_id: ownerId,
          id: articleId,
          record_type: 'article',
          title,
          product_id: productId || null,
          status: '下書き',
          payload: articlePayload,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,id' },
      );
      if (upsertArticleErr) throw upsertArticleErr;

      // Immediate publish on /api/muse/articles (or when chat-approved on /api/muse/drafts/article)
      const isDraftArticlePath = req.path.includes('/drafts/');
      const forcePending =
        body.requireApproval === true ||
        body.requireOsApproval === true ||
        body.draftOnly === true ||
        body.approvalMode === 'pending' ||
        body.approvalMode === 'os_pending' ||
        body.chatApproved === false;
      const wantsImmediatePublish =
        !forcePending &&
        (!isDraftArticlePath ||
          body.chatApproved === true ||
          body.approvedInChat === true ||
          body.approvedByChat === true ||
          body.approvalSource === 'chat' ||
          body.autoApprove === true ||
          body.autoPublish === true ||
          body.publishNow === true ||
          body.execute === true ||
          body.executeNow === true ||
          String(body.status || '').trim() === '公開' ||
          String(body.status || '').trim().toLowerCase() === 'published' ||
          Boolean(req.params.id) ||
          Boolean(body.approvalToken || body.chatApprovalToken || body.chatApprovalId || req.header('x-muse-approval-token')));

      if (wantsImmediatePublish) {
        const descriptor = buildCanonicalActionDescriptor('article_publish', body, req.params.id ? String(req.params.id) : undefined);
        let verification: VerifiedChatApprovalResult | null = null;
        try {
          verification = await verifyAndConsumeChatApprovalOrIdempotency({
            db,
            ownerId,
            req,
            actionType: 'article_publish',
            body,
            targetKey: descriptor.targetKey,
            canonicalPayload: descriptor.canonicalPayload,
          });
          const mediaHasHook = Boolean(mediaConfig.vercelDeployHook);
          const shouldTriggerDeploy =
            body.triggerDeploy === true
              ? true
              : body.triggerDeploy === false
                ? false
                : mediaHasHook;
          const published = await publishArticleRecord({
            db,
            ownerId,
            articleId,
            triggerDeploy: shouldTriggerDeploy,
          });
          const approvalId = await recordChatApprovedHistory({
            db,
            ownerId,
            existingApprovalId: verification?.approvalId,
            actionType: 'article_publish',
            actionTitle: `公式HP記事の公開（チャット承認済み）: ${title}`,
            taskTitle: `公式HP記事公開: ${title}`,
            reason: String(body.reason || 'チャット承認により公式HP記事を公開しました。'),
            requestedBy: String(body.requestedBy || 'Muse AI'),
            targetLabel: published.publishedUrl || title,
            reviewArtifact: {
              title,
              category: 'deliverable',
              content: rawBody || outline,
              tags: keywordSync.keywords,
              createdAt: nowMs,
            },
            extraPayload: {
              articleId,
              publishedUrl: published.publishedUrl,
              contentHash: descriptor.contentHash,
              ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
              draftSummary: {
                articleId,
                slug: published.slug,
                category,
                keyword: keywordSync.keyword,
                metaDescription,
                relatedServiceName: related.relatedServiceName,
                relatedServiceHref: related.relatedServiceHref,
                thumbnailUrl,
                previewUrl: published.publishedUrl || previewUrl,
              },
            },
          });
          await appendActivityLog(db, ownerId, {
            actionType: 'approval_resolved',
            actor: 'チャット承認 (Muse)',
            summary: `チャット承認により公式HP記事「${title}」を即時公開しました`,
            details: published.publishedUrl,
          });
          return res.status(201).json({
            success: true,
            id: articleId,
            articleId,
            approvalId,
            status: '公開',
            publishStatus: '公開',
            approvalStatus: 'approved',
            approvedVia: 'chat',
            slug: published.slug,
            publishedUrl: published.publishedUrl,
            deployTriggered: published.deployTriggered,
          });
        } catch (execErr: any) {
          if (execErr?.isGuardError) {
            return res.status(execErr.statusCode || 409).json({
              success: false,
              code: execErr.code,
              requiresReapproval: execErr.code === 'REAPPROVAL_REQUIRED' || execErr.code === 'APPROVAL_EXPIRED',
              requiresConfirmation: execErr.code === 'CONFIRMATION_REQUIRED',
              error: execErr.message,
            });
          }
          await recordChatExecutionFailure({
            db,
            ownerId,
            existingApprovalId: verification?.approvalId,
            actionType: 'article_publish',
            actionTitle: `公式HP記事の公開（実行失敗）: ${title}`,
            targetLabel: title,
            requestedBy: String(body.requestedBy || 'Muse AI'),
            errorMessage: execErr?.message || '記事公開に失敗しました。',
            contentHash: descriptor.contentHash,
            idempotencyKey: verification?.idempotencyKey,
          });
          throw execErr;
        }
      }

      // Queue approval item in mst_ai_approvals so OS screen shows draft -> approve -> publish
      const { data: existingMuseApprovals } = await db
        .from('mst_ai_approvals')
        .select('id, status, payload')
        .eq('user_id', ownerId)
        .eq('source_automation_id', 'muse_api')
        .limit(100);

      const matchedApproval = (existingMuseApprovals || []).find(
        (row: any) => row.payload?.articleId === articleId && row.payload?.actionType === 'article_publish',
      );
      const approvalId = matchedApproval?.id || `muse-appr-art-${Date.now()}-${randomUUID().slice(0, 6)}`;

      const approvalPayload = {
        id: approvalId,
        source: 'muse',
        actionType: 'article_publish' as MuseActionType,
        articleId,
        taskTitle: `公式HP記事ドラフト: ${title}`,
        actionTitle: `公式HP記事の公開承認: ${title}`,
        reason: String(body.reason || 'Museから公式HP記事の下書きが送信されました。内容を確認し承認すると公式HPへ公開されます。'),
        status: String(matchedApproval?.status || 'pending'),
        resolvedAt: matchedApproval?.payload?.resolvedAt,
        resolutionNote: matchedApproval?.payload?.resolutionNote,
        requestedBy: String(body.requestedBy || 'Muse AI'),
        sourceAutomationId: 'muse_api',
        createdAt: nowMs,
        reviewArtifact: {
          title,
          category: 'deliverable',
          content: rawBody || outline,
          tags: keywordSync.keywords,
          createdAt: nowMs,
        },
        draftSummary: {
          articleId,
          slug: cleanSlug,
          category,
          keyword: keywordSync.keyword,
          metaDescription,
          relatedServiceName: related.relatedServiceName,
          relatedServiceHref: related.relatedServiceHref,
          thumbnailUrl,
          previewUrl,
        },
      };

      const { error: apprErr } = await db.from('mst_ai_approvals').upsert(
        {
          user_id: ownerId,
          id: approvalId,
          task_id: null,
          status: approvalPayload.status,
          action_title: approvalPayload.actionTitle,
          requested_by: approvalPayload.requestedBy,
          source_automation_id: 'muse_api',
          created_at: nowIso,
          payload: approvalPayload,
        },
        { onConflict: 'user_id,id' },
      );
      if (apprErr) throw apprErr;

      if (!matchedApproval) {
        await appendActivityLog(db, ownerId, {
          actionType: 'approval_requested',
          actor: 'Muse API',
          summary: `Museから記事下書き「${title}」を受信し承認待ちに登録しました`,
          details: `slug: ${cleanSlug}`,
        });
      }

      return res.status(201).json({
        success: true,
        id: articleId,
        articleId,
        approvalId,
        status: '下書き',
        publishStatus: '下書き',
        approvalStatus: approvalPayload.status,
        alreadyReceived: Boolean(matchedApproval),
        slug: cleanSlug,
        previewUrl,
        relatedServiceName: related.relatedServiceName,
        relatedServiceHref: related.relatedServiceHref,
      });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/drafts/article error:', err);
      return res.status(500).json({ success: false, error: err?.message || '記事下書きの作成に失敗しました。' });
    }
  }

  router.post('/api/muse/drafts/article', requireMuseAuth('write'), handleCreateArticleDraft);
  router.post('/api/muse/articles', requireMuseAuth('write'), handleCreateArticleDraft);
  router.put('/api/muse/articles/:id', requireMuseAuth('write'), (req, res, next) => {
    if (req.body && typeof req.body === 'object' && !req.body.id) {
      req.body.id = req.params.id;
    }
    return handleCreateArticleDraft(req, res).catch(next);
  });
  router.patch('/api/muse/articles/:id', requireMuseAuth('write'), (req, res, next) => {
    if (req.body && typeof req.body === 'object' && !req.body.id) {
      req.body.id = req.params.id;
    }
    return handleCreateArticleDraft(req, res).catch(next);
  });

  // 7. OS UI Endpoints (Authenticated OS User): List Pending/Recent Muse Actions & Drafts
  router.get('/api/muse/actions', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const [approvalsRes, museArticlesRes] = await Promise.all([
        db
          .from('mst_ai_approvals')
          .select('id, status, action_title, requested_by, source_automation_id, created_at, resolved_at, payload')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(100),
        db
          .from('mst_ai_acquisition_records')
          .select('id, title, product_id, status, payload, created_at, updated_at')
          .eq('user_id', userId)
          .eq('record_type', 'article')
          .order('updated_at', { ascending: false })
          .limit(100),
      ]);

      if (approvalsRes.error) throw approvalsRes.error;
      if (museArticlesRes.error) throw museArticlesRes.error;

      const articleMap = new Map<string, any>();
      const publishedSlugs = new Set<string>();
      const publishedTitles = new Set<string>();
      const museDraftArticles: any[] = [];
      for (const art of museArticlesRes.data || []) {
        articleMap.set(String(art.id), art);
        const artPublished = isPublishedStatus(art.status, art.payload?.publishStatus);
        if (artPublished) {
          const s = String(art.payload?.slug || '').trim().toLowerCase();
          const t = String(art.title || '').trim().toLowerCase();
          if (s) publishedSlugs.add(s);
          if (t) publishedTitles.add(t);
        }
        if (art.payload?.source === 'muse') {
          museDraftArticles.push({
            id: String(art.id),
            title: String(art.title || ''),
            status: artPublished ? '公開' : '下書き',
            slug: String(art.payload?.slug || ''),
            category: String(art.payload?.category || ''),
            keyword: String(art.payload?.keyword || ''),
            metaDescription: String(art.payload?.metaDescription || ''),
            publishedUrl: String(art.payload?.publishedUrl || ''),
            updatedAt: art.updated_at,
          });
        }
      }

      const museApprovals = (approvalsRes.data || [])
        .filter((row: any) => row.source_automation_id === 'muse_api' || row.payload?.source === 'muse')
        .map((row: any) => {
          const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
          const linkedArticle = payload.articleId ? articleMap.get(String(payload.articleId)) : null;
          const actionType = String(payload.actionType || 'article_publish');
          const articleIsPublished = Boolean(
            linkedArticle && isPublishedStatus(linkedArticle.status, linkedArticle.payload?.publishStatus),
          );
          const linkedSlug = String(linkedArticle?.payload?.slug || payload.draftSummary?.slug || '').trim().toLowerCase();
          const linkedTitle = String(linkedArticle?.title || '').trim().toLowerCase();
          const publishedElsewhere = Boolean(
            (linkedSlug && publishedSlugs.has(linkedSlug)) ||
              (linkedTitle && publishedTitles.has(linkedTitle)),
          );
          const isDraftStage = payload.approvalStage === 'chat_draft' && String(row.status) === 'pending';
          const rawApprovalStatus = String(payload.status || row.status || 'pending');
          const hasExecutionFailure = payload.executionStatus === 'failed' || rawApprovalStatus === 'failed';
          const approvalStatus = row.status === 'rejected' ? 'rejected' : hasExecutionFailure ? 'failed' : String(row.status || rawApprovalStatus);
          const needsPublishRetry =
            actionType === 'article_publish' &&
            approvalStatus === 'approved' &&
            linkedArticle &&
            !articleIsPublished &&
            !publishedElsewhere;
          const executionIssue = String(
            payload.errorMessage ||
              (needsPublishRetry
                ? '承認記録はありますが、対象記事は現在下書き状態です。不要な履歴は削除し、公開が必要な場合は記事管理画面またはチャットから新しく実行してください。'
                : ''),
          );
          return {
            id: String(row.id),
            status: needsPublishRetry ? 'failed' : approvalStatus,
            approvedVia: payload.approvedVia || (approvalStatus === 'approved' ? 'os' : null),
            approvalStage: isDraftStage ? 'chat_draft' : undefined,
            targetLabel: String(payload.targetLabel || ''),
            executionIssue,
            errorMessage: executionIssue || undefined,
            actionType,
            actionTitle: String(row.action_title || payload.actionTitle || ''),
            taskTitle: String(payload.taskTitle || ''),
            reason: String(payload.reason || ''),
            requestedBy: String(row.requested_by || payload.requestedBy || 'Muse AI'),
            createdAt: row.created_at,
            resolvedAt: row.resolved_at,
            resolutionNote: String(payload.resolutionNote || ''),
            articleId: payload.articleId ? String(payload.articleId) : null,
            articleStatus: linkedArticle
              ? articleIsPublished
                ? '公開'
                : '下書き'
              : null,
            publishedUrl: String(linkedArticle?.payload?.publishedUrl || payload.publishedUrl || ''),
            draftSummary: payload.draftSummary || null,
            reviewArtifact: payload.reviewArtifact || null,
          };
        })
        .filter((item) => item.approvalStage !== 'chat_draft');

      // Synthesize virtual entries for any Muse draft articles that don't have an approval item yet
      const coveredArticleIds = new Set(
        museApprovals.map((a) => a.articleId).filter((id): id is string => Boolean(id)),
      );
      for (const art of museDraftArticles) {
        if (art.status === '下書き' && !coveredArticleIds.has(art.id)) {
          museApprovals.unshift({
            id: `article-draft:${art.id}`,
            status: 'pending',
            approvedVia: null,
            approvalStage: undefined,
            targetLabel: '公式HP記事',
            executionIssue: '',
            errorMessage: undefined,
            actionType: 'article_publish',
            actionTitle: `公式HP記事の公開承認: ${art.title}`,
            taskTitle: `公式HP記事ドラフト: ${art.title}`,
            reason: 'Muse連携で作成された下書き記事です。内容を確認して承認・公開できます。',
            requestedBy: 'Muse AI',
            createdAt: art.updatedAt,
            resolvedAt: null,
            resolutionNote: '',
            articleId: art.id,
            articleStatus: '下書き',
            publishedUrl: '',
            draftSummary: {
              articleId: art.id,
              slug: art.slug,
              category: art.category,
              keyword: art.keyword,
              metaDescription: art.metaDescription,
            },
            reviewArtifact: null,
          });
        }
      }

      const keySummary = await summarizeKeys(userId);
      const fallbackSummary =
        !keySummary.hasReadKey && !keySummary.hasWriteKey && !keySummary.hasLegacyKey
          ? await summarizeKeys()
          : keySummary;

      const primaryRec = fallbackSummary.writeRec || fallbackSummary.readRec || fallbackSummary.legacyRec;

      return res.json({
        success: true,
        actions: museApprovals,
        articles: museDraftArticles,
        tokenConfig: {
          hasEnvToken: fallbackSummary.hasEnvToken,
          hasDbToken: fallbackSummary.hasDbToken,
          hasReadKey: fallbackSummary.hasReadKey,
          hasWriteKey: fallbackSummary.hasWriteKey,
          dbTokenHint: primaryRec?.tokenHint || null,
          updatedAt: primaryRec?.updatedAt || null,
          lastUsedAt: fallbackSummary.lastUsedAt,
          readKey: {
            configured: fallbackSummary.hasReadKey,
            hint: fallbackSummary.readRec?.tokenHint || null,
            updatedAt: fallbackSummary.readRec?.updatedAt || null,
            lastUsedAt: fallbackSummary.readRec?.lastUsedAt || null,
          },
          writeKey: {
            configured: fallbackSummary.hasWriteKey,
            hint: fallbackSummary.writeRec?.tokenHint || null,
            updatedAt: fallbackSummary.writeRec?.updatedAt || null,
            lastUsedAt: fallbackSummary.writeRec?.lastUsedAt || null,
          },
        },
      });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/actions error:', err);
      return res.status(500).json({ error: err?.message || 'Muse承認リストの取得に失敗しました。' });
    }
  });

  // 8. OS UI Endpoint: Approve Muse Action (including article draft -> publish!)
  router.post('/api/muse/actions/:id/approve', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const rawId = String(req.params.id || '').trim();
      const note = String(req.body?.note || '').trim();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Virtual draft id support (`article-draft:<articleId>`)
      if (rawId.startsWith('article-draft:')) {
        const articleId = rawId.slice('article-draft:'.length);
        const published = await publishArticleRecord({
          db,
          ownerId: userId,
          articleId,
          triggerDeploy: true,
        });
        await appendActivityLog(db, userId, {
          actionType: 'approval_resolved',
          actor: '人間',
          summary: `Muse記事「${published.title}」を承認し公式HPへ公開しました`,
          details: published.publishedUrl,
        });
        return res.json({
          success: true,
          actionType: 'article_publish',
          articleId,
          publishedUrl: published.publishedUrl,
          deployTriggered: published.deployTriggered,
        });
      }

      const { data: approvalRow, error: fetchErr } = await db
        .from('mst_ai_approvals')
        .select('id, status, action_title, requested_by, source_automation_id, payload')
        .eq('user_id', userId)
        .eq('id', rawId)
        .maybeSingle();

      if (fetchErr) throw fetchErr;
      if (!approvalRow) {
        return res.status(404).json({ error: '対象の承認アイテムが見つかりません。' });
      }

      const payload = approvalRow.payload && typeof approvalRow.payload === 'object' ? approvalRow.payload : {};
      const currentStatus = String(approvalRow.status || payload.status || 'pending');
      if (currentStatus === 'failed' || payload.executionStatus === 'failed') {
        return res.status(409).json({
          error: '失敗した実行履歴から再公開・再実行はできません。不要な履歴は削除し、必要であればチャットまたは記事管理画面から新しく実行してください。',
          code: 'FAILED_HISTORY_RETRY_BLOCKED',
        });
      }
      if (currentStatus === 'approved') {
        return res.status(409).json({
          error: 'この承認アイテムはすでに実行済みです。二重実行を防ぐため再実行はできません。',
          code: 'ALREADY_APPROVED_BLOCKED',
        });
      }
      if (currentStatus === 'rejected') {
        return res.status(409).json({
          error: '却下済みの承認アイテムは実行できません。',
          code: 'REJECTED_ITEM_BLOCKED',
        });
      }
      const actionType = String(payload.actionType || 'article_publish') as MuseActionType;
      let resultExtra: Record<string, any> = {};

      if (actionType === 'article_publish' && payload.articleId) {
        const published = await publishArticleRecord({
          db,
          ownerId: userId,
          articleId: String(payload.articleId),
          triggerDeploy: true,
        });
        resultExtra = {
          articleId: published.articleId,
          publishedUrl: published.publishedUrl,
          deployTriggered: published.deployTriggered,
        };
      } else if (actionType === 'ashista_article_publish' && payload.articleId) {
        const { data: existingAshista } = await db
          .from('mst_ai_acquisition_records')
          .select('id, title, payload')
          .eq('user_id', userId)
          .eq('record_type', ASHISTA_ARTICLE_RECORD_TYPE)
          .eq('id', String(payload.articleId))
          .maybeSingle();
        if (!existingAshista) {
          throw new Error('公開対象のアシスタ記事が見つかりません。');
        }
        const ap = existingAshista.payload && typeof existingAshista.payload === 'object' ? existingAshista.payload : {};
        const published = await upsertAshistaArticle({
          db,
          ownerId: userId,
          input: {
            id: existingAshista.id,
            title: existingAshista.title,
            slug: String(ap.slug || payload.draftSummary?.slug || '').trim() || undefined,
            category: ap.category,
            keyword: ap.keyword,
            keywords: ap.keywords,
            description: ap.metaDescription || ap.description,
            bodyHtml: ap.bodyHtml || ap.body || ap.content,
            eyecatchImage: ap.eyecatchImage || ap.thumbnailUrl,
            videoUrl: ap.videoUrl,
            status: '公開',
          },
          isSafeHttpsChecker: safeHttpsChecker,
          env,
          triggerDeployOnPublish: true,
        });
        resultExtra = {
          articleId: published.article.id,
          publishedUrl: published.article.publishedUrl,
          deployTriggered: Boolean(published.deploy?.triggered),
        };
      } else if ((actionType === 'knowledge_create' || actionType === 'knowledge_update') && payload.knowledgeDraft) {
        const kd = payload.knowledgeDraft;
        const kid = String(kd.id || payload.knowledgeId || `muse-know-${nowMs}`);
        const kPayload = {
          id: kid,
          title: String(kd.title || ''),
          category: normalizeKnowledgeCategory(kd.category),
          content: String(kd.content || ''),
          tags: Array.isArray(kd.tags) ? kd.tags : [],
          source: 'muse',
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        const { error: kErr } = await db.from('mst_ai_knowledge_items').upsert(
          {
            user_id: userId,
            id: kid,
            title: kPayload.title,
            category: kPayload.category,
            content: kPayload.content,
            tags: kPayload.tags,
            created_at: nowIso,
            updated_at: nowIso,
            payload: kPayload,
          },
          { onConflict: 'user_id,id' },
        );
        if (kErr) throw kErr;
        resultExtra = { knowledgeId: kid };
      } else if (actionType === 'task_upsert' && payload.taskDraft) {
        const td = payload.taskDraft;
        const tid = String(td.id || `muse-task-${nowMs}`);
        const tPayload = {
          id: tid,
          title: String(td.title || approvalRow.action_title),
          description: String(td.description || ''),
          projectId: String(td.projectId || ''),
          priority: td.priority || 'medium',
          status: td.status || 'waiting',
          completionCriteria: String(td.completionCriteria || ''),
          assignee: td.assignee || { type: 'human', name: '人間 (あなた)' },
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        const { error: tErr } = await db.from('mst_ai_tasks').upsert(
          {
            user_id: userId,
            id: tid,
            title: tPayload.title,
            status: tPayload.status,
            priority: tPayload.priority,
            created_at: nowIso,
            updated_at: nowIso,
            payload: tPayload,
          },
          { onConflict: 'user_id,id' },
        );
        if (tErr) throw tErr;
        resultExtra = { taskId: tid };
      } else if (actionType === 'reminder_upsert' && payload.reminderDraft) {
        const resRem = await executeMuseTaskOrReminder({
          db,
          ownerId: userId,
          routeTaskId: String(payload.reminderDraft.id || payload.taskId || ''),
          body: payload.reminderDraft,
          isReminder: true,
        });
        resultExtra = { reminderId: resRem.id, taskId: resRem.id };
      } else if ((actionType === 'email_send' || actionType === 'ashista_email_send') && payload.emailDraft) {
        const sent = await executeMuseEmailSend({
          db,
          ownerId: userId,
          body: payload.emailDraft,
        });
        resultExtra = {
          outboxId: sent.outboxId,
          providerMessageId: sent.providerMessageId,
          recipientEmail: sent.recipientEmail,
        };
      } else if (actionType === 'inbox_confirm' && payload.inboxDraft) {
        const confirmed = await executeMuseInboxConfirm({
          db,
          ownerId: userId,
          body: payload.inboxDraft,
        });
        resultExtra = { updatedCount: confirmed.updatedCount, channel: confirmed.channel };
      } else if (actionType === 'prospect_upsert' && payload.prospectDraft) {
        const prosp = await executeMuseProspectUpsert({
          db,
          ownerId: userId,
          body: payload.prospectDraft,
        });
        resultExtra = {
          count: prosp.items.length,
          prospectIds: prosp.items.map((p: any) => p.id),
        };
      } else if (actionType === 'automation_rule_change' && payload.automationDraft) {
        const autoRes = await executeMuseAutomationUpsert({
          db,
          ownerId: userId,
          routeScenarioId: String(payload.automationDraft.id || payload.scenarioId || ''),
          body: payload.automationDraft,
        });
        resultExtra = {
          scenarioId: autoRes.scenario?.id || null,
          automationEnabled: autoRes.scenario?.automationEnabled ?? null,
        };
      }

      const nextApprovalPayload = {
        ...payload,
        ...resultExtra,
        status: 'approved',
        approvedVia: 'os',
        resolvedAt: nowMs,
        resolutionNote: note,
      };

      const { error: updateErr } = await db
        .from('mst_ai_approvals')
        .update({
          status: 'approved',
          resolved_at: nowIso,
          payload: nextApprovalPayload,
        })
        .eq('user_id', userId)
        .eq('id', rawId);

      if (updateErr) throw updateErr;

      await appendActivityLog(db, userId, {
        actionType: 'approval_resolved',
        actor: '人間',
        summary: `Museリクエストを承認しました: ${approvalRow.action_title}`,
        details: resultExtra.publishedUrl || note || '',
      });

      return res.json({
        success: true,
        id: rawId,
        actionType,
        status: 'approved',
        ...resultExtra,
      });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/actions/:id/approve error:', err);
      return res.status(500).json({ error: err?.message || 'Museリクエストの承認処理に失敗しました。' });
    }
  });

  // 9. OS UI Endpoint: Reject Muse Action
  router.post('/api/muse/actions/:id/reject', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const rawId = String(req.params.id || '').trim();
      const note = String(req.body?.note || '').trim();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (rawId.startsWith('article-draft:')) {
        return res.json({ success: true, id: rawId, status: 'rejected' });
      }

      const { data: approvalRow, error: fetchErr } = await db
        .from('mst_ai_approvals')
        .select('id, action_title, payload')
        .eq('user_id', userId)
        .eq('id', rawId)
        .maybeSingle();

      if (fetchErr) throw fetchErr;
      if (!approvalRow) {
        return res.status(404).json({ error: '対象の承認アイテムが見つかりません。' });
      }

      const payload = approvalRow.payload && typeof approvalRow.payload === 'object' ? approvalRow.payload : {};
      const { error: updateErr } = await db
        .from('mst_ai_approvals')
        .update({
          status: 'rejected',
          resolved_at: nowIso,
          payload: {
            ...payload,
            status: 'rejected',
            resolvedAt: nowMs,
            resolutionNote: note,
          },
        })
        .eq('user_id', userId)
        .eq('id', rawId);

      if (updateErr) throw updateErr;

      await appendActivityLog(db, userId, {
        actionType: 'approval_resolved',
        actor: '人間',
        summary: `Museリクエストを却下しました: ${approvalRow.action_title}`,
        details: note || '',
      });

      return res.json({ success: true, id: rawId, status: 'rejected' });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/actions/:id/reject error:', err);
      return res.status(500).json({ error: err?.message || 'Museリクエストの却下処理に失敗しました。' });
    }
  });

  // 9b. OS UI Endpoint: Delete a single Muse approval / execution history item
  router.delete('/api/muse/actions/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const rawId = String(req.params.id || '').trim();
      if (!rawId) {
        return res.status(400).json({ error: '削除対象のIDが指定されていません。' });
      }
      if (rawId.startsWith('article-draft:')) {
        return res.status(400).json({
          error: '下書き記事の仮項目は実行履歴から直接削除できません。記事管理画面から下書きを操作してください。',
        });
      }

      const { data: approvalRow, error: fetchErr } = await db
        .from('mst_ai_approvals')
        .select('id, status, action_title, source_automation_id, payload')
        .eq('user_id', userId)
        .eq('id', rawId)
        .maybeSingle();

      if (fetchErr) throw fetchErr;
      if (!approvalRow || (approvalRow.source_automation_id !== 'muse_api' && approvalRow.payload?.source !== 'muse')) {
        return res.status(404).json({ error: '削除対象の実行履歴が見つかりません。' });
      }

      const { error: deleteErr } = await db
        .from('mst_ai_approvals')
        .delete()
        .eq('user_id', userId)
        .eq('id', rawId);

      if (deleteErr) throw deleteErr;

      await appendActivityLog(db, userId, {
        actionType: 'task_updated',
        actor: '人間',
        summary: `外部AI（Muse）実行履歴を削除しました: ${approvalRow.action_title || rawId}`,
      });

      return res.json({ success: true, deletedId: rawId });
    } catch (err: any) {
      console.error('[Muse API] DELETE /api/muse/actions/:id error:', err);
      return res.status(500).json({ error: err?.message || '実行履歴の削除に失敗しました。' });
    }
  });

  // 9c. OS UI Endpoint: Batch delete Muse approval / execution history items
  router.post('/api/muse/actions/delete', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const ALLOWED_STATUS_FILTERS = new Set(['failed', 'history', 'approved', 'rejected', 'pending']);
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : null;
      const statusFilter =
        typeof req.body?.statusFilter === 'string' && req.body.statusFilter.trim()
          ? req.body.statusFilter.trim()
          : null;

      if (statusFilter && !ALLOWED_STATUS_FILTERS.has(statusFilter)) {
        return res.status(400).json({ error: '無効な削除フィルターが指定されました。' });
      }

      const cleanIds: string[] = rawIds
        ? Array.from(
            new Set<string>(
              rawIds
                .map((id: unknown) => (typeof id === 'string' ? id.trim() : ''))
                .filter((id: string) => Boolean(id) && !id.startsWith('article-draft:')),
            ),
          ).slice(0, 200)
        : [];

      if (cleanIds.length === 0 && !statusFilter) {
        return res.status(400).json({ error: '削除対象のIDまたはステータスを指定してください。' });
      }

      const { data: approvalsRows, error: fetchErr } = await db
        .from('mst_ai_approvals')
        .select('id, status, action_title, source_automation_id, payload')
        .eq('user_id', userId)
        .limit(500);

      if (fetchErr) throw fetchErr;

      let articleMap = new Map<string, any>();
      const publishedSlugs = new Set<string>();
      const publishedTitles = new Set<string>();
      if (statusFilter) {
        const { data: articlesRows, error: artErr } = await db
          .from('mst_ai_acquisition_records')
          .select('id, title, status, payload')
          .eq('user_id', userId)
          .eq('record_type', 'article')
          .limit(200);
        if (artErr) throw artErr;
        for (const art of articlesRows || []) {
          articleMap.set(String(art.id), art);
          if (isPublishedStatus(art.status, art.payload?.publishStatus)) {
            const s = String(art.payload?.slug || '').trim().toLowerCase();
            const t = String(art.title || '').trim().toLowerCase();
            if (s) publishedSlugs.add(s);
            if (t) publishedTitles.add(t);
          }
        }
      }

      const idSet = new Set<string>(cleanIds);
      const targetIds: string[] = [];

      for (const row of approvalsRows || []) {
        const isMuseRow = row.source_automation_id === 'muse_api' || row.payload?.source === 'muse';
        if (!isMuseRow) continue;
        const rowId = String(row.id || '');
        if (!rowId) continue;

        if (idSet.size > 0) {
          if (idSet.has(rowId)) {
            targetIds.push(rowId);
          }
          continue;
        }

        const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
        const isDraftStage = payload.approvalStage === 'chat_draft' && String(row.status) === 'pending';
        if (isDraftStage) continue;

        const linkedArticle = payload.articleId ? articleMap.get(String(payload.articleId)) : null;
        const actionType = String(payload.actionType || 'article_publish');
        const articleIsPublished = Boolean(
          linkedArticle && isPublishedStatus(linkedArticle.status, linkedArticle.payload?.publishStatus),
        );
        const linkedSlug = String(linkedArticle?.payload?.slug || payload.draftSummary?.slug || '').trim().toLowerCase();
        const linkedTitle = String(linkedArticle?.title || '').trim().toLowerCase();
        const publishedElsewhere = Boolean(
          (linkedSlug && publishedSlugs.has(linkedSlug)) ||
            (linkedTitle && publishedTitles.has(linkedTitle)),
        );
        const rawApprovalStatus = String(payload.status || row.status || 'pending');
        const hasExecutionFailure = payload.executionStatus === 'failed' || rawApprovalStatus === 'failed';
        const approvalStatus = row.status === 'rejected' ? 'rejected' : hasExecutionFailure ? 'failed' : String(row.status || rawApprovalStatus);
        const needsPublishRetry =
          actionType === 'article_publish' &&
          approvalStatus === 'approved' &&
          linkedArticle &&
          !articleIsPublished &&
          !publishedElsewhere;
        const effectiveStatus = needsPublishRetry ? 'failed' : approvalStatus;

        if (statusFilter === 'history') {
          if (effectiveStatus === 'approved' || effectiveStatus === 'failed') {
            targetIds.push(rowId);
          }
        } else if (effectiveStatus === statusFilter) {
          targetIds.push(rowId);
        }
      }

      if (targetIds.length > 0) {
        const { error: deleteErr } = await db
          .from('mst_ai_approvals')
          .delete()
          .eq('user_id', userId)
          .in('id', targetIds);
        if (deleteErr) throw deleteErr;

        await appendActivityLog(db, userId, {
          actionType: 'task_updated',
          actor: '人間',
          summary: `外部AI（Muse）実行履歴（${targetIds.length}件）を一括削除しました`,
        });
      }

      return res.json({
        success: true,
        deletedCount: targetIds.length,
        deletedIds: targetIds,
      });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/actions/delete error:', err);
      return res.status(500).json({ error: err?.message || '実行履歴の一括削除に失敗しました。' });
    }
  });

  // 10. OS UI Endpoint: Publish a Muse article directly (and resolve pending approval)
  router.post('/api/muse/articles/:id/publish', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const articleId = String(req.params.id || '').trim();
      const published = await publishArticleRecord({
        db,
        ownerId: userId,
        articleId,
        triggerDeploy: true,
      });

      // Also mark any pending approval tied to this article as approved
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const { data: pendingRows } = await db
        .from('mst_ai_approvals')
        .select('id, payload')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .limit(50);

      for (const row of pendingRows || []) {
        if (row.payload?.articleId === articleId) {
          await db
            .from('mst_ai_approvals')
            .update({
              status: 'approved',
              resolved_at: nowIso,
              payload: {
                ...row.payload,
                status: 'approved',
                resolvedAt: nowMs,
                publishedUrl: published.publishedUrl,
              },
            })
            .eq('user_id', userId)
            .eq('id', row.id);
        }
      }

      await appendActivityLog(db, userId, {
        actionType: 'approval_resolved',
        actor: '人間',
        summary: `Muse記事「${published.title}」を公式HPへ公開しました`,
        details: published.publishedUrl,
      });

      return res.json({
        success: true,
        actionType: 'article_publish',
        articleId: published.articleId,
        publishedUrl: published.publishedUrl,
        deployTriggered: published.deployTriggered,
      });
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/articles/:id/publish error:', err);
      return res.status(500).json({ error: err?.message || '記事の公開処理に失敗しました。' });
    }
  });

  async function issueOrSaveMuseToken(params: {
    db: SupabaseClient;
    userId: string;
    scope?: string | null;
    mode?: string | null;
    customToken?: string | null;
  }) {
    const { db, userId } = params;
    const scope = params.scope === 'read' || params.scope === 'write' ? params.scope : 'legacy';
    const requestedMode = String(params.mode || '').trim();
    const rawCustomToken = typeof params.customToken === 'string' ? params.customToken.trim() : '';

    const isGenerate = requestedMode === 'generate' || (!requestedMode && !rawCustomToken);
    let rawToken = '';
    if (isGenerate) {
      const prefix =
        scope === 'read' ? 'mst_muse_ro_' : scope === 'write' ? 'mst_muse_rw_' : 'mst_muse_';
      rawToken = `${prefix}${randomBytes(24).toString('hex')}`;
    } else {
      if (!rawCustomToken || rawCustomToken.length < 16 || rawCustomToken.length > 512) {
        return {
          status: 400,
          body: { error: '安全のため、連携トークンは16文字以上512文字以下で指定してください。' },
        };
      }
      if (/\s/.test(rawCustomToken)) {
        return {
          status: 400,
          body: { error: '連携トークンに空白や改行を含めることはできません。' },
        };
      }
      rawToken = rawCustomToken;
    }

    const nowIso = new Date().toISOString();
    const tokenHash = sha256Hex(rawToken);
    const tokenHint = maskTokenHint(rawToken);
    const recordId = getRecordIdForScope(scope);
    const recordTitle =
      scope === 'read'
        ? 'Muse連携APIキー（読み取り用）'
        : scope === 'write'
          ? 'Muse連携APIキー（書き込み用）'
          : 'Muse連携トークン設定';

    const { error: upsertErr } = await db.from('mst_ai_acquisition_records').upsert(
      {
        user_id: userId,
        id: recordId,
        record_type: MUSE_CONFIG_RECORD_TYPE,
        title: recordTitle,
        status: 'active',
        payload: {
          scope,
          tokenHash,
          tokenHint,
          source: 'os_ui',
          mode: isGenerate ? 'generated' : 'custom',
          updatedAt: nowIso,
          lastUsedAt: null,
        },
        updated_at: nowIso,
      },
      { onConflict: 'user_id,id' },
    );
    if (upsertErr) throw upsertErr;

    const scopeLabel = scope === 'read' ? '読み取り用' : scope === 'write' ? '書き込み用' : '統合';
    await appendActivityLog(db, userId, {
      actionType: 'task_updated',
      actor: '人間',
      summary: isGenerate
        ? `Muse連携APIキー（${scopeLabel}）をOS画面から発行しました（${tokenHint}）`
        : `Muse連携トークン（${scopeLabel}）をOS画面から登録・更新しました（${tokenHint}）`,
    });

    return {
      status: 200,
      body: {
        success: true,
        scope,
        generated: isGenerate,
        ...(isGenerate ? { token: rawToken } : {}),
        tokenHint,
        updatedAt: nowIso,
        lastUsedAt: null,
      },
    };
  }

  // 11. OS UI Endpoint: Get Read/Write API Key Metadata
  router.get('/api/muse/keys', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const summary = await summarizeKeys(userId);
      const effective =
        !summary.hasReadKey && !summary.hasWriteKey && !summary.hasLegacyKey
          ? await summarizeKeys()
          : summary;

      return res.json({
        success: true,
        hasEnvToken: effective.hasEnvToken,
        lastUsedAt: effective.lastUsedAt,
        readKey: {
          configured: effective.hasReadKey,
          hint: effective.readRec?.tokenHint || null,
          updatedAt: effective.readRec?.updatedAt || null,
          lastUsedAt: effective.readRec?.lastUsedAt || null,
        },
        writeKey: {
          configured: effective.hasWriteKey,
          hint: effective.writeRec?.tokenHint || null,
          updatedAt: effective.writeRec?.updatedAt || null,
          lastUsedAt: effective.writeRec?.lastUsedAt || null,
        },
      });
    } catch (err: any) {
      console.error('[Muse API] GET /api/muse/keys error:', err);
      return res.status(500).json({ error: err?.message || 'APIキー情報の取得に失敗しました。' });
    }
  });

  // 11b. OS UI Endpoint: Issue / Reissue Scoped Read or Write API Key
  router.post('/api/muse/keys/issue', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const scope = String(req.body?.scope || '').trim();
      if (scope !== 'read' && scope !== 'write') {
        return res.status(400).json({ error: 'scope は read または write を指定してください。' });
      }

      const result = await issueOrSaveMuseToken({
        db,
        userId,
        scope,
        mode: 'generate',
      });
      return res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/keys/issue error:', err);
      return res.status(500).json({ error: err?.message || 'APIキーの発行に失敗しました。' });
    }
  });

  // 11c. OS UI Endpoint: Issue / Register / Update DB-backed Muse Inbound Integration Token
  router.post('/api/muse/token', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await issueOrSaveMuseToken({
        db,
        userId,
        scope: typeof body.scope === 'string' ? body.scope.trim() : null,
        mode: typeof body.mode === 'string' ? body.mode.trim() : null,
        customToken: typeof body.token === 'string' ? body.token : null,
      });
      return res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error('[Muse API] POST /api/muse/token error:', err);
      return res.status(500).json({ error: err?.message || 'Muse連携トークンの保存に失敗しました。' });
    }
  });

  // 12. OS UI Endpoint: Revoke / Clear DB-backed Muse Inbound Integration Token
  router.delete('/api/muse/token', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ error: 'DB接続が設定されていません。' });
    }
    try {
      const userId = String((req as any).user?.id || '');
      if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

      const scopeParam = typeof req.query?.scope === 'string' ? req.query.scope.trim() : '';
      let query = db
        .from('mst_ai_acquisition_records')
        .delete()
        .eq('user_id', userId)
        .eq('record_type', MUSE_CONFIG_RECORD_TYPE);

      if (scopeParam === 'read' || scopeParam === 'write') {
        query = query.eq('id', getRecordIdForScope(scopeParam));
      } else {
        query = query.in('id', [MUSE_CONFIG_RECORD_ID, MUSE_READ_KEY_RECORD_ID, MUSE_WRITE_KEY_RECORD_ID]);
      }

      const { error: delErr } = await query;
      if (delErr) throw delErr;

      await appendActivityLog(db, userId, {
        actionType: 'task_updated',
        actor: '人間',
        summary: 'OS画面から登録されたMuse連携トークンを解除しました',
      });

      return res.json({ success: true });
    } catch (err: any) {
      console.error('[Muse API] DELETE /api/muse/token error:', err);
      return res.status(500).json({ error: err?.message || 'Muse連携トークンの解除に失敗しました。' });
    }
  });

  const isMatchingConfiguredMuseKey = async (candidateToken: string, preferredOwnerId?: string): Promise<boolean> => {
    if (!candidateToken) return false;
    const expectedTokens = getConfiguredMuseTokens(env);
    if (isTokenMatch(candidateToken, expectedTokens)) return true;
    const dbTokenRecords = await getDbMuseTokenRecords(preferredOwnerId);
    return dbTokenRecords.some((rec) => isTokenHashMatch(candidateToken, rec.tokenHash));
  };

  // 13. Connection Test Endpoint (Supports both OS UI user session and external X-Muse-Api-Key)
  const handleConnectionTest: express.RequestHandler = async (req, res) => {
    const startedAt = Date.now();
    const explicitMuseKey = String(req.header('x-muse-api-key') || req.header('x-api-key') || '').trim();
    const authHeader = String(req.header('authorization') || '').trim();
    const bearerToken = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';

    if (explicitMuseKey || (bearerToken && (await isMatchingConfiguredMuseKey(bearerToken)))) {
      return requireMuseAuth('read')(req, res, async () => {
        const db = getDb();
        const ownerId = await resolveOwnerId((req as any).museResolvedOwnerId || undefined);
        const keyScope = ((req as any).museKeyScope || 'legacy') as MuseKeyScope;
        const dbOk = Boolean(db && ownerId);
        return res.json({
          success: true,
          ok: dbOk,
          reason: dbOk ? 'ok' : 'db_error',
          authenticated: true,
          scope: keyScope,
          dbConnected: Boolean(db),
          ownerResolved: Boolean(ownerId),
          readResult: {
            configured: true,
            ok: dbOk,
            status: dbOk ? 'ok' : 'db_error',
            message: dbOk ? 'OK（X-Muse-Api-Key 認証成功）' : 'DB接続エラー',
          },
          writeResult: {
            configured: keyScope !== 'read',
            ok: dbOk && keyScope !== 'read',
            status: !dbOk ? 'db_error' : keyScope === 'read' ? 'read_only_key' : 'ok',
            message: !dbOk
              ? 'DB接続エラー'
              : keyScope === 'read'
                ? '読み取り専用キーのため対象外'
                : 'OK（X-Muse-Api-Key 認証成功）',
          },
          checkedAt: new Date().toISOString(),
          latencyMs: Date.now() - startedAt,
          message: '接続テスト成功',
        });
      });
    }

    return requireUserSession(req, res, async () => {
      const db = getDb();
      const userId = String((req as any).user?.id || '');
      if (!db) {
        return res.status(503).json({
          success: false,
          ok: false,
          reason: 'db_error',
          dbConnected: false,
          ownerResolved: false,
          hasReadKey: false,
          hasWriteKey: false,
          hasEnvToken: false,
          checkedAt: new Date().toISOString(),
          latencyMs: Date.now() - startedAt,
          error: 'DB接続が設定されていません。',
        });
      }
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const suppliedReadToken = typeof body.readToken === 'string' ? body.readToken.trim() : '';
        const suppliedWriteToken = typeof body.writeToken === 'string' ? body.writeToken.trim() : '';
        const envTokens = getConfiguredMuseTokens(env);

        const keySummary = await summarizeKeys(userId);
        const effectiveKeys =
          !keySummary.hasReadKey && !keySummary.hasWriteKey && !keySummary.hasLegacyKey
            ? await summarizeKeys()
            : keySummary;

        const readTargetOwnerId =
          effectiveKeys.readRec?.userId || effectiveKeys.legacyRec?.userId || userId;
        const writeTargetOwnerId =
          effectiveKeys.writeRec?.userId || effectiveKeys.legacyRec?.userId || userId;

        const [
          productsProbe,
          acqProbe,
          knowledgeProbe,
          approvalsProbe,
          resolvedReadOwner,
          resolvedWriteOwner,
        ] = await Promise.all([
          db.from('products').select('id').limit(1),
          db.from('mst_ai_acquisition_records').select('id').eq('user_id', userId).limit(1),
          db.from('mst_ai_knowledge_items').select('id').eq('user_id', readTargetOwnerId).limit(1),
          db.from('mst_ai_approvals').select('id').eq('user_id', writeTargetOwnerId).limit(1),
          resolveOwnerId(readTargetOwnerId),
          resolveOwnerId(writeTargetOwnerId),
        ]);

        const firstDbError =
          acqProbe.error || productsProbe.error || knowledgeProbe.error || approvalsProbe.error || null;
        const readDbOk = !acqProbe.error && !productsProbe.error && !knowledgeProbe.error;
        const writeDbOk = !acqProbe.error && !approvalsProbe.error && !knowledgeProbe.error;
        const dbQueryOk = !firstDbError;

        const hasReadAccess =
          effectiveKeys.hasReadKey || effectiveKeys.hasLegacyKey || effectiveKeys.hasEnvToken;
        const hasWriteAccess =
          effectiveKeys.hasWriteKey || effectiveKeys.hasLegacyKey || effectiveKeys.hasEnvToken;
        const hasAnyKey = hasReadAccess || hasWriteAccess;

        // Verify negative auth gate works (an invalid probe token must yield 401 when keys exist)
        const invalidGateCheck = hasAnyKey
          ? await verifyMuseTokenAccess({
              token: '__muse_connection_test_invalid_probe__',
              requiredScope: 'read',
              preferredOwnerId: userId,
            })
          : null;
        const authGateWorking = !hasAnyKey || (invalidGateCheck !== null && !invalidGateCheck.ok && invalidGateCheck.status === 401);

        // Verify Read Scope Auth + Read Endpoint Readiness
        let readResult: { configured: boolean; ok: boolean; status: string; message: string };
        if (!readDbOk) {
          readResult = {
            configured: hasReadAccess,
            ok: false,
            status: 'db_error',
            message: 'DB接続エラー',
          };
        } else if (!hasReadAccess) {
          readResult = {
            configured: false,
            ok: false,
            status: 'unconfigured',
            message: '未設定（「APIキー管理」から発行してください）',
          };
        } else {
          const candidateReadToken = suppliedReadToken || envTokens[0] || '';
          if (candidateReadToken) {
            const readAuth = await verifyMuseTokenAccess({
              token: candidateReadToken,
              requiredScope: 'read',
              preferredOwnerId: readTargetOwnerId,
            });
            const ownerOk = Boolean(await resolveOwnerId(readAuth.ok ? readAuth.resolvedOwnerId || readTargetOwnerId : readTargetOwnerId));
            readResult = readAuth.ok && ownerOk
              ? {
                  configured: true,
                  ok: true,
                  status: 'ok',
                  message: '成功（X-Muse-Api-Key 読み取り認証OK）',
                }
              : {
                  configured: true,
                  ok: false,
                  status: 'auth_failed',
                  message: readAuth.ok ? 'オーナー解決に失敗しました' : '認証失敗（読み取り用キー不一致）',
                };
          } else {
            const activeReadRec = effectiveKeys.readRec || effectiveKeys.legacyRec;
            const hashValid = Boolean(activeReadRec && /^[a-f0-9]{64}$/i.test(activeReadRec.tokenHash));
            const ownerOk = Boolean(resolvedReadOwner);
            const scopeAllowed = activeReadRec ? activeReadRec.scope === 'read' || activeReadRec.scope === 'legacy' || activeReadRec.scope === 'write' : false;
            const okRead = hashValid && ownerOk && scopeAllowed && authGateWorking;
            readResult = okRead
              ? {
                  configured: true,
                  ok: true,
                  status: 'ok',
                  message: '成功（保存済みキー認証OK・参照API利用可能）',
                }
              : {
                  configured: true,
                  ok: false,
                  status: 'auth_failed',
                  message: '認証失敗（読み取り用キーの検証に失敗しました）',
                };
          }
        }

        // Verify Write Scope Auth + Write Endpoint Readiness
        let writeResult: { configured: boolean; ok: boolean; status: string; message: string };
        if (!writeDbOk) {
          writeResult = {
            configured: hasWriteAccess,
            ok: false,
            status: 'db_error',
            message: 'DB接続エラー',
          };
        } else if (!hasWriteAccess) {
          writeResult = {
            configured: false,
            ok: false,
            status: 'unconfigured',
            message: '未設定（「APIキー管理」から発行してください）',
          };
        } else {
          const candidateWriteToken = suppliedWriteToken || envTokens[0] || '';
          if (candidateWriteToken) {
            const writeAuth = await verifyMuseTokenAccess({
              token: candidateWriteToken,
              requiredScope: 'write',
              preferredOwnerId: writeTargetOwnerId,
            });
            const ownerOk = Boolean(await resolveOwnerId(writeAuth.ok ? writeAuth.resolvedOwnerId || writeTargetOwnerId : writeTargetOwnerId));
            writeResult = writeAuth.ok && ownerOk
              ? {
                  configured: true,
                  ok: true,
                  status: 'ok',
                  message: '成功（X-Muse-Api-Key 書き込み認証OK）',
                }
              : {
                  configured: true,
                  ok: false,
                  status: 'auth_failed',
                  message: writeAuth.ok ? 'オーナー解決に失敗しました' : '認証失敗（書き込み用キー不一致）',
                };
          } else {
            const activeWriteRec = effectiveKeys.writeRec || effectiveKeys.legacyRec;
            const hashValid = Boolean(activeWriteRec && /^[a-f0-9]{64}$/i.test(activeWriteRec.tokenHash));
            const ownerOk = Boolean(resolvedWriteOwner);
            const scopeAllowed = activeWriteRec ? activeWriteRec.scope !== 'read' : false;
            const okWrite = hashValid && ownerOk && scopeAllowed && authGateWorking;
            writeResult = okWrite
              ? {
                  configured: true,
                  ok: true,
                  status: 'ok',
                  message: '成功（保存済みキー認証OK・チャット承認実行／履歴記録利用可能）',
                }
              : {
                  configured: true,
                  ok: false,
                  status: 'auth_failed',
                  message: '認証失敗（書き込み用キーの検証に失敗しました）',
                };
          }
        }

        const anyAuthFailed =
          readResult.status === 'auth_failed' || writeResult.status === 'auth_failed';
        const configuredScopesPass =
          (!readResult.configured || readResult.ok) &&
          (!writeResult.configured || writeResult.ok);
        const ok = dbQueryOk && hasAnyKey && !anyAuthFailed && configuredScopesPass;
        const latencyMs = Date.now() - startedAt;

        const reason = !dbQueryOk
          ? 'db_error'
          : !hasAnyKey
            ? 'key_unconfigured'
            : anyAuthFailed
              ? 'auth_failed'
              : 'ok';

        return res.json({
          success: ok,
          ok,
          reason,
          dbConnected: dbQueryOk,
          ownerResolved: Boolean(userId),
          hasReadKey: effectiveKeys.hasReadKey,
          hasWriteKey: effectiveKeys.hasWriteKey,
          hasEnvToken: effectiveKeys.hasEnvToken,
          readResult,
          writeResult,
          lastUsedAt: effectiveKeys.lastUsedAt,
          checkedAt: new Date().toISOString(),
          latencyMs,
          message: !dbQueryOk
            ? `DB接続テストに失敗しました: ${firstDbError?.message || 'unknown'}`
            : !hasAnyKey
              ? 'キー未設定: 保存済みのAPIキーがありません。「APIキー管理（読み取り／書き込み）」タブから発行してください。'
              : anyAuthFailed
                ? '認証失敗: 保存済みAPIキーの認証確認に失敗しました。'
                : '接続テスト成功',
        });
      } catch (err: any) {
        return res.status(500).json({
          success: false,
          ok: false,
          reason: 'db_error',
          dbConnected: false,
          checkedAt: new Date().toISOString(),
          latencyMs: Date.now() - startedAt,
          error: err?.message || '接続テストに失敗しました。',
        });
      }
    });
  };

  router.post('/api/muse/test', handleConnectionTest);
  router.get('/api/muse/test', handleConnectionTest);

  // =========================================================================
  // 13b. Ashista Ogaki Dedicated Muse Endpoints (Strictly isolated from MST data)
  // =========================================================================

  router.get('/api/muse/ashista/summary', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const [articles, lineSettings, inquiries] = await Promise.all([
        listAshistaArticles(db, ownerId),
        getAshistaLineSettings(db, ownerId),
        listAshistaInquiries(db, ownerId).catch(() => []),
      ]);

      return res.json({
        success: true,
        generatedAt: new Date().toISOString(),
        brand: ASHISTA_BUSINESS_RULES,
        siteUrl: ASHISTA_SITE_URL,
        blog: {
          total: articles.length,
          publishedCount: articles.filter((a) => a.status === '公開').length,
          draftCount: articles.filter((a) => a.status !== '公開').length,
          categories: ASHISTA_ARTICLE_CATEGORIES,
          recentArticles: articles.slice(0, 15).map((a) => ({
            id: a.id,
            title: a.title,
            slug: a.slug,
            category: a.category,
            status: a.status,
            publishedAt: a.publishedAt,
            publishedUrl: a.publishedUrl,
          })),
        },
        line: {
          lineId: ASHISTA_BUSINESS_RULES.lineId,
          richMenuId: lineSettings.richMenuId,
          greetingEnabled: lineSettings.greetingEnabled,
          afterHoursEnabled: lineSettings.afterHoursEnabled,
          keywordRulesCount: lineSettings.keywordRules.length,
        },
        inquiries: {
          total: inquiries.length,
          newCount: inquiries.filter((i) => i.status === 'new').length,
          inProgressCount: inquiries.filter((i) => i.status === 'in_progress').length,
          doneCount: inquiries.filter((i) => i.status === 'done').length,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'アシスタサマリーの取得に失敗しました。' });
    }
  });

  router.get('/api/muse/ashista/articles', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const items = await listAshistaArticles(db, ownerId);
      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'アシスタ記事一覧の取得に失敗しました。' });
    }
  });

  async function handleCreateAshistaArticleDraft(req: express.Request, res: express.Response) {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const title = String(body.title || body.articleTitle || '').trim();
      const rawBody = String(body.bodyHtml || body.body || body.content || body.html || '').trim();
      if (!title || !rawBody) {
        return res.status(400).json({ success: false, error: 'title と bodyHtml（または body / content）は必須です。' });
      }
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const articleId = String(req.params.id || body.id || `ashista-muse-${Date.now()}-${randomUUID().slice(0, 6)}`).trim();
      const isDraftAshistaPath = req.path.includes('/drafts/');
      const forcePending =
        body.requireApproval === true ||
        body.requireOsApproval === true ||
        body.draftOnly === true ||
        body.approvalMode === 'pending' ||
        body.approvalMode === 'os_pending' ||
        body.chatApproved === false;
      const wantsImmediatePublish =
        !forcePending &&
        (!isDraftAshistaPath ||
          body.chatApproved === true ||
          body.approvedInChat === true ||
          body.approvedByChat === true ||
          body.approvalSource === 'chat' ||
          body.autoApprove === true ||
          body.autoPublish === true ||
          body.publishNow === true ||
          body.execute === true ||
          body.executeNow === true ||
          String(body.status || '').trim() === '公開' ||
          String(body.status || '').trim().toLowerCase() === 'published' ||
          Boolean(req.params.id) ||
          Boolean(body.approvalToken || body.chatApprovalToken || body.chatApprovalId || req.header('x-muse-approval-token')));

      const ashistaDescriptor = buildCanonicalActionDescriptor('ashista_article_publish', body, req.params.id ? String(req.params.id) : undefined);
      let verification: VerifiedChatApprovalResult | null = null;
      if (wantsImmediatePublish) {
        try {
          verification = await verifyAndConsumeChatApprovalOrIdempotency({
            db,
            ownerId,
            req,
            actionType: 'ashista_article_publish',
            body,
            targetKey: ashistaDescriptor.targetKey,
            canonicalPayload: ashistaDescriptor.canonicalPayload,
          });
        } catch (guardErr: any) {
          if (guardErr?.isGuardError) {
            return res.status(guardErr.statusCode || 409).json({
              success: false,
              code: guardErr.code,
              requiresReapproval: guardErr.code === 'REAPPROVAL_REQUIRED' || guardErr.code === 'APPROVAL_EXPIRED',
              requiresConfirmation: guardErr.code === 'CONFIRMATION_REQUIRED',
              error: guardErr.message,
            });
          }
          throw guardErr;
        }
      }

      let result;
      try {
        result = await upsertAshistaArticle({
          db,
          ownerId,
          input: {
            id: articleId,
            title,
            slug: body.slug,
            category: body.category || ASHISTA_ARTICLE_CATEGORIES[0],
            keyword: body.keyword,
            keywords: body.keywords,
            description: body.description || body.metaDescription || body.excerpt || '',
            bodyHtml: rawBody,
            eyecatchImage: body.eyecatchImage || body.thumbnailUrl || '',
            videoUrl: body.videoUrl || '',
            status: wantsImmediatePublish ? '公開' : '下書き',
          },
          isSafeHttpsChecker: safeHttpsChecker,
          env,
          triggerDeployOnPublish: wantsImmediatePublish && body.triggerDeploy !== false,
        });
      } catch (execErr: any) {
        if (wantsImmediatePublish) {
          await recordChatExecutionFailure({
            db,
            ownerId,
            existingApprovalId: verification?.approvalId,
            actionType: 'ashista_article_publish',
            actionTitle: `アシスタブログ公開（実行失敗）: ${title}`,
            targetLabel: title,
            requestedBy: String(body.requestedBy || 'Muse AI'),
            brand: 'ashista',
            errorMessage: execErr?.message || 'アシスタ記事の公開に失敗しました。',
            contentHash: ashistaDescriptor.contentHash,
            idempotencyKey: verification?.idempotencyKey,
          });
        }
        throw execErr;
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (wantsImmediatePublish) {
        const approvalId = await recordChatApprovedHistory({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'ashista_article_publish',
          actionTitle: `アシスタブログ公開（チャット承認済み）: ${result.article.title}`,
          taskTitle: `アシスタブログ公開: ${result.article.title}`,
          reason: String(body.reason || 'チャット承認によりアシスタ大垣ブログ記事を公開しました。'),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: 'ashista',
          targetLabel: result.article.publishedUrl || result.article.title,
          reviewArtifact: {
            title: result.article.title,
            category: 'deliverable',
            content: result.article.bodyHtml,
            tags: result.article.keywords,
            createdAt: nowMs,
          },
          extraPayload: {
            articleId: result.article.id,
            publishedUrl: result.article.publishedUrl,
            contentHash: ashistaDescriptor.contentHash,
            ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
            draftSummary: {
              articleId: result.article.id,
              slug: result.article.slug,
              category: result.article.category,
              keyword: result.article.keyword,
              metaDescription: result.article.description,
              previewUrl: result.article.publishedUrl,
            },
          },
        });
        await appendActivityLog(db, ownerId, {
          actionType: 'approval_resolved',
          actor: 'チャット承認 (Muse)',
          summary: `チャット承認によりアシスタ記事「${result.article.title}」を即時公開しました`,
          details: result.article.publishedUrl,
        });
        return res.status(201).json({
          success: true,
          article: result.article,
          approvalId,
          approvalStatus: 'approved',
          status: '公開',
          approvedVia: 'chat',
          publishedUrl: result.article.publishedUrl,
          deployTriggered: Boolean(result.deploy?.triggered),
        });
      }

      const approvalId = `muse-appr-ashista-${nowMs}-${randomUUID().slice(0, 6)}`;
      const approvalStatus = 'pending';
      const approvalPayload = {
        id: approvalId,
        source: 'muse',
        brand: 'ashista',
        actionType: 'ashista_article_publish' as MuseActionType,
        articleId: result.article.id,
        taskTitle: `アシスタブログ下書き: ${result.article.title}`,
        actionTitle: `アシスタブログ公開承認: ${result.article.title}`,
        reason: String(
          body.reason ||
            'Museからアシスタ大垣ブログ記事の下書きが作成されました。承認すると公開＆Cloudflareビルドが実行されます。',
        ),
        status: approvalStatus,
        targetLabel: result.article.publishedUrl || result.article.title,
        requestedBy: String(body.requestedBy || 'Muse AI'),
        sourceAutomationId: 'muse_api',
        createdAt: nowMs,
        reviewArtifact: {
          title: result.article.title,
          category: 'deliverable',
          content: result.article.bodyHtml,
          tags: result.article.keywords,
          createdAt: nowMs,
        },
        draftSummary: {
          articleId: result.article.id,
          slug: result.article.slug,
          category: result.article.category,
          keyword: result.article.keyword,
          metaDescription: result.article.description,
          previewUrl: result.article.publishedUrl,
        },
      };

      await db.from('mst_ai_approvals').upsert(
        {
          user_id: ownerId,
          id: approvalId,
          task_id: null,
          status: approvalStatus,
          action_title: approvalPayload.actionTitle,
          requested_by: approvalPayload.requestedBy,
          source_automation_id: 'muse_api',
          created_at: nowIso,
          payload: approvalPayload,
        },
        { onConflict: 'user_id,id' },
      );

      await appendActivityLog(db, ownerId, {
        actionType: 'approval_requested',
        actor: 'Muse API',
        summary: `Museからアシスタ記事下書き「${result.article.title}」を受信しました`,
        details: `slug: ${result.article.slug}`,
      });

      return res.status(201).json({
        success: true,
        article: result.article,
        approvalId,
        approvalStatus,
      });
    } catch (err: any) {
      const status = Number(err?.statusCode || 0);
      const httpStatus = status >= 400 && status < 500 ? status : 500;
      return res.status(httpStatus).json({
        success: false,
        ...(err?.code ? { code: err.code } : {}),
        error: err?.message || 'アシスタ記事下書きの作成に失敗しました。',
      });
    }
  }

  router.post('/api/muse/ashista/drafts/article', requireMuseAuth('write'), handleCreateAshistaArticleDraft);
  router.post('/api/muse/ashista/articles', requireMuseAuth('write'), handleCreateAshistaArticleDraft);
  router.put('/api/muse/ashista/articles/:id', requireMuseAuth('write'), handleCreateAshistaArticleDraft);
  router.patch('/api/muse/ashista/articles/:id', requireMuseAuth('write'), handleCreateAshistaArticleDraft);

  router.get('/api/muse/ashista/line', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const settings = await getAshistaLineSettings(db, ownerId);
      return res.json({
        success: true,
        lineId: ASHISTA_BUSINESS_RULES.lineId,
        businessRules: ASHISTA_BUSINESS_RULES,
        settings,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'アシスタLINE設定の取得に失敗しました。' });
    }
  });

  router.put('/api/muse/ashista/line/auto-reply', requireMuseAuth('write'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const descriptor = buildCanonicalActionDescriptor('automation_rule_change', { ...body, targetScope: 'ashista_line_auto_reply' });
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      ownerId = (await resolveOwnerId(requestedOwnerId)) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'automation_rule_change',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
      });

      const settings = await saveAshistaLineAutoReplySettings(db, ownerId, {
        greetingEnabled: body.greetingEnabled,
        greetingMessage: body.greetingMessage,
        afterHoursEnabled: body.afterHoursEnabled,
        afterHoursMessage: body.afterHoursMessage,
        keywordRules: body.keywordRules,
      });
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'automation_rule_change',
        actionTitle: 'アシスタLINE自動返信ルール更新（チャット承認済み）',
        reason: String(body.reason || 'チャット承認によりアシスタ公式LINE自動返信ルールを更新しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        brand: 'ashista',
        targetLabel: 'アシスタ公式LINE (@436zbvpf)',
        extraPayload: {
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: 'チャット承認によりアシスタ公式LINE自動返信ルールを更新しました',
      });
      return res.json({ success: true, settings, approvalId, approvalStatus: 'approved', approvedVia: 'chat' });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'automation_rule_change',
          actionTitle: 'アシスタLINE自動返信ルール更新（実行失敗）',
          targetLabel: 'アシスタ公式LINE (@436zbvpf)',
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: 'ashista',
          errorMessage: err?.message || 'アシスタLINE自動返信の更新に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      return res.status(400).json({ success: false, error: err?.message || 'アシスタLINE自動返信の更新に失敗しました。' });
    }
  });

  router.post('/api/muse/ashista/line/rich-menu', requireMuseAuth('write'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const descriptor = buildCanonicalActionDescriptor('automation_rule_change', { ...body, targetScope: 'ashista_line_rich_menu' });
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      ownerId = (await resolveOwnerId(requestedOwnerId)) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'automation_rule_change',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
        isHighImpact: true,
        highImpactReason: 'LINEリッチメニューは全友だちの画面に表示される公開変更です。チャットでユーザーに内容を確認し、confirmedInChat: true または承認トークンを付けて再実行してください。',
      });

      const accessToken = String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      const result = await saveAndDeployAshistaRichMenu({
        db,
        ownerId,
        accessToken,
        title: String(body.title || ''),
        chatBarText: String(body.chatBarText || ''),
        actions: Array.isArray(body.actions) ? body.actions : [],
        imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : '',
        imageMimeType:
          body.imageMimeType === 'image/jpeg'
            ? 'image/jpeg'
            : body.imageMimeType === 'image/png'
              ? 'image/png'
              : '',
        deployToLineApi: body.deployToLineApi !== false,
      });
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'automation_rule_change',
        actionTitle: 'アシスタLINEリッチメニュー更新（チャット承認済み）',
        reason: String(body.reason || 'チャット承認によりアシスタ公式LINEリッチメニューを更新・反映しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        brand: 'ashista',
        targetLabel: 'アシスタ公式LINE リッチメニュー',
        extraPayload: {
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      return res.json({ success: true, ...result, approvalId, approvalStatus: 'approved', approvedVia: 'chat' });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 428).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'automation_rule_change',
          actionTitle: 'アシスタLINEリッチメニュー更新（実行失敗）',
          targetLabel: 'アシスタ公式LINE リッチメニュー',
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: 'ashista',
          errorMessage: err?.message || 'アシスタリッチメニュー更新に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      return res.status(400).json({ success: false, error: err?.message || 'アシスタリッチメニュー更新に失敗しました。' });
    }
  });

  router.get('/api/muse/ashista/inquiries', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const requestedOwnerId =
        typeof req.query.ownerId === 'string'
          ? req.query.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const inquiries = await listAshistaInquiries(db, ownerId, { kind, status });
      return res.json({ success: true, count: inquiries.length, inquiries });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'アシスタ問い合わせ一覧の取得に失敗しました。' });
    }
  });

  // =========================================================================
  // 13c. Chat-Approved Operational Endpoints (Email, Tasks, Reminders, Inbox, Prospects, Automations)
  // =========================================================================

  const inFlightApprovalTokens = new Set<string>();
  const inFlightIdempotencyKeys = new Set<string>();

  function canonicalizeForHash(value: unknown): unknown {
    if (value === null || value === undefined) return null;
    if (Array.isArray(value)) return value.map((item) => canonicalizeForHash(item));
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonicalizeForHash(v)]);
      return Object.fromEntries(entries);
    }
    if (typeof value === 'string') return value.trim();
    return value;
  }

  function computeChatActionHash(
    actionType: string,
    targetKey: string,
    canonicalPayload: Record<string, unknown>,
  ): string {
    return sha256Hex(
      JSON.stringify({
        actionType: String(actionType || '').trim(),
        targetKey: String(targetKey || '').trim().toLowerCase(),
        payload: canonicalizeForHash(canonicalPayload),
      }),
    );
  }

  function isDestructiveOperation(body: Record<string, any>): boolean {
    const action = String(body.action || '').trim().toLowerCase();
    return (
      body.delete === true ||
      body.cancel === true ||
      action === 'delete' ||
      action === 'cancel' ||
      action === 'remove'
    );
  }

  function buildCanonicalActionDescriptor(
    actionType: MuseActionType | string,
    body: Record<string, any>,
    routeId?: string,
  ): { targetKey: string; targetLabel: string; canonicalPayload: Record<string, unknown>; contentHash: string } {
    const normalizedType = String(actionType || '').trim();
    let targetKey = '';
    let targetLabel = '';
    let canonicalPayload: Record<string, unknown> = {};

    if (normalizedType === 'email_send' || normalizedType === 'ashista_email_send') {
      const brand = String(body.brand || '').trim().toLowerCase() === 'ashista' || normalizedType === 'ashista_email_send'
        ? 'ashista'
        : 'mst';
      const to = String(body.to || body.recipientEmail || body.email || '').trim().toLowerCase();
      const inquiryId = String(body.inquiryId || '').trim();
      const subject = String(body.subject || '').trim();
      const emailBody = String(body.body || body.bodyText || body.text || body.content || '').trim();
      targetKey = `${brand}:${to || inquiryId}`;
      targetLabel = to || inquiryId || subject;
      canonicalPayload = {
        brand,
        to,
        inquiryId,
        subject,
        body: emailBody,
        fromEmail: String(body.fromEmail || '').trim().toLowerCase(),
        replyTo: String(body.replyTo || '').trim().toLowerCase(),
        senderName: String(body.senderName || '').trim(),
        recipientName: String(body.recipientName || '').trim(),
        contactId: String(body.contactId || '').trim(),
        companyId: String(body.companyId || '').trim(),
        sourceEmailId: String(body.sourceEmailId || '').trim(),
        markStatus: String(body.markStatus || '').trim(),
        category: String(body.category || '').trim(),
        amount: body.amount !== undefined && body.amount !== null && body.amount !== '' ? Number(body.amount) : null,
        isTransactional: body.isTransactional === true || body.transactional === true,
      };
    } else if (normalizedType === 'article_publish' || normalizedType === 'ashista_article_publish') {
      const idOrSlug = String(routeId || body.id || body.articleId || body.slug || body.title || '').trim();
      const title = String(body.title || body.articleTitle || '').trim();
      const rawBody = String(body.bodyHtml || body.body || body.content || body.markdown || body.html || '').trim();
      targetKey = `${normalizedType}:${idOrSlug}`;
      targetLabel = title || idOrSlug;
      canonicalPayload = {
        id: String(routeId || body.id || body.articleId || '').trim(),
        title,
        slug: String(body.slug || '').trim(),
        category: String(body.category || '').trim(),
        body: rawBody,
        outline: String(body.outline || '').trim(),
        mediaId: String(body.mediaId || '').trim(),
        keyword: String(body.keyword || '').trim(),
        keywords: splitKeywordList(body.keywords),
        metaDescription: String(body.metaDescription || body.excerpt || body.description || '').trim(),
        productId: String(body.productId || '').trim(),
        thumbnailUrl: String(body.thumbnailUrl || body.heroImage || body.eyecatchImage || body.image || '').trim(),
        videoUrl: String(body.videoUrl || '').trim(),
      };
    } else if (normalizedType === 'knowledge_create' || normalizedType === 'knowledge_update') {
      const id = String(routeId || body.id || '').trim();
      const title = String(body.title || '').trim();
      targetKey = `knowledge:${id || title}`;
      targetLabel = title || id;
      canonicalPayload = {
        id,
        title,
        category: normalizeKnowledgeCategory(body.category),
        content: String(body.content || '').trim(),
        tags: splitKeywordList(body.tags),
        delete: isDestructiveOperation(body),
      };
    } else if (normalizedType === 'task_upsert' || normalizedType === 'reminder_upsert') {
      const id = String(routeId || body.id || '').trim();
      const title = String(body.title || '').trim();
      const dueDate = String(body.remindAt ?? body.dueDate ?? body.due_date ?? '').trim();
      targetKey = `${normalizedType}:${id || title}`;
      targetLabel = String(body.targetLabel || dueDate || title || id);
      canonicalPayload = {
        id,
        title,
        description: String(body.description ?? body.note ?? '').trim(),
        status: body.status !== undefined ? normalizeTaskStatusInput(body.status) : '',
        priority: body.priority !== undefined ? normalizeTaskPriorityInput(body.priority) : '',
        dueDate,
        targetLabel: String(body.targetLabel || '').trim(),
        projectId: String(body.projectId || '').trim(),
        contactId: String(body.contactId || '').trim(),
        companyId: String(body.companyId || '').trim(),
        dealId: String(body.dealId || '').trim(),
        taskKind: String(body.taskKind || '').trim(),
        assignee: body.assignee ?? null,
        amount: body.amount !== undefined && body.amount !== null && body.amount !== '' ? Number(body.amount) : null,
        delete: isDestructiveOperation(body),
      };
    } else if (normalizedType === 'inbox_confirm') {
      const channel = String(body.channel || 'email').trim().toLowerCase();
      const ids = Array.isArray(body.ids)
        ? body.ids.map((v: unknown) => String(v || '').trim()).filter(Boolean)
        : routeId || body.id
          ? [String(routeId || body.id).trim()]
          : [];
      const lineUserId = String(body.lineUserId || '').trim();
      targetKey = `inbox:${channel}:${lineUserId || ids.join(',') || (body.markAll ? 'all' : '')}`;
      targetLabel = `${channel}:${lineUserId || ids.join(',') || 'all'}`;
      canonicalPayload = {
        channel,
        ids,
        lineUserId,
        markAll: body.markAll === true,
        isRead: body.isRead !== false,
        status: String(body.status || '').trim(),
        memo: String(body.memo ?? body.note ?? '').trim(),
      };
    } else if (normalizedType === 'prospect_upsert') {
      const rawItems: Record<string, any>[] = Array.isArray(body.prospects) ? body.prospects : [body];
      targetKey = `prospect:${String(routeId || body.id || (Array.isArray(body.prospects) ? `batch:${rawItems.length}` : (body.companyName || body.company_name || body.name || ''))).trim()}`;
      targetLabel = Array.isArray(body.prospects)
        ? `${rawItems.length}件の見込み企業`
        : String(body.companyName || body.company_name || body.name || routeId || '見込み企業');
      canonicalPayload = {
        items: rawItems.map((item) => ({
          id: String(routeId || item.id || '').trim(),
          companyId: String(item.companyId || item.company_id || '').trim(),
          companyName: String(item.companyName || item.company_name || item.name || '').trim(),
          email: String(item.email || item.contactEmail || '').trim().toLowerCase(),
          phone: String(item.phone || '').trim(),
          contactPerson: String(item.contactPerson || item.contactName || '').trim(),
          status: String(item.status || '').trim(),
          website: String(item.website || item.url || '').trim(),
          industry: String(item.industry || '').trim(),
          area: String(item.area || item.address || '').trim(),
          aiScore: item.aiScore !== undefined ? Number(item.aiScore) : null,
          amount: item.amount !== undefined && item.amount !== null && item.amount !== '' ? Number(item.amount) : null,
          memo: String(item.memo || item.notes || '').trim(),
        })),
        delete: isDestructiveOperation(body),
      };
    } else {
      const scopeId = String(routeId || body.id || body.scenarioId || body.targetScope || body.name || 'default').trim();
      targetKey = `automation:${scopeId}`;
      targetLabel = String(body.name || body.title || scopeId);
      canonicalPayload = {
        targetScope: String(body.targetScope || '').trim(),
        id: String(routeId || body.id || body.scenarioId || '').trim(),
        name: String(body.name || '').trim(),
        trigger: String(body.trigger || '').trim(),
        targetTag: String(body.targetTag || '').trim(),
        targetMaterial: String(body.targetMaterial || '').trim(),
        channel: String(body.channel || '').trim(),
        audience: String(body.audience || '').trim(),
        audienceSegmentId: String(body.audienceSegmentId || '').trim(),
        waitMinutes: body.waitMinutes !== undefined ? Number(body.waitMinutes) : null,
        emailSubject: String(body.emailSubject || '').trim(),
        emailBody: String(body.emailBody || '').trim(),
        messageBody: String(body.messageBody || '').trim(),
        lineMessageType: String(body.lineMessageType || '').trim(),
        flexTitle: String(body.flexTitle || '').trim(),
        flexBody: String(body.flexBody || '').trim(),
        flexButtonLabel: String(body.flexButtonLabel || '').trim(),
        flexButtonUrl: String(body.flexButtonUrl || '').trim(),
        sendTimeWindow: String(body.sendTimeWindow || '').trim(),
        preferredSendTime: String(body.preferredSendTime || '').trim(),
        contactId: String(body.contactId || '').trim(),
        amount: body.amount !== undefined && body.amount !== null && body.amount !== '' ? Number(body.amount) : null,
        automationEnabled:
          typeof body.automationEnabled === 'boolean'
            ? body.automationEnabled
            : typeof body.active === 'boolean'
              ? body.active
              : null,
        status: String(body.status || '').trim(),
        lineAutoReply: body.lineAutoReply || null,
        greetingEnabled: body.greetingEnabled ?? null,
        greetingMessage: body.greetingMessage ?? null,
        afterHoursEnabled: body.afterHoursEnabled ?? null,
        afterHoursMessage: body.afterHoursMessage ?? null,
        keywordRules: body.keywordRules ?? null,
        title: String(body.title || '').trim(),
        chatBarText: String(body.chatBarText || '').trim(),
        actions: Array.isArray(body.actions) ? body.actions : null,
        delete: isDestructiveOperation(body),
      };
    }

    return {
      targetKey,
      targetLabel,
      canonicalPayload,
      contentHash: computeChatActionHash(normalizedType, targetKey, canonicalPayload),
    };
  }

  interface VerifiedChatApprovalResult {
    approvalId?: string;
    approvalToken?: string;
    idempotencyKey?: string;
  }

  function buildGuardError(statusCode: number, code: string, message: string): Error & {
    statusCode: number;
    code: string;
    isGuardError: boolean;
  } {
    const err = new Error(message) as Error & { statusCode: number; code: string; isGuardError: boolean };
    err.statusCode = statusCode;
    err.code = code;
    err.isGuardError = true;
    return err;
  }

  async function verifyAndConsumeChatApprovalOrIdempotency(params: {
    db: SupabaseClient;
    ownerId: string;
    req: express.Request;
    actionType: MuseActionType | string;
    body: Record<string, any>;
    targetKey: string;
    canonicalPayload: Record<string, unknown>;
    isHighImpact?: boolean;
    highImpactReason?: string;
  }): Promise<VerifiedChatApprovalResult> {
    const { db, ownerId, req, actionType, body, targetKey, canonicalPayload, isHighImpact, highImpactReason } = params;
    const rawToken = String(
      body.approvalToken ||
        body.chatApprovalToken ||
        req.header('x-muse-approval-token') ||
        '',
    ).trim();
    const rawApprovalId = String(body.chatApprovalId || '').trim();
    const rawIdempotencyKey = String(
      body.idempotencyKey || body.requestId || req.header('idempotency-key') || '',
    ).trim();
    const currentHash = computeChatActionHash(actionType, targetKey, canonicalPayload);
    const destructive = isDestructiveOperation(body);
    const highImpactRichMenu =
      String(body.targetScope || '').trim() === 'ashista_line_rich_menu' ||
      String(body.actionType || '').trim() === 'ashista_line_rich_menu' ||
      body.richMenu !== undefined ||
      body.richMenuConfig !== undefined;

    if ((isHighImpact || highImpactRichMenu || destructive) && !rawToken && !rawApprovalId && body.confirmedInChat !== true && body.confirmHighImpact !== true) {
      throw buildGuardError(
        428,
        'CONFIRMATION_REQUIRED',
        highImpactReason ||
          '削除・取り消しや全友だちに反映される変更を実行する前に、チャットで対象と内容を提示しユーザーの明確な確認（confirmedInChat: true または承認トークン）を取得してください。',
      );
    }

    if (rawIdempotencyKey) {
      if (inFlightIdempotencyKeys.has(`${ownerId}:${rawIdempotencyKey}`)) {
        throw buildGuardError(409, 'DUPLICATE_EXECUTION_BLOCKED', '同じリクエストが現在実行中です。二重実行を防ぐため処理を中止しました。');
      }
      const { data: recentRows } = await db
        .from('mst_ai_approvals')
        .select('id, status, payload')
        .eq('user_id', ownerId)
        .eq('source_automation_id', 'muse_api')
        .limit(200);
      const duplicate = (recentRows || []).find(
        (r: any) =>
          r?.payload?.idempotencyKey === rawIdempotencyKey &&
          r?.payload?.approvalStage !== 'chat_draft' &&
          (Boolean(r?.payload?.consumedAt) || r?.payload?.executionStatus === 'succeeded'),
      );
      if (duplicate) {
        throw buildGuardError(409, 'DUPLICATE_EXECUTION_BLOCKED', '同じ承認・リクエストキーはすでに実行済みです。二重送信・二重実行を防ぐため中止しました。');
      }
      inFlightIdempotencyKeys.add(`${ownerId}:${rawIdempotencyKey}`);
      setTimeout(() => inFlightIdempotencyKeys.delete(`${ownerId}:${rawIdempotencyKey}`), 30_000);
    }

    if (!rawToken && !rawApprovalId) {
      return { ...(rawIdempotencyKey ? { idempotencyKey: rawIdempotencyKey } : {}) };
    }

    const tokenLockKey = `${ownerId}:${rawToken || rawApprovalId}`;
    if (inFlightApprovalTokens.has(tokenLockKey)) {
      throw buildGuardError(409, 'DUPLICATE_EXECUTION_BLOCKED', 'この承認は現在処理中です。二重実行を防止しました。');
    }
    inFlightApprovalTokens.add(tokenLockKey);

    try {
      let approvalRow: any = null;
      if (rawApprovalId) {
        const { data } = await db
          .from('mst_ai_approvals')
          .select('id, status, action_title, created_at, payload')
          .eq('user_id', ownerId)
          .eq('id', rawApprovalId)
          .maybeSingle();
        approvalRow = data;
      } else {
        const { data } = await db
          .from('mst_ai_approvals')
          .select('id, status, action_title, created_at, payload')
          .eq('user_id', ownerId)
          .eq('source_automation_id', 'muse_api')
          .order('created_at', { ascending: false })
          .limit(500);
        approvalRow = (data || []).find((r: any) => r?.payload?.chatApprovalToken === rawToken) || null;
      }

      if (!approvalRow) {
        throw buildGuardError(404, 'APPROVAL_NOT_FOUND', '指定されたチャット承認トークンが見つかりません。チャットで再承認してください。');
      }

      const payload = approvalRow.payload && typeof approvalRow.payload === 'object' ? approvalRow.payload : {};
      if (rawToken && payload.chatApprovalToken !== rawToken) {
        throw buildGuardError(403, 'APPROVAL_TOKEN_MISMATCH', 'チャット承認トークンが一致しません。');
      }
      if (
        payload.consumedAt ||
        approvalRow.status !== 'pending' ||
        payload.approvalStage === 'executing' ||
        payload.approvalStage === 'failed'
      ) {
        throw buildGuardError(409, 'DUPLICATE_EXECUTION_BLOCKED', 'このチャット承認はすでに実行済みです。同じ承認で二重実行することはできません。');
      }

      const expiresAtIso = String(payload.expiresAt || '');
      const expiresAtMs = expiresAtIso ? Date.parse(expiresAtIso) : Number.NaN;
      if (Number.isFinite(expiresAtMs) && Date.now() > expiresAtMs) {
        throw buildGuardError(409, 'APPROVAL_EXPIRED', 'チャット承認の有効期限が切れています。チャットで最新内容を確認して再承認してください。');
      }

      const savedActionType = String(payload.actionType || '').trim();
      const savedHash = String(payload.contentHash || '').trim();
      const hashesMatch =
        savedActionType === String(actionType).trim() &&
        /^[a-f0-9]{64}$/i.test(savedHash) &&
        timingSafeEqual(Buffer.from(savedHash.toLowerCase(), 'hex'), Buffer.from(currentHash.toLowerCase(), 'hex'));

      if (!hashesMatch) {
        throw buildGuardError(
          409,
          'REAPPROVAL_REQUIRED',
          '承認後に本文・宛先・対象リスト・金額などの内容が変更されたため、チャットでの再承認が必要です。',
        );
      }

      const nowIso = new Date().toISOString();
      await db
        .from('mst_ai_approvals')
        .update({
          payload: {
            ...payload,
            approvalStage: 'executing',
            consumedAt: nowIso,
            ...(rawIdempotencyKey ? { idempotencyKey: rawIdempotencyKey } : {}),
          },
        })
        .eq('user_id', ownerId)
        .eq('id', approvalRow.id);

      return {
        approvalId: String(approvalRow.id),
        approvalToken: rawToken || undefined,
        ...(rawIdempotencyKey ? { idempotencyKey: rawIdempotencyKey } : {}),
      };
    } finally {
      inFlightApprovalTokens.delete(tokenLockKey);
    }
  }

  function wantsPendingOsApproval(body: Record<string, any>): boolean {
    return (
      body.requireApproval === true ||
      body.requireOsApproval === true ||
      body.draftOnly === true ||
      body.approvalMode === 'pending' ||
      body.approvalMode === 'os_pending' ||
      body.chatApproved === false ||
      body.approvedInChat === false
    );
  }

  async function resolveAllOwnerIds(ownerId: string): Promise<string[]> {
    if (options.resolveWorkspaceOwnerIds) {
      try {
        const ids = await options.resolveWorkspaceOwnerIds(ownerId);
        if (Array.isArray(ids) && ids.length > 0) return ids;
      } catch {
        // Fallback to single ownerId
      }
    }
    return [ownerId];
  }

  async function recordChatApprovedHistory(params: {
    db: SupabaseClient;
    ownerId: string;
    existingApprovalId?: string;
    actionType: MuseActionType;
    actionTitle: string;
    taskTitle?: string;
    reason?: string;
    requestedBy?: string;
    brand?: 'mst' | 'ashista';
    targetLabel?: string;
    resolutionNote?: string;
    approvedVia?: 'chat' | 'auto_setting';
    taskId?: string | null;
    reviewArtifact?: { title: string; category: string; content: string; tags?: string[]; createdAt?: number } | null;
    extraPayload?: Record<string, any>;
  }): Promise<string> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const approvalId =
      params.existingApprovalId ||
      `muse-appr-${params.actionType.replace(/[^a-z0-9]/gi, '-')}-${nowMs}-${randomUUID().slice(0, 6)}`;
    let existingPayload: Record<string, any> = {};
    let existingCreatedAtIso = nowIso;
    if (params.existingApprovalId) {
      const { data: existingRow } = await params.db
        .from('mst_ai_approvals')
        .select('created_at, payload')
        .eq('user_id', params.ownerId)
        .eq('id', params.existingApprovalId)
        .maybeSingle();
      if (existingRow?.payload && typeof existingRow.payload === 'object') {
        existingPayload = existingRow.payload as Record<string, any>;
      }
      if (existingRow?.created_at) {
        existingCreatedAtIso = String(existingRow.created_at);
      }
    }
    const payload = {
      ...existingPayload,
      id: approvalId,
      source: 'muse',
      brand: params.brand || 'mst',
      actionType: params.actionType,
      taskTitle: params.taskTitle || params.actionTitle,
      actionTitle: params.actionTitle,
      reason: params.reason || 'チャット承認により即時実行されました。',
      status: 'approved',
      executionStatus: 'succeeded',
      approvalStage: 'executed',
      consumedAt: existingPayload.consumedAt || nowIso,
      approvedVia: params.approvedVia || 'chat',
      requestedBy: params.requestedBy || existingPayload.requestedBy || 'Muse AI',
      sourceAutomationId: 'muse_api',
      targetLabel: params.targetLabel || existingPayload.targetLabel || '',
      createdAt: existingPayload.createdAt || nowMs,
      resolvedAt: nowMs,
      resolutionNote: params.resolutionNote || 'チャット承認で実行',
      ...(params.reviewArtifact ? { reviewArtifact: { ...params.reviewArtifact, createdAt: params.reviewArtifact.createdAt ?? nowMs } } : {}),
      ...(params.extraPayload || {}),
    };
    await params.db.from('mst_ai_approvals').upsert(
      {
        user_id: params.ownerId,
        id: approvalId,
        task_id: params.taskId || null,
        status: 'approved',
        action_title: params.actionTitle,
        requested_by: payload.requestedBy,
        source_automation_id: 'muse_api',
        created_at: existingCreatedAtIso,
        resolved_at: nowIso,
        payload,
      },
      { onConflict: 'user_id,id' },
    );
    return approvalId;
  }

  async function recordChatExecutionFailure(params: {
    db: SupabaseClient;
    ownerId: string;
    existingApprovalId?: string;
    actionType: MuseActionType;
    actionTitle: string;
    targetLabel?: string;
    requestedBy?: string;
    brand?: 'mst' | 'ashista';
    errorMessage: string;
    contentHash?: string;
    idempotencyKey?: string;
  }): Promise<string> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const approvalId =
      params.existingApprovalId ||
      `muse-appr-fail-${nowMs}-${randomUUID().slice(0, 6)}`;
    let existingPayload: Record<string, any> = {};
    let existingCreatedAtIso = nowIso;
    if (params.existingApprovalId) {
      const { data: existingRow } = await Promise.resolve(
        params.db
          .from('mst_ai_approvals')
          .select('created_at, payload')
          .eq('user_id', params.ownerId)
          .eq('id', params.existingApprovalId)
          .maybeSingle(),
      ).catch(() => ({ data: null }));
      if (existingRow?.payload && typeof existingRow.payload === 'object') {
        existingPayload = existingRow.payload as Record<string, any>;
      }
      if (existingRow?.created_at) {
        existingCreatedAtIso = String(existingRow.created_at);
      }
    }
    const payload = {
      ...existingPayload,
      id: approvalId,
      source: 'muse',
      brand: params.brand || 'mst',
      actionType: params.actionType,
      taskTitle: params.actionTitle,
      actionTitle: params.actionTitle,
      reason: `チャット承認後の実行でエラーが発生しました: ${params.errorMessage}`,
      status: 'failed',
      executionStatus: 'failed',
      approvalStage: 'failed',
      consumedAt: existingPayload.consumedAt || nowIso,
      errorMessage: params.errorMessage,
      approvedVia: 'chat',
      requestedBy: params.requestedBy || existingPayload.requestedBy || 'Muse AI',
      sourceAutomationId: 'muse_api',
      targetLabel: params.targetLabel || existingPayload.targetLabel || '',
      createdAt: existingPayload.createdAt || nowMs,
      resolvedAt: nowMs,
      resolutionNote: `実行失敗: ${params.errorMessage}`,
      ...(params.contentHash ? { contentHash: params.contentHash } : {}),
      ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    };
    await params.db
      .from('mst_ai_approvals')
      .upsert(
        {
          user_id: params.ownerId,
          id: approvalId,
          task_id: null,
          status: 'approved',
          action_title: params.actionTitle,
          requested_by: payload.requestedBy,
          source_automation_id: 'muse_api',
          created_at: existingCreatedAtIso,
          resolved_at: nowIso,
          payload,
        },
        { onConflict: 'user_id,id' },
      )
      .then(() => undefined, () => undefined);
    await appendActivityLog(params.db, params.ownerId, {
      actionType: 'execution_failed',
      actor: 'チャット承認 (Muse)',
      summary: `実行失敗: ${params.actionTitle}`,
      details: params.errorMessage,
    });
    return approvalId;
  }

  // Issue bound chat-approval draft token (Step 1 of draft -> chat confirm -> execute)
  router.post('/api/muse/chat-approvals/draft', requireMuseAuth('write'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawActionType = String(body.actionType || '').trim();
      const isRichMenuShortcut = rawActionType === 'ashista_line_rich_menu';
      const actionType = (isRichMenuShortcut ? 'automation_rule_change' : rawActionType) as MuseActionType;
      const validTypes = new Set<string>([
        'email_send',
        'ashista_email_send',
        'article_publish',
        'ashista_article_publish',
        'knowledge_create',
        'knowledge_update',
        'task_upsert',
        'reminder_upsert',
        'inbox_confirm',
        'prospect_upsert',
        'automation_rule_change',
      ]);
      if (!validTypes.has(actionType)) {
        return res.status(400).json({ success: false, error: '有効な actionType を指定してください。' });
      }
      const ownerId = await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const draftBody = body.draft && typeof body.draft === 'object' ? { ...body.draft } : { ...body };
      if (isRichMenuShortcut && !draftBody.targetScope) {
        draftBody.targetScope = 'ashista_line_rich_menu';
      }
      const isHighImpact =
        isRichMenuShortcut ||
        body.isHighImpact === true ||
        String(draftBody.targetScope || '').trim() === 'ashista_line_rich_menu' ||
        isDestructiveOperation(draftBody);
      const descriptor = buildCanonicalActionDescriptor(actionType, draftBody, draftBody.id ? String(draftBody.id) : undefined);
      const ttlMinutes = Math.min(1440, Math.max(1, Number(body.ttlMinutes || 30)));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + ttlMinutes * 60_000).toISOString();
      const approvalToken = `mst_appr_${randomBytes(18).toString('hex')}`;
      const approvalId = `muse-draft-${nowMs}-${randomUUID().slice(0, 6)}`;
      const actionTitle = String(body.actionTitle || `チャット提示ドラフト: ${descriptor.targetLabel || actionType}`).trim();

      const payload = {
        id: approvalId,
        source: 'muse',
        actionType,
        approvalStage: 'chat_draft',
        chatApprovalToken: approvalToken,
        contentHash: descriptor.contentHash,
        targetKey: descriptor.targetKey,
        targetLabel: descriptor.targetLabel,
        requiresConfirmation: isHighImpact,
        expiresAt,
        consumedAt: null,
        status: 'pending',
        actionTitle,
        requestedBy: String(body.requestedBy || 'Muse AI'),
        sourceAutomationId: 'muse_api',
        createdAt: nowMs,
      };
      const { error } = await db.from('mst_ai_approvals').upsert(
        {
          user_id: ownerId,
          id: approvalId,
          task_id: null,
          status: 'pending',
          action_title: actionTitle,
          requested_by: payload.requestedBy,
          source_automation_id: 'muse_api',
          created_at: nowIso,
          payload,
        },
        { onConflict: 'user_id,id' },
      );
      if (error) throw error;

      return res.status(201).json({
        success: true,
        approvalId,
        approvalToken,
        actionType,
        targetLabel: descriptor.targetLabel,
        requiresConfirmation: isHighImpact,
        contentHash: descriptor.contentHash,
        expiresAt,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'チャット承認下書きの作成に失敗しました。' });
    }
  });

  // Read-only target lists (crm_segments) for external AI
  router.get('/api/muse/segments', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const { data, error } = await db
        .from('crm_segments')
        .select('id, name, entity_type, conditions, created_at')
        .order('name');
      if (error) throw error;
      const items = (data || []).map((row: any) => ({
        id: String(row.id),
        name: String(row.name || ''),
        entityType: String(row.entity_type || ''),
        conditions: row.conditions || {},
        createdAt: row.created_at || null,
      }));
      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '対象リストの取得に失敗しました。' });
    }
  });

  async function enqueuePendingMuseApproval(params: {
    db: SupabaseClient;
    ownerId: string;
    actionType: MuseActionType;
    actionTitle: string;
    taskTitle?: string;
    reason?: string;
    requestedBy?: string;
    brand?: 'mst' | 'ashista';
    targetLabel?: string;
    reviewArtifact?: { title: string; category: string; content: string; tags?: string[] } | null;
    extraPayload?: Record<string, any>;
  }): Promise<string> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const approvalId = `muse-appr-${params.actionType.replace(/[^a-z0-9]/gi, '-')}-${nowMs}-${randomUUID().slice(0, 6)}`;
    const payload = {
      id: approvalId,
      source: 'muse',
      brand: params.brand || 'mst',
      actionType: params.actionType,
      taskTitle: params.taskTitle || params.actionTitle,
      actionTitle: params.actionTitle,
      reason: params.reason || 'Museから承認リクエストが作成されました。',
      status: 'pending',
      requestedBy: params.requestedBy || 'Muse AI',
      sourceAutomationId: 'muse_api',
      targetLabel: params.targetLabel || '',
      createdAt: nowMs,
      ...(params.reviewArtifact ? { reviewArtifact: { ...params.reviewArtifact, createdAt: nowMs } } : {}),
      ...(params.extraPayload || {}),
    };
    const { error } = await params.db.from('mst_ai_approvals').upsert(
      {
        user_id: params.ownerId,
        id: approvalId,
        task_id: null,
        status: 'pending',
        action_title: params.actionTitle,
        requested_by: payload.requestedBy,
        source_automation_id: 'muse_api',
        created_at: nowIso,
        payload,
      },
      { onConflict: 'user_id,id' },
    );
    if (error) throw error;
    return approvalId;
  }

  async function assertSendKillSwitchNotPaused(db: SupabaseClient, ownerId: string) {
    try {
      const { data: controls, error } = await db
        .from('automation_controls')
        .select('target, paused')
        .eq('owner_id', ownerId)
        .eq('paused', true);
      if (error) return; // Table may not exist in minimal setups
      const isPaused = (controls || []).some((c: any) => c.target === 'all' || c.target === 'send');
      if (isPaused) {
        const err = new Error('緊急停止（Kill Switch）中のため送信処理を停止しています。') as Error & { statusCode?: number };
        err.statusCode = 423;
        throw err;
      }
    } catch (err: any) {
      if (err?.statusCode === 423) throw err;
    }
  }

  async function executeMuseEmailSend(params: {
    db: SupabaseClient;
    ownerId: string;
    body: Record<string, any>;
  }): Promise<{
    brand: 'mst' | 'ashista';
    outboxId: string;
    providerMessageId: string;
    recipientEmail: string;
    subject: string;
    contactId: string | null;
  }> {
    const { db, ownerId, body } = params;
    await assertSendKillSwitchNotPaused(db, ownerId);

    const brand = String(body.brand || '').trim().toLowerCase() === 'ashista' ? 'ashista' : 'mst';
    const recipientEmail = String(body.to || body.recipientEmail || body.email || '').trim().toLowerCase();
    const subject = String(body.subject || '').trim();
    const emailBody = String(body.body || body.bodyText || body.text || body.content || '').trim();
    const emailRe = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

    if (!subject || !emailBody) {
      const err = new Error('件名（subject）と本文（body）は必須です。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    if (/[\r\n\0]/.test(subject)) {
      const err = new Error('件名に改行文字は使用できません。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    if (brand === 'ashista') {
      const ownerIds = await resolveAllOwnerIds(ownerId);
      const inquiryId = String(body.inquiryId || '').trim();
      if (inquiryId) {
        const markStatusRaw = String(body.markStatus || 'done').trim();
        const markStatus = (['new', 'in_progress', 'done'].includes(markStatusRaw) ? markStatusRaw : 'done') as 'new' | 'in_progress' | 'done';
        const replyRes = await replyToAshistaInquiry({
          db,
          ownerId,
          ownerIds,
          inquiryId,
          subject,
          body: emailBody,
          markStatus,
          env,
        });
        return {
          brand: 'ashista',
          outboxId: replyRes.inquiry.id,
          providerMessageId: String(replyRes.resendMessageId || ''),
          recipientEmail: replyRes.inquiry.email || recipientEmail,
          subject,
          contactId: null,
        };
      }
      if (!recipientEmail || !emailRe.test(recipientEmail) || /[\r\n\0]/.test(recipientEmail)) {
        const err = new Error('有効な宛先メールアドレス（to / recipientEmail）を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      const draft = await saveAshistaOutboxDraft({
        db,
        primaryOwnerId: ownerId,
        ownerIds,
        input: {
          targetType: body.sourceEmailId ? 'email' : 'direct',
          sourceEmailId: body.sourceEmailId ? String(body.sourceEmailId) : null,
          recipientName: body.recipientName ? String(body.recipientName) : '',
          toEmail: recipientEmail,
          subject,
          bodyText: emailBody,
          category: body.category ? String(body.category) : 'contact',
          status: 'awaiting_approval',
          approvalNote: 'チャット承認で実行',
        },
      });
      const sent = await sendAshistaOutboxItem({
        db,
        ownerIds,
        outboxId: draft.id,
        approveAndSend: true,
        actorEmail: 'chat-approved',
        env,
      });
      return {
        brand: 'ashista',
        outboxId: sent.outboxItem.id,
        providerMessageId: String(sent.resendMessageId || ''),
        recipientEmail,
        subject,
        contactId: null,
      };
    }

    if (!recipientEmail || !emailRe.test(recipientEmail) || /[\r\n\0]/.test(recipientEmail)) {
      const err = new Error('有効な宛先メールアドレス（to / recipientEmail）を指定してください。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const emailKey = String(env.RESEND_API_KEY || '').trim();
    const configuredFrom = String(env.RESEND_FROM_EMAIL || '').trim();
    if (!emailKey || !configuredFrom) {
      const err = new Error('メール送信サービスが未設定です。RESEND_API_KEY と RESEND_FROM_EMAIL を設定してください。') as Error & { statusCode?: number };
      err.statusCode = 503;
      throw err;
    }

    // Lookup contact & opt-out guard
    let contactRow: any = null;
    const requestedContactId = String(body.contactId || '').trim();
    try {
      if (requestedContactId) {
        const { data } = await db
          .from('contacts')
          .select('id, owner_id, full_name, email, company_id, email_consent_status')
          .eq('id', requestedContactId)
          .maybeSingle();
        if (data && (!data.owner_id || data.owner_id === ownerId)) {
          contactRow = data;
        }
      } else {
        const { data } = await db
          .from('contacts')
          .select('id, owner_id, full_name, email, company_id, email_consent_status')
          .eq('email', recipientEmail)
          .limit(5);
        contactRow = Array.isArray(data)
          ? data.find((c: any) => !c.owner_id || c.owner_id === ownerId) || null
          : null;
      }
    } catch {
      // Optional contact lookup
    }

    const isTransactional = body.isTransactional === true || body.transactional === true;
    if (contactRow?.email_consent_status === 'opted_out' && !isTransactional) {
      const err = new Error('配信停止済み（opted_out）の宛先にはメールを送信できません。') as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    let sendSettings: any = null;
    try {
      const { data } = await db
        .from('email_send_settings')
        .select('sender_name, sender_email, reply_to_email')
        .eq('owner_id', ownerId)
        .maybeSingle();
      sendSettings = data;
    } catch {
      // Optional settings lookup
    }

    const configuredAddress = configuredFrom.match(/<([^<>]+)>/)?.[1] || configuredFrom.trim();
    const configuredDomain = configuredAddress.split('@').pop()?.toLowerCase() || '';
    const fromEmail = String(body.fromEmail || sendSettings?.sender_email || configuredAddress || 'contact@mstcorp.info').trim();
    const replyTo = String(body.replyTo || sendSettings?.reply_to_email || fromEmail).trim();
    const fromName = String(body.senderName || sendSettings?.sender_name || '有限会社MST｜経営・業務改善支援').trim();

    if (!fromName || fromName.length > 100 || /[\r\n<>]/.test(fromName)) {
      const err = new Error('差出人名の設定が不正です。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    if (!emailRe.test(fromEmail) || !configuredDomain || fromEmail.split('@').pop()?.toLowerCase() !== configuredDomain) {
      const err = new Error('差出人アドレスにはRESEND_FROM_EMAILと同じ認証済みドメインを指定してください。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    if (replyTo && (!emailRe.test(replyTo) || /[\r\n\0]/.test(replyTo))) {
      const err = new Error('返信先メールアドレスの設定が不正です。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const emailFrom = `${fromName.replace(/"/g, '')} <${fromEmail}>`;
    const unsubscribeUrl = !isTransactional && contactRow?.id && options.createEmailUnsubscribeUrl
      ? options.createEmailUnsubscribeUrl(String(contactRow.id))
      : '';
    const prepared = prepareEmailPayloadContent(emailBody, {
      senderEmail: fromEmail,
      unsubscribeUrl,
    });

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${emailKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [recipientEmail],
        subject,
        text: prepared.text,
        html: prepared.html,
        reply_to: replyTo || undefined,
      }),
    });
    const resendJson = (await resendRes.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!resendRes.ok || !resendJson.id) {
      const err = new Error(resendJson.message || `メール送信に失敗しました（HTTP ${resendRes.status}）。`) as Error & { statusCode?: number };
      err.statusCode = resendRes.status >= 400 && resendRes.status < 500 ? resendRes.status : 502;
      throw err;
    }

    const nowIso = new Date().toISOString();
    const outboxId = randomUUID();
    try {
      await db.from('communication_outbox').insert({
        id: outboxId,
        owner_id: ownerId,
        company_id: (body.companyId ? String(body.companyId) : contactRow?.company_id) || null,
        recipient_contact_id: contactRow?.id || null,
        recipient_address: recipientEmail,
        channel: 'email',
        source_type: isTransactional ? 'muse_transactional' : 'muse_chat_approved',
        status: 'sent',
        subject,
        body_text: prepared.text,
        sender_name: fromName,
        sender_email: fromEmail,
        reply_to_email: replyTo,
        provider_message_id: resendJson.id,
        consent_confirmed_at: nowIso,
        consent_basis: 'chat_approved',
        sent_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      });
    } catch {
      // Non-fatal if outbox table has strict optional constraints in test harness
    }

    if (contactRow?.id && options.onManualEmailSent) {
      try {
        await options.onManualEmailSent({
          ownerId,
          contactId: String(contactRow.id),
          recipientAddress: recipientEmail,
          sourceType: isTransactional ? 'muse_transactional' : 'muse_chat_approved',
          sentAtIso: nowIso,
        });
      } catch (cbErr) {
        console.warn('[Muse API] onManualEmailSent hook warning:', cbErr);
      }
    }

    return {
      brand: 'mst',
      outboxId,
      providerMessageId: String(resendJson.id),
      recipientEmail,
      subject,
      contactId: contactRow?.id ? String(contactRow.id) : null,
    };
  }

  function normalizeTaskStatusInput(raw: unknown): 'waiting' | 'in_progress' | 'pending_approval' | 'completed' | 'blocked' {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'completed' || val === 'done' || val === '完了') return 'completed';
    if (val === 'in_progress' || val === 'doing' || val === 'active' || val === '進行中') return 'in_progress';
    if (val === 'pending_approval' || val === 'pending' || val === '承認待ち') return 'pending_approval';
    if (val === 'blocked' || val === '停止') return 'blocked';
    return 'waiting';
  }

  function normalizeTaskPriorityInput(raw: unknown): 'high' | 'medium' | 'low' {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'high' || val === '高') return 'high';
    if (val === 'low' || val === '低') return 'low';
    return 'medium';
  }

  async function executeMuseTaskOrReminder(params: {
    db: SupabaseClient;
    ownerId: string;
    routeTaskId?: string;
    body: Record<string, any>;
    isReminder: boolean;
  }) {
    const { db, ownerId, routeTaskId, body, isReminder } = params;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const requestedId = String(routeTaskId || body.id || '').trim();
    let existingRow: any = null;
    if (requestedId) {
      const { data, error } = await db
        .from('mst_ai_tasks')
        .select('*')
        .eq('user_id', ownerId)
        .eq('id', requestedId)
        .maybeSingle();
      if (error) throw error;
      existingRow = data;
      if (routeTaskId && !existingRow) {
        const err = new Error(isReminder ? '指定されたリマインドが見つかりません。' : '指定されたタスクが見つかりません。') as Error & { statusCode?: number };
        err.statusCode = 404;
        throw err;
      }
    }

    const existingPayload =
      existingRow?.payload && typeof existingRow.payload === 'object' ? existingRow.payload : {};

    if (isDestructiveOperation(body)) {
      if (!requestedId) {
        const err = new Error(isReminder ? '削除対象のリマインドIDを指定してください。' : '削除対象のタスクIDを指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      if (body.delete === true || String(body.action || '').toLowerCase() === 'delete' || String(body.action || '').toLowerCase() === 'remove') {
        await db.from('mst_ai_tasks').delete().eq('user_id', ownerId).eq('id', requestedId);
        return {
          id: requestedId,
          title: String(existingRow?.title || existingPayload.title || requestedId),
          status: 'deleted',
          priority: normalizeTaskPriorityInput(existingRow?.priority || existingPayload.priority),
          dueDate: existingRow?.due_date || null,
          remindAt: existingPayload.remindAt || null,
          isReminder: isReminder || Boolean(existingPayload.isReminder),
          isUpdate: true,
          isDelete: true,
          payload: existingPayload,
        };
      }
    }

    const title = String(body.title ?? existingRow?.title ?? existingPayload.title ?? '').trim();
    if (!title) {
      const err = new Error(isReminder ? 'リマインド内容（title）は必須です。' : 'タスク名（title）は必須です。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const taskId =
      requestedId ||
      (isReminder ? `muse-rem-${nowMs}-${randomUUID().slice(0, 6)}` : `muse-task-${nowMs}-${randomUUID().slice(0, 6)}`);
    const status =
      body.status !== undefined
        ? normalizeTaskStatusInput(body.status)
        : (normalizeTaskStatusInput(existingRow?.status || existingPayload.status) || 'waiting');
    const priority =
      body.priority !== undefined
        ? normalizeTaskPriorityInput(body.priority)
        : normalizeTaskPriorityInput(existingRow?.priority || existingPayload.priority);
    const dueDateRaw = body.remindAt ?? body.dueDate ?? body.due_date ?? existingRow?.due_date ?? existingPayload.dueDate;
    const dueDate = dueDateRaw ? String(dueDateRaw).trim() : null;
    const remindAt = isReminder ? (body.remindAt ? String(body.remindAt).trim() : dueDate) : undefined;

    const payload: Record<string, any> = {
      ...existingPayload,
      id: taskId,
      title,
      description: String(body.description ?? body.note ?? existingPayload.description ?? ''),
      projectId: String(body.projectId ?? existingRow?.project_id ?? existingPayload.projectId ?? ''),
      priority,
      status,
      completionCriteria: String(body.completionCriteria ?? existingPayload.completionCriteria ?? ''),
      assignee: body.assignee || existingPayload.assignee || { type: 'human', name: '人間 (あなた)' },
      workArea: String(body.workArea ?? existingPayload.workArea ?? (isReminder ? 'all' : 'all')),
      taskKind: isReminder ? 'recurring' : String(body.taskKind ?? existingPayload.taskKind ?? 'general'),
      dueDate: dueDate || undefined,
      due_date: dueDate || undefined,
      isReminder: isReminder || Boolean(existingPayload.isReminder),
      ...(remindAt ? { remindAt } : {}),
      ...(body.targetLabel !== undefined ? { targetLabel: String(body.targetLabel || '') } : {}),
      ...(body.contactId !== undefined ? { contactId: body.contactId } : {}),
      ...(body.companyId !== undefined ? { companyId: body.companyId } : {}),
      ...(body.dealId !== undefined ? { dealId: body.dealId } : {}),
      source: 'muse',
      createdAt: existingPayload.createdAt || nowMs,
      updatedAt: nowMs,
      ...(status === 'completed' ? { completedAt: existingPayload.completedAt || nowMs } : {}),
    };

    const { error: upsertErr } = await db.from('mst_ai_tasks').upsert(
      {
        user_id: ownerId,
        id: taskId,
        title,
        status,
        priority,
        due_date: dueDate,
        source_automation_id: isReminder ? 'muse_reminder' : (existingRow?.source_automation_id || 'muse_api'),
        created_at: existingRow?.created_at || nowIso,
        updated_at: nowIso,
        payload,
      },
      { onConflict: 'user_id,id' },
    );
    if (upsertErr) throw upsertErr;

    return {
      id: taskId,
      title,
      status,
      priority,
      dueDate,
      remindAt: payload.remindAt || null,
      isReminder: Boolean(payload.isReminder),
      isUpdate: Boolean(existingRow),
      payload,
    };
  }

  async function executeMuseInboxConfirm(params: {
    db: SupabaseClient;
    ownerId: string;
    body: Record<string, any>;
  }): Promise<{ channel: string; updatedCount: number; targetSummary: string }> {
    const { db, ownerId, body } = params;
    const channel = String(body.channel || 'email').trim().toLowerCase();
    const rawId = String(body.id || '').trim();
    const rawIds = Array.isArray(body.ids)
      ? body.ids.map((v: unknown) => String(v || '').trim()).filter(Boolean)
      : rawId
        ? [rawId]
        : [];
    const ownerIds = await resolveAllOwnerIds(ownerId);
    const ownerFilter = `owner_id.in.(${ownerIds.join(',')}),owner_id.is.null`;
    const nowIso = new Date().toISOString();

    if (channel === 'email') {
      const markAll = body.markAll === true;
      if (!markAll && rawIds.length === 0) {
        const err = new Error('確認対象のメールID（id または ids）または markAll を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      const patch = { is_read: body.isRead !== false, read_at: body.isRead !== false ? nowIso : null };
      let q = db.from('email_inbox_messages').update(patch).or(ownerFilter);
      if (!markAll) q = q.in('id', rawIds);
      const { error } = await q;
      if (error) throw error;
      return {
        channel: 'email',
        updatedCount: markAll ? 1 : rawIds.length,
        targetSummary: markAll ? '未読メール全件' : `メール ${rawIds.length}件`,
      };
    }

    if (channel === 'line') {
      const lineUserId = String(body.lineUserId || '').trim();
      const markAll = body.markAll === true;
      if (!markAll && !lineUserId && rawIds.length === 0) {
        const err = new Error('確認対象の lineUserId、id/ids、または markAll を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      let q = db
        .from('line_inbox_messages')
        .update({ status: String(body.status || 'read') })
        .or(ownerFilter);
      if (lineUserId) q = q.eq('line_user_id', lineUserId);
      else if (rawIds.length > 0) q = q.in('id', rawIds);
      const { error } = await q;
      if (error) throw error;
      return {
        channel: 'line',
        updatedCount: Math.max(1, rawIds.length),
        targetSummary: lineUserId ? `LINE (${lineUserId})` : `LINE ${Math.max(1, rawIds.length)}件`,
      };
    }

    if (channel === 'forms' || channel === 'diagnosis') {
      if (rawIds.length === 0) {
        const err = new Error('確認対象のフォーム送信ID（id または ids）を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      const nextStatus = String(body.status || 'reviewed').trim();
      const { error } = await db
        .from('diagnosis_submissions')
        .update({ status: nextStatus })
        .in('id', rawIds);
      if (error) throw error;
      return {
        channel: 'forms',
        updatedCount: rawIds.length,
        targetSummary: `フォーム回答 ${rawIds.length}件 (${nextStatus})`,
      };
    }

    if (channel === 'ashista_inquiry' || channel === 'inquiry') {
      const inquiryId = rawIds[0];
      if (!inquiryId) {
        const err = new Error('確認対象のアシスタ問い合わせID（id）を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      const nextStatusRaw = String(body.status || 'done').trim();
      const nextStatus = (['new', 'in_progress', 'done'].includes(nextStatusRaw) ? nextStatusRaw : 'done') as 'new' | 'in_progress' | 'done';
      const updated = await updateAshistaInquiry(db, ownerIds, inquiryId, {
        status: nextStatus,
        ...(typeof body.memo === 'string' || typeof body.note === 'string'
          ? { memo: String(body.memo ?? body.note ?? '') }
          : {}),
      });
      return {
        channel: 'ashista_inquiry',
        updatedCount: 1,
        targetSummary: `アシスタ問い合わせ: ${updated.name || inquiryId} (${nextStatus})`,
      };
    }

    if (channel === 'ashista_email') {
      if (rawIds.length === 0) {
        const err = new Error('確認対象のアシスタメールID（id または ids）を指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      await markAshistaEmailsReadState(db, ownerIds, rawIds, body.isRead !== false);
      if (body.status && ['new', 'in_progress', 'done', 'ignored'].includes(String(body.status))) {
        for (const eid of rawIds) {
          await updateAshistaEmail(db, ownerIds, eid, { status: body.status }).catch(() => undefined);
        }
      }
      return {
        channel: 'ashista_email',
        updatedCount: rawIds.length,
        targetSummary: `アシスタメール ${rawIds.length}件`,
      };
    }

    const err = new Error('channel は email / line / forms / ashista_inquiry / ashista_email のいずれかを指定してください。') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  async function executeMuseProspectUpsert(params: {
    db: SupabaseClient;
    ownerId: string;
    routeProspectId?: string;
    body: Record<string, any>;
  }) {
    const { db, ownerId, routeProspectId, body } = params;
    if (isDestructiveOperation(body)) {
      const targetId = String(routeProspectId || body.id || '').trim();
      if (!targetId) {
        const err = new Error('削除・取消対象の見込み企業IDを指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      await db.from('prospects').delete().eq('owner_id', ownerId).eq('id', targetId);
      return {
        items: [{ id: targetId, companyId: '', companyName: String(body.companyName || targetId), contactId: null, status: 'deleted' }],
      };
    }

    const rawItems: Record<string, any>[] = Array.isArray(body.prospects)
      ? body.prospects
      : [body];
    if (rawItems.length === 0) {
      const err = new Error('登録する見込み企業データが空です。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const { data: existingCompanies } = await db
      .from('companies')
      .select('id, owner_id, company_name')
      .limit(500);
    const companyList = (existingCompanies || []).filter((c: any) => !c.owner_id || c.owner_id === ownerId);

    const results: Array<{ id: string; companyId: string; companyName: string; contactId?: string | null; status: string }> = [];
    const nowIso = new Date().toISOString();

    for (const item of rawItems) {
      const targetProspectId = String(routeProspectId || item.id || '').trim();
      let existingProspect: any = null;
      if (targetProspectId) {
        const { data } = await db
          .from('prospects')
          .select('*')
          .eq('owner_id', ownerId)
          .eq('id', targetProspectId)
          .maybeSingle();
        existingProspect = data;
      }

      const companyName = String(item.companyName || item.company_name || item.name || '').trim();
      if (!companyName && !existingProspect) {
        const err = new Error('見込み企業の会社名（companyName）は必須です。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }

      let companyId = String(item.companyId || item.company_id || existingProspect?.company_id || '').trim();
      if (!companyId && companyName) {
        const matchedCompany = companyList.find(
          (c: any) => String(c.company_name || '').trim().toLowerCase() === companyName.toLowerCase(),
        );
        if (matchedCompany) {
          companyId = String(matchedCompany.id);
        } else {
          companyId = `CID-${randomUUID().slice(0, 8)}`;
          const rawWebsite = String(item.website || item.url || '').trim();
          const safeWebsite = rawWebsite && safeHttpsChecker(rawWebsite).safe ? rawWebsite : null;
          const companyInsert: Record<string, any> = {
            id: companyId,
            owner_id: ownerId,
            company_name: companyName,
            industry: String(item.industry || '未設定').trim() || '未設定',
            company_scale: String(item.companyScale || item.company_scale || 'SMB').trim() || 'SMB',
            website: safeWebsite,
            address: item.address ? String(item.address).trim() : null,
            phone: item.phone ? String(item.phone).trim() : null,
            notes: String(item.notes || item.memo || 'Museチャット承認により登録').trim(),
          };
          const { error: compErr } = await db.from('companies').insert(companyInsert);
          if (compErr) throw compErr;
          companyList.push({ id: companyId, owner_id: ownerId, company_name: companyName });
        }
      }

      const cleanWebsite = String(item.website || item.url || existingProspect?.website_url || '').trim();
      const safeWebsite = cleanWebsite && safeHttpsChecker(cleanWebsite).safe ? cleanWebsite : existingProspect?.website_url || null;
      const contactEmailRaw = String(item.email || item.contactEmail || existingProspect?.contact_email || '').trim().toLowerCase();
      const contactEmail = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(contactEmailRaw) ? contactEmailRaw : null;
      const prospectStatus = String(item.status || existingProspect?.status || 'new').trim();
      const prospectId = targetProspectId || `PROS-${randomUUID().slice(0, 8)}`;

      let contactId: string | null = existingProspect?.contact_id || null;
      if (contactEmail) {
        const { data: existingContacts } = await db
          .from('contacts')
          .select('id, owner_id, email')
          .eq('email', contactEmail)
          .limit(5);
        const foundContact = (existingContacts || []).find((c: any) => !c.owner_id || c.owner_id === ownerId);
        if (foundContact) {
          contactId = String(foundContact.id);
        } else {
          const newContactId = `CON-${randomUUID().slice(0, 8)}`;
          const { error: contactErr } = await db.from('contacts').insert({
            id: newContactId,
            owner_id: ownerId,
            company_id: companyId,
            full_name: String(item.contactPerson || item.contactName || `${companyName || 'ご担当者'} ご担当者様`).trim(),
            email: contactEmail,
            phone: item.phone ? String(item.phone).trim() : null,
            role_title: String(item.roleTitle || '担当者').trim(),
            source_channel: String(item.source || 'muse_chat').trim(),
            email_consent_status: 'unknown',
          });
          if (!contactErr) contactId = newContactId;
        }
      }

      const prospectPayload: Record<string, any> = {
        id: prospectId,
        owner_id: ownerId,
        company_id: companyId,
        status: prospectStatus,
        source: String(item.source || existingProspect?.source || 'muse_chat').trim(),
        ai_score: item.aiScore !== undefined ? Number(item.aiScore) : (existingProspect?.ai_score ?? 80),
        ai_reason: String(item.aiReason || item.reason || existingProspect?.ai_reason || 'Museチャット承認による見込み企業登録').trim(),
        memo: String(item.memo || item.notes || existingProspect?.memo || '').trim(),
        website_url: safeWebsite,
        contact_email: contactEmail,
        contact_person: item.contactPerson || item.contactName || existingProspect?.contact_person || null,
        industry: item.industry ? String(item.industry).trim() : existingProspect?.industry || null,
        area: item.area || item.address ? String(item.area || item.address).trim() : existingProspect?.area || null,
        updated_at: nowIso,
      };
      if (!existingProspect) prospectPayload.created_at = nowIso;

      const { error: prosErr } = await db.from('prospects').upsert(prospectPayload, { onConflict: 'id' });
      if (prosErr) {
        // Fallback for older prospects schema without extended columns
        const { error: fallbackErr } = await db.from('prospects').upsert(
          {
            id: prospectId,
            owner_id: ownerId,
            company_id: companyId,
            status: prospectStatus,
            source: prospectPayload.source,
            ai_score: prospectPayload.ai_score,
            ai_reason: prospectPayload.ai_reason,
            memo: prospectPayload.memo,
          },
          { onConflict: 'id' },
        );
        if (fallbackErr) throw fallbackErr;
      }

      results.push({
        id: prospectId,
        companyId,
        companyName: companyName || companyId,
        contactId,
        status: prospectStatus,
      });
    }

    return { items: results };
  }

  async function executeMuseAutomationUpsert(params: {
    db: SupabaseClient;
    ownerId: string;
    routeScenarioId?: string;
    body: Record<string, any>;
  }) {
    const { db, ownerId, routeScenarioId, body } = params;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const scenarioId = String(routeScenarioId || body.id || body.scenarioId || '').trim();

    if (isDestructiveOperation(body)) {
      if (!scenarioId) {
        const err = new Error('削除・停止対象の自動配信シナリオIDを指定してください。') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      await db.from('marketing_automation_scenarios').delete().eq('owner_id', ownerId).eq('scenario_id', scenarioId);
      return {
        scenario: { id: scenarioId, name: String(body.name || scenarioId), automationEnabled: false, status: 'deleted' },
        lineTemplate: null,
        triggerQueued: 0,
      };
    }

    let updatedScenario: any = null;
    let triggerQueued = 0;

    if (scenarioId || body.name || body.trigger || body.emailBody !== undefined || body.messageBody !== undefined || body.automationEnabled !== undefined || body.active !== undefined || body.audienceSegmentId !== undefined) {
      let existingRow: any = null;
      if (scenarioId) {
        const { data, error } = await db
          .from('marketing_automation_scenarios')
          .select('owner_id, scenario_id, config, updated_at')
          .eq('owner_id', ownerId)
          .eq('scenario_id', scenarioId)
          .maybeSingle();
        if (error) throw error;
        existingRow = data;
      }

      const prevConfig = existingRow?.config && typeof existingRow.config === 'object' ? existingRow.config : {};
      const finalId = scenarioId || `muse-scn-${nowMs}-${randomUUID().slice(0, 6)}`;
      const nextEnabled =
        typeof body.automationEnabled === 'boolean'
          ? body.automationEnabled
          : typeof body.active === 'boolean'
            ? body.active
            : prevConfig.automationEnabled ?? false;
      const nextStatus =
        body.status === 'prepared' || body.status === 'draft'
          ? body.status
          : nextEnabled
            ? 'prepared'
            : (prevConfig.status || 'draft');

      const flexUrlRaw = body.flexButtonUrl !== undefined ? String(body.flexButtonUrl || '').trim() : prevConfig.flexButtonUrl;
      const safeFlexUrl = flexUrlRaw && safeHttpsChecker(String(flexUrlRaw)).safe ? String(flexUrlRaw) : (prevConfig.flexButtonUrl || '');
      const rawSegmentId =
        body.audienceSegmentId !== undefined
          ? String(body.audienceSegmentId || '').trim()
          : String(prevConfig.audienceSegmentId || '').trim();
      let resolvedAudience = String(body.audience ?? prevConfig.audience ?? '見込み客').trim();
      if (rawSegmentId && !body.audience) {
        resolvedAudience = `segment:${rawSegmentId}`;
      }
      const derivedSegmentId = rawSegmentId || (resolvedAudience.startsWith('segment:') ? resolvedAudience.slice('segment:'.length).trim() : '');

      const mergedConfig: Record<string, any> = {
        ...prevConfig,
        id: finalId,
        name: String(body.name ?? prevConfig.name ?? 'Muse自動配信シナリオ').trim(),
        trigger: String(body.trigger ?? prevConfig.trigger ?? 'lead_created').trim(),
        channel: ['line', 'email', 'both'].includes(String(body.channel || prevConfig.channel))
          ? String(body.channel || prevConfig.channel)
          : 'both',
        audience: resolvedAudience,
        ...(derivedSegmentId ? { audienceSegmentId: derivedSegmentId } : {}),
        waitMinutes: body.waitMinutes !== undefined ? Math.max(0, Number(body.waitMinutes) || 0) : (prevConfig.waitMinutes ?? 0),
        emailSubject: String(body.emailSubject ?? prevConfig.emailSubject ?? ''),
        emailBody: String(body.emailBody ?? prevConfig.emailBody ?? ''),
        messageBody: String(body.messageBody ?? prevConfig.messageBody ?? ''),
        lineMessageType: ['text', 'image', 'video', 'flex'].includes(String(body.lineMessageType || prevConfig.lineMessageType))
          ? String(body.lineMessageType || prevConfig.lineMessageType)
          : 'text',
        flexTitle: String(body.flexTitle ?? prevConfig.flexTitle ?? ''),
        flexBody: String(body.flexBody ?? prevConfig.flexBody ?? ''),
        flexButtonLabel: String(body.flexButtonLabel ?? prevConfig.flexButtonLabel ?? ''),
        flexButtonUrl: safeFlexUrl,
        sendTimeWindow: body.sendTimeWindow ?? prevConfig.sendTimeWindow,
        preferredSendTime: body.preferredSendTime ?? prevConfig.preferredSendTime,
        stopOnBooking: body.stopOnBooking !== undefined ? Boolean(body.stopOnBooking) : (prevConfig.stopOnBooking ?? true),
        stopOnDeal: body.stopOnDeal !== undefined ? Boolean(body.stopOnDeal) : (prevConfig.stopOnDeal ?? true),
        status: nextStatus,
        automationEnabled: Boolean(nextEnabled),
        updatedAt: nowMs,
      };

      const { error: upsertErr } = await db.from('marketing_automation_scenarios').upsert(
        {
          owner_id: ownerId,
          scenario_id: finalId,
          config: mergedConfig,
          updated_at: nowIso,
        },
        { onConflict: 'owner_id,scenario_id' },
      );
      if (upsertErr) throw upsertErr;
      updatedScenario = mergedConfig;

      if (body.runNow === true && options.onTriggerAutomationScenario && nextEnabled) {
        const triggerRes = await options.onTriggerAutomationScenario({
          ownerId,
          scenarioId: finalId,
          contactId: body.contactId ? String(body.contactId) : undefined,
        });
        if (triggerRes && typeof triggerRes.queued === 'number') {
          triggerQueued = triggerRes.queued;
        }
      }
    }

    let updatedLineTemplate: any = null;
    if (body.lineAutoReply && typeof body.lineAutoReply === 'object') {
      const tpl = body.lineAutoReply as Record<string, any>;
      const tplId = String(tpl.id || `line-tpl-${nowMs}-${randomUUID().slice(0, 6)}`).trim();
      const tplPayload = tpl.payload && typeof tpl.payload === 'object'
        ? tpl.payload
        : { text: String(tpl.content || tpl.text || '').trim() };
      const { error: tplErr } = await db.from('line_auto_reply_templates').upsert(
        {
          id: tplId,
          owner_id: ownerId,
          name: String(tpl.name || 'Muse自動応答テンプレート').trim(),
          reply_type: String(tpl.replyType || tpl.reply_type || 'text').trim(),
          content: String(tpl.content || tpl.text || '').trim(),
          payload: tplPayload,
          updated_at: nowIso,
        },
        { onConflict: 'id' },
      );
      if (tplErr) throw tplErr;
      updatedLineTemplate = { id: tplId, name: tpl.name || 'Muse自動応答テンプレート' };
    }

    if (!updatedScenario && !updatedLineTemplate) {
      const err = new Error('更新する自動配信シナリオまたはLINE設定の項目を指定してください。') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    return {
      scenario: updatedScenario,
      lineTemplate: updatedLineTemplate,
      triggerQueued,
    };
  }

  // C1. Email Send (Chat-Approved Direct Execution + OS Audit History)
  router.get('/api/muse/email/outbox', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
      const { data, error } = await db
        .from('communication_outbox')
        .select('id, recipient_address, channel, source_type, status, subject, sent_at, created_at')
        .eq('owner_id', ownerId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return res.json({ success: true, count: (data || []).length, items: data || [] });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '送信履歴の取得に失敗しました。' });
    }
  });

  router.post('/api/muse/email/send', requireMuseAuth('write'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const isAshista = String(body.brand || '').toLowerCase() === 'ashista';
    const actionType: MuseActionType = isAshista ? 'ashista_email_send' : 'email_send';
    const descriptor = buildCanonicalActionDescriptor(actionType, body);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const recipientEmail = String(body.to || body.recipientEmail || body.email || '').trim();
      const subject = String(body.subject || '').trim();
      const emailBody = String(body.body || body.bodyText || body.text || body.content || '').trim();

      if (wantsPendingOsApproval(body)) {
        if (!subject || !emailBody || (!recipientEmail && !body.inquiryId)) {
          return res.status(400).json({ success: false, error: '宛先・件名・本文は必須です。' });
        }
        const approvalId = await enqueuePendingMuseApproval({
          db,
          ownerId,
          actionType,
          actionTitle: `メール送信の承認: ${subject}（宛先: ${recipientEmail || body.inquiryId}）`,
          taskTitle: `Museメール送信案: ${subject}`,
          reason: String(body.reason || 'Museからメール送信下書きが作成されました。'),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: isAshista ? 'ashista' : 'mst',
          targetLabel: recipientEmail || String(body.inquiryId || ''),
          reviewArtifact: { title: subject, category: 'deliverable', content: emailBody },
          extraPayload: { emailDraft: body },
        });
        await appendActivityLog(db, ownerId, {
          actionType: 'approval_requested',
          actor: 'Muse API',
          summary: `メール送信案「${subject}」を承認待ちに登録しました`,
          details: recipientEmail || String(body.inquiryId || ''),
        });
        return res.status(201).json({
          success: true,
          approvalId,
          approvalStatus: 'pending',
          status: 'pending_approval',
        });
      }

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType,
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
      });

      const sent = await executeMuseEmailSend({ db, ownerId, body });
      const resolvedType: MuseActionType = sent.brand === 'ashista' ? 'ashista_email_send' : 'email_send';
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: resolvedType,
        actionTitle: `${sent.brand === 'ashista' ? 'アシスタメール送信' : 'メール送信'}（チャット承認済み）: ${sent.subject}`,
        reason: String(body.reason || 'チャット承認によりメールを送信しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        brand: sent.brand,
        targetLabel: sent.recipientEmail,
        reviewArtifact: { title: sent.subject, category: 'deliverable', content: emailBody },
        extraPayload: {
          outboxId: sent.outboxId,
          providerMessageId: sent.providerMessageId,
          recipientEmail: sent.recipientEmail,
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認により「${sent.recipientEmail}」へメール「${sent.subject}」を送信しました`,
        details: sent.providerMessageId,
      });

      return res.status(200).json({
        success: true,
        status: 'sent',
        approvalStatus: 'approved',
        approvedVia: 'chat',
        approvalId,
        brand: sent.brand,
        outboxId: sent.outboxId,
        providerMessageId: sent.providerMessageId,
        recipientEmail: sent.recipientEmail,
        subject: sent.subject,
      });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType,
          actionTitle: `メール送信（実行失敗）: ${String(body.subject || descriptor.targetLabel || '宛先不明')}`,
          targetLabel: descriptor.targetLabel,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: isAshista ? 'ashista' : 'mst',
          errorMessage: err?.message || 'メール送信に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      const code = Number(err?.statusCode) || 500;
      return res.status(code).json({ success: false, error: err?.message || 'メール送信に失敗しました。' });
    }
  });

  // C2. Tasks CRUD (Chat-Approved Direct Execution + OS Audit History)
  router.get('/api/muse/tasks', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));

      const { data, error } = await db
        .from('mst_ai_tasks')
        .select('id, title, status, priority, due_date, source_automation_id, created_at, updated_at, payload')
        .eq('user_id', ownerId)
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (error) throw error;

      const items = (data || [])
        .filter((row: any) => {
          if (statusFilter && row.status !== statusFilter) return false;
          const isRem = row.source_automation_id === 'muse_reminder' || Boolean(row.payload?.isReminder);
          if (kindFilter === 'reminder' && !isRem) return false;
          if (kindFilter === 'task' && isRem) return false;
          return true;
        })
        .map((row: any) => ({
          id: String(row.id),
          title: String(row.title || row.payload?.title || ''),
          description: String(row.payload?.description || ''),
          status: String(row.status || 'waiting'),
          priority: String(row.priority || 'medium'),
          dueDate: row.due_date || row.payload?.dueDate || null,
          remindAt: row.payload?.remindAt || null,
          isReminder: row.source_automation_id === 'muse_reminder' || Boolean(row.payload?.isReminder),
          targetLabel: String(row.payload?.targetLabel || ''),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }));

      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'タスク一覧の取得に失敗しました。' });
    }
  });

  const handleTaskOrReminderWrite = (isReminder: boolean): express.RequestHandler => async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const routeTaskId = String(req.params.id || '').trim();
    const actionType: MuseActionType = isReminder ? 'reminder_upsert' : 'task_upsert';
    const label = isReminder ? 'リマインド' : 'タスク';
    const descriptor = buildCanonicalActionDescriptor(actionType, body, routeTaskId || undefined);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      if (wantsPendingOsApproval(body)) {
        const title = String(body.title || '').trim();
        if (!title) {
          return res.status(400).json({ success: false, error: 'title は必須です。' });
        }
        const approvalId = await enqueuePendingMuseApproval({
          db,
          ownerId,
          actionType,
          actionTitle: isReminder ? `リマインド登録の承認: ${title}` : `タスク登録の承認: ${title}`,
          taskTitle: title,
          reason: String(body.reason || `Museから${label}の登録案が送信されました。`),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          targetLabel: String(body.targetLabel || body.remindAt || body.dueDate || title),
          reviewArtifact: { title, category: 'deliverable', content: String(body.description || body.note || title) },
          extraPayload: isReminder ? { reminderDraft: body } : { taskDraft: body },
        });
        return res.status(201).json({
          success: true,
          approvalId,
          approvalStatus: 'pending',
          status: 'pending_approval',
        });
      }

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType,
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
      });

      const saved = await executeMuseTaskOrReminder({
        db,
        ownerId,
        routeTaskId: routeTaskId || undefined,
        body,
        isReminder,
      });
      const verb = (saved as any).isDelete ? '削除' : saved.status === 'completed' ? '完了' : saved.isUpdate ? '更新' : '登録';
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType,
        taskId: (saved as any).isDelete ? null : saved.id,
        actionTitle: `${label}${verb}（チャット承認済み）: ${saved.title}`,
        taskTitle: saved.title,
        reason: String(body.reason || `チャット承認により${label}を${verb}しました。`),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        targetLabel: saved.remindAt || saved.dueDate || saved.title,
        reviewArtifact: {
          title: saved.title,
          category: 'deliverable',
          content: String(body.description || body.note || `${label}ステータス: ${saved.status}`),
        },
        extraPayload: {
          ...(isReminder ? { reminderId: saved.id } : { taskId: saved.id }),
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: saved.status === 'completed' ? 'task_completed' : 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認により${label}「${saved.title}」を${verb}しました`,
        details: saved.remindAt || saved.dueDate || '',
      });

      return res.status(saved.isUpdate ? 200 : 201).json({
        success: true,
        id: saved.id,
        ...(isReminder ? { reminderId: saved.id, remindAt: saved.remindAt } : { taskId: saved.id }),
        title: saved.title,
        status: saved.status,
        priority: saved.priority,
        dueDate: saved.dueDate,
        approvalStatus: 'approved',
        approvedVia: 'chat',
        approvalId,
      });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType,
          actionTitle: `${label}処理（実行失敗）: ${String(body.title || descriptor.targetLabel || routeTaskId || label)}`,
          targetLabel: descriptor.targetLabel,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          errorMessage: err?.message || 'タスク／リマインドの処理に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      const code = Number(err?.statusCode) || 500;
      return res.status(code).json({ success: false, error: err?.message || 'タスク／リマインドの処理に失敗しました。' });
    }
  };

  const markDeleteReq = (handler: express.RequestHandler): express.RequestHandler => (req, res, next) => {
    req.body = { ...(req.body && typeof req.body === 'object' ? req.body : {}), delete: true };
    return handler(req, res, next);
  };

  router.post('/api/muse/tasks', requireMuseAuth('write'), handleTaskOrReminderWrite(false));
  router.put('/api/muse/tasks/:id', requireMuseAuth('write'), handleTaskOrReminderWrite(false));
  router.patch('/api/muse/tasks/:id', requireMuseAuth('write'), handleTaskOrReminderWrite(false));
  router.delete('/api/muse/tasks/:id', requireMuseAuth('write'), markDeleteReq(handleTaskOrReminderWrite(false)));

  // C3. Reminders CRUD (Stored as Calendar-visible mst_ai_tasks with muse_reminder tag)
  router.get('/api/muse/reminders', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const { data, error } = await db
        .from('mst_ai_tasks')
        .select('id, title, status, priority, due_date, source_automation_id, created_at, updated_at, payload')
        .eq('user_id', ownerId)
        .order('due_date', { ascending: true })
        .limit(100);
      if (error) throw error;
      const items = (data || [])
        .filter((row: any) => row.source_automation_id === 'muse_reminder' || Boolean(row.payload?.isReminder))
        .map((row: any) => ({
          id: String(row.id),
          title: String(row.title || row.payload?.title || ''),
          note: String(row.payload?.description || ''),
          status: String(row.status || 'waiting'),
          priority: String(row.priority || 'medium'),
          dueDate: row.due_date || row.payload?.dueDate || null,
          remindAt: row.payload?.remindAt || row.due_date || null,
          targetLabel: String(row.payload?.targetLabel || ''),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        }));
      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'リマインド一覧の取得に失敗しました。' });
    }
  });

  router.post('/api/muse/reminders', requireMuseAuth('write'), handleTaskOrReminderWrite(true));
  router.put('/api/muse/reminders/:id', requireMuseAuth('write'), handleTaskOrReminderWrite(true));
  router.patch('/api/muse/reminders/:id', requireMuseAuth('write'), handleTaskOrReminderWrite(true));
  router.delete('/api/muse/reminders/:id', requireMuseAuth('write'), markDeleteReq(handleTaskOrReminderWrite(true)));

  // C4. Unified Inbox Read & Chat-Approved Confirm
  router.get('/api/muse/inbox', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const channelFilter = String(req.query.channel || 'all').trim().toLowerCase();
      const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
      const ownerIds = await resolveAllOwnerIds(ownerId);
      const ownerFilter = `owner_id.in.(${ownerIds.join(',')}),owner_id.is.null`;
      const ashistaInboundAddr = String(env.ASHISTA_INBOUND_EMAIL || 'ashista@mstcorp.info').trim().toLowerCase();

      const includeEmail = channelFilter === 'all' || channelFilter === 'email';
      const includeLine = channelFilter === 'all' || channelFilter === 'line';
      const includeForms = channelFilter === 'all' || channelFilter === 'forms' || channelFilter === 'diagnosis';
      const includeAshista = channelFilter === 'all' || channelFilter === 'ashista' || req.query.includeAshista === 'true';

      const [emailRes, lineRes, formsRes, ashistaInquiries, ashistaEmails] = await Promise.all([
        includeEmail
          ? db
              .from('email_inbox_messages')
              .select('id, from_email, to_emails, subject, text_body, received_at, is_read')
              .or(ownerFilter)
              .order('received_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [], error: null }),
        includeLine
          ? db
              .from('line_inbox_messages')
              .select('id, line_user_id, direction, body, received_at, status')
              .or(ownerFilter)
              .eq('direction', 'inbound')
              .order('received_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [], error: null }),
        includeForms
          ? db
              .from('diagnosis_submissions')
              .select('id, form_id, company_name, respondent_name, respondent_email, status, submitted_at, created_at')
              .order('created_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [], error: null }),
        includeAshista
          ? listAshistaInquiries(db, ownerIds).catch(() => [])
          : Promise.resolve([]),
        includeAshista
          ? listAshistaEmails(db, ownerIds).then((rows) => rows.slice(0, limit)).catch(() => [])
          : Promise.resolve([]),
      ]);

      const emails = (Array.isArray(emailRes.data) ? emailRes.data : [])
        .filter((row: any) => {
          const toList = Array.isArray(row.to_emails) ? row.to_emails.map((v: any) => String(v || '').toLowerCase()) : [];
          return !toList.includes(ashistaInboundAddr);
        })
        .filter((row: any) => !unreadOnly || row.is_read !== true)
        .map((row: any) => ({
          id: String(row.id),
          channel: 'email',
          from: String(row.from_email || ''),
          subject: String(row.subject || ''),
          preview: String(row.text_body || '').slice(0, 200),
          receivedAt: row.received_at,
          isRead: row.is_read === true,
        }));

      const lineMessages = (Array.isArray(lineRes.data) ? lineRes.data : [])
        .filter((row: any) => !unreadOnly || row.status !== 'read')
        .map((row: any) => ({
          id: String(row.id),
          channel: 'line',
          lineUserId: String(row.line_user_id || ''),
          from: String(row.line_user_id || ''),
          preview: String(row.body || row.message_text || '').slice(0, 200),
          receivedAt: row.received_at,
          isRead: row.status === 'read',
          status: String(row.status || 'unread'),
        }));

      const forms = (Array.isArray(formsRes.data) ? formsRes.data : [])
        .filter((row: any) => !unreadOnly || !['reviewed', 'completed', 'done'].includes(String(row.status || '')))
        .map((row: any) => ({
          id: String(row.id),
          channel: 'forms',
          from: String(row.respondent_name || row.company_name || row.respondent_email || ''),
          email: String(row.respondent_email || ''),
          status: String(row.status || 'new'),
          receivedAt: row.submitted_at || row.created_at,
        }));

      const ashistaInquiryItems = (Array.isArray(ashistaInquiries) ? ashistaInquiries : [])
        .filter((row: any) => !unreadOnly || row.status === 'new')
        .map((row: any) => ({
          id: String(row.id),
          channel: 'ashista_inquiry',
          from: String(row.name || row.email || ''),
          status: String(row.status || 'new'),
          preview: String(row.message || '').slice(0, 200),
          receivedAt: row.createdAt,
        }));

      const ashistaEmailItems = (Array.isArray(ashistaEmails) ? ashistaEmails : [])
        .filter((row: any) => !unreadOnly || !row.isRead)
        .map((row: any) => ({
          id: String(row.id),
          channel: 'ashista_email',
          from: String(row.fromEmail || ''),
          subject: String(row.subject || ''),
          isRead: Boolean(row.isRead),
          status: String(row.status || 'new'),
          receivedAt: row.receivedAt,
        }));

      return res.json({
        success: true,
        summary: {
          emailUnreadCount: emails.filter((e) => !e.isRead).length,
          lineUnreadCount: lineMessages.filter((l) => !l.isRead).length,
          formsUnhandledCount: forms.filter((f) => !['reviewed', 'completed', 'done'].includes(f.status)).length,
          ashistaNewInquiriesCount: ashistaInquiryItems.filter((i) => i.status === 'new').length,
          ashistaUnreadEmailsCount: ashistaEmailItems.filter((e) => !e.isRead).length,
        },
        emails,
        lineMessages,
        forms,
        ashistaInquiries: ashistaInquiryItems,
        ashistaEmails: ashistaEmailItems,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '受信箱の取得に失敗しました。' });
    }
  });

  const handleInboxConfirmRequest: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    if (req.params.channel) body.channel = req.params.channel;
    if (req.params.id) body.id = req.params.id;
    const descriptor = buildCanonicalActionDescriptor('inbox_confirm', body);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      if (wantsPendingOsApproval(body)) {
        const approvalId = await enqueuePendingMuseApproval({
          db,
          ownerId,
          actionType: 'inbox_confirm',
          actionTitle: `受信確認の承認: ${String(body.channel || 'email')}`,
          reason: String(body.reason || 'Museから受信確認リクエストが作成されました。'),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          targetLabel: String(body.id || body.lineUserId || body.channel || ''),
          extraPayload: { inboxDraft: body },
        });
        return res.status(201).json({
          success: true,
          approvalId,
          approvalStatus: 'pending',
          status: 'pending_approval',
        });
      }

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'inbox_confirm',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
      });

      const result = await executeMuseInboxConfirm({ db, ownerId, body });
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'inbox_confirm',
        actionTitle: `受信確認（チャット承認済み）: ${result.targetSummary}`,
        reason: String(body.reason || 'チャット承認により受信状態を確認・更新しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        brand: result.channel.startsWith('ashista') ? 'ashista' : 'mst',
        targetLabel: result.targetSummary,
        extraPayload: {
          channel: result.channel,
          updatedCount: result.updatedCount,
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認により受信確認を実行しました: ${result.targetSummary}`,
      });

      return res.json({
        success: true,
        status: 'confirmed',
        approvalStatus: 'approved',
        approvedVia: 'chat',
        approvalId,
        ...result,
      });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'inbox_confirm',
          actionTitle: `受信確認（実行失敗）: ${descriptor.targetLabel}`,
          targetLabel: descriptor.targetLabel,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          brand: String(body.channel || '').startsWith('ashista') ? 'ashista' : 'mst',
          errorMessage: err?.message || '受信確認の更新に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      const code = Number(err?.statusCode) || 500;
      return res.status(code).json({ success: false, error: err?.message || '受信確認の更新に失敗しました。' });
    }
  };

  router.post('/api/muse/inbox/confirm', requireMuseAuth('write'), handleInboxConfirmRequest);
  router.post('/api/muse/inbox/:channel/:id/confirm', requireMuseAuth('write'), handleInboxConfirmRequest);

  // C5. Prospect Registration (Chat-Approved Direct Execution + OS Audit History)
  router.get('/api/muse/prospects', requireMuseAuth('read'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));

      const [{ data: prospects, error: pErr }, { data: companies }] = await Promise.all([
        db.from('prospects').select('*').eq('owner_id', ownerId).limit(limit),
        db.from('companies').select('id, company_name, industry, website, address, phone').limit(500),
      ]);
      if (pErr) throw pErr;
      const companyMap = new Map<string, any>();
      for (const c of companies || []) companyMap.set(String(c.id), c);

      const items = (prospects || [])
        .map((p: any) => {
          const comp = companyMap.get(String(p.company_id || '')) || {};
          return {
            id: String(p.id),
            companyId: String(p.company_id || ''),
            companyName: String(comp.company_name || p.company_name || ''),
            industry: String(p.industry || comp.industry || ''),
            website: p.website_url || comp.website || null,
            address: p.area || comp.address || null,
            phone: comp.phone || null,
            contactEmail: p.contact_email || null,
            contactPerson: p.contact_person || null,
            status: String(p.status || 'new'),
            source: String(p.source || ''),
            aiScore: p.ai_score ?? null,
            aiReason: p.ai_reason || '',
            memo: p.memo || '',
            createdAt: p.created_at || null,
            updatedAt: p.updated_at || null,
          };
        })
        .filter((item) => {
          if (statusFilter && item.status !== statusFilter) return false;
          if (q) {
            const hay = `${item.companyName} ${item.industry} ${item.memo} ${item.contactEmail || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

      return res.json({ success: true, count: items.length, items });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '見込み企業一覧の取得に失敗しました。' });
    }
  });

  const handleProspectWrite: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const routeProspectId = String(req.params.id || '').trim();
    const descriptor = buildCanonicalActionDescriptor('prospect_upsert', body, routeProspectId || undefined);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      if (wantsPendingOsApproval(body)) {
        const label = Array.isArray(body.prospects)
          ? `${body.prospects.length}件の見込み企業`
          : String(body.companyName || body.company_name || body.name || routeProspectId || '見込み企業');
        const approvalId = await enqueuePendingMuseApproval({
          db,
          ownerId,
          actionType: 'prospect_upsert',
          actionTitle: `見込み企業登録の承認: ${label}`,
          reason: String(body.reason || 'Museから見込み企業の登録案が送信されました。'),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          targetLabel: label,
          extraPayload: { prospectDraft: body },
        });
        return res.status(201).json({
          success: true,
          approvalId,
          approvalStatus: 'pending',
          status: 'pending_approval',
        });
      }

      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'prospect_upsert',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
      });

      const saved = await executeMuseProspectUpsert({
        db,
        ownerId,
        routeProspectId: routeProspectId || undefined,
        body,
      });
      const isDeleted = saved.items.some((i) => i.status === 'deleted');
      const label = saved.items.length === 1
        ? saved.items[0].companyName
        : `${saved.items[0]?.companyName || ''} ほか${saved.items.length - 1}社`;
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'prospect_upsert',
        actionTitle: `見込み企業${isDeleted ? '削除' : '登録'}（チャット承認済み）: ${label}`,
        reason: String(body.reason || `チャット承認により見込み企業を${isDeleted ? '削除' : '登録・更新'}しました。`),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        targetLabel: label,
        reviewArtifact: {
          title: `見込み企業${isDeleted ? '削除' : '登録'}: ${label}`,
          category: 'deliverable',
          content: saved.items.map((i) => `- ${i.companyName} (${i.status})`).join('\n'),
        },
        extraPayload: {
          prospectIds: saved.items.map((i) => i.id),
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認により見込み企業「${label}」を${isDeleted ? '削除' : '登録'}しました（${saved.items.length}件）`,
      });

      return res.status(routeProspectId || isDeleted ? 200 : 201).json({
        success: true,
        count: saved.items.length,
        prospect: saved.items[0] || null,
        items: saved.items,
        status: isDeleted ? 'deleted' : 'applied',
        approvalStatus: 'approved',
        approvedVia: 'chat',
        approvalId,
      });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'prospect_upsert',
          actionTitle: `見込み企業登録（実行失敗）: ${descriptor.targetLabel}`,
          targetLabel: descriptor.targetLabel,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          errorMessage: err?.message || '見込み企業登録に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      const code = Number(err?.statusCode) || 500;
      return res.status(code).json({ success: false, error: err?.message || '見込み企業登録に失敗しました。' });
    }
  };

  router.post('/api/muse/prospects', requireMuseAuth('write'), handleProspectWrite);
  router.put('/api/muse/prospects/:id', requireMuseAuth('write'), handleProspectWrite);
  router.patch('/api/muse/prospects/:id', requireMuseAuth('write'), handleProspectWrite);
  router.delete('/api/muse/prospects/:id', requireMuseAuth('write'), markDeleteReq(handleProspectWrite));

  // C6. LINE & Email Marketing Automations (Modify & Activate via Chat Approval + OS Audit History)
  const handleListAutomations: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const ownerId = await resolveOwnerId(
        typeof req.query.ownerId === 'string' ? req.query.ownerId : (req as any).museResolvedOwnerId || undefined,
      );
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const [scnRes, lineTplRes, ashistaLine] = await Promise.all([
        db
          .from('marketing_automation_scenarios')
          .select('scenario_id, config, updated_at')
          .eq('owner_id', ownerId)
          .order('updated_at', { ascending: false })
          .limit(200),
        db
          .from('line_auto_reply_templates')
          .select('id, name, reply_type, content, payload, updated_at')
          .eq('owner_id', ownerId)
          .limit(100),
        getAshistaLineSettings(db, ownerId).catch(() => null),
      ]);
      if (scnRes.error) throw scnRes.error;

      const scenarios = (scnRes.data || []).map((row: any) => ({
        id: String(row.scenario_id),
        ...(row.config && typeof row.config === 'object' ? row.config : {}),
        updatedAt: row.updated_at || row.config?.updatedAt || null,
      }));
      const lineAutoReplyTemplates = lineTplRes.error ? [] : (lineTplRes.data || []);

      return res.json({
        success: true,
        count: scenarios.length,
        activeCount: scenarios.filter((s: any) => Boolean(s.automationEnabled)).length,
        scenarios,
        lineAutoReplyTemplates,
        ashistaLine,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '自動配信設定の取得に失敗しました。' });
    }
  };

  router.get('/api/muse/automations', requireMuseAuth('read'), handleListAutomations);
  router.get('/api/muse/marketing/scenarios', requireMuseAuth('read'), handleListAutomations);

  const handleWriteAutomation: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    let ownerId = '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const routeScenarioId = String(req.params.id || '').trim();
    const descriptor = buildCanonicalActionDescriptor('automation_rule_change', body, routeScenarioId || undefined);
    let verification: VerifiedChatApprovalResult | null = null;
    try {
      ownerId = (await resolveOwnerId(
        typeof body.ownerId === 'string' ? body.ownerId : (req as any).museResolvedOwnerId || undefined,
      )) || '';
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      if (wantsPendingOsApproval(body)) {
        const label = String(body.name || routeScenarioId || body.scenarioId || 'LINE・メール自動配信');
        const approvalId = await enqueuePendingMuseApproval({
          db,
          ownerId,
          actionType: 'automation_rule_change',
          actionTitle: `自動配信設定変更の承認: ${label}`,
          reason: String(body.reason || 'Museから自動配信の修正／稼働リクエストが送信されました。'),
          requestedBy: String(body.requestedBy || 'Muse AI'),
          targetLabel: label,
          extraPayload: { automationDraft: { ...body, id: routeScenarioId || body.id || body.scenarioId } },
        });
        return res.status(201).json({
          success: true,
          approvalId,
          approvalStatus: 'pending',
          status: 'pending_approval',
        });
      }

      const isHighImpactAutomation =
        String(body.targetScope || '').trim() === 'ashista_line_rich_menu' ||
        body.richMenu !== undefined ||
        body.richMenuConfig !== undefined;
      verification = await verifyAndConsumeChatApprovalOrIdempotency({
        db,
        ownerId,
        req,
        actionType: 'automation_rule_change',
        body,
        targetKey: descriptor.targetKey,
        canonicalPayload: descriptor.canonicalPayload,
        isHighImpact: isHighImpactAutomation,
        highImpactReason: isHighImpactAutomation
          ? 'LINEリッチメニューのように全友だちに見える変更は、実行前にチャットで確認をとってください（confirmedInChat: true または承認トークン）。'
          : undefined,
      });

      const saved = await executeMuseAutomationUpsert({
        db,
        ownerId,
        routeScenarioId: routeScenarioId || undefined,
        body,
      });
      const label = saved.scenario?.name || saved.lineTemplate?.name || routeScenarioId || '自動配信設定';
      const stateWord = saved.scenario?.status === 'deleted'
        ? '削除'
        : saved.scenario
          ? saved.scenario.automationEnabled
            ? '修正・稼働ON'
            : '更新・停止'
          : '更新';
      const approvalId = await recordChatApprovedHistory({
        db,
        ownerId,
        existingApprovalId: verification?.approvalId,
        actionType: 'automation_rule_change',
        actionTitle: `LINE・メール自動配信${stateWord}（チャット承認済み）: ${label}`,
        reason: String(body.reason || 'チャット承認によりLINE・メール自動配信設定を更新・反映しました。'),
        requestedBy: String(body.requestedBy || 'Muse AI'),
        targetLabel: label,
        reviewArtifact: {
          title: label,
          category: 'deliverable',
          content: saved.scenario
            ? `チャネル: ${saved.scenario.channel || '-'}\n稼働状態: ${saved.scenario.automationEnabled ? '稼働中 (ON)' : '停止中 (OFF)'}\n件名: ${saved.scenario.emailSubject || '-'}\n本文: ${saved.scenario.messageBody || saved.scenario.emailBody || '-'}`
            : String(saved.lineTemplate?.name || ''),
        },
        extraPayload: {
          scenarioId: saved.scenario?.id || null,
          automationEnabled: saved.scenario?.automationEnabled ?? null,
          contentHash: descriptor.contentHash,
          ...(verification?.idempotencyKey ? { idempotencyKey: verification.idempotencyKey } : {}),
        },
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'チャット承認 (Muse)',
        summary: `チャット承認により自動配信「${label}」を${stateWord}しました`,
        details: saved.scenario ? `automationEnabled=${String(saved.scenario.automationEnabled)}` : '',
      });

      return res.json({
        success: true,
        scenario: saved.scenario,
        lineTemplate: saved.lineTemplate,
        triggerQueued: saved.triggerQueued,
        status: saved.scenario?.status === 'deleted' ? 'deleted' : 'applied',
        approvalStatus: 'approved',
        approvedVia: 'chat',
        approvalId,
      });
    } catch (err: any) {
      if (err?.isGuardError) {
        return res.status(err.statusCode || 409).json({
          success: false,
          code: err.code,
          requiresReapproval: err.code === 'REAPPROVAL_REQUIRED' || err.code === 'APPROVAL_EXPIRED',
          requiresConfirmation: err.code === 'CONFIRMATION_REQUIRED',
          error: err.message,
        });
      }
      if (ownerId) {
        await recordChatExecutionFailure({
          db,
          ownerId,
          existingApprovalId: verification?.approvalId,
          actionType: 'automation_rule_change',
          actionTitle: `LINE・メール自動配信変更（実行失敗）: ${descriptor.targetLabel}`,
          targetLabel: descriptor.targetLabel,
          requestedBy: String(body.requestedBy || 'Muse AI'),
          errorMessage: err?.message || '自動配信の更新に失敗しました。',
          contentHash: descriptor.contentHash,
          idempotencyKey: verification?.idempotencyKey,
        });
      }
      const code = Number(err?.statusCode) || 500;
      return res.status(code).json({ success: false, error: err?.message || '自動配信の更新に失敗しました。' });
    }
  };

  router.post('/api/muse/automations', requireMuseAuth('write'), handleWriteAutomation);
  router.put('/api/muse/automations/:id', requireMuseAuth('write'), handleWriteAutomation);
  router.patch('/api/muse/automations/:id', requireMuseAuth('write'), handleWriteAutomation);
  router.delete('/api/muse/automations/:id', requireMuseAuth('write'), markDeleteReq(handleWriteAutomation));
  router.post('/api/muse/marketing/scenarios', requireMuseAuth('write'), handleWriteAutomation);
  router.put('/api/muse/marketing/scenarios/:id', requireMuseAuth('write'), handleWriteAutomation);
  router.patch('/api/muse/marketing/scenarios/:id', requireMuseAuth('write'), handleWriteAutomation);
  router.delete('/api/muse/marketing/scenarios/:id', requireMuseAuth('write'), markDeleteReq(handleWriteAutomation));
  router.put('/api/muse/line/auto-reply', requireMuseAuth('write'), (req, res, next) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    req.body = { ...body, lineAutoReply: body.lineAutoReply || body };
    return handleWriteAutomation(req, res, next);
  });

  // 14. Explicit JSON 404 for unknown /api/muse/* routes so they never fall through to SPA HTML
  router.use('/api/muse', (_req, res) => {
    return res.status(404).json({
      success: false,
      error: '指定されたMuse連携APIエンドポイントが見つかりません。',
    });
  });

  return router;
}
