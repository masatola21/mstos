import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import { createAshistaApiRouter, createAshistaWebhookRouter } from '../server/ashistaRouter';
import {
  ASHISTA_ARTICLE_RECORD_TYPE,
  extractForwardedHeaderAddresses,
  getAshistaEmailBackupSettings,
  ingestAshistaInboundEmail,
  isAshistaAfterHoursJst,
  isAshistaInboundAddress,
  isAshistaInboundPayload,
  isAshistaMstInboxRow,
  processAshistaLineWebhookEvent,
  purgeAshistaEmailsFromMstInbox,
  shouldForwardAshistaInboundEmail,
  verifyLineWebhookSignature,
} from '../server/ashistaService';
import { ensureLeadFromInboundEmail } from '../server/funnelOrchestration';
import { prepareAshistaEmailPayload } from '../src/utils/ashistaEmailSignature';
import { createMuseApiRouter } from '../server/museApiRouter';

function createInMemorySupabase(initial: Record<string, any[]>) {
  const tables: Record<string, any[]> = {};
  for (const [k, v] of Object.entries(initial)) {
    tables[k] = v.map((row) => structuredClone(row));
  }

  class QueryBuilder {
    private table: string;
    private filters: Array<(row: any) => boolean> = [];
    private orderCol: string | null = null;
    private orderAsc = true;
    private limitNum: number | null = null;
    private headOnly = false;
    private wantCount = false;
    private pendingOp: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    private insertRows: any[] = [];
    private upsertRows: any[] = [];
    private updatePatch: Record<string, any> | null = null;

    constructor(table: string) {
      this.table = table;
      if (!tables[table]) tables[table] = [];
    }

    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      this.wantCount = Boolean(opts?.count);
      this.headOnly = Boolean(opts?.head);
      return this;
    }

    eq(col: string, val: any) {
      this.filters.push((row) => row?.[col] === val);
      return this;
    }

    in(col: string, vals: any[]) {
      const set = new Set(Array.isArray(vals) ? vals : []);
      this.filters.push((row) => set.has(row?.[col]));
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderCol = col;
      this.orderAsc = opts?.ascending !== false;
      return this;
    }

    limit(n: number) {
      this.limitNum = n;
      return this;
    }

    insert(rows: any | any[]) {
      this.pendingOp = 'insert';
      this.insertRows = Array.isArray(rows) ? rows : [rows];
      return this;
    }

    upsert(rows: any | any[], _opts?: { onConflict?: string }) {
      this.pendingOp = 'upsert';
      this.upsertRows = Array.isArray(rows) ? rows : [rows];
      return this;
    }

    update(patch: Record<string, any>) {
      this.pendingOp = 'update';
      this.updatePatch = patch;
      return this;
    }

    delete() {
      this.pendingOp = 'delete';
      return this;
    }

    private execute() {
      const list = tables[this.table] || [];
      const nowIso = new Date().toISOString();

      if (this.pendingOp === 'insert') {
        const inserted: any[] = [];
        for (const row of this.insertRows) {
          const cloned = {
            id: row.id || randomUUID(),
            created_at: row.created_at || nowIso,
            updated_at: row.updated_at || nowIso,
            ...structuredClone(row),
          };
          list.push(cloned);
          inserted.push(structuredClone(cloned));
        }
        return { data: inserted, error: null };
      }

      if (this.pendingOp === 'upsert') {
        const saved: any[] = [];
        for (const row of this.upsertRows) {
          const idx = list.findIndex((r) => {
            if (row.owner_id && r.owner_id === row.owner_id) {
              return row.id ? r.id === row.id : true;
            }
            return row.id !== undefined && r.id === row.id && r.user_id === row.user_id;
          });
          const cloned = structuredClone(row);
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...cloned };
            saved.push(structuredClone(list[idx]));
          } else {
            const nextRow = {
              id: cloned.id || randomUUID(),
              created_at: cloned.created_at || nowIso,
              updated_at: cloned.updated_at || nowIso,
              ...cloned,
            };
            list.push(nextRow);
            saved.push(structuredClone(nextRow));
          }
        }
        return { data: saved, error: null };
      }

      if (this.pendingOp === 'update') {
        const updated: any[] = [];
        for (let i = 0; i < list.length; i += 1) {
          if (this.filters.every((fn) => fn(list[i]))) {
            list[i] = { ...list[i], ...structuredClone(this.updatePatch) };
            updated.push(structuredClone(list[i]));
          }
        }
        return { data: updated, error: null };
      }

      if (this.pendingOp === 'delete') {
        tables[this.table] = list.filter((row) => !this.filters.every((fn) => fn(row)));
        return { data: null, error: null };
      }

      let matched = list.filter((row) => this.filters.every((fn) => fn(row)));
      const totalCount = matched.length;
      if (this.orderCol) {
        const col = this.orderCol;
        const dir = this.orderAsc ? 1 : -1;
        matched = [...matched].sort((a, b) =>
          String(a?.[col] ?? '') < String(b?.[col] ?? '')
            ? -1 * dir
            : String(a?.[col] ?? '') > String(b?.[col] ?? '')
              ? 1 * dir
              : 0,
        );
      }
      if (this.limitNum !== null) {
        matched = matched.slice(0, this.limitNum);
      }
      if (this.headOnly) {
        return { data: null, count: this.wantCount ? totalCount : null, error: null };
      }
      return {
        data: matched.map((r) => structuredClone(r)),
        count: this.wantCount ? totalCount : null,
        error: null,
      };
    }

    single() {
      const res = this.execute();
      const first = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
      return Promise.resolve({
        data: first,
        error: first ? res.error : { message: 'Row not found' },
      });
    }

    maybeSingle() {
      const res = this.execute();
      return Promise.resolve({
        data: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null,
        error: res.error,
      });
    }

    then<TResult1 = any, TResult2 = never>(
      onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  return {
    tables,
    from(table: string) {
      return new QueryBuilder(table);
    },
  } as any;
}

