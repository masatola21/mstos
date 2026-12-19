import express from 'express';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ALLOWED_ARTICLE_IMAGE_MIME_TYPES,
  MAX_ARTICLE_IMAGE_BYTES,
  MAX_ARTICLE_IMAGE_SERVER_BYTES,
  OWN_MEDIA_IMAGES_BUCKET,
  parseArticleImageDataUrl,
} from '../src/utils/articleImageUpload.js';
import {
  ASHISTA_BUSINESS_RULES,
  ASHISTA_SENDER_EMAIL,
  EMAIL_ATTACHMENTS_BUCKET,
  addAshistaBlocklistRule,
  batchTriageAshistaEmails,
  createAshistaInquiry,
  deleteAshistaArticle,
  deleteAshistaEmails,
  deleteAshistaOutboxItem,
  getAshistaDeployHookConfig,
  getAshistaEmailBackupSettings,
  getAshistaEmailDetail,
  getAshistaEmailDiagnostics,
  getAshistaInboxSummary,
  getAshistaLineSettings,
  ingestAshistaInboundEmail,
  listAshistaArticles,
  listAshistaBlocklist,
  listAshistaEmails,
  listAshistaInquiries,
  listAshistaOutbox,
  listPublicAshistaArticles,
  markAshistaEmailsReadState,
  processAshistaLineWebhookEvent,
  removeAshistaBlocklistRule,
  replyToAshistaInquiry,
  retryAshistaEmailBackupForward,
  saveAndDeployAshistaRichMenu,
  saveAshistaDeployHookConfig,
  saveAshistaEmailBackupSettings,
  saveAshistaLineAutoReplySettings,
  saveAshistaOutboxDraft,
  sendAshistaBackupForwardTestEmail,
  sendAshistaOutboxItem,
  syncAshistaAppliedRichMenuFromLineIfNeeded,
  syncAshistaInboundFromResend,
  transitionAshistaOutboxStatus,
  triggerAshistaCloudflareDeploy,
  updateAshistaEmail,
  updateAshistaInquiry,
  upsertAshistaArticle,
  verifyLineWebhookSignature,
} from './ashistaService.js';
import {
  downloadResendAttachmentBytes,
  sanitizeAttachmentFilename,
} from './inboundEmailAttachments.js';

export interface AshistaRouterOptions {
  supabase?: SupabaseClient | null;
  requireAuth?: express.RequestHandler;
  resolveSystemOwnerId?: (fallbackOwnerId?: string | null) => Promise<string | null>;
  resolveWorkspaceOwnerIds?: (userId: string) => Promise<string[]>;
  isSafePublicHttpsUrl?: (urlStr: string) => { safe: boolean; reason?: string };
  env?: Record<string, string | undefined>;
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
      if (
        a === 127 ||
        a === 10 ||
        a === 0 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      ) {
        return { safe: false, reason: 'プライベートIPアドレス宛ての送信は拒否されます。' };
      }
    }
    if (
      hostname === '[::1]' ||
      hostname === '::1' ||
      hostname.startsWith('[fc') ||
      hostname.startsWith('[fd') ||
      hostname.startsWith('[fe80')
    ) {
      return { safe: false, reason: 'IPv6ローカルアドレス宛ての送信は拒否されます。' };
    }
    return { safe: true };
  } catch {
    return { safe: false, reason: '無効なURL形式です。' };
  }
}

