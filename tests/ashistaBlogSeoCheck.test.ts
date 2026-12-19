import assert from 'node:assert/strict';
import { evaluateAshistaBlogSeo } from '../src/utils/ashistaBlogSeoCheck';

function runTests() {
  // 1. すべて未入力時は必要な警告が揃う
  const emptyRes = evaluateAshistaBlogSeo({
    id: '',
    title: '',
    slug: '',
    keywordsText: '',
    description: '',
    eyecatchImage: '',
    videoUrl: '',
    existingArticles: [],
  });
  assert.equal(emptyRes.ok, false);
  const emptyCodes = emptyRes.warnings.map((w) => w.code);
  assert.ok(emptyCodes.includes('title_missing'));
  assert.ok(emptyCodes.includes('description_missing'));
  assert.ok(emptyCodes.includes('keywords_missing'));
  assert.ok(emptyCodes.includes('slug_missing'));
  assert.ok(emptyCodes.includes('media_missing'));

  // 2. タイトル・要約の文字数超過 + スラッグ重複チェック
  const longAndDupRes = evaluateAshistaBlogSeo({
    id: 'art-new',
    title: 'あ'.repeat(61),
    slug: 'ogaki-escort',
    keywordsText: '大垣 病院付き添い',
    description: 'い'.repeat(161),
    eyecatchImage: '',
    videoUrl: 'https://www.youtube.com/watch?v=O6_rBdGgPEw',
    existingArticles: [
      { id: 'art-existing', slug: 'OGAKI-ESCORT', title: '既存記事' },
    ],
  });
  assert.equal(longAndDupRes.ok, false);
  const longDupCodes = longAndDupRes.warnings.map((w) => w.code);
  assert.ok(longDupCodes.includes('title_too_long'));
  assert.ok(longDupCodes.includes('description_too_long'));
  assert.ok(longDupCodes.includes('slug_duplicate'));
  // YouTubeが設定されているため media_missing は出ない
  assert.equal(longDupCodes.includes('media_missing'), false);

  // 3. 自分自身のスラッグは重複扱いにならず、全項目適正ならOK
  const validRes = evaluateAshistaBlogSeo({
    id: 'art-existing',
    title: '大垣市で病院付き添いを依頼する方法｜介護保険外サービスの活用',
    slug: 'ogaki-escort',
    keywordsText: '大垣 病院付き添い, 介護保険外サービス',
    description: '大垣市・西濃エリアでの病院付き添いや買い物同行を、介護認定なしで60分から利用できるアシスタ大垣の活用ポイントをご紹介します。',
    eyecatchImage: 'https://ashista.mstcorp.info/images/legacy/eyecatch.jpg',
    videoUrl: '',
    existingArticles: [
      { id: 'art-existing', slug: 'ogaki-escort', title: '既存記事' },
    ],
  });
  assert.equal(validRes.ok, true);
  assert.equal(validRes.warnings.length, 0);

  // 4. 不正なスラッグ形式（大文字・アンダースコア・先頭/末尾ハイフン・連続ハイフン・日本語）
  for (const badSlug of ['Ogaki-Test', 'ogaki_test', '-ogaki', 'ogaki-', 'ogaki--test', '大垣']) {
    const badRes = evaluateAshistaBlogSeo({
      id: 'art-new',
      title: 'テスト記事',
      slug: badSlug,
      keywordsText: '大垣',
      description: 'テスト説明文です。',
      eyecatchImage: 'https://ashista.mstcorp.info/images/hero-accompany.jpg',
      videoUrl: '',
      existingArticles: [],
    });
    assert.ok(
      badRes.warnings.some((w) => w.code === 'slug_invalid'),
      `expected slug_invalid for "${badSlug}"`,
    );
  }

  console.log('ashistaBlogSeoCheck tests passed!');
}

runTests();
