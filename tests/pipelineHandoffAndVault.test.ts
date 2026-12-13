import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractEmailAddressAndName,
  shouldAutoCreateLeadFromInboundEmail,
  resolveAutoDocumentTypeForDealStage,
  isContractSignedStatus,
  buildDealStageDocumentDraftMeta,
} from '../src/utils/pipelineHandoff.js';
import {
  normalizeMuseMaterialInput,
  buildMaterialsListFromRaw,
} from '../server/museHelpers.js';
import { normalizeWorkspaceTab } from '../src/utils/workspaceRoutePersistence.js';

const REPO_ROOT = process.cwd();

describe('Pipeline Handoff Helpers (Acquisition -> CRM -> Documents -> Billing)', () => {
  it('extractEmailAddressAndName parses display name and email accurately', () => {
    assert.deepEqual(extractEmailAddressAndName('"山田 太郎" <Yamada@Example.COM>'), {
      email: 'yamada@example.com',
      displayName: '山田 太郎',
    });
    assert.deepEqual(extractEmailAddressAndName('info@client.co.jp'), {
      email: 'info@client.co.jp',
      displayName: '',
    });
  });

  it('shouldAutoCreateLeadFromInboundEmail skips noreply, TimeRex, and owner self emails', () => {
    const valid = shouldAutoCreateLeadFromInboundEmail({
      fromRaw: '田中花子 <tanaka@acme.jp>',
      subject: '導入のご相談について',
      textBody: '詳細資料をお送りください。',
      ownerEmail: 'owner@mstcorp.info',
    });
    assert.equal(valid.shouldCreate, true);
    assert.equal(valid.email, 'tanaka@acme.jp');
    assert.equal(valid.displayName, '田中花子');

    const noreply = shouldAutoCreateLeadFromInboundEmail({
      fromRaw: 'NoReply <noreply@service.example.com>',
      subject: 'Notification',
      textBody: 'Automated notice',
      ownerEmail: 'owner@mstcorp.info',
    });
    assert.equal(noreply.shouldCreate, false);
    assert.equal(noreply.reason, 'system_noreply_address');

    const timerex = shouldAutoCreateLeadFromInboundEmail({
      fromRaw: 'TimeRex <no-reply@timerex.net>',
      subject: '【TimeRex】日程確定のお知らせ',
      textBody: 'TimeRex',
    });
    assert.equal(timerex.shouldCreate, false);
    assert.equal(timerex.reason, 'timerex_notification');

    const selfMail = shouldAutoCreateLeadFromInboundEmail({
      fromRaw: 'Owner <owner@mstcorp.info>',
      subject: 'テスト',
      ownerEmail: 'owner@mstcorp.info',
    });
    assert.equal(selfMail.shouldCreate, false);
    assert.equal(selfMail.reason, 'owner_self_email');
  });

  it('resolveAutoDocumentTypeForDealStage maps deal progression stages to document types', () => {
    assert.equal(resolveAutoDocumentTypeForDealStage('面談完了'), 'proposal');
    assert.equal(resolveAutoDocumentTypeForDealStage('要件提案'), 'proposal');
    assert.equal(resolveAutoDocumentTypeForDealStage('提案中'), 'proposal');
    assert.equal(resolveAutoDocumentTypeForDealStage('見積提示'), 'estimate');
    assert.equal(resolveAutoDocumentTypeForDealStage('見積提出'), 'estimate');
    assert.equal(resolveAutoDocumentTypeForDealStage('最終交渉'), 'contract');
    assert.equal(resolveAutoDocumentTypeForDealStage('失注'), null);
    assert.equal(resolveAutoDocumentTypeForDealStage('未着手'), null);
  });

  it('isContractSignedStatus recognizes signed contract variants', () => {
    assert.equal(isContractSignedStatus('signed'), true);
    assert.equal(isContractSignedStatus('active'), true);
    assert.equal(isContractSignedStatus('締結済み'), true);
    assert.equal(isContractSignedStatus('draft'), false);
    assert.equal(isContractSignedStatus('sent'), false);
  });

  it('buildDealStageDocumentDraftMeta escapes HTML special characters in titles/body', () => {
    const draft = buildDealStageDocumentDraftMeta({
      documentType: 'estimate',
      dealName: '<script>alert(1)</script>',
      companyName: '株式会社テスト & パートナーズ',
      contactName: '佐藤"一郎"',
      amount: 350000,
      stageName: '見積提示',
    });
    assert.ok(draft.title.includes('御見積書'));
    assert.ok(!draft.bodyHtml.includes('<script>alert(1)</script>'));
    assert.ok(draft.bodyHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(draft.bodyHtml.includes('350,000円（税別）'));
  });
});

describe('Muse Materials Vault API Helpers', () => {
  it('normalizeMuseMaterialInput validates link URLs safely and handles text deliverables', () => {
    const badUrl = normalizeMuseMaterialInput({
      title: '危険リンク',
      itemType: 'link',
      externalUrl: 'javascript:alert(1)',
    });
    assert.equal(badUrl.ok, false);

    const missingContent = normalizeMuseMaterialInput({
      title: '空テキスト',
      itemType: 'text',
    });
    assert.equal(missingContent.ok, false);

    const textOk = normalizeMuseMaterialInput({
      title: '競合分析レポート',
      category: 'document',
      contentText: '# 分析サマリー\n本文テキスト',
      externalKey: 'competitor-report-v1',
    });
    assert.equal(textOk.ok, true);
    if (textOk.ok) {
      assert.equal(textOk.material.itemType, 'text');
      assert.equal(textOk.material.sourceType, 'muse');
      assert.equal(textOk.material.externalKey, 'muse:competitor-report-v1');
      assert.equal(textOk.material.mimeType, 'text/markdown');
    }

    const linkOk = normalizeMuseMaterialInput({
      title: '公開ホワイトペーパー',
      category: 'landing_page',
      externalUrl: 'https://corp.mstcorp.info/docs/sample',
      status: 'approved',
    });
    assert.equal(linkOk.ok, true);
    if (linkOk.ok) {
      assert.equal(linkOk.material.itemType, 'link');
      assert.equal(linkOk.material.status, 'approved');
      assert.equal(linkOk.material.externalUrl, 'https://corp.mstcorp.info/docs/sample');
    }
  });

  it('buildMaterialsListFromRaw calculates counts and applies sourceType & query filters', () => {
    const raw = [
      {
        id: 'mat-1',
        title: 'Muse提案ドラフト',
        category: 'document',
        item_type: 'text',
        status: 'published',
        source_type: 'muse',
        content_text: '提案本文',
        notes: 'Muse作成',
      },
      {
        id: 'mat-2',
        title: '手動アップロード資料',
        category: 'other',
        item_type: 'file',
        status: 'published',
        source_type: 'manual',
        notes: '社内資料',
      },
    ];
    const res = buildMaterialsListFromRaw(raw, { sourceType: 'muse', q: '提案' });
    assert.equal(res.counts.total, 2);
    assert.equal(res.counts.muse, 1);
    assert.equal(res.counts.manual, 1);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].id, 'mat-1');
  });
});

