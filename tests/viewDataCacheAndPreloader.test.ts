import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearViewCache,
  getViewCache,
  setViewCache,
  setViewCacheUserScope,
} from '../src/utils/viewDataCache';
import { preloadTabChunk, tabLoaders } from '../src/utils/tabPreloader';

describe('viewDataCache (SWR Memory Cache)', () => {
  beforeEach(() => {
    setViewCacheUserScope('anonymous');
    clearViewCache();
  });

  it('stores and retrieves values within the same user scope', () => {
    setViewCacheUserScope('user-1');
    setViewCache('dashboard_snapshot', { total: 42 });
    assert.deepEqual(getViewCache('dashboard_snapshot'), { total: 42 });
  });

  it('clears cached entries when user scope changes or on logout', () => {
    setViewCacheUserScope('user-1');
    setViewCache('table:leads', [{ id: 'l1' }]);
    assert.deepEqual(getViewCache('table:leads'), [{ id: 'l1' }]);

    setViewCacheUserScope('user-2');
    assert.equal(getViewCache('table:leads'), null);

    setViewCacheUserScope('user-1');
    assert.equal(getViewCache('table:leads'), null);
  });

  it('supports prefix-based invalidation', () => {
    setViewCacheUserScope('user-1');
    setViewCache('sales_ops:operations:contracts', { records: [1] });
    setViewCache('sales_ops:documents', { documents: [2] });
    setViewCache('dashboard_snapshot', { ok: true });

    clearViewCache('sales_ops:');
    assert.equal(getViewCache('sales_ops:operations:contracts'), null);
    assert.equal(getViewCache('sales_ops:documents'), null);
    assert.deepEqual(getViewCache('dashboard_snapshot'), { ok: true });
  });

  it('expires entries when maxAgeMs has elapsed', async () => {
    setViewCacheUserScope('user-1');
    setViewCache('short_ttl', { ok: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getViewCache('short_ttl', 5), null);
  });

  it('evicts oldest entries beyond MAX_CACHE_ENTRIES while preserving recently read entries', () => {
    setViewCacheUserScope('user-1');
    for (let i = 0; i < 80; i++) {
      setViewCache(`item:${i}`, i);
    }
    // Touch item:0 so item:1 becomes the least recently used entry
    assert.equal(getViewCache('item:0'), 0);
    setViewCache('item:80', 80);

    assert.equal(getViewCache('item:1'), null);
    assert.equal(getViewCache('item:0'), 0);
    assert.equal(getViewCache('item:80'), 80);
  });
});

describe('tabPreloader', () => {
  it('defines dynamic loaders for primary workspace views and safely ignores unknown tabs', () => {
    assert.equal(typeof tabLoaders.Dashboard, 'function');
    assert.equal(typeof tabLoaders.UnifiedInboxView, 'function');
    assert.equal(typeof tabLoaders.SalesOperationsWorkspace, 'function');
    assert.equal(typeof tabLoaders.IntegratedCalendarWorkspace, 'function');
    assert.doesNotThrow(() => preloadTabChunk('non_existent_tab'));
  });
});
