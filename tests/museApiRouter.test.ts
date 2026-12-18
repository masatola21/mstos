import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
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
    private upsertRows: any[] = [];
    private updatePatch: Record<string, any> | null = null;

    constructor(table: string) {
      this.table = table;
      if (!tables[table]) tables[table] = [];
    }

    private returnRows = false;

    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (this.pendingOp === 'select') this.pendingOp = 'select';
      this.returnRows = true;
      this.wantCount = Boolean(opts?.count);
      this.headOnly = Boolean(opts?.head);
      return this;
    }

    eq(col: string, val: any) {
      if (this.table === 'products' && col === 'owner_id') {
        throw new Error('column products.owner_id does not exist');
      }
      this.filters.push((row) => {
        const [root, jsonKey] = col.split('->>');
        const actual = jsonKey ? row?.[root]?.[jsonKey] : row?.[col];
        return actual === val;
      });
      return this;
    }

    or(expr: string) {
      const clauses = expr.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
      this.filters.push((row) =>
        clauses.some((clause) => {
          const inMatch = clause.match(/^([a-zA-Z0-9_]+)\.in\.\((.*)\)$/);
          if (inMatch) {
            const [, col, rawVals] = inMatch;
            const set = new Set(rawVals.split(',').map((v) => v.trim()));
            return set.has(String(row?.[col] ?? ''));
          }
          const isNullMatch = clause.match(/^([a-zA-Z0-9_]+)\.is\.null$/);
          if (isNullMatch) {
            const [, col] = isNullMatch;
            return row?.[col] === null || row?.[col] === undefined;
          }
          const eqMatch = clause.match(/^([a-zA-Z0-9_]+)\.eq\.(.+)$/);
          if (eqMatch) {
            const [, col, val] = eqMatch;
            return String(row?.[col] ?? '') === val;
          }
          return true;
        }),
      );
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
      this.upsertRows = Array.isArray(rows) ? rows : [rows];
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
      if (this.pendingOp === 'insert') {
        const inserted = this.upsertRows.map((row) => structuredClone(row));
        list.push(...inserted);
        return { data: this.returnRows ? inserted : null, error: null };
      }
      if (this.pendingOp === 'upsert') {
        for (const row of this.upsertRows) {
          const idx = list.findIndex((r) => {
            if (row.scenario_id !== undefined && row.owner_id !== undefined) {
              return r.scenario_id === row.scenario_id && r.owner_id === row.owner_id;
            }
            if (row.id !== undefined && row.user_id !== undefined) {
              return r.id === row.id && r.user_id === row.user_id;
            }
            if (row.id !== undefined) {
              return r.id === row.id;
            }
            return false;
          });
          const cloned = structuredClone(row);
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...cloned };
          } else {
            list.push(cloned);
          }
        }
        return { data: this.upsertRows, error: null };
      }

      if (this.pendingOp === 'update') {
        const updatedRows: any[] = [];
        for (let i = 0; i < list.length; i += 1) {
          if (this.filters.every((fn) => fn(list[i]))) {
            list[i] = { ...list[i], ...structuredClone(this.updatePatch) };
            updatedRows.push(structuredClone(list[i]));
          }
        }
        return { data: this.returnRows ? updatedRows : null, error: null };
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
          String(a?.[col] ?? '') < String(b?.[col] ?? '') ? -1 * dir : String(a?.[col] ?? '') > String(b?.[col] ?? '') ? 1 * dir : 0,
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

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use(router);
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

describe('Muse Integration API Router', () => {
  const OWNER_ID = '11111111-1111-1111-1111-111111111111';
  const SECRET_TOKEN = 'test-muse-token-12345';

  it('returns 503 when Muse API token is unconfigured on server', async () => {
    const db = createInMemorySupabase({});
    const router = createMuseApiRouter({
      supabase: db,
      env: {},
      resolveSystemOwnerId: async () => OWNER_ID,
    });

    await withTestServer(router, async (baseUrl) => {
      const statusRes = await fetch(`${baseUrl}/api/muse/status`);
      assert.equal(statusRes.status, 200);
      const statusJson: any = await statusRes.json();
      assert.equal(statusJson.enabled, false);

      const summaryRes = await fetch(`${baseUrl}/api/muse/summary`);
      assert.equal(summaryRes.status, 503);
    });
  });

  it('supports summary, knowledge, and full draft -> approve -> publish flow with API key auth', async () => {
    const db = createInMemorySupabase({
      products: [
        {
          id: 'prod-1',
          owner_id: OWNER_ID,
          name: '経営改善顧問',
          archetype: 'consulting',
          price: 100000,
          status: 'active',
          summary: '中小企業の粗利改善',
        },
      ],
      customer_contracts: [],
      customer_invoices: [],
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_user_preferences: [
        {
          user_id: OWNER_ID,
          top_goal: '年間顧問社数30社達成',
          user_profile: { companyProfile: { companyName: 'MSTコンサルティング', websiteUrl: 'https://corp.mstcorp.info' } },
        },
      ],
      mst_ai_acquisition_records: [
        {
          user_id: OWNER_ID,
          id: 'mst_official_corporate_hp',
          record_type: 'media',
          title: 'MST公式HP',
          payload: {
            url: 'https://corp.mstcorp.info',
            mediaUrl: 'https://corp.mstcorp.info/media',
            vercelDeployHook: 'https://example.com/deploy',
            cms: 'Astro',
          },
        },
      ],
      mst_ai_knowledge_items: [
        {
          user_id: OWNER_ID,
          id: 'know-1',
          title: '大垣・西濃の中小企業支援方針',
          category: 'business',
          content: '小さな会社のDXと利益改善を重視する。',
          tags: ['DX', '利益改善'],
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          payload: {},
        },
      ],
      mst_ai_activity_logs: [],
    });

    const router = createMuseApiRouter({
      supabase: db,
      env: { MUSE_API_TOKEN: SECRET_TOKEN },
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === 'https://example.com/deploy') return new Response('', { status: 200 });
      if (url.startsWith('https://corp.mstcorp.info/media/')) return new Response('<html>published</html>', { status: 200 });
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
    await withTestServer(router, async (baseUrl) => {
      // Unauthorized without header
      const unauthRes = await fetch(`${baseUrl}/api/muse/summary`);
      assert.equal(unauthRes.status, 401);

      // GET /api/muse/summary with X-Muse-Api-Key
      const summaryRes = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': SECRET_TOKEN },
      });
      assert.equal(summaryRes.status, 200);
      const summaryJson: any = await summaryRes.json();
      assert.equal(summaryJson.success, true);
      assert.equal(summaryJson.business.companyName, 'MSTコンサルティング');
      assert.equal(summaryJson.products.length, 1);

      // GET /api/muse/knowledge with Authorization: Bearer
      const knowRes = await fetch(`${baseUrl}/api/muse/knowledge`, {
        headers: { Authorization: `Bearer ${SECRET_TOKEN}` },
      });
      assert.equal(knowRes.status, 200);
      const knowJson: any = await knowRes.json();
      assert.equal(knowJson.success, true);
      assert.equal(knowJson.items.length, 1);
      assert.equal(knowJson.items[0].title, '大垣・西濃の中小企業支援方針');

      // POST /api/muse/drafts/article creates draft + pending approval
      const draftRes = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SECRET_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: '小さな会社のDX入門ガイド',
          body: '## はじめに\n小さな会社のDXは業務棚卸しから始めましょう。',
          category: 'IT・DX・AI活用',
          slug: 'small-company-dx-intro',
          keyword: '小さな会社のDX',
          metaDescription: '中小企業向けのDX推進ステップを解説します。',
        }),
      });
      assert.equal(draftRes.status, 201);
      const draftJson: any = await draftRes.json();
      assert.equal(draftJson.success, true);
      assert.equal(draftJson.status, '下書き');
      assert.equal(draftJson.approvalStatus, 'pending');
      assert.ok(draftJson.articleId);
      assert.ok(draftJson.approvalId);

      // Verify draft row & pending approval row exist in DB
      const draftRow = db.tables.mst_ai_acquisition_records.find((r: any) => r.id === draftJson.articleId);
      assert.equal(draftRow.status, '下書き');
      assert.equal(draftRow.payload.source, 'muse');

      // OS UI fetches pending Muse actions
      const actionsRes = await fetch(`${baseUrl}/api/muse/actions`);
      assert.equal(actionsRes.status, 200);
      const actionsJson: any = await actionsRes.json();
      const pendingAction = actionsJson.actions.find((a: any) => a.id === draftJson.approvalId);
      assert.ok(pendingAction);
      assert.equal(pendingAction.status, 'pending');
      assert.equal(pendingAction.actionType, 'article_publish');

      // OS UI approves -> publishes article
      const approveRes = await fetch(`${baseUrl}/api/muse/actions/${encodeURIComponent(draftJson.approvalId)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: '内容OK、公開します' }),
      });
      assert.equal(approveRes.status, 200);
      const approveJson: any = await approveRes.json();
      assert.equal(approveJson.success, true);
      assert.equal(approveJson.actionType, 'article_publish');
      assert.equal(approveJson.publishedUrl, 'https://corp.mstcorp.info/media/small-company-dx-intro/');

      // Verify DB records updated to 公開 and approved
      const publishedRow = db.tables.mst_ai_acquisition_records.find((r: any) => r.id === draftJson.articleId);
      assert.equal(publishedRow.status, '公開');
      assert.equal(publishedRow.payload.publishStatus, '公開');
      assert.equal(publishedRow.payload.publishedUrl, 'https://corp.mstcorp.info/media/small-company-dx-intro/');

      const resolvedApproval = db.tables.mst_ai_approvals.find((a: any) => a.id === draftJson.approvalId);
      assert.equal(resolvedApproval.status, 'approved');

      const duplicateDraftRes = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SECRET_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: '小さな会社のDX入門ガイド',
          body: '## はじめに\n小さな会社のDXは業務棚卸しから始めましょう。',
          category: 'IT・DX・AI活用',
          slug: 'small-company-dx-intro',
          keyword: '小さな会社のDX',
          metaDescription: '中小企業向けのDX推進ステップを解説します。',
        }),
      });
      assert.equal(duplicateDraftRes.status, 200);
      const duplicateDraftJson: any = await duplicateDraftRes.json();
      assert.equal(duplicateDraftJson.articleId, draftJson.articleId);
      assert.equal(duplicateDraftJson.alreadyPublished, true);
      assert.equal(db.tables.mst_ai_acquisition_records.filter((r: any) => r.record_type === 'article').length, 1);
      assert.equal(db.tables.mst_ai_approvals.filter((a: any) => a.source_automation_id === 'muse_api').length, 1);
    });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports issuing, registering custom token, authenticating, and revoking DB-stored Muse token without env vars', async () => {
    const db = createInMemorySupabase({
      products: [],
      customer_contracts: [],
      customer_invoices: [],
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_user_preferences: [
        {
          user_id: OWNER_ID,
          top_goal: 'テスト目標',
          user_profile: { companyProfile: { companyName: 'MSTテスト株式会社', websiteUrl: 'https://corp.mstcorp.info' } },
        },
      ],
      mst_ai_acquisition_records: [],
      mst_ai_knowledge_items: [],
      mst_ai_activity_logs: [],
    });

    const router = createMuseApiRouter({
      supabase: db,
      env: {},
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    await withTestServer(router, async (baseUrl) => {
      // Initially standby
      const initialStatus: any = await (await fetch(`${baseUrl}/api/muse/status`)).json();
      assert.equal(initialStatus.enabled, false);
      assert.equal(initialStatus.mode, 'standby');

      // Generate token via OS UI endpoint
      const genRes = await fetch(`${baseUrl}/api/muse/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'generate' }),
      });
      assert.equal(genRes.status, 200);
      const genJson: any = await genRes.json();
      assert.equal(genJson.success, true);
      assert.equal(genJson.generated, true);
      assert.ok(String(genJson.token).startsWith('mst_muse_'));

      // Ensure DB stores hash only, never plaintext token
      const storedRow = db.tables.mst_ai_acquisition_records.find((r: any) => r.id === 'muse_integration_config');
      assert.ok(storedRow);
      assert.equal(storedRow.record_type, 'muse_config');
      assert.ok(/^[a-f0-9]{64}$/.test(storedRow.payload.tokenHash));
      assert.equal(JSON.stringify(storedRow).includes(genJson.token), false);

      // Public /api/muse/status becomes configured without leaking hash or hint
      const configuredStatus: any = await (await fetch(`${baseUrl}/api/muse/status`)).json();
      assert.equal(configuredStatus.enabled, true);
      assert.equal(configuredStatus.mode, 'configured');
      assert.equal(configuredStatus.hasDbToken, true);
      assert.equal(configuredStatus.dbTokenHint, undefined);
      assert.equal(configuredStatus.tokenHash, undefined);

      // Generated token authenticates external Muse calls
      const sumRes = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': genJson.token },
      });
      assert.equal(sumRes.status, 200);

      // Invalid token rejected with 401
      const badRes = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': 'wrong-token-value-1234' },
      });
      assert.equal(badRes.status, 401);

      // Too-short custom token rejected with 400
      const shortRes = await fetch(`${baseUrl}/api/muse/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'custom', token: 'short' }),
      });
      assert.equal(shortRes.status, 400);

      // Overwrite with custom shared token
      const customSecret = 'muse-shared-secret-token-987654';
      const customRes = await fetch(`${baseUrl}/api/muse/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'custom', token: customSecret }),
      });
      assert.equal(customRes.status, 200);
      const customJson: any = await customRes.json();
      assert.equal(customJson.generated, false);
      assert.equal(customJson.token, undefined);
      assert.equal(customJson.tokenHint, '****7654');

      // Old token no longer works, new custom token works
      const oldTokenRes = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': genJson.token },
      });
      assert.equal(oldTokenRes.status, 401);

      const newTokenDraftRes = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${customSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'OS登録トークン経由のテスト記事',
          body: '本文テストです。',
        }),
      });
      assert.equal(newTokenDraftRes.status, 201);

      // Revoke token returns to standby / 503
      const delRes = await fetch(`${baseUrl}/api/muse/token`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);

      const afterDeleteStatus: any = await (await fetch(`${baseUrl}/api/muse/status`)).json();
      assert.equal(afterDeleteStatus.enabled, false);

      const afterDeleteSummary = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { Authorization: `Bearer ${customSecret}` },
      });
      assert.equal(afterDeleteSummary.status, 503);
    });
  });

  it('enforces read/write key scopes, mandatory approval flow, lastUsedAt tracking, /api/muse/test, and JSON 404 fallback', async () => {
    const db = createInMemorySupabase({
      products: [
        {
          id: 'prod-1',
          owner_id: OWNER_ID,
          name: '顧問サービス',
          archetype: 'consulting',
          price: 150000,
          status: 'active',
        },
      ],
      customer_contracts: [],
      customer_invoices: [],
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_user_preferences: [
        {
          user_id: OWNER_ID,
          top_goal: '売上拡大',
          user_profile: { companyProfile: { companyName: 'MSTテスト法人', websiteUrl: 'https://corp.mstcorp.info' } },
        },
      ],
      mst_ai_acquisition_records: [],
      mst_ai_knowledge_items: [],
      mst_ai_activity_logs: [],
    });

    const router = createMuseApiRouter({
      supabase: db,
      env: {},
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    await withTestServer(router, async (baseUrl) => {
      // Unknown /api/muse/* returns JSON 404
      const unknownRes = await fetch(`${baseUrl}/api/muse/non-existent-route`);
      assert.equal(unknownRes.status, 404);
      const unknownJson: any = await unknownRes.json();
      assert.equal(unknownJson.success, false);

      // Issue read key and write key separately
      const issueReadRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'read' }),
      });
      assert.equal(issueReadRes.status, 200);
      const readKeyJson: any = await issueReadRes.json();
      assert.equal(readKeyJson.scope, 'read');
      assert.ok(String(readKeyJson.token).startsWith('mst_muse_ro_'));

      const issueWriteRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'write' }),
      });
      assert.equal(issueWriteRes.status, 200);
      const writeKeyJson: any = await issueWriteRes.json();
      assert.equal(writeKeyJson.scope, 'write');
      assert.ok(String(writeKeyJson.token).startsWith('mst_muse_rw_'));

      // Status reflects both keys without hints and initial null lastUsedAt
      const statusBefore: any = await (await fetch(`${baseUrl}/api/muse/status`)).json();
      assert.equal(statusBefore.enabled, true);
      assert.equal(statusBefore.hasReadKey, true);
      assert.equal(statusBefore.hasWriteKey, true);
      assert.equal(statusBefore.lastUsedAt, null);

      // Read key works for GET summary, knowledge, articles
      const readSummary = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': readKeyJson.token },
      });
      assert.equal(readSummary.status, 200);

      const readKnowledge = await fetch(`${baseUrl}/api/muse/knowledge`, {
        headers: { 'X-Muse-Api-Key': readKeyJson.token },
      });
      assert.equal(readKnowledge.status, 200);

      const readArticles = await fetch(`${baseUrl}/api/muse/articles`, {
        headers: { 'X-Muse-Api-Key': readKeyJson.token },
      });
      assert.equal(readArticles.status, 200);

      // Read key is rejected (403) for write endpoints
      const readWriteAttemptArticle = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': readKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: '禁止テスト', body: '本文' }),
      });
      assert.equal(readWriteAttemptArticle.status, 403);

      const readWriteAttemptKnowledge = await fetch(`${baseUrl}/api/muse/knowledge`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': readKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: '禁止ナレッジ', content: '本文' }),
      });
      assert.equal(readWriteAttemptKnowledge.status, 403);

      // Write key executes immediately on chat approval (autoPublish/autoApply/chatApproved) and logs audit history
      const writePublishRes = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': writeKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'チャット承認テスト記事',
          body: '本文です',
          autoPublish: true,
          publishNow: true,
        }),
      });
      assert.equal(writePublishRes.status, 201);
      const writePublishJson: any = await writePublishRes.json();
      assert.equal(writePublishJson.status, '公開');
      assert.equal(writePublishJson.approvalStatus, 'approved');
      assert.equal(writePublishJson.approvedVia, 'chat');

      // Explicit requireApproval/draftOnly still queues pending approval in OS UI
      const writeDraftRes = await fetch(`${baseUrl}/api/muse/drafts/article`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': writeKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'OS確認待ち下書き記事',
          body: '下書き本文です',
          requireApproval: true,
        }),
      });
      assert.equal(writeDraftRes.status, 201);
      const writeDraftJson: any = await writeDraftRes.json();
      assert.equal(writeDraftJson.status, '下書き');
      assert.equal(writeDraftJson.approvalStatus, 'pending');

      const writeKnowRes = await fetch(`${baseUrl}/api/muse/knowledge`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': writeKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'チャット承認ナレッジ',
          content: 'ナレッジ内容',
          autoApply: true,
        }),
      });
      assert.equal(writeKnowRes.status, 201);
      const writeKnowJson: any = await writeKnowRes.json();
      assert.equal(writeKnowJson.status, 'applied');
      assert.equal(writeKnowJson.approvalStatus, 'approved');
      assert.equal(writeKnowJson.approvedVia, 'chat');
      assert.ok(db.tables.mst_ai_knowledge_items.some((k: any) => k.title === 'チャット承認ナレッジ'));

      const pendingKnowRes = await fetch(`${baseUrl}/api/muse/knowledge`, {
        method: 'POST',
        headers: {
          'X-Muse-Api-Key': writeKeyJson.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: '手動承認待ちナレッジ',
          content: '下書き内容',
          requireApproval: true,
        }),
      });
      assert.equal(pendingKnowRes.status, 201);
      const pendingKnowJson: any = await pendingKnowRes.json();
      assert.equal(pendingKnowJson.status, 'pending_approval');

      // lastUsedAt is updated and visible on /api/muse/status and /api/muse/keys
      const statusAfter: any = await (await fetch(`${baseUrl}/api/muse/status`)).json();
      assert.ok(statusAfter.lastUsedAt);
      assert.ok(statusAfter.readKey.lastUsedAt);
      assert.ok(statusAfter.writeKey.lastUsedAt);

      const keysRes = await fetch(`${baseUrl}/api/muse/keys`);
      assert.equal(keysRes.status, 200);
      const keysJson: any = await keysRes.json();
      assert.ok(keysJson.lastUsedAt);
      assert.equal(keysJson.readKey.configured, true);
      assert.equal(keysJson.writeKey.configured, true);

      // Connection test works when OS UI sends Authorization: Bearer <Supabase JWT>
      const uiTestRes = await fetch(`${baseUrl}/api/muse/test`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_supabase_user_jwt.signature',
        },
      });
      assert.equal(uiTestRes.status, 200);
      const uiTestJson: any = await uiTestRes.json();
      assert.equal(uiTestJson.ok, true);
      assert.equal(uiTestJson.reason, 'ok');
      assert.equal(uiTestJson.message, '接続テスト成功');
      assert.equal(uiTestJson.readResult?.ok, true);
      assert.equal(uiTestJson.writeResult?.ok, true);
      assert.equal(JSON.stringify(uiTestJson).includes(readKeyJson.token), false);
      assert.equal(JSON.stringify(uiTestJson).includes(writeKeyJson.token), false);

      const extTestRes = await fetch(`${baseUrl}/api/muse/test`, {
        method: 'POST',
        headers: { 'X-Muse-Api-Key': readKeyJson.token },
      });
      assert.equal(extTestRes.status, 200);
      const extTestJson: any = await extTestRes.json();
      assert.equal(extTestJson.ok, true);
      assert.equal(extTestJson.scope, 'read');
    });
  });

  it('uses current products schema without owner_id and verifies per-scope read/write API authentication in /api/muse/test', async () => {
    const db = createInMemorySupabase({
      products: [
        {
          id: 'prod-real-1',
          product_name: '月額顧問プラン',
          product_type: '顧問・伴走支援',
          initial_fee: 100000,
          monthly_fee: 150000,
          description: '経営数値と実行を月次で伴走支援',
          status: 'active',
        },
      ],
      customer_contracts: [],
      customer_invoices: [],
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_user_preferences: [
        {
          user_id: OWNER_ID,
          top_goal: '年間契約20社',
          user_profile: { companyProfile: { companyName: 'MST株式会社', websiteUrl: 'https://corp.mstcorp.info' } },
        },
      ],
      mst_ai_acquisition_records: [],
      mst_ai_knowledge_items: [],
      mst_ai_activity_logs: [],
    });

    const router = createMuseApiRouter({
      supabase: db,
      env: {},
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    await withTestServer(router, async (baseUrl) => {
      const readRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'read' }),
      });
      const readIssued: any = await readRes.json();

      const writeRes = await fetch(`${baseUrl}/api/muse/keys/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'write' }),
      });
      const writeIssued: any = await writeRes.json();

      // Saved-key connection test without sending plaintext tokens succeeds without products.owner_id
      const savedTestRes = await fetch(`${baseUrl}/api/muse/test`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_supabase_user_jwt.signature',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      assert.equal(savedTestRes.status, 200);
      const savedTestJson: any = await savedTestRes.json();
      assert.equal(savedTestJson.ok, true);
      assert.equal(savedTestJson.reason, 'ok');
      assert.equal(savedTestJson.message, '接続テスト成功');
      assert.equal(savedTestJson.readResult?.ok, true);
      assert.equal(savedTestJson.writeResult?.ok, true);

      // Summary also works on current products schema
      const sumRes = await fetch(`${baseUrl}/api/muse/summary`, {
        headers: { 'X-Muse-Api-Key': readIssued.token },
      });
      assert.equal(sumRes.status, 200);
      const sumJson: any = await sumRes.json();
      assert.equal(sumJson.products.length, 1);
      assert.equal(sumJson.products[0].name, '月額顧問プラン');
      assert.equal(sumJson.products[0].salesMonthlyFee, 150000);

      // Passing explicit tokens tests actual scope auth: read key cannot authenticate as write key
      const swappedScopeRes = await fetch(`${baseUrl}/api/muse/test`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_supabase_user_jwt.signature',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          readToken: readIssued.token,
          writeToken: readIssued.token,
        }),
      });
      assert.equal(swappedScopeRes.status, 200);
      const swappedScopeJson: any = await swappedScopeRes.json();
      assert.equal(swappedScopeJson.ok, false);
      assert.equal(swappedScopeJson.reason, 'auth_failed');
      assert.equal(swappedScopeJson.readResult?.ok, true);
      assert.equal(swappedScopeJson.writeResult?.ok, false);
      assert.equal(swappedScopeJson.writeResult?.status, 'auth_failed');

      // Passing valid readToken and writeToken passes both scopes cleanly
      const bothTokensRes = await fetch(`${baseUrl}/api/muse/test`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_supabase_user_jwt.signature',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          readToken: readIssued.token,
          writeToken: writeIssued.token,
        }),
      });
      assert.equal(bothTokensRes.status, 200);
      const bothTokensJson: any = await bothTokensRes.json();
      assert.equal(bothTokensJson.ok, true);
      assert.equal(bothTokensJson.message, '接続テスト成功');
      assert.equal(bothTokensJson.readResult?.ok, true);
      assert.equal(bothTokensJson.writeResult?.ok, true);
      assert.equal(JSON.stringify(bothTokensJson).includes(readIssued.token), false);
      assert.equal(JSON.stringify(bothTokensJson).includes(writeIssued.token), false);
    });
  });

  it('executes email send, tasks, reminders, inbox confirm, prospects, and marketing automations directly on chat approval while recording OS audit history', async () => {
    const db = createInMemorySupabase({
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_activity_logs: [],
      mst_ai_user_preferences: [{ user_id: OWNER_ID, user_profile: {} }],
      mst_ai_acquisition_records: [],
      mst_ai_knowledge_items: [],
      companies: [],
      prospects: [],
      contacts: [
        {
          id: 'con-active-1',
          owner_id: OWNER_ID,
          full_name: '田中 太郎',
          email: 'tanaka@example.com',
          email_consent_status: 'opted_in',
        },
        {
          id: 'con-optout-1',
          owner_id: OWNER_ID,
          full_name: '拒否 花子',
          email: 'optout@example.com',
          email_consent_status: 'opted_out',
        },
      ],
      communication_outbox: [],
      email_inbox_messages: [
        {
          id: 'eml-1',
          owner_id: OWNER_ID,
          from_email: 'client@example.com',
          to_emails: ['contact@mstcorp.info'],
          subject: 'ご相談',
          text_body: '日程を相談したいです',
          received_at: '2026-12-18T01:00:00Z',
          is_read: false,
        },
      ],
      line_inbox_messages: [
        {
          id: 'line-msg-1',
          owner_id: OWNER_ID,
          line_user_id: 'U123456',
          direction: 'inbound',
          body: '資料を拝見しました',
          received_at: '2026-12-18T02:00:00Z',
          status: 'received',
        },
      ],
      diagnosis_submissions: [
        {
          id: 'sub-1',
          form_id: 'form-1',
          company_name: '株式会社テスト',
          respondent_name: '鈴木',
          respondent_email: 'suzuki@example.com',
          status: 'received',
          submitted_at: '2026-12-18T03:00:00Z',
          created_at: '2026-12-18T03:00:00Z',
        },
      ],
      marketing_automation_scenarios: [],
      line_auto_reply_templates: [],
      automation_controls: [],
    });

    let triggeredScenarioId = '';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.resend.com/emails') {
        return new Response(JSON.stringify({ id: 'resend-msg-999' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const router = createMuseApiRouter({
      supabase: db,
      env: {
        RESEND_API_KEY: 're_test_key',
        RESEND_FROM_EMAIL: 'MST <contact@mstcorp.info>',
      },
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
      onTriggerAutomationScenario: async ({ scenarioId }) => {
        triggeredScenarioId = scenarioId;
        return { queued: 2 };
      },
    });

    try {
      await withTestServer(router, async (baseUrl) => {
        const readKeyJson: any = await (
          await fetch(`${baseUrl}/api/muse/keys/issue`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'read' }),
          })
        ).json();
        const writeKeyJson: any = await (
          await fetch(`${baseUrl}/api/muse/keys/issue`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'write' }),
          })
        ).json();

        const readHeaders = { 'X-Muse-Api-Key': readKeyJson.token };
        const writeHeaders = {
          'X-Muse-Api-Key': writeKeyJson.token,
          'Content-Type': 'application/json',
        };

        // Read key is rejected on write operational endpoints
        const blockedSend = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers: { ...readHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: 'tanaka@example.com', subject: 'NG', body: 'NG' }),
        });
        assert.equal(blockedSend.status, 403);

        // 1. Email Send (chat approved)
        const sendRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            to: 'tanaka@example.com',
            subject: 'ご面談日程のご確認',
            body: '田中様、いつもありがとうございます。',
            chatApproved: true,
          }),
        });
        assert.equal(sendRes.status, 200);
        const sendJson: any = await sendRes.json();
        assert.equal(sendJson.status, 'sent');
        assert.equal(sendJson.approvedVia, 'chat');
        assert.equal(sendJson.providerMessageId, 'resend-msg-999');
        assert.equal(db.tables.communication_outbox.length, 1);

        // Opted-out contact is blocked (409)
        const optoutRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            to: 'optout@example.com',
            subject: '案内',
            body: 'テスト',
          }),
        });
        assert.equal(optoutRes.status, 409);

        // 2. Tasks CRUD
        const taskRes = await fetch(`${baseUrl}/api/muse/tasks`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            title: '見積書を最終確認する',
            priority: 'high',
            dueDate: '2026-12-20',
          }),
        });
        assert.equal(taskRes.status, 201);
        const taskJson: any = await taskRes.json();
        assert.equal(taskJson.approvedVia, 'chat');

        const patchTaskRes = await fetch(`${baseUrl}/api/muse/tasks/${taskJson.id}`, {
          method: 'PATCH',
          headers: writeHeaders,
          body: JSON.stringify({ status: 'completed' }),
        });
        assert.equal(patchTaskRes.status, 200);
        assert.equal((await patchTaskRes.json()).status, 'completed');

        // 3. Reminders CRUD
        const remRes = await fetch(`${baseUrl}/api/muse/reminders`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            title: '田中様へフォロー電話',
            remindAt: '2026-12-21T10:00:00Z',
          }),
        });
        assert.equal(remRes.status, 201);
        const remJson: any = await remRes.json();
        assert.equal(remJson.approvedVia, 'chat');
        const listRemJson: any = await (await fetch(`${baseUrl}/api/muse/reminders`, { headers: readHeaders })).json();
        assert.equal(listRemJson.count, 1);

        // 4. Inbox read & confirm across email, line, forms
        const inboxJson: any = await (await fetch(`${baseUrl}/api/muse/inbox`, { headers: readHeaders })).json();
        assert.equal(inboxJson.summary.emailUnreadCount, 1);
        assert.equal(inboxJson.summary.lineUnreadCount, 1);
        assert.equal(inboxJson.summary.formsUnhandledCount, 1);

        const confirmEmail = await fetch(`${baseUrl}/api/muse/inbox/confirm`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({ channel: 'email', id: 'eml-1' }),
        });
        assert.equal(confirmEmail.status, 200);
        assert.equal(db.tables.email_inbox_messages[0].is_read, true);

        const confirmLine = await fetch(`${baseUrl}/api/muse/inbox/confirm`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({ channel: 'line', lineUserId: 'U123456' }),
        });
        assert.equal(confirmLine.status, 200);
        assert.equal(db.tables.line_inbox_messages[0].status, 'read');

        const confirmForm = await fetch(`${baseUrl}/api/muse/inbox/confirm`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({ channel: 'forms', id: 'sub-1' }),
        });
        assert.equal(confirmForm.status, 200);
        assert.equal(db.tables.diagnosis_submissions[0].status, 'reviewed');

        // 5. Prospects registration (companies + prospects + contacts)
        const prosRes = await fetch(`${baseUrl}/api/muse/prospects`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            companyName: '岐阜メディカル介護株式会社',
            industry: '介護・福祉',
            website: 'https://gifu-care.example.jp',
            email: 'info@gifu-care.example.jp',
            contactPerson: '山田 健一',
            aiScore: 92,
          }),
        });
        assert.equal(prosRes.status, 201);
        const prosJson: any = await prosRes.json();
        assert.equal(prosJson.approvedVia, 'chat');
        assert.equal(db.tables.companies.length, 1);
        assert.equal(db.tables.prospects.length, 1);
        assert.equal(db.tables.contacts.length, 3);

        // 6. LINE & Email Marketing Automations edit & activate
        const autoRes = await fetch(`${baseUrl}/api/muse/automations`, {
          method: 'POST',
          headers: writeHeaders,
          body: JSON.stringify({
            id: 'scn-care-followup',
            name: '介護施設向けフォロー配信',
            trigger: 'lead_created',
            channel: 'both',
            emailSubject: '経営改善資料のご案内',
            emailBody: '資料をお送りします。',
            messageBody: 'LINEでも資料をお送りします！',
            automationEnabled: true,
            runNow: true,
          }),
        });
        assert.equal(autoRes.status, 200);
        const autoJson: any = await autoRes.json();
        assert.equal(autoJson.approvedVia, 'chat');
        assert.equal(autoJson.scenario.automationEnabled, true);
        assert.equal(autoJson.triggerQueued, 2);
        assert.equal(triggeredScenarioId, 'scn-care-followup');

        // OS approvals screen keeps audit history for all chat-approved executions
        const actionsJson: any = await (await fetch(`${baseUrl}/api/muse/actions`)).json();
        const chatApprovedActions = (actionsJson.actions || []).filter((a: any) => a.status === 'approved' && a.approvedVia === 'chat');
        assert.ok(chatApprovedActions.length >= 7);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('enforces single-step chat approval binding, REAPPROVAL_REQUIRED on edits, expiry, double-execution block, and CONFIRMATION_REQUIRED on rich menu / DELETE', async () => {
    const db = createInMemorySupabase({
      mst_ai_tasks: [],
      mst_ai_approvals: [],
      mst_ai_activity_logs: [],
      mst_ai_user_preferences: [
        {
          user_id: OWNER_ID,
          user_profile: { companyProfile: { companyName: 'MST法人', websiteUrl: 'https://corp.mstcorp.info' } },
        },
      ],
      mst_ai_acquisition_records: [
        {
          user_id: OWNER_ID,
          id: 'mst_official_corporate_hp',
          record_type: 'media',
          title: 'MST公式HP',
          payload: {
            url: 'https://corp.mstcorp.info',
            mediaUrl: 'https://corp.mstcorp.info/media',
            cms: 'Astro',
          },
        },
      ],
      mst_ai_knowledge_items: [
        {
          user_id: OWNER_ID,
          id: 'know-del-1',
          title: '削除テスト用ナレッジ',
          category: 'business',
          content: '削除対象の本文',
          tags: [],
          created_at: '2026-12-18T00:00:00Z',
          updated_at: '2026-12-18T00:00:00Z',
          payload: {},
        },
      ],
      companies: [],
      prospects: [],
      contacts: [
        {
          id: 'con-bound-1',
          owner_id: OWNER_ID,
          full_name: '佐藤 健',
          email: 'sato@example.com',
          email_consent_status: 'opted_in',
        },
      ],
      communication_outbox: [],
      marketing_automation_scenarios: [],
      line_auto_reply_templates: [],
      automation_controls: [],
    });

    let resendCallCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.resend.com/emails') {
        resendCallCount += 1;
        return new Response(JSON.stringify({ id: `resend-bound-${resendCallCount}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://corp.mstcorp.info/media/')) {
        return new Response('<html>ok</html>', { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const router = createMuseApiRouter({
      supabase: db,
      env: {
        MUSE_API_TOKEN: SECRET_TOKEN,
        RESEND_API_KEY: 're_test_key',
        RESEND_FROM_EMAIL: 'MST <contact@mstcorp.info>',
      },
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    try {
      await withTestServer(router, async (baseUrl) => {
        const headers = {
          'X-Muse-Api-Key': SECRET_TOKEN,
          'Content-Type': 'application/json',
        };

        // 1. Issue bound chat-approval token for email send
        const draftRes = await fetch(`${baseUrl}/api/muse/chat-approvals/draft`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            actionType: 'email_send',
            draft: {
              to: 'sato@example.com',
              subject: '提案書のご送付',
              body: '提案金額は30万円です。',
              amount: 300000,
            },
          }),
        });
        assert.equal(draftRes.status, 201);
        const draftJson: any = await draftRes.json();
        assert.ok(draftJson.approvalToken);

        // Changing amount or body invalidates approval -> REAPPROVAL_REQUIRED
        const editedRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: 'sato@example.com',
            subject: '提案書のご送付',
            body: '提案金額は50万円です。',
            amount: 500000,
            approvalToken: draftJson.approvalToken,
          }),
        });
        assert.equal(editedRes.status, 409);
        const editedJson: any = await editedRes.json();
        assert.equal(editedJson.code, 'REAPPROVAL_REQUIRED');
        assert.equal(editedJson.requiresReapproval, true);
        assert.equal(resendCallCount, 0);

        // Executing exact approved payload succeeds immediately
        const execRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: 'sato@example.com',
            subject: '提案書のご送付',
            body: '提案金額は30万円です。',
            amount: 300000,
            approvalToken: draftJson.approvalToken,
          }),
        });
        assert.equal(execRes.status, 200);
        const execJson: any = await execRes.json();
        assert.equal(execJson.status, 'sent');
        assert.equal(resendCallCount, 1);

        // Reusing the same approval token is blocked -> DUPLICATE_EXECUTION_BLOCKED
        const reuseRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: 'sato@example.com',
            subject: '提案書のご送付',
            body: '提案金額は30万円です。',
            amount: 300000,
            approvalToken: draftJson.approvalToken,
          }),
        });
        assert.equal(reuseRes.status, 409);
        assert.equal((await reuseRes.json()).code, 'DUPLICATE_EXECUTION_BLOCKED');
        assert.equal(resendCallCount, 1);

        // 2. Expired token rejected -> APPROVAL_EXPIRED
        const expiredDraftRes = await fetch(`${baseUrl}/api/muse/chat-approvals/draft`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            actionType: 'email_send',
            draft: {
              to: 'sato@example.com',
              subject: '期限切れテスト',
              body: '本文',
            },
          }),
        });
        const expiredDraft: any = await expiredDraftRes.json();
        const storedExpired = db.tables.mst_ai_approvals.find((a: any) => a.id === expiredDraft.approvalId);
        storedExpired.payload.expiresAt = new Date(Date.now() - 60_000).toISOString();

        const expiredExecRes = await fetch(`${baseUrl}/api/muse/email/send`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: 'sato@example.com',
            subject: '期限切れテスト',
            body: '本文',
            approvalToken: expiredDraft.approvalToken,
          }),
        });
        assert.equal(expiredExecRes.status, 409);
        assert.equal((await expiredExecRes.json()).code, 'APPROVAL_EXPIRED');

        // 3. Bound automation edit detects segment change -> REAPPROVAL_REQUIRED
        const autoDraftRes = await fetch(`${baseUrl}/api/muse/chat-approvals/draft`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            actionType: 'automation_rule_change',
            draft: {
              id: 'scn-seg-1',
              name: 'リストAフォロー',
              audienceSegmentId: 'seg-a',
              automationEnabled: true,
            },
          }),
        });
        const autoDraft: any = await autoDraftRes.json();
        const autoChangedSegRes = await fetch(`${baseUrl}/api/muse/automations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: 'scn-seg-1',
            name: 'リストAフォロー',
            audienceSegmentId: 'seg-b',
            automationEnabled: true,
            approvalToken: autoDraft.approvalToken,
          }),
        });
        assert.equal(autoChangedSegRes.status, 409);
        assert.equal((await autoChangedSegRes.json()).code, 'REAPPROVAL_REQUIRED');

        // 4. High-impact (LINE rich menu) & DELETE require explicit confirmation -> 428 CONFIRMATION_REQUIRED
        const richMenuNoConfirm = await fetch(`${baseUrl}/api/muse/automations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            targetScope: 'ashista_line_rich_menu',
            name: '全友だちリッチメニュー更新',
          }),
        });
        assert.equal(richMenuNoConfirm.status, 428);
        assert.equal((await richMenuNoConfirm.json()).code, 'CONFIRMATION_REQUIRED');

        const deleteNoConfirm = await fetch(`${baseUrl}/api/muse/knowledge/know-del-1`, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({}),
        });
        assert.equal(deleteNoConfirm.status, 428);
        assert.equal((await deleteNoConfirm.json()).code, 'CONFIRMATION_REQUIRED');

        const deleteWithConfirm = await fetch(`${baseUrl}/api/muse/knowledge/know-del-1`, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ confirmedInChat: true }),
        });
        assert.equal(deleteWithConfirm.status, 200);
        assert.equal(db.tables.mst_ai_knowledge_items.length, 0);

        // 5. Direct article/knowledge endpoints execute immediately with 0 pending approvals left on OS screen
        const directArticleRes = await fetch(`${baseUrl}/api/muse/articles`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            title: 'チャット承認即公開ブログ',
            body: '本文です。',
            slug: 'chat-direct-blog',
          }),
        });
        assert.equal(directArticleRes.status, 201);
        const directArticleJson: any = await directArticleRes.json();
        assert.equal(directArticleJson.status, '公開');
        assert.equal(directArticleJson.approvalStatus, 'approved');

        const actionsJson: any = await (await fetch(`${baseUrl}/api/muse/actions`)).json();
        const nonDraftPending = (actionsJson.actions || []).filter(
          (a: any) => a.status === 'pending' && a.approvalStage !== 'chat_draft',
        );
        assert.equal(nonDraftPending.length, 0);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('allows deleting failed and already-succeeded execution history, enforces owner isolation, and blocks accidental publish retry', async () => {
    const OTHER_OWNER_ID = '22222222-2222-2222-2222-222222222222';
    const db = createInMemorySupabase({
      mst_ai_tasks: [],
      mst_ai_activity_logs: [],
      mst_ai_user_preferences: [],
      mst_ai_acquisition_records: [
        {
          id: 'art-draft-old',
          user_id: OWNER_ID,
          record_type: 'article',
          title: '別記事で公開済みの記事',
          status: '下書き',
          created_at: '2026-12-18T00:00:00Z',
          updated_at: '2026-12-18T00:00:00Z',
          payload: { source: 'muse', slug: 'already-published-slug', publishStatus: '下書き' },
        },
        {
          id: 'art-published-elsewhere',
          user_id: OWNER_ID,
          record_type: 'article',
          title: '別記事で公開済みの記事',
          status: '公開',
          created_at: '2026-12-18T01:00:00Z',
          updated_at: '2026-12-18T01:00:00Z',
          payload: {
            source: 'muse',
            slug: 'already-published-slug',
            publishStatus: '公開',
            publishedUrl: 'https://corp.mstcorp.info/media/already-published-slug/',
          },
        },
      ],
      mst_ai_approvals: [
        {
          id: 'appr-failed-1',
          user_id: OWNER_ID,
          status: 'failed',
          action_title: '失敗したブログ公開履歴',
          requested_by: 'Muse AI',
          source_automation_id: 'muse_api',
          created_at: '2026-12-18T02:00:00Z',
          resolved_at: '2026-12-18T02:01:00Z',
          payload: {
            source: 'muse',
            actionType: 'article_publish',
            articleId: 'art-draft-old',
            status: 'failed',
            executionStatus: 'failed',
            errorMessage: 'デプロイフック未設定のため失敗',
          },
        },
        {
          id: 'appr-failed-2',
          user_id: OWNER_ID,
          status: 'failed',
          action_title: '失敗したメール送信履歴',
          requested_by: 'Muse AI',
          source_automation_id: 'muse_api',
          created_at: '2026-12-18T03:00:00Z',
          resolved_at: '2026-12-18T03:01:00Z',
          payload: {
            source: 'muse',
            actionType: 'email_send',
            status: 'failed',
            executionStatus: 'failed',
            errorMessage: '宛先が配信停止中です',
          },
        },
        {
          id: 'appr-approved-elsewhere',
          user_id: OWNER_ID,
          status: 'approved',
          action_title: '別で実行して成功した記事公開履歴',
          requested_by: 'Muse AI',
          source_automation_id: 'muse_api',
          created_at: '2026-12-18T04:00:00Z',
          resolved_at: '2026-12-18T04:01:00Z',
          payload: {
            source: 'muse',
            actionType: 'article_publish',
            articleId: 'art-draft-old',
            status: 'approved',
            approvedVia: 'chat',
          },
        },
        {
          id: 'appr-other-owner',
          user_id: OTHER_OWNER_ID,
          status: 'failed',
          action_title: '別ユーザーの履歴',
          requested_by: 'Muse AI',
          source_automation_id: 'muse_api',
          created_at: '2026-12-18T05:00:00Z',
          payload: { source: 'muse', status: 'failed' },
        },
      ],
    });

    const router = createMuseApiRouter({
      supabase: db,
      env: { MUSE_API_TOKEN: SECRET_TOKEN },
      resolveSystemOwnerId: async () => OWNER_ID,
      requireAuth: (req, _res, next) => {
        (req as any).user = { id: OWNER_ID };
        next();
      },
    });

    await withTestServer(router, async (baseUrl) => {
      // 1. Article published under another record does not get flagged as needsPublishRetry/failed
      const initialListRes = await fetch(`${baseUrl}/api/muse/actions`);
      assert.equal(initialListRes.status, 200);
      const initialListJson: any = await initialListRes.json();
      const elsewhereItem = initialListJson.actions.find((a: any) => a.id === 'appr-approved-elsewhere');
      assert.ok(elsewhereItem);
      assert.equal(elsewhereItem.status, 'approved');

      // 2. Approving/retrying failed or already-approved items is blocked (409)
      const retryFailedRes = await fetch(`${baseUrl}/api/muse/actions/appr-failed-1/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(retryFailedRes.status, 409);
      assert.equal((await retryFailedRes.json()).code, 'FAILED_HISTORY_RETRY_BLOCKED');

      const retryApprovedRes = await fetch(`${baseUrl}/api/muse/actions/appr-approved-elsewhere/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(retryApprovedRes.status, 409);
      assert.equal((await retryApprovedRes.json()).code, 'ALREADY_APPROVED_BLOCKED');

      // 3. Owner isolation & virtual draft protection on DELETE
      const otherOwnerDeleteRes = await fetch(`${baseUrl}/api/muse/actions/appr-other-owner`, {
        method: 'DELETE',
      });
      assert.equal(otherOwnerDeleteRes.status, 404);
      assert.ok(db.tables.mst_ai_approvals.some((a: any) => a.id === 'appr-other-owner'));

      const virtualDeleteRes = await fetch(`${baseUrl}/api/muse/actions/article-draft:art-draft-old`, {
        method: 'DELETE',
      });
      assert.equal(virtualDeleteRes.status, 400);

      // 4. Delete single already-succeeded (executed elsewhere) item
      const deleteApprovedRes = await fetch(`${baseUrl}/api/muse/actions/appr-approved-elsewhere`, {
        method: 'DELETE',
      });
      assert.equal(deleteApprovedRes.status, 200);
      assert.equal((await deleteApprovedRes.json()).deletedId, 'appr-approved-elsewhere');
      assert.equal(db.tables.mst_ai_approvals.some((a: any) => a.id === 'appr-approved-elsewhere'), false);

      // 5. Invalid batch delete filter rejected (400)
      const badBatchRes = await fetch(`${baseUrl}/api/muse/actions/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statusFilter: 'invalid_filter' }),
      });
      assert.equal(badBatchRes.status, 400);

      // 6. Batch delete failed history items by statusFilter
      const batchFailedRes = await fetch(`${baseUrl}/api/muse/actions/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statusFilter: 'failed' }),
      });
      assert.equal(batchFailedRes.status, 200);
      const batchFailedJson: any = await batchFailedRes.json();
      assert.equal(batchFailedJson.deletedCount, 2);
      assert.deepEqual(batchFailedJson.deletedIds.sort(), ['appr-failed-1', 'appr-failed-2']);

      // Verify owner's approvals are empty while other owner's row remains intact
      const afterListJson: any = await (await fetch(`${baseUrl}/api/muse/actions`)).json();
      const ownerPersisted = afterListJson.actions.filter((a: any) => !String(a.id).startsWith('article-draft:'));
      assert.equal(ownerPersisted.length, 0);
      assert.ok(db.tables.mst_ai_approvals.some((a: any) => a.id === 'appr-other-owner'));
    });
  });
});

