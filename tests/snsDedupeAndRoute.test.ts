import assert from 'node:assert/strict';
import {
  buildDeterministicSnsAccountId,
  canonicalizeSnsUrl,
  dedupeSnsAccounts,
  getSnsAccountDedupeKey,
  type SnsAccountProfile,
} from '../src/utils/snsAccountsRegistry';
import {
  dedupeOfficialLinks,
  syncOfficialLinksWithSnsAccounts,
  syncSnsAccountsWithOfficialLinks,
} from '../src/utils/snsHubSync';
import type { OfficialLinkItem } from '../src/types/marketing';
import {
  buildWorkspaceUrl,
  resolveInitialWorkspaceRoute,
} from '../src/utils/workspaceRoutePersistence';

function runTests() {
  // 1. Canonical URL & SNS重複排除（YouTube日本語ハンドル・LinkedIn jp/www/trk・トラッキングパラメータゆらぎ → 厳密に6件）
  const baseSix: SnsAccountProfile[] = [
    {
      id: buildDeterministicSnsAccountId('youtube', canonicalizeSnsUrl('https://www.youtube.com/@経営支援MST')),
      platform: 'youtube',
      label: 'YouTube公式',
      url: 'https://www.youtube.com/@経営支援MST/',
      status: 'active',
      updatedAt: '2026-04-01T10:00:00.000Z',
    },
    {
      id: buildDeterministicSnsAccountId('linkedin', canonicalizeSnsUrl('https://www.linkedin.com/company/mst-consulting')),
      platform: 'linkedin',
      label: 'LinkedIn',
      url: 'https://www.linkedin.com/company/mst-consulting/',
      status: 'active',
      updatedAt: '2026-04-01T10:00:00.000Z',
    },
    {
      id: 'sns_x_1',
      platform: 'x',
      label: 'X (旧Twitter)',
      url: 'https://twitter.com/mst_official?s=20',
      status: 'active',
    },
    {
      id: 'sns_ig_1',
      platform: 'instagram',
      label: 'Instagram',
      url: 'https://www.instagram.com/mst_official/?igsh=abc',
      status: 'active',
    },
    {
      id: 'sns_note_1',
      platform: 'note',
      label: 'note',
      url: 'https://note.com/mst_official/',
      status: 'active',
    },
    {
      id: 'sns_fb_1',
      platform: 'facebook',
      label: 'Facebook',
      url: 'https://www.facebook.com/mst.official/',
      status: 'active',
    },
  ];

  // URLエンコードされた日本語YouTubeハンドルや jp.linkedin.com、youtu.be、m.youtube.com などの重複を大量に混ぜる
  const duplicatedAccounts: SnsAccountProfile[] = [
    ...baseSix,
    {
      id: 'dup_yt_encoded_1',
      platform: 'youtube',
      label: 'YouTube',
      url: 'https://youtube.com/@%E7%B5%8C%E5%96%B6%E6%94%AF%E6%8F%B4MST?si=xyz123',
      latestPostTitle: 'AI社長導入のポイント',
      lastFetchedAt: '2026-04-02T08:00:00.000Z',
      lastFetchStatus: 'success',
      updatedAt: '2026-04-02T08:00:00.000Z',
    },
    {
      id: 'dup_yt_mobile_2',
      platform: 'youtube',
      label: 'YouTube',
      url: 'https://m.youtube.com/@%E7%B5%8C%E5%96%B6%E6%94%AF%E6%8F%B4mst',
      updatedAt: '2026-03-20T00:00:00.000Z',
    },
    {
      id: 'dup_li_jp_1',
      platform: 'linkedin',
      label: 'LinkedIn 公式',
      url: 'https://jp.linkedin.com/company/mst-consulting?trk=public_profile',
      recentInsightsMemo: '経営層向け事例を中心に発信',
      updatedAt: '2026-04-02T09:00:00.000Z',
    },
    {
      id: 'dup_li_bare_2',
      platform: 'linkedin',
      label: 'LinkedIn',
      url: 'linkedin.com/company/mst-consulting/',
      updatedAt: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'dup_x_domain',
      platform: 'x',
      label: 'X',
      url: 'https://x.com/mst_official/',
    },
  ];

  const deduped = dedupeSnsAccounts(duplicatedAccounts);
  assert.equal(deduped.length, 6, `重複統合後は6件のみになること (got ${deduped.length})`);

  const yt = deduped.find((a) => a.platform === 'youtube');
  assert.ok(yt, 'YouTubeアカウントが残ること');
  assert.equal(yt.latestPostTitle, 'AI社長導入のポイント', '最新投稿メタデータがマージ保持されること');
  assert.equal(yt.lastFetchStatus, 'success', '最新取得結果ステータスが保持されること');
  assert.equal(yt.label, 'YouTube公式', '非汎用ラベルが優先されること');

  const li = deduped.find((a) => a.platform === 'linkedin');
  assert.ok(li, 'LinkedInアカウントが残ること');
  assert.equal(li.recentInsightsMemo, '経営層向け事例を中心に発信', 'メモがマージ保持されること');

  // 2. 冪等性チェック: 同期を何周回しても6件のまま増殖しないこと
  let currentAccounts = deduped;
  let currentLinks: OfficialLinkItem[] = [
    {
      id: 'link_yt_legacy',
      title: 'YouTubeチャンネル',
      description: 'YouTube公式チャンネル',
      url: 'https://www.youtube.com/@%E7%B5%8C%E5%96%B6%E6%94%AF%E6%8F%B4MST?utm_source=web',
      badge: 'SNS',
      badgeColor: '',
      iconName: 'link',
    },
    {
      id: 'link_li_legacy',
      title: 'LinkedIn',
      description: 'LinkedIn公式ページ',
      url: 'https://jp.linkedin.com/company/mst-consulting/',
      badge: 'SNS',
      badgeColor: '',
      iconName: 'link',
    },
  ];

  for (let i = 0; i < 5; i += 1) {
    const aRes = syncSnsAccountsWithOfficialLinks(currentAccounts, currentLinks);
    currentAccounts = aRes.accounts;
    const lRes = syncOfficialLinksWithSnsAccounts(currentLinks, currentAccounts);
    currentLinks = lRes.links;

    assert.equal(currentAccounts.length, 6, `反復${i + 1}回目でもアカウント数は6件固定`);
    assert.equal(currentLinks.length, 6, `反復${i + 1}回目でも公式URLリンクは6件固定`);
  }

  // 同一キー生成の一致確認（www有無・エンコード有無）
  const keyA = getSnsAccountDedupeKey({
    id: '1',
    platform: 'youtube',
    url: 'https://www.youtube.com/@経営支援MST',
    label: 'YT',
  });
  const keyB = getSnsAccountDedupeKey({
    id: '2',
    platform: 'youtube',
    url: 'https://youtube.com/@%E7%B5%8C%E5%96%B6%E6%94%AF%E6%8F%B4MST/?si=123',
    label: 'YT',
  });
  assert.equal(keyA, keyB, 'UTF-8表現とパーセントエンコード表現が同一重複キーになること');

  // 3. 削除時のリンク自動プルーニング & dedupeOfficialLinks
  const withoutFacebook = currentAccounts.filter((a) => a.platform !== 'facebook');
  const afterDeleteLinks = syncOfficialLinksWithSnsAccounts(currentLinks, withoutFacebook);
  assert.equal(
    afterDeleteLinks.links.some((l) => l.url.includes('facebook.com')),
    false,
    '削除したSNSアカウントに対応するsns_link_*が除去されること',
  );
  assert.equal(afterDeleteLinks.links.length, 5, '削除後のリンク数が5件になること');

  const dedupedLinks = dedupeOfficialLinks([
    { id: 'sns_link_dup', title: 'X auto', description: 'auto link', url: 'https://x.com/mst_official', badge: 'SNS', badgeColor: '', iconName: 'link' },
    { id: 'custom_x', title: 'X 公式', description: 'manual link', url: 'https://twitter.com/mst_official/', badge: 'SNS', badgeColor: '', iconName: 'link' },
  ]);
  assert.equal(dedupedLinks.length, 1, '公式URLリンクの重複が1件に統合されること');
  assert.equal(dedupedLinks[0].id, 'custom_x', '自動生成リンクより手動登録リンクが優先されること');

  // 4. URLクエリ永続化（buildWorkspaceUrl / resolveInitialWorkspaceRoute）
  const builtUrl = buildWorkspaceUrl('https://app.mst-os.local/?foo=bar', {
    tab: 'ai_acquisition',
    acquisitionTargetTab: 'media',
    ownMediaSubTab: 'seo',
    seoSubMode: 'rewrite',
  });
  const parsedUrl = new URL(builtUrl);
  assert.equal(parsedUrl.searchParams.get('tab'), 'ai_acquisition');
  assert.equal(parsedUrl.searchParams.get('acqTab'), 'media');
  assert.equal(parsedUrl.searchParams.get('mediaTab'), 'seo');
  assert.equal(parsedUrl.searchParams.get('seoView'), 'rewrite');
  assert.equal(parsedUrl.searchParams.get('foo'), 'bar', '既存クエリパラメータを破壊しないこと');

  const resolvedRoute = resolveInitialWorkspaceRoute(builtUrl);
  assert.equal(resolvedRoute.tab, 'ai_acquisition');
  assert.equal(resolvedRoute.acquisitionTargetTab, 'media');
  assert.equal(resolvedRoute.ownMediaSubTab, 'seo');
  assert.equal(resolvedRoute.seoSubMode, 'rewrite');

  // 別タブ遷移時は下位階層パラメータを自動クリア
  const nonAcqUrl = buildWorkspaceUrl(builtUrl, {
    tab: 'mst_dashboard',
    acquisitionTargetTab: 'media',
    ownMediaSubTab: 'seo',
    seoSubMode: 'rewrite',
  });
  const parsedNonAcq = new URL(nonAcqUrl);
  assert.equal(parsedNonAcq.searchParams.get('tab'), 'mst_dashboard');
  assert.equal(parsedNonAcq.searchParams.get('acqTab'), null);
  assert.equal(parsedNonAcq.searchParams.get('mediaTab'), null);
  assert.equal(parsedNonAcq.searchParams.get('seoView'), null);

  console.log('snsDedupeAndRoute tests passed!');
}

runTests();
