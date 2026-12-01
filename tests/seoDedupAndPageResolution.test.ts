import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalHpUrl,
  buildDeterministicSeoRecordId,
  deduplicateStoredSeoRecords,
  evaluateArticleSeoReadiness,
  findSeoRecordForArticle,
  findSeoRecordForPath,
  mergeIncomingSeoRows,
  parseSeoCsv,
  resolvePageInfo,
  type StoredSeoRecordLike,
} from '../src/utils/seoCsvParser';

const sampleArticles = [
  { id: 'article-1700000001-abc123', title: '製造業の粗利改善ガイド', payload: { slug: 'gross-margin-guide' } },
  { id: 'article-fallback-only', title: 'スラッグ未設定の記事' },
];

test('resolvePageInfo recognizes HP pages, legacy aliases, and article fallbacks', () => {
  const products = resolvePageInfo('https://corp.mstcorp.info/products/', sampleArticles);
  assert.equal(products.pageType, 'product');
  assert.equal(products.cleanPath, '/products');

  const careAlias = resolvePageInfo('https://corp.mstcorp.info/care-package?utm_source=x', sampleArticles);
  assert.equal(careAlias.pageType, 'service');
  assert.equal(careAlias.cleanPath, '/services/care-package');
  assert.equal(careAlias.fullUrl, 'https://corp.mstcorp.info/services/care-package/');

  const diagnosis = resolvePageInfo('/diagnosis/', sampleArticles);
  assert.equal(diagnosis.cleanPath, '/diagnosis');
  assert.equal(diagnosis.typeLabel, '診断フォーム');

  const materials = resolvePageInfo('/materials', sampleArticles);
  assert.equal(materials.cleanPath, '/materials');
  assert.equal(materials.typeLabel, '資料請求');

  const ogaki = resolvePageInfo('/ogaki/', sampleArticles);
  assert.equal(ogaki.cleanPath, '/ogaki');
  assert.equal(ogaki.typeLabel, '地域LP');

  const viewFallback = resolvePageInfo('/media/view/', sampleArticles);
  assert.equal(viewFallback.cleanPath, '/media/view');
  assert.equal(viewFallback.typeLabel, 'システムページ');

  const matchedBySlug = resolvePageInfo('https://corp.mstcorp.info/media/gross-margin-guide', sampleArticles);
  assert.equal(matchedBySlug.pageType, 'article');
  assert.equal(matchedBySlug.matchedArticleId, 'article-1700000001-abc123');

  const matchedByIdFallback = resolvePageInfo('https://corp.mstcorp.info/media/fallback-only/', sampleArticles);
  assert.equal(matchedByIdFallback.pageType, 'article');
  assert.equal(matchedByIdFallback.matchedArticleId, 'article-fallback-only');
});

test('mergeIncomingSeoRows consolidates trailing-slash and UTM variants with weighted avg position', () => {
  const merged = mergeIncomingSeoRows(
    [
      {
        target: 'https://corp.mstcorp.info/services/strategy',
        targetType: 'page',
        impressions: 100,
        clicks: 10,
        avgPosition: 4.0,
        ctr: 10,
      },
      {
        target: 'https://corp.mstcorp.info/services/strategy/?utm_source=newsletter&fbclid=123',
        targetType: 'page',
        impressions: 300,
        clicks: 10,
        avgPosition: 8.0,
        ctr: 3.3,
      },
      {
        target: 'https://corp.mstcorp.info/care-package',
        targetType: 'page',
        impressions: 50,
        clicks: 5,
        avgPosition: 6.0,
        ctr: 10,
      },
      {
        target: 'https://corp.mstcorp.info/services/care-package/',
        targetType: 'page',
        impressions: 50,
        clicks: 5,
        avgPosition: 4.0,
        ctr: 10,
      },
    ],
    sampleArticles,
  );

  assert.equal(merged.length, 2);

  const strategy = merged.find((m) => m.cleanPath === '/services/strategy');
  assert.ok(strategy);
  assert.equal(strategy.impressions, 400);
  assert.equal(strategy.clicks, 20);
  assert.equal(strategy.ctr, 5);
  assert.equal(strategy.avgPosition, 7); // (100*4 + 300*8) / 400 = 7.0
  assert.equal(strategy.canonicalUrl, 'https://corp.mstcorp.info/services/strategy/');

  const care = merged.find((m) => m.cleanPath === '/services/care-package');
  assert.ok(care);
  assert.equal(care.impressions, 100);
  assert.equal(care.clicks, 10);
  assert.equal(care.avgPosition, 5);
});

