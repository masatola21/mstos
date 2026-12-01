import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArticleDraftFromSnsAccount,
  buildSnsPostDraftContextFromAccount,
  countSavedAssetsByPlatform,
  formatSnsAccountAsMaterialText,
  mergeSnsAccountsWithDefaults,
  normalizeSnsUrl,
  type SnsAccountProfile,
} from '../src/utils/snsAccountsRegistry.js';
import { buildAutoContentContext } from '../src/utils/contentResearchContext.js';
import { buildOwnMediaArticlePrompt } from '../src/utils/articleSnsLink.js';
import type { MarketingAsset } from '../src/services/marketingAssetService.js';

const sampleAccount: SnsAccountProfile = {
  id: 'sns_threads',
  platform: 'threads',
  label: 'Threads',
  accountName: '@mst_corp',
  url: 'https://www.threads.net/@mst_corp',
  status: 'active',
  followerCount: '1,420',
  postingCadence: '週3回',
  lastPostedAt: '2026-11-29',
  latestPostUrl: 'https://www.threads.net/@mst_corp/post/123',
  themeDirection: '中小企業社長向けに、現場から抜けるための仕組み化と会議ルールを発信',
  recentInsightsMemo: '「定例会議を30分減らす議事録の型」の投稿に保存と相談が多く寄せられた。',
  fetchedSummary: '',
  updatedAt: '2026-11-29T10:00:00.000Z',
};

describe('SNS Accounts Registry & Knowledge Material Integration Tests', () => {
  it('normalizes valid URLs and rejects unsafe schemes', () => {
    assert.equal(normalizeSnsUrl('threads.net/@mst_corp'), 'https://threads.net/@mst_corp');
    assert.equal(normalizeSnsUrl('https://x.com/mst_corp'), 'https://x.com/mst_corp');
    assert.equal(normalizeSnsUrl('javascript:alert(1)'), '');
    assert.equal(normalizeSnsUrl('data:text/html,hi'), '');
    assert.equal(normalizeSnsUrl('   '), '');
  });

  it('merges saved accounts with default platform entries while preserving custom ones', () => {
    const custom: SnsAccountProfile = {
      ...sampleAccount,
      id: 'sns_custom_tiktok',
      platform: 'tiktok',
      label: 'TikTok公式',
      url: 'https://www.tiktok.com/@mst_corp',
    };
    const merged = mergeSnsAccountsWithDefaults([sampleAccount, custom]);
    assert.ok(merged.some((a) => a.id === 'sns_threads' && a.accountName === '@mst_corp'));
    assert.ok(merged.some((a) => a.id === 'sns_custom_tiktok'));
    assert.ok(merged.some((a) => a.id === 'sns_youtube'));
  });

  it('counts saved OS assets by SNS platform', () => {
    const assets: MarketingAsset[] = [
      {
        id: 'a1',
        title: '【Threads】会議を減らすコツ…',
        asset_type: 'draft',
        source: 'upload',
        storage_path: null,
        external_url: null,
        mime_type: null,
        file_size_bytes: null,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'draft',
        notes: '【プラットフォーム】: Threads',
        created_at: '2026-11-28T00:00:00Z',
        updated_at: '2026-11-29T00:00:00Z',
      },
      {
        id: 'a2',
        title: '【X (旧Twitter)】仕組み化の第一歩…',
        asset_type: 'draft',
        source: 'upload',
        storage_path: null,
        external_url: null,
        mime_type: null,
        file_size_bytes: null,
        strategy_record_id: null,
        tool_record_id: null,
        product_id: null,
        status: 'draft',
        notes: '【プラットフォーム】: X (旧Twitter)',
        created_at: '2026-11-28T00:00:00Z',
        updated_at: '2026-11-28T00:00:00Z',
      },
    ];
    const counts = countSavedAssetsByPlatform(assets);
    assert.equal(counts.threads.count, 1);
    assert.equal(counts.x.count, 1);
    assert.equal(counts.instagram.count, 0);
  });

  it('formats SNS account status into reusable material for both SNS posts and HP articles', () => {
    const material = formatSnsAccountAsMaterialText(sampleAccount);
    assert.match(material, /Threads（@mst_corp）/);
    assert.match(material, /https:\/\/www\.threads\.net\/@mst_corp/);
    assert.match(material, /定例会議を30分減らす議事録の型/);

    const snsCtx = buildSnsPostDraftContextFromAccount(sampleAccount);
    assert.equal(snsCtx.targetPlatform, 'threads');
    assert.match(snsCtx.inputContext, /Threads/);

    const articleDraft = buildArticleDraftFromSnsAccount(sampleAccount);
    assert.equal(articleDraft.articleLength, 'deep');
    assert.match(articleDraft.sourceMemo || '', /定例会議を30分減らす議事録の型/);
  });

  it('includes registered SNS accounts in buildAutoContentContext and buildOwnMediaArticlePrompt', () => {
    const auto = buildAutoContentContext({
      theme: '中小企業の会議効率化と仕組み化',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
      snsAccounts: [sampleAccount],
    });
    assert.ok(auto.references.some((r) => r.kind === 'sns_account' && r.id === 'sns_threads'));
    assert.match(auto.inputContext, /登録SNS運用状況・メモ/);

    const articlePrompt = buildOwnMediaArticlePrompt({
      title: '会議時間を減らして利益を増やす仕組み化手順',
      articleLength: 'deep',
      selectedSnsAccount: sampleAccount,
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
      snsAccounts: [sampleAccount],
    });
    assert.match(articlePrompt.promptText, /SNSアカウント材料: Threads（@mst_corp）/);
    assert.match(articlePrompt.promptText, /定例会議を30分減らす議事録の型/);
  });
});