async function withTestApp(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

describe('Ashista Ogaki OS Router, Webhook, Inquiries & Strict Isolation', () => {
  const OWNER_ID = '22222222-2222-2222-2222-222222222222';
  const LINE_SECRET = 'ashista-test-line-secret-xyz';
  const LINE_TOKEN = 'ashista-test-line-token-abc';

  it('keeps Ashista articles isolated from MST articles, guards SSRF on deploy hooks, and triggers deploy on publish', async () => {
    const db = createInMemorySupabase({
      mst_ai_acquisition_records: [
        {
          user_id: OWNER_ID,
          id: 'mst-article-existing',
          record_type: 'article',
          title: 'MST本体記事',
          status: '公開',
          payload: { slug: 'mst-core-article', publishStatus: '公開' },
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
        {
          user_id: OWNER_ID,
          id: 'ashista-draft-1',
          record_type: ASHISTA_ARTICLE_RECORD_TYPE,
          title: '下書きのアシスタ記事',
          status: '下書き',
          payload: { slug: 'ashista-draft-slug', publishStatus: '下書き', bodyHtml: '<p>下書き本文</p>' },
          created_at: '2026-12-02T00:00:00Z',
          updated_at: '2026-12-02T00:00:00Z',
        },
      ],
      contacts: [],
      leads: [],
      deals: [],
      line_inbox_messages: [],
    });

    const fetchedCalls: Array<{ url: string; method: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      fetchedCalls.push({ url, method: init?.method || 'GET' });
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          // Public endpoint must return ONLY published ashista_article (never MST article or ashista draft)
          const pubRes1 = await fetch(`${baseUrl}/api/ashista/articles/public`);
          assert.equal(pubRes1.status, 200);
          const pubJson1: any = await pubRes1.json();
          assert.equal(pubJson1.count, 0);

          // SSRF protection blocks localhost & metadata IP
          const ssrfLocal = await fetch(`${baseUrl}/api/ashista/settings/deploy-hook`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deployHookUrl: 'http://localhost:3000/hook' }),
          });
          assert.equal(ssrfLocal.status, 400);

          const ssrfMeta = await fetch(`${baseUrl}/api/ashista/settings/deploy-hook`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deployHookUrl: 'https://169.254.169.254/latest/meta-data' }),
          });
          assert.equal(ssrfMeta.status, 400);

          // Save valid Cloudflare Deploy Hook URL
          const saveHookRes = await fetch(`${baseUrl}/api/ashista/settings/deploy-hook`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              deployHookUrl: 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/test-hook-id',
            }),
          });
          assert.equal(saveHookRes.status, 200);

          // Publish an Ashista article -> triggers Cloudflare Deploy Hook
          const createRes = await fetch(`${baseUrl}/api/ashista/articles`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: '大垣市の買い物代行事例',
              slug: 'ogaki-shopping-support',
              category: '利用事例・活用法',
              keywords: ['大垣市 買い物代行', '高齢者 生活支援'],
              description: '大垣市での買い物同行・代行事例',
              bodyHtml: '<h2>サービス内容</h2><p>ご自宅から一緒に買い物へ行きました。</p>',
              videoUrl: 'https://www.youtube.com/watch?v=O6_rBdGgPEw',
              status: '公開',
            }),
          });
          assert.equal(createRes.status, 200);
          const createJson: any = await createRes.json();
          assert.equal(createJson.article.status, '公開');
          assert.equal(createJson.article.slug, 'ogaki-shopping-support');
          assert.equal(createJson.deploy.triggered, true);
          assert.ok(
            fetchedCalls.some(
              (c) => c.url === 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/test-hook-id' && c.method === 'POST',
            ),
          );

          // Public endpoint now returns only the published ashista article
          const pubRes2 = await fetch(`${baseUrl}/api/ashista/articles/public`);
          const pubJson2: any = await pubRes2.json();
          assert.equal(pubJson2.count, 1);
          assert.equal(pubJson2.articles[0].slug, 'ogaki-shopping-support');

          // MST core tables remain untouched
          assert.equal(db.tables.contacts.length, 0);
          assert.equal(db.tables.leads.length, 0);
          assert.equal(db.tables.deals.length, 0);
          assert.equal(db.tables.line_inbox_messages.length, 0);
          const mstCore = db.tables.mst_ai_acquisition_records.filter((r: any) => r.record_type === 'article');
          assert.equal(mstCore.length, 1);
          assert.equal(mstCore[0].id, 'mst-article-existing');
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('evaluates JST after-hours/holidays accurately, verifies LINE HMAC webhook, and processes follow/keyword/after-hours replies', async () => {
    // 2026-12-16 10:00 JST (Wed) -> business hours
    assert.equal(isAshistaAfterHoursJst(new Date('2026-12-16T01:00:00Z')).isAfterHours, false);
    // 2026-12-16 18:30 JST (Wed) -> after_hours
    const evening = isAshistaAfterHoursJst(new Date('2026-12-16T09:30:00Z'));
    assert.equal(evening.isAfterHours, true);
    assert.equal(evening.reason, 'after_hours');
    // 2026-12-19 11:00 JST (Sat) -> weekend
    const saturday = isAshistaAfterHoursJst(new Date('2026-12-19T02:00:00Z'));
    assert.equal(saturday.isAfterHours, true);
    assert.equal(saturday.reason, 'weekend');
    // 2026-01-01 11:00 JST (Thu, 元日) -> holiday
    const newYear = isAshistaAfterHoursJst(new Date('2026-01-01T02:00:00Z'));
    assert.equal(newYear.isAfterHours, true);
    assert.equal(newYear.reason, 'holiday');

    // Direct webhook signature helper check
    const sampleBuf = Buffer.from('{"events":[]}', 'utf8');
    const validSig = createHmac('sha256', LINE_SECRET).update(sampleBuf).digest('base64');
    assert.equal(verifyLineWebhookSignature(sampleBuf, validSig, LINE_SECRET), true);
    assert.equal(verifyLineWebhookSignature(sampleBuf, 'invalid-sig', LINE_SECRET), false);

    const db = createInMemorySupabase({
      ashista_line_settings: [],
      line_inbox_messages: [],
      contacts: [],
    });

    const lineCalls: Array<{ url: string; body: any }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      lineCalls.push({ url, body: parsedBody });
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      const webhookRouter = createAshistaWebhookRouter({
        supabase: db,
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          ASHISTA_LINE_CHANNEL_SECRET: LINE_SECRET,
          ASHISTA_LINE_CHANNEL_ACCESS_TOKEN: LINE_TOKEN,
        },
      });

      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          ASHISTA_LINE_CHANNEL_SECRET: LINE_SECRET,
          ASHISTA_LINE_CHANNEL_ACCESS_TOKEN: LINE_TOKEN,
        },
      });

      await withTestApp(
        (app) => {
          // IMPORTANT: mount webhook BEFORE express.json(), matching server.ts
          app.use(webhookRouter);
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          const payloadStr = JSON.stringify({
            events: [
              { type: 'follow', replyToken: 'reply-token-follow-1', source: { userId: 'U123' } },
              { type: 'message', replyToken: 'reply-token-kw-1', message: { type: 'text', text: '料金を教えてください' } },
            ],
          });

          // Invalid signature -> 401
          const badSigRes = await fetch(`${baseUrl}/api/ashista/line/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-line-signature': 'bad-signature' },
            body: payloadStr,
          });
          assert.equal(badSigRes.status, 401);

          // Valid signature -> 200 & replies to follow + keyword
          const goodSig = createHmac('sha256', LINE_SECRET).update(Buffer.from(payloadStr, 'utf8')).digest('base64');
          const goodRes = await fetch(`${baseUrl}/api/ashista/line/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-line-signature': goodSig },
            body: payloadStr,
          });
          assert.equal(goodRes.status, 200);
          const goodJson: any = await goodRes.json();
          assert.equal(goodJson.processed, 2);
          assert.equal(goodJson.results[0].action, 'greeting');
          assert.equal(goodJson.results[0].replied, true);
          assert.equal(goodJson.results[1].action, 'keyword');
          assert.equal(goodJson.results[1].replied, true);
          assert.equal(lineCalls.length, 2);

          // Test after-hours vs business hours deterministic event handling
          const statusRes = await fetch(`${baseUrl}/api/ashista/line/status`);
          const statusJson: any = await statusRes.json();
          assert.equal(statusJson.connected, true);

          const afterHoursResult = await processAshistaLineWebhookEvent({
            event: { type: 'message', replyToken: 'reply-after-1', message: { type: 'text', text: '来週お願いしたいのですが' } },
            settings: statusJson.settings,
            accessToken: LINE_TOKEN,
            now: new Date('2026-12-19T02:00:00Z'), // Sat 11:00 JST
          });
          assert.equal(afterHoursResult.action, 'after_hours');
          assert.equal(afterHoursResult.replied, true);

          const businessHoursResult = await processAshistaLineWebhookEvent({
            event: { type: 'message', replyToken: 'reply-biz-1', message: { type: 'text', text: '来週お願いしたいのですが' } },
            settings: statusJson.settings,
            accessToken: LINE_TOKEN,
            now: new Date('2026-12-16T01:00:00Z'), // Wed 10:00 JST
          });
          assert.equal(businessHoursResult.action, 'ignored');
          assert.equal(businessHoursResult.replied, false);

          // Rejects invalid rich menu action count (<4 slots)
          const badRichMenu = await fetch(`${baseUrl}/api/ashista/line/rich-menu`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: 'テストメニュー',
              chatBarText: 'メニュー',
              actions: [{ type: 'message', label: '1枠だけ', value: 'hi' }],
              deployToLineApi: false,
            }),
          });
          assert.equal(badRichMenu.status, 400);

          // Verify zero writes to MST core tables
          assert.equal(db.tables.line_inbox_messages.length, 0);
          assert.equal(db.tables.contacts.length, 0);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('persists Ashista inquiries, sends Resend auto-reply/admin alert/manual reply without touching MST CRM', async () => {
    const db = createInMemorySupabase({
      ashista_inquiries: [],
      contacts: [],
      leads: [],
      deals: [],
    });

    const sentEmails: any[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      if (url === 'https://api.resend.com/emails') {
        const body = JSON.parse(String(init?.body || '{}'));
        sentEmails.push(body);
        return new Response(JSON.stringify({ id: `resend-msg-${sentEmails.length}` }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          RESEND_API_KEY: 're_test_key_123',
          ASHISTA_ADMIN_EMAIL: 'owner@mstcorp.info',
        },
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          // Validation error on empty payload
          const invalidRes = await fetch(`${baseUrl}/api/ashista/inquiries`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'contact', name: '', phone: '', message: '' }),
          });
          assert.equal(invalidRes.status, 400);

          // Valid public inquiry submission
          const createRes = await fetch(`${baseUrl}/api/ashista/inquiries`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              kind: 'care_manager',
              name: '山田 花子',
              organization: '大垣居宅介護支援事業所',
              phone: '0584-00-0000',
              email: 'yamada@example.jp',
              message: '病院付き添いの定期利用について相談したいです。',
            }),
          });
          assert.equal(createRes.status, 201);
          const created: any = await createRes.json();
          assert.equal(created.inquiry.kind, 'care_manager');
          assert.equal(created.inquiry.status, 'new');
          assert.equal(created.emailStatus.applicantSent, true);
          assert.equal(created.emailStatus.adminSent, true);
          assert.equal(sentEmails.length, 2);
          assert.equal(sentEmails[0].from, 'アシスタ大垣 <ashista@mstcorp.info>');
          assert.equal(sentEmails[0].reply_to, 'ashista@mstcorp.info');
          assert.deepEqual(sentEmails[0].to, ['yamada@example.jp']);
          assert.deepEqual(sentEmails[1].to, ['owner@mstcorp.info']);

          // Admin lists & sends individual manual reply
          const listRes = await fetch(`${baseUrl}/api/ashista/inquiries`);
          assert.equal(listRes.status, 200);
          const listJson: any = await listRes.json();
          assert.equal(listJson.inquiries.length, 1);

          const replyRes = await fetch(`${baseUrl}/api/ashista/inquiries/${created.inquiry.id}/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subject: '【アシスタ大垣】ご相談ありがとうございます',
              body: '山田様、ご連絡ありがとうございます。今週木曜日にお伺い可能です。',
              markStatus: 'in_progress',
            }),
          });
          assert.equal(replyRes.status, 200);
          const replyJson: any = await replyRes.json();
          assert.equal(replyJson.inquiry.status, 'in_progress');
          assert.equal(replyJson.inquiry.replyHistory.length, 1);
          assert.equal(sentEmails.length, 3);
          assert.equal(sentEmails[2].from, 'アシスタ大垣 <ashista@mstcorp.info>');

          // Zero leakage into MST CRM
          assert.equal(db.tables.contacts.length, 0);
          assert.equal(db.tables.leads.length, 0);
          assert.equal(db.tables.deals.length, 0);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('enforces read/write scopes and approval workflow on /api/muse/ashista/* endpoints', async () => {
    const db = createInMemorySupabase({
      mst_ai_acquisition_records: [],
      ashista_line_settings: [],
      ashista_inquiries: [],
      mst_ai_approvals: [],
      mst_ai_activity_logs: [],
    });

    const museRouter = createMuseApiRouter({
      supabase: db,
      env: {},
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    await withTestApp(
      (app) => {
        app.use(express.json());
        app.use(museRouter);
      },
      async (baseUrl) => {
        const readKeyRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: 'read' }),
        });
        assert.equal(readKeyRes.status, 200);
        const { token: READ_KEY } = (await readKeyRes.json()) as { token: string };

        const writeKeyRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: 'write' }),
        });
        assert.equal(writeKeyRes.status, 200);
        const { token: WRITE_KEY } = (await writeKeyRes.json()) as { token: string };

        // Read key can read /api/muse/ashista/summary and /api/muse/ashista/line
        const sumRes = await fetch(`${baseUrl}/api/muse/ashista/summary`, {
          headers: { 'X-Muse-Api-Key': READ_KEY },
        });
        assert.equal(sumRes.status, 200);
        const sumJson: any = await sumRes.json();
        assert.equal(sumJson.brand.lineId, '@436zbvpf');

        // Read key is blocked with 403 on write endpoints
        const readBlockedDraft = await fetch(`${baseUrl}/api/muse/ashista/drafts/article`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': READ_KEY },
          body: JSON.stringify({ title: '拒否されるべき記事', bodyHtml: '<p>本文</p>' }),
        });
        assert.equal(readBlockedDraft.status, 403);

        const readBlockedLine = await fetch(`${baseUrl}/api/muse/ashista/line/auto-reply`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': READ_KEY },
          body: JSON.stringify({ greetingMessage: '更新テスト' }),
        });
        assert.equal(readBlockedLine.status, 403);

        // Write key creates Ashista article draft + pending approval
        const draftRes = await fetch(`${baseUrl}/api/muse/ashista/drafts/article`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': WRITE_KEY },
          body: JSON.stringify({
            title: '養老町での通院付き添いサポート',
            slug: 'yoro-hospital-support',
            category: '利用事例・活用法',
            bodyHtml: '<p>養老町から大垣市民病院への通院付き添い事例です。</p>',
          }),
        });
        assert.equal(draftRes.status, 201);
        const draftJson: any = await draftRes.json();
        assert.equal(draftJson.article.status, '下書き');
        assert.equal(draftJson.approvalStatus, 'pending');

        // Approving in OS publishes the Ashista article (strictly record_type = 'ashista_article')
        const approveRes = await fetch(`${baseUrl}/api/muse/actions/${draftJson.approvalId}/approve`, {
          method: 'POST',
        });
        assert.equal(approveRes.status, 200);
        const approveJson: any = await approveRes.json();
        assert.equal(approveJson.status, 'approved');
        assert.equal(approveJson.actionType, 'ashista_article_publish');
        assert.equal(approveJson.publishedUrl, 'https://ashista.mstcorp.info/blog/yoro-hospital-support/');

        const articlesAfterRes = await fetch(`${baseUrl}/api/muse/ashista/articles`, {
          headers: { 'X-Muse-Api-Key': READ_KEY },
        });
        assert.equal(articlesAfterRes.status, 200);
        const articlesAfterJson: any = await articlesAfterRes.json();
        assert.equal(articlesAfterJson.items[0].status, '公開');

        // Write key can update Ashista LINE auto-reply rules
        const lineUpdateRes = await fetch(`${baseUrl}/api/muse/ashista/line/auto-reply`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': WRITE_KEY },
          body: JSON.stringify({ greetingMessage: '新しいあいさつメッセージです。' }),
        });
        assert.equal(lineUpdateRes.status, 200);
        const lineUpdateJson: any = await lineUpdateRes.json();
        assert.equal(lineUpdateJson.settings.greetingMessage, '新しいあいさつメッセージです。');
        assert.equal(lineUpdateJson.approvalStatus, 'approved');
        assert.equal(lineUpdateJson.approvedVia, 'chat');

        // Write key can publish Ashista article immediately when chatApproved=true while keeping audit history
        const chatPublishRes = await fetch(`${baseUrl}/api/muse/ashista/articles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': WRITE_KEY },
          body: JSON.stringify({
            title: 'チャット承認で即時公開するアシスタ記事',
            slug: 'chat-approved-ashista-post',
            category: '利用事例・活用法',
            bodyHtml: '<p>チャット承認済みの即時公開テストです。</p>',
            chatApproved: true,
          }),
        });
        assert.equal(chatPublishRes.status, 201);
        const chatPublishJson: any = await chatPublishRes.json();
        assert.equal(chatPublishJson.article.status, '公開');
        assert.equal(chatPublishJson.approvalStatus, 'approved');
        assert.equal(chatPublishJson.approvedVia, 'chat');
      },
    );
  });

  it('persists Ashista rich menu images across reloads, records change history, reuses stored image, and hydrates from LINE API', async () => {
    const db = createInMemorySupabase({
      ashista_line_settings: [],
      mst_ai_acquisition_records: [],
    });

    const tinyPngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const tinyPngBase64 = tinyPngBytes.toString('base64');

    let richMenuCounter = 0;
    const lineApiCalls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      lineApiCalls.push(`${init?.method || 'GET'} ${url}`);
      if (url === 'https://api.line.me/v2/bot/richmenu' && init?.method === 'POST') {
        richMenuCounter += 1;
        return new Response(JSON.stringify({ richMenuId: `richmenu-ashista-${richMenuCounter}` }), {
          status: 200,
        });
      }
      if (url.startsWith('https://api-data.line.me/v2/bot/richmenu/') && url.endsWith('/content')) {
        if (init?.method === 'POST') {
          return new Response('{}', { status: 200 });
        }
        return new Response(tinyPngBytes, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      if (url.startsWith('https://api.line.me/v2/bot/richmenu/') && (!init?.method || init?.method === 'GET')) {
        return new Response(
          JSON.stringify({
            richMenuId: 'richmenu-hydrated-from-line',
            name: 'LINE側既存メニュー',
            chatBarText: '既存メニュー',
            areas: [
              { action: { type: 'uri', label: '利用案内', uri: 'https://ashista.mstcorp.info/services/' } },
              { action: { type: 'uri', label: '料金表', uri: 'https://ashista.mstcorp.info/pricing/' } },
              { action: { type: 'message', label: '相談する', text: '相談したいです' } },
              { action: { type: 'uri', label: 'お問合せ', uri: 'https://ashista.mstcorp.info/contact/' } },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/v2/bot/user/all/richmenu/')) {
        return new Response('{}', { status: 200 });
      }
      if (url === 'https://api.line.me/v2/bot/info') {
        return new Response(JSON.stringify({ displayName: 'アシスタ大垣', basicId: '@436zbvpf' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          ASHISTA_LINE_CHANNEL_SECRET: LINE_SECRET,
          ASHISTA_LINE_CHANNEL_ACCESS_TOKEN: LINE_TOKEN,
        },
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          const actions4 = [
            { type: 'uri', label: '依頼一覧を見る', value: 'https://ashista.mstcorp.info/services/' },
            { type: 'uri', label: '料金・支払方法', value: 'https://ashista.mstcorp.info/pricing/' },
            { type: 'message', label: '利用相談・予約', value: '利用の相談をしたいです' },
            { type: 'uri', label: 'お問い合わせ', value: 'https://ashista.mstcorp.info/contact/' },
          ];

          // 1) Initial deploy with image upload
          const deploy1 = await fetch(`${baseUrl}/api/ashista/line/rich-menu`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: '春キャンペーンメニュー',
              chatBarText: 'メニューを開く',
              actions: actions4,
              imageBase64: tinyPngBase64,
              imageMimeType: 'image/png',
              deployToLineApi: true,
            }),
          });
          assert.equal(deploy1.status, 200);
          const deploy1Json: any = await deploy1.json();
          assert.equal(deploy1Json.richMenuId, 'richmenu-ashista-1');
          assert.ok(deploy1Json.settings.richMenuImageUrl?.startsWith('data:image/png;base64,'));
          assert.ok(deploy1Json.settings.appliedRichMenuImageUrl?.startsWith('data:image/png;base64,'));
          assert.ok(deploy1Json.settings.richMenuAppliedAt);
          assert.equal(deploy1Json.settings.richMenuHistory.length, 1);

          // 2) Simulated page reload via GET /api/ashista/line/status still keeps preview & active menu
          const reloadStatusRes = await fetch(`${baseUrl}/api/ashista/line/status`);
          assert.equal(reloadStatusRes.status, 200);
          const reloadJson: any = await reloadStatusRes.json();
          assert.equal(reloadJson.settings.richMenuId, 'richmenu-ashista-1');
          assert.ok(reloadJson.settings.richMenuImageUrl?.startsWith('data:image/png;base64,'));
          assert.equal(reloadJson.settings.appliedRichMenuConfig.title, '春キャンペーンメニュー');
          assert.equal(reloadJson.settings.richMenuHistory.length, 1);
          assert.equal(reloadJson.settings.richMenuHistory[0].actionType, 'deploy');

          // 3) Re-deploy label edit WITHOUT re-uploading image -> server reuses stored image and records diff summary
          const updatedActions = [
            { type: 'uri', label: '買い物・家事代行', value: 'https://ashista.mstcorp.info/services/' },
            ...actions4.slice(1),
          ];
          const deploy2 = await fetch(`${baseUrl}/api/ashista/line/rich-menu`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: '初夏メニュー改訂',
              chatBarText: 'メニューを開く',
              actions: updatedActions,
              deployToLineApi: true,
            }),
          });
          assert.equal(deploy2.status, 200);
          const deploy2Json: any = await deploy2.json();
          assert.equal(deploy2Json.richMenuId, 'richmenu-ashista-2');
          assert.equal(deploy2Json.settings.richMenuHistory.length, 2);
          assert.ok(deploy2Json.settings.richMenuHistory[0].changeSummary.includes('管理名変更'));
          assert.ok(deploy2Json.settings.richMenuHistory[0].changeSummary.includes('枠1'));

          // 4) Pre-existing row with rich_menu_id but missing applied image hydrates from LINE API on status fetch
          db.tables.ashista_line_settings = [
            {
              owner_id: OWNER_ID,
              rich_menu_id: 'richmenu-hydrated-from-line',
              rich_menu_config: null,
              rich_menu_image_url: null,
              applied_rich_menu_image_url: null,
              applied_rich_menu_config: null,
              rich_menu_history: [],
            },
          ];
          db.tables.mst_ai_acquisition_records = [];
          const hydrateRes = await fetch(`${baseUrl}/api/ashista/line/status`);
          assert.equal(hydrateRes.status, 200);
          const hydrateJson: any = await hydrateRes.json();
          assert.ok(hydrateJson.settings.appliedRichMenuImageUrl?.startsWith('data:image/png;base64,'));
          assert.equal(hydrateJson.settings.appliedRichMenuConfig.title, 'LINE側既存メニュー');
          assert.ok(lineApiCalls.some((c) => c.includes('/richmenu-hydrated-from-line/content')));
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('isolates ashista@mstcorp.info inbox from MST CRM, handles CID/attachments securely, and enforces draft->approval->send', async () => {
    const db = createInMemorySupabase({
      ashista_email_messages: [],
      ashista_email_outbox: [],
      ashista_email_blocklist: [],
      ashista_inquiries: [],
      email_inbox_messages: [],
      communication_outbox: [],
      contacts: [],
      leads: [],
      deals: [],
    });

    assert.equal(isAshistaInboundAddress('ashista@mstcorp.info'), true);
    assert.equal(isAshistaInboundAddress('アシスタ <ASHISTA@mstcorp.info>'), true);
    assert.equal(isAshistaInboundAddress('info@mstcorp.info'), false);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const sentEmails: any[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      if (url === 'https://api.resend.com/emails' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        sentEmails.push(body);
        return new Response(JSON.stringify({ id: `resend-ashista-${sentEmails.length}` }), { status: 200 });
      }
      if (url === 'https://mock-cdn.example/banner.png') {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID, email: 'approver@mstcorp.info' };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          RESEND_API_KEY: 're_ashista_test_123',
        },
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          // 1) Self-notification loop email (X-Ashista-System-Alert: 1) must be skipped
          const selfAlertRes = await ingestAshistaInboundEmail({
            db,
            ownerId: OWNER_ID,
            providerEmailId: 'prov-self-alert-1',
            fromEmail: 'ashista@mstcorp.info',
            toEmails: ['ashista@mstcorp.info'],
            subject: '【アシスタ大垣通知】新着お問い合わせ',
            textBody: 'internal alert',
            htmlBody: '',
            headers: { 'X-Ashista-System-Alert': '1' },
          });
          assert.equal(selfAlertRes.skippedReason, 'system_alert');

          // 2) Add blocklist rule & verify blocked sender is rejected
          const blkRes = await fetch(`${baseUrl}/api/ashista/inbox/blocklist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pattern: 'spam@bad.example', matchType: 'exact', reason: '迷惑メール' }),
          });
          assert.equal(blkRes.status, 201);

          const blockedRes = await ingestAshistaInboundEmail({
            db,
            ownerId: OWNER_ID,
            providerEmailId: 'prov-blocked-1',
            fromEmail: 'spam@bad.example',
            toEmails: ['ashista@mstcorp.info'],
            subject: '広告のお知らせ',
            textBody: 'spam',
            htmlBody: '',
          });
          assert.equal(blockedRes.skippedReason, 'blocked');

          // 3) Valid customer email directly to ashista@mstcorp.info with CID image + attachment
          const validIngest = await ingestAshistaInboundEmail({
            db,
            ownerId: OWNER_ID,
            providerEmailId: 'prov-care-1',
            fromEmail: 'care-ogaki@example.jp',
            toEmails: ['ashista@mstcorp.info'],
            subject: '大垣市の通院付き添い依頼について',
            textBody: 'ケアマネジャーの佐藤です。来週から定期利用をご相談したいです。',
            htmlBody: '<p>ケアマネジャーの佐藤です。</p><img src="cid:banner-1" />',
            inlineAttachments: [
              {
                id: 'att-banner-1',
                filename: '../../evil<banner>.png',
                content_type: 'image/png',
                content_id: 'banner-1',
                download_url: 'https://mock-cdn.example/banner.png',
              },
            ],
          });
          assert.equal(validIngest.saved, true);
          assert.equal(validIngest.message?.category, 'care_manager');

          // 4) List emails & fetch detail (resolves cid: & marks read)
          const listRes = await fetch(`${baseUrl}/api/ashista/inbox/emails`);
          assert.equal(listRes.status, 200);
          const listJson: any = await listRes.json();
          assert.equal(listJson.connectedAddress, 'ashista@mstcorp.info');
          assert.equal(listJson.messages.length, 1);
          assert.equal(listJson.messages[0].isRead, false);

          const emailId = listJson.messages[0].id;
          const detailRes = await fetch(`${baseUrl}/api/ashista/inbox/emails/${emailId}`);
          assert.equal(detailRes.status, 200);
          const detailJson: any = await detailRes.json();
          assert.equal(detailJson.message.isRead, true);
          assert.ok(
            detailJson.message.resolvedHtmlBody.includes(`/api/ashista/inbox/emails/${emailId}/attachments/att-banner-1?inline=1`),
          );

          // 5) Attachment security headers
          const attRes = await fetch(
            `${baseUrl}/api/ashista/inbox/emails/${emailId}/attachments/att-banner-1`,
          );
          assert.equal(attRes.status, 200);
          assert.equal(attRes.headers.get('content-security-policy'), "default-src 'none'");
          assert.equal(attRes.headers.get('x-content-type-options'), 'nosniff');

          // 6) Triage update (category, status, memo)
          const patchRes = await fetch(`${baseUrl}/api/ashista/inbox/emails/${emailId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              category: 'care_manager',
              status: 'in_progress',
              memo: '明日午前中に折り返し電話予定',
            }),
          });
          assert.equal(patchRes.status, 200);
          const patchJson: any = await patchRes.json();
          assert.equal(patchJson.message.memo, '明日午前中に折り返し電話予定');

          // 7) Outbox: Draft -> Cannot send unapproved -> Submit -> Approve -> Send
          const draftRes = await fetch(`${baseUrl}/api/ashista/inbox/outbox`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetType: 'email',
              sourceEmailId: emailId,
              recipientName: '佐藤',
              toEmail: 'care-ogaki@example.jp',
              subject: 'Re: 大垣市の通院付き添い依頼について',
              bodyText: '佐藤様\nご連絡ありがとうございます。来週火曜日10時からお伺い可能です。',
              status: 'draft',
            }),
          });
          assert.equal(draftRes.status, 201);
          const draftJson: any = await draftRes.json();
          const outboxId = draftJson.item.id;
          assert.equal(draftJson.item.status, 'draft');

          // Must reject sending unapproved draft when approveAndSend is false
          const unapprovedSendRes = await fetch(`${baseUrl}/api/ashista/inbox/outbox/${outboxId}/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ approveAndSend: false }),
          });
          assert.equal(unapprovedSendRes.status, 400);

          // Submit for approval
          const submitRes = await fetch(`${baseUrl}/api/ashista/inbox/outbox/${outboxId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'submit_for_approval' }),
          });
          assert.equal(submitRes.status, 200);
          const submitJson: any = await submitRes.json();
          assert.equal(submitJson.item.status, 'awaiting_approval');

          // Approve
          const approveRes = await fetch(`${baseUrl}/api/ashista/inbox/outbox/${outboxId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'approve', approvalNote: '内容確認OK' }),
          });
          assert.equal(approveRes.status, 200);
          const approveJson: any = await approveRes.json();
          assert.equal(approveJson.item.status, 'approved');
          assert.equal(approveJson.item.approvedBy, 'approver@mstcorp.info');

          // Execute send now that it is approved
          const sendRes = await fetch(`${baseUrl}/api/ashista/inbox/outbox/${outboxId}/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ approveAndSend: false, markSourceStatus: 'done' }),
          });
          assert.equal(sendRes.status, 200);
          const sendJson: any = await sendRes.json();
          assert.equal(sendJson.item.status, 'sent');
          assert.equal(sentEmails.length, 1);
          assert.equal(sentEmails[0].from, 'アシスタ大垣 <ashista@mstcorp.info>');
          assert.equal(sentEmails[0].reply_to, 'ashista@mstcorp.info');
          assert.deepEqual(sentEmails[0].to, ['care-ogaki@example.jp']);

          // Summary reflects clean isolated counts
          const sumRes = await fetch(`${baseUrl}/api/ashista/inbox/summary`);
          assert.equal(sumRes.status, 200);
          const sumJson: any = await sumRes.json();
          assert.equal(sumJson.connectedAddress, 'ashista@mstcorp.info');
          assert.equal(sumJson.totalEmailCount, 1);
          assert.equal(sumJson.unreadEmailCount, 0);
          assert.equal(sumJson.pendingApprovalCount, 0);

          // Strict MST isolation check: zero writes to any MST core CRM/Inbox tables
          assert.equal(db.tables.email_inbox_messages.length, 0);
          assert.equal(db.tables.communication_outbox.length, 0);
          assert.equal(db.tables.contacts.length, 0);
          assert.equal(db.tables.leads.length, 0);
          assert.equal(db.tables.deals.length, 0);

          // Unified Ashista signature must be present in BOTH text and html sent payloads without duplication
          assert.ok(sentEmails[0].text.includes('アシスタ大垣｜高齢者生活支援サービス（有限会社MST）'));
          assert.ok(sentEmails[0].text.includes('〒503-0981 岐阜県大垣市桧町127番地'));
          assert.ok(sentEmails[0].text.includes('TEL: 090-6807-3419（平日 9:00〜18:00）'));
          assert.ok(sentEmails[0].text.includes('HP: https://ashista.mstcorp.info'));
          assert.ok(sentEmails[0].text.includes('Mail: ashista@mstcorp.info'));
          assert.ok(sentEmails[0].html.includes('アシスタ大垣｜高齢者生活支援サービス（有限会社MST）'));
          assert.ok(sentEmails[0].html.includes('岐阜県大垣市桧町127番地'));
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('auto-attaches unified Ashista signature cleanly without double-appending, detects forwarded inbound headers, exposes unconnected diagnostics, and syncs only Ashista emails from Resend', async () => {
    const preSignedDraft = prepareAshistaEmailPayload(
      'お世話になります。\n\n--------------------------------------------------\nアシスタ大垣｜高齢者生活支援サービス（有限会社MST）\n〒503-0981 岐阜県大垣市桧町127番地\nTEL: 090-6807-3419（平日 9:00〜18:00）\nHP: https://ashista.mstcorp.info\nMail: ashista@mstcorp.info\n--------------------------------------------------',
    );
    assert.equal(preSignedDraft.bodyWithoutSignature, 'お世話になります。');
    assert.equal(preSignedDraft.text.match(/岐阜県大垣市桧町127番地/g)?.length, 1);
    assert.equal(preSignedDraft.html.match(/岐阜県大垣市桧町127番地/g)?.length, 1);

    assert.equal(
      isAshistaInboundPayload({
        recipients: ['random-forward@example.com'],
        headers: { 'X-Forwarded-To': 'ashista@mstcorp.info' },
      }),
      true,
    );
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['ashista+inbound@abc123.resend.app'],
      }),
      true,
    );
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['contact@mstcorp.info'],
        headers: { 'X-Forwarded-To': 'info@mstcorp.info' },
      }),
      false,
    );

    const db = createInMemorySupabase({
      ashista_email_messages: [],
      ashista_email_blocklist: [],
      email_inbox_messages: [],
      contacts: [],
    });

    // 1) Without RESEND_API_KEY, diagnostics must report 'unconnected'
    const unconfiguredRouter = createAshistaApiRouter({
      supabase: db,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
      resolveSystemOwnerId: async () => OWNER_ID,
      env: {},
    });

    await withTestApp(
      (app) => {
        app.use(express.json());
        app.use(unconfiguredRouter);
      },
      async (baseUrl) => {
        const diagRes = await fetch(`${baseUrl}/api/ashista/inbox/diagnostics?skipDns=1`);
        assert.equal(diagRes.status, 200);
        const diagJson: any = await diagRes.json();
        assert.equal(diagJson.diagnostics.connectionStatus, 'unconnected');
        assert.equal(diagJson.diagnostics.resendApiKeyConfigured, false);
        assert.ok(
          diagJson.diagnostics.envRequirements.some((e: any) => e.key === 'RESEND_API_KEY' && e.required && !e.configured),
        );
      },
    );

    // 2) With RESEND_API_KEY, sync-resend imports ONLY ashista@mstcorp.info / forwarded emails
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      if (url.startsWith('https://api.resend.com/emails/receiving?limit=')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'recv-ashista-direct-1',
                from: 'family@example.jp',
                to: ['ashista@mstcorp.info'],
                subject: '大垣市の買い物支援の相談',
                created_at: '2026-12-16T08:00:00Z',
              },
              {
                id: 'recv-mst-core-ignored',
                from: 'sales-prospect@example.jp',
                to: ['contact@mstcorp.info'],
                subject: 'MST営業案件のお問い合わせ',
                created_at: '2026-12-16T08:01:00Z',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://api.resend.com/emails/receiving/recv-ashista-direct-1') {
        return new Response(
          JSON.stringify({
            id: 'recv-ashista-direct-1',
            from: 'family@example.jp',
            to: ['ashista@mstcorp.info'],
            subject: '大垣市の買い物支援の相談',
            text: '直接メールのテスト送信です。',
            html: '<p>直接メールのテスト送信です。</p>',
            created_at: '2026-12-16T08:00:00Z',
          }),
          { status: 200 },
        );
      }
      if (url === 'https://api.resend.com/emails/receiving/recv-mst-core-ignored') {
        return new Response(
          JSON.stringify({
            id: 'recv-mst-core-ignored',
            from: 'sales-prospect@example.jp',
            to: ['contact@mstcorp.info'],
            subject: 'MST営業案件のお問い合わせ',
            text: 'MST宛てメール',
            created_at: '2026-12-16T08:01:00Z',
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const configuredRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          RESEND_API_KEY: 're_test_sync_123',
        },
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(configuredRouter);
        },
        async (baseUrl) => {
          const syncRes = await fetch(`${baseUrl}/api/ashista/inbox/sync-resend`, {
            method: 'POST',
          });
          assert.equal(syncRes.status, 200);
          const syncJson: any = await syncRes.json();
          assert.equal(syncJson.fetchedCount, 2);
          assert.equal(syncJson.importedCount, 1);
          assert.equal(syncJson.skippedOtherCount, 1);
          assert.equal(syncJson.messages[0].providerEmailId, 'recv-ashista-direct-1');
          assert.equal(db.tables.email_inbox_messages.length, 0);

          // After importing a real external email, diagnostics marks connection as 'connected'
          const diagAfterRes = await fetch(`${baseUrl}/api/ashista/inbox/diagnostics?skipDns=1`);
          const diagAfterJson: any = await diagAfterRes.json();
          assert.equal(diagAfterJson.diagnostics.connectionStatus, 'connected');
          assert.equal(diagAfterJson.diagnostics.hasExternalInboundEmail, true);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('forwards Ashista inbound emails to Gmail with distinct Ashista labeling, supports test/retry/settings, and blocks loops', async () => {
    // 1) Loop prevention checks
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'care@example.jp',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
        subject: 'ご相談',
      }).shouldForward,
      true,
    );
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'mst.shikumikaizen@gmail.com',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
      }).shouldForward,
      false,
    );
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'ashista@mstcorp.info',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
      }).shouldForward,
      false,
    );
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'noreply@service.example',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
      }).shouldForward,
      false,
    );
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'care@example.jp',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
        headers: { 'X-Ashista-Backup-Copy': '1' },
      }).shouldForward,
      false,
    );
    assert.equal(
      shouldForwardAshistaInboundEmail({
        senderEmail: 'care@example.jp',
        backupForwardAddress: 'mst.shikumikaizen@gmail.com',
        backupForwardEnabled: true,
        subject: 'Undelivered Mail Returned to Sender',
      }).shouldForward,
      false,
    );

    const db = createInMemorySupabase({
      ashista_email_messages: [],
      ashista_email_blocklist: [],
      mst_ai_acquisition_records: [],
      automation_controls: [],
      email_channel_integrations: [],
      email_inbox_messages: [],
      contacts: [],
      leads: [],
    });

    const sentEmails: any[] = [];
    let failNextResendSend = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      if (url === 'https://api.resend.com/emails' && init?.method === 'POST') {
        if (failNextResendSend) {
          failNextResendSend = false;
          return new Response(JSON.stringify({ message: 'Transient Resend error' }), { status: 502 });
        }
        const body = JSON.parse(String(init.body || '{}'));
        sentEmails.push(body);
        return new Response(JSON.stringify({ id: `resend-ashista-backup-${sentEmails.length}` }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const apiRouter = createAshistaApiRouter({
        supabase: db,
        requireAuth: (req, _res, next) => {
          (req as any).user = { id: OWNER_ID, email: 'staff@mstcorp.info' };
          next();
        },
        resolveSystemOwnerId: async () => OWNER_ID,
        env: {
          RESEND_API_KEY: 're_ashista_backup_test',
          ASHISTA_BACKUP_EMAIL: 'ashista-backup@gmail.com',
        },
      });

      await withTestApp(
        (app) => {
          app.use(express.json());
          app.use(apiRouter);
        },
        async (baseUrl) => {
          // 2) Initial GET backup-settings reflects env default and enabled=true
          const getRes = await fetch(`${baseUrl}/api/ashista/inbox/backup-settings`);
          assert.equal(getRes.status, 200);
          const getJson: any = await getRes.json();
          assert.equal(getJson.backupForwardEnabled, true);
          assert.equal(getJson.backupForwardAddress, 'ashista-backup@gmail.com');

          // 3) Save custom Gmail address via PUT /api/ashista/inbox/backup-settings
          const putRes = await fetch(`${baseUrl}/api/ashista/inbox/backup-settings`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              backupForwardAddress: 'ashista.copy@gmail.com',
              backupForwardEnabled: true,
            }),
          });
          assert.equal(putRes.status, 200);
          const putJson: any = await putRes.json();
          assert.equal(putJson.backupForwardAddress, 'ashista.copy@gmail.com');
          assert.equal(putJson.backupForwardEnabled, true);

          // 4) Send backup test email — distinctly labeled for Ashista
          const testRes = await fetch(`${baseUrl}/api/ashista/inbox/test-backup-forward`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          assert.equal(testRes.status, 200);
          assert.equal(sentEmails.length, 1);
          assert.equal(sentEmails[0].from, 'アシスタ大垣 <ashista@mstcorp.info>');
          assert.deepEqual(sentEmails[0].to, ['ashista.copy@gmail.com']);
          assert.ok(sentEmails[0].subject.startsWith('【アシスタ控え・テスト送信】'));
          assert.equal(sentEmails[0].headers['X-Ashista-Backup-Copy'], '1');

          // 5) Ingest real Ashista email with HTML & attachment -> backup automatically sent to Gmail
          const ingestRes = await ingestAshistaInboundEmail({
            db,
            ownerId: OWNER_ID,
            providerEmailId: 'prov-backup-html-1',
            fromEmail: '家族太郎 <family-ogaki@example.jp>',
            toEmails: ['ashista@mstcorp.info'],
            subject: '大垣市の見守り訪問について',
            textBody: '週2回の見守りをお願いしたいです。',
            htmlBody: '<p>週2回の見守りをお願いしたいです。</p>',
            inlineAttachments: [
              {
                filename: 'schedule.pdf',
                content_type: 'application/pdf',
                content: Buffer.from('%PDF-1.4 test').toString('base64'),
              },
            ],
            resendApiKey: 're_ashista_backup_test',
            env: {
              RESEND_API_KEY: 're_ashista_backup_test',
            },
          });
          assert.equal(ingestRes.saved, true);
          assert.equal(ingestRes.backupResult?.success, true);
          assert.equal(ingestRes.message?.backupStatus, 'sent');
          assert.equal(sentEmails.length, 2);

          const fwdMail = sentEmails[1];
          assert.equal(fwdMail.from, 'アシスタ大垣 <ashista@mstcorp.info>');
          assert.deepEqual(fwdMail.to, ['ashista.copy@gmail.com']);
          assert.equal(fwdMail.reply_to, 'family-ogaki@example.jp');
          assert.equal(fwdMail.subject, '【アシスタ控え】大垣市の見守り訪問について');
          assert.equal(fwdMail.headers['X-Ashista-Backup-Copy'], '1');
          assert.ok(fwdMail.text.includes('【アシスタ受信箱・受信メール控え】'));
          assert.ok(fwdMail.text.includes('※MST受信箱とは別管理'));
          assert.ok(fwdMail.html.includes('【アシスタ受信箱・受信メール控え】'));
          assert.ok(fwdMail.html.includes('アシスタ大垣専用'));
          assert.equal(fwdMail.attachments.length, 1);
          assert.equal(fwdMail.attachments[0].filename, 'schedule.pdf');

          // 6) Simulate failure during simulate-inbound, then retry via API
          failNextResendSend = true;
          const simRes = await fetch(`${baseUrl}/api/ashista/inbox/simulate-inbound`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fromEmail: 'retry-target@example.jp',
              subject: '再送テスト件名',
            }),
          });
          assert.equal(simRes.status, 201);
          const simJson: any = await simRes.json();
          assert.equal(simJson.backupResult?.success, false);
          assert.equal(simJson.message?.backupStatus, 'failed');

          const retryRes = await fetch(
            `${baseUrl}/api/ashista/inbox/emails/${simJson.message.id}/retry-backup`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            },
          );
          assert.equal(retryRes.status, 200);
          const retryJson: any = await retryRes.json();
          assert.equal(retryJson.message.backupStatus, 'sent');
          assert.equal(sentEmails.length, 3);
          assert.equal(sentEmails[2].subject, '【アシスタ控え】再送テスト件名');

          // Ensure MST tables remained completely isolated
          assert.equal(db.tables.email_inbox_messages.length, 0);
          assert.equal(db.tables.contacts.length, 0);
          assert.equal(db.tables.leads.length, 0);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps ashista@mstcorp.info strictly out of MST Inbox/CRM even with custom env or legacy rows in email_inbox_messages', async () => {
    // Even if ASHISTA_INBOUND_EMAIL is overridden to a Resend subdomain, ashista@mstcorp.info MUST still be detected as Ashista
    assert.equal(isAshistaInboundAddress('ashista@mstcorp.info', 'forward@inbound.resend.app'), true);
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['contact@mstcorp.info', 'ashista@mstcorp.info'],
        configuredAddress: 'forward@inbound.resend.app',
      }),
      true,
    );
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['mst-only@inbound.resend.app'],
        headers: { Cc: 'アシスタ大垣 <ashista@mstcorp.info>' },
        configuredAddress: 'forward@inbound.resend.app',
      }),
      true,
    );

    assert.equal(isAshistaMstInboxRow({ to_emails: ['ashista@mstcorp.info'] }), true);
    assert.equal(isAshistaMstInboxRow({ to_emails: ['contact@mstcorp.info', 'ashista@mstcorp.info'] }), true);
    assert.equal(isAshistaMstInboxRow({ to_emails: ['contact@mstcorp.info'] }), false);

    // Pre-seeded legacy rows where ashista emails leaked into MST email_inbox_messages
    const db = createInMemorySupabase({
      email_inbox_messages: [
        {
          id: 'mst-leaked-1',
          owner_id: OWNER_ID,
          provider_email_id: 'prov-leaked-ashista-1',
          from_email: 'leaked-sender@example.jp',
          to_emails: ['ashista@mstcorp.info', 'inbound@abc.resend.app'],
          subject: 'アシスタ宛の混入メール',
          text_body: '買い物支援の相談です',
          html_body: '',
          is_read: false,
          received_at: '2026-12-16T07:00:00Z',
        },
        {
          id: 'mst-legit-1',
          owner_id: OWNER_ID,
          provider_email_id: 'prov-legit-mst-1',
          from_email: 'client@example.jp',
          to_emails: ['contact@mstcorp.info'],
          subject: 'MST正規のお問い合わせ',
          text_body: 'CRM開発の相談',
          html_body: '',
          is_read: false,
          received_at: '2026-12-16T07:05:00Z',
        },
      ],
      ashista_email_messages: [],
      contacts: [],
      leads: [],
    });

    const purgeRes = await purgeAshistaEmailsFromMstInbox(db);
    assert.equal(purgeRes.migratedCount, 1);
    assert.equal(purgeRes.deletedCount, 1);

    // MST email_inbox_messages retains ONLY the legitimate MST email
    assert.equal(db.tables.email_inbox_messages.length, 1);
    assert.equal(db.tables.email_inbox_messages[0].id, 'mst-legit-1');

    // Ashista inbox received the migrated email
    assert.equal(db.tables.ashista_email_messages.length, 1);
    assert.equal(db.tables.ashista_email_messages[0].provider_email_id, 'prov-leaked-ashista-1');

    // ensureLeadFromInboundEmail must refuse to create CRM leads/contacts when recipient includes ashista@mstcorp.info
    const crmRes = await ensureLeadFromInboundEmail(db, {
      fromRaw: '新規問い合わせ <person@example.jp>',
      subject: '買い物代行の問い合わせ',
      textBody: '詳細を教えてください',
      ownerId: OWNER_ID,
      ownerEmail: 'contact@mstcorp.info',
      toEmails: ['ashista@mstcorp.info'],
    });
    assert.equal(crmRes.created, false);
    assert.equal(db.tables.contacts.length, 0);
    assert.equal(db.tables.leads.length, 0);

    // WebLife / Postfix forwarding headers (Received ... for <ashista@mstcorp.info>, X-Delivered-To, X-Envelope-To)
    const receivedOnlyHeaders = {
      Received: 'from mail.example.jp by bs-mail-mta01.weblife.me with ESMTPS id 12345 for <ashista@mstcorp.info>; Wed, 16 Dec 2026 10:00:00 +0900',
    };
    assert.ok(extractForwardedHeaderAddresses(receivedOnlyHeaders).includes('ashista@mstcorp.info'));
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['inbound@abc.resend.app'],
        headers: receivedOnlyHeaders,
        configuredAddress: 'ashista@mstcorp.info',
      }),
      true,
    );
    assert.equal(
      isAshistaInboundPayload({
        recipients: ['inbound@abc.resend.app'],
        headers: [{ name: 'X-Envelope-To', value: 'contact@mstcorp.info, ashista@mstcorp.info' }],
      }),
      true,
    );

    // Ashista blog HTML sanitizer & title segmentation checks (when full ashista HP sources exist in workspace)
    const blogPostsPath = path.resolve(process.cwd(), 'ashista/src/data/blogPosts.ts');
    if (existsSync(blogPostsPath)) {
      const { sanitizeArticleBodyHtml, splitJapaneseTitleSegments } = await import('../ashista/src/data/blogPosts');
      const sanitizedBlog = sanitizeArticleBodyHtml(
        '<p>本文<a href="https://example.com">リンク<!-- 未閉じコメント<style>body{display:none}',
      );
      assert.ok(!sanitizedBlog.includes('display:none'));
      assert.ok(!sanitizedBlog.includes('<!--'));
      assert.ok(sanitizedBlog.endsWith('</a></p>'));

      const seg1 = splitJapaneseTitleSegments(
        '大垣市・西濃エリアでの生前整理・実家の片付け｜親と家族が無理なく進めるコツと支援活用',
      );
      assert.deepEqual(seg1, [
        '大垣市・',
        '西濃エリアでの',
        '生前整理・',
        '実家の',
        '片付け｜',
        '親と家族が',
        '無理なく進めるコツと',
        '支援活用',
      ]);
      assert.deepEqual(
        splitJapaneseTitleSegments('大垣市で暮らす親の見守り、離れて住む家族ができること'),
        ['大垣市で', '暮らす親の', '見守り、', '離れて住む家族ができること'],
      );
      assert.deepEqual(
        splitJapaneseTitleSegments('介護保険で「できること」と「できないこと」'),
        ['介護保険で', '「できること」と', '「できないこと」'],
      );
    }

    // Ashista default backup email must be asistaogaki@gmail.com even when MST has mst.shikumikaizen@gmail.com
    const freshOwner = 'owner-fresh-default-check';
    const dbWithMstBackup = createInMemorySupabase({
      email_channel_integrations: [
        { owner_id: freshOwner, inbound_address: 'contact@mstcorp.info', backup_forward_address: 'mst.shikumikaizen@gmail.com', backup_forward_enabled: true },
      ],
      mst_ai_acquisition_records: [],
      automation_controls: [],
    });
    const ashistaDefault = await getAshistaEmailBackupSettings(dbWithMstBackup, freshOwner, {});
    assert.equal(ashistaDefault.backupForwardAddress, 'asistaogaki@gmail.com');
    assert.equal(ashistaDefault.backupForwardEnabled, true);

    // Ashista HP top page places troubles before unified 6-card DAILY_HIGHLIGHTS services, reasons+flow above pricing, and omits FAX
    const indexAstroPath = path.resolve(process.cwd(), 'ashista/src/pages/index.astro');
    if (existsSync(indexAstroPath)) {
      const indexAstroSource = readFileSync(indexAstroPath, 'utf8');
      assert.ok(indexAstroSource.includes('DAILY_HIGHLIGHTS.map'));
      assert.ok(!indexAstroSource.includes('TROUBLE_GROUPS.map'));
      const troubleIdx = indexAstroSource.indexOf('こんなお悩みありませんか？');
      const servicesIdx = indexAstroSource.indexOf('こんなお手伝いができます');
      const reasonsIdx = indexAstroSource.indexOf('id="reasons"');
      const flowIdx = indexAstroSource.indexOf('初めての方でも、4ステップで無理なく始められます');
      const pricingIdx = indexAstroSource.indexOf('id="pricing"');
      assert.ok(troubleIdx > 0 && servicesIdx > 0 && troubleIdx < servicesIdx);
      assert.ok(reasonsIdx > servicesIdx && flowIdx > reasonsIdx && pricingIdx > flowIdx);
      assert.ok(!indexAstroSource.includes('FAX'));
      const whyStartedIdx = indexAstroSource.indexOf('始めた理由');
      const youtubeIdx = indexAstroSource.indexOf('YouTube公式チャンネル');
      const blogIdx = indexAstroSource.indexOf('お役立ち情報（大垣・西濃の暮らしと介護）');
      assert.ok(whyStartedIdx > 0 && youtubeIdx > 0 && blogIdx > 0);
      assert.ok(whyStartedIdx < youtubeIdx && youtubeIdx < blogIdx);
      const heroSlice = indexAstroSource.slice(0, indexAstroSource.indexOf('こんなお悩みありませんか？'));
      assert.ok(heroSlice.includes('「アシスタ大垣」'));
    }

    // Ashista /services/ unifies 6 DAILY_HIGHLIGHTS cards with top page and keeps compact TOC + full DAILY_SERVICES
    const servicesAstroPath = path.resolve(process.cwd(), 'ashista/src/pages/services.astro');
    if (existsSync(servicesAstroPath)) {
      const servicesAstroSource = readFileSync(servicesAstroPath, 'utf8');
      assert.ok(servicesAstroSource.includes('DAILY_HIGHLIGHTS.map'));
      assert.ok(servicesAstroSource.includes('DAILY_SERVICES.filter'));
      assert.ok(!servicesAstroSource.includes('g.examples'));
      assert.ok(servicesAstroSource.includes('aria-label="日常生活サポート目次"'));
    }

    // Ashista pricing & FAQ must never state that 送迎 (pick-up/drop-off) is free
    const pricingAstroPath = path.resolve(process.cwd(), 'ashista/src/pages/pricing.astro');
    const faqTsPath = path.resolve(process.cwd(), 'ashista/src/data/faq.ts');
    if (existsSync(pricingAstroPath) && existsSync(faqTsPath)) {
      const pricingAstroSource = readFileSync(pricingAstroPath, 'utf8');
      const faqTsSource = readFileSync(faqTsPath, 'utf8');
      assert.ok(!pricingAstroSource.includes('訪問・送迎は無料'));
      assert.ok(!pricingAstroSource.includes('送迎は無料'));
      assert.ok(!faqTsSource.includes('訪問・送迎は'));
    }

    // Brand name アシスタ大垣 appears visibly next to header logo and in top hero section
    const headerAstroPath = path.resolve(process.cwd(), 'ashista/src/components/Header.astro');
    if (existsSync(headerAstroPath)) {
      const headerAstroSource = readFileSync(headerAstroPath, 'utf8');
      assert.ok(headerAstroSource.includes('>アシスタ大垣</span>') || headerAstroSource.includes('アシスタ大垣\n'));
    }
  });

  it('enforces strict slug validation, blocks duplicate slugs, preserves exact slugs across draft->approve, and ships /kaji-daiko/ with unified spot pricing', async () => {
    const db = createInMemorySupabase({
      mst_ai_acquisition_records: [
        {
          user_id: OWNER_ID,
          id: 'ashista-existing-fumi-6',
          record_type: ASHISTA_ARTICLE_RECORD_TYPE,
          title: 'フミ第6話連携記事',
          status: '公開',
          payload: {
            slug: 'ogaki-seizen-seiri-family',
            publishStatus: '公開',
            bodyHtml: '<p>既存本文</p>',
          },
          created_at: '2026-12-19T00:00:00Z',
          updated_at: '2026-12-19T00:00:00Z',
        },
      ],
      mst_ai_approvals: [],
      mst_ai_activity_logs: [],
    });

    const WRITE_KEY = 'muse-ashista-slug-write-key';
    const apiRouter = createAshistaApiRouter({
      supabase: db,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
      resolveSystemOwnerId: async () => OWNER_ID,
    });
    const museRouter = createMuseApiRouter({
      supabase: db,
      env: { MUSE_API_TOKEN: WRITE_KEY },
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
      resolveSystemOwnerId: async () => OWNER_ID,
    });

    await withTestApp(
      (app) => {
        app.use(express.json());
        app.use(apiRouter);
        app.use(museRouter);
      },
      async (baseUrl) => {
        // 1. Missing explicit slug blocked (400)
        const missingSlugRes = await fetch(`${baseUrl}/api/ashista/articles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'スラッグ未入力記事',
            slug: '',
            requireExplicitSlug: true,
            bodyHtml: '<p>本文</p>',
          }),
        });
        assert.equal(missingSlugRes.status, 400);
        assert.equal((await missingSlugRes.json()).code, 'INVALID_SLUG');

        // 2. Invalid slug format blocked (400, never silently rewritten)
        const invalidSlugRes = await fetch(`${baseUrl}/api/ashista/articles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: '不正スラッグ記事',
            slug: 'Invalid_Slug_2026',
            requireExplicitSlug: true,
            bodyHtml: '<p>本文</p>',
          }),
        });
        assert.equal(invalidSlugRes.status, 400);
        assert.equal((await invalidSlugRes.json()).code, 'INVALID_SLUG');

        // 3. Duplicate slug blocked (409, never silently renamed)
        const dupSlugRes = await fetch(`${baseUrl}/api/ashista/articles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: '重複スラッグ記事',
            slug: 'ogaki-seizen-seiri-family',
            requireExplicitSlug: true,
            bodyHtml: '<p>本文</p>',
          }),
        });
        assert.equal(dupSlugRes.status, 409);
        assert.equal((await dupSlugRes.json()).code, 'DUPLICATE_SLUG');

        // 4. Muse draft -> approve preserves exact slug verbatim
        const draftRes = await fetch(`${baseUrl}/api/muse/ashista/drafts/article`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Muse-Api-Key': WRITE_KEY,
          },
          body: JSON.stringify({
            title: 'フミ第10話連携記事',
            slug: 'ogaki-ninchisho-yobo-14nin',
            category: '大垣・西濃の暮らし情報',
            bodyHtml: '<p>認知症予防に関する記事です。</p>',
          }),
        });
        assert.equal(draftRes.status, 201);
        const draftJson: any = await draftRes.json();
        assert.equal(draftJson.article.slug, 'ogaki-ninchisho-yobo-14nin');

        const approveRes = await fetch(`${baseUrl}/api/muse/actions/${draftJson.approvalId}/approve`, {
          method: 'POST',
        });
        assert.equal(approveRes.status, 200);
        const approveJson: any = await approveRes.json();
        assert.equal(
          approveJson.publishedUrl,
          'https://ashista.mstcorp.info/blog/ogaki-ninchisho-yobo-14nin/',
        );

        // 5. Updating same article with its own slug succeeds (not treated as duplicate)
        const selfUpdateRes = await fetch(`${baseUrl}/api/ashista/articles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'ashista-existing-fumi-6',
            title: 'フミ第6話連携記事',
            slug: 'ogaki-seizen-seiri-family',
            requireExplicitSlug: true,
            bodyHtml: '<p>既存本文</p>',
            status: '公開',
            triggerDeploy: false,
          }),
        });
        assert.equal(selfUpdateRes.status, 200);
        assert.equal((await selfUpdateRes.json()).article.slug, 'ogaki-seizen-seiri-family');
      },
    );

    // 6. Verify 301 redirects for legacy auto-generated slugs
    const redirectsContent = readFileSync(path.resolve(process.cwd(), 'ashista/public/_redirects'), 'utf8');
    assert.ok(redirectsContent.includes('/blog/column-guide-pypo/ /blog/ogaki-seizen-seiri-family/ 301'));
    assert.ok(redirectsContent.includes('/blog/column-guide-5icx/ /blog/ogaki-ninchisho-yobo-14nin/ 301'));

    // 7. Verify /kaji-daiko/ page, unified spot pricing, and regular definition
    const kajiSource = readFileSync(path.resolve(process.cwd(), 'ashista/src/pages/kaji-daiko.astro'), 'utf8');
    assert.ok(kajiSource.includes('大垣市・瑞穂市の家事代行｜60分2,800円〜・高齢者から共働き世帯まで'));
    assert.ok(kajiSource.includes('60分から・大垣市内は交通費無料'));
    assert.ok(kajiSource.includes('親・高齢者の家事'));
    assert.ok(kajiSource.includes('共働き・子育て世帯の家事'));
    assert.ok(kajiSource.includes('1時間あたり2,000円お得'));
    assert.ok(kajiSource.includes('月5,600円〜'));
    assert.ok(kajiSource.includes('月22,400円〜'));
    assert.ok(kajiSource.includes('作業前に確認し、終わった場所を報告します'));
    assert.ok(kajiSource.includes('初回お試し・送迎が発生する場合'));
    assert.ok(kajiSource.includes('2,800円'));
    assert.ok(kajiSource.includes('3,800円'));
    assert.ok(kajiSource.includes('4,800円'));
    assert.ok(kajiSource.includes('5,800円'));
    assert.ok(kajiSource.includes('介護保険ヘルパーとの違い'));
    assert.ok(kajiSource.includes('FAQPage'));
    assert.ok(kajiSource.includes("'@type': 'Service'"));

    const indexSource = readFileSync(path.resolve(process.cwd(), 'ashista/src/pages/index.astro'), 'utf8');
    const pricingSource = readFileSync(path.resolve(process.cwd(), 'ashista/src/pages/pricing.astro'), 'utf8');
    const footerSource = readFileSync(path.resolve(process.cwd(), 'ashista/src/components/Footer.astro'), 'utf8');
    const siteSource = readFileSync(path.resolve(process.cwd(), 'ashista/src/data/site.ts'), 'utf8');
    assert.ok(indexSource.includes('href="/kaji-daiko/"'));
    assert.ok(indexSource.includes('介護保険では届かない'));
    assert.ok(footerSource.includes('href="/kaji-daiko/"'));
    assert.ok(pricingSource.includes('<span>└ 送迎が発生する場合</span>'));
    assert.ok(!pricingSource.includes('定期と同額・{SITE.pricing.transportSurcharge}'));
    assert.ok(!pricingSource.includes('ご希望の方には訪問後の様子をメール等でお知らせいたします。'));
    assert.ok(pricingSource.includes('月に2回以上なら<span class="text-ashista-600">1時間あたり2,000円お得</span>'));
    assert.ok(pricingSource.includes('月5,600'));
    assert.ok(pricingSource.includes('月22,400'));
    assert.ok(pricingSource.includes('作業前に優先箇所を確認し、終わった場所を丁寧にご報告します'));
    assert.ok(siteSource.includes("regularCondition: '月2回以上の継続契約'"));
    assert.ok(siteSource.includes("trialCondition: '初回1回のみ・1週間以内の定期申込で定期料金適用'"));
    assert.ok(siteSource.includes("trialWithTransport: '1,900円（税込）/ 30分'"));
    assert.ok(siteSource.includes("trialWithTransport60: '3,800円（税込）'"));
    assert.ok(siteSource.includes("spot: '2,400円（税込）/ 30分'"));
    assert.ok(siteSource.includes("spotWithTransport: '2,900円（税込）/ 30分'"));
    assert.ok(siteSource.includes('既にスポットで予約済み・見積もり済みの案件は、旧料金にて対応いたします。'));
  });
});
