// Bounded, user-scoped Stale-While-Revalidate (SWR) in-memory cache for tab views.
// Keeps page switching instant without holding hidden DOM trees or background subscriptions open.

interface CacheEntry<T = unknown> {
  value: T;
  updatedAt: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 80;

const viewCacheStore = new Map<string, CacheEntry>();
let activeUserScope = 'anonymous';

export function setViewCacheUserScope(userId: string | null | undefined): void {
  const nextScope = userId ? `user:${userId}` : 'anonymous';
  if (nextScope !== activeUserScope) {
    viewCacheStore.clear();
    activeUserScope = nextScope;
  }
}

export function clearViewCache(prefix?: string): void {
  if (!prefix) {
    viewCacheStore.clear();
    return;
  }
  const scopedPrefix = `${activeUserScope}::${prefix}`;
  for (const key of viewCacheStore.keys()) {
    if (key.startsWith(scopedPrefix)) {
      viewCacheStore.delete(key);
    }
  }
}

function makeScopedKey(key: string): string {
  return `${activeUserScope}::${key}`;
}

export function getViewCache<T>(key: string, maxAgeMs: number = DEFAULT_TTL_MS): T | null {
  const scopedKey = makeScopedKey(key);
  const entry = viewCacheStore.get(scopedKey);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > maxAgeMs) {
    viewCacheStore.delete(scopedKey);
    return null;
  }
  // Refresh LRU recency
  viewCacheStore.delete(scopedKey);
  viewCacheStore.set(scopedKey, entry);
  return entry.value as T;
}

export function setViewCache<T>(key: string, value: T): void {
  const scopedKey = makeScopedKey(key);
  if (viewCacheStore.has(scopedKey)) {
    viewCacheStore.delete(scopedKey);
  } else if (viewCacheStore.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = viewCacheStore.keys().next().value;
    if (oldestKey !== undefined) {
      viewCacheStore.delete(oldestKey);
    }
  }
  viewCacheStore.set(scopedKey, { value, updatedAt: Date.now() });
}
