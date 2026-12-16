import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
import http from 'node:http';
import { createAshistaApiRouter, createAshistaWebhookRouter } from '../server/ashistaRouter';
import {
  ASHISTA_ARTICLE_RECORD_TYPE,
  isAshistaAfterHoursJst,
  processAshistaLineWebhookEvent,
  verifyLineWebhookSignature,
} from '../server/ashistaService';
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
      },
    );
  });
});
