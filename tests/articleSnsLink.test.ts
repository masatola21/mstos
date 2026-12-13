import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LOCAL_SEO_PRESETS,
  buildArticleDraftFromSns,
  buildArticleLinkedSnsContext,
  buildOwnMediaArticlePrompt,
  formatStrategyContextForArticle,
} from '../src/utils/articleSnsLink.js';
import {
  LOCAL_SEO_REGIONS,
  SMALL_COMPANY_SEO_KEYWORDS,
  SMALL_COMPANY_SEO_PRESETS,
  matchSmallCompanySeoKeywords,
  syncArticleKeywordsPayload,
} from '../src/utils/articleSeoPolicy.js';
import { buildArticleDraftFromVideo } from '../src/utils/videoSocialLink.js';
import { normalizeMuseArticleDraftInput } from '../server/museHelpers.js';
import type { KnowledgeItem } from '../src/types/ai-president.js';
import { loadMasterProductsForMarketing } from '../src/utils/marketingProductsLoader.js';
import { extractJsonObjectFromAiText, readAiChatResponseText } from '../src/utils/aiChatResponse.js';
import {
  resolveArticleRelatedServicePayload,
  resolveRelatedServiceForProduct,
} from '../src/utils/articleRelatedService.js';

const now = Date.now();
const sampleKnowledge: KnowledgeItem[] = [
  {
    id: 'k-1',
    title: '介護事業所の自費サービス立ち上げ手順',
    category: 'business',
    content: '地域ニーズのヒアリングから初期メニュー設計、既存ケアマネへの案内フローまでを整理。',
    tags: ['介護', '自費', '新規事業'],
    createdAt: now,
    updatedAt: now,
    knowledgeAccess: { scope: 'all' } as any,
  },
  {
    id: 'k-secret',
    title: '役員報酬シミュレーション',
    category: 'business',
    content: '非公開の役員報酬データ',
    tags: ['財務'],
    createdAt: now,
    updatedAt: now,
    knowledgeAccess: { scope: 'president' } as any,
  },
];

