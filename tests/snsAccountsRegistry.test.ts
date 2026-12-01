import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArticleDraftFromSnsAccount,
  buildSnsPostDraftContextFromAccount,
  countSavedAssetsByPlatform,
  DEFAULT_SNS_ACCOUNTS,
  formatSnsAccountAsMaterialText,
  hasUsableSnsMaterial,
  isAutoFetchableSnsPlatform,
  isEligibleForArticleMaterialSelect,
  mergeSnsAccountsWithDefaults,
  normalizeSnsUrl,
  resolveLatestPostDisplay,
  type SnsAccountProfile,
  type SnsRecentPostItem,
} from '../src/utils/snsAccountsRegistry.js';
import {
  detectSnsPlatformFromUrl,
  isSnsHubLink,
  syncOfficialLinksWithSnsAccounts,
  syncSnsAccountsWithOfficialLinks,
  upsertQuickSnsUrl,
} from '../src/utils/snsHubSync.js';
import { DEFAULT_OFFICIAL_LINKS } from '../src/utils/marketingStorage.js';
import { buildAutoContentContext } from '../src/utils/contentResearchContext.js';
import { buildOwnMediaArticlePrompt } from '../src/utils/articleSnsLink.js';
import type { MarketingAsset } from '../src/services/marketingAssetService.js';
import {
  decodeHtmlEntities,
  decodeHttpResponseBuffer,
  stripHtmlTagsAndDecode,
} from '../src/utils/htmlEntityDecoder.js';
import {
  extractThreadsPostsFromHtml,
  isAutoBioSavedAsLatestPost,
  isIndividualPostUrl,
} from '../src/utils/snsFeedExtractor.js';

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

  it('detects SNS platforms from URLs and supports simple URL-only registration without duplicates', () => {
    assert.equal(detectSnsPlatformFromUrl('https://www.youtube.com/@mst_official'), 'youtube');
    assert.equal(detectSnsPlatformFromUrl('https://note.com/mst_corp'), 'note');
    assert.equal(detectSnsPlatformFromUrl('https://www.threads.com/@mst_corp'), 'threads');
    assert.equal(detectSnsPlatformFromUrl('https://x.com/mst_corp'), 'x');
    assert.equal(detectSnsPlatformFromUrl('https://corp.mstcorp.info/diagnosis'), null);

    const baseAccounts = DEFAULT_SNS_ACCOUNTS.map((a) => ({ ...a }));
    const res1 = upsertQuickSnsUrl(baseAccounts, 'youtube.com/@mst_channel');
    assert.equal(res1.error, undefined);
    assert.equal(res1.targetAccount?.id, 'sns_youtube');
    assert.equal(res1.targetAccount?.url, 'https://youtube.com/@mst_channel');
    assert.equal(res1.targetAccount?.status, 'active');

    // Registering the exact same URL again returns the same slot without adding a duplicate
    const res2 = upsertQuickSnsUrl(res1.accounts, 'https://youtube.com/@mst_channel');
    assert.equal(res2.accounts.filter((a) => a.platform === 'youtube').length, 1);

    // Registering a second YouTube URL adds a new custom slot rather than overwriting
    const res3 = upsertQuickSnsUrl(res2.accounts, 'https://www.youtube.com/@mst_sub');
    assert.equal(res3.accounts.filter((a) => a.platform === 'youtube').length, 2);

    // Unsafe URL is rejected
    const bad = upsertQuickSnsUrl(res3.accounts, 'javascript:alert(1)');
    assert.ok(bad.error);
  });

  it('synchronizes SNS URLs bidirectionally between SNS studio and Official URL hub including deletions', () => {
    const baseAccounts = DEFAULT_SNS_ACCOUNTS.map((a) => ({ ...a }));
    const { accounts: regAccounts } = upsertQuickSnsUrl(baseAccounts, 'https://note.com/mst_media');

    // 1. SNS Studio -> Official Hub Links
    const toHub = syncOfficialLinksWithSnsAccounts(DEFAULT_OFFICIAL_LINKS, regAccounts);
    assert.equal(toHub.changed, true);
    const noteLink = toHub.links.find((l) => l.id === 'sns_link_sns_note');
    assert.ok(noteLink);
    assert.equal(noteLink.url, 'https://note.com/mst_media');
    assert.equal(isSnsHubLink(noteLink), true);

    // 2. Official Hub Links (custom SNS card added) -> SNS Studio
    const linksWithAddedX = [
      ...toHub.links,
      {
        id: 'custom_x_link',
        title: '公式X',
        description: '最新のお知らせ',
        url: 'https://x.com/mst_official',
        badge: 'SNS',
        badgeColor: 'bg-sky-50 text-sky-700 border-sky-200',
        iconName: 'link' as const,
        isCustom: true,
      },
    ];
    const fromHub = syncSnsAccountsWithOfficialLinks(regAccounts, linksWithAddedX);
    assert.equal(fromHub.changed, true);
    const xAcc = fromHub.accounts.find((a) => a.id === 'sns_x');
    assert.equal(xAcc?.url, 'https://x.com/mst_official');
    assert.equal(xAcc?.linkedOfficialLinkId, 'custom_x_link');

    // Re-syncing back to Official Links must NOT create a duplicate card for custom_x_link
    const roundTrip = syncOfficialLinksWithSnsAccounts(linksWithAddedX, fromHub.accounts);
    assert.equal(
      roundTrip.links.filter((l) => l.url === 'https://x.com/mst_official').length,
      1
    );

    // Deleting the link in Official Hub clears the SNS URL in SNS Studio
    const afterDelete = syncSnsAccountsWithOfficialLinks(
      fromHub.accounts,
      linksWithAddedX.filter((l) => l.id !== 'custom_x_link'),
      { deletedLinkIds: ['custom_x_link'] }
    );
    assert.equal(afterDelete.changed, true);
    assert.equal(afterDelete.accounts.find((a) => a.id === 'sns_x')?.url, '');
  });

  it('resolves latest post display and passes selected recent post into SNS & HP drafts', () => {
    const recentPost: SnsRecentPostItem = {
      title: '中小企業でまず捨てるべき会議3選',
      url: 'https://note.com/mst_media/n/n12345',
      publishedAt: '2026-11-30',
      excerpt: '定例会議を半減させるための具体的なアジェンダ設計を解説。',
    };
    const ytAcc: SnsAccountProfile = {
      ...DEFAULT_SNS_ACCOUNTS.find((a) => a.id === 'sns_youtube')!,
      url: 'https://www.youtube.com/@mst',
      latestPostTitle: recentPost.title,
      latestPostUrl: 'https://www.youtube.com/watch?v=abc123',
      latestPostDate: '2026-11-30',
      latestPostExcerpt: recentPost.excerpt,
      recentPosts: [recentPost],
      status: 'active',
    };

    const resolved = resolveLatestPostDisplay(ytAcc);
    assert.equal(resolved?.title, '中小企業でまず捨てるべき会議3選');

    const snsCtx = buildSnsPostDraftContextFromAccount(ytAcc, recentPost);
    assert.match(snsCtx.inputContext, /一番最近の投稿・注目投稿/);
    assert.match(snsCtx.inputContext, /中小企業でまず捨てるべき会議3選/);
    assert.match(snsCtx.inputContext, /定例会議を半減させる/);

    const hpDraft = buildArticleDraftFromSnsAccount(ytAcc, recentPost);
    assert.equal(hpDraft.title, '中小企業でまず捨てるべき会議3選');
    assert.match(hpDraft.sourceMemo || '', /https:\/\/note\.com\/mst_media\/n\/n12345/);
  });

  it('decodes Meta/Threads hex/decimal HTML entities, double-encoded entities, and repairs saved garbled SNS accounts', () => {
    const threadsOgTitle =
      'Instagram(&#064;instagram) &#x2022; Threads&#x3067;&#x3082;&#x3063;&#x3068;&#x8a9e;&#x308d;&#x3046;';
    assert.equal(decodeHtmlEntities(threadsOgTitle), 'Instagram(@instagram) • Threadsでもっと語ろう');

    const linkedinDesc = 'It isn&amp;#39;t garbled &amp; works&#x2026;';
    assert.equal(decodeHtmlEntities(linkedinDesc), "It isn't garbled & works…");

    const htmlFrag = '<p>最新記事<br/>&#x30d5;&#x30a9;&#x30ed;&#x30ef;&#x30fc;</p>';
    assert.equal(stripHtmlTagsAndDecode(htmlFrag), '最新記事\nフォロワー');

    const repaired = mergeSnsAccountsWithDefaults([
      {
        ...sampleAccount,
        fetchedTitle: threadsOgTitle,
        latestPostTitle: '&#x30d5;&#x30a9;&#x30ed;&#x30ef;&#x30fc;1,000&#x4eba;',
        latestPostExcerpt: '&#x6700;&#x65b0;&#x6295;&#x7a3f;&#x30c6;&#x30b9;&#x30c8;',
        fetchedSummary: '&#x6982;&#x8981;: &#x30c6;&#x30b9;&#x30c8;',
      },
    ]);
    const threads = repaired.find((a) => a.id === 'sns_threads');
    assert.equal(threads?.fetchedTitle, 'Instagram(@instagram) • Threadsでもっと語ろう');
    assert.equal(threads?.latestPostTitle, 'フォロワー1,000人');
    assert.equal(threads?.latestPostExcerpt, '最新投稿テスト');
    assert.equal(threads?.fetchedSummary, '概要: テスト');
  });

  it('decodes Shift_JIS and UTF-8 HTTP buffers cleanly via Content-Type or meta charset', () => {
    // Shift_JIS bytes for "<meta charset=\"shift_jis\"><title>テスト</title>"
    // テ=0x83 0x65, ス=0x83 0x58, ト=0x83 0x67
    const prefix = Buffer.from('<meta charset="shift_jis"><title>', 'ascii');
    const sjisText = Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]);
    const suffix = Buffer.from('</title>', 'ascii');
    const combined = Buffer.concat([prefix, sjisText, suffix]);
    const ab = combined.buffer.slice(combined.byteOffset, combined.byteOffset + combined.byteLength);

    const decoded = decodeHttpResponseBuffer(ab, 'text/html');
    assert.match(decoded, /<title>テスト<\/title>/);
  });

  it('extracts real Threads posts from HTML JSON and prevents profile bios from masquerading as latest posts', () => {
    const mockHtml = `
      <html><body>
      <script type="application/json">{"result":{"data":{"mediaData":{"edges":[{"node":{"thread_items":[{"post":{"code":"ABC123","taken_at":1796069740,"user":{"username":"mst_corp"},"caption":{"text":"仕組み化はまず1業務の可視化から始めるのが最短です。"}}},{"post":{"code":"OLD001","taken_at":1795000000,"user":{"username":"mst_corp"},"caption":{"text":"先週の反応が良かった投稿です。"}}}]}}]}}}}</script>
      </body></html>
    `;
    const posts = extractThreadsPostsFromHtml(mockHtml, 'https://www.threads.net/@mst_corp');
    assert.equal(posts.length, 2);
    assert.equal(posts[0].url, 'https://www.threads.net/@mst_corp/post/ABC123');
    assert.match(posts[0].title, /仕組み化はまず1業務の可視化から/);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(posts[0].publishedAt));

    assert.equal(isIndividualPostUrl('https://x.com/mst_corp'), false);
    assert.equal(isIndividualPostUrl('https://x.com/mst_corp/status/123456'), true);
    assert.equal(isIndividualPostUrl('https://www.threads.net/@mst_corp/post/ABC123'), true);

    assert.equal(
      isAutoBioSavedAsLatestPost({
        url: 'https://x.com/mst_corp',
        latestPostUrl: 'https://x.com/mst_corp',
        latestPostDate: '',
        latestPostTitle: 'XユーザーのMST株式会社さん',
        latestPostExcerpt: '中小企業の仕組み化を支援しています。',
        fetchedTitle: 'XユーザーのMST株式会社さん',
        fetchedSummary: 'アカウント/投稿: XユーザーのMST株式会社さん\n\n中小企業の仕組み化を支援しています。',
      }),
      true
    );

    // Manually pasted posts (with date) must never be dropped
    assert.equal(
      isAutoBioSavedAsLatestPost({
        url: 'https://x.com/mst_corp',
        latestPostUrl: 'https://x.com/mst_corp',
        latestPostDate: '2026-12-01',
        latestPostTitle: '今日の気づき',
        latestPostExcerpt: '手動で取り込んだ投稿です。',
      }),
      false
    );
  });

  it('filters article SNS material selector to auto-fetchable or content-populated accounts and scores latestPost in auto-research', () => {
    const ytUrlOnly: SnsAccountProfile = {
      ...DEFAULT_SNS_ACCOUNTS.find((a) => a.id === 'sns_youtube')!,
      url: 'https://www.youtube.com/@mst_corp',
      status: 'active',
    };
    const igUrlOnly: SnsAccountProfile = {
      ...DEFAULT_SNS_ACCOUNTS.find((a) => a.id === 'sns_instagram')!,
      url: 'https://www.instagram.com/mst_corp',
      status: 'active',
    };
    const igWithManualPost: SnsAccountProfile = {
      ...igUrlOnly,
      latestPostTitle: '業務属人化をなくすチェックリスト',
      latestPostExcerpt: 'まずは毎日のルーティン作業を3つ書き出すところから始めます。',
      latestPostDate: '2026-12-01',
    };

    assert.equal(isAutoFetchableSnsPlatform('youtube'), true);
    assert.equal(isAutoFetchableSnsPlatform('note'), true);
    assert.equal(isAutoFetchableSnsPlatform('instagram'), false);
    assert.equal(isAutoFetchableSnsPlatform('x'), false);

    assert.equal(hasUsableSnsMaterial(ytUrlOnly), false);
    assert.equal(isEligibleForArticleMaterialSelect(ytUrlOnly), true);
    assert.equal(isEligibleForArticleMaterialSelect(igUrlOnly), false);
    assert.equal(isEligibleForArticleMaterialSelect(igWithManualPost), true);

    const ctx = buildAutoContentContext({
      theme: '業務属人化をなくす',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
      snsAccounts: [igUrlOnly, igWithManualPost],
    });
    assert.equal(ctx.references.some((r) => r.kind === 'sns_account' && r.id === igWithManualPost.id), true);
    assert.match(ctx.inputContext, /まずは毎日のルーティン作業を3つ書き出す/);
  });
});
