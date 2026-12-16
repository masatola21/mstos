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
  createAshistaInquiry,
  deleteAshistaArticle,
  getAshistaDeployHookConfig,
  getAshistaLineSettings,
  listAshistaArticles,
  listAshistaInquiries,
  listPublicAshistaArticles,
  processAshistaLineWebhookEvent,
  replyToAshistaInquiry,
  saveAndDeployAshistaRichMenu,
  saveAshistaDeployHookConfig,
  saveAshistaLineAutoReplySettings,
  triggerAshistaCloudflareDeploy,
  updateAshistaInquiry,
  upsertAshistaArticle,
  verifyLineWebhookSignature,
} from './ashistaService.js';

export interface AshistaRouterOptions {
  supabase?: SupabaseClient | null;
  requireAuth?: express.RequestHandler;
  resolveSystemOwnerId?: (fallbackOwnerId?: string | null) => Promise<string | null>;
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
      const isBadRequest = msg.includes('必須');
      if (!isBadRequest) {
        console.error('[Ashista API] POST /api/ashista/articles error:', err);
      }
      return res.status(isBadRequest ? 400 : 500).json({ error: msg });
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
      const secretConfigured = Boolean(String(env.ASHISTA_LINE_CHANNEL_SECRET || '').trim());
      const tokenConfigured = Boolean(String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN || '').trim());
      const settings = await getAshistaLineSettings(db, userId);

      let botProfile: { userId?: string; displayName?: string; basicId?: string } | null = null;
      if (tokenConfigured) {
        try {
          const resp = await fetch('https://api.line.me/v2/bot/info', {
            headers: { Authorization: `Bearer ${String(env.ASHISTA_LINE_CHANNEL_ACCESS_TOKEN).trim()}` },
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
      const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const inquiries = await listAshistaInquiries(db, userId, { kind, status });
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
      const inquiryId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const inquiry = await updateAshistaInquiry(db, userId, inquiryId, {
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
      const inquiryId = String(req.params.id || '').trim();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await replyToAshistaInquiry({
        db,
        ownerId: userId,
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

  // Explicit JSON 404 for unknown /api/ashista/* routes
  router.use('/api/ashista', (_req, res) => {
    return res.status(404).json({
      success: false,
      error: '指定されたアシスタ大垣APIエンドポイントが見つかりません。',
    });
  });

  return router;
}
