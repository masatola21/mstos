import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  assertIsAnonSupabaseKey,
  buildDocumentDetailFromRaw,
  buildDocumentsListFromRaw,
  buildInboxItemsFromRaw,
  buildOperationsDataFromRaw,
  buildOsOutreachTemplatesCatalog,
  buildSalesDataFromRaw,
  buildSummaryFromRaw,
  buildTasksDataFromRaw,
  computeElapsedInfo,
  extractMuseApiKeyFromHeaders,
  extractUserJwtFromHeaders,
  formatMuseDbError,
  generateMuseApiKey,
  hashMuseApiKey,
  inferScopeFromMuseKeyPrefix,
  isMuseQueueStatusDeletable,
  normalizeMuseArticleDraftInput,
  normalizeMuseContractDraftInput,
  normalizeMuseDealUpdateDraftInput,
  normalizeMuseDocumentDraftInput,
  normalizeMuseDocumentSendDraftInput,
  normalizeMuseInboxTriageDraftInput,
  normalizeMuseInvoiceDraftInput,
  normalizeMusePersonalizedOutreachDraftInput,
  normalizeMuseProspectCompanyDraftInput,
  normalizeMuseQueueCleanupStatuses,
  normalizeMuseRetainerDraftInput,
  normalizeMuseSupabaseUrl,
  normalizeMuseTaskDraftInput,
  renderPersonalizedOutreachFromOsTemplate,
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

      // 5. Document endpoints enforce read vs write separation
      const unauthDocsRes = await fetch(`${baseUrl}/api/muse/documents`);
      assert.equal(unauthDocsRes.status, 401);

      const writeOnDocsRes = await fetch(`${baseUrl}/api/muse/documents`, {
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnDocsRes.status, 403);

      const writeOnDocDetailRes = await fetch(`${baseUrl}/api/muse/documents/00000000-0000-0000-0000-000000000001`, {
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnDocDetailRes.status, 403);

      const writeOnDocPdfRes = await fetch(`${baseUrl}/api/muse/documents/00000000-0000-0000-0000-000000000001/pdf`, {
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(writeOnDocPdfRes.status, 403);

      const readOnDocDraftRes = await fetch(`${baseUrl}/api/muse/drafts/document`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': readKey },
        body: JSON.stringify({ type: 'estimate', projectName: 'テスト見積' }),
      });
      assert.equal(readOnDocDraftRes.status, 403);

      const readOnDocSendDraftRes = await fetch(`${baseUrl}/api/muse/drafts/document-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Muse-Api-Key': readKey },
        body: JSON.stringify({
          documentId: '00000000-0000-0000-0000-000000000001',
          recipientEmail: 'client@example.com',
          body: '書類をお送りします。',
        }),
      });
      assert.equal(readOnDocSendDraftRes.status, 403);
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

describe('Muse Important Documents API (STEP 1-5, PDF Export, & Approval-Gated Send)', () => {
  it('normalizes all STEP 1-5 document drafts, calculates tax/fees, sanitizes XSS, and round-trips variables', () => {
    // STEP 2: Estimate with items + XSS payload in client_company
    const est = normalizeMuseDocumentDraftInput({
      type: 'estimate',
      companyId: 'comp-123',
      paymentMode: 'milestone',
      items: [
        { name: 'AI業務設計', amount: 200000 },
        { name: '運用構築支援', amount: 100000 },
      ],
      fields: {
        client_company: '<script>alert(1)</script>株式会社ミライ',
        deposit_rate: '50',
      },
    });
    assert.equal(est.ok, true);
    if (est.ok) {
      assert.equal(est.draft.documentType, 'estimate');
      assert.equal(est.draft.templateId, 'tpl-unified-estimate');
      assert.equal(est.draft.fields.subtotal_amount, '300,000');
      assert.equal(est.draft.fields.tax_amount, '30,000');
      assert.equal(est.draft.fields.total_amount, '330,000');
      assert.equal(est.draft.fields.deposit_subtotal, '150,000');
      assert.equal(est.draft.fields.completion_subtotal, '150,000');
      assert.ok(!est.draft.bodyHtml.includes('<script>'));

      const detail = buildDocumentDetailFromRaw({
        document: {
          id: '11111111-1111-1111-1111-111111111111',
          title: est.draft.title,
          document_type: est.draft.documentType,
          status: 'approved',
          body_html: est.draft.bodyHtml,
          company_id: 'comp-123',
          created_at: '2026-12-11T00:00:00Z',
        },
        company: { id: 'comp-123', company_name: '株式会社ミライ' },
      });
      assert.ok(detail);
      assert.equal(detail.fields.subtotal_amount, '300,000');
      assert.equal(detail.fields.total_amount, '330,000');
      assert.equal(detail.pdfAvailable, true);
      assert.equal(detail.isFinalized, true);
    }

    // STEP 1 Proposal, STEP 3 Contract, STEP 4 Invoice, STEP 5 Monthly Report
    const prop = normalizeMuseDocumentDraftInput({
      type: 'proposal',
      companyId: 'comp-123',
      fields: {
        proposal_title: 'DX推進ご提案',
        p4_initial_fee: '300000',
        p4_monthly_fee: '100000',
      },
    });
    assert.equal(prop.ok, true);
    if (prop.ok) {
      assert.equal(prop.draft.templateId, 'tpl-proposal-report');
      assert.equal(prop.draft.fields.p4_subtotal, '400,000');
      assert.equal(prop.draft.fields.p4_tax, '40,000');
      assert.equal(prop.draft.fields.p4_total, '440,000');
      assert.ok(prop.draft.bodyHtml.includes('__MUSE_COMPANY_NAME__'));
    }

    const contract = normalizeMuseDocumentDraftInput({
      type: 'contract',
      paymentMode: 'installments_3',
      subtotalAmount: 300000,
    });
    assert.equal(contract.ok, true);
    if (contract.ok) {
      assert.equal(contract.draft.fields.installment_amount, '110,000');
    }

    const invoice = normalizeMuseDocumentDraftInput({
      type: 'invoice',
      subtotalAmount: 500000,
      companyId: 'comp-123',
    });
    assert.equal(invoice.ok, true);
    if (invoice.ok) {
      assert.equal(invoice.draft.fields.total_amount, '550,000');
      assert.ok(invoice.draft.fields.invoice_number.startsWith('INV-'));
      assert.ok(invoice.draft.bodyHtml.includes('__MUSE_COMPANY_NAME__'));
    }

    const report = normalizeMuseDocumentDraftInput({
      type: 'monthly_report',
      fields: {
        client_company: 'テスト商事',
        target_month: '2026年12月',
        monthly_summary: 'KPIを120%達成しました。',
        accomplishments: '自動集計の導入',
        next_actions: '来月フェーズ2着手',
      },
    });
    assert.equal(report.ok, true);
    if (report.ok) {
      assert.equal(report.draft.templateId, 'tpl-monthly-report-01');
      assert.ok(report.draft.bodyText.includes('KPIを120%達成しました。'));
    }

    const badType = normalizeMuseDocumentDraftInput({ type: 'unknown_doc_type' });
    assert.equal(badType.ok, false);
  });

  it('matches UI status normalization, type inference, filtering, and outbox summary counts', () => {
    const list = buildDocumentsListFromRaw(
      {
        documents: [
          {
            id: 'd1',
            title: 'A社 御見積書',
            document_type: 'other',
            status: 'queued', // UI normalizes queued -> approved
            company_id: 'c1',
            contact_id: 'ct1',
            created_at: '2026-12-11T02:00:00Z',
          },
          {
            id: 'd2',
            title: 'B社 業務委託基本契約書',
            document_type: 'contract',
            status: 'awaiting_approval', // UI normalizes awaiting_approval -> draft
            company_id: 'c2',
            created_at: '2026-12-11T01:00:00Z',
          },
          {
            id: 'd3',
            title: 'A社 12月分 御請求書',
            document_type: 'invoice',
            status: 'sent',
            company_id: 'c1',
            created_at: '2026-12-11T00:00:00Z',
          },
        ],
        companies: [
          { id: 'c1', company_name: '株式会社アルファ' },
          { id: 'c2', company_name: 'ベータ株式会社' },
        ],
        contacts: [{ id: 'ct1', company_id: 'c1', full_name: '高橋一郎', email: 'takahashi@alpha.jp' }],
        deals: [],
        outbox_history: [
          {
            id: 'ob1',
            document_id: 'd3',
            channel: 'email',
            status: 'sent',
            recipient_address: 'takahashi@alpha.jp',
            subject: 'ご請求書送付',
            sent_at: '2026-12-11T00:30:00Z',
          },
        ],
      },
      { type: 'estimate', status: 'approved', companyName: 'アルファ' },
    );

    // summaryCounts reflect ALL documents (matching SalesOperationsWorkspace)
    assert.equal(list.summaryCounts.total, 3);
    assert.equal(list.summaryCounts.approved, 1);
    assert.equal(list.summaryCounts.draft, 1);
    assert.equal(list.summaryCounts.sent, 1);
    assert.equal(list.typeCounts.estimate, 1); // inferred from '御見積書' title
    assert.equal(list.typeCounts.contract, 1);
    assert.equal(list.typeCounts.invoice, 1);

    // Filtered list returns matching estimate
    assert.equal(list.total, 1);
    assert.equal(list.documents[0].id, 'd1');
    assert.equal(list.documents[0].documentType, 'estimate');
    assert.equal(list.documents[0].status, 'approved');
    assert.equal(list.documents[0].pdfAvailable, true);
    assert.equal(list.documents[0].contactName, '高橋一郎');
  });

  it('rejects draft PDFs with 409, exports finalized PDF binary/base64, and executes approved document_send with PDF attachment', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevResendKey = process.env.RESEND_API_KEY;
    const prevResendFrom = process.env.RESEND_FROM_EMAIL;
    const prevFetch = globalThis.fetch;

    process.env.SUPABASE_URL = 'https://mock.supabase.co';
    process.env.SUPABASE_ANON_KEY = makeFakeJwt('anon');
    process.env.RESEND_API_KEY = 're_test_mock_key';
    process.env.RESEND_FROM_EMAIL = 'MST <contact@mstcorp.info>';

    const draftDocId = '11111111-1111-1111-1111-111111111111';
    const approvedDocId = '22222222-2222-2222-2222-222222222222';
    const queueId = '33333333-3333-3333-3333-333333333333';

    const draftDocHtml = '<div><h1>御見積書</h1><p>下書きテスト</p></div>';
    const approvedDocHtml =
      '<div><h1>御見積書</h1><p>株式会社テスト 御中</p><p>税込合計: <span data-doc-var="total_amount">330,000</span>円</p></div>';

    let recordedSendRpcArgs: any = null;
    let resendPayload: any = null;

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;

      if (url.startsWith('https://mock.supabase.co/rest/v1/rpc/')) {
        const fnName = url.split('/rpc/')[1]?.split('?')[0];
        const body = init?.body ? JSON.parse(String(init.body)) : {};

        if (fnName === 'muse_api_get_document') {
          const doc =
            body.p_document_id === draftDocId
              ? {
                  id: draftDocId,
                  title: '下書き見積書',
                  document_type: 'estimate',
                  status: 'draft',
                  body_html: draftDocHtml,
                  company_id: 'c1',
                }
              : {
                  id: approvedDocId,
                  title: '確定済み見積書',
                  document_type: 'estimate',
                  status: 'approved',
                  body_html: approvedDocHtml,
                  company_id: 'c1',
                  contact_id: '44444444-4444-4444-4444-444444444444',
                  created_at: '2026-12-11T00:00:00Z',
                };
          return new Response(
            JSON.stringify({
              document: doc,
              company: { id: 'c1', company_name: '株式会社テスト' },
              contact: { id: '44444444-4444-4444-4444-444444444444', full_name: '田中様', email: 'tanaka@test.jp' },
              deal: null,
              outbox_history: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_claim_approved') {
          return new Response(JSON.stringify({ actor: 'Muse' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (fnName === 'muse_api_prepare_send_execution') {
          return new Response(
            JSON.stringify({
              queue_item: {
                id: queueId,
                action_type: 'document_send',
                draft_payload: {
                  documentId: approvedDocId,
                  recipientEmail: 'tanaka@test.jp',
                  subject: 'お見積書のご案内',
                  body: '田中様\nお見積書をお送りいたします。',
                  attachPdf: true,
                  deliveryFormat: 'pdf_attachment',
                },
              },
              kill_switch_paused: false,
              email_settings: { sender_name: '有限会社MST', sender_email: 'contact@mstcorp.info' },
              document: {
                id: approvedDocId,
                title: '確定済み見積書',
                document_type: 'estimate',
                status: 'approved',
                body_html: approvedDocHtml,
                company_id: 'c1',
                contact_id: '44444444-4444-4444-4444-444444444444',
                created_at: '2026-12-11T00:00:00Z',
              },
              document_company_name: '株式会社テスト',
              document_contact: {
                id: '44444444-4444-4444-4444-444444444444',
                full_name: '田中様',
                email: 'tanaka@test.jp',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_record_send_artifacts') {
          recordedSendRpcArgs = body;
          return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }

        if (fnName === 'muse_api_apply_and_complete') {
          return new Response(
            JSON.stringify({
              id: queueId,
              status: 'executed',
              action_type: 'document_send',
              execution_result: body.p_external_result,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (url === 'https://api.resend.com/emails') {
        resendPayload = init?.body ? JSON.parse(String(init.body)) : {};
        return new Response(JSON.stringify({ id: 'resend_msg_doc_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: `Unexpected fetch: ${url}` }), { status: 500 });
    }) as typeof fetch;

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

      // 1. Draft document PDF request is blocked with 409
      const draftPdfRes = await originalFetch(prevFetch, `${baseUrl}/api/muse/documents/${draftDocId}/pdf`, {
        headers: { 'X-Muse-Api-Key': readKey },
      });
      assert.equal(draftPdfRes.status, 409);

      // 2. Approved document PDF returns binary application/pdf starting with %PDF-
      const okPdfRes = await originalFetch(prevFetch, `${baseUrl}/api/muse/documents/${approvedDocId}/pdf`, {
        headers: { 'X-Muse-Api-Key': readKey },
      });
      assert.equal(okPdfRes.status, 200);
      assert.equal(okPdfRes.headers.get('content-type'), 'application/pdf');
      const pdfBytes = Buffer.from(await okPdfRes.arrayBuffer());
      assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

      // 3. Base64 format option works too
      const b64PdfRes = await originalFetch(
        prevFetch,
        `${baseUrl}/api/muse/documents/${approvedDocId}/pdf?format=base64`,
        { headers: { 'X-Muse-Api-Key': readKey } },
      );
      assert.equal(b64PdfRes.status, 200);
      const b64Json = (await b64PdfRes.json()) as any;
      assert.ok(String(b64Json.base64 || '').startsWith('JVBERi0'));

      // 4. Send validation fails cleanly on bad email
      const badSendInput = normalizeMuseDocumentSendDraftInput({
        documentId: approvedDocId,
        recipientEmail: 'not-an-email',
        body: '本文',
      });
      assert.equal(badSendInput.ok, false);

      // 5. Execute approved document_send sends email with PDF attachment & records communication_outbox.document_id
      const execRes = await originalFetch(prevFetch, `${baseUrl}/api/muse/execute/${queueId}`, {
        method: 'POST',
        headers: { 'X-Muse-Api-Key': writeKey },
      });
      assert.equal(execRes.status, 200);
      const execJson = (await execRes.json()) as any;
      assert.equal(execJson.executed, true);
      assert.equal(execJson.queueItem.execution_result.pdfAttached, true);
      assert.equal(execJson.queueItem.execution_result.providerMessageId, 'resend_msg_doc_123');

      assert.ok(resendPayload);
      assert.deepEqual(resendPayload.to, ['tanaka@test.jp']);
      assert.equal(resendPayload.attachments?.length, 1);
      assert.equal(resendPayload.attachments?.[0]?.content_type, 'application/pdf');
      assert.ok(String(resendPayload.attachments?.[0]?.content || '').startsWith('JVBERi0'));

      assert.ok(recordedSendRpcArgs);
      assert.equal(recordedSendRpcArgs.p_source_type, 'customer_document');
      assert.equal(recordedSendRpcArgs.p_document_id, approvedDocId);
      assert.equal(recordedSendRpcArgs.p_provider_message_id, 'resend_msg_doc_123');
    } finally {
      globalThis.fetch = prevFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = prevResendFrom;
    }
  });

  it('ensures all runtime relative imports reachable from api/index.ts specify .js or .json extensions for Node ESM / Vercel', () => {
    const visited = new Set<string>();
    const missing: Array<{ file: string; spec: string }> = [];

    const walk = (filePath: string) => {
      const abs = path.resolve(filePath);
      if (visited.has(abs) || !fs.existsSync(abs)) return;
      visited.add(abs);
      const src = fs.readFileSync(abs, 'utf8');
      const re = /(?:import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+['"](\.[^"']+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(src)) !== null) {
        const spec = match[2];
        if (!spec.endsWith('.js') && !spec.endsWith('.json')) {
          missing.push({ file: path.relative('.', abs), spec });
        }
        const base = path.resolve(path.dirname(abs), spec.replace(/\.js$/, ''));
        const nextTarget = fs.existsSync(`${base}.ts`)
          ? `${base}.ts`
          : fs.existsSync(`${base}.tsx`)
            ? `${base}.tsx`
            : fs.existsSync(`${base}.js`)
              ? `${base}.js`
              : fs.existsSync(path.join(base, 'index.ts'))
                ? path.join(base, 'index.ts')
                : null;
        if (nextTarget) walk(nextTarget);
      }
    };

    walk('api/index.ts');
    assert.ok(visited.size > 10);
    assert.deepEqual(missing, []);
  });

  it('normalizes Supabase URLs, handles missing Muse tables cleanly, and never emits empty DB errors', async () => {
    assert.equal(
      normalizeMuseSupabaseUrl('https://supabase.com/dashboard/project/abc123xyz'),
      'https://abc123xyz.supabase.co',
    );
    assert.equal(normalizeMuseSupabaseUrl('https://abc123xyz.supabase.co/rest/v1/'), 'https://abc123xyz.supabase.co');

    const missingTableMsg = formatMuseDbError(
      { code: 'PGRST205', message: "Could not find the table 'public.muse_approval_queue' in the schema cache" },
      '承認キューの取得に失敗しました。',
    );
    assert.ok(missingTableMsg.includes('マイグレーション'));
    assert.equal(formatMuseDbError({ message: '' }, '承認キューの取得に失敗しました。'), '承認キューの取得に失敗しました。');

    // Also verifies VITE_SUPABASE_PUBLISHABLE_KEY fallback and non-empty error JSON on /api/muse/queue
    const prevUrl = process.env.SUPABASE_URL;
    const prevViteUrl = process.env.VITE_SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevVitePub = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    const prevFetch = globalThis.fetch;

    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co/';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';

    globalThis.fetch = (async (input: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: '11111111-1111-1111-1111-111111111111', email: 'owner@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/muse_approval_queue')) {
        return new Response(JSON.stringify({ code: 'PGRST205', message: '' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return prevFetch(input);
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    app.use(createMuseApiRouter());
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address() as { port: number };
      const res = await originalFetch(prevFetch, `http://127.0.0.1:${address.port}/api/muse/queue?status=all&limit=100`, {
        headers: { Authorization: `Bearer ${makeFakeJwt('authenticated')}` },
      });
      assert.equal(res.status, 500);
      const body = (await res.json()) as { error?: string };
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
      assert.ok(body.error.includes('マイグレーション'));
    } finally {
      globalThis.fetch = prevFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevViteUrl === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = prevViteUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
      if (prevVitePub === undefined) delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
      else process.env.VITE_SUPABASE_PUBLISHABLE_KEY = prevVitePub;
    }
  });

  it('always passes all 14 parameters to muse_api_record_send_artifacts and falls back cleanly via userClient on PGRST203 overload ambiguity during approval', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevResendKey = process.env.RESEND_API_KEY;
    const prevResendFrom = process.env.RESEND_FROM_EMAIL;
    const prevFetch = globalThis.fetch;

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'contact@mstcorp.info';

    const ownerId = '11111111-1111-1111-1111-111111111111';
    const queueId = '66666666-6666-6666-6666-666666666666';
    const contactId = '77777777-7777-7777-7777-777777777777';
    let rpcPayload: any = null;
    const outboxInserts: any[] = [];
    let queueStatus: 'pending' | 'approved' | 'executing' | 'executed' = 'pending';

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      const method = String(init?.method || 'GET').toUpperCase();
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {};

      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: ownerId, email: 'owner@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/rest/v1/muse_approval_queue')) {
        if (method === 'GET') {
          return new Response(
            JSON.stringify({
              id: queueId,
              owner_id: ownerId,
              action_type: 'inbox_reply',
              title: 'メール返信案',
              status: queueStatus,
              draft_payload: {
                channel: 'email',
                recipientAddress: 'client@example.jp',
                contactId,
                subject: 'お問い合わせありがとうございます',
                body: 'ご連絡ありがとうございます。',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (method === 'PATCH') {
          queueStatus = body.status || 'approved';
          return new Response(
            JSON.stringify({
              id: queueId,
              owner_id: ownerId,
              action_type: 'inbox_reply',
              title: 'メール返信案',
              status: queueStatus,
              draft_payload: {
                channel: 'email',
                recipientAddress: 'client@example.jp',
                contactId,
                subject: 'お問い合わせありがとうございます',
                body: 'ご連絡ありがとうございます。',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (url.includes('/rest/v1/muse_execution_logs')) {
        return new Response('[]', { status: 201, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/rest/v1/communication_outbox')) {
        outboxInserts.push(body);
        if (outboxInserts.length === 1) {
          // Simulate missing sender_name column on first direct insert attempt too
          return new Response(
            JSON.stringify({ code: '42703', message: 'column "sender_name" of relation "communication_outbox" does not exist' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('[]', { status: 201, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/rest/v1/rpc/')) {
        const fnName = url.split('/rest/v1/rpc/')[1]?.split('?')[0];
        if (fnName === 'muse_api_prepare_send_execution') {
          return new Response(
            JSON.stringify({
              queue_item: {
                id: queueId,
                action_type: 'inbox_reply',
                draft_payload: {
                  channel: 'email',
                  recipientAddress: 'client@example.jp',
                  contactId,
                  subject: 'お問い合わせありがとうございます',
                  body: 'ご連絡ありがとうございます。',
                },
              },
              kill_switch_paused: false,
              email_settings: { sender_name: '有限会社MST', sender_email: 'contact@mstcorp.info' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (fnName === 'muse_api_record_send_artifacts') {
          rpcPayload = body;
          return new Response(
            JSON.stringify({
              code: 'PGRST203',
              message:
                'Could not choose the best candidate function between: public.muse_api_record_send_artifacts(...), public.muse_api_record_send_artifacts(...)',
            }),
            { status: 300, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (fnName === 'muse_api_apply_and_complete') {
          assert.equal(body.p_external_error, null);
          return new Response(
            JSON.stringify({
              id: queueId,
              status: 'executed',
              action_type: 'inbox_reply',
              execution_result: body.p_external_result,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (url === 'https://api.resend.com/emails') {
        return new Response(JSON.stringify({ id: 'resend_msg_fallback_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: `Unexpected fetch: ${method} ${url}` }), { status: 500 });
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    app.use(createMuseApiRouter());
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address() as { port: number };
      const res = await originalFetch(
        prevFetch,
        `http://127.0.0.1:${address.port}/api/muse/queue/${queueId}/approve`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${makeFakeJwt('authenticated')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ note: '', executeNow: true }),
        },
      );
      assert.equal(res.status, 200);
      const json = (await res.json()) as any;
      assert.equal(json.executed, true);
      assert.equal(json.queueItem.status, 'executed');

      // Primary RPC call must explicitly include all 14 parameters including p_document_id: null
      assert.ok(rpcPayload);
      assert.equal(Object.keys(rpcPayload).length, 14);
      assert.ok('p_document_id' in rpcPayload);
      assert.equal(rpcPayload.p_document_id, null);

      // Direct userClient fallback succeeded after stripping missing sender_name column
      assert.equal(outboxInserts.length, 2);
      assert.equal('sender_name' in outboxInserts[1], false);
      assert.equal(outboxInserts[1].recipient_address, 'client@example.jp');
      assert.equal(outboxInserts[1].provider_message_id, 'resend_msg_fallback_123');
    } finally {
      globalThis.fetch = prevFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = prevResendFrom;
    }
  });
});

function originalFetch(realFetch: typeof fetch, input: string, init?: RequestInit) {
  return realFetch(input, init);
}

describe('Muse Deal Pipeline Update API (POST /api/muse/drafts/deal-update & GET /api/muse/sales/deals)', () => {
  it('validates dealId, status, and optional note cleanly', () => {
    const okWithNote = normalizeMuseDealUpdateDraftInput({
      dealId: 'deal-2026-001',
      status: '提案中',
      note: '先方から見積提示依頼を受領。来週火曜に再確認。',
    });
    assert.equal(okWithNote.ok, true);
    if (okWithNote.ok) {
      assert.equal(okWithNote.draft.dealId, 'deal-2026-001');
      assert.equal(okWithNote.draft.status, '提案中');
      assert.equal(okWithNote.draft.hasNote, true);
      assert.equal(okWithNote.draft.note, '先方から見積提示依頼を受領。来週火曜に再確認。');
    }

    const okWithoutNote = normalizeMuseDealUpdateDraftInput({
      id: 'deal-2026-002',
      proposalStatus: '受注',
    });
    assert.equal(okWithoutNote.ok, true);
    if (okWithoutNote.ok) {
      assert.equal(okWithoutNote.draft.dealId, 'deal-2026-002');
      assert.equal(okWithoutNote.draft.status, '受注');
      assert.equal(okWithoutNote.draft.hasNote, false);
      assert.equal(okWithoutNote.draft.note, null);
    }

    const missingDealId = normalizeMuseDealUpdateDraftInput({ status: '失注' });
    assert.equal(missingDealId.ok, false);

    const missingStatus = normalizeMuseDealUpdateDraftInput({ dealId: 'deal-1', status: '  ' });
    assert.equal(missingStatus.ok, false);

    const multilineStatus = normalizeMuseDealUpdateDraftInput({ dealId: 'deal-1', status: '提案中\n不正改行' });
    assert.equal(multilineStatus.ok, false);
  });

  it('includes dealId, status, and memo/note in buildSalesDataFromRaw deals output', () => {
    const sales = buildSalesDataFromRaw({
      companies: [{ id: 'comp-1', company_name: '株式会社テスト商事' }],
      deals: [
        {
          id: 'deal-100',
          company_id: 'comp-1',
          proposal_plan_name: '業務仕組み化支援プラン',
          total_amount: 980000,
          proposal_status: '最終交渉',
          status: '最終交渉',
          memo: '契約書ドラフト確認中',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-10T00:00:00Z',
        },
      ],
    });

    assert.equal(sales.deals.length, 1);
    assert.equal(sales.deals[0].id, 'deal-100');
    assert.equal(sales.deals[0].dealId, 'deal-100');
    assert.equal(sales.deals[0].status, '最終交渉');
    assert.equal(sales.deals[0].proposalStatus, '最終交渉');
    assert.equal(sales.deals[0].memo, '契約書ドラフト確認中');
    assert.equal(sales.deals[0].note, '契約書ドラフト確認中');
  });

  it('enforces auth scopes, queues deal_update drafts, executes on approval, and returns dealId/status on GET /api/muse/sales/deals', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevFetch = globalThis.fetch;

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';

    const readKey = generateMuseApiKey('read').rawKey;
    const writeKey = generateMuseApiKey('write').rawKey;
    const ownerId = '11111111-1111-1111-1111-111111111111';
    const queueId = '88888888-8888-8888-8888-888888888888';

    let dealStatus = '提案中';
    let dealNote: string | null = null;
    let draftRpcBody: any = null;
    let appliedCompleted = false;
    let queueStatus: 'pending' | 'approved' | 'executing' | 'executed' = 'pending';

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      const method = String(init?.method || 'GET').toUpperCase();
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {};

      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: ownerId, email: 'owner@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/rest/v1/muse_approval_queue')) {
        if (method === 'GET') {
          return new Response(
            JSON.stringify({
              id: queueId,
              owner_id: ownerId,
              action_type: 'deal_update',
              title: '商談ステータス更新案: deal-abc → 受注',
              status: queueStatus,
              draft_payload: {
                dealId: 'deal-abc',
                status: '受注',
                note: '契約締結完了',
                hasNote: true,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (method === 'PATCH') {
          queueStatus = body.status || 'approved';
          return new Response(
            JSON.stringify({
              id: queueId,
              owner_id: ownerId,
              action_type: 'deal_update',
              title: '商談ステータス更新案: deal-abc → 受注',
              status: queueStatus,
              draft_payload: {
                dealId: 'deal-abc',
                status: '受注',
                note: '契約締結完了',
                hasNote: true,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      if (url.includes('/rest/v1/muse_execution_logs')) {
        return new Response('[]', { status: 201, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/rest/v1/rpc/')) {
        const fnName = url.split('/rest/v1/rpc/')[1]?.split('?')[0];
        if (fnName === 'muse_api_create_draft') {
          if (body.p_key_hash === hashMuseApiKey(readKey)) {
            return new Response(
              JSON.stringify({ message: 'MUSE_FORBIDDEN: write 用APIキーが必要です' }),
              { status: 403, headers: { 'Content-Type': 'application/json' } },
            );
          }
          draftRpcBody = body;
          return new Response(
            JSON.stringify({
              id: queueId,
              owner_id: ownerId,
              action_type: body.p_action_type,
              title: body.p_title,
              summary: body.p_summary,
              target_ref: body.p_target_ref,
              draft_payload: body.p_draft_payload,
              status: 'pending',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_prepare_send_execution') {
          return new Response(
            JSON.stringify({
              queue_item: {
                id: queueId,
                action_type: 'deal_update',
                draft_payload: {
                  dealId: 'deal-abc',
                  status: '受注',
                  note: '契約締結完了',
                  hasNote: true,
                },
              },
              kill_switch_paused: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_apply_and_complete') {
          appliedCompleted = true;
          dealStatus = '受注';
          dealNote = '契約締結完了';
          return new Response(
            JSON.stringify({
              id: queueId,
              action_type: 'deal_update',
              status: 'executed',
              execution_result: {
                dealId: 'deal-abc',
                beforeStatus: '提案中',
                afterStatus: '受注',
                status: '受注',
                note: '契約締結完了',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_get_sales_data') {
          return new Response(
            JSON.stringify({
              companies: [{ id: 'comp-1', company_name: 'サビカンパートナーズ' }],
              deals: [
                {
                  id: 'deal-abc',
                  company_id: 'comp-1',
                  proposal_plan_name: '経営伴走プラン',
                  total_amount: 1200000,
                  proposal_status: dealStatus,
                  status: dealStatus,
                  memo: dealNote,
                  created_at: '2026-12-01T00:00:00Z',
                  updated_at: '2026-12-12T00:00:00Z',
                },
              ],
              leads: [],
              prospects: [],
              contacts: [],
              outbox_history: [],
              automation_jobs: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      return new Response(JSON.stringify({ error: `Unexpected fetch: ${method} ${url}` }), { status: 500 });
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    app.use(createMuseApiRouter());
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}`;

      // 1. 認証なしは401
      const unauthRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/deal-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dealId: 'deal-abc', status: '受注' }),
      });
      assert.equal(unauthRes.status, 401);

      // 2. 読み取りキーで書き込みは403
      const readRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/deal-update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-muse-api-key': readKey,
        },
        body: JSON.stringify({ dealId: 'deal-abc', status: '受注' }),
      });
      assert.equal(readRes.status, 403);

      // 3. 入力不足は400
      const badRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/deal-update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-muse-api-key': writeKey,
        },
        body: JSON.stringify({ dealId: 'deal-abc' }),
      });
      assert.equal(badRes.status, 400);

      // 4. writeキーで下書き登録成功
      const createRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/deal-update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-muse-api-key': writeKey,
        },
        body: JSON.stringify({ dealId: 'deal-abc', status: '受注', note: '契約締結完了' }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as any;
      assert.equal(createdJson.queueItem.action_type, 'deal_update');
      assert.equal(createdJson.queueItem.status, 'pending');
      assert.equal(draftRpcBody?.p_action_type, 'deal_update');
      assert.equal(draftRpcBody?.p_draft_payload?.dealId, 'deal-abc');
      assert.equal(draftRpcBody?.p_draft_payload?.status, '受注');
      assert.equal(draftRpcBody?.p_draft_payload?.note, '契約締結完了');

      // 5. 人間が承認→実行
      const approveRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${queueId}/approve`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeFakeJwt('authenticated')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ note: '承認OK', executeNow: true }),
      });
      assert.equal(approveRes.status, 200);
      const approveJson = (await approveRes.json()) as any;
      assert.equal(appliedCompleted, true);
      assert.equal(approveJson.executed, true);
      assert.equal(approveJson.queueItem.status, 'executed');
      assert.equal(approveJson.queueItem.execution_result.afterStatus, '受注');

      // 6. GET /api/muse/sales/deals で dealId と updated status を取得できること
      const dealsRes = await originalFetch(prevFetch, `${base}/api/muse/sales/deals?status=${encodeURIComponent('受注')}`, {
        headers: { 'x-muse-api-key': readKey },
      });
      assert.equal(dealsRes.status, 200);
      const dealsJson = (await dealsRes.json()) as any;
      assert.equal(dealsJson.total, 1);
      assert.equal(dealsJson.deals[0].dealId, 'deal-abc');
      assert.equal(dealsJson.deals[0].status, '受注');
      assert.equal(dealsJson.deals[0].note, '契約締結完了');
    } finally {
      globalThis.fetch = prevFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
    }
  });

  it('defines muse_deal_update_history, action_type check, and deal_update RPC handling in SQL migration', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261217000000_muse_deal_update_api.sql');
    assert.equal(fs.existsSync(sqlPath), true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.muse_deal_update_history'));
    assert.ok(sql.includes("'deal_update'"));
    assert.ok(sql.includes('UPDATE public.deals'));
    assert.ok(sql.includes('INSERT INTO public.muse_deal_update_history'));
    assert.ok(sql.includes('muse_api_get_sales_data'));
    assert.ok(sql.includes('muse_api_get_logs'));
  });
});

describe('Muse Extended Domains & Queue Deletion/Cleanup', () => {
  it('enforces draft-first vs confirmation for contracts/invoices/retainers and filters operations by type', () => {
    // New contract defaults to draft and rejects signed without confirm: true
    const newContractDraft = normalizeMuseContractDraftInput({
      title: '顧問業務委託契約',
      counterpartyName: 'テスト株式会社',
      amount: 300000,
    });
    assert.equal(newContractDraft.ok, true);
    if (newContractDraft.ok) {
      assert.equal(newContractDraft.draft.status, 'draft');
      assert.equal(newContractDraft.draft.requiresConfirmation, false);
    }

    const unconfirmedSigned = normalizeMuseContractDraftInput({
      title: '即時確定テスト',
      status: 'signed',
    });
    assert.equal(unconfirmedSigned.ok, false);

    const confirmedUpdate = normalizeMuseContractDraftInput({
      contractId: '11111111-1111-4111-8111-111111111111',
      status: 'signed',
    });
    assert.equal(confirmedUpdate.ok, true);
    if (confirmedUpdate.ok) {
      assert.equal(confirmedUpdate.draft.operation, 'confirm');
      assert.equal(confirmedUpdate.draft.requiresConfirmation, true);
    }

    // Invoice computes 10% tax and blocks issued without confirm: true on new create
    const invoiceDraft = normalizeMuseInvoiceDraftInput({
      title: '12月度顧問料',
      amount: 200000,
      dueDate: '2026-12-31',
    });
    assert.equal(invoiceDraft.ok, true);
    if (invoiceDraft.ok) {
      assert.equal(invoiceDraft.draft.status, 'draft');
      assert.equal(invoiceDraft.draft.taxAmount, 20000);
      assert.equal(invoiceDraft.draft.requiresConfirmation, false);
    }

    const invoiceConfirmDenied = normalizeMuseInvoiceDraftInput({
      title: '12月度請求',
      status: 'issued',
    });
    assert.equal(invoiceConfirmDenied.ok, false);

    // Retainer defaults to planned and supports meeting notes
    const retainerDraft = normalizeMuseRetainerDraftInput({
      title: '伴走支援A社',
      serviceType: 'implementation_support',
      meeting: {
        topic: '第1回定例',
        decisions: '来週までにKPI確定',
      },
    });
    assert.equal(retainerDraft.ok, true);
    if (retainerDraft.ok) {
      assert.equal(retainerDraft.draft.status, 'planned');
      assert.equal(retainerDraft.draft.requiresConfirmation, false);
      assert.equal(retainerDraft.draft.meeting?.topic, '第1回定例');
    }

    // buildOperationsDataFromRaw type filtering keeps summary counts while scoping arrays
    const ops = buildOperationsDataFromRaw(
      {
        contracts: [{ id: 'c1', title: '契約1', status: 'draft', amount: 100000 }],
        invoices: [{ id: 'i1', title: '請求1', status: 'issued', amount: 50000 }],
        engagements: [{ id: 'e1', title: '顧問1', status: 'active' }],
        meetings: [{ id: 'm1', engagement_id: 'e1', topic: '定例' }],
        customers: [{ id: 'cu1', company_id: 'comp-1', contract_status: 'active' }],
      },
      { type: 'contract' },
    );
    assert.equal(ops.summary.contractsCount, 1);
    assert.equal(ops.summary.invoicesCount, 1);
    assert.equal(ops.contracts.length, 1);
    assert.equal(ops.invoices.length, 0);
    assert.equal(ops.retainers.length, 0);
    assert.equal(ops.meetings.length, 0);
    assert.equal(ops.customers.length, 0);
  });

  it('normalizes task, inbox triage, prospect registration, and personalized OS outreach templates', () => {
    const taskRes = normalizeMuseTaskDraftInput({
      title: '見積書の最終確認',
      priority: 'high',
      dueDate: '2026-12-20',
      assigneeType: 'ai',
    });
    assert.equal(taskRes.ok, true);
    if (taskRes.ok) {
      assert.equal(taskRes.draft.operation, 'create');
      assert.equal(taskRes.draft.status, 'waiting');
      assert.equal(taskRes.draft.priority, 'high');
    }

    const tasksSummary = buildTasksDataFromRaw(
      {
        projects: [{ id: 'p1', name: '年末商戦プロジェクト', status: 'active', priority: 'high' }],
        tasks: [
          { id: 't1', project_id: 'p1', title: '資料作成', status: 'waiting', priority: 'high' },
          { id: 't2', project_id: 'p1', title: '送付完了', status: 'completed', priority: 'low' },
        ],
      },
      { status: 'waiting' },
    );
    assert.equal(tasksSummary.summaryCounts.total, 2);
    assert.equal(tasksSummary.summaryCounts.waiting, 1);
    assert.equal(tasksSummary.tasks.length, 1);
    assert.equal(tasksSummary.tasks[0].projectName, '年末商戦プロジェクト');

    const triageEmail = normalizeMuseInboxTriageDraftInput({
      channel: 'email',
      itemId: 'msg-123',
      action: 'dismiss',
      triageCategory: 'sales_inquiry',
      memo: '担当へ引き継ぎ済み',
    });
    assert.equal(triageEmail.ok, true);
    if (triageEmail.ok) {
      assert.equal(triageEmail.draft.markRead, true);
      assert.equal(triageEmail.draft.dismiss, true);
      assert.equal(triageEmail.draft.status, 'resolved');
    }

    const badTriage = normalizeMuseInboxTriageDraftInput({
      channel: 'forms',
      itemId: 'sub-1',
      status: 'invalid_status',
    });
    assert.equal(badTriage.ok, false);

    const prospectRes = normalizeMuseProspectCompanyDraftInput({
      companyName: '株式会社テスト建設',
      industry: '建設業',
      email: 'info@test-kensetsu.example.jp',
      contactName: '佐藤 健',
      aiScore: 88,
    });
    assert.equal(prospectRes.ok, true);
    if (prospectRes.ok) {
      assert.equal(prospectRes.draft.registerProspect, true);
      assert.equal(prospectRes.draft.aiScore, 88);
    }

    const catalog = buildOsOutreachTemplatesCatalog();
    assert.equal(catalog.templates.length, 7);
    assert.equal(catalog.templates[0].templateKey, 'one_shot');

    const outreachInput = normalizeMusePersonalizedOutreachDraftInput({
      templateKey: 'one_shot',
      companyId: 'comp-99',
      openingHook: '貴社のDX推進記事を拝見しご連絡いたしました。',
      customParagraph: '同業界で月次業務を35%削減した事例資料も同封可能です。',
    });
    assert.equal(outreachInput.ok, true);
    if (outreachInput.ok) {
      const rendered = renderPersonalizedOutreachFromOsTemplate({
        input: outreachInput.input,
        resolvedContext: {
          companyId: 'comp-99',
          companyName: 'ミライ製造株式会社',
          contactName: '高橋 部長',
          industry: '製造業',
          email: 'takahashi@mirai.example.jp',
          emailConsentStatus: 'unknown',
        },
      });
      assert.equal(rendered.recipientEmail, 'takahashi@mirai.example.jp');
      assert.ok(rendered.title.includes('ミライ製造株式会社'));
      assert.ok(rendered.body.includes('高橋 部長 様'));
      assert.ok(rendered.body.includes('製造業'));
      assert.ok(rendered.body.includes('貴社のDX推進記事を拝見しご連絡いたしました。'));
      assert.ok(rendered.body.includes('同業界で月次業務を35%削減した事例資料も同封可能です。'));
      assert.equal(/\{\{[^}]+\}\}/.test(`${rendered.subject}\n${rendered.body}`), false);

      const withoutContact = renderPersonalizedOutreachFromOsTemplate({
        input: outreachInput.input,
        resolvedContext: {
          companyId: 'comp-99',
          companyName: 'ミライ製造株式会社',
          industry: '製造業',
          email: 'info@mirai.example.jp',
        },
      });
      assert.ok(withoutContact.body.includes('ミライ製造株式会社 ご担当者 様'));
    }
  });

  it('validates deletable queue statuses and rejects pending/approved/executing in bulk cleanup helper', () => {
    assert.equal(isMuseQueueStatusDeletable('executed'), true);
    assert.equal(isMuseQueueStatusDeletable('failed'), true);
    assert.equal(isMuseQueueStatusDeletable('rejected'), true);
    assert.equal(isMuseQueueStatusDeletable('pending'), false);
    assert.equal(isMuseQueueStatusDeletable('approved'), false);
    assert.equal(isMuseQueueStatusDeletable('executing'), false);

    const defCleanup = normalizeMuseQueueCleanupStatuses(undefined);
    assert.equal(defCleanup.ok, true);
    if (defCleanup.ok) {
      assert.deepEqual(defCleanup.statuses, ['executed', 'failed', 'rejected']);
    }

    const partialCleanup = normalizeMuseQueueCleanupStatuses(['executed', 'rejected', 'executed']);
    assert.equal(partialCleanup.ok, true);
    if (partialCleanup.ok) {
      assert.deepEqual(partialCleanup.statuses, ['executed', 'rejected']);
    }

    const forbiddenPending = normalizeMuseQueueCleanupStatuses(['pending', 'executed']);
    assert.equal(forbiddenPending.ok, false);
  });

  it('serves extended Muse domain routes, personalized outreach approval+send, and enforces queue delete/cleanup rules', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevResendKey = process.env.RESEND_API_KEY;
    const prevResendFrom = process.env.RESEND_FROM_EMAIL;
    const prevFetch = globalThis.fetch;

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'contact@mstcorp.info';

    const readKey = generateMuseApiKey('read').rawKey;
    const writeKey = generateMuseApiKey('write').rawKey;
    const ownerId = '11111111-1111-1111-1111-111111111111';
    const pendingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const approvedId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const executedId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const failedId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const rejectedId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const outreachQueueId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const prospectOptedOutId = '22222222-2222-4222-8222-222222222222';
    const prospectActiveId = '33333333-3333-4333-8333-333333333333';

    type QueueRow = {
      id: string;
      owner_id: string;
      action_type: string;
      title: string;
      status: 'pending' | 'approved' | 'rejected' | 'executing' | 'executed' | 'failed';
      draft_payload: Record<string, any>;
    };

    let queueRows: QueueRow[] = [
      { id: pendingId, owner_id: ownerId, action_type: 'task_upsert', title: '承認待ちタスク', status: 'pending', draft_payload: {} },
      { id: approvedId, owner_id: ownerId, action_type: 'contract_draft', title: '承認済み契約', status: 'approved', draft_payload: {} },
      { id: executedId, owner_id: ownerId, action_type: 'inbox_triage', title: '実行済み振り分け', status: 'executed', draft_payload: {} },
      { id: failedId, owner_id: ownerId, action_type: 'prospect_company_register', title: '失敗登録', status: 'failed', draft_payload: {} },
      { id: rejectedId, owner_id: ownerId, action_type: 'invoice_draft', title: '却下請求', status: 'rejected', draft_payload: {} },
    ];
    const logInserts: any[] = [];
    const resendPayloads: any[] = [];
    let sendArtifactsCalled = false;

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      const method = String(init?.method || 'GET').toUpperCase();
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {};

      if (url === 'https://api.resend.com/emails') {
        resendPayloads.push(body);
        return new Response(JSON.stringify({ id: 're_msg_outreach_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: ownerId, email: 'owner@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/rest/v1/muse_execution_logs')) {
        logInserts.push(body);
        return new Response('[]', { status: 201, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/rest/v1/muse_approval_queue')) {
        const parsedUrl = new URL(url);
        const idParam = parsedUrl.searchParams.get('id');
        const statusParam = parsedUrl.searchParams.get('status');
        const targetId = idParam?.startsWith('eq.') ? idParam.slice(3) : null;

        if (method === 'GET' && targetId) {
          const found = queueRows.find((r) => r.id === targetId) || null;
          return new Response(JSON.stringify(found), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'PATCH' && targetId) {
          const idx = queueRows.findIndex((r) => r.id === targetId);
          if (idx >= 0) {
            queueRows[idx] = { ...queueRows[idx], ...body };
          }
          return new Response(JSON.stringify(queueRows[idx] || null), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'DELETE') {
          let allowedStatuses: string[] | null = null;
          if (statusParam?.startsWith('in.(') && statusParam.endsWith(')')) {
            allowedStatuses = statusParam
              .slice(4, -1)
              .split(',')
              .map((s) => s.replace(/^"+|"+$/g, '').trim());
          }
          const matched = queueRows.filter((r) => {
            if (targetId && r.id !== targetId) return false;
            if (allowedStatuses && !allowedStatuses.includes(r.status)) return false;
            return true;
          });
          const matchedIds = new Set(matched.map((m) => m.id));
          queueRows = queueRows.filter((r) => !matchedIds.has(r.id));
          if (targetId) {
            return new Response(JSON.stringify(matched[0] || null), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify(matched), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (url.includes('/rest/v1/rpc/')) {
        const fnName = url.split('/rest/v1/rpc/')[1]?.split('?')[0];

        if (fnName === 'muse_api_get_operations') {
          return new Response(
            JSON.stringify({
              contracts: [{ id: 'c1', title: '顧問契約A', status: 'draft', amount: 150000 }],
              invoices: [{ id: 'i1', title: '請求書A', status: 'draft', amount: 150000 }],
              engagements: [{ id: 'e1', title: '伴走支援A', status: 'planned' }],
              meetings: [],
              customers: [],
              companies: [],
              contacts: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_get_tasks') {
          return new Response(
            JSON.stringify({
              projects: [{ id: 'proj-1', name: '集客強化', status: 'active', priority: 'high' }],
              tasks: [{ id: 'task-1', project_id: 'proj-1', title: 'LP改修', status: 'waiting', priority: 'high' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_get_outreach_templates') {
          return new Response(
            JSON.stringify({
              scenarios: [],
              forms: [{ id: 'f1', name: '経営診断', public_slug: 'keiei-check', form_type: 'diagnosis' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_resolve_outreach_context') {
          const isOptedOut = body.p_prospect_id === prospectOptedOutId;
          return new Response(
            JSON.stringify({
              prospect: {
                id: body.p_prospect_id,
                email: isOptedOut ? 'stop@example.jp' : 'ceo@growth.example.jp',
                contact_person: '鈴木 代表',
                opted_out: isOptedOut,
              },
              company: {
                id: 'comp-growth',
                company_name: 'グローステック株式会社',
                industry: 'IT・SaaS',
              },
              contact: {
                id: '44444444-4444-4444-8444-444444444444',
                full_name: '鈴木 代表',
                email: isOptedOut ? 'stop@example.jp' : 'ceo@growth.example.jp',
                email_consent_status: isOptedOut ? 'opted_out' : 'opted_in',
              },
              scenarios: [],
              default_diagnostic_url: 'https://corp.mstcorp.info/f/keiei-check',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_create_draft') {
          if (body.p_key_hash === hashMuseApiKey(readKey)) {
            return new Response(
              JSON.stringify({ message: 'MUSE_FORBIDDEN: write 用APIキーが必要です' }),
              { status: 403, headers: { 'Content-Type': 'application/json' } },
            );
          }
          const createdId =
            body.p_action_type === 'personalized_sales_outreach'
              ? outreachQueueId
              : '99999999-9999-4999-8999-999999999999';
          const newRow: QueueRow = {
            id: createdId,
            owner_id: ownerId,
            action_type: body.p_action_type,
            title: body.p_title,
            status: 'pending',
            draft_payload: body.p_draft_payload || {},
          };
          queueRows.push(newRow);
          return new Response(JSON.stringify(newRow), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (fnName === 'muse_api_prepare_send_execution') {
          const item = queueRows.find((r) => r.id === body.p_queue_id);
          return new Response(
            JSON.stringify({
              queue_item: item,
              kill_switch_paused: false,
              email_settings: { senderName: 'MSTテスト', senderEmail: 'contact@mstcorp.info' },
              recipients: [
                {
                  prospectId: prospectActiveId,
                  companyId: 'comp-growth',
                  contactId: '44444444-4444-4444-8444-444444444444',
                  email: 'ceo@growth.example.jp',
                  emailConsentStatus: 'opted_in',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_record_send_artifacts') {
          sendArtifactsCalled = true;
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (fnName === 'muse_api_apply_and_complete') {
          const idx = queueRows.findIndex((r) => r.id === body.p_queue_id);
          if (idx >= 0) queueRows[idx].status = 'executed';
          return new Response(
            JSON.stringify({
              ...queueRows[idx],
              status: 'executed',
              execution_result: body.p_external_result || {},
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_delete_queue_item') {
          if (body.p_key_hash === hashMuseApiKey(readKey)) {
            return new Response(
              JSON.stringify({ message: 'MUSE_FORBIDDEN: write 用APIキーが必要です' }),
              { status: 403, headers: { 'Content-Type': 'application/json' } },
            );
          }
          const target = queueRows.find((r) => r.id === body.p_queue_id);
          if (!target) {
            return new Response(JSON.stringify({ message: 'MUSE_NOT_FOUND: 見つかりません' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (!isMuseQueueStatusDeletable(target.status)) {
            return new Response(
              JSON.stringify({ message: 'MUSE_NOT_APPROVED: 承認待ちの項目は削除できません' }),
              { status: 409, headers: { 'Content-Type': 'application/json' } },
            );
          }
          queueRows = queueRows.filter((r) => r.id !== target.id);
          return new Response(
            JSON.stringify({ deletedId: target.id, status: target.status, title: target.title }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (fnName === 'muse_api_cleanup_queue') {
          const statuses: string[] = Array.isArray(body.p_statuses)
            ? body.p_statuses
            : ['executed', 'failed', 'rejected'];
          const deleted = queueRows.filter((r) => statuses.includes(r.status));
          const deletedIds = deleted.map((d) => d.id);
          queueRows = queueRows.filter((r) => !statuses.includes(r.status));
          return new Response(
            JSON.stringify({ deletedCount: deleted.length, deletedIds, statuses }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }

      return new Response(JSON.stringify({ error: `Unexpected fetch: ${method} ${url}` }), { status: 500 });
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    app.use(createMuseApiRouter());
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}`;

      // 1. Read endpoints
      const opsRes = await originalFetch(prevFetch, `${base}/api/muse/operations?type=contract`, {
        headers: { 'x-muse-api-key': readKey },
      });
      assert.equal(opsRes.status, 200);
      const opsJson = (await opsRes.json()) as any;
      assert.equal(opsJson.contracts.length, 1);
      assert.equal(opsJson.invoices.length, 0);
      assert.equal(opsJson.summary.invoicesCount, 1);

      const tasksRes = await originalFetch(prevFetch, `${base}/api/muse/tasks`, {
        headers: { 'x-muse-api-key': readKey },
      });
      assert.equal(tasksRes.status, 200);
      const tasksJson = (await tasksRes.json()) as any;
      assert.equal(tasksJson.tasks.length, 1);

      const tplRes = await originalFetch(prevFetch, `${base}/api/muse/sales/outreach-templates`, {
        headers: { 'x-muse-api-key': readKey },
      });
      assert.equal(tplRes.status, 200);
      const tplJson = (await tplRes.json()) as any;
      assert.equal(tplJson.templates.length, 7);

      // 2. Draft routes reject readKey and accept writeKey
      for (const [endpoint, payload] of [
        ['/api/muse/drafts/contract', { title: '新規契約ドラフト' }],
        ['/api/muse/drafts/invoice', { title: '新規請求ドラフト', amount: 100000 }],
        ['/api/muse/drafts/retainer', { title: '新規顧問ドラフト' }],
        ['/api/muse/drafts/task', { title: '新規タスク案' }],
        ['/api/muse/drafts/inbox-triage', { channel: 'line', itemId: 'U1234', action: 'dismiss' }],
        ['/api/muse/drafts/prospect-company', { companyName: '株式会社テスト見込み' }],
      ] as const) {
        const forbidden = await originalFetch(prevFetch, `${base}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-muse-api-key': readKey },
          body: JSON.stringify(payload),
        });
        assert.equal(forbidden.status, 403);

        const created = await originalFetch(prevFetch, `${base}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-muse-api-key': writeKey },
          body: JSON.stringify(payload),
        });
        assert.equal(created.status, 201);
        const createdJson = (await created.json()) as any;
        assert.equal(createdJson.queueItem.status, 'pending');
      }

      // 3. Personalized sales outreach rejects opted_out, queues active prospect, and sends via Resend on approval
      const optOutRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/personalized-outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-muse-api-key': writeKey },
        body: JSON.stringify({ templateKey: 'one_shot', prospectId: prospectOptedOutId }),
      });
      assert.equal(optOutRes.status, 400);

      const outreachCreateRes = await originalFetch(prevFetch, `${base}/api/muse/drafts/personalized-outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-muse-api-key': writeKey },
        body: JSON.stringify({
          templateKey: 'one_shot',
          prospectId: prospectActiveId,
          openingHook: 'SaaS業界での急成長を拝見いたしました。',
        }),
      });
      assert.equal(outreachCreateRes.status, 201);

      const approveOutreachRes = await originalFetch(
        prevFetch,
        `${base}/api/muse/queue/${outreachQueueId}/approve`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${makeFakeJwt('authenticated')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ executeNow: true }),
        },
      );
      assert.equal(approveOutreachRes.status, 200);
      assert.equal(resendPayloads.length, 1);
      assert.equal(resendPayloads[0].to[0], 'ceo@growth.example.jp');
      assert.equal(sendArtifactsCalled, true);

      // 4. Queue deletion & bulk cleanup protections
      const unauthDelRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${executedId}`, {
        method: 'DELETE',
      });
      assert.equal(unauthDelRes.status, 401);

      const readKeyDelRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${executedId}`, {
        method: 'DELETE',
        headers: { 'x-muse-api-key': readKey },
      });
      assert.equal(readKeyDelRes.status, 403);

      // Pending & approved items must NOT be deletable (409)
      const pendingDelRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${pendingId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${makeFakeJwt('authenticated')}` },
      });
      assert.equal(pendingDelRes.status, 409);

      const approvedDelRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${approvedId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${makeFakeJwt('authenticated')}` },
      });
      assert.equal(approvedDelRes.status, 409);

      // Single delete of executed item succeeds (OS user JWT)
      const singleDelRes = await originalFetch(prevFetch, `${base}/api/muse/queue/${executedId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${makeFakeJwt('authenticated')}` },
      });
      assert.equal(singleDelRes.status, 200);
      const singleDelJson = (await singleDelRes.json()) as any;
      assert.equal(singleDelJson.deletedId, executedId);

      // Bulk cleanup rejects pending status (400)
      const badBulkRes = await originalFetch(prevFetch, `${base}/api/muse/queue/cleanup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeFakeJwt('authenticated')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ statuses: ['pending', 'failed'] }),
      });
      assert.equal(badBulkRes.status, 400);

      // Bulk cleanup deletes remaining failed/rejected/executed items while keeping pending/approved
      const bulkRes = await originalFetch(prevFetch, `${base}/api/muse/queue/cleanup`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeFakeJwt('authenticated')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ statuses: ['executed', 'failed', 'rejected'] }),
      });
      assert.equal(bulkRes.status, 200);
      const bulkJson = (await bulkRes.json()) as any;
      assert.ok(bulkJson.deletedCount >= 3); // outreachQueueId (executed), failedId, rejectedId
      assert.ok(queueRows.some((r) => r.id === pendingId));
      assert.ok(queueRows.some((r) => r.id === approvedId));
      assert.ok(logInserts.some((l) => l.operation === 'queue_deleted'));
      assert.ok(logInserts.some((l) => l.operation === 'queue_bulk_deleted'));
    } finally {
      globalThis.fetch = prevFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = prevResendFrom;
    }
  });

  it('defines extended action types, RPCs, triage columns, and queue cleanup RPCs in SQL migration', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261218000000_muse_extended_operations_api.sql');
    assert.equal(fs.existsSync(sqlPath), true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    for (const token of [
      "'contract_draft'",
      "'invoice_draft'",
      "'retainer_draft'",
      "'task_upsert'",
      "'inbox_triage'",
      "'prospect_company_register'",
      "'personalized_sales_outreach'",
      'triage_category',
      'triage_status',
      'muse_api_get_operations',
      'muse_api_get_tasks',
      'muse_api_get_outreach_templates',
      'muse_api_resolve_outreach_context',
      'muse_api_delete_queue_item',
      'muse_api_cleanup_queue',
    ]) {
      assert.ok(sql.includes(token), `Missing ${token} in 20261218000000_muse_extended_operations_api.sql`);
    }
  });
});



