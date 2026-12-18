import assert from 'node:assert/strict';
import {
  buildWorkspaceUrl,
  normalizeAcquisitionTab,
  resolveInitialWorkspaceRoute,
} from '../src/utils/workspaceRoutePersistence';
import { normalizeAIModelSettings } from '../src/utils/aiSettingsStorage';

console.log('=== Running Cognitive Load Optimization Tests ===');

// 1. buildWorkspaceUrl strips unrelated sub-tab query parameters on page transitions
{
  const dirtyHref =
    'https://app.example.com/?tab=customer_operations&opsTab=support&supportSection=tasks&inboxTab=email&acqTab=media&mediaTab=seo&seoView=rewrite&productStatus=active&productTab=overview&ashistaTab=outbox&ashistaLineTab=users&taskTab=approvals';

  const cleanCompaniesUrl = new URL(buildWorkspaceUrl(dirtyHref, { tab: 'companies' }));
  assert.equal(cleanCompaniesUrl.searchParams.get('tab'), 'companies');
  for (const staleKey of [
    'opsTab',
    'supportSection',
    'inboxTab',
    'acqTab',
    'mediaTab',
    'seoView',
    'productStatus',
    'productTab',
    'ashistaTab',
    'ashistaLineTab',
    'taskTab',
  ]) {
    assert.equal(cleanCompaniesUrl.searchParams.get(staleKey), null, `${staleKey} should be stripped`);
  }

  const acqMediaUrl = new URL(
    buildWorkspaceUrl(dirtyHref, {
      tab: 'ai_acquisition',
      acquisitionTargetTab: 'media',
      ownMediaSubTab: 'articles',
    }),
  );
  assert.equal(acqMediaUrl.searchParams.get('tab'), 'ai_acquisition');
  assert.equal(acqMediaUrl.searchParams.get('acqTab'), 'media');
  assert.equal(acqMediaUrl.searchParams.get('mediaTab'), 'articles');
  assert.equal(acqMediaUrl.searchParams.get('opsTab'), null);
  assert.equal(acqMediaUrl.searchParams.get('supportSection'), null);
  console.log('  -> PASSED: buildWorkspaceUrl strips unrelated query params');
}

// 2. normalizeAcquisitionTab rejects removed 'assets' tab
{
  assert.equal(normalizeAcquisitionTab('assets'), undefined);
  assert.equal(normalizeAcquisitionTab('media'), 'media');
  assert.equal(normalizeAcquisitionTab('dashboard'), 'strategy');
  console.log('  -> PASSED: deprecated assets acquisition tab rejected');
}

// 3. resolveInitialWorkspaceRoute does not bleed saved sub-state when ?tab= differs from saved tab
{
  const prevWindow = (globalThis as any).window;
  const prevStorage = (globalThis as any).localStorage;
  try {
    const store = new Map<string, string>();
    store.set(
      'mst_workspace_route_v1',
      JSON.stringify({
        tab: 'ai_acquisition',
        acquisitionTargetTab: 'media',
        ownMediaSubTab: 'seo',
        seoSubMode: 'rewrite',
        inboxTargetChannel: 'email',
        customerWorkspaceContext: { companyId: 'comp-999', tab: 'deals' },
      }),
    );

    (globalThis as any).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    (globalThis as any).window = {
      location: { href: 'https://app.example.com/?tab=inbox_hub' },
    };

    const switched = resolveInitialWorkspaceRoute();
    assert.equal(switched.tab, 'inbox_hub');
    assert.equal(switched.inboxTargetChannel, undefined);
    assert.equal(switched.acquisitionTargetTab, 'strategy');
    assert.equal(switched.ownMediaSubTab, 'articles');
    assert.equal(switched.customerWorkspaceContext, undefined);

    (globalThis as any).window = {
      location: { href: 'https://app.example.com/?tab=ai_acquisition' },
    };
    const sameTab = resolveInitialWorkspaceRoute();
    assert.equal(sameTab.tab, 'ai_acquisition');
    assert.equal(sameTab.acquisitionTargetTab, 'media');
    assert.equal(sameTab.ownMediaSubTab, 'seo');
    assert.equal(sameTab.seoSubMode, 'rewrite');
    assert.deepEqual(sameTab.customerWorkspaceContext, { companyId: 'comp-999', tab: 'deals' });
    console.log('  -> PASSED: resolveInitialWorkspaceRoute resets stale sub-tabs on cross-page navigation');
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevStorage;
  }
}

// 4. normalizeAIModelSettings preserves knowledgeAutoApprove boolean safely
{
  const enabled = normalizeAIModelSettings({ knowledgeAutoApprove: true });
  assert.equal(enabled.knowledgeAutoApprove, true);

  const disabled = normalizeAIModelSettings({ knowledgeAutoApprove: false });
  assert.equal(disabled.knowledgeAutoApprove, false);

  const invalid = normalizeAIModelSettings({ knowledgeAutoApprove: 'yes' });
  assert.equal(invalid.knowledgeAutoApprove, undefined);
  console.log('  -> PASSED: knowledgeAutoApprove setting normalization verified');
}

// 5. Legacy ?tab=custom_lists redirects cleanly to communication_send segments tab
{
  const prevWindow = (globalThis as any).window;
  const prevStorage = (globalThis as any).localStorage;
  try {
    (globalThis as any).localStorage = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    (globalThis as any).window = {
      location: { href: 'https://app.example.com/?tab=custom_lists' },
    };

    const legacyRoute = resolveInitialWorkspaceRoute();
    assert.equal(legacyRoute.tab, 'communication_send');
    assert.equal(legacyRoute.customerWorkspaceContext?.sendMode, 'segments');

    const commSendUrl = new URL(buildWorkspaceUrl('https://app.example.com/?tab=communication_send&sendTab=segments', {
      tab: 'communication_send',
    }));
    assert.equal(commSendUrl.searchParams.get('sendTab'), 'segments');

    const leftCommSendUrl = new URL(buildWorkspaceUrl('https://app.example.com/?tab=communication_send&sendTab=segments', {
      tab: 'companies',
    }));
    assert.equal(leftCommSendUrl.searchParams.get('sendTab'), null);
    console.log('  -> PASSED: legacy custom_lists URL redirects to 対象リスト tab in 送信管理・履歴');
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevStorage;
  }
}

console.log('=== All Cognitive Load Optimization Tests PASSED ===');