test('deduplicateStoredSeoRecords keeps newest record per page/query and preserves manual entries', () => {
  const records: StoredSeoRecordLike[] = [
    {
      id: 'seo-gsc-old',
      title: '2026-11-01 トップページ',
      payload: { source: 'gsc_api', pageUrl: 'https://corp.mstcorp.info/', clicks: '5' },
      updated_at: '2026-11-01T10:00:00.000Z',
    },
    {
      id: 'seo-gsc-new',
      title: '2026-12-01 トップページ',
      payload: { source: 'gsc_api', pageUrl: 'https://corp.mstcorp.info', clicks: '15' },
      updated_at: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'seo-csv-1',
      title: '2026-11-15 商品一覧',
      payload: { source: 'csv', pageUrl: 'https://corp.mstcorp.info/products?utm_medium=social', clicks: '3' },
      updated_at: '2026-11-15T10:00:00.000Z',
    },
    {
      id: 'seo-gsc-2',
      title: '2026-12-01 商品一覧',
      payload: { source: 'gsc_api', pageUrl: 'https://corp.mstcorp.info/products/', clicks: '12' },
      updated_at: '2026-12-01T09:00:00.000Z',
    },
    {
      id: 'seo-manual-1',
      title: '11月手動レポート',
      payload: { articleId: 'article-1700000001-abc123', clicks: '4' },
      updated_at: '2026-11-10T10:00:00.000Z',
    },
    {
      id: 'seo-manual-2',
      title: '12月手動レポート',
      payload: { articleId: 'article-1700000001-abc123', clicks: '8' },
      updated_at: '2026-12-01T08:00:00.000Z',
    },
  ];

  const result = deduplicateStoredSeoRecords(records, sampleArticles);
  assert.equal(result.unique.length, 4);
  assert.deepEqual(result.duplicateIds.sort(), ['seo-csv-1', 'seo-gsc-old']);
  assert.equal(result.keyToRecord.get('page:/')?.id, 'seo-gsc-new');
  assert.equal(result.keyToRecord.get('page:/products')?.id, 'seo-gsc-2');
});

test('parseSeoCsv merges duplicate URL variants in exported CSV and generates stable deterministic IDs', () => {
  const csv = [
    '上位のページ,クリック数,表示回数,CTR,掲載順位',
    'https://corp.mstcorp.info/media/gross-margin-guide,10,100,10%,5.0',
    'https://corp.mstcorp.info/media/gross-margin-guide/?utm_source=x,5,100,5%,7.0',
  ].join('\n');

  const parsed = parseSeoCsv(csv, sampleArticles);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].clicks, 15);
  assert.equal(parsed.rows[0].impressions, 200);
  assert.equal(parsed.rows[0].matchedArticleId, 'article-1700000001-abc123');
  assert.equal(
    buildCanonicalHpUrl('https://corp.mstcorp.info/media/gross-margin-guide?ref=sns'),
    'https://corp.mstcorp.info/media/gross-margin-guide/',
  );
  assert.equal(
    buildDeterministicSeoRecordId('page:/media/gross-margin-guide'),
    buildDeterministicSeoRecordId('page:/media/gross-margin-guide'),
  );
});

test('evaluateArticleSeoReadiness and SEO lookup reflect live article and /products updates', () => {
  const fullArticle = {
    id: 'article-1700000001-abc123',
    title: '製造業の粗利改善ガイド（実践編）',
    payload: {
      slug: 'gross-margin-guide',
      metaDescription: '粗利率を改善するための具体的な手順を解説します。',
      heroImage: 'https://example.com/img.webp',
      keyword: '製造業 粗利改善',
    },
  };
  const complete = evaluateArticleSeoReadiness(fullArticle);
  assert.equal(complete.score, 100);
  assert.deepEqual(complete.issues, []);

  const sparse = evaluateArticleSeoReadiness({
    title: '下書き記事',
    payload: {},
  });
  assert.equal(sparse.score, 25);
  assert.equal(sparse.issues.length, 4);

  const seoRecords: StoredSeoRecordLike[] = [
    {
      id: 'seo-art-1',
      title: '2026-12-01 article',
      payload: { pageUrl: 'https://corp.mstcorp.info/media/gross-margin-guide/', clicks: '22' },
      updated_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'seo-prod-1',
      title: '2026-12-01 products',
      payload: { pageUrl: 'https://corp.mstcorp.info/products/', clicks: '11' },
      updated_at: '2026-12-01T00:00:00Z',
    },
  ];

  assert.equal(findSeoRecordForArticle(seoRecords, fullArticle)?.id, 'seo-art-1');
  assert.equal(findSeoRecordForPath(seoRecords, '/products')?.id, 'seo-prod-1');
});