export function createAshistaWebhookRouter(options: AshistaRouterOptions = {}): express.Router {
  const router = express.Router();
  const env = options.env || process.env;

  const getDb = (): SupabaseClient | null => options.supabase || null;

  const resolveOwnerId = async (): Promise<string | null> => {
    if (options.resolveSystemOwnerId) {
      return options.resolveSystemOwnerId(undefined);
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

  // Dedicated Ashista Official LINE Webhook (@436zbvpf) — mounted BEFORE express.json()
  router.post(
    '/api/ashista/line/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res) => {
      const channelSecret = String(env.ASHISTA_LINE_CHANNEL_SECRET || '').trim();
      const accessToken = String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      const db = getDb();

      if (!channelSecret || !db) {
        return res.status(503).json({
          success: false,
          error: 'アシスタ公式LINE Webhook設定（ASHISTA_LINE_CHANNEL_SECRET / DB）が未完了です。',
        });
      }
      if (!Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'Expected raw application/json request body.' });
      }
      const signature = req.header('x-line-signature') || '';
      if (!signature) {
        return res.status(401).json({ error: 'Missing LINE signature.' });
      }
      if (!verifyLineWebhookSignature(req.body, signature, channelSecret)) {
        return res.status(401).json({ error: 'Invalid LINE signature.' });
      }

      let webhook: { destination?: unknown; events?: unknown[] };
      try {
        webhook = JSON.parse(req.body.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'Invalid JSON body.' });
      }
      if (!Array.isArray(webhook.events)) {
        return res.status(400).json({ error: 'Webhook events array is required.' });
      }

      try {
        const ownerId = await resolveOwnerId();
        const settings = await getAshistaLineSettings(db, ownerId);
        const results = await Promise.all(
          webhook.events.map((event) =>
            processAshistaLineWebhookEvent({
              event,
              settings,
              accessToken,
            }),
          ),
        );
        return res.status(200).json({ success: true, processed: results.length, results });
      } catch (err: any) {
        console.error('[Ashista LINE Webhook] error:', err?.message || err);
        return res.status(500).json({ error: 'アシスタLINE Webhook処理に失敗しました。' });
      }
    },
  );

  return router;
}

