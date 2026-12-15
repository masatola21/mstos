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
    private pendingOp: 'select' | 'upsert' | 'update' = 'select';
    private upsertRows: any[] = [];
    private updatePatch: Record<string, any> | null = null;

    constructor(table: string) {
      this.table = table;
      if (!tables[table]) tables[table] = [];
    }

    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      this.pendingOp = 'select';
      this.wantCount = Boolean(opts?.count);
      this.headOnly = Boolean(opts?.head);
      return this;
    }

    eq(col: string, val: any) {
      this.filters.push((row) => row?.[col] === val);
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

    private execute() {
      const list = tables[this.table] || [];
      if (this.pendingOp === 'upsert') {
        for (const row of this.upsertRows) {
          const idx = list.findIndex((r) => r.id === row.id && r.user_id === row.user_id);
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
        for (let i = 0; i < list.length; i += 1) {
          if (this.filters.every((fn) => fn(list[i]))) {
            list[i] = { ...list[i], ...structuredClone(this.updatePatch) };
          }
        }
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
    });
  });
});
