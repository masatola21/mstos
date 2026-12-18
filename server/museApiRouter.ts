import express from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildReadableArticleSlug } from '../src/utils/articleSlug.js';
import { syncArticleKeywordsPayload, splitKeywordList } from '../src/utils/articleSeoPolicy.js';
import { resolveArticleRelatedServicePayload } from '../src/utils/articleRelatedService.js';
import { parseVideoEmbed } from '../src/utils/mediaVideoEmbed.js';
import {
  ASHISTA_ARTICLE_CATEGORIES,
  ASHISTA_ARTICLE_RECORD_TYPE,
  ASHISTA_BUSINESS_RULES,
  ASHISTA_SITE_URL,
  getAshistaLineSettings,
  listAshistaArticles,
  listAshistaInquiries,
  saveAndDeployAshistaRichMenu,
  saveAshistaLineAutoReplySettings,
  upsertAshistaArticle,
} from './ashistaService.js';

export type MuseActionType =
  | 'article_publish'
  | 'ashista_article_publish'
  | 'knowledge_create'
  | 'knowledge_update'
  | 'task_upsert'
  | 'automation_rule_change';

export interface MuseApiRouterOptions {
  supabase?: SupabaseClient | null;
  requireAuth?: express.RequestHandler;
  resolveSystemOwnerId?: (fallbackOwnerId?: string | null) => Promise<string | null>;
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
        { method: 'GET', path: '/api/muse/summary', description: '事業KPI・商品・記事・タスク・承認待ちサマリー取得（読み取り用キー）' },
        { method: 'GET', path: '/api/muse/knowledge', description: '社内ナレッジ一覧取得（読み取り用キー）' },
        { method: 'GET', path: '/api/knowledge', description: '社内ナレッジ一覧取得（互換URL）' },
        { method: 'GET', path: '/api/muse/knowledge/:id', description: '社内ナレッジ詳細取得（読み取り用キー）' },
        { method: 'GET', path: '/api/knowledge/:id', description: '社内ナレッジ詳細取得（互換URL）' },
        { method: 'POST', path: '/api/muse/knowledge', description: '社内ナレッジ下書き作成（書き込み用キー・承認待ち）' },
        { method: 'POST', path: '/api/muse/knowledge/drafts', description: '社内ナレッジ下書き作成（書き込み用キー・承認待ち）' },
        { method: 'POST', path: '/api/knowledge', description: '社内ナレッジ下書き作成（互換URL・承認待ち）' },
        { method: 'POST', path: '/api/knowledge/drafts', description: '社内ナレッジ下書き作成（互換URL・承認待ち）' },
        { method: 'PUT', path: '/api/muse/knowledge/:id', description: '社内ナレッジ更新案を作成（承認待ち）' },
        { method: 'PATCH', path: '/api/muse/knowledge/:id', description: '社内ナレッジ更新案を作成（承認待ち）' },
        { method: 'PUT', path: '/api/knowledge/:id', description: '社内ナレッジ更新案を作成（互換URL・承認待ち）' },
        { method: 'PATCH', path: '/api/knowledge/:id', description: '社内ナレッジ更新案を作成（互換URL・承認待ち）' },
        { method: 'POST', path: '/api/muse/drafts/article', description: '公式HP記事の下書き作成＆公開承認リクエスト起票（書き込み用キー）' },
        { method: 'GET', path: '/api/muse/articles', description: '登録済み記事一覧（下書き・公開）の取得（読み取り用キー）' },
        { method: 'GET', path: '/api/muse/ashista/summary', description: 'アシスタ大垣の事業ルール・ブログ・LINE・問い合わせサマリー取得（読み取り用キー）' },
        { method: 'GET', path: '/api/muse/ashista/articles', description: 'アシスタブログ記事一覧の取得（読み取り用キー）' },
        { method: 'POST', path: '/api/muse/ashista/drafts/article', description: 'アシスタブログ下書き作成＆公開承認リクエスト起票（書き込み用キー）' },
        { method: 'GET', path: '/api/muse/ashista/line', description: 'アシスタ公式LINE（@436zbvpf）のリッチメニュー・自動返信ルール取得（読み取り用キー）' },
        { method: 'PUT', path: '/api/muse/ashista/line/auto-reply', description: 'アシスタ公式LINEの挨拶・時間外・キーワード自動返信ルール更新（書き込み用キー）' },
        { method: 'POST', path: '/api/muse/ashista/line/rich-menu', description: 'アシスタ公式LINEの4枠リッチメニュー更新・反映（書き込み用キー）' },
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
      const keyScope = ((req as any).museKeyScope || 'legacy') as MuseKeyScope;
      const { data: prefRow } = await db
        .from('mst_ai_user_preferences')
        .select('ai_model_settings')
        .eq('user_id', ownerId)
        .maybeSingle();
      const knowledgeAutoApprove = Boolean((prefRow?.ai_model_settings as Record<string, unknown> | null)?.knowledgeAutoApprove);
      const autoApply =
        body.requireApproval !== true &&
        (knowledgeAutoApprove || (keyScope !== 'write' && body.autoApply === true));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (autoApply) {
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
        await appendActivityLog(db, ownerId, {
          actionType: 'task_updated',
          actor: 'Muse API',
          summary: knowledgeAutoApprove
            ? `Muse連携（自動承認設定）によりナレッジ「${title}」を登録しました`
            : `Muse連携によりナレッジ「${title}」を登録しました`,
        });
        return res.status(201).json({
          success: true,
          knowledgeId,
          status: 'applied',
          autoApproved: knowledgeAutoApprove,
        });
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
  router.post('/api/muse/knowledge', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.post('/api/muse/knowledge/drafts', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.put('/api/muse/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.patch('/api/muse/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  // Compatibility aliases for clients configured against the earlier /api/knowledge base path.
  router.post('/api/knowledge', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.post('/api/knowledge/drafts', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.put('/api/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);
  router.patch('/api/knowledge/:id', requireMuseAuth('write'), handleKnowledgeSubmission);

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

      // Immediate publish only when explicitly requested AND not using a write-scoped key (write key requires draft -> approve -> execute)
      const keyScope = ((req as any).museKeyScope || 'legacy') as MuseKeyScope;
      if (keyScope !== 'write' && (body.autoPublish === true || body.publishNow === true)) {
        const published = await publishArticleRecord({
          db,
          ownerId,
          articleId,
          triggerDeploy: true,
        });
        await appendActivityLog(db, ownerId, {
          actionType: 'task_updated',
          actor: 'Muse API',
          summary: `Muse連携により記事「${title}」を即時公開しました`,
          details: published.publishedUrl,
        });
        return res.status(201).json({
          success: true,
          id: articleId,
          articleId,
          status: '公開',
          publishStatus: '公開',
          approvalStatus: 'approved',
          slug: published.slug,
          publishedUrl: published.publishedUrl,
          deployTriggered: published.deployTriggered,
        });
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
      const museDraftArticles: any[] = [];
      for (const art of museArticlesRes.data || []) {
        articleMap.set(String(art.id), art);
        if (art.payload?.source === 'muse') {
          museDraftArticles.push({
            id: String(art.id),
            title: String(art.title || ''),
            status: isPublishedStatus(art.status, art.payload?.publishStatus) ? '公開' : '下書き',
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
          const approvalStatus = String(row.status || payload.status || 'pending');
          const needsPublishRetry = actionType === 'article_publish' && approvalStatus === 'approved' && linkedArticle && !articleIsPublished;
          return {
            id: String(row.id),
            status: needsPublishRetry ? 'failed' : approvalStatus,
            executionIssue: needsPublishRetry ? '承認記録はありますが、記事の公開が完了していません。公開を再試行してください。' : '',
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
        });

      // Synthesize virtual entries for any Muse draft articles that don't have an approval item yet
      const coveredArticleIds = new Set(
        museApprovals.map((a) => a.articleId).filter((id): id is string => Boolean(id)),
      );
      for (const art of museDraftArticles) {
        if (art.status === '下書き' && !coveredArticleIds.has(art.id)) {
          museApprovals.unshift({
            id: `article-draft:${art.id}`,
            status: 'pending',
            executionIssue: '',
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
            slug: ap.slug,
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
      }

      const nextApprovalPayload = {
        ...payload,
        ...resultExtra,
        status: 'approved',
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
                  message: '成功（保存済みキー認証OK・承認フロー利用可能）',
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

      const articleId = String(body.id || `ashista-muse-${Date.now()}-${randomUUID().slice(0, 6)}`).trim();
      const result = await upsertAshistaArticle({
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
          status: '下書き',
        },
        isSafeHttpsChecker: safeHttpsChecker,
        env,
        triggerDeployOnPublish: false,
      });

      const approvalId = `muse-appr-ashista-${Date.now()}-${randomUUID().slice(0, 6)}`;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const approvalPayload = {
        id: approvalId,
        source: 'muse',
        brand: 'ashista',
        actionType: 'ashista_article_publish' as MuseActionType,
        articleId: result.article.id,
        taskTitle: `アシスタブログ下書き: ${result.article.title}`,
        actionTitle: `アシスタブログ公開承認: ${result.article.title}`,
        reason: String(body.reason || 'Museからアシスタ大垣ブログ記事の下書きが作成されました。承認すると公開＆Cloudflareビルドが実行されます。'),
        status: 'pending',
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
          status: 'pending',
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
        approvalStatus: 'pending',
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'アシスタ記事下書きの作成に失敗しました。' });
    }
  }

  router.post('/api/muse/ashista/drafts/article', requireMuseAuth('write'), handleCreateAshistaArticleDraft);
  router.post('/api/muse/ashista/articles', requireMuseAuth('write'), handleCreateAshistaArticleDraft);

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
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

      const settings = await saveAshistaLineAutoReplySettings(db, ownerId, {
        greetingEnabled: body.greetingEnabled,
        greetingMessage: body.greetingMessage,
        afterHoursEnabled: body.afterHoursEnabled,
        afterHoursMessage: body.afterHoursMessage,
        keywordRules: body.keywordRules,
      });
      await appendActivityLog(db, ownerId, {
        actionType: 'task_updated',
        actor: 'Muse API',
        summary: 'Muse連携によりアシスタ公式LINE自動返信ルールを更新しました',
      });
      return res.json({ success: true, settings });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'アシスタLINE自動返信の更新に失敗しました。' });
    }
  });

  router.post('/api/muse/ashista/line/rich-menu', requireMuseAuth('write'), async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const requestedOwnerId =
        typeof body.ownerId === 'string'
          ? body.ownerId
          : (req as any).museResolvedOwnerId || undefined;
      const ownerId = await resolveOwnerId(requestedOwnerId);
      if (!ownerId) return res.status(404).json({ success: false, error: '対象オーナーが見つかりません。' });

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
      return res.json({ success: true, ...result });
    } catch (err: any) {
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

  // 14. Explicit JSON 404 for unknown /api/muse/* routes so they never fall through to SPA HTML
  router.use('/api/muse', (_req, res) => {
    return res.status(404).json({
      success: false,
      error: '指定されたMuse連携APIエンドポイントが見つかりません。',
    });
  });

  return router;
}