describe('Navigation Cleanup & Unified Materials Hub Wiring', () => {
  it('redirects legacy removed tabs safely via normalizeWorkspaceTab', () => {
    assert.equal(normalizeWorkspaceTab('materials_hub'), 'materials_hub');
    assert.equal(normalizeWorkspaceTab('category_hub'), 'product_hub');
    assert.equal(normalizeWorkspaceTab('ai_presets'), 'automations');
  });

  it('verifies funnel handoff, vault migration SQL, and manual fallback routes exist', () => {
    const sql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/20261219000000_funnel_handoff_and_muse_materials_api.sql'),
      'utf8',
    );
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.muse_api_get_materials/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.muse_api_register_material/);
    assert.match(sql, /AFTER INSERT OR UPDATE ON public\.customer_contracts/);
    assert.match(sql, /'muse:article:' \|\| v_article_id/);
    assert.match(sql, /'muse:document:' \|\| v_doc_row\.id::text/);
    assert.match(sql, /v_deal_doc_type/);
    assert.match(sql, /INSERT INTO public\.customer_invoices/);
    assert.match(sql, /INSERT INTO public\.customer_service_engagements/);

    const funnel = fs.readFileSync(path.join(REPO_ROOT, 'server/funnelOrchestration.ts'), 'utf8');
    assert.match(funnel, /export async function ensureLeadFromLineInboundMessage/);
    assert.match(funnel, /export async function ensureLeadFromInboundEmail/);
    assert.match(funnel, /export async function ensureDocumentDraftForDealProgression/);
    assert.match(funnel, /export async function ensureContractSignedDownstream/);

    const hubExists = fs.existsSync(path.join(REPO_ROOT, 'src/components/materials/MaterialsUnifiedHub.tsx'));
    assert.equal(hubExists, true);
  });
});