export function createAshistaApiRouter(options: AshistaRouterOptions = {}): express.Router {
  const router = express.Router();
  const env = options.env || process.env;
  const safeHttpsChecker = options.isSafePublicHttpsUrl || defaultIsSafePublicHttpsUrl;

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

  const getOwnerIds = async (userId: string): Promise<string[]> => {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return [];
    if (options.resolveWorkspaceOwnerIds) {
      const resolved = await options.resolveWorkspaceOwnerIds(cleanId).catch(() => [cleanId]);
      const uniq = Array.from(new Set([cleanId, ...(Array.isArray(resolved) ? resolved : [])].filter(Boolean)));
      return uniq;
    }
    return [cleanId];
  };

  const requireUserSession: express.RequestHandler = (req, res, next) => {
    if (options.requireAuth) {
      return options.requireAuth(req, res, next);
    }
    const user = (req as any).user;
    if (user?.id) return next();
    return res.status(401).json({ error: 'ログインが必要です。' });
  };

  // -----------------------------------------------------------------------
  // 1. Public Endpoints (used by ashista/ static site & build)
  // -----------------------------------------------------------------------

  router.get('/api/ashista/articles/public', async (_req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const articles = await listPublicAshistaArticles(db);
      return res.json({ success: true, count: articles.length, articles });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/articles/public error:', err);
      return res.status(500).json({ success: false, error: err?.message || '公開記事の取得に失敗しました。' });
    }
  });

  router.post('/api/ashista/inquiries', async (req, res) => {
    const db = getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'DB接続が設定されていません。' });
    }
    try {
      const ownerId = await resolveOwnerId();
      if (!ownerId) {
        return res.status(503).json({ success: false, error: 'システムオーナーを解決できません。' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await createAshistaInquiry({
        db,
        ownerId,
        input: body,
        env,
      });
      return res.status(201).json({
        success: true,
        inquiry: result.inquiry,
        emailStatus: result.emailStatus,
      });
    } catch (err: any) {
      const msg = err?.message || 'お問い合わせの送信に失敗しました。';
      const isValidation = msg.includes('必須') || msg.includes('メールアドレス');
      if (!isValidation) {
        console.error('[Ashista API] POST /api/ashista/inquiries error:', err);
      }
      return res.status(isValidation ? 400 : 500).json({ success: false, error: msg });
    }
  });

  // -----------------------------------------------------------------------
  // 2. OS Admin: Ashista Blog Management (record_type = 'ashista_article')
  // -----------------------------------------------------------------------

  router.get('/api/ashista/articles', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const articles = await listAshistaArticles(db, userId);
      const deployHook = await getAshistaDeployHookConfig(db, userId, env);
      return res.json({
        success: true,
        articles,
        deployHook: {
          configured: deployHook.configured,
          source: deployHook.source,
          hookUrlMasked: deployHook.hookUrlMasked,
          lastDeployAt: deployHook.lastDeployAt,
          lastDeployStatus: deployHook.lastDeployStatus,
        },
      });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/articles error:', err);
      return res.status(500).json({ error: err?.message || 'アシスタ記事一覧の取得に失敗しました。' });
    }
  });

  router.post('/api/ashista/articles', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await upsertAshistaArticle({
        db,
        ownerId: userId,
        input: body,
        isSafeHttpsChecker: safeHttpsChecker,
        env,
        triggerDeployOnPublish: body.triggerDeploy !== false,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const msg = err?.message || '記事の保存に失敗しました。';
      const errStatus = Number(err?.statusCode || 0);
      const isBadRequest = msg.includes('必須') || errStatus === 400 || errStatus === 409;
      if (!isBadRequest) {
        console.error('[Ashista API] POST /api/ashista/articles error:', err);
      }
      const status = errStatus === 409 ? 409 : isBadRequest ? 400 : 500;
      return res.status(status).json({ error: msg, ...(err?.code ? { code: err.code } : {}) });
    }
  });

  router.delete('/api/ashista/articles/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const articleId = String(req.params.id || '').trim();
      if (!articleId) return res.status(400).json({ error: '記事IDが指定されていません。' });
      await deleteAshistaArticle(db, userId, articleId);
      return res.json({ success: true, deletedId: articleId });
    } catch (err: any) {
      console.error('[Ashista API] DELETE /api/ashista/articles/:id error:', err);
      return res.status(500).json({ error: err?.message || '記事の削除に失敗しました。' });
    }
  });

  router.post('/api/ashista/articles/image', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: '画像保存用のSupabase設定が見つかりません。' });
    const userId = String((req as any).user?.id || '');
    if (!userId) return res.status(401).json({ error: 'ログインが必要です。' });

    const parsed = parseArticleImageDataUrl(req.body?.dataUrl, MAX_ARTICLE_IMAGE_SERVER_BYTES);
    if (parsed.ok === false) {
      return res.status(400).json({ error: parsed.error });
    }

    const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, '') || 'anon';
    const storagePath = `${safeUser}/ashista/${randomUUID()}.${parsed.ext}`;
    const fileBuffer = Buffer.from(parsed.bytes);

    try {
      let uploadRes = await db.storage
        .from(OWN_MEDIA_IMAGES_BUCKET)
        .upload(storagePath, fileBuffer, { contentType: parsed.mimeType, upsert: false });

      if (uploadRes.error && /bucket.*not.*found|not found/i.test(uploadRes.error.message || '')) {
        const { error: bucketErr } = await db.storage.createBucket(OWN_MEDIA_IMAGES_BUCKET, {
          public: true,
          fileSizeLimit: MAX_ARTICLE_IMAGE_BYTES,
          allowedMimeTypes: [...ALLOWED_ARTICLE_IMAGE_MIME_TYPES],
        });
        if (!bucketErr || /already exists/i.test(bucketErr.message || '')) {
          uploadRes = await db.storage
            .from(OWN_MEDIA_IMAGES_BUCKET)
            .upload(storagePath, fileBuffer, { contentType: parsed.mimeType, upsert: false });
        }
      }

      if (uploadRes.error) {
        return res.status(500).json({ error: `画像の保存に失敗しました: ${uploadRes.error.message}` });
      }

      const { data: pubData } = db.storage.from(OWN_MEDIA_IMAGES_BUCKET).getPublicUrl(storagePath);
      if (!pubData?.publicUrl) {
        return res.status(500).json({ error: '公開画像URLの生成に失敗しました。' });
      }

      return res.json({
        success: true,
        url: pubData.publicUrl,
        storagePath,
        mimeType: parsed.mimeType,
        size: fileBuffer.length,
      });
    } catch (err: any) {
      console.error('[Ashista API] POST /api/ashista/articles/image error:', err);
      return res.status(500).json({ error: err?.message || '記事画像のアップロードに失敗しました。' });
    }
  });

  router.get('/api/ashista/settings/deploy-hook', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const hook = await getAshistaDeployHookConfig(db, userId, env);
      return res.json({
        success: true,
        configured: hook.configured,
        source: hook.source,
        hookUrlMasked: hook.hookUrlMasked,
        lastDeployAt: hook.lastDeployAt,
        lastDeployStatus: hook.lastDeployStatus,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Deploy Hook設定の取得に失敗しました。' });
    }
  });

  router.put('/api/ashista/settings/deploy-hook', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const deployHookUrl = String(req.body?.deployHookUrl || '').trim();
      const saved = await saveAshistaDeployHookConfig(db, userId, deployHookUrl, safeHttpsChecker);
      return res.json({ success: true, ...saved });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Deploy Hook URLの保存に失敗しました。' });
    }
  });

  router.post('/api/ashista/deploy', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const deploy = await triggerAshistaCloudflareDeploy({
        db,
        ownerId: userId,
        isSafeHttpsChecker: safeHttpsChecker,
        env,
      });
      return res.json({ success: deploy.triggered, ...deploy });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Cloudflare Pagesデプロイ実行に失敗しました。' });
    }
  });

  // -----------------------------------------------------------------------
  // 3. OS Admin: Ashista Official LINE Management (@436zbvpf)
  // -----------------------------------------------------------------------

  router.get('/api/ashista/line/status', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const secretConfigured = Boolean(String(env.ASHISTA_LINE_CHANNEL_SECRET || '').trim());
      const accessToken = String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      const tokenConfigured = Boolean(accessToken);
      let settings = await getAshistaLineSettings(db, ownerIds.length > 0 ? ownerIds : userId);
      if (tokenConfigured) {
        settings = await syncAshistaAppliedRichMenuFromLineIfNeeded({
          db,
          ownerId: userId,
          accessToken,
          settings,
        }).catch(() => settings);
      }

      let botProfile: { userId?: string; displayName?: string; basicId?: string } | null = null;
      if (tokenConfigured) {
        try {
          const resp = await fetch('https://api.line.me/v2/bot/info', {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (resp.ok) {
            botProfile = (await resp.json().catch(() => null)) as any;
          }
        } catch {
          // non-fatal
        }
      }

      return res.json({
        success: true,
        lineId: ASHISTA_BUSINESS_RULES.lineId,
        lineUrl: ASHISTA_BUSINESS_RULES.lineUrl,
        webhookPath: '/api/ashista/line/webhook',
        secretConfigured,
        tokenConfigured,
        connected: secretConfigured && tokenConfigured,
        botProfile,
        settings,
        businessRules: ASHISTA_BUSINESS_RULES,
      });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/line/status error:', err);
      return res.status(500).json({ error: err?.message || 'アシスタLINE設定の取得に失敗しました。' });
    }
  });

  router.put('/api/ashista/line/auto-reply', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const settings = await saveAshistaLineAutoReplySettings(db, userId, {
        greetingEnabled: body.greetingEnabled,
        greetingMessage: body.greetingMessage,
        afterHoursEnabled: body.afterHoursEnabled,
        afterHoursMessage: body.afterHoursMessage,
        keywordRules: body.keywordRules,
      });
      return res.json({ success: true, settings });
    } catch (err: any) {
      console.error('[Ashista API] PUT /api/ashista/line/auto-reply error:', err);
      return res.status(400).json({ error: err?.message || '自動返信ルールの保存に失敗しました。' });
    }
  });

  router.post('/api/ashista/line/rich-menu', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const accessToken = String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      const result = await saveAndDeployAshistaRichMenu({
        db,
        ownerId: userId,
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
        isSafeHttpsChecker: safeHttpsChecker,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'リッチメニュー設定に失敗しました。' });
    }
  });

  // -----------------------------------------------------------------------
  // 4. OS Admin: Ashista Inquiries & Individual Resend Reply
  // -----------------------------------------------------------------------

  router.get('/api/ashista/inquiries', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const inquiries = await listAshistaInquiries(db, ownerIds, { kind, status });
      return res.json({
        success: true,
        inquiries,
        resendConfigured: Boolean(String(env.RESEND_API_KEY || '').trim()),
      });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/inquiries error:', err);
      return res.status(500).json({ error: err?.message || '問い合わせ一覧の取得に失敗しました。' });
    }
  });

  router.patch('/api/ashista/inquiries/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const inquiryId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const inquiry = await updateAshistaInquiry(db, ownerIds, inquiryId, {
        status: body.status,
        memo: body.memo,
      });
      return res.json({ success: true, inquiry });
    } catch (err: any) {
      const msg = err?.message || '問い合わせ更新に失敗しました。';
      return res.status(msg.includes('見つかりません') ? 404 : 400).json({ error: msg });
    }
  });

  router.post('/api/ashista/inquiries/:id/reply', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const inquiryId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await replyToAshistaInquiry({
        db,
        ownerId: userId,
        ownerIds,
        inquiryId,
        subject: String(body.subject || ''),
        body: String(body.body || ''),
        markStatus: body.markStatus,
        env,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const code = Number(err?.statusCode || 0);
      const status = code >= 400 && code < 600 ? code : 400;
      return res.status(status).json({ error: err?.message || 'メール返信に失敗しました。' });
    }
  });

  // -----------------------------------------------------------------------
  // 5. OS Admin: Ashista Dedicated Email Inbox (ashista@mstcorp.info) & Approval Outbox
  // -----------------------------------------------------------------------

  router.get('/api/ashista/inbox/summary', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const summary = await getAshistaInboxSummary(db, ownerIds);
      return res.json({
        success: true,
        ...summary,
        resendConfigured: Boolean(String(env.RESEND_API_KEY || '').trim()),
        webhookSecretConfigured: Boolean(String(env.RESEND_WEBHOOK_SECRET || '').trim()),
        inboundAddress: String(env.ASHISTA_INBOUND_EMAIL || ASHISTA_SENDER_EMAIL).trim(),
      });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/inbox/summary error:', err);
      return res.status(500).json({ error: err?.message || '受信箱サマリの取得に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/diagnostics', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const protocol = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'os.mstcorp.info').split(',')[0].trim();
      const publicBase = String(env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
      const webhookUrl = publicBase ? `${publicBase}/api/email/webhook` : `${protocol}://${host}/api/email/webhook`;
      const diagnostics = await getAshistaEmailDiagnostics({
        db,
        ownerIds,
        webhookUrl,
        env,
        skipDnsLookup: req.query?.skipDns === '1',
      });
      return res.json({ success: true, diagnostics });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/inbox/diagnostics error:', err);
      return res.status(500).json({ error: err?.message || '接続診断の取得に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/sync-resend', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const result = await syncAshistaInboundFromResend({
        db,
        ownerId: userId,
        ownerIds,
        env,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      const code = Number(err?.statusCode || 0);
      const status = code >= 400 && code < 600 ? code : 500;
      return res.status(status).json({ error: err?.message || 'Resendからの受信同期に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/backup-settings', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const settings = await getAshistaEmailBackupSettings(db, ownerIds, env);
      return res.json({ success: true, ...settings });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || '控え転送設定の取得に失敗しました。' });
    }
  });

  const handleSaveBackupSettings: express.RequestHandler = async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const settings = await saveAshistaEmailBackupSettings(db, userId, {
        backupForwardAddress: body.backupForwardAddress,
        backupForwardEnabled: body.backupForwardEnabled,
      });
      return res.json({ success: true, ...settings });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '控え転送設定の保存に失敗しました。' });
    }
  };

  router.put('/api/ashista/inbox/backup-settings', requireUserSession, handleSaveBackupSettings);
  router.post('/api/ashista/inbox/backup-settings', requireUserSession, handleSaveBackupSettings);

  router.post('/api/ashista/inbox/test-backup-forward', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await sendAshistaBackupForwardTestEmail({
        db,
        ownerIds,
        targetAddress: typeof body.backupForwardAddress === 'string' ? body.backupForwardAddress : undefined,
        env,
      });
      return res.json(result);
    } catch (err: any) {
      const code = Number(err?.statusCode || 0);
      const status = code >= 400 && code < 600 ? code : 400;
      return res.status(status).json({ error: err?.message || '控えテストメールの送信に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/emails', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const [messages, backupSettings] = await Promise.all([
        listAshistaEmails(db, ownerIds, { category, status, unreadOnly, q }),
        getAshistaEmailBackupSettings(db, ownerIds, env),
      ]);
      return res.json({
        success: true,
        connectedAddress: String(env.ASHISTA_INBOUND_EMAIL || ASHISTA_SENDER_EMAIL).trim(),
        resendConfigured: Boolean(String(env.RESEND_API_KEY || '').trim()),
        backupForwardAddress: backupSettings.backupForwardAddress,
        backupForwardEnabled: backupSettings.backupForwardEnabled,
        messages,
      });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/inbox/emails error:', err);
      return res.status(500).json({ error: err?.message || '受信メール一覧の取得に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/emails/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const emailId = String(req.params.id || '').trim();
      const markRead = req.query.markRead !== 'false';
      const message = await getAshistaEmailDetail(db, ownerIds, emailId, {
        markRead,
        resendApiKey: String(env.RESEND_API_KEY || '').trim(),
      });
      if (!message) {
        return res.status(404).json({ error: '対象のメールが見つかりません。' });
      }
      return res.json({ success: true, message });
    } catch (err: any) {
      console.error('[Ashista API] GET /api/ashista/inbox/emails/:id error:', err);
      return res.status(500).json({ error: err?.message || 'メール詳細の取得に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/emails/:id/attachments/:attachmentId', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const emailId = String(req.params.id || '').trim();
      const attachmentId = String(req.params.attachmentId || '').trim();
      const message = await getAshistaEmailDetail(db, ownerIds, emailId, {
        markRead: false,
        resendApiKey: String(env.RESEND_API_KEY || '').trim(),
      });
      if (!message) {
        return res.status(404).json({ error: '対象のメールが見つかりません。' });
      }
      const att = (message.attachments || []).find((a) => String(a.id) === attachmentId);
      if (!att) {
        return res.status(404).json({ error: '添付ファイルが見つかりません。' });
      }

      let fileBuf: Buffer | null = null;
      let contentType = att.content_type || 'application/octet-stream';

      if (att.storage_path && (db as any)?.storage) {
        try {
          const dl = await db.storage.from(EMAIL_ATTACHMENTS_BUCKET).download(att.storage_path);
          if (!dl.error && dl.data) {
            fileBuf = Buffer.from(await dl.data.arrayBuffer());
          }
        } catch {
          // try resend fallback
        }
      }

      if (!fileBuf) {
        const dlResend = await downloadResendAttachmentBytes(
          message.providerEmailId,
          att,
          String(env.RESEND_API_KEY || '').trim(),
        );
        if (dlResend) {
          fileBuf = dlResend.buffer;
          contentType = dlResend.contentType || contentType;
        }
      }

      if (!fileBuf) {
        return res.status(404).json({ error: '添付ファイルデータを取得できませんでした。' });
      }

      const safeFilename = sanitizeAttachmentFilename(att.filename, contentType);
      const isInlineSafeImage = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(
        contentType.toLowerCase().split(';')[0].trim(),
      );
      const disposition = req.query.inline === '1' && isInlineSafeImage ? 'inline' : 'attachment';
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', isInlineSafeImage ? contentType : 'application/octet-stream');
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeFilename}"`);
      return res.send(fileBuf);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || '添付ファイルの取得に失敗しました。' });
    }
  });

  router.patch('/api/ashista/inbox/emails/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const emailId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const message = await updateAshistaEmail(db, ownerIds, emailId, {
        category: body.category,
        status: body.status,
        memo: body.memo,
        isRead: typeof body.isRead === 'boolean' ? body.isRead : undefined,
      });
      return res.json({ success: true, message });
    } catch (err: any) {
      const msg = err?.message || '受信メールの更新に失敗しました。';
      return res.status(msg.includes('見つかりません') ? 404 : 400).json({ error: msg });
    }
  });

  router.post('/api/ashista/inbox/emails/read-state', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const isRead = Boolean(req.body?.isRead);
      const result = await markAshistaEmailsReadState(db, ownerIds, ids, isRead);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '既読状態の更新に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/emails/batch-triage', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const result = await batchTriageAshistaEmails(db, ownerIds, ids, {
        category: req.body?.category,
        status: req.body?.status,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '一括振り分けに失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/emails/delete', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const result = await deleteAshistaEmails(db, ownerIds, ids);
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'メール削除に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/emails/:id/retry-backup', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const emailId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await retryAshistaEmailBackupForward({
        db,
        ownerId: userId,
        ownerIds,
        emailId,
        backupForwardAddress: typeof body.backupForwardAddress === 'string' ? body.backupForwardAddress : undefined,
        env,
      });
      if (!result.success) {
        return res.status(500).json({
          error: result.error || '控え転送の再送に失敗しました。',
          message: result.message,
        });
      }
      return res.json({
        success: true,
        resendMessageId: result.resendMessageId,
        message: result.message,
      });
    } catch (err: any) {
      const code = Number(err?.statusCode || 0);
      const status = code >= 400 && code < 600 ? code : 400;
      return res.status(status).json({ error: err?.message || '控え転送の再送に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/simulate-inbound', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const fromEmail = String(body.fromEmail || 'care-test@example.jp').trim();
      const subject = String(body.subject || '【テスト受信】大垣市での買い物代行のご相談').trim();
      const textBody = String(
        body.textBody ||
          'お世話になります。週1回の買い物付き添いと通院サポートについて料金と空き状況を教えてください。',
      ).trim();
      const resIngest = await ingestAshistaInboundEmail({
        db,
        ownerId: userId,
        ownerIds,
        providerEmailId: `sim-ashista-${Date.now()}-${randomUUID().slice(0, 6)}`,
        fromEmail,
        toEmails: [ASHISTA_SENDER_EMAIL],
        subject,
        textBody,
        htmlBody: '',
        receivedAt: new Date().toISOString(),
        resendApiKey: String(env.RESEND_API_KEY || '').trim(),
        env,
      });
      return res.status(201).json({ success: true, ...resIngest });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '受信シミュレーションに失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/blocklist', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const rules = await listAshistaBlocklist(db, ownerIds);
      return res.json({ success: true, rules });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || '拒否リスト取得に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/blocklist', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rule = await addAshistaBlocklistRule(db, userId, {
        pattern: String(body.pattern || ''),
        matchType: body.matchType === 'domain' ? 'domain' : 'exact',
        reason: typeof body.reason === 'string' ? body.reason : '',
      });
      return res.status(201).json({ success: true, rule });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '拒否ルール追加に失敗しました。' });
    }
  });

  router.delete('/api/ashista/inbox/blocklist/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const ruleId = String(req.params.id || '').trim();
      await removeAshistaBlocklistRule(db, ownerIds, ruleId);
      return res.json({ success: true, deletedId: ruleId });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '拒否ルール削除に失敗しました。' });
    }
  });

  router.get('/api/ashista/inbox/outbox', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const items = await listAshistaOutbox(db, ownerIds, { status });
      return res.json({
        success: true,
        items,
        resendConfigured: Boolean(String(env.RESEND_API_KEY || '').trim()),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || '送信管理一覧の取得に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/outbox', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const item = await saveAshistaOutboxDraft({
        db,
        primaryOwnerId: userId,
        ownerIds,
        input: {
          id: typeof body.id === 'string' ? body.id : undefined,
          targetType: body.targetType,
          sourceEmailId: body.sourceEmailId ?? null,
          sourceInquiryId: body.sourceInquiryId ?? null,
          recipientName: body.recipientName,
          toEmail: String(body.toEmail || ''),
          subject: String(body.subject || ''),
          bodyText: String(body.bodyText ?? body.body ?? ''),
          category: body.category,
          status: body.status === 'awaiting_approval' ? 'awaiting_approval' : 'draft',
          approvalNote: body.approvalNote,
        },
      });
      return res.status(body.id ? 200 : 201).json({ success: true, item });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '下書きの保存に失敗しました。' });
    }
  });

  router.patch('/api/ashista/inbox/outbox/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const actorEmail = String((req as any).user?.email || userId);
      const outboxId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const item = await transitionAshistaOutboxStatus({
        db,
        ownerIds,
        outboxId,
        action: body.action,
        actorEmail,
        approvalNote: body.approvalNote,
      });
      return res.json({ success: true, item });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '承認ステータスの更新に失敗しました。' });
    }
  });

  router.post('/api/ashista/inbox/outbox/:id/send', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const actorEmail = String((req as any).user?.email || userId);
      const outboxId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await sendAshistaOutboxItem({
        db,
        ownerIds,
        outboxId,
        approveAndSend: Boolean(body.approveAndSend),
        actorEmail,
        markSourceStatus: body.markSourceStatus,
        env,
      });
      return res.json({ success: true, item: result.outboxItem, ...result });
    } catch (err: any) {
      const code = Number(err?.statusCode || 0);
      const status = code >= 400 && code < 600 ? code : 400;
      return res.status(status).json({ error: err?.message || 'メール送信に失敗しました。' });
    }
  });

  router.delete('/api/ashista/inbox/outbox/:id', requireUserSession, async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ error: 'DB接続が設定されていません。' });
    try {
      const userId = String((req as any).user?.id || '');
      const ownerIds = await getOwnerIds(userId);
      const outboxId = String(req.params.id || '').trim();
      await deleteAshistaOutboxItem(db, ownerIds, outboxId);
      return res.json({ success: true, deletedId: outboxId });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || '送信予定の削除に失敗しました。' });
    }
  });

  // Explicit JSON 404 for unknown /api/ashista/* routes
  router.use('/api/ashista', (_req, res) => {
    return res.status(404).json({
      success: false,
      error: '指定されたアシスタ大垣APIエンドポイントが見つかりません。',
    });
  });

  return router;
}
