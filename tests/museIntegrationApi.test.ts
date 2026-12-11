import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  assertIsAnonSupabaseKey,
  buildInboxItemsFromRaw,
  buildSalesDataFromRaw,
  buildSummaryFromRaw,
  computeElapsedInfo,
  extractMuseApiKeyFromHeaders,
  extractUserJwtFromHeaders,
  generateMuseApiKey,
  hashMuseApiKey,
  inferScopeFromMuseKeyPrefix,
  normalizeMuseArticleDraftInput,
} from '../server/museHelpers.js';
import { createMuseApiRouter } from '../server/museApiRouter.js';

function makeFakeJwt(role: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url');
  return `${header}.${payload}.signature`;
}

describe('Muse API Keys & Security Enforcement', () => {
  it('generates distinct prefixed read/write API keys with SHA-256 hashes', () => {
    const readKey = generateMuseApiKey('read');
    const writeKey = generateMuseApiKey('write');

    assert.ok(readKey.rawKey.startsWith('mst_muse_r_'));
    assert.ok(writeKey.rawKey.startsWith('mst_muse_w_'));
    assert.equal(inferScopeFromMuseKeyPrefix(readKey.rawKey), 'read');
    assert.equal(inferScopeFromMuseKeyPrefix(writeKey.rawKey), 'write');
    assert.equal(hashMuseApiKey(readKey.rawKey), readKey.keyHash);
    assert.equal(readKey.keyHash.length, 64);
    assert.notEqual(readKey.rawKey, writeKey.rawKey);
    assert.notEqual(readKey.keyHash, writeKey.keyHash);
  });

  it('extracts Muse API keys vs user JWTs cleanly from headers', () => {
    const readKey = generateMuseApiKey('read').rawKey;
    assert.equal(extractMuseApiKeyFromHeaders({ 'x-muse-api-key': readKey }), readKey);
    assert.equal(extractMuseApiKeyFromHeaders({ authorization: `Bearer ${readKey}` }), readKey);
    assert.equal(extractUserJwtFromHeaders({ authorization: `Bearer ${readKey}` }), '');
    assert.equal(extractUserJwtFromHeaders({ authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc' }), 'eyJhbGciOiJIUzI1NiJ9.e30.abc');
  });

  it('rejects service_role or sb_secret keys and accepts anon/publishable keys', () => {
    assert.equal(assertIsAnonSupabaseKey('').ok, false);
    assert.equal(assertIsAnonSupabaseKey('sb_secret_abcdef123').ok, false);
    assert.equal(assertIsAnonSupabaseKey(makeFakeJwt('service_role')).ok, false);
    assert.equal(assertIsAnonSupabaseKey(makeFakeJwt('anon')).ok, true);
    assert.equal(assertIsAnonSupabaseKey('sb_publishable_abcdef123').ok, true);
  });

  it('enforces read/write key separation and blocks Muse keys from self-approval via Express routes', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = makeFakeJwt('anon');

    const app = express();
    app.use(express.json());
    app.use(createMuseApiRouter());

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const readKey = generateMuseApiKey('read').rawKey;
      const writeKey = generateMuseApiKey('write').rawKey;

      // 1. No auth -> 401
      const unauthRes = await fetch(`${baseUrl}/api/claude/summary`);
      assert.equal(unauthRes.status, 401);

      // 2. Write key on Read endpoint -> 403
      const writeOnReadRes = await fetch(`${baseUrl}/api/claude/summary`, {
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnReadRes.status, 403);

      const writeOnKnowledgeRes = await fetch(`${baseUrl}/api/muse/knowledge`, {
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnKnowledgeRes.status, 403);

      // 3. Read key on Draft Write / Execute endpoints -> 403
      const readOnDraftRes = await fetch(`${baseUrl}/api/muse/drafts/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': readKey },
        body: JSON.stringify({
          channel: 'email',
          recipientAddress: 'client@example.com',
          subject: 'テスト',
          body: 'テスト返信',
        }),
      });
      assert.equal(readOnDraftRes.status, 403);

      const readOnKnowledgeDraftRes = await fetch(`${baseUrl}/api/muse/drafts/knowledge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': readKey },
        body: JSON.stringify({ operation: 'create', title: 'テスト', content: '本文' }),
      });
      assert.equal(readOnKnowledgeDraftRes.status, 403);

      const readOnExecRes = await fetch(`${baseUrl}/api/muse/execute/00000000-0000-0000-0000-000000000001`, {
        method: 'POST',
        headers: { 'X-Muse-Api-Key': readKey },
      });
      assert.equal(readOnExecRes.status, 403);

      // 4. Muse write key cannot self-approve, reject, or manage keys -> 403
      const writeOnApproveRes = await fetch(`${baseUrl}/api/muse/queue/00000000-0000-0000-0000-000000000001/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': writeKey },
        body: JSON.stringify({ executeNow: true }),
      });
      assert.equal(writeOnApproveRes.status, 403);

      const unauthDeleteKeyRes = await fetch(`${baseUrl}/api/muse/keys/00000000-0000-0000-0000-000000000001`, {
        method: 'DELETE',
      });
      assert.equal(unauthDeleteKeyRes.status, 401);

      const writeOnDeleteKeyRes = await fetch(`${baseUrl}/api/muse/keys/00000000-0000-0000-0000-000000000001`, {
        method: 'DELETE',
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnDeleteKeyRes.status, 403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
    }
  });
});

describe('Muse Summary, Inbox, and Sales Parity Logic', () => {
  it('computes Dashboard-aligned KPIs, tasks/approvals, invoice health, and oldest unresolved inbox item', () => {
    const nowMs = Date.parse('2026-12-11T03:00:00.000Z'); // 2026-12-11 12:00 JST

    const summary = buildSummaryFromRaw(
      {
        deals: [
          { id: 'd1', total_amount: 500000, proposal_status: '受注' },
          { id: 'd2', total_amount: 300000, proposal_status: '提案中' },
          { id: 'd3', total_amount: 200000, proposal_status: '見積提出' },
          { id: 'd4', total_amount: 100000, proposal_status: '失注' },
        ],
        leads_count: 10,
        customers_count: 3,
        invoices: [
          { id: 'inv-1', status: 'paid', amount: 100000, tax_amount: 10000 },
          // Duplicate legacy_id should be deduplicated just like Dashboard.tsx
          { id: 'inv-1', status: 'paid', amount: 100000, tax_amount: 10000 },
          { id: 'inv-2', status: 'overdue', amount: 50000 },
        ],
        tasks: [
          { id: 't1', status: 'completed', due_date: '2026-12-09' },
          { id: 't2', status: 'in_progress', due_date: '2026-12-10' }, // overdue (< 2026-12-11)
          { id: 't3', status: 'pending', due_date: '2026-12-15' },
        ],
        ai_approvals: [{ id: 'a1', status: 'pending' }],
        muse_queue: [{ id: 'q1', status: 'pending' }, { id: 'q2', status: 'executed' }],
        line_messages: [
          {
            id: 'lm1',
            line_event_id: 'ev-1',
            direction: 'inbound',
            line_user_id: 'U_OLD',
            body: 'お見積りについて相談したいです',
            status: 'received',
            received_at: '2026-12-11T01:00:00.000Z', // 2 hours ago -> oldest
          },
          {
            id: 'lm2',
            line_event_id: 'ev-2',
            direction: 'inbound',
            line_user_id: 'U_THANKS',
            body: 'ありがとうございます！',
            status: 'received',
            received_at: '2026-12-11T02:30:00.000Z',
          },
        ],
        line_friends: [{ line_user_id: 'U_OLD', display_name: '山田商事' }],
        email_unread: [
          {
            id: 'em-1',
            from_email: 'sato@example.co.jp',
            subject: '導入時期のご相談',
            text_body: '来月の導入についてお伺いしたいです。',
            is_read: false,
            received_at: '2026-12-11T02:00:00.000Z',
          },
        ],
        forms_received: [
          {
            id: 'sub-1',
            respondent_name: '鈴木',
            respondent_company_name: '鈴木製作所',
            respondent_email: 'suzuki@example.jp',
            form_name: '無料診断フォーム',
            submitted_at: '2026-12-11T02:30:00.000Z',
          },
        ],
      },
      nowMs,
    );

    // Dashboard KPIs
    assert.equal(summary.dashboardKpis.wonAmount, 500000);
    assert.equal(summary.dashboardKpis.wonCount, 1);
    assert.equal(summary.dashboardKpis.pipelineAmount, 500000);
    assert.equal(summary.dashboardKpis.pipelineCount, 2);
    assert.equal(summary.dashboardKpis.totalLeads, 10);
    assert.equal(summary.dashboardKpis.leadToDealRate, 40);
    assert.equal(summary.dashboardKpis.dealToWonRate, 25);

    // Invoice health (deduped)
    assert.equal(summary.dashboardKpis.invoiceHealth.totalInvoices, 2);
    assert.equal(summary.dashboardKpis.invoiceHealth.paidTotalWithTax, 110000);
    assert.equal(summary.dashboardKpis.invoiceHealth.overdueCount, 1);
    assert.equal(summary.dashboardKpis.invoiceHealth.overdueTotalWithTax, 55000);

    // Tasks & Approvals
    assert.equal(summary.tasksAndApprovals.incompleteTasksCount, 2);
    assert.equal(summary.tasksAndApprovals.overdueTasksCount, 1);
    assert.equal(summary.tasksAndApprovals.pendingApprovalsCount, 2);
    assert.equal(summary.tasksAndApprovals.completionRate, 33.3);

    // Inbox parity (U_THANKS excluded as no-reply phrase)
    assert.equal(summary.inboxSummary.lineAwaitingReply, 1);
    assert.equal(summary.inboxSummary.emailUnread, 1);
    assert.equal(summary.inboxSummary.formsReceived, 1);
    assert.equal(summary.inboxSummary.totalAttentionCount, 3);
    assert.equal(summary.inboxSummary.oldestUnresolved?.channel, 'line');
    assert.equal(summary.inboxSummary.oldestUnresolved?.sender, '山田商事');
    assert.equal(summary.inboxSummary.oldestUnresolved?.elapsedLabel, '2時間前');
  });

  it('builds unresolved inbox list sorted oldest-first and shapes leads/prospects/deals', () => {
    const nowMs = Date.parse('2026-12-11T03:00:00.000Z');
    const inbox = buildInboxItemsFromRaw(
      {
        email_unread: [
          {
            id: 'em-1',
            from_email: 'a@example.com',
            subject: '件名A',
            text_body: '本文A',
            is_read: false,
            received_at: '2026-12-11T02:15:00.000Z',
          },
        ],
        forms_received: [
          {
            id: 'f-1',
            respondent_name: '田中',
            respondent_email: 'tanaka@example.com',
            form_name: '問い合わせ',
            submitted_at: '2026-12-11T01:30:00.000Z',
          },
        ],
      },
      { nowMs },
    );

    assert.equal(inbox.items.length, 2);
    assert.equal(inbox.items[0].channel, 'forms');
    assert.equal(inbox.items[0].elapsedLabel, '1時間30分前');
    assert.equal(inbox.items[1].channel, 'email');
    assert.equal(inbox.items[1].elapsedLabel, '45分前');

    const elapsed = computeElapsedInfo('2026-12-10T03:00:00.000Z', nowMs);
    assert.equal(elapsed.elapsedLabel, '1日前');

    const sales = buildSalesDataFromRaw({
      companies: [{ id: 'c1', company_name: '株式会社テスト', industry: 'IT' }],
      contacts: [{ id: 'ct1', company_id: 'c1', full_name: '佐藤太郎', email: 'sato@test.jp', email_consent_status: 'opted_in' }],
      leads: [{ id: 'l1', company_id: 'c1', contact_id: 'ct1', status: '初回接触済', source: 'HPフォーム', created_at: '2026-12-10T00:00:00Z' }],
      prospects: [{ id: 'p1', company_id: 'c1', contact_id: 'ct1', status: 'アプローチ済', approach_method: 'メール', created_at: '2026-12-09T00:00:00Z' }],
      deals: [{ id: 'd1', company_id: 'c1', lead_id: 'l1', deal_name: 'DX支援', total_amount: 600000, proposal_status: '提案中' }],
      outbox_history: [{ id: 'ob1', recipient_contact_id: 'ct1', channel: 'email', status: 'sent', sent_at: '2026-12-10T05:00:00Z' }],
    });

    assert.equal(sales.leads[0].lastContactedAt, '2026-12-10T05:00:00Z');
    assert.equal(sales.prospects[0].sendHistory.length, 1);
    assert.equal(sales.prospects[0].dealProgress.length, 1);
  });

  it('handles missing optional columns such as is_read and inquiry_type without failing', () => {
    const nowMs = Date.parse('2026-12-11T03:00:00.000Z');
    const summary = buildSummaryFromRaw(
      {
        deals: [],
        leads_count: 1,
        customers_count: 0,
        invoices: [],
        tasks: [
          { id: 't1', status: 'pending' },
          { id: 't2', status: 'pending' },
          { id: 't3', status: 'in_progress' },
          { id: 't4', status: 'pending' },
        ],
        ai_approvals: [],
        muse_queue: [],
        line_messages: [],
        line_friends: [],
        email_unread: [],
        forms_received: [],
      },
      nowMs,
    );

    assert.equal(summary.dashboardKpis.totalLeads, 1);
    assert.equal(summary.dashboardKpis.wonAmount, 0);
    assert.equal(summary.dashboardKpis.pipelineAmount, 0);
    assert.equal(summary.dashboardKpis.pipelineCount, 0);
    assert.equal(summary.inboxSummary.totalAttentionCount, 0);
    assert.equal(summary.tasksAndApprovals.incompleteTasksCount, 4);

    const sales = buildSalesDataFromRaw({
      companies: [{ id: 'c1', company_name: '株式会社サンプル' }],
      contacts: [{ id: 'ct1', company_id: 'c1', full_name: '田中' }],
      leads: [{ id: 'l1', company_id: 'c1', contact_id: 'ct1', status: '新規', created_at: '2026-12-11T00:00:00Z' }],
      prospects: [{ id: 'p1', company_id: 'c1', status: '新規', created_at: '2026-12-11T00:00:00Z' }],
      deals: [],
    });

    assert.equal(sales.leads[0].inquiryType, null);
    assert.equal(sales.prospects[0].optedOut, false);
  });

  it('normalizes full article draft metadata, presets, relatedService, and rejects unsafe media URLs', () => {
    const valid = normalizeMuseArticleDraftInput({
      title: '大垣の中小企業における事業承継の仕組み化',
      content: '## はじめに\n- [ ] 棚卸し\n---\nhttps://corp.mstcorp.info/diagnosis?utm_source=blog',
      outline: '## はじめに\n## まとめ',
      category: '経営改善・利益改善',
      slug: 'https://corp.mstcorp.info/media/Ogaki-Business-Succession-Systematization/',
      metaTitle: '【大垣】事業承継を仕組みで進める3ステップ',
      metaDescription: '社長不在でも回る事業承継の実務ガイド。',
      keywords: ['事業承継 大垣', '仕組み化 大垣'],
      relatedService: '経営戦略・利益改善顧問',
      eyecatchImage: 'strategy',
      videoUrl: 'https://youtu.be/abc123XYZ_0',
      tags: ['事業承継', '大垣'],
      publishAction: 'publish',
    });

    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.draft.slug, 'ogaki-business-succession-systematization');
      assert.equal(valid.draft.body, valid.draft.content);
      assert.equal(valid.draft.metaTitle, '【大垣】事業承継を仕組みで進める3ステップ');
      assert.equal(valid.draft.metaDescription, '社長不在でも回る事業承継の実務ガイド。');
      assert.equal(valid.draft.excerpt, '社長不在でも回る事業承継の実務ガイド。');
      assert.equal(valid.draft.keyword, '事業承継 大垣, 仕組み化 大垣');
      assert.deepEqual(valid.draft.keywords, ['事業承継 大垣', '仕組み化 大垣']);
      assert.equal(valid.draft.relatedServiceName, '経営戦略・利益改善顧問');
      assert.equal(valid.draft.relatedServiceHref, '/services/strategy/');
      assert.equal(valid.draft.eyecatchImage, '/images/service-strategy.jpg');
      assert.equal(valid.draft.heroImage, '/images/service-strategy.jpg');
      assert.equal(valid.draft.thumbnailUrl, '/images/service-strategy.jpg');
      assert.equal(valid.draft.videoUrl, 'https://youtu.be/abc123XYZ_0');
      assert.equal(valid.draft.mediaId, 'mst_official_corporate_hp');
    }

    const unsafeImage = normalizeMuseArticleDraftInput({
      title: 'テスト',
      content: '本文',
      eyecatchImage: 'javascript:alert(1)',
    });
    assert.equal(unsafeImage.ok, false);

    const unsafeVideo = normalizeMuseArticleDraftInput({
      title: 'テスト',
      content: '本文',
      videoUrl: 'javascript:alert(1)',
    });
    assert.equal(unsafeVideo.ok, false);
  });
});