describe('OwnMedia Article Enrichment & Bidirectional SNS Sync Tests', () => {
  it('formats JSON strategyContext into clean Japanese lines for article prompts', () => {
    const raw = JSON.stringify({
      title: '中小企業向けDX集客戦略',
      payload: {
        target: '年商1〜5億円の経営者',
        needs: '属人化を解消して利益率を上げたい',
        strengths: '現場伴走型の仕組み化支援',
        goal: '3分無料経営診断への誘導',
      },
    });
    const formatted = formatStrategyContextForArticle(raw);
    assert.match(formatted, /戦略名: 中小企業向けDX集客戦略/);
    assert.match(formatted, /ターゲット顧客: 年商1〜5億円の経営者/);
    assert.match(formatted, /自社の強み・訴求ポイント: 現場伴走型の仕組み化支援/);
  });

  it('builds a deep article prompt collecting knowledge, product details, SNS memo, and strategy without leaking president-only knowledge', () => {
    const result = buildOwnMediaArticlePrompt({
      title: '介護事業所で自費サービスを軌道に乗せる3ステップ',
      keyword: '介護 自費サービス, 新規事業',
      category: '新規事業・事業づくり',
      articleLength: 'deep',
      selectedProduct: {
        id: 'prod-care',
        product_name: '介護保険外ビジネスパッケージ',
        description: '介護事業所の収益多角化を支援する立ち上げプログラム',
        features: '地域調査から営業マニュアルまで一式提供',
        target_customer: '通所介護・訪問介護の経営者',
        initial_fee: 300000,
        monthly_fee: 50000,
      },
      strategyContext: JSON.stringify({
        title: '介護事業所向け集客戦略',
        payload: { target: '介護事業所の経営者', goal: '無料相談予約' },
      }),
      sourceMemo: 'Threads投稿の要点：保険内だけでは人件費高騰に追いつかない。まず既存利用者の困りごと1つを自費化するのが近道。',
      knowledgeItems: sampleKnowledge,
      articles: [],
      assets: [
        {
          id: 'asset-1',
          title: '【Threads】介護自費サービスの第一歩',
          notes: '既存利用者の困りごとヒアリングチェックリストを配信中',
        },
      ],
      products: [],
    });

    assert.match(result.promptText, /3,500〜5,000文字/);
    assert.match(result.promptText, /介護保険外ビジネスパッケージ/);
    assert.match(result.promptText, /地域調査から営業マニュアルまで一式提供/);
    assert.ok(!result.promptText.includes('300,000円'), 'Blog article prompt must omit initial fee');
    assert.ok(!result.promptText.includes('50,000円'), 'Blog article prompt must omit monthly fee');
    assert.ok(!result.promptText.includes('料金目安:'), 'Blog article prompt must omit pricing section');
    assert.match(result.promptText, /価格・料金には触れない/);
    assert.match(result.promptText, /保険内だけでは人件費高騰に追いつかない/);
    assert.match(result.knowledgeContext, /介護事業所の自費サービス立ち上げ手順/);
    assert.ok(!result.knowledgeContext.includes('非公開の役員報酬データ'), 'President-only knowledge must stay excluded');
    assert.ok(result.autoContext.references.some((r) => r.kind === 'knowledge' && r.id === 'k-1'));
  });

  it('builds an article draft payload from a concise SNS post for deep expansion', () => {
    const draft = buildArticleDraftFromSns({
      platformLabel: 'Threads',
      postText: '社長が現場を抜けるために最初にやるべきは「マニュアル作成」ではありません。\nまず業務の棚卸しから始めましょう。\nhttps://corp.mstcorp.info/diagnosis',
      hashtags: '#業務改善 #仕組み化 #中小企業経営',
      productId: 'prod-1',
    });

    assert.equal(draft.articleLength, 'deep');
    assert.equal(draft.productId, 'prod-1');
    assert.match(draft.title, /社長が現場を抜けるために最初にやるべきは/);
    assert.match(draft.keyword || '', /業務改善, 仕組み化, 中小企業経営/);
    assert.match(draft.sourceMemo || '', /Threads/);
    assert.match(draft.sourceMemo || '', /業務の棚卸しから始めましょう/);
    assert.equal(draft.bodyDraft, '');
  });

  it('builds concise SNS prompt context from a long-form OwnMedia article with published URL', () => {
    const ctx = buildArticleLinkedSnsContext({
      articleId: 'art-100',
      title: '中小企業の粗利を改善する3つの見直しポイント',
      outline: '## 1. 原価率の確認\n## 2. 値決めの見直し',
      body: '多くの企業では売上の伸びにばかり目が向きがちですが、粗利率を1%改善するだけで営業利益は大きく変わります。',
      keyword: '粗利改善, 中小企業',
      publishedUrl: 'https://corp.mstcorp.info/media/gross-profit-guide',
      slug: 'gross-profit-guide',
    });

    assert.equal(ctx.campaignSlug, 'gross-profit-guide');
    assert.equal(ctx.destinationUrl, 'https://corp.mstcorp.info/media/gross-profit-guide');
    assert.match(ctx.inputContext, /中小企業の粗利を改善する3つの見直しポイント/);
    assert.match(ctx.inputContext, /長文記事のすべてを詰め込まず/);
    assert.match(ctx.inputContext, /https:\/\/corp\.mstcorp\.info\/media\/gross-profit-guide/);
  });

  it('verifies UI wiring and adjacent tab order in AIAcquisitionOperationsView, OwnMediaWorkspace, and SocialMediaBroadcastStudio', () => {
    const opsSource = readFileSync(
      new URL('../src/components/marketing/AIAcquisitionOperationsView.tsx', import.meta.url),
      'utf-8',
    );
    const ownMediaSource = readFileSync(
      new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url),
      'utf-8',
    );
    const studioSource = readFileSync(
      new URL('../src/components/marketing/SocialMediaBroadcastStudio.tsx', import.meta.url),
      'utf-8',
    );

    // Tab order: social_studio -> media -> assets (adjacent content creation & own media, assets at the far end)
    const socialIdx = opsSource.indexOf("{ id: 'social_studio'");
    const mediaIdx = opsSource.indexOf("{ id: 'media'");
    const assetsIdx = opsSource.indexOf("{ id: 'assets'");
    assert.ok(socialIdx > 0 && mediaIdx > socialIdx && assetsIdx > mediaIdx, 'social_studio and media must be adjacent with assets at the end');

    // Bidirectional callbacks wired
    assert.ok(opsSource.includes('onCreateSnsFromArticle'));
    assert.ok(opsSource.includes('onCreateHpArticleFromSns'));
    assert.ok(opsSource.includes('initialArticleForSns'));

    assert.ok(ownMediaSource.includes('buildOwnMediaArticlePrompt'));
    assert.ok(ownMediaSource.includes('triggerCreateSnsFromArticle'));
    assert.ok(ownMediaSource.includes('この記事からSNS投稿を作成'));

    assert.ok(studioSource.includes('handleSendSnsToHpArticle'));
    assert.ok(studioSource.includes('HP長文記事へ展開'));
    assert.ok(studioSource.includes('initialArticleForSns'));

    // Regression guard: neither AIAcquisitionOperationsView nor OwnMediaWorkspace selects nonexistent columns from public.products
    assert.ok(!opsSource.includes('description,summary,features,target_customer'));
    assert.ok(opsSource.includes('loadMasterProductsForMarketing'));
    assert.ok(ownMediaSource.includes('loadMasterProductsForMarketing'));
  });

  it('loads official products from public.products cleanly and enriches optional details from mst_managed_products', async () => {
    const mockDb = {
      from(table: string) {
        if (table === 'products') {
          return {
            select(cols: string) {
              assert.equal(cols, '*');
              return {
                order() {
                  return Promise.resolve({
                    data: [
                      {
                        id: 'prd-1',
                        product_name: '経営OS伴走プラン',
                        product_type: '顧問',
                        description: '月次で業務を仕組み化する支援プラン',
                        initial_fee: 100000,
                        monthly_fee: 50000,
                      },
                    ],
                    error: null,
                  });
                },
              };
            },
          };
        }
        return {
          select() {
            return Promise.resolve({
              data: [
                {
                  id: 'prd-1',
                  name: '経営OS伴走プラン',
                  payload: {
                    summary: '経営者の現場離脱を実現する伴走サービス',
                    features: ['会議削減設計', 'マニュアル整備'],
                    targetCustomer: '年商1〜5億円の中小企業',
                  },
                },
              ],
              error: null,
            });
          },
        };
      },
    } as any;

    const res = await loadMasterProductsForMarketing(mockDb);
    assert.equal(res.error, undefined);
    assert.equal(res.products.length, 1);
    assert.equal(res.products[0].product_name, '経営OS伴走プラン');
    assert.equal(res.products[0].summary, '経営者の現場離脱を実現する伴走サービス');
    assert.equal(res.products[0].features, '会議削減設計 / マニュアル整備');
    assert.equal(res.products[0].target_customer, '年商1〜5億円の中小企業');
    assert.equal(res.products[0].initial_fee, 100000);
    assert.equal(res.products[0].monthly_fee, 50000);
  });

  it('safely parses SSE /api/chat streams and surfaces non-JSON server errors without SyntaxError', async () => {
    // 1. Plain-text 500 from Vercel ("A server error has occurred") must produce readable Error, not SyntaxError
    const plainErrRes = new Response('A server error has occurred', {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    await assert.rejects(
      () => readAiChatResponseText(plainErrRes),
      (err: any) => !(err instanceof SyntaxError) && /HTTP 500/.test(err.message)
    );

    // 2. SSE stream response chunks combine cleanly into article JSON
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"text":"```json\\n{\\"title\\":\\"仕組み"}\n\n'));
        controller.enqueue(encoder.encode('data: {"text":"化ガイド\\",\\"body\\":\\"本文\\"}\\n```"}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const sseRes = new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
    const text = await readAiChatResponseText(sseRes);
    const parsed = extractJsonObjectFromAiText<{ title: string; body: string }>(text);
    assert.equal(parsed.title, '仕組み化ガイド');
    assert.equal(parsed.body, '本文');

    // 3. Server-imported utils must use explicit .js extensions for Node/Vercel ESM runtime
    const snsExtractorSrc = readFileSync(
      new URL('../src/utils/snsFeedExtractor.ts', import.meta.url),
      'utf-8',
    );
    assert.match(snsExtractorSrc, /from ['"]\.\/htmlEntityDecoder\.js['"]/);
  });

  it('links OS selected product to HP relatedServiceName and relatedServiceHref cleanly', () => {
    const masterProducts = [
      {
        id: 'prod-care',
        product_name: '介護保険外サービス開業パッケージ',
        description: '生活支援・シニア支援の立ち上げプログラム',
      },
      {
        id: 'prod-gas',
        product_name: '案件別 採算・粗利管理スプレッドシート（自動計算GAS付き）',
        description: 'Google Apps Scriptで粗利集計を自動化',
      },
      {
        id: 'prod-mkt',
        product_name: 'LINE×Web集客導線構築パック',
        description: '見込み客の自動育成ファネルを構築',
      },
    ];
    const hpProducts = [
      {
        title: '介護保険外サービス開業 実務運営規約・同意書一式',
        status: '公開',
        payload: { href: '/services/care-package/' },
      },
      {
        title: '案件別 採算・粗利管理スプレッドシート（自動計算GAS付き）',
        status: '公開',
        payload: { href: '' },
      },
    ];

    // 1. Auto-resolve from selected OS product (infers care-package)
    const careResolved = resolveRelatedServiceForProduct({
      product: masterProducts[0],
      hpProducts,
      category: '新規事業・事業づくり',
    });
    assert.equal(careResolved.name, '介護保険外サービス開業パッケージ');
    assert.equal(careResolved.href, '/services/care-package/');

    // 2. Exact match with published HP product without href falls back to /products/
    const gasResolved = resolveRelatedServiceForProduct({
      product: masterProducts[1],
      hpProducts,
      category: '経営改善・利益改善',
    });
    assert.equal(gasResolved.name, '案件別 採算・粗利管理スプレッドシート（自動計算GAS付き）');
    assert.equal(gasResolved.href, '/products/');

    // 3. Payload resolver backfills existing articles with product_id but blank payload.relatedServiceName
    const backfilled = resolveArticleRelatedServicePayload({
      productId: 'prod-mkt',
      products: masterProducts,
      hpProducts,
      category: 'マーケティング・集客',
      currentRelatedServiceName: '',
      currentRelatedServiceHref: '',
    });
    assert.equal(backfilled.relatedServiceName, 'LINE×Web集客導線構築パック');
    assert.equal(backfilled.relatedServiceHref, '/services/marketing/');

    // 4. Preserves template / manual relatedServiceName when no productId is set
    const manual = resolveArticleRelatedServicePayload({
      productId: null,
      products: masterProducts,
      hpProducts,
      category: '業務改善・業務効率化',
      currentRelatedServiceName: '業務改善・IT・DX・AI顧問',
      currentRelatedServiceHref: '/services/it-dx/',
    });
    assert.equal(manual.relatedServiceName, '業務改善・IT・DX・AI顧問');
    assert.equal(manual.relatedServiceHref, '/services/it-dx/');

    // 5. Regression guard: OwnMediaWorkspace & HP media index include linkage
    const ownMediaSource = readFileSync(
      new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url),
      'utf-8',
    );
    const hpMediaIndexSource = readFileSync(
      new URL('../hp/src/pages/media/index.astro', import.meta.url),
      'utf-8',
    );
    assert.ok(ownMediaSource.includes('resolveArticleRelatedServicePayload'));
    assert.ok(ownMediaSource.includes('resolveRelatedServiceForProduct'));
    assert.ok(hpMediaIndexSource.includes("a.relatedService?.name || ''"));
    assert.ok(hpMediaIndexSource.includes("a.relatedService?.href || ''"));
  });

  it('provides Ogaki local SEO presets, local SEO prompt rules, and HP local SEO metadata/schemas', () => {
    const presetLabels = LOCAL_SEO_PRESETS.map((p) => p.label);
    for (const required of [
      '業務効率化 大垣',
      '業務改善 大垣',
      'DX 大垣',
      '仕組み化 大垣',
      '経営改善 大垣',
      'AI 大垣',
      '開業支援 大垣',
      '新規事業の企画 大垣',
      'ITツール 大垣',
      '業務効率化ツール 大垣',
      '業務システム開発 大垣',
      '業務アプリ 大垣',
      '仕組化実装 大垣',
    ]) {
      assert.ok(presetLabels.includes(required), `Missing local SEO preset: ${required}`);
    }
    const mgmtPreset = LOCAL_SEO_PRESETS.find((p) => p.id === 'ogaki-management');
    assert.ok(mgmtPreset?.keyword.includes('利益改善'));
    assert.ok(!mgmtPreset?.keyword.includes('粗利改善'));

    const localPrompt = buildOwnMediaArticlePrompt({
      title: '【大垣市の中小企業向け】生成AIとDXで業務効率化を進める方法',
      keyword: '業務効率化 大垣, DX 大垣, AI 大垣',
      category: 'IT・DX・AI活用',
      articleLength: 'deep',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
    });
    assert.match(localPrompt.promptText, /【地域SEO（大垣市・西濃・岐阜）執筆ルール】/);
    assert.match(localPrompt.promptText, /岐阜県大垣市桧町/);

    const generalPrompt = buildOwnMediaArticlePrompt({
      title: '中小企業の粗利管理の基本',
      keyword: '粗利管理',
      category: '経営改善・利益改善',
      articleLength: 'standard',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
    });
    assert.ok(!generalPrompt.promptText.includes('【地域SEO（大垣市・西濃・岐阜）執筆ルール】'));

    const ogakiPageSrc = readFileSync(new URL('../hp/src/pages/ogaki.astro', import.meta.url), 'utf-8');
    const systemPageSrc = readFileSync(new URL('../hp/src/pages/services/system.astro', import.meta.url), 'utf-8');
    const itDxPageSrc = readFileSync(new URL('../hp/src/pages/services/it-dx.astro', import.meta.url), 'utf-8');
    const itToolsPreset = LOCAL_SEO_PRESETS.find((p) => p.id === 'ogaki-it-tools');
    assert.ok(itToolsPreset?.keyword.includes('ITツール 導入支援 大垣'));
    assert.ok(itToolsPreset?.keyword.includes('ITツール 定着しない'));
    const effToolsPreset = LOCAL_SEO_PRESETS.find((p) => p.id === 'ogaki-efficiency-tools');
    assert.ok(effToolsPreset?.keyword.includes('中小企業 業務効率化ツール 選び方'));
    const bizSysPreset = LOCAL_SEO_PRESETS.find((p) => p.id === 'ogaki-business-system');
    assert.ok(bizSysPreset?.keyword.includes('業務システム開発 岐阜'));
    assert.ok(bizSysPreset?.keyword.includes('小規模 業務システム開発'));

    assert.match(ogakiPageSrc, /業務効率化 大垣/);
    assert.match(ogakiPageSrc, /新規事業の企画 大垣/);
    assert.match(ogakiPageSrc, /開業支援 大垣/);
    assert.match(ogakiPageSrc, /ITツール 大垣/);
    assert.match(ogakiPageSrc, /ITツール 導入支援 大垣/);
    assert.match(ogakiPageSrc, /業務効率化ツール 大垣/);
    assert.match(ogakiPageSrc, /中小企業 業務効率化ツール 選び方/);
    assert.match(ogakiPageSrc, /業務システム開発 大垣/);
    assert.match(ogakiPageSrc, /業務システム開発 岐阜/);
    assert.match(ogakiPageSrc, /小規模 業務システム開発/);
    assert.match(ogakiPageSrc, /業務アプリ 大垣/);
    assert.match(ogakiPageSrc, /仕組化実装 大垣/);
    assert.match(systemPageSrc, /業務システム開発 大垣/);
    assert.match(systemPageSrc, /業務システム開発 岐阜/);
    assert.match(systemPageSrc, /小規模 業務システム開発/);
    assert.match(systemPageSrc, /業務アプリ 大垣/);
    assert.match(systemPageSrc, /業務効率化ツール 大垣/);
    assert.match(systemPageSrc, /仕組化実装 大垣/);
    assert.match(itDxPageSrc, /ITツール 大垣/);
    assert.match(itDxPageSrc, /ITツール 導入支援 大垣/);
    assert.match(itDxPageSrc, /ITツール 定着しない/);
    assert.match(itDxPageSrc, /中小企業 業務効率化ツール 選び方/);
    assert.match(ogakiPageSrc, /OfferCatalog/);
    assert.match(ogakiPageSrc, /FAQPage/);

    const ownMediaSource = readFileSync(
      new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url),
      'utf-8',
    );
    assert.ok(ownMediaSource.includes('LOCAL_SEO_PRESETS'));
  });

  it('embeds the systematization -> self-running company -> succession/M&A goal across prompts, outreach copy, and HP pages', () => {
    const articlePrompt = buildOwnMediaArticlePrompt({
      title: '小さな会社の仕組み化と自走組織づくり',
      keyword: '仕組み化 大垣',
      category: '経営改善・利益改善',
      articleLength: 'standard',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
    });
    assert.ok(articlePrompt.promptText.includes('小さな会社の仕組み化'));
    assert.ok(articlePrompt.promptText.includes('経営者が現場に張り付かなくても勝手に回る会社'));
    assert.ok(articlePrompt.promptText.includes('M&A'));
    assert.ok(articlePrompt.promptText.includes('後継者'));

    const hpIndex = readFileSync(new URL('../hp/src/pages/index.astro', import.meta.url), 'utf-8');
    const hpCompany = readFileSync(new URL('../hp/src/pages/company.astro', import.meta.url), 'utf-8');
    const hpServices = readFileSync(new URL('../hp/src/pages/services/index.astro', import.meta.url), 'utf-8');
    const hpStrategy = readFileSync(new URL('../hp/src/pages/services/strategy.astro', import.meta.url), 'utf-8');
    const hpItDx = readFileSync(new URL('../hp/src/pages/services/it-dx.astro', import.meta.url), 'utf-8');
    const hpOgaki = readFileSync(new URL('../hp/src/pages/ogaki.astro', import.meta.url), 'utf-8');

    for (const pageSrc of [hpIndex, hpCompany, hpServices, hpStrategy, hpItDx, hpOgaki]) {
      assert.ok(pageSrc.includes('社長がいなくても勝手に回る') || pageSrc.includes('社長がいなくても回る'));
      assert.ok(pageSrc.includes('後継者'));
      assert.ok(pageSrc.includes('M&A'));
    }

    const snsStudioSrc = readFileSync(
      new URL('../src/components/marketing/SocialMediaBroadcastStudio.tsx', import.meta.url),
      'utf-8',
    );
    const outreachSrc = readFileSync(
      new URL('../src/utils/salesOutreachTemplates.ts', import.meta.url),
      'utf-8',
    );
    assert.ok(snsStudioSrc.includes('社長がいなくても勝手に回る会社'));
    assert.ok(outreachSrc.includes('社長がいなくても勝手に回る会社') && outreachSrc.includes('M&A'));
  });

  it('enforces blog SEO policy: 6 小さな会社の〜 keywords, 大垣/西濃/岐阜 local SEO, 小さな会社 terminology, and auto-populated draft keywords', () => {
    assert.deepEqual([...SMALL_COMPANY_SEO_KEYWORDS], [
      '小さな会社のDX',
      '小さな会社の仕組み化',
      '小さな会社のAI活用',
      '小さな会社の業務改善',
      '小さな会社の経営改善',
      '小さな会社の利益改善',
    ]);
    assert.deepEqual([...LOCAL_SEO_REGIONS], ['大垣', '西濃', '岐阜']);
    assert.equal(SMALL_COMPANY_SEO_PRESETS.length, 6);

    for (const preset of LOCAL_SEO_PRESETS) {
      assert.ok(!preset.suggestedTitle.includes('社長'), `Preset title must avoid 社長: ${preset.id}`);
      assert.ok(preset.keywords.length > 0, `Preset must define matched 小さな会社の〜 keywords: ${preset.id}`);
    }

    const prompt = buildOwnMediaArticlePrompt({
      title: '生成AIを使った見積作成の効率化',
      keyword: '生成AI',
      category: 'IT・DX・AI活用',
      articleLength: 'deep',
      knowledgeItems: [],
      articles: [],
      assets: [],
      products: [],
    });

    assert.match(prompt.promptText, /【ブログ記事生成SEO方針（地域SEO・特定キーワード・表記統一）】/);
    for (const kw of SMALL_COMPANY_SEO_KEYWORDS) {
      assert.ok(prompt.promptText.includes(kw), `Prompt must list keyword: ${kw}`);
    }
    assert.match(prompt.promptText, /大垣.*西濃.*岐阜/);
    assert.match(prompt.promptText, /「小さな会社」で統一/);
    assert.match(prompt.promptText, /「社長」という表記は.*避ける/);
    assert.match(prompt.promptText, /"keywords":\s*\[/);
    assert.match(prompt.promptText, /推奨主軸キーワード:\s*「小さな会社のAI活用」/);

    // Auto-matching across all 6 keyword buckets
    assert.equal(
      matchSmallCompanySeoKeywords({ title: 'クラウド移行とノーコード自動化の実践' })[0],
      '小さな会社のDX',
    );
    assert.equal(
      matchSmallCompanySeoKeywords({ title: '業務マニュアル整備で属人化を解消する' })[0],
      '小さな会社の仕組み化',
    );
    assert.equal(
      matchSmallCompanySeoKeywords({ title: 'ChatGPTとGeminiを使った問い合わせ一次回答' })[0],
      '小さな会社のAI活用',
    );
    assert.equal(
      matchSmallCompanySeoKeywords({ title: '手作業の二重入力をなくす工程見直し' })[0],
      '小さな会社の業務改善',
    );
    assert.equal(
      matchSmallCompanySeoKeywords({ title: '年商規模に合った経営計画と資金繰りの立て直し' })[0],
      '小さな会社の経営改善',
    );
    assert.equal(
      matchSmallCompanySeoKeywords({ title: '粗利率を改善する原価と値決めの見直し方' })[0],
      '小さな会社の利益改善',
    );

    const synced = syncArticleKeywordsPayload({
      title: '【大垣・西濃】手作業の二重入力を減らす小さな会社の業務改善とDX',
      body: '岐阜の小さな会社でも実践できる業務自動化の手順です。',
      category: '業務改善・業務効率化',
    });
    assert.ok(synced.keywords.includes('小さな会社の業務改善'));
    assert.ok(synced.keywords.includes('小さな会社のDX'));
    assert.ok(synced.keyword.includes('小さな会社の業務改善'));

    // SNS -> Article draft auto-populates keywords
    const snsDraft = buildArticleDraftFromSns({
      platformLabel: 'Threads',
      postText: '生成AIを活用して見積書作成を時短しましょう。',
      hashtags: '#AI活用 #業務効率化',
    });
    assert.ok(Array.isArray(snsDraft.keywords) && snsDraft.keywords.includes('小さな会社のAI活用'));

    // Video -> Article draft auto-populates keywords and avoids 社長
    const videoDraft = buildArticleDraftFromVideo({
      titleHook: '粗利を残すための値決めと原価見直し',
      scriptBody: '小さな会社ほど固定費と粗利のバランスが重要です。',
    });
    assert.ok(Array.isArray(videoDraft.keywords) && videoDraft.keywords.includes('小さな会社の利益改善'));
    assert.ok(!videoDraft.outline.includes('社長'));

    // Muse article draft normalization auto-populates keywords when omitted
    const museDraft = normalizeMuseArticleDraftInput({
      title: '【大垣】小さな会社のDXでエクセル手作業を自動化する手順',
      content: '西濃・岐阜の小規模事業者でもスプレッドシートとGASから始められます。',
      category: 'IT・DX・AI活用',
      publishAction: 'draft',
    });
    assert.equal(museDraft.ok, true);
    if (museDraft.ok) {
      assert.ok(museDraft.draft.keywords.includes('小さな会社のDX'));
      assert.ok(museDraft.draft.keyword.includes('小さな会社のDX'));
    }

    // OwnMediaWorkspace wires SMALL_COMPANY_SEO_PRESETS & syncArticleKeywordsPayload
    const ownMediaSource = readFileSync(
      new URL('../src/components/marketing/OwnMediaWorkspace.tsx', import.meta.url),
      'utf-8',
    );
    assert.ok(ownMediaSource.includes('SMALL_COMPANY_SEO_PRESETS'));
    assert.ok(ownMediaSource.includes('syncArticleKeywordsPayload'));
  });
});
